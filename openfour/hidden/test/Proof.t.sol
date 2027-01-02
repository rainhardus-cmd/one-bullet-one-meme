// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {SlowFuse, IVerifier} from "../src/SlowFuse.sol";
import {SemaphoreVerifier} from "../src/semaphore/SemaphoreVerifier.sol";
import {IRouter} from "../src/Interfaces.sol";

/// Real proofs, made by lib/seat.js (scripts/vectors.js), and Semaphore's own verifier.
contract ProofTest is Base {
    string json;
    uint256[] raw;
    uint256 constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;

    function setUp() public override {
        super.setUp();
        json = vm.readFile("test/proofs.json");
        raw = vm.parseJsonUintArray(json, ".ballots");
        template = new SlowFuse(IRouter(address(pancake)), IVerifier(address(new SemaphoreVerifier())), drandKey);
        address at = vm.parseJsonAddress(json, ".vault");
        vm.etch(at, address(clone()).code);
        vault = SlowFuse(payable(at));
        vault.initialize(address(token), pancake.WETH(), address(0), new address[](0), params());
        fundPot(1 ether);
    }

    struct Real {
        uint256[4] u;
        uint8 c;
        uint256 nullifier;
        uint256 root;
        SlowFuse.Proof p;
    }

    function real(uint256 i) internal view returns (Real memory r) {
        i *= 15;
        r.u = [raw[i], raw[i + 1], raw[i + 2], raw[i + 3]];
        (r.c, r.nullifier, r.root) = (uint8(raw[i + 4]), raw[i + 5], raw[i + 6]);
        r.p.a = [raw[i + 7], raw[i + 8]];
        r.p.b = [[raw[i + 9], raw[i + 10]], [raw[i + 11], raw[i + 12]]];
        r.p.c = [raw[i + 13], raw[i + 14]];
    }

    function send(Real memory r) internal {
        vault.vote(1, r.u, r.c, r.nullifier, r.p);
    }

    function joinAll() internal {
        uint256[] memory c = vm.parseJsonUintArray(json, ".commitments");
        uint256[] memory roots = vm.parseJsonUintArray(json, ".roots");
        assertEq(vault.root(), roots[0]);
        uint256 k;
        for (uint256 i; i < 16; ++i) {
            uint256[] memory oneOf = new uint256[](1);
            oneOf[0] = c[i];
            join(makeAddr("holder"), oneOf);
            if (i < 3 || i == 4 || i == 15) assertEq(vault.root(), roots[++k]); // the page builds the same tree
        }
    }

    function test_realProofsFromSealToResult() public {
        joinAll();
        assertEq(start(), 1);
        assertEq(uint256(vault.scope(1)), vm.parseJsonUint(json, ".scope"));
        assertEq(uint256(vault.context(1, real(0).nullifier)), vm.parseJsonUint(json, ".context"));
        assertEq(field(vault.scope(1)), vm.parseJsonUint(json, ".field"));
        for (uint256 i; i < 5; ++i) {
            assertEq(real(i).root, vault.root());
            send(real(i));
        }
        assertEq(vault.ballots(1).length, 5);

        // the first seat again, with another choice and a new proof: the same nullifier
        assertEq(real(5).nullifier, real(0).nullifier);
        Real memory again = real(5);
        vm.expectRevert("voted");
        vault.vote(1, again.u, again.c, again.nullifier, again.p);

        // the options come out as they were sealed in JavaScript
        uint256[] memory options = vm.parseJsonUintArray(json, ".options");
        toOpening(1);
        uint8[] memory said = new uint8[](5);
        for (uint256 i; i < 5; ++i) said[i] = uint8(options[i]);
        claim(1, said);
        for (uint256 i; i < 5; ++i) {
            Real memory r = real(i);
            vm.expectRevert("the claim is right");
            vault.refute(1, i, r.u, r.c, r.nullifier, pack(said));
        }
        assertEq(vault.getClaim(1).count[3], 2);
    }

    /// Every number of a ballot is bound by its proof.
    function test_aChangedBallotIsRefused() public {
        joinAll();
        start();
        for (uint256 i; i < 15; ++i) {
            if (i == 5 || i == 6) continue; // the nullifier is below; the root is only the page's
            uint256 old = raw[i];
            raw[i] = i < 4 ? raw[i + 15] : i == 4 ? old ^ 1 : old - 1;
            Real memory r = real(0);
            vm.expectRevert();
            vault.vote(1, r.u, r.c, r.nullifier, r.p);
            raw[i] = old;
        }
        Real memory good = real(0);
        uint256 n = good.nullifier;
        unchecked {
            good.nullifier = n + FIELD; // the same number to the proof, another one to a list
        }
        vm.expectRevert("bad proof");
        vault.vote(1, good.u, good.c, good.nullifier, good.p);
        good.nullifier = real(1).nullifier;
        vm.expectRevert("bad proof");
        vault.vote(1, good.u, good.c, good.nullifier, good.p);
        send(real(0));
    }

    function test_aProofIsForOneRoundOnly() public {
        joinAll();
        uint256 n = start();
        toOpening(n);
        vault.settle();
        start();
        Real memory r = real(0);
        vm.expectRevert("not voting");
        vault.vote(1, r.u, r.c, r.nullifier, r.p);
        vm.expectRevert("bad proof");
        vault.vote(2, r.u, r.c, r.nullifier, r.p);
    }

    function test_gas() public {
        uint256[] memory c = vm.parseJsonUintArray(json, ".commitments");
        uint256 price = 1000 ether;
        deal_(address(this), 17 * price);
        token.approve(address(vault), 17 * price);
        uint256 g = gasleft();
        vault.join(c);
        emit log_named_uint("sixteen seats", g - gasleft());
        start();
        Real memory r = real(0);
        g = gasleft();
        send(r);
        emit log_named_uint("vote", g - gasleft());
        for (uint256 i = 1; i < 5; ++i) send(real(i));
        toOpening(1);
        bytes32[] memory wrong = new bytes32[](1);
        uint256[2] memory s = sign(vault.getRound(1).drandRound);
        g = gasleft();
        vault.lightAndClaim{value: 0.05 ether}(1, s, wrong);
        emit log_named_uint("key and claim", g - gasleft());
        g = gasleft();
        vault.refute(1, 0, r.u, r.c, r.nullifier, wrong);
        emit log_named_uint("refute", g - gasleft());
        uint256[] memory l = new uint256[](1);
        g = gasleft();
        vault.leave(l);
        emit log_named_uint("leave", g - gasleft());
    }
}
