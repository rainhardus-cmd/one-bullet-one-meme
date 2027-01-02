// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {SlowFuse} from "../src/SlowFuse.sol";

/// Random calls in any order. Every wei that leaves the vault is matched to a decided option or a bond.
contract InvariantTest is Base {
    uint256 public received;
    uint256 public paidOut;
    uint256 public spentOnBurn;
    uint256 public toCreator;
    address creator = makeAddr("creator");
    uint256 fresh = 1;
    uint256 nullifiers = 1;
    address[3] owners = [makeAddr("a"), makeAddr("b"), makeAddr("c")];
    mapping(uint256 n => Ballot[]) cast;
    mapping(uint256 n => uint8[]) said; // the standing claim

    function setUp() public override {
        super.setUp();
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        renew(1 days, 100, 30, creator, 2500);
        vm.prank(address(0xbeef));
        token.transfer(address(1), 1);
        targetSender(address(0x5E4D)); // the fuzzer must not call as the vault itself
        targetContract(address(this));
        bytes4[] memory s = new bytes4[](10);
        s[0] = this.fund.selector;
        s[1] = this.begin.selector;
        s[2] = this.doVote.selector;
        s[3] = this.doClaim.selector;
        s[4] = this.doSettle.selector;
        s[5] = this.doBurn.selector;
        s[6] = this.doJoin.selector;
        s[7] = this.doLeave.selector;
        s[8] = this.doRelease.selector;
        s[9] = this.doRefute.selector;
        targetSelector(FuzzSelector(address(this), s));
    }

    function fund(uint96 amount) external {
        uint256 a = bound(amount, 0, 2 ether);
        fundPot(a);
        received += a;
    }

    function begin() external {
        try vault.startRound() {} catch {}
    }

    function doJoin(uint8 who) external {
        if (vault.frozen()) return;
        address a = owners[who % 3];
        if (vault.seatsOf(a) == 30) return;
        uint256 price = 10_000 ether;
        if (token.balanceOf(a) < price) {
            if (token.balanceOf(address(0xbeef)) < price) return;
            deal_(a, price);
        }
        uint256[] memory l = new uint256[](1);
        l[0] = fresh++;
        vm.startPrank(a);
        token.approve(address(vault), price);
        vault.join(l);
        vm.stopPrank();
    }

    function doLeave(uint8 i) external {
        uint256 count = vault.seatCount();
        if (count == 0 || vault.frozen()) return;
        uint256[] memory l = new uint256[](1);
        l[0] = i % count;
        (address a,) = vault.seatAt(l[0]);
        if (a == address(0)) return;
        uint256 had = token.balanceOf(a);
        vm.prank(a);
        vault.leave(l);
        assertEq(token.balanceOf(a) - had, vault.seatPrice());
    }

    function doVote(uint8 option) external {
        uint256 n = vault.roundCount();
        if (n == 0 || block.timestamp >= vault.getRound(n).closeAt) return;
        if (!vault.frozen()) vm.warp(vault.getRound(n).freezeAt);
        Ballot memory b = seal(nullifiers++, option % 4);
        cast_(b);
        cast[n].push(b);
    }

    /// Right, or wrong about one ballot
    function doClaim(uint8 wrong, uint8 i) external {
        uint256 n = vault.roundCount();
        if (n == 0 || vault.getRound(n).settled || vault.getClaim(n).by != address(0)) return;
        if (block.timestamp < vault.getRound(n).openFrom) toOpening(n);
        uint8[] memory o = new uint8[](cast[n].length);
        for (uint256 k; k < o.length; ++k) o[k] = cast[n][k].option;
        if (o.length != 0 && wrong % 3 != 0) o[i % o.length] = (o[i % o.length] + wrong % 3) % 4;
        claim(n, o);
        said[n] = o;
    }

    /// An honest watcher looks before the window ends, every time.
    function watch(uint256 n) internal returns (bool fell) {
        if (n == 0 || vault.getClaim(n).by == address(0) || vault.getRound(n).settled) return false;
        uint8[] memory o = said[n];
        for (uint256 i; i < o.length; ++i) {
            if (o[i] != cast[n][i].option) {
                uint256 had = address(this).balance;
                uint256 bond = vault.bonds();
                refute(n, i, cast[n][i], o);
                assertEq(address(this).balance - had, bond / 2);
                received += bond - bond / 2; // the other half is the pot's now
                return true;
            }
        }
    }

    function doRefute() external {
        watch(vault.roundCount());
    }

    function doSettle() external {
        uint256 n = vault.roundCount();
        if (n == 0 || vault.getRound(n).settled) return;
        watch(n);
        if (block.timestamp < vault.getRound(n).openFrom) toOpening(n);
        skip(vault.window());
        uint256 c = community.balance;
        uint256 h = address(token).balance;
        uint256 budget = vault.burnBudget();
        uint256 pot = vault.pot();
        bool counted = vault.getClaim(n).by != address(0);
        uint256 part;
        if (counted && cast[n].length >= vault.getRound(n).quorum) part = (pot - vault.shared()) / 4;
        try vault.settle() {}
        catch {
            assertFalse(counted);
            return;
        }
        assertEq(creator.balance, toCreator + part);
        toCreator += part;
        pot -= part;
        // the result is the one the voters chose
        uint256[4] memory votes;
        for (uint256 i; i < cast[n].length; ++i) ++votes[cast[n][i].option];
        uint256 won = community.balance != c ? 3 : address(token).balance != h ? 2 : vault.burnBudget() != budget ? 1 : 0;
        if (won != 0) {
            assertEq(vault.pot(), 0);
            assertGe(cast[n].length, vault.getRound(n).quorum);
            for (uint256 o; o < 4; ++o) assertLe(votes[o], votes[won]);
            if (won != 1) paidOut += pot;
        } else {
            assertEq(vault.pot(), pot);
        }
    }

    function doRelease() external {
        uint256 pot = vault.pot();
        uint256 budget = vault.burnBudget();
        try vault.releaseBurn() {
            assertEq(vault.pot(), pot + budget);
        } catch {}
    }

    function doBurn(uint32 wait) external {
        skip(bound(wait, 0, 3 hours));
        if (vault.burnBudget() == 0) return;
        uint256 before = address(vault).balance;
        try vault.executeBurn() {
            spentOnBurn += before - address(vault).balance;
        } catch {}
    }

    function invariant_moneyLeavesOnlyByADecidedOption() public view {
        assertEq(address(vault).balance - vault.bonds(), received - paidOut - spentOnBurn - toCreator);
        assertEq(community.balance + address(token).balance, paidOut);
        assertGe(address(vault).balance, vault.burnBudget() + vault.bonds());
        // never more than a quarter of all money that ever came, however often it was voted on
        assertLe(creator.balance * 4, received);
        assertLe(vault.shared(), vault.pot());
    }

    /// Every seat has its tokens, and nothing else is there.
    function invariant_everySeatIsPaidFor() public view {
        uint256 taken;
        uint256[] memory c = vault.commitments();
        for (uint256 i; i < c.length; ++i) {
            (address a,) = vault.seatAt(i);
            assertEq(c[i] != 0, a != address(0));
            if (c[i] == 0) continue;
            ++taken;
            assertTrue(vault.taken(c[i]));
        }
        assertEq(token.balanceOf(address(vault)), taken * vault.seatPrice());
        uint256 each;
        for (uint256 i; i < 3; ++i) each += vault.seatsOf(owners[i]);
        assertEq(each, taken);
    }
}
