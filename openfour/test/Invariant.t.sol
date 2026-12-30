// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {SlowFuse} from "../src/SlowFuse.sol";

/// Random calls in any order. Every wei that leaves the vault is matched to a decided option.
contract InvariantTest is Base {
    uint256 public received;
    mapping(uint256 => SlowFuse.Ballot[]) sealedVotes;
    mapping(uint256 => uint256) public decidedFor; // by option
    mapping(uint256 => uint256[4]) chosen; // weight by option, as the voters meant it
    address[4] voters;
    string[4] names = ["a", "b", "c", "d"];
    uint256 public spentOnBurn;

    function setUp() public override {
        super.setUp();
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        for (uint256 i; i < 4; ++i) {
            voters[i] = makeAddr(names[i]);
        }
        targetSender(address(0x5E4D)); // the fuzzer must not call as the vault itself
        targetContract(address(this));
        bytes4[] memory s = new bytes4[](9);
        s[0] = this.fund.selector;
        s[1] = this.begin.selector;
        s[2] = this.doVote.selector;
        s[3] = this.doOpen.selector;
        s[4] = this.doSettle.selector;
        s[5] = this.doBurn.selector;
        s[6] = this.doUnlock.selector;
        s[7] = this.doTakeBack.selector;
        s[8] = this.doRelease.selector;
        targetSelector(FuzzSelector(address(this), s));
    }

    function fund(uint96 amount) external {
        uint256 a = bound(amount, 0, 2 ether);
        fundPot(a);
        received += a;
    }

    function begin() external {
        uint256 n = vault.roundCount();
        if ((n != 0 && !vault.getRound(n).settled) || vault.pot() < 0.01 ether) return;
        start();
    }

    function doVote(uint8 who, uint8 option, uint96 amount) external {
        uint256 n = vault.roundCount();
        if (n == 0 || block.timestamp >= vault.getRound(n).closeAt) return;
        SlowFuse.Ballot memory s = seal(names[who % 4], option % 4);
        (bytes32 h,) = vault.votes(n, s.voter);
        if (h != 0) return;
        cast_(s, bound(amount, 1 ether, 50_000 ether));
        (, uint256 w) = vault.votes(n, s.voter);
        chosen[n][option % 4] += w;
        sealedVotes[n].push(s);
    }

    function doOpen(uint8 i) external {
        uint256 n = vault.roundCount();
        if (n == 0 || sealedVotes[n].length == 0) return;
        SlowFuse.Round memory r = vault.getRound(n);
        if (r.settled) return;
        if (block.timestamp < r.openFrom) vm.warp(r.openFrom);
        open(n, sealedVotes[n][i % sealedVotes[n].length]);
    }

    function doSettle() external {
        uint256 n = vault.roundCount();
        if (n == 0 || vault.getRound(n).settled) return;
        if (block.timestamp < vault.getRound(n).openFrom) toOpening(n);
        uint256 before = address(vault).balance;
        uint256 c = community.balance;
        uint256 h = address(token).balance;
        try vault.settle() {}
        catch {
            assertGt(unopened(n), 0); // only closed ballots can hold a result back
            return;
        }
        decidedFor[3] += community.balance - c;
        decidedFor[2] += address(token).balance - h;
        assertEq(before - address(vault).balance, community.balance - c + address(token).balance - h);
    }

    function doTakeBack(uint8 who, uint8 round) external {
        uint256 n = vault.roundCount();
        if (n == 0) return;
        n = 1 + round % n;
        address v = voters[who % 4];
        (, uint256 w) = vault.votes(n, v);
        if (w == 0 || !vault.getRound(n).settled) return;
        uint256 before = v.balance;
        vm.prank(v);
        vault.takeBack(n, v);
        assertEq(v.balance - before, vault.OPEN_FEE());
    }

    function doRelease() external {
        uint256 pot = vault.pot();
        uint256 budget = vault.burnBudget();
        try vault.releaseBurn() {
            assertEq(vault.pot(), pot + budget);
        } catch {}
    }

    function unopened(uint256 n) internal view returns (uint256) {
        SlowFuse.Round memory r = vault.getRound(n);
        return r.cast - r.weight[0] - r.weight[1] - r.weight[2] - r.weight[3];
    }

    function doBurn(uint32 wait) external {
        skip(bound(wait, 0, 3 hours));
        if (vault.burnBudget() == 0) return;
        uint256 before = address(vault).balance;
        try vault.executeBurn() {
            spentOnBurn += before - address(vault).balance;
        } catch {}
    }

    function doUnlock(uint8 who) external {
        address v = voters[who % 4];
        if (block.timestamp < vault.lockedUntil(v)) return;
        vm.prank(v);
        vault.unlock();
    }

    function invariant_fundsLeaveOnlyByADecidedOption() public view {
        assertEq(address(vault).balance - vault.openFees(), received - decidedFor[2] - decidedFor[3] - spentOnBurn);
        assertEq(community.balance, decidedFor[3]);
        assertGe(address(vault).balance, vault.burnBudget() + vault.openFees());
    }

    /// Every opened ballot said what its voter chose, and nothing was counted twice.
    function invariant_countsAreTheChoices() public view {
        uint256 n = vault.roundCount();
        if (n == 0) return;
        SlowFuse.Round memory r = vault.getRound(n);
        for (uint256 o; o < 4; ++o) {
            assertLe(r.weight[o], chosen[n][o]);
        }
        assertEq(r.cast, chosen[n][0] + chosen[n][1] + chosen[n][2] + chosen[n][3]);
        if (unopened(n) != 0) return;
        for (uint256 o; o < 4; ++o) {
            assertEq(r.weight[o], chosen[n][o]);
        }
    }

    /// The fees held are exactly those of the ballots nobody opened and nobody took back.
    function invariant_feesBelongToClosedBallots() public view {
        uint256 held;
        for (uint256 n = 1; n <= vault.roundCount(); ++n) {
            for (uint256 i; i < sealedVotes[n].length; ++i) {
                (, uint256 w) = vault.votes(n, sealedVotes[n][i].voter);
                if (w != 0) held += vault.OPEN_FEE();
            }
        }
        assertEq(vault.openFees(), held);
    }

    function invariant_lockedTokensAreThere() public view {
        uint256 sum;
        for (uint256 i; i < 4; ++i) {
            sum += vault.locked(voters[i]);
        }
        assertEq(token.balanceOf(address(vault)), sum);
    }
}
