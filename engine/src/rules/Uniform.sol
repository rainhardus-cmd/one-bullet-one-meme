// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Unbiased whole numbers from a seed and a tag. Same steps as lib-js/uniform.js:
///         SHA-256 of "<seed hex>|<round>|<tag>", read as eight 32-bit words, words that would favour
///         low numbers thrown away, then SHA-256 of the previous hash's hex text.
library Uniform {
    bytes16 private constant HEX = "0123456789abcdef";

    function hexText(bytes32 value) internal pure returns (bytes memory out) {
        out = new bytes(64);
        for (uint256 i; i < 32; ++i) {
            uint8 b = uint8(value[i]);
            out[2 * i] = HEX[b >> 4];
            out[2 * i + 1] = HEX[b & 15];
        }
    }

    function digits(uint256 v) internal pure returns (bytes memory out) {
        uint256 len = 1;
        for (uint256 t = v; t >= 10; t /= 10) ++len;
        out = new bytes(len);
        for (uint256 i = len; i > 0; v /= 10) out[--i] = HEX[v % 10];
    }

    /// @return a number from 0 to n - 1. 1 <= n <= 2^32: above that no word would ever be accepted.
    function pick(bytes32 seed, uint256 round, string memory what, uint256 n) internal pure returns (uint256) {
        require(n != 0 && n <= uint256(1) << 32, "n");
        uint256 limit = (uint256(1) << 32) / n * n;
        bytes32 h = sha256(abi.encodePacked(hexText(seed), "|", digits(round), "|", what));
        while (true) {
            for (uint256 i; i < 8; ++i) {
                uint256 word = uint32(uint256(h) >> (224 - 32 * i));
                if (word < limit) return word % n;
            }
            h = sha256(hexText(h));
        }
        return 0; // never reached
    }
}
