// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Test.sol";
import {Base} from "./Base.t.sol";
import {SlowFuse, IVerifier} from "../src/SlowFuse.sol";
import {IRouter} from "../src/Interfaces.sol";

contract Refuses {
    function claim(SlowFuse vault, uint256 n, bytes32[] calldata o) external payable {
        vault.claim{value: msg.value}(n, o);
    }
}

/// Calls the vault again while it is being paid.
contract Reenter {
    SlowFuse immutable vault;
    bytes again;
    bytes32 public answer; // its hash: the payment leaves little gas

    constructor(SlowFuse vault_, bytes memory again_) {
        (vault, again) = (vault_, again_);
    }

    function claim(uint256 n, bytes32[] calldata o) external payable {
        vault.claim{value: msg.value}(n, o);
    }

    receive() external payable {
        (bool ok, bytes memory said) = address(vault).call(again);
        require(!ok, "went through");
        answer = keccak256(said);
    }
}

contract SlowFuseTest is Base {
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    function pool() internal {
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
    }

    // ------------------------------------------------------------ set up

    function test_setUpOnlyOnce() public {
        address weth = pancake.WETH();
        address[] memory none = new address[](0);
        vm.expectRevert("initialized");
        vault.initialize(address(token), weth, address(0), none, params());
        vm.expectRevert("initialized");
        template.initialize(address(token), weth, address(0), none, params());
        SlowFuse c = clone();
        vm.expectRevert("initialized");
        c.initialize(address(0), weth, address(0), none, params());
        vm.expectRevert("quote must be WBNB");
        c.initialize(address(token), address(1), address(0), none, params());
        vm.expectRevert("vote period");
        c.initialize(address(token), weth, address(0), none, abi.encode(community, 179, 1000, 1, address(0), 0));
        vm.expectRevert("vote period");
        c.initialize(address(token), weth, address(0), none, abi.encode(community, 7 days + 1, 1000, 1, address(0), 0));
        vm.expectRevert("seats");
        c.initialize(address(token), weth, address(0), none, abi.encode(community, 300, 99, 1, address(0), 0));
        vm.expectRevert("seats");
        c.initialize(address(token), weth, address(0), none, abi.encode(community, 7 days, 4001, 1, address(0), 0));
        vm.expectRevert("max seats");
        c.initialize(address(token), weth, address(0), none, settings(600, 1000, 0, address(0), 0));
        vm.expectRevert("max seats");
        c.initialize(address(token), weth, address(0), none, settings(600, 1000, 1001, address(0), 0));
        vm.expectRevert("creator's part");
        c.initialize(address(token), weth, address(0), none, settings(600, 1000, 1, alice, 5001));
        vm.expectRevert("creator");
        c.initialize(address(token), weth, address(0), none, settings(600, 1000, 1, address(0), 1));
        vm.expectRevert("creator");
        c.initialize(address(token), weth, address(0), none, settings(600, 1000, 1, address(c), 1));
        vm.expectRevert("community");
        c.initialize(address(token), weth, address(0), none, abi.encode(address(0), 600, 1000, 1, address(0), 0));
        vm.expectRevert("community");
        c.initialize(address(token), weth, address(0), none, abi.encode(address(c), 600, 1000, 1, address(0), 0));
        uint256 snap = vm.snapshotState();
        c.initialize(address(token), weth, address(0), none, abi.encode(community, 180, 100, 1, address(0), 0));
        vm.revertToState(snap);
        c.initialize(address(token), weth, address(0), none, abi.encode(community, 7 days, 4000, 1, address(0), 0));
        assertEq(c.authorWallet(), address(0));
        assertEq(c.taxVaultQuote(), weth);
        assertEq(c.moduleEncodeSchema().params.length, 6);
        vm.expectRevert(bytes("key"));
        new SlowFuse(IRouter(address(pancake)), verifier, [uint256(1), 2, 3, 4]);
    }

    function test_startNeedsAPotSeatsAndNoRunningRound() public {
        fundPot(0.002 ether - 1);
        vm.expectRevert("pot too small");
        vault.startRound();
        fundPot(1);
        vm.expectRevert("too few seats");
        vault.startRound();
        join(alice, 1, 15);
        vm.expectRevert("too few seats");
        vault.startRound();
        join(bob, 16, 1);
        vault.startRound();
        vm.expectRevert("round running");
        vault.startRound();
    }

    // ------------------------------------------------------------ seats

    function test_aSeatCostsItsPart() public {
        join(alice, 1, 3);
        assertEq(vault.seatPrice(), 1000 ether);
        assertEq(token.balanceOf(address(vault)), 3000 ether);
        (address owner, uint256 commitment) = vault.seatAt(2);
        assertEq(owner, alice);
        assertEq(commitment, 3);
        token.mint(address(0xbeef), SUPPLY); // the price stays
        join(bob, 9, 1);
        assertEq(token.balanceOf(address(vault)), 4000 ether);
    }

    function test_seatPriceRoundsUpAndLeavesOutBurnedTokens() public {
        deal_(address(0xdEaD), 1);
        join(alice, 1, 1);
        assertEq(vault.seatPrice(), 1000 ether); // (supply - 1) / 1000, rounded up
    }

    function test_seatsNeedTokensAndGoodCommitments() public {
        uint256[] memory l = new uint256[](1);
        uint256[4] memory bad = [uint256(0), 7, type(uint256).max, 0];
        bad[3] = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
        join(alice, 7, 1);
        deal_(bob, 1000 ether);
        vm.startPrank(bob);
        token.approve(address(vault), 1000 ether);
        for (uint256 i; i < 4; ++i) {
            l[0] = bad[i];
            vm.expectRevert("bad commitment");
            vault.join(l);
        }
        l[0] = bad[3] - 1;
        vault.join(l);
        l[0] = 8;
        vm.expectRevert();
        vault.join(l); // no tokens left
        vm.stopPrank();
    }

    function test_aTokenThatTakesAFeeIsRefused() public {
        deal_(alice, 1000 ether);
        uint256[] memory l = new uint256[](1);
        l[0] = 1;
        vm.startPrank(alice);
        token.approve(address(vault), 1000 ether);
        token.setFee(1);
        vm.expectRevert("tokens missing");
        vault.join(l);
        token.setFee(0);
        vault.join(l);
        vm.stopPrank();
    }

    function test_noSeatsWithoutASupply() public {
        uint256[] memory one = new uint256[](1);
        one[0] = 1;
        vm.startPrank(address(0xbeef));
        token.transfer(address(0xdEaD), SUPPLY);
        vm.expectRevert("no supply");
        vault.join(one);
        vm.stopPrank();
    }

    /// All 4096 places, and not one more. The price was fixed when the supply was small.
    function test_theTreeCanBeFull() public {
        join(alice, 1, 1);
        vm.store(address(vault), bytes32(seatCountSlot()), bytes32(uint256(4095)));
        join(bob, 2, 1);
        assertEq(vault.seatCount(), 4096);
        deal_(bob, 1000 ether);
        uint256[] memory l = new uint256[](1);
        l[0] = 3;
        vm.startPrank(bob);
        token.approve(address(vault), 1000 ether);
        vm.expectRevert(bytes("full"));
        vault.join(l);
        vm.stopPrank();
    }

    /// Found by looking, not written down.
    function seatCountSlot() internal returns (uint256 s) {
        for (s = 0; s < 64; ++s) {
            bytes32 old = vm.load(address(vault), bytes32(s));
            vm.store(address(vault), bytes32(s), bytes32(uint256(3)));
            bool found = vault.seatCount() == 3;
            vm.store(address(vault), bytes32(s), old);
            if (found) return s;
        }
        revert("not found");
    }

    function test_onlyTheOwnerGivesASeatUp() public {
        join(alice, 1, 2);
        uint256[] memory l = new uint256[](1);
        l[0] = 1;
        vm.prank(bob);
        vm.expectRevert("not your seat");
        vault.leave(l);
        vm.startPrank(alice);
        vault.leave(l);
        vm.expectRevert("not your seat");
        vault.leave(l);
        assertEq(token.balanceOf(alice), 1000 ether);
        vm.stopPrank();
        join(bob, 2, 1); // the place and the commitment are free again
        (address owner,) = vault.seatAt(1);
        assertEq(owner, bob);
        assertEq(vault.seatCount(), 2);
        join(bob, 3, 1);
        assertEq(vault.seatCount(), 3);
    }

    function test_theTreeForgetsAndRemembers() public {
        uint256 empty = vault.root();
        join(alice, 1, 1);
        uint256 first = vault.root();
        join(alice, 2, 4);
        uint256[] memory l = new uint256[](4);
        (l[0], l[1], l[2], l[3]) = (3, 1, 4, 2);
        vm.startPrank(alice);
        vault.leave(l);
        assertEq(vault.root(), first);
        l = new uint256[](1);
        vault.leave(l);
        assertEq(vault.root(), empty);
        vm.stopPrank();
        uint256[] memory c = vault.commitments();
        assertEq(c.length, 5);
        for (uint256 i; i < 5; ++i) assertEq(c[i], 0);
    }

    /// A holder who stays behind when the others leave is not lured into an open vote.
    function test_noBallotInASmallCrowd() public {
        join(alice, 1, 15);
        join(bob, 16, 1);
        fundPot(1 ether);
        uint256 n = vault.startRound();
        uint256[] memory l = new uint256[](1);
        l[0] = 15;
        vm.prank(bob);
        vault.leave(l);
        assertEq(vault.seatsInUse(), 15);
        vm.warp(vault.getRound(n).freezeAt);
        Ballot memory b = seal(5, 3);
        SlowFuse.Proof memory p = proofOf(n, b, vault.root());
        vm.expectRevert("too few seats");
        vault.vote(n, b.u, b.c, 5, p);
        toOpening(n);
        vault.settle(); // nobody has to count nothing
        assertEq(vault.pot(), 1 ether);

        // the free place counts again, once somebody takes it
        vm.expectRevert("too few seats");
        vault.startRound();
        join(bob, 17, 1);
        n = vault.startRound();
        vm.warp(vault.getRound(n).freezeAt);
        cast_(seal(6, 3));
        assertEq(vault.ballots(n).length, 1);
    }

    /// From the end of the joining time until the last ballot nobody comes or goes.
    function test_seatsAreFrozenWhileVoting() public {
        join(alice, 1, 2);
        fill();
        fundPot(1 ether);
        uint256 begin = vm.getBlockTimestamp();
        uint256 n = vault.startRound();
        SlowFuse.Round memory r = vault.getRound(n);
        assertEq(r.freezeAt, begin + 8 hours);
        assertEq(r.closeAt, begin + 32 hours);
        uint256[] memory l = new uint256[](1);
        vm.warp(r.freezeAt - 1);
        join(bob, 3, 1); // whoever hears of the round can still take a seat
        vm.prank(alice);
        vault.leave(l);
        Ballot memory b = seal(5, 1);
        SlowFuse.Proof memory p = proofOf(n, b, vault.root());
        vm.expectRevert("not voting");
        vault.vote(n, b.u, b.c, 5, p);
        uint256[2] memory times = [uint256(r.freezeAt), r.closeAt - 1];
        for (uint256 i; i < 2; ++i) {
            vm.warp(times[i]);
            vm.startPrank(alice);
            l[0] = 1;
            vm.expectRevert("voting");
            vault.leave(l);
            l[0] = 9;
            vm.expectRevert("voting");
            vault.join(l);
            vm.stopPrank();
        }
        vault.vote(n, b.u, b.c, 5, p);
        vm.warp(r.closeAt);
        l[0] = 1;
        vm.prank(alice);
        vault.leave(l);
        assertEq(token.balanceOf(alice), 2000 ether);
        join(bob, 4, 1);
    }

    // ------------------------------------------------------------ ballots

    function test_ballotRules() public {
        fundPot(1 ether);
        join(alice, 1, 1);
        uint256 n = start();
        uint256 root = vault.root();
        Ballot memory b = seal(5, 1);
        SlowFuse.Proof memory p = proofOf(n, b, root);
        vm.expectRevert("bad proof");
        vault.vote(n, b.u, b.c, 6, p);
        vm.expectRevert("bad proof");
        vault.vote(n, b.u, b.c ^ 1, 5, p);
        uint256[4] memory zero;
        vm.expectRevert("bad ballot");
        vault.vote(n, zero, b.c, 5, p);
        for (uint8 c = 4; c < 9; ++c) {
            vm.expectRevert("bad ballot");
            vault.vote(n, b.u, c, 5, p);
        }
        vm.expectRevert("not voting");
        vault.vote(n + 1, b.u, b.c, 5, p);
        vm.expectRevert("not voting");
        vault.vote(n - 1, b.u, b.c, 5, p);
        p = proofOf(n, b, root ^ 1);
        vm.expectRevert("bad proof");
        vault.vote(n, b.u, b.c, 5, p);
        p = proofOf(n, b, root);
        uint256 snap = vm.snapshotState();
        vm.warp(vault.getRound(n).closeAt);
        vm.expectRevert("not voting");
        vault.vote(n, b.u, b.c, 5, p);
        vm.revertToState(snap);
        vm.warp(vault.getRound(n).closeAt - 1);
        vm.prank(bob); // anyone carries it
        vault.vote(n, b.u, b.c, 5, p);
        vm.expectRevert("voted");
        vault.vote(n, b.u, b.c, 5, p);
        assertEq(vault.ballots(n).length, 1);
    }

    /// The same sealed choice under another nullifier says something unrelated.
    function test_aCopiedBallotIsNotACopiedVote() public {
        join(alice, 1, 1);
        fundPot(1 ether);
        uint256 n = start();
        assertTrue(vault.context(n, 1) != vault.context(n, 2));
        assertTrue(vault.context(n, 1) != vault.context(n + 1, 1));
        assertTrue(vault.context(n, 1) != template.context(n, 1));
        assertTrue(vault.scope(n) != vault.scope(n + 1));
        assertTrue(vault.scope(n) != template.scope(n));
    }

    function test_votingClosesBeforeTheRoundIsPublic() public {
        fundPot(1 ether);
        join(alice, 1, 16);
        for (uint256 i; i < 7; ++i) {
            SlowFuse.Round memory r = vault.getRound(vault.startRound());
            assertGe(r.openFrom, r.closeAt + 1 minutes);
            assertLt(r.openFrom, r.closeAt + 1 minutes + 3);
            vm.warp(r.openFrom);
            vault.settle();
            skip(1);
        }
    }

    // ------------------------------------------------------------ results

    function test_keep() public {
        round(list(0));
        assertEq(vault.pot(), 1 ether);
        vm.expectRevert("not settleable");
        vault.settle();
    }

    function test_holders() public {
        round(list(2));
        assertEq(address(token).balance, 1 ether);
        assertEq(address(vault).balance, 0);
    }

    function test_holdersKeepsThePotWhenTheTokenRefuses() public {
        token.set(1, true);
        round(list(2));
        assertEq(vault.pot(), 1 ether);
    }

    function test_community() public {
        round(list(3));
        assertEq(community.balance, 1 ether);
    }

    function test_aResultWithoutAPoolKeepsAndSaysSo() public {
        vm.recordLogs();
        round(list(1));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        Vm.Log memory last = logs[logs.length - 1];
        assertEq(last.topics[0], keccak256("Settled(uint256,uint8,uint256,bool)"));
        assertEq(last.data, abi.encode(SlowFuse.Option.BuyAndBurn, 0, false));
        assertEq(vault.burnBudget(), 0);
        assertEq(vault.pot(), 1 ether);
    }

    function test_mostBallotsWin() public {
        uint8[] memory o = new uint8[](11);
        for (uint8 i; i < 11; ++i) o[i] = i < 4 ? 3 : i < 7 ? 2 : i < 9 ? 1 : 0; // 4, 3, 2, 2
        uint256 n = round(o);
        assertEq(vault.getClaim(n).count[3], 4);
        assertEq(vault.getClaim(n).count[2], 3);
        assertEq(vault.getClaim(n).count[1], 2);
        assertEq(vault.getClaim(n).count[0], 2);
        assertEq(community.balance, 1 ether);
    }

    function test_belowTheQuorumThePotStays() public {
        fundPot(1 ether);
        join(alice, 1, 1);
        uint256 n = start();
        assertEq(vault.getRound(n).quorum, 10);
        for (uint256 i; i < 9; ++i) cast_(seal(i, 3));
        vm.warp(vault.getRound(n).openFrom - 1);
        vm.expectRevert("not settleable");
        vault.settle();
        skip(1);
        uint256 snap = vm.snapshotState();
        vault.settle(); // nobody needs to count
        assertEq(vault.pot(), 1 ether);
        vm.revertToState(snap);
        claim(n, new uint8[](9)); // and who did gets the bond back
        uint256 had = address(this).balance;
        vault.settle();
        assertEq(address(this).balance - had, 0.05 ether);
        assertEq(vault.pot(), 1 ether);
    }

    function test_theQuorumIsNeverZero() public {
        renew(1 days, 100, 100, address(0), 0);
        deal_(alice, 10_000 ether);
        uint256[] memory l = new uint256[](1);
        l[0] = 1;
        vm.startPrank(alice);
        token.approve(address(vault), 10_000 ether);
        vault.join(l);
        vm.stopPrank();
        fundPot(1 ether);
        vm.prank(address(0xbeef));
        token.transfer(address(0xdEaD), 500_000 ether);
        assertEq(vault.getRound(start()).quorum, 1); // 50 seats are left, a hundredth is less than one
    }

    function test_tieIsDecidedByTheBeacon() public {
        uint8[] memory o = new uint8[](12);
        for (uint256 i; i < 12; ++i) o[i] = uint8(2 + i % 2);
        for (uint256 i; i < 10; ++i) {
            uint256 had = community.balance;
            uint256 n = round(o);
            uint256 pick = uint256(keccak256(abi.encode(vault.getRound(n).beacon))) % 2;
            assertEq(community.balance - had, pick * 1 ether);
            assertEq(vault.pot(), 0);
        }
        assertGt(community.balance, 0);
        assertLt(community.balance, 10 ether);
    }

    function test_aFourWayTieHasOneWinner() public {
        uint8[] memory o = new uint8[](12);
        for (uint256 i; i < 12; ++i) o[i] = uint8(i % 4);
        pool();
        uint256 n = round(o);
        uint256 winner = uint256(keccak256(abi.encode(vault.getRound(n).beacon))) % 4;
        assertEq(vault.burnBudget(), winner == 1 ? 1 ether : 0);
        assertEq(address(token).balance, winner == 2 ? 1 ether : 0);
        assertEq(community.balance, winner == 3 ? 1 ether : 0);
    }

    // ------------------------------------------------------------ the count

    function ready() internal returns (uint256 n, Ballot[10] memory b, uint8[] memory right) {
        join(alice, 1, 1);
        fundPot(1 ether);
        n = start();
        right = new uint8[](10);
        for (uint256 i; i < 10; ++i) {
            right[i] = i < 6 ? 2 : uint8(i % 4);
            b[i] = seal(i, right[i]);
            cast_(b[i]);
        }
        toOpening(n);
    }

    /// The heart of it: whatever a claim gets wrong, anybody can show it, and a right claim cannot be refuted.
    function testFuzz_aWrongClaimFalls(uint256 i, uint8 lie) public {
        (uint256 n, Ballot[10] memory b, uint8[] memory right) = ready();
        i %= 10;
        uint8[] memory said = new uint8[](10);
        for (uint256 k; k < 10; ++k) said[k] = right[k];
        said[i] = lie % 4;
        claim(n, said);
        assertEq(vault.pot(), 1 ether); // the bond is not part of it
        assertEq(vault.bonds(), 0.05 ether);
        for (uint256 k; k < 10; ++k) {
            if (k == i && said[i] != right[i]) continue;
            vm.expectRevert("the claim is right");
            this.refuteAs(n, k, b[k], said);
        }
        if (said[i] == right[i]) return;
        vm.prank(bob);
        this.refuteAs(n, i, b[i], said);
        assertEq(vault.bonds(), 0);
        assertEq(vault.getClaim(n).by, address(0));
        assertEq(vault.pot(), 1.025 ether); // half the bond
        vm.expectRevert("nobody counted");
        vault.settle();
        vault.claim{value: vault.bond()}(n, pack(right));
        skip(vault.window() - 1);
        vm.expectRevert("claim can be refuted");
        vault.settle();
        skip(1);
        vault.settle();
        assertEq(address(token).balance, 1.025 ether);
        vm.expectRevert("no claim");
        this.refuteAs(n, i, b[i], right);
    }

    function refuteAs(uint256 n, uint256 i, Ballot calldata b, uint8[] calldata said) external {
        refute(n, i, b, said);
    }

    function test_theRefuterGetsHalfTheBond() public {
        (uint256 n, Ballot[10] memory b,) = ready();
        claim(n, new uint8[](10));
        bytes32[] memory p = pack(new uint8[](10));
        vm.expectRevert("no such ballot");
        vault.refute(n, 1, b[0].u, b[0].c, b[0].nullifier, p);
        vm.expectRevert("no such ballot");
        vault.refute(n, 0, b[0].u, b[0].c ^ 1, b[0].nullifier, p);
        vm.expectRevert("no such ballot");
        vault.refute(n, 0, b[0].u, b[0].c, 99, p);
        vm.expectRevert("no claim");
        vault.refute(n + 1, 0, b[0].u, b[0].c, b[0].nullifier, p);
        vm.expectRevert("other options");
        vault.refute(n, 0, b[0].u, b[0].c, b[0].nullifier, pack(list(1)));
        vm.prank(bob);
        vault.refute(n, 0, b[0].u, b[0].c, b[0].nullifier, p);
        assertEq(bob.balance, 0.025 ether);
    }

    function test_claimRules() public {
        (uint256 n,, uint8[] memory right) = ready();
        bytes32[] memory p = pack(right);
        vm.expectRevert("not countable");
        vault.claim{value: 1 ether}(n, p);
        uint256[2] memory s = sign(vault.getRound(n).drandRound);
        uint256[2] memory earlier = sign(vault.getRound(n).drandRound - 1);
        vm.expectRevert("wrong signature");
        vault.light(n, earlier);
        vm.expectRevert("no beacon needed");
        vault.light(n + 1, s);
        vault.light(n, s);
        vm.expectRevert("no beacon needed");
        vault.light(n, s);
        vm.expectRevert(bytes("bond"));
        vault.claim{value: 0.05 ether - 1}(n, p);
        vm.expectRevert("length");
        vault.claim{value: 0.05 ether}(n, new bytes32[](2));
        vm.expectRevert("length");
        vault.claim{value: 0.05 ether}(n, new bytes32[](0));
        p[0] |= bytes32(uint256(1) << 20);
        vm.expectRevert("extra bits");
        vault.claim{value: 0.05 ether}(n, p);
        p[0] ^= bytes32(uint256(1) << 20);
        vault.lightAndClaim{value: 0.07 ether}(n, s, p); // more is taken too
        assertEq(vault.pot(), 1 ether);
        vm.expectRevert("claimed");
        vault.claim{value: 1 ether}(n, p);
        skip(vault.window());
        uint256 had = address(this).balance;
        vault.settle();
        assertEq(address(this).balance - had, 0.07 ether);
        vm.expectRevert("not countable");
        vault.claim{value: 1 ether}(n, p);
    }

    function test_theBondGrowsWithThePot() public {
        fundPot(1 ether);
        assertEq(vault.bond(), 0.05 ether);
        fundPot(0.4 ether);
        assertEq(vault.bond(), 0.07 ether);
        fundPot(98.6 ether);
        assertEq(vault.bond(), 5 ether); // no limit
        fundPot(800 ether);
        assertEq(vault.bond(), 45 ether);
    }

    function test_theWindow() public {
        assertEq(vault.window(), 8 hours);
        renew(300, 100, 100, address(0), 0);
        assertEq(vault.window(), 3 minutes);
    }

    /// drand never answers, or nobody counts: the pot is not stuck for good.
    function test_aRoundNobodyCountsEnds() public {
        (uint256 n,,) = ready();
        skip(30 days - 1);
        vm.expectRevert("nobody counted");
        vault.settle();
        skip(1);
        vault.settle();
        assertTrue(vault.getRound(n).settled);
        assertEq(vault.pot(), 1 ether);
    }

    /// A claimer that takes no money cannot hold up the round.
    function test_aClaimerThatRefusesItsBond() public {
        (uint256 n,, uint8[] memory right) = ready();
        vault.light(n, sign(vault.getRound(n).drandRound));
        new Refuses().claim{value: 0.05 ether}(vault, n, pack(right));
        skip(vault.window());
        vault.settle();
        assertEq(address(token).balance, 1.05 ether);
        assertEq(vault.bonds(), 0);
    }

    function test_noCallFromInsideAPayment() public {
        (uint256 n,, uint8[] memory right) = ready();
        vault.light(n, sign(vault.getRound(n).drandRound));
        uint256[] memory none;
        uint256[4] memory zero;
        bytes[8] memory calls = [
            abi.encodeCall(vault.join, (none)),
            abi.encodeCall(vault.leave, (none)),
            abi.encodeCall(vault.startRound, ()),
            abi.encodeCall(vault.claim, (n, pack(right))),
            abi.encodeCall(vault.refute, (n, 0, zero, 0, 0, pack(right))),
            abi.encodeCall(vault.settle, ()),
            abi.encodeCall(vault.executeBurn, ()),
            abi.encodeCall(vault.releaseBurn, ())
        ];
        for (uint256 i; i < calls.length; ++i) {
            uint256 snap = vm.snapshotState();
            Reenter r = new Reenter(vault, calls[i]);
            r.claim{value: 0.05 ether}(n, pack(right));
            skip(vault.window());
            vault.settle();
            assertEq(r.answer(), keccak256(abi.encodeWithSignature("Error(string)", "reentered")));
            assertEq(address(r).balance, 0.05 ether);
            vm.revertToState(snap);
        }
    }

    function test_settleNeedsEnoughGas() public {
        fundPot(1 ether);
        join(alice, 1, 1);
        toOpening(start());
        vm.expectRevert("more gas");
        vault.settle{gas: 300_000}();
        vault.settle();
    }

    /// The bits are counted in parallel: compare with counting them one by one, also in more than one word.
    function testFuzz_countingBits(uint256 seed, uint8 more) public {
        join(alice, 1, 1);
        fundPot(1 ether);
        uint256 n = start();
        uint256 total = more % 3 == 0 ? 128 : uint256(more) + 1;
        bytes32 slot = keccak256(abi.encode(n, ballotsSlot(n)));
        vm.store(address(vault), slot, bytes32(total)); // so many ballots, for this test only
        uint8[] memory said = new uint8[](total);
        uint256[4] memory count;
        for (uint256 i; i < total; ++i) {
            said[i] = seed % 5 == 0 ? uint8(seed % 4) : uint8(uint256(keccak256(abi.encode(seed, i))) % 4);
            ++count[said[i]];
        }
        toOpening(n);
        claim(n, said);
        uint256[4] memory got = vault.getClaim(n).count;
        for (uint256 o; o < 4; ++o) assertEq(got[o], count[o]);
    }

    /// What the README says: up to 128 honest ballots are counted for less than 400,000 gas, drand's key included.
    function test_countingAFullWordOfBallotsIsCheap() public {
        join(alice, 1, 1);
        fundPot(1 ether);
        uint256 n = start();
        vm.store(address(vault), keccak256(abi.encode(n, ballotsSlot(n))), bytes32(uint256(128)));
        toOpening(n);
        uint256[2] memory signature = sign(vault.getRound(n).drandRound);
        bytes32[] memory options = new bytes32[](1);
        options[0] = bytes32(type(uint256).max);
        vm.deal(address(this), 1 ether);
        uint256 before = gasleft();
        vault.lightAndClaim{value: 0.05 ether}(n, signature, options);
        uint256 used = before - gasleft();
        emit log_named_uint("128 ballots", used);
        assertEq(vault.getClaim(n).count[3], 128);
        assertLt(used + 21_000 + 4_000, 400_000); // with the transaction itself and its data
    }

    /// Where the contract keeps the list of ballots: found by looking, not written down.
    function ballotsSlot(uint256 n) internal returns (uint256 s) {
        for (s = 0; s < 64; ++s) {
            bytes32 slot = keccak256(abi.encode(n, s));
            bytes32 old = vm.load(address(vault), slot);
            vm.store(address(vault), slot, bytes32(uint256(3)));
            bool found = vault.ballots(n).length == 3;
            vm.store(address(vault), slot, old);
            if (found) return s;
        }
        revert("not found");
    }

    // ------------------------------------------------------------ buy back

    function test_burnSpendsInSlicesAtTheAveragePrice() public {
        pool();
        round(list(1));
        assertEq(vault.burnBudget(), 1 ether);
        assertEq(vault.pot(), 0);
        vm.expectRevert("too soon");
        vault.executeBurn();
        skip(30 minutes);
        vault.executeBurn();
        assertEq(vault.burnBudget(), 0.9 ether); // 1% of 10 BNB
        assertGt(token.balanceOf(address(0xdEaD)), 9_000 ether);
        vm.expectRevert("too soon");
        vault.executeBurn();

        // someone pushes the price up just before the next buy: the average says no
        (uint112 tokens, uint112 bnb,) = pancake.getReserves();
        skip(30 minutes);
        pancake.set(address(token), tokens * 9 / 10, bnb * 10 / 9);
        vm.expectRevert("min out");
        vault.executeBurn();

        // an old observation is not used: it starts again
        skip(2 days);
        vault.executeBurn();
        assertEq(vault.burnBudget(), 0.9 ether);
    }

    function test_aBurnThatNeverWorksGoesBackToThePot() public {
        pool();
        round(list(1));
        token.set(1, false); // the pool is no longer usable
        skip(1 hours);
        vm.expectRevert("no pool");
        vault.executeBurn();
        skip(30 days - 1 hours - 1);
        vm.expectRevert("still burning");
        vault.releaseBurn();
        skip(1);
        vault.releaseBurn();
        assertEq(vault.pot(), 1 ether);
        vm.expectRevert("still burning");
        vault.releaseBurn();
    }

    /// Money for a burn that waits is not paid out by a later round.
    function test_aLaterRoundLeavesTheBurnAlone() public {
        pool();
        round(list(1));
        uint256 at = vault.observedAt();
        fundPot(2 ether);
        round(list(3));
        assertEq(community.balance, 2 ether);
        assertEq(vault.burnBudget(), 1 ether);
        assertEq(vault.observedAt(), at);
    }

    function another(uint32 period) internal {
        renew(period, 1000, 1000, address(0), 0);
        join(alice, 1, 1);
    }

    /// Everything but the last call
    function decided(uint8 option) internal returns (uint256 n) {
        fundPot(1 ether);
        n = start();
        uint8[] memory o = new uint8[](10);
        for (uint256 i; i < 10; ++i) {
            o[i] = option;
            cast_(seal(i, option));
        }
        toOpening(n);
        claim(n, o);
        skip(vault.window());
    }

    /// A buy that waits goes on waiting for a day, and not a second longer.
    function test_borderOfAnOldObservation() public {
        pool();
        for (uint256 late; late < 2; ++late) {
            another(600);
            decided(1);
            vault.settle();
            uint256 at = vault.observedAt();
            decided(1);
            vm.warp(at + 1 days + late);
            vault.settle();
            assertEq(vault.observedAt(), late == 0 ? at : at + 1 days + 1);
            assertEq(vault.burnBudget(), 2 ether);
        }
    }

    event Settled(uint256 indexed n, SlowFuse.Option option, uint256 amount, bool done);
    event Burned(uint256 spent, uint256 minOut);

    function test_theLogSaysWhatHappened() public {
        pool();
        for (uint8 option; option < 4; ++option) {
            another(600);
            uint256 n = decided(option);
            vm.expectEmit(address(vault));
            emit Settled(n, SlowFuse.Option(option), option == 0 ? 0 : 1 ether, option != 0);
            vault.settle();
        }
    }

    function test_bordersOfABuyBack() public {
        vm.expectRevert("nothing to burn");
        vault.executeBurn();
        pool();
        another(600);
        decided(1);
        vault.settle();
        vm.warp(vault.observedAt() + 1 days); // the last second at which the old price still counts
        // 0.1 BNB at 100,000 tokens each, less 1% token fee and 4%
        uint256 minOut = ((uint256(100_000) << 112) * 0.1 ether >> 112) * 9_500 / 10_000;
        vm.expectEmit(address(vault));
        emit Burned(0.1 ether, minOut);
        vault.executeBurn();
        // a pool with nothing on one side is no pool
        pancake.set(address(token), 0, 10 ether);
        skip(1 hours);
        vm.expectRevert("no pool");
        vault.executeBurn();
    }

    /// Looking at the price again and again must not push the way back away.
    function test_releaseCountsFromTheLastBuy() public {
        pool();
        round(list(1));
        uint256 begin = vault.burnedAt();
        for (uint256 i; i < 14; ++i) {
            skip(2 days);
            vault.executeBurn(); // too long ago: only observes
        }
        assertEq(vault.burnBudget(), 1 ether);
        vm.warp(begin + 30 days - 1);
        vm.expectRevert("still burning");
        vault.releaseBurn();
        skip(1);
        vault.releaseBurn();
        assertEq(vault.pot(), 1 ether);
    }

    /// Crumbs bought in an emptied pool must not hold the rest of the money for ever.
    function test_dustBuysDoNotPutOffTheWayBack() public {
        pool();
        round(list(1));
        uint256 begin = vault.burnedAt();
        pancake.set(address(token), 1_000_000 ether, 1000); // all liquidity but dust is gone
        uint256 left = vault.burnBudget();
        for (uint256 i; i < 30; ++i) {
            vm.warp(begin + (i + 1) * 23 hours);
            vault.executeBurn();
        }
        assertLt(left - vault.burnBudget(), 1000);
        left = vault.burnBudget();
        vm.warp(begin + 30 days - 1);
        vm.expectRevert("still burning");
        vault.releaseBurn();
        skip(1);
        vault.releaseBurn();
        assertEq(vault.pot(), left);
    }

    function test_anEmptyListOfSeatsSetsNoPrice() public {
        renew(600, 1000, 1000, address(0), 0);
        vm.expectRevert("no seats");
        vault.join(new uint256[](0));
        assertEq(vault.seatPrice(), 0);
    }
}
