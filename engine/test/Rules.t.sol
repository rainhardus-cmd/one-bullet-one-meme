// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {DuelRules} from "../src/rules/DuelRules.sol";
import {VoteRules} from "../src/rules/VoteRules.sol";
import {Uniform} from "../src/rules/Uniform.sol";

contract RulesTest is Test {
    DuelRules duel = new DuelRules();
    VoteRules vote = new VoteRules(4);

    function tallyAt(string memory json, uint256 i) internal pure returns (uint32[] memory t) {
        uint256[] memory raw = vm.parseJsonUintArray(json, string.concat(".tally[", vm.toString(i), "]"));
        t = new uint32[](raw.length);
        for (uint256 k; k < raw.length; ++k) t[k] = uint32(raw[k]);
    }

    /// The vectors were written by the demo game's own logic.
    function test_duelMatchesTheGame() public view {
        string memory json = vm.readFile("test/vectors/duel.json");
        bytes32[] memory seeds = vm.parseJsonBytes32Array(json, ".seed");
        uint256[] memory index = vm.parseJsonUintArray(json, ".index");
        bytes[] memory states = vm.parseJsonBytesArray(json, ".state");
        bytes[] memory newStates = vm.parseJsonBytesArray(json, ".newState");
        bytes[] memory results = vm.parseJsonBytesArray(json, ".result");
        assertEq(seeds.length, 400);
        for (uint256 i; i < seeds.length; ++i) {
            (bytes memory s, bytes memory r) =
                duel.resolve(seeds[i], uint8(index[i]), tallyAt(json, i), states[i]);
            assertEq(s, newStates[i]);
            assertEq(r, results[i]);
        }
    }

    function test_voteMatchesTheLibrary() public view {
        string memory json = vm.readFile("test/vectors/vote.json");
        bytes32[] memory seeds = vm.parseJsonBytes32Array(json, ".seed");
        uint256[] memory index = vm.parseJsonUintArray(json, ".index");
        bytes[] memory results = vm.parseJsonBytesArray(json, ".result");
        assertEq(seeds.length, 100);
        for (uint256 i; i < seeds.length; ++i) {
            (, bytes memory r) = vote.resolve(seeds[i], uint8(index[i]), tallyAt(json, i), "");
            assertEq(r, results[i]);
        }
    }

    function voteOn(uint8 n, uint32[] memory t, bytes32 seed) internal returns (uint256 winner, uint256 mask) {
        (, bytes memory out) = new VoteRules(n).resolve(seed, 1, t, "");
        return abi.decode(out, (uint256, uint256));
    }

    function test_voteWithNoVotes() public {
        (uint256 winner, uint256 mask) = voteOn(4, new uint32[](4), bytes32(uint256(1)));
        assertEq(winner, 255);
        assertEq(mask, 0);
    }

    function test_voteWithEverythingTied() public {
        uint32[] memory t = new uint32[](32);
        for (uint256 i; i < 32; ++i) t[i] = 7;
        bool[32] memory seen;
        for (uint256 k; k < 64; ++k) {
            (uint256 winner, uint256 mask) = voteOn(32, t, keccak256(abi.encode(k)));
            assertEq(mask, type(uint32).max);
            assertLt(winner, 32);
            seen[winner] = true;
        }
        uint256 different;
        for (uint256 i; i < 32; ++i) if (seen[i]) ++different;
        assertGt(different, 20);
    }

    function test_voteLastOfThirtyTwoOptionsCanWin() public {
        uint32[] memory t = new uint32[](32);
        t[31] = 1;
        (uint256 winner, uint256 mask) = voteOn(32, t, 0);
        assertEq(winner, 31);
        assertEq(mask, 1 << 31);
    }

    function test_pickBounds() public {
        assertLt(this.pick(1 << 32), 1 << 32);
        assertEq(this.pick(1), 0);
        vm.expectRevert(bytes("n"));
        this.pick(0);
        vm.expectRevert(bytes("n"));
        this.pick((1 << 32) + 1);
    }

    function pick(uint256 n) external pure returns (uint256) {
        return Uniform.pick(bytes32(uint256(5)), 1, "x", n);
    }

    function testFuzz_pickInRange(bytes32 seed, uint256 round, uint32 n) public pure {
        vm.assume(n != 0);
        assertLt(Uniform.pick(seed, round % 100, "x", n), n);
    }

    function testFuzz_duelNeverRevertsAndHpOnlyFalls(bytes32 seed, uint32[12] memory c, uint8 l, uint8 r) public view {
        uint32[] memory t = new uint32[](12);
        for (uint256 i; i < 12; ++i) t[i] = c[i] % 1_000_000;
        uint256 left = bound(l, 0, 100);
        uint256 right = bound(r, 0, 100);
        (bytes memory s,) = duel.resolve(seed, 1, t, abi.encode(left, right));
        (uint256 a, uint256 b) = abi.decode(s, (uint256, uint256));
        assertLe(a, left);
        assertLe(b, right);
    }

    function testFuzz_voteWinnerIsAmongTheTop(bytes32 seed, uint32[4] memory c) public view {
        uint32[] memory t = new uint32[](4);
        uint256 best;
        for (uint256 i; i < 4; ++i) {
            t[i] = c[i] % 4;
            if (t[i] > best) best = t[i];
        }
        (, bytes memory out) = vote.resolve(seed, 1, t, "");
        (uint256 winner, uint256 mask) = abi.decode(out, (uint256, uint256));
        if (best == 0) {
            assertEq(winner, 255);
        } else {
            assertEq(t[winner], best);
            assertTrue(mask & (1 << winner) != 0);
        }
    }
}
