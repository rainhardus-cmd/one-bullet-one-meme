// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {SealedRoyalty} from "../src/SealedRoyalty.sol";

/// Random calls in any order. Every wei that leaves the vault is matched to a decided option.
contract InvariantTest is Base {
    uint256 public received;
    mapping(uint256 => Sealed[]) sealedVotes;
    mapping(uint256 => uint256) public decidedFor; // by option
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
        bytes4[] memory s = new bytes4[](7);
        s[0] = this.fund.selector;
        s[1] = this.begin.selector;
        s[2] = this.doVote.selector;
        s[3] = this.doOpen.selector;
        s[4] = this.doSettle.selector;
        s[5] = this.doBurn.selector;
        s[6] = this.doUnlock.selector;
        targetSelector(FuzzSelector(address(this), s));
    }

    function fund(uint96 amount) external {
        uint256 a = bound(amount, 0, 2 ether);
        fundPot(a);
        received += a;
    }

    function begin() external {
        uint256 n = royalty.roundCount();
        if ((n != 0 && !royalty.getRound(n).settled) || royalty.pot() < 0.01 ether) return;
        start();
    }

    function doVote(uint8 who, uint8 option, uint96 amount) external {
        uint256 n = royalty.roundCount();
        if (n == 0 || block.timestamp >= royalty.getRound(n).closeAt) return;
        Sealed memory s = seal(names[who % 4], option % 4);
        (bytes32 h,) = royalty.votes(n, s.voter);
        if (h != 0) return;
        cast_(s, bound(amount, 1 ether, 50_000 ether));
        sealedVotes[n].push(s);
    }

    function doOpen(uint8 i) external {
        uint256 n = royalty.roundCount();
        if (n == 0 || sealedVotes[n].length == 0) return;
        SealedRoyalty.Round memory r = royalty.getRound(n);
        if (r.settled || block.timestamp >= r.openUntil) return;
        if (block.timestamp < r.openFrom) vm.warp(r.openFrom);
        Sealed memory s = sealedVotes[n][i % sealedVotes[n].length];
        (, uint256 w) = royalty.votes(n, s.voter);
        if (w != 0) open(n, s);
    }

    function doSettle() external {
        uint256 n = royalty.roundCount();
        if (n == 0 || royalty.getRound(n).settled) return;
        if (block.timestamp < royalty.getRound(n).openUntil) toSettle(n);
        uint256 before = address(royalty).balance;
        uint256 c = community.balance;
        uint256 h = address(token).balance;
        royalty.settle();
        decidedFor[3] += community.balance - c;
        decidedFor[2] += address(token).balance - h;
        assertEq(before - address(royalty).balance, community.balance - c + address(token).balance - h);
    }

    function doBurn(uint32 wait) external {
        skip(bound(wait, 0, 3 hours));
        if (royalty.burnBudget() == 0) return;
        uint256 before = address(royalty).balance;
        try royalty.executeBurn() {
            spentOnBurn += before - address(royalty).balance;
        } catch {}
    }

    function doUnlock(uint8 who) external {
        address v = voters[who % 4];
        if (block.timestamp < royalty.lockedUntil(v)) return;
        vm.prank(v);
        royalty.unlock();
    }

    function invariant_fundsLeaveOnlyByADecidedOption() public view {
        assertEq(address(royalty).balance, received - decidedFor[2] - decidedFor[3] - spentOnBurn);
        assertEq(community.balance, decidedFor[3]);
        assertGe(address(royalty).balance, royalty.burnBudget());
    }

    function invariant_lockedTokensAreThere() public view {
        uint256 sum;
        for (uint256 i; i < 4; ++i) {
            sum += royalty.locked(voters[i]);
        }
        assertEq(token.balanceOf(address(royalty)), sum);
    }
}
