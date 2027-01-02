// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {PoseidonT3} from "./semaphore/PoseidonT3.sol";

/// @title A Merkle tree of fixed depth for Semaphore identity commitments.
/// @notice An empty place is 0, and can be taken again. The whole tree is kept, so nobody has to bring a path.
library Seats {
    uint256 internal constant DEPTH = 12;
    uint256 internal constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;

    struct Tree {
        mapping(uint256 level => mapping(uint256 index => uint256)) node; // 0: everything below is empty
    }

    function root(Tree storage t) internal view returns (uint256 r) {
        r = t.node[DEPTH][0];
        if (r == 0) r = _empty(DEPTH);
    }

    /// @dev Set one leaf and everything above it.
    function set(Tree storage t, uint256 index, uint256 leaf) internal {
        uint256 value = leaf;
        bool empty = leaf == 0;
        for (uint256 level; level < DEPTH; ++level) {
            t.node[level][index] = empty ? 0 : value;
            uint256 other = t.node[level][index ^ 1];
            if (other != 0) empty = false;
            else other = _empty(level);
            if (!empty) value = PoseidonT3.hash(index & 1 == 0 ? [value, other] : [other, value]);
            else value = _empty(level + 1);
            index >>= 1;
        }
        t.node[DEPTH][0] = empty ? 0 : value;
    }

    /// @dev The hash of an empty tree of this height.
    function _empty(uint256 level) private pure returns (uint256) {
        if (level < 6) {
            if (level == 0) return 0;
            if (level == 1) return 0x2098f5fb9e239eab3ceac3f27b81e481dc3124d55ffed523a839ee8446b64864;
            if (level == 2) return 0x1069673dcdb12263df301a6ff584a7ec261a44cb9dc68df067a4774460b1f1e1;
            if (level == 3) return 0x18f43331537ee2af2e3d758d50f72106467c6eea50371dd528d57eb2b856d238;
            if (level == 4) return 0x07f9d837cb17b0d36320ffe93ba52345f1b728571a568265caac97559dbc952a;
            return 0x2b94cf5e8746b3f5c9631f4c5df32907a699c58c94b2ad4d7b5cec1639183f55;
        }
        if (level == 6) return 0x2dee93c5a666459646ea7d22cca9e1bcfed71e6951b953611d11dda32ea09d78;
        if (level == 7) return 0x078295e5a22b84e982cf601eb639597b8b0515a88cb5ac7fa8a4aabe3c87349d;
        if (level == 8) return 0x2fa5e5f18f6027a6501bec864564472a616b2e274a41211a444cbe3a99f3cc61;
        if (level == 9) return 0x0e884376d0d8fd21ecb780389e941f66e45e7acce3e228ab3e2156a614fcd747;
        if (level == 10) return 0x1b7201da72494f1e28717ad1a52eb469f95892f957713533de6175e5da190af2;
        if (level == 11) return 0x1f8d8822725e36385200c0b201249819a6e6e1e4650808b5bebc6bface7d7636;
        return 0x2c5d82f66c914bafb9701589ba8cfcfb6162b0a12acf88a8d0879a0471b5f85a;
    }
}
