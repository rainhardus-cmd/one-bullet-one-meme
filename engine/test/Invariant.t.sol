// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {SealDrawEngine} from "../src/SealDrawEngine.sol";

/// Random calls in random order, at random times.
contract Handler is Base {
    uint256 public id;
    uint256 public matchId;
    uint256 public accepted;
    uint256 public requests;
    uint256 public firstWord;
    uint8 public firstFinal;
    bytes32 public hashAtClose;
    uint256 public countsAtClose;
    bool public closedSeen;
    mapping(uint256 => bool) used;

    function init() external {
        Base.setUp();
        (matchId, id) = openDuel(0, 1);
    }

    function setUp() public override {}

    function warp(uint256 by) external {
        vm.warp(vm.getBlockTimestamp() + bound(by, 1, by % 7 == 0 ? 2 days : 120));
        _watch();
    }

    function seal(uint8 key, uint8 side) external {
        uint256 k = uint256(key) + 1;
        try engine.submit(id, one(signed(k, id, side % 2, k))) returns (uint256 n) {
            require(vm.getBlockTimestamp() < engine.getRound(id).closeAt, "accepted late");
            require(n == 0 || !used[k], "accepted twice");
            if (n == 1) used[k] = true;
            accepted += n;
        } catch {}
        _watch();
    }

    function draw() external {
        vm.txGasPrice(GAS_PRICE);
        try engine.draw(id) {
            ++requests;
            require(vm.getBlockTimestamp() >= engine.getRound(id).closeAt, "drawn early");
        } catch {}
        _watch();
    }

    function answer(uint256 word, uint256 req) external {
        wrapper.fulfill(req % 3, word);
        _watch();
    }

    function voidIt() external {
        try engine.voidRound(id) {} catch {}
        _watch();
    }

    function refund() external {
        try engine.refund(matchId) {} catch {}
    }

    function _watch() internal {
        SealDrawEngine.Round memory r = engine.getRound(id);
        if (!closedSeen && vm.getBlockTimestamp() >= r.closeAt) {
            closedSeen = true;
            hashAtClose = r.envelopeHash;
            countsAtClose = r.counts;
        }
        if (firstFinal == 0 && uint8(r.state) >= 3) {
            firstFinal = uint8(r.state);
            firstWord = r.word;
        }
    }

    function check() external view {
        SealDrawEngine.Round memory r = engine.getRound(id);
        require(requests <= 1, "two requests");
        require((r.counts & type(uint32).max) + (r.counts >> 32) == accepted, "counts");
        if (closedSeen) require(r.envelopeHash == hashAtClose && r.counts == countsAtClose, "list changed after close");
        if (firstFinal != 0) require(uint8(r.state) == firstFinal && r.word == firstWord, "result changed");
        if (r.state != SealDrawEngine.State.Drawn) require(r.word == 0, "number without draw");
        else require(r.requestedAt < engine.drawDeadline(id) && r.answeredAt < engine.answerDeadline(id), "late");
        // money can be forced into any contract, so at least what is accounted must be there
        require(address(engine).balance >= engine.getMatch(matchId).balance, "money");
    }
}

contract InvariantTest is Base {
    Handler handler;

    function setUp() public override {
        vm.warp(T0);
        handler = new Handler();
        handler.init();
        bytes4[] memory sel = new bytes4[](6);
        sel[0] = Handler.warp.selector;
        sel[1] = Handler.seal.selector;
        sel[2] = Handler.draw.selector;
        sel[3] = Handler.answer.selector;
        sel[4] = Handler.voidIt.selector;
        sel[5] = Handler.refund.selector;
        targetSelector(FuzzSelector(address(handler), sel));
        targetContract(address(handler));
    }

    function invariant_engine() public view {
        handler.check();
    }
}
