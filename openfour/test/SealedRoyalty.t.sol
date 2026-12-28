// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {SealedRoyalty} from "../src/SealedRoyalty.sol";
import {Opening} from "../src/Opening.sol";

contract OpeningHarness {
    function open(bytes calldata c, bytes32 sigma) external view returns (bytes32) {
        return Opening.open(c, sigma);
    }
}

contract SealedRoyaltyTest is Base {
    event Settled(uint256 indexed n, SealedRoyalty.Option option, uint256 amount, bool done);

    function test_opensRealTlockCiphertexts() public {
        string memory json = vm.readFile("test/vectors.json");
        bytes[] memory c = vm.parseJsonBytesArray(json, ".ciphertext");
        bytes32[] memory sigma = vm.parseJsonBytes32Array(json, ".sigma");
        bytes32[] memory message = vm.parseJsonBytes32Array(json, ".message");
        OpeningHarness h = new OpeningHarness();
        assertEq(c.length, 16);
        uint256 high;
        for (uint256 i; i < c.length; ++i) {
            assertEq(h.open(c[i], sigma[i]), message[i]);
            if (uint8(c[i][0]) & 0x20 != 0) ++high;
        }
        assertTrue(high != 0 && high != c.length); // both forms of the sign bit
        vm.expectRevert("wrong sigma");
        h.open(c[0], sigma[1]);
    }

    function test_setUpOnlyOnce() public {
        address weth = pancake.WETH();
        bytes memory p = params();
        vm.expectRevert("initialized");
        royalty.initialize(address(token), weth, address(0), new address[](0), p);
        vm.expectRevert("initialized");
        template.initialize(address(token), weth, address(0), new address[](0), p);
        SealedRoyalty c = clone();
        vm.expectRevert("quote must be WBNB");
        c.initialize(address(token), address(1), address(0), new address[](0), p);
        vm.expectRevert("vote period");
        c.initialize(address(token), weth, address(0), new address[](0), abi.encode(community, 60, 3600));
        vm.expectRevert("open period");
        c.initialize(address(token), weth, address(0), new address[](0), abi.encode(community, 600, 60));
        vm.expectRevert("community");
        c.initialize(address(token), weth, address(0), new address[](0), abi.encode(address(0), 600, 3600));
        assertEq(royalty.authorWallet(), address(0));
        assertEq(royalty.taxVaultToken(), address(token));
        assertEq(royalty.moduleEncodeSchema().params.length, 3);
    }

    function test_startNeedsAPotAndNoRunningRound() public {
        vm.expectRevert("pot too small");
        royalty.startRound{value: 0.01 ether}();
        fundPot(1 ether);
        start();
        vm.expectRevert("round running");
        royalty.startRound{value: 0.01 ether}();
    }

    function run(uint8 option) internal returns (uint256 n) {
        fundPot(1 ether);
        n = start();
        Sealed memory a = seal("alice", option);
        cast_(a, 20_000 ether);
        toOpening(n);
        open(n, a);
        toSettle(n);
        royalty.settle();
    }

    function test_keep() public {
        run(0);
        assertEq(royalty.pot(), 1 ether);
        vm.expectRevert("not settleable");
        royalty.settle();
    }

    function test_holders() public {
        run(2);
        assertEq(address(token).balance, 1 ether);
        assertEq(royalty.pot(), 0);
    }

    function test_settleNeedsEnoughGas() public {
        fundPot(1 ether);
        uint256 n = start();
        toSettle(n);
        vm.expectRevert("more gas");
        royalty.settle{gas: 200_000}();
        royalty.settle();
    }

    function test_holdersKeepsThePotWhenTheTokenRefuses() public {
        token.set(1, true);
        run(2);
        assertEq(royalty.pot(), 1 ether);
    }

    function test_community() public {
        run(3);
        assertEq(community.balance, 1 ether);
    }

    function test_burnWithoutAPoolKeeps() public {
        run(1);
        assertEq(royalty.burnBudget(), 0);
        assertEq(royalty.pot(), 1 ether);
    }

    function test_burnSpendsInSlicesAtTheAveragePrice() public {
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        run(1);
        assertEq(royalty.burnBudget(), 1 ether);
        assertEq(royalty.pot(), 0);
        vm.expectRevert("too soon");
        royalty.executeBurn();
        skip(30 minutes);
        royalty.executeBurn();
        assertEq(royalty.burnBudget(), 0.9 ether); // 1% of 10 BNB
        assertGt(token.balanceOf(address(0xdEaD)), 9_000 ether);
        vm.expectRevert("too soon");
        royalty.executeBurn();

        // someone pushes the price up just before the next buy: the average says no
        (uint112 tokens, uint112 bnb,) = pancake.getReserves();
        skip(30 minutes);
        pancake.set(address(token), tokens * 9 / 10, bnb * 10 / 9);
        vm.expectRevert("min out");
        royalty.executeBurn();

        // an old observation is not used: it starts again
        skip(2 days);
        royalty.executeBurn();
        assertEq(royalty.burnBudget(), 0.9 ether);
    }

    function test_belowQuorumKeeps() public {
        fundPot(1 ether);
        uint256 n = start();
        Sealed memory a = seal("alice", 3);
        cast_(a, 8_999 ether);
        toOpening(n);
        open(n, a);
        toSettle(n);
        royalty.settle();
        assertEq(community.balance, 0);
    }

    function test_unopenedVotesDoNotCount() public {
        fundPot(1 ether);
        uint256 n = start();
        Sealed memory a = seal("alice", 3);
        Sealed memory b = seal("bob", 2);
        cast_(a, 20_000 ether);
        cast_(b, 80_000 ether);
        toOpening(n);
        open(n, a);
        toSettle(n);
        royalty.settle();
        assertEq(community.balance, 1 ether);
    }

    function tie(bool drawn) internal returns (uint256) {
        fundPot(1 ether);
        uint256 n = start();
        Sealed memory a = seal("alice", 2);
        Sealed memory b = seal("bob", 3);
        cast_(a, 20_000 ether);
        cast_(b, 20_000 ether);
        if (drawn) {
            vm.warp(royalty.getRound(n).closeAt);
            engine.draw(royalty.getRound(n).engineRound);
            assertTrue(wrapper.fulfill(1, 12345));
        }
        toOpening(n);
        open(n, a);
        open(n, b);
        toSettle(n);
        royalty.settle();
        return address(token).balance + community.balance;
    }

    function test_tieWithANumberPicksOneOfTheTied() public {
        assertEq(tie(true), 1 ether);
    }

    function test_tieWithoutANumberKeeps() public {
        assertEq(tie(false), 0);
    }

    function test_openingRules() public {
        fundPot(1 ether);
        uint256 n = start();
        Sealed memory a = seal("alice", 3);
        cast_(a, 20_000 ether);
        // bob copies alice's ciphertext: he cannot know what it says, and it will not count
        (address bob, uint256 key) = makeAddrAndKey("bob");
        Sealed memory b =
            Sealed(bob, key, a.ciphertext, a.sigma, sign(key, royalty.getRound(n).engineRound, a.ciphertext));
        cast_(b, 80_000 ether);
        Sealed memory bad = seal("carol", 4);
        cast_(bad, 1 ether);

        vm.expectRevert("not opening");
        open(n, a);
        toOpening(n);
        vm.expectRevert("wrong sigma");
        royalty.open(n, a.voter, a.ciphertext, bytes32(uint256(1)));
        vm.expectRevert("no such vote");
        royalty.open(n, a.voter, bad.ciphertext, a.sigma);
        vm.expectRevert("sealed for another voter or round");
        open(n, b);
        vm.expectRevert("bad vote");
        open(n, bad);
        open(n, a);
        vm.expectRevert("no such vote");
        open(n, a);
        assertEq(royalty.getRound(n).weight[3], 20_000 ether);
        toSettle(n);
        vm.expectRevert("not opening");
        open(n, a);
    }

    function test_votingLocksUntilOpened() public {
        fundPot(1 ether);
        uint256 n = start();
        Sealed memory a = seal("alice", 3);
        cast_(a, 20_000 ether);
        vm.startPrank(a.voter);
        vm.expectRevert("voted");
        royalty.vote(a.ciphertext, 0, a.signature);
        vm.warp(royalty.getRound(n).closeAt);
        vm.expectRevert("locked");
        royalty.unlock();
        vm.stopPrank();
        Sealed memory late = seal("dave", 1);
        vm.expectRevert("voting closed");
        royalty.vote(late.ciphertext, 0, late.signature);
        toOpening(n);
        open(n, a);
        vm.startPrank(a.voter);
        royalty.unlock();
        royalty.unlock(); // nothing left
        vm.stopPrank();
        assertEq(token.balanceOf(a.voter), 20_000 ether);
    }

    function test_withheldVoteKeepsTheTokensLocked() public {
        fundPot(1 ether);
        uint256 n = start();
        uint40 closeAt = royalty.getRound(n).closeAt;
        Sealed memory a = seal("alice", 3);
        cast_(a, 20_000 ether);
        toSettle(n);
        royalty.settle();
        start();
        Sealed memory again = seal("alice", 2);
        vm.startPrank(a.voter);
        vm.expectRevert("earlier vote unopened");
        royalty.vote(again.ciphertext, 0, again.signature);
        vm.warp(closeAt + 30 days - 1);
        vm.expectRevert("locked");
        royalty.unlock();
        vm.warp(closeAt + 30 days);
        royalty.unlock();
        vm.stopPrank();
    }

    function test_voteNeedsWeightAndASignature() public {
        fundPot(1 ether);
        start();
        Sealed memory a = seal("alice", 3);
        vm.prank(a.voter);
        vm.expectRevert("no vote");
        royalty.vote(a.ciphertext, 0, a.signature);
        token.mint(a.voter, 1 ether);
        vm.startPrank(a.voter);
        token.approve(address(royalty), 1 ether);
        vm.expectRevert("bad signature");
        royalty.vote(a.ciphertext, 1 ether, new bytes(65));
        vm.stopPrank();
    }

    function test_publishingTheEnvelopeFirstDoesNotBlockTheVoter() public {
        fundPot(1 ether);
        uint256 n = start();
        Sealed memory a = seal("alice", 3);
        SealDrawEngineEnvelope(a, royalty.getRound(n).engineRound);
        cast_(a, 20_000 ether);
        toOpening(n);
        open(n, a);
        assertEq(royalty.getRound(n).weight[3], 20_000 ether);
    }

    function SealDrawEngineEnvelope(Sealed memory s, uint256 roundId) internal {
        bytes memory call =
            abi.encodeWithSignature("submit(uint256,(address,uint8,bytes,bytes,bytes32[])[])", roundId, envelopes(s));
        vm.prank(address(0xF00));
        (bool ok,) = address(engine).call(call);
        assertTrue(ok);
        assertTrue(engine.hasSealed(roundId, s.voter));
    }

    function envelopes(Sealed memory s) internal pure returns (Env[] memory e) {
        e = new Env[](1);
        e[0] = Env(s.voter, 0, s.ciphertext, s.signature, new bytes32[](0));
    }

    struct Env {
        address voter;
        uint8 side;
        bytes ciphertext;
        bytes signature;
        bytes32[] proof;
    }

    function test_gasOfOpenAndSettle() public {
        fundPot(1 ether);
        uint256 n = start();
        Sealed memory a = seal("alice", 3);
        cast_(a, 20_000 ether);
        toOpening(n);
        uint256 g = gasleft();
        open(n, a);
        emit log_named_uint("open gas", g - gasleft());
        toSettle(n);
        g = gasleft();
        royalty.settle();
        emit log_named_uint("settle gas", g - gasleft());
    }
}
