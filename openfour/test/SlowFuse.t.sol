// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {SlowFuse} from "../src/SlowFuse.sol";

contract SlowFuseTest is Base {
    function test_setUpOnlyOnce() public {
        address weth = pancake.WETH();
        bytes memory p = params();
        vm.expectRevert("initialized");
        vault.initialize(address(token), weth, address(0), new address[](0), p);
        vm.expectRevert("initialized");
        template.initialize(address(token), weth, address(0), new address[](0), p);
        SlowFuse c = clone();
        vm.expectRevert("quote must be WBNB");
        c.initialize(address(token), address(1), address(0), new address[](0), p);
        vm.expectRevert("vote period");
        c.initialize(address(token), weth, address(0), new address[](0), abi.encode(community, 60));
        vm.expectRevert("community");
        c.initialize(address(token), weth, address(0), new address[](0), abi.encode(address(0), 600));
        assertEq(vault.authorWallet(), address(0));
        assertEq(vault.taxVaultToken(), address(token));
        assertEq(vault.moduleEncodeSchema().params.length, 2);
    }

    function test_startNeedsAPotAndNoRunningRound() public {
        vm.expectRevert("pot too small");
        vault.startRound();
        fundPot(1 ether);
        start();
        vm.expectRevert("round running");
        vault.startRound();
    }

    function run(uint8 option) internal returns (uint256 n) {
        fundPot(1 ether);
        n = start();
        SlowFuse.Ballot memory a = seal("alice", option);
        cast_(a, 20_000 ether);
        toOpening(n);
        open(n, a);
        vault.settle();
    }

    function test_keep() public {
        run(0);
        assertEq(vault.pot(), 1 ether);
        vm.expectRevert("not settleable");
        vault.settle();
    }

    function test_holders() public {
        run(2);
        assertEq(address(token).balance, 1 ether);
        assertEq(vault.pot(), 0);
    }

    function test_settleNeedsEnoughGas() public {
        fundPot(1 ether);
        uint256 n = start();
        toOpening(n);
        vm.expectRevert("more gas");
        vault.settle{gas: 200_000}();
        vault.settle();
    }

    function test_holdersKeepsThePotWhenTheTokenRefuses() public {
        token.set(1, true);
        run(2);
        assertEq(vault.pot(), 1 ether);
    }

    function test_community() public {
        run(3);
        assertEq(community.balance, 1 ether);
    }

    function test_burnWithoutAPoolKeeps() public {
        run(1);
        assertEq(vault.burnBudget(), 0);
        assertEq(vault.pot(), 1 ether);
    }

    function test_burnSpendsInSlicesAtTheAveragePrice() public {
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        run(1);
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
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        run(1);
        assertEq(vault.burnBudget(), 1 ether);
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

    /// Looking at the price again and again must not push the way back away, and new money gets its own 30 days.
    function test_releaseCountsFromTheLastBuy() public {
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        run(1);
        uint256 begin = vm.getBlockTimestamp(); // block.timestamp may be read later than written
        for (uint256 i; i < 14; ++i) {
            skip(2 days);
            vault.executeBurn(); // too long ago: only observes
        }
        assertEq(vault.burnBudget(), 1 ether);
        run(1); // more money, a day or so later
        assertEq(vault.burnBudget(), 2 ether);
        vm.warp(begin + 31 days);
        vm.expectRevert("still burning");
        vault.releaseBurn();
        skip(30 days);
        vault.releaseBurn();
        assertEq(vault.pot(), 2 ether);
    }

    function test_aStaleObservationIsReplacedWhenMoneyComes() public {
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        run(1);
        skip(2 days);
        run(1);
        assertEq(vault.observedAt(), block.timestamp);
        assertEq(vault.burnedAt(), block.timestamp);
    }

    function test_belowQuorumKeeps() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot memory a = seal("alice", 3);
        cast_(a, 8_999 ether);
        toOpening(n);
        vault.settle(); // no ballot needs opening
        assertEq(community.balance, 0);
        assertTrue(vault.getRound(n).settled);
    }

    // ------------------------------------------------------------ the voter cannot take a ballot back

    /// The weakness of the first version: a voter waited for the others and then hid a losing ballot.
    function test_aLosingVoterCannotHideTheBallot() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot memory cheat = seal("cheat", 2);
        SlowFuse.Ballot memory a = seal("alice", 3);
        SlowFuse.Ballot memory b = seal("bob", 3);
        cast_(cheat, 30_000 ether);
        cast_(a, 20_000 ether);
        cast_(b, 20_000 ether);
        toOpening(n);
        open(n, a);
        open(n, b);
        // 40,000 to 0, but 30,000 are closed: that is not enough to change it, so the result stands
        vault.settle();
        assertEq(community.balance, 1 ether);
    }

    function test_aClosedBallotThatCouldDecideHoldsTheResultUntilAnyoneOpensIt() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot memory cheat = seal("cheat", 2);
        SlowFuse.Ballot memory a = seal("alice", 3);
        cast_(cheat, 20_001 ether);
        cast_(a, 20_000 ether);
        toOpening(n);
        open(n, a);
        vm.expectRevert("open more ballots");
        vault.settle();
        vm.prank(a.voter); // not the cheat
        this.openAs(n, cheat);
        vault.settle();
        assertEq(address(token).balance, 1 ether);
        assertEq(community.balance, 0);
    }

    function openAs(uint256 n, SlowFuse.Ballot calldata b) external {
        open(n, b);
    }

    /// Whatever a voter sends, it is refused at once or it opens as one of the four options.
    function testFuzz_noBallotIsUnopenable(uint256 i, uint8 c, address voter) public {
        vm.assume(voter != address(0) && voter != address(vault) && voter != address(token));
        fundPot(1 ether);
        uint256 n = start();
        i = bound(i, 0, 7) * 4;
        c = c % 16 == 0 ? c / 16 + 4 : c % 4;
        SlowFuse.Ballot memory b =
            SlowFuse.Ballot(voter, [points[i], points[i + 1], points[i + 2], points[i + 3]], c);
        token.mint(voter, 20_000 ether);
        vm.deal(voter, 1 ether);
        vm.startPrank(voter);
        token.approve(address(vault), 20_000 ether);
        if (c > 3) {
            vm.expectRevert("bad ballot");
            vault.vote{value: 0.0004 ether}(b.u, b.c, 20_000 ether);
            return;
        }
        vault.vote{value: 0.0004 ether}(b.u, b.c, 20_000 ether);
        vm.stopPrank();
        toOpening(n);
        open(n, b);
        uint256[4] memory w = vault.getRound(n).weight;
        assertEq(w[0] + w[1] + w[2] + w[3], 20_000 ether);
        vault.settle();
    }

    function test_damagedBallotsAreRefusedWhenCast() public {
        fundPot(1 ether);
        start();
        SlowFuse.Ballot memory b = seal("mallory", 1);
        token.mint(b.voter, 1 ether);
        vm.deal(b.voter, 1 ether);
        vm.startPrank(b.voter);
        token.approve(address(vault), 1 ether);
        uint256[4] memory zero;
        vm.expectRevert("bad ballot");
        vault.vote{value: 0.0004 ether}(zero, b.c, 1 ether);
        b.u[2] ^= 1;
        vm.expectRevert("bad ballot");
        vault.vote{value: 0.0004 ether}(b.u, b.c, 1 ether);
        vm.stopPrank();
    }

    /// The same (u, c) means something unrelated for another voter, round or vault.
    function test_aCopiedBallotIsNotACopiedVote() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot memory a = seal("alice", 3);
        cast_(a, 1 ether);
        uint256 same;
        uint64 round = vault.getRound(n).drandRound;
        for (uint256 i = 1; i <= 64; ++i) {
            if (vault.peek(round, sign(round), a.u, a.c, vault.context(n, address(uint160(i)))) == SlowFuse.Option(3)) {
                ++same;
            }
        }
        assertGt(same, 4); // 16 expected by chance
        assertLt(same, 32);
        assertTrue(vault.context(n, a.voter) != vault.context(n + 1, a.voter));
        assertTrue(vault.context(n, a.voter) != template.context(n, a.voter));
    }

    // ------------------------------------------------------------ opening

    function test_openingRules() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot memory a = seal("alice", 3);
        cast_(a, 20_000 ether);
        uint64 round = vault.getRound(n).drandRound;
        uint256[2] memory good = sign(round);
        uint256[2] memory earlier = sign(round - 1);
        SlowFuse.Ballot memory nobody = seal("nobody", 1);
        vm.expectRevert("no beacon yet");
        vault.open(n, one(a));
        vm.expectRevert("wrong signature");
        vault.light(n, earlier);
        vm.expectRevert("wrong signature");
        vault.light(n, [uint256(1), 2]);
        vm.expectRevert("no beacon needed");
        vault.light(n + 1, good);
        toOpening(n);
        vault.light(n, good);
        vm.expectRevert("no beacon needed");
        vault.light(n, good);

        SlowFuse.Ballot memory lie = seal("alice", 2);
        vm.expectRevert("no such vote");
        vault.open(n, one(lie));
        lie = a;
        lie.c ^= 1;
        vm.expectRevert("no such vote");
        vault.open(n, one(lie));
        a.c ^= 1; // memory references: put it back
        vm.expectRevert("no such vote");
        vault.open(n, one(nobody));

        SlowFuse.Ballot[] memory twice = new SlowFuse.Ballot[](2);
        (twice[0], twice[1]) = (a, a);
        vault.open(n, twice);
        vault.open(n, one(a));
        assertEq(vault.getRound(n).weight[3], 20_000 ether);
        vault.settle();
        vm.expectRevert("settled");
        vault.open(n, one(a));
    }

    function test_resultWaitsForDrand() public {
        fundPot(1 ether);
        uint256 n = start();
        cast_(seal("alice", 3), 20_000 ether);
        vm.warp(vault.getRound(n).openFrom - 1);
        vm.expectRevert("not settleable");
        vault.settle();
        vm.warp(vault.getRound(n).openFrom);
        vm.expectRevert("open more ballots");
        vault.settle();
        // drand never answers, or nobody opens: the pot is not stuck for good
        skip(30 days - 1);
        vm.expectRevert("open more ballots");
        vault.settle();
        skip(1);
        vault.settle();
        assertEq(vault.pot(), 1 ether);
    }

    function test_votingClosesBeforeTheRoundIsPublic() public {
        fundPot(1 ether);
        for (uint256 i; i < 7; ++i) {
            uint256 n = start();
            SlowFuse.Round memory r = vault.getRound(n);
            assertGe(r.openFrom, r.closeAt + 5 minutes);
            assertLt(r.openFrom, r.closeAt + 5 minutes + 3);
            toOpening(n);
            vault.settle();
            skip(1);
        }
    }

    // ------------------------------------------------------------ result

    function test_tieIsDecidedByTheBeacon() public {
        uint256 holders;
        for (uint256 i; i < 16; ++i) {
            fundPot(1 ether);
            uint256 n = start();
            SlowFuse.Ballot memory a = seal(string(abi.encode("a", i)), 2);
            SlowFuse.Ballot memory b = seal(string(abi.encode("b", i)), 3);
            cast_(a, 20_000 ether);
            cast_(b, 20_000 ether);
            toOpening(n);
            open(n, a);
            vm.expectRevert("open more ballots");
            vault.settle();
            open(n, b);
            vault.settle();
            assertEq(vault.pot(), 0);
            holders = address(token).balance / 1 ether;
        }
        assertGt(holders, 2);
        assertLt(holders, 14);
        assertEq(community.balance + address(token).balance, 16 ether);
    }

    /// A lead equal to the closed weight is not enough: the closed ballot could still make it a tie.
    function test_aLeadMustBeLargerThanTheClosedWeight() public {
        for (uint256 more; more < 2; ++more) {
            fundPot(1 ether);
            uint256 n = start();
            SlowFuse.Ballot memory a = seal(string(abi.encode("a", more)), 3);
            SlowFuse.Ballot memory b = seal(string(abi.encode("b", more)), 0);
            SlowFuse.Ballot memory c = seal(string(abi.encode("c", more)), 2);
            cast_(a, 40_000 ether + more);
            cast_(b, 15_000 ether);
            cast_(c, 25_000 ether);
            toOpening(n);
            open(n, a);
            open(n, b);
            if (more == 0) {
                vm.expectRevert("open more ballots");
                vault.settle();
                open(n, c);
            }
            vault.settle();
            assertEq(community.balance, (more + 1) * 1 ether);
        }
    }

    function test_aFourWayTieHasOneWinner() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot[4] memory b;
        for (uint8 i; i < 4; ++i) {
            b[i] = seal(string(abi.encode("v", i)), i);
            cast_(b[i], 20_000 ether);
        }
        toOpening(n);
        for (uint256 i; i < 4; ++i) {
            open(n, b[i]);
        }
        uint256 winner = uint256(keccak256(abi.encode(vault.getRound(n).beacon))) % 4;
        vault.settle();
        assertEq(address(token).balance, winner == 2 ? 1 ether : 0);
        assertEq(community.balance, winner == 3 ? 1 ether : 0);
    }

    /// Settling early gives the same result as opening everything.
    function testFuzz_earlyResultIsTheFullResult(uint256 seed) public {
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot[5] memory b;
        uint256[4] memory total;
        for (uint256 i; i < 5; ++i) {
            uint8 option = uint8(uint256(keccak256(abi.encode(seed, i))) % 4);
            uint256 weight = (1 + uint256(keccak256(abi.encode(seed, i, "w"))) % 5) * 10_000 ether;
            b[i] = seal(string(abi.encode("v", i)), option);
            cast_(b[i], weight);
            total[option] += weight;
        }
        toOpening(n);
        uint256 opened;
        while (true) {
            uint256 before = vm.snapshotState();
            try vault.settle() {
                break;
            } catch {
                vm.revertToState(before);
                open(n, b[opened++]);
            }
        }
        uint256 done = community.balance != 0 ? 3 : address(token).balance != 0 ? 2 : vault.burnBudget() != 0 ? 1 : 0;
        for (uint256 o; o < 4; ++o) {
            assertLe(total[o], total[done]);
        }
    }

    // ------------------------------------------------------------ tokens

    function test_tokensComeBackOpenedOrNot() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot memory a = seal("alice", 3);
        cast_(a, 20_000 ether);
        uint256 closeAt = vault.getRound(n).closeAt;
        vm.deal(a.voter, 1 ether);
        vm.startPrank(a.voter);
        vm.expectRevert("voted");
        vault.vote{value: 0.0004 ether}(a.u, a.c, 0);
        vm.warp(closeAt);
        vm.expectRevert("voting closed");
        vault.vote{value: 0.0004 ether}(a.u, a.c, 0);
        vm.warp(closeAt + 15 minutes - 1);
        vm.expectRevert("locked");
        vault.unlock();
        skip(1);
        vault.unlock();
        vault.unlock(); // nothing left
        vm.stopPrank();
        assertEq(token.balanceOf(a.voter), 20_000 ether);
        open(n, a); // still counts
        vault.settle();
        assertEq(community.balance, 1 ether);
    }

    function test_lockedTokensVoteAgain() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot memory a = seal("alice", 0);
        cast_(a, 20_000 ether);
        toOpening(n);
        open(n, a);
        vault.settle();
        n = start();
        a = seal("alice", 3);
        vm.deal(a.voter, 1 ether);
        vm.prank(a.voter);
        vault.vote{value: 0.0004 ether}(a.u, a.c, 0);
        assertEq(vault.getRound(n).cast, 20_000 ether);
        toOpening(n);
        open(n, a);
        vault.settle();
        assertEq(community.balance, 1 ether);
    }

    function test_everyBallotPaysForItsOpening() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot memory a = seal("alice", 3);
        SlowFuse.Ballot memory b = seal("bob", 0);
        vm.deal(a.voter, 1 ether);
        vm.startPrank(a.voter);
        vm.expectRevert("opening fee");
        vault.vote(a.u, a.c, 1 ether);
        vm.expectRevert("opening fee");
        vault.vote{value: 0.0005 ether}(a.u, a.c, 1 ether);
        vm.stopPrank();
        cast_(a, 20_000 ether);
        cast_(b, 10_000 ether);
        assertEq(vault.openFees(), 0.0008 ether);
        assertEq(vault.pot(), 1 ether); // fees are not part of the pot
        toOpening(n);
        uint256 before = address(this).balance;
        open(n, a);
        open(n, a); // paid once
        assertEq(address(this).balance - before, 0.0004 ether);
        vm.prank(b.voter);
        vm.expectRevert("nothing to take back");
        vault.takeBack(n, b.voter);
        vault.settle();
        before = b.voter.balance;
        vm.startPrank(b.voter);
        vault.takeBack(n, b.voter);
        vm.expectRevert("nothing to take back");
        vault.takeBack(n, b.voter);
        vm.stopPrank();
        assertEq(b.voter.balance - before, 0.0004 ether);
        vm.prank(a.voter);
        vm.expectRevert("nothing to take back");
        vault.takeBack(n, b.voter);
        assertEq(vault.openFees(), 0);
        assertEq(address(vault).balance, 0);
    }

    function test_aSecondBurnDoesNotDelayTheFirst() public {
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        fundPot(1 ether);
        run(1);
        uint256 at = vault.observedAt();
        run(1); // voting takes a day here, so shorten the wait to look inside it
        assertEq(vault.observedAt(), block.timestamp); // over a day: a new observation
        vault = clone();
        vault.initialize(address(token), pancake.WETH(), address(0), new address[](0), abi.encode(community, 600));
        fundPot(2 ether);
        run(1);
        at = vault.observedAt();
        run(1);
        assertLt(at, block.timestamp);
        assertEq(vault.observedAt(), at); // the first wait goes on
        assertEq(vault.burnBudget(), 4 ether);
    }

    function test_voteNeedsTokens() public {
        fundPot(1 ether);
        start();
        SlowFuse.Ballot memory a = seal("alice", 3);
        vm.deal(a.voter, 1 ether);
        vm.prank(a.voter);
        vm.expectRevert("no tokens");
        vault.vote{value: 0.0004 ether}(a.u, a.c, 0);
    }

    function test_gas() public {
        fundPot(1 ether);
        uint256 g = gasleft();
        uint256 n = start();
        emit log_named_uint("start", g - gasleft());
        SlowFuse.Ballot memory a = seal("alice", 3);
        token.mint(a.voter, 20_000 ether);
        vm.deal(a.voter, 1 ether);
        vm.startPrank(a.voter);
        token.approve(address(vault), 20_000 ether);
        g = gasleft();
        vault.vote{value: 0.0004 ether}(a.u, a.c, 20_000 ether);
        emit log_named_uint("vote", g - gasleft());
        vm.stopPrank();
        toOpening(n);
        uint256[2] memory s = sign(vault.getRound(n).drandRound);
        g = gasleft();
        vault.light(n, s);
        emit log_named_uint("light", g - gasleft());
        g = gasleft();
        vault.open(n, one(a));
        emit log_named_uint("open one", g - gasleft());
        g = gasleft();
        vault.settle();
        emit log_named_uint("settle", g - gasleft());
    }
}
