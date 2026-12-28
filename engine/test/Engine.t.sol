// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {SealDrawEngine} from "../src/SealDrawEngine.sol";
import {IRules} from "../src/Interfaces.sol";
import {MockVRFWrapper} from "./mocks/MockVRFWrapper.sol";

contract ReentrantFunder {
    SealDrawEngine engine;
    uint256 matchId;
    uint256 public reentries;
    bool public innerOk;

    function open(SealDrawEngine e, address rules, SealDrawEngine.Schedule[] calldata s) external payable {
        engine = e;
        matchId = e.openMatch{value: msg.value}(rules, 0, 3 gwei, s);
    }

    receive() external payable {
        ++reentries;
        (innerOk,) = address(engine).call(abi.encodeCall(SealDrawEngine.refund, (matchId)));
    }
}

contract RejectingFunder {
    function open(SealDrawEngine e, address rules, SealDrawEngine.Schedule[] calldata s) external payable returns (uint256) {
        return e.openMatch{value: msg.value}(rules, 0, 3 gwei, s);
    }

    function refundTo(SealDrawEngine e, uint256 m, address to) external {
        e.refundTo(m, to);
    }
}

/// answers inside the request itself, before the engine has stored the request id
contract EagerWrapper is MockVRFWrapper {
    function requestRandomWordsInNative(uint32 g, uint16 c, uint32 w, bytes calldata x)
        public
        payable
        override
        returns (uint256 id)
    {
        id = super.requestRandomWordsInNative(g, c, w, x);
        this.fulfill(id, 111);
    }
}

