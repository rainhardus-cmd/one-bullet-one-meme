// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Pairing} from "./Pairing.sol";

/// @title Sealed choices that open without the person who sealed them.
/// @notice Uses drand's "evmnet" beacon (BN254, signatures in G1). A ballot is a point U = r*G2 and a number
///         c from 0 to 3. The choice is c XOR mask, and the mask comes from K = e(H(round), P)^r.
///         When drand publishes S = s*H(round), anyone gets the same K = e(S, U).
///         Every valid U and every c give exactly one choice, so a ballot that cannot be opened does not exist.
library Seal {
    uint256 private constant P = 21888242871839275222246405745257275088696311157297823662689037894645226208583;
    uint256 internal constant GENESIS = 1_727_521_075;
    uint256 internal constant PERIOD = 3;

    /// @dev A precompile takes all the gas it was given when it refuses its input.
    uint256 private constant PRECOMPILE_GAS = 500_000;

    // RFC 9380 F.1 (Shallue and van de Woestijne) for y^2 = x^3 + 3 with Z = 1
    uint256 private constant C1 = 4; // g(Z)
    uint256 private constant C2 = (P - 1) / 2; // -Z / 2
    uint256 private constant C3 = 8815841940592487685674414971303048083897117035520822607866;
    uint256 private constant C4 = 7296080957279758407415468581752425029565437052432607887563012631548408736189;

    function time(uint256 round) internal pure returns (uint256) {
        return GENESIS + (round - 1) * PERIOD;
    }

    /// @notice First round published at or after `timestamp`.
    function roundAt(uint256 timestamp) internal pure returns (uint256) {
        return (timestamp - GENESIS + PERIOD - 1) / PERIOD + 1;
    }

    /// @notice Is `s` drand's signature for this round under the public key `key` = (x0, x1, y0, y1)?
    function isBeacon(uint256[4] memory key, uint256 round, uint256[2] memory s) internal view returns (bool) {
        if (s[0] | s[1] == 0) return false;
        (uint256 hx, uint256 hy) = hashToPoint(round);
        uint256[12] memory q; // the precompile reads the imaginary part first
        (q[0], q[1]) = (s[0], s[1]);
        q[2] = 11559732032986387107991004021392285783925812861821192530917403151452391805634; // -G2
        q[3] = 10857046999023057135944570762232829481370756359578518086990519993285655852781;
        q[4] = 17805874995975841540914202342111839520379459829704422454583296818431106115052;
        q[5] = 13392588948715843804641432497768002650278120570034223513918757245338268106653;
        (q[6], q[7]) = (hx, hy);
        (q[8], q[9], q[10], q[11]) = (key[1], key[0], key[3], key[2]);
        (bool ok, bytes memory out) = address(8).staticcall{gas: PRECOMPILE_GAS}(abi.encode(q));
        return ok && abi.decode(out, (uint256)) == 1;
    }

    /// @notice Is `u` = (x0, x1, y0, y1) a usable point: on the curve, in the right group, not zero?
    function isPoint(uint256[4] memory u) internal view returns (bool ok) {
        if (u[0] | u[1] | u[2] | u[3] == 0) return false;
        // paired with the zero point of G1, so the answer is true for every point the precompile accepts
        (ok,) = address(8).staticcall{gas: PRECOMPILE_GAS}(abi.encode(0, 0, u[1], u[0], u[3], u[2]));
    }

    /// @notice The choice inside a ballot. `s` and `u` must have passed isBeacon and isPoint.
    /// @param context makes the same (u, c) mean something unrelated for another voter, vote or contract.
    function open(uint256[2] memory s, uint256[4] memory u, uint256 c, bytes32 context) internal view returns (uint256) {
        uint256[12] memory k = Pairing.pairing(s[0], s[1], u[0], u[1], u[2], u[3]);
        return (c ^ uint256(keccak256(abi.encode(k, context)))) & 3;
    }

    /// @notice The point drand signs for a round.
    function hashToPoint(uint256 round) internal view returns (uint256 x, uint256 y) {
        (uint256 u0, uint256 u1) = _hashToField(keccak256(abi.encodePacked(uint64(round))));
        uint256[4] memory q;
        (q[0], q[1]) = _map(u0);
        (q[2], q[3]) = _map(u1);
        (bool ok, bytes memory out) = address(6).staticcall(abi.encode(q));
        require(ok, "add");
        return abi.decode(out, (uint256, uint256));
    }

    /// @dev expand_message_xmd with keccak256, 96 bytes, then two field elements of 48 bytes each.
    function _hashToField(bytes32 message) private pure returns (uint256, uint256) {
        bytes memory dst = "BLS_SIG_BN254G1_XMD:KECCAK-256_SVDW_RO_NUL_+"; // 43 bytes and their number, 0x2b
        bytes32 b0 = keccak256(abi.encodePacked(new bytes(136), message, uint16(96), uint8(0), dst));
        bytes32 b1 = keccak256(abi.encodePacked(b0, uint8(1), dst));
        bytes32 b2 = keccak256(abi.encodePacked(b0 ^ b1, uint8(2), dst));
        bytes32 b3 = keccak256(abi.encodePacked(b0 ^ b2, uint8(3), dst));
        return (
            _reduce(uint256(b1), uint256(b2) >> 128),
            _reduce(uint256(b2) << 128 | uint256(b3) >> 128, uint256(uint128(uint256(b3))))
        );
    }

    /// @dev (high * 2^128 + low) mod P
    function _reduce(uint256 high, uint256 low) private pure returns (uint256) {
        return addmod(mulmod(high, 1 << 128, P), low, P);
    }

    function _map(uint256 u) private view returns (uint256 x, uint256 y) {
        uint256 t1 = mulmod(mulmod(u, u, P), C1, P);
        uint256 t2 = addmod(1, t1, P);
        t1 = addmod(1, P - t1, P);
        uint256 t3 = _power(mulmod(t1, t2, P), P - 2); // inverse, 0 stays 0
        uint256 t4 = mulmod(mulmod(mulmod(u, t1, P), t3, P), C3, P);
        bool square;
        x = addmod(C2, P - t4, P);
        (y, square) = _root(x);
        if (!square) {
            x = addmod(C2, t4, P);
            (y, square) = _root(x);
        }
        if (!square) {
            x = mulmod(mulmod(t2, t2, P), t3, P);
            x = addmod(mulmod(mulmod(x, x, P), C4, P), 1, P);
            (y, square) = _root(x);
            require(square, "map");
        }
        if (y & 1 != u & 1) y = P - y;
    }

    /// @dev A square root of x^3 + 3, if there is one.
    function _root(uint256 x) private view returns (uint256 y, bool square) {
        uint256 g = addmod(mulmod(mulmod(x, x, P), x, P), 3, P);
        y = _power(g, (P + 1) / 4);
        square = mulmod(y, y, P) == g;
    }

    function _power(uint256 base, uint256 exponent) private view returns (uint256) {
        (bool ok, bytes memory out) = address(5).staticcall(abi.encode(32, 32, 32, base, exponent, P));
        require(ok, "power");
        return abi.decode(out, (uint256));
    }
}
