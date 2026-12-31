// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {SlowFuse} from "../src/SlowFuse.sol";

// How many ballots can a round take? 250 voters, opened four at a time, because a BNB Chain transaction may use
// 16,777,216 gas (EIP-7825) and a ballot needs 3.9 million.
contract LoadTest is Base {
    uint256 constant TX_CAP = 16_777_216;
    uint256 constant FEE = 0.0004 ether;

    SlowFuse.Ballot[] ballots;
    uint256 txs;
    uint256 gas;

    function _cast(uint256 i, uint8 option, uint256 amount) private {
        SlowFuse.Ballot memory b = seal(string.concat("voter ", vm.toString(i)), option);
        cast_(b, amount);
        ballots.push(b);
    }

    /// Opens ballots [from, to) in transactions of four and checks each one against the cap.
    function _open(uint256 n, uint256 from, uint256 to) private {
        for (uint256 i = from; i < to; i += 4) {
            uint256 k = to - i < 4 ? to - i : 4;
            SlowFuse.Ballot[] memory l = new SlowFuse.Ballot[](k);
            for (uint256 j; j < k; ++j) l[j] = ballots[i + j];
            uint256 before = gasleft();
            vault.open(n, l);
            uint256 used_ = before - gasleft() + 21_000 + abi.encodeCall(vault.open, (n, l)).length * 16;
            assertLt(used_, TX_CAP);
            gas += used_;
            ++txs;
        }
    }

    function _decided() private returns (bool ok) {
        uint256 snap = vm.snapshotState();
        (ok,) = address(vault).call(abi.encodeCall(vault.settle, ()));
        vm.revertToState(snap);
    }

    function _light(uint256 n) private {
        toOpening(n);
        vault.light(n, sign(vault.getRound(n).drandRound));
    }

    /// Everybody has the same weight, and the lead is one ballot: every one of the 250 has to be opened.
    function test_250EqualBallotsWithALeadOfOne() public {
        fundPot(1 ether);
        uint256 n = start();
        for (uint256 i; i < 250; ++i) _cast(i, i < 63 ? 1 : i < 125 ? 3 : i < 188 ? 0 : 2, 400 ether);
        // 63 / 62 / 63 / 62, and one last voter with twice the weight
        _cast(250, 3, 800 ether); // community: 62 + 2 = 64 ballots' worth
        _light(n);
        uint256 purse = address(this).balance;
        _open(n, 0, 250);
        assertFalse(_decided(), "one closed ballot still decides");
        _open(n, 250, 251);
        vault.settle();
        assertEq(community.balance, 1 ether);
        assertEq(address(this).balance - purse, 251 * FEE);
        emit log_named_uint("transactions", txs);
        emit log_named_uint("gas for all", gas);
        emit log_named_uint("gas per ballot", gas / 251);
        emit log_named_uint("fees pay for, in mwei a gas", 251 * FEE / gas / 1e6);
    }

    /// Ten holders vote, and an attacker adds 240 ballots of one token each. Nobody has to open those.
    function test_240DustBallotsDoNotHoldUpAResult() public {
        fundPot(1 ether);
        uint256 n = start();
        for (uint256 i; i < 10; ++i) _cast(i, i < 6 ? 3 : 1, 5_000 ether);
        for (uint256 i = 10; i < 250; ++i) _cast(i, 1, 1 ether);
        _light(n);
        uint256 opened;
        while (!_decided()) {
            _open(n, opened, opened + 1);
            ++opened;
        }
        vault.settle();
        assertEq(community.balance, 1 ether);
        assertLe(opened, 10);
        emit log_named_uint("ballots opened", opened);
        emit log_named_uint("gas", gas);
    }

    /// Weights as uneven as a real token's: opened from the largest down, a round is decided long before the end.
    function test_250UnevenBallotsLargestFirst() public {
        fundPot(1 ether);
        uint256 n = start();
        for (uint256 i; i < 250; ++i) {
            _cast(i, uint8(uint256(keccak256(abi.encode("choice", i))) % 10 < 4 ? 1 : uint256(keccak256(abi.encode(i))) % 4), 60_000 ether / (i + 1));
        }
        _light(n);
        uint256 opened;
        while (!_decided()) {
            _open(n, opened, opened + 4 > 250 ? 250 : opened + 4);
            opened += 4;
        }
        emit log_named_uint("decided after ballots", opened);
        emit log_named_uint("transactions", txs);
        emit log_named_uint("gas", gas);
        vault.settle();
    }
}