contract EngineTest is Base {
    // ------------------------------------------------------------ ordering and lateness

    function test_submitOnlyInsideWindow() public {
        SealDrawEngine.Schedule[] memory s = schedule(1);
        s[0].openAt += 100;
        uint256 m = engine.openMatch{value: 0.1 ether}(address(duel), 0, 3 gwei, s);
        uint256 id = engine.getMatch(m).firstRound;
        SealDrawEngine.Envelope[] memory b = one(signed(1, id, 0, 1));
        vm.expectRevert(SealDrawEngine.NotOpen.selector);
        engine.submit(id, b);
        vm.warp(s[0].openAt);
        vm.warp(s[0].closeAt); // late by zero seconds is late
        vm.expectRevert(SealDrawEngine.NotOpen.selector);
        engine.submit(id, b);
        vm.warp(s[0].closeAt - 1);
        assertEq(engine.submit(id, b), 1);
    }

    function test_submitUnknownRoundReverts() public {
        SealDrawEngine.Envelope[] memory b = one(signed(1, 99, 0, 1));
        vm.expectRevert(SealDrawEngine.NotOpen.selector);
        engine.submit(99, b);
    }

    function test_noLateEnvelopeAfterDraw() public {
        (, uint256 id) = openDuel(0, 1);
        SealDrawEngine.Envelope[] memory b = one(signed(1, id, 0, 1));
        uint256 req = closeAndDraw(id);
        vm.expectRevert(SealDrawEngine.NotOpen.selector);
        engine.submit(id, b);
        wrapper.fulfill(req, 5);
        vm.expectRevert(SealDrawEngine.NotOpen.selector);
        engine.submit(id, b);
    }

    function test_runningHashFollowsOrder() public {
        (, uint256 id) = openDuel(0, 1);
        SealDrawEngine.Envelope[] memory b = new SealDrawEngine.Envelope[](2);
        b[0] = signed(1, id, 0, 1);
        b[1] = signed(2, id, 1, 2);
        engine.submit(id, b);
        bytes32 h = keccak256(abi.encode(bytes32(0), b[0].voter, uint8(0), keccak256(b[0].ciphertext)));
        h = keccak256(abi.encode(h, b[1].voter, uint8(1), keccak256(b[1].ciphertext)));
        assertEq(engine.getRound(id).envelopeHash, h);
        assertEq(engine.getRound(id).counts, 1 | (1 << 32));
    }

    function test_badEntriesAreSkippedNotFatal() public {
        (, uint256 id) = openDuel(0, 1);
        SealDrawEngine.Envelope[] memory b = new SealDrawEngine.Envelope[](6);
        b[0] = signed(1, id, 0, 1);
        b[1] = signed(1, id, 1, 2); // same voter again
        b[2] = signed(2, id, 2, 3); // no such side
        b[3] = signed(3, id, 0, 4);
        b[3].ciphertext = new bytes(159);
        b[4] = signed(4, id, 0, 5);
        b[4].voter = address(0xdead); // somebody else's signature
        b[5] = signed(5, id, 1, 6);
        assertEq(engine.submit(id, b), 2);
        assertEq(engine.getRound(id).counts, 1 | (1 << 32));
        assertFalse(engine.hasSealed(id, address(0xdead)));
    }

    function test_signatureBindsRoundSideAndCiphertext() public {
        (, uint256 id) = openDuel(0, 2);
        SealDrawEngine.Envelope memory e = signed(1, id, 0, 1);
        SealDrawEngine.Envelope memory flipped = signed(1, id, 0, 1);
        flipped.side = 1;
        assertEq(engine.submit(id, one(flipped)), 0);
        SealDrawEngine.Envelope memory swapped = signed(1, id, 0, 1);
        swapped.ciphertext = ciphertext(2);
        assertEq(engine.submit(id, one(swapped)), 0);
        vm.warp(engine.getRound(id + 1).openAt);
        assertEq(engine.submit(id + 1, one(e)), 0); // replay in another round
    }

    function test_voterMaySendOwnEnvelopeWithoutSignature() public {
        (, uint256 id) = openDuel(0, 1);
        SealDrawEngine.Envelope memory e =
            SealDrawEngine.Envelope(address(0xbeef), 1, ciphertext(1), "", new bytes32[](0));
        assertEq(engine.submit(id, one(e)), 0);
        vm.prank(address(0xbeef));
        assertEq(engine.submit(id, one(e)), 1);
    }

    function test_voterList() public {
        address a = vm.addr(1);
        address c = vm.addr(2);
        bytes32 la = keccak256(bytes.concat(keccak256(abi.encode(a, uint8(0)))));
        bytes32 lc = keccak256(bytes.concat(keccak256(abi.encode(c, uint8(1)))));
        bytes32 root = la < lc ? keccak256(abi.encode(la, lc)) : keccak256(abi.encode(lc, la));
        (, uint256 id) = openDuel(root, 1);

        SealDrawEngine.Envelope memory e = signed(1, id, 0, 1);
        e.proof = new bytes32[](1);
        e.proof[0] = lc;
        assertEq(engine.submit(id, one(e)), 1);

        SealDrawEngine.Envelope memory wrongSide = signed(2, id, 0, 2); // listed for side 1
        wrongSide.proof = new bytes32[](1);
        wrongSide.proof[0] = la;
        assertEq(engine.submit(id, one(wrongSide)), 0);

        SealDrawEngine.Envelope memory stranger = signed(3, id, 0, 3);
        stranger.proof = new bytes32[](1);
        stranger.proof[0] = lc;
        assertEq(engine.submit(id, one(stranger)), 0);
    }

    function test_batchLimits() public {
        (, uint256 id) = openDuel(0, 1);
        vm.expectRevert(SealDrawEngine.BadBatch.selector);
        engine.submit(id, new SealDrawEngine.Envelope[](0));
        vm.expectRevert(SealDrawEngine.BadBatch.selector);
        engine.submit(id, new SealDrawEngine.Envelope[](101));
        SealDrawEngine.Envelope[] memory b = new SealDrawEngine.Envelope[](100);
        for (uint256 i; i < 100; ++i) b[i] = signed(i + 1, id, uint8(i % 2), i);
        assertEq(engine.submit(id, b), 100);
    }

    /// Griefing bound: spam cannot fill a round, raise anyone else's cost, or block the draw.
    function test_spamNeitherExcludesNorBlocks() public {
        (, uint256 id) = openDuel(0, 1);
        SealDrawEngine.Envelope[] memory b = new SealDrawEngine.Envelope[](100);
        for (uint256 k; k < 3; ++k) {
            for (uint256 i; i < 100; ++i) b[i] = signed(1000 + k * 100 + i, id, 0, i);
            engine.submit(id, b);
        }
        uint256 before = gasleft();
        engine.submit(id, one(signed(1, id, 1, 7)));
        assertLt(before - gasleft(), 120_000, "honest cost does not grow with spam");
        before = gasleft();
        closeAndDraw(id);
        assertLt(before - gasleft(), 250_000, "draw cost does not grow with spam");
        assertEq(engine.getRound(id).counts, 300 | (1 << 32));
    }

    // ------------------------------------------------------------ schedule and funding

    function test_scheduleRules() public {
        SealDrawEngine.Schedule[] memory s = schedule(1);
        s[0].drandRound = roundAfter(s[0].closeAt + 240) - 1;
        vm.expectRevert(abi.encodeWithSelector(SealDrawEngine.BadSchedule.selector, 0));
        engine.openMatch{value: 0.1 ether}(address(duel), 0, 3 gwei, s);

        s = schedule(1);
        s[0].drandRound = roundAfter(s[0].closeAt + 1 days + 3);
        vm.expectRevert(abi.encodeWithSelector(SealDrawEngine.BadSchedule.selector, 0));
        engine.openMatch{value: 0.1 ether}(address(duel), 0, 3 gwei, s);

        s = schedule(2);
        s[1].openAt = s[0].closeAt - 1;
        vm.expectRevert(abi.encodeWithSelector(SealDrawEngine.BadSchedule.selector, 1));
        engine.openMatch{value: 0.1 ether}(address(duel), 0, 3 gwei, s);

        s = schedule(4);
        vm.expectRevert(SealDrawEngine.BadShape.selector);
        engine.openMatch{value: 0.1 ether}(address(duel), 0, 3 gwei, s); // a duel has three rounds
    }

    function testFuzz_sealGap(uint32 gap) public {
        SealDrawEngine.Schedule[] memory s = schedule(1);
        uint256 target = uint256(s[0].closeAt) + bound(gap, 0, 2 days);
        s[0].drandRound = roundAfter(target);
        uint256 opening = engine.drandTime(s[0].drandRound);
        bool ok = opening >= s[0].closeAt + 240 && opening <= s[0].closeAt + 1 days;
        if (!ok) vm.expectRevert();
        engine.openMatch{value: 0.1 ether}(address(duel), 0, 3 gwei, s);
    }

    function testFuzz_gasCapBounds(uint64 cap) public {
        SealDrawEngine.Schedule[] memory s = schedule(1);
        bool ok = cap >= 1 gwei && cap <= 50 gwei;
        if (!ok) vm.expectRevert(SealDrawEngine.BadGasCap.selector);
        engine.openMatch{value: 1 ether}(address(duel), 0, cap, s);
    }

    function test_mustFundEveryDraw() public {
        uint256 need = 3 * wrapper.estimateRequestPriceNative(100_000, 1, 7 gwei);
        SealDrawEngine.Schedule[] memory s = schedule(3);
        vm.expectRevert(abi.encodeWithSelector(SealDrawEngine.Underfunded.selector, need));
        engine.openMatch{value: need - 1}(address(duel), 0, 7 gwei, s);
        uint256 m = engine.openMatch{value: need}(address(duel), 0, 7 gwei, s);
        uint256 id = engine.getMatch(m).firstRound;
        vm.txGasPrice(7 gwei); // the worst price this match accepts
        for (uint256 i; i < 3; ++i) closeAndDraw(id + i);
        assertEq(engine.getMatch(m).balance, 0);
    }

    function test_fund() public {
        vm.expectRevert(SealDrawEngine.UnknownMatch.selector);
        engine.fund{value: 1}(77);
        uint256 start = address(this).balance;
        (uint256 m, uint256 id) = openDuel(0, 1);
        address other = address(0xf00d);
        vm.deal(other, 1 ether);
        vm.prank(other);
        engine.fund{value: 0.2 ether}(m);
        assertEq(engine.getMatch(m).balance, 0.3 ether);
        vm.warp(engine.drawDeadline(id));
        engine.voidRound(id);
        vm.expectRevert(SealDrawEngine.MatchFinished.selector);
        engine.fund{value: 1}(m);
        engine.refund(m); // the third party's money goes to the funder, as documented
        assertEq(address(this).balance, start + 0.2 ether);
        assertEq(other.balance, 0.8 ether);
    }

    // ------------------------------------------------------------ draw

    function test_noNumberBeforeClose() public {
        (, uint256 id) = openDuel(0, 1);
        engine.submit(id, one(signed(1, id, 0, 1)));
        vm.warp(engine.getRound(id).closeAt - 1);
        vm.expectRevert(SealDrawEngine.NotDrawable.selector);
        engine.draw(id);
        assertEq(wrapper.nextId(), 1, "nothing was requested");
        assertEq(engine.getRound(id).word, 0);
        vm.expectRevert(SealDrawEngine.NotDrawn.selector);
        engine.vrfSeed(id);
    }

    function testFuzz_drawWindow(uint32 t) public {
        (, uint256 id) = openDuel(0, 1);
        SealDrawEngine.Round memory r = engine.getRound(id);
        uint256 at = T0 + bound(t, 0, 3 days);
        vm.warp(at);
        bool ok = at >= r.closeAt && at < engine.drandTime(r.drandRound) - 120;
        if (!ok) vm.expectRevert(SealDrawEngine.NotDrawable.selector);
        engine.draw(id);
    }

    function test_oneRequestPerRound() public {
        (, uint256 id) = openDuel(0, 1);
        closeAndDraw(id);
        vm.expectRevert(SealDrawEngine.NotDrawable.selector);
        engine.draw(id);
    }

    function test_gasPriceCap() public {
        (, uint256 id) = openDuel(0, 1);
        vm.warp(engine.getRound(id).closeAt);
        vm.txGasPrice(3 gwei + 1);
        vm.expectRevert(SealDrawEngine.GasPriceTooHigh.selector);
        engine.draw(id);
    }

    function test_onlyWrapperMayAnswer() public {
        (, uint256 id) = openDuel(0, 1);
        uint256 req = closeAndDraw(id);
        uint256[] memory w = new uint256[](1);
        vm.expectRevert(SealDrawEngine.OnlyWrapper.selector);
        engine.rawFulfillRandomWords(req, w);
    }

    function test_secondAnswerIsIgnored() public {
        (, uint256 id) = openDuel(0, 1);
        uint256 req = closeAndDraw(id);
        assertTrue(wrapper.fulfill(req, 7));
        bytes32 first = engine.vrfSeed(id);
        assertTrue(wrapper.fulfill(req, 8), "does not revert");
        assertEq(engine.getRound(id).word, 7);
        assertEq(engine.vrfSeed(id), first);
    }

    function testFuzz_callbackNeverRevertsForWrapper(uint256 req, uint256 word, uint8 len) public {
        (, uint256 id) = openDuel(0, 1);
        closeAndDraw(id);
        uint256[] memory w = new uint256[](len % 4);
        if (w.length != 0) w[0] = word;
        vm.prank(address(wrapper));
        engine.rawFulfillRandomWords(req, w);
    }

    function test_answerInsideRequestIsNotTaken() public {
        engine = new SealDrawEngine(address(new EagerWrapper()));
        wrapper = MockVRFWrapper(address(engine.wrapper()));
        (, uint256 id) = openDuel(0, 1);
        uint256 req = closeAndDraw(id);
        assertEq(uint256(state(id)), uint256(SealDrawEngine.State.Requested));
        wrapper.fulfill(req, 9);
        assertEq(engine.getRound(id).word, 9);
    }

    function test_callbackGasFits() public {
        (, uint256 id) = openDuel(0, 1);
        uint256 req = closeAndDraw(id);
        uint256[] memory w = new uint256[](1);
        w[0] = type(uint256).max;
        vm.cool(address(engine));
        vm.prank(address(wrapper));
        uint256 before = gasleft();
        engine.rawFulfillRandomWords(req, w);
        assertLt(before - gasleft(), engine.CALLBACK_GAS() * 3 / 4);
    }

    // ------------------------------------------------------------ rounds sharing a window

    function sharedSchedule(uint256 n) internal view returns (SealDrawEngine.Schedule[] memory s) {
        s = new SealDrawEngine.Schedule[](n);
        uint256 close = block.timestamp + 300;
        for (uint256 i; i < n; ++i) {
            s[i] = SealDrawEngine.Schedule(uint40(block.timestamp), uint40(close), roundAfter(close + 240));
        }
    }

    function openShared() internal returns (uint256 matchId, uint256 first) {
        matchId = engine.openMatch{value: 0.1 ether}(address(duel), 0, 3 gwei, sharedSchedule(3));
        first = engine.getMatch(matchId).firstRound;
    }

    function test_onlyIdenticalWindowsMayOverlap() public {
        SealDrawEngine.Schedule[] memory s = sharedSchedule(2);
        ++s[1].openAt;
        vm.expectRevert(abi.encodeWithSelector(SealDrawEngine.BadSchedule.selector, 1));
        engine.openMatch{value: 0.1 ether}(address(duel), 0, 3 gwei, s);
        s = sharedSchedule(2);
        ++s[1].closeAt;
        vm.expectRevert(abi.encodeWithSelector(SealDrawEngine.BadSchedule.selector, 1));
        engine.openMatch{value: 0.1 ether}(address(duel), 0, 3 gwei, s);
        s = sharedSchedule(2);
        ++s[1].drandRound;
        vm.expectRevert(abi.encodeWithSelector(SealDrawEngine.BadSchedule.selector, 1));
        engine.openMatch{value: 0.1 ether}(address(duel), 0, 3 gwei, s);
    }

    function test_sharedWindowThenALaterRound() public {
        SealDrawEngine.Schedule[] memory s = sharedSchedule(3);
        s[2] = SealDrawEngine.Schedule(s[0].closeAt, s[0].closeAt + 300, roundAfter(s[0].closeAt + 600));
        uint256 one_ = wrapper.estimateRequestPriceNative(100_000, 1, 3 gwei);
        vm.expectRevert(abi.encodeWithSelector(SealDrawEngine.Underfunded.selector, 2 * one_));
        engine.openMatch{value: 2 * one_ - 1}(address(duel), 0, 3 gwei, s);
        uint256 m = engine.openMatch{value: 2 * one_}(address(duel), 0, 3 gwei, s);
        uint256 id = engine.getMatch(m).firstRound;
        assertEq(engine.leadRound(id + 1), id);
        assertEq(engine.leadRound(id + 2), id + 2);
    }

    function test_oneNumberServesTheWholeWindow() public {
        (, uint256 id) = openShared();
        for (uint256 i; i < 3; ++i) engine.submit(id + i, one(signed(1, id + i, 0, 1)));
        uint256 before = wrapper.nextId();
        vm.warp(engine.getRound(id).closeAt);
        engine.draw(id + 2); // any round of the window asks for all
        assertEq(wrapper.nextId(), before + 1);
        for (uint256 i; i < 3; ++i) {
            assertEq(uint256(state(id + i)), uint256(SealDrawEngine.State.Requested));
            vm.expectRevert(SealDrawEngine.NotDrawable.selector);
            engine.draw(id + i);
        }
        wrapper.fulfill(before, 9);
        bytes32 seed0 = engine.vrfSeed(id);
        for (uint256 i; i < 3; ++i) {
            SealDrawEngine.Round memory r = engine.getRound(id + i);
            assertEq(r.word, 9);
            assertEq(uint256(r.state), uint256(SealDrawEngine.State.Drawn));
            if (i != 0) assertTrue(engine.vrfSeed(id + i) != seed0);
        }
    }

    function test_sharedWindowVoidsAsAWholeAndThenRefunds() public {
        (uint256 m, uint256 id) = openShared();
        vm.warp(engine.drawDeadline(id + 1));
        vm.expectRevert(SealDrawEngine.NotFinished.selector);
        engine.refund(m);
        engine.voidRound(id + 1);
        for (uint256 i; i < 3; ++i) {
            assertEq(uint256(state(id + i)), uint256(SealDrawEngine.State.Void));
            vm.expectRevert(SealDrawEngine.NotVoidable.selector);
            engine.voidRound(id + i);
        }
        engine.refund(m);
    }

    function test_sharedWindowClosesForEveryRound() public {
        (, uint256 id) = openShared();
        vm.warp(engine.getRound(id).closeAt);
        for (uint256 i; i < 3; ++i) {
            SealDrawEngine.Envelope[] memory late = one(signed(1, id + i, 0, 1)); // signing calls the engine too
            vm.expectRevert(SealDrawEngine.NotOpen.selector);
            engine.submit(id + i, late);
        }
    }

    function test_envelopeSignedForOneRoundIsSkippedInAnother() public {
        (, uint256 id) = openShared();
        assertEq(engine.submit(id + 1, one(signed(1, id, 0, 1))), 0);
    }

    function test_submitMany() public {
        (, uint256 id) = openShared();
        uint256[] memory ids = new uint256[](2);
        SealDrawEngine.Envelope[][] memory batches = new SealDrawEngine.Envelope[][](2);
        (ids[0], ids[1]) = (id, id + 2);
        batches[0] = one(signed(1, id, 0, 1));
        batches[1] = one(signed(1, id + 2, 0, 2));
        assertEq(engine.submitMany(ids, batches), 2);
        assertTrue(engine.hasSealed(id, vm.addr(1)) && engine.hasSealed(id + 2, vm.addr(1)));
        assertFalse(engine.hasSealed(id + 1, vm.addr(1)));
        vm.expectRevert(SealDrawEngine.BadBatch.selector);
        engine.submitMany(new uint256[](1), batches);
    }

    // ------------------------------------------------------------ void

    function test_voidWhenNobodyRequested() public {
        (, uint256 id) = openDuel(0, 1);
        uint256 deadline = engine.drawDeadline(id);
        assertEq(deadline, engine.drandTime(engine.getRound(id).drandRound) - 120);
        vm.warp(deadline - 1);
        vm.expectRevert(SealDrawEngine.NotVoidable.selector);
        engine.voidRound(id);
        vm.warp(deadline);
        vm.expectRevert(SealDrawEngine.NotDrawable.selector);
        engine.draw(id);
        engine.voidRound(id);
        vm.expectRevert(SealDrawEngine.NotVoidable.selector);
        engine.voidRound(id);
    }

    function test_answerOneSecondBeforeTheDeadlineIsTaken() public {
        (, uint256 id) = openDuel(0, 1);
        uint256 req = closeAndDraw(id);
        uint256 deadline = engine.answerDeadline(id);
        vm.warp(deadline - 1);
        vm.expectRevert(SealDrawEngine.NotVoidable.selector);
        engine.voidRound(id);
        wrapper.fulfill(req, 42);
        assertEq(engine.getRound(id).answeredAt, deadline - 1);
    }

    function test_answerExactlyAtTheDeadlineIsRefusedAndTheRoundVoids() public {
        (, uint256 id) = openDuel(0, 1);
        uint256 req = closeAndDraw(id);
        uint256 deadline = engine.answerDeadline(id);
        assertEq(deadline, engine.drandTime(engine.getRound(id).drandRound) - 60);
        vm.warp(deadline);
        wrapper.fulfill(req, 42); // answer first: still not taken, so no race decides
        assertEq(uint256(state(id)), uint256(SealDrawEngine.State.Requested));
        engine.voidRound(id);
        wrapper.fulfill(req, 42);
        assertEq(uint256(state(id)), uint256(SealDrawEngine.State.Void));
        assertEq(engine.getRound(id).word, 0);
    }

    // ------------------------------------------------------------ seed

    function test_finalSeedNeedsTheDrandSignature() public {
        (, uint256 id) = openDuel(0, 1);
        engine.submit(id, one(signed(1, id, 0, 1)));
        wrapper.fulfill(closeAndDraw(id), 9);
        bytes memory sig = new bytes(48);
        bytes32 first = engine.finalSeed(id, sig);
        sig[47] = 0x01;
        assertTrue(engine.finalSeed(id, sig) != first);
        assertTrue(engine.vrfSeed(id) != first);
        vm.expectRevert(SealDrawEngine.BadShape.selector);
        engine.finalSeed(id, new bytes(47));
    }

    function test_vrfSeedCoversTheEnvelopeList() public {
        (, uint256 id) = openDuel(0, 1);
        uint256 snap = vm.snapshotState();
        engine.submit(id, one(signed(1, id, 0, 1)));
        wrapper.fulfill(closeAndDraw(id), 9);
        bytes32 a = engine.vrfSeed(id);
        vm.revertToState(snap);
        engine.submit(id, one(signed(1, id, 0, 2)));
        wrapper.fulfill(closeAndDraw(id), 9);
        assertTrue(engine.vrfSeed(id) != a);
    }

    function test_drawnCannotBeVoided() public {
        (, uint256 id) = openDuel(0, 1);
        wrapper.fulfill(closeAndDraw(id), 1);
        vm.warp(block.timestamp + 10 days);
        vm.expectRevert(SealDrawEngine.NotVoidable.selector);
        engine.voidRound(id);
    }

    // ------------------------------------------------------------ refunds

    function test_refundOnlyWhenEveryRoundIsFinal() public {
        uint256 start = address(this).balance;
        (uint256 m, uint256 id) = openDuel(0, 2);
        vm.expectRevert(SealDrawEngine.NotFinished.selector);
        engine.refund(m);
        wrapper.fulfill(closeAndDraw(id), 1);
        vm.expectRevert(SealDrawEngine.NotFinished.selector);
        engine.refund(m);
        vm.warp(block.timestamp + 2 days);
        engine.voidRound(id + 1);
        uint256 spent = wrapper.estimateRequestPriceNative(100_000, 1, GAS_PRICE);
        vm.prank(address(0xabc)); // anyone may trigger; money goes to the funder
        engine.refund(m);
        assertEq(address(this).balance, start - spent);
        assertEq(address(engine).balance, 0);
        vm.expectRevert(SealDrawEngine.NothingToRefund.selector);
        engine.refund(m);
    }

    function test_refundToForAFunderThatTakesNoBnb() public {
        RejectingFunder f = new RejectingFunder();
        uint256 m = f.open{value: 0.1 ether}(engine, address(duel), schedule(1));
        vm.warp(block.timestamp + 1 days);
        engine.voidRound(1);
        vm.expectRevert(SealDrawEngine.NotFunder.selector);
        engine.refundTo(m, address(this));
        f.refundTo(engine, m, address(0xabcd));
        assertEq(address(0xabcd).balance, 0.1 ether);
        vm.expectRevert(SealDrawEngine.NothingToRefund.selector);
        engine.refund(m);
    }

    function test_reentrantRefundTakesNothingMore() public {
        ReentrantFunder f = new ReentrantFunder();
        f.open{value: 0.1 ether}(engine, address(duel), schedule(1));
        openDuel(0, 1); // other money sits in the engine
        vm.warp(block.timestamp + 1 days);
        engine.voidRound(1);
        engine.refund(1);
        assertEq(f.reentries(), 1);
        assertFalse(f.innerOk());
        assertEq(address(f).balance, 0.1 ether);
        assertEq(address(engine).balance, 0.1 ether);
    }

    function test_funderThatRejectsKeepsItsBalanceAccounted() public {
        RejectingFunder f = new RejectingFunder();
        uint256 m = f.open{value: 0.1 ether}(engine, address(duel), schedule(1));
        vm.warp(block.timestamp + 1 days);
        engine.voidRound(1);
        vm.expectRevert(SealDrawEngine.TransferFailed.selector);
        engine.refund(m);
        assertEq(engine.getMatch(m).balance, 0.1 ether);
    }

    function test_noOwnerFunctions() public {
        (bool ok,) = address(engine).call(abi.encodeWithSignature("owner()"));
        assertFalse(ok);
    }
}
