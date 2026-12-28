// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {SealDrawEngine} from "../src/SealDrawEngine.sol";
import {DuelRules} from "../src/rules/DuelRules.sol";
import {VoteRules} from "../src/rules/VoteRules.sol";
import {MockVRFWrapper} from "./mocks/MockVRFWrapper.sol";

abstract contract Base is Test {
    MockVRFWrapper wrapper;
    SealDrawEngine engine;
    DuelRules duel;
    VoteRules vote;
    uint256 constant GAS_PRICE = 1 gwei;
    uint256 constant T0 = 1_800_000_000;

    function setUp() public virtual {
        vm.warp(T0);
        vm.txGasPrice(GAS_PRICE);
        wrapper = new MockVRFWrapper();
        engine = new SealDrawEngine(address(wrapper));
        duel = new DuelRules();
        vote = new VoteRules(4);
        vm.deal(address(this), 100 ether);
    }

    receive() external payable {}

    /// first drand round published at or after t
    function roundAfter(uint256 t) internal view returns (uint64) {
        return uint64((t - engine.DRAND_GENESIS() + 2) / 3 + 1);
    }

    function schedule(uint256 n) internal view returns (SealDrawEngine.Schedule[] memory s) {
        s = new SealDrawEngine.Schedule[](n);
        uint256 open = block.timestamp;
        for (uint256 i; i < n; ++i) {
            uint256 close = open + 300;
            s[i] = SealDrawEngine.Schedule(uint40(open), uint40(close), roundAfter(close + 240));
            open = close;
        }
    }

    function openDuel(bytes32 root, uint256 n) internal returns (uint256 matchId, uint256 roundId) {
        matchId = engine.openMatch{value: 0.1 ether}(address(duel), root, 3 gwei, schedule(n));
        roundId = engine.getMatch(matchId).firstRound;
    }

    function ciphertext(uint256 salt) internal pure returns (bytes memory c) {
        c = new bytes(160);
        assembly {
            mstore(add(c, 32), salt)
        }
    }

    function digest(uint256 roundId, uint8 side, bytes memory c) internal view returns (bytes32) {
        return keccak256(
            abi.encodePacked(
                "\x19\x01",
                engine.domainSeparator(),
                keccak256(
                    abi.encode(
                        keccak256("Envelope(uint256 roundId,uint8 side,bytes32 ciphertextHash)"),
                        roundId,
                        side,
                        keccak256(c)
                    )
                )
            )
        );
    }

    function signed(uint256 key, uint256 roundId, uint8 side, uint256 salt)
        internal
        view
        returns (SealDrawEngine.Envelope memory e)
    {
        bytes memory c = ciphertext(salt);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest(roundId, side, c));
        e = SealDrawEngine.Envelope(vm.addr(key), side, c, abi.encodePacked(r, s, v), new bytes32[](0));
    }

    function one(SealDrawEngine.Envelope memory e) internal pure returns (SealDrawEngine.Envelope[] memory a) {
        a = new SealDrawEngine.Envelope[](1);
        a[0] = e;
    }

    function state(uint256 roundId) internal view returns (SealDrawEngine.State) {
        return engine.getRound(roundId).state;
    }

    function closeAndDraw(uint256 roundId) internal returns (uint256 requestId) {
        vm.warp(engine.getRound(roundId).closeAt);
        requestId = wrapper.nextId();
        engine.draw(roundId);
    }
}
