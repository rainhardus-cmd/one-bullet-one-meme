// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title Opening a time-locked envelope on chain.
/// @notice The envelope is tlock's IBE ciphertext U (96) + V (32) + W (32) on drand quicknet. After round R
///         anyone computes sigma from V and drand's signature. Here sigma gives the message back from W, and
///         U proves it: U must equal k times the G2 generator, with k hashed from sigma and the message.
///         V is not checked, so no signature and no pairing are needed on chain.
library Opening {
    uint256 private constant ORDER = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001;
    uint256 private constant HALF_P_HI = 0x0d0088f51cbff34d258dd3db21a5d66b;
    uint256 private constant HALF_P_LO = 0xb23ba5c279c2895fb39869507b587b120f55ffff58a9ffffdcff7fffffffd555;

    function open(bytes calldata ciphertext, bytes32 sigma) internal view returns (bytes32 message) {
        message = bytes32(ciphertext[128:160]) ^ sha256(abi.encodePacked("IBE-H4", sigma));
        _checkU(ciphertext[0:96], _scalar(sigma, message));
    }

    /// @dev The encryption randomness, exactly as tlock derives it (h3).
    function _scalar(bytes32 sigma, bytes32 message) private pure returns (uint256 k) {
        bytes32 h = sha256(abi.encodePacked("IBE-H3", sigma, message));
        for (uint256 i = 1; i < 256; ++i) {
            uint256 d = uint256(sha256(abi.encodePacked(uint8(i), uint8(0), h)));
            k = (d & type(uint248).max) | ((d >> 249) << 248);
            if (k < ORDER) return k;
        }
        revert("no scalar");
    }

    /// @dev Requires u to be the compressed form of k times the G2 generator.
    function _checkU(bytes calldata u, uint256 k) private view {
        bytes memory input = abi.encodePacked(
            abi.encode(
                0x00000000000000000000000000000000024aa2b2f08f0a91260805272dc51051,
                0xc6e47ad4fa403b02b4510b647ae3d1770bac0326a805bbefd48056c8c121bdb8,
                0x0000000000000000000000000000000013e02b6052719f607dacd3a088274f65,
                0x596bd0d09920b61ab5da61bbdc7f5049334cf11213945d57e5ac7d055d042b7e
            ),
            abi.encode(
                0x000000000000000000000000000000000ce5d527727d6e118cc9cdc6da2e351a,
                0xadfd9baa8cbdd3a76d429a695160d12c923ac9cc3baca289e193548608b82801,
                0x000000000000000000000000000000000606c4a02ea734cc32acd2b02bc28b99,
                0xcb3e287e85a763af267492ab572e99ab3f370d275cec1da1aaa9075ff05f79be
            ),
            k
        );
        (bool ok, bytes memory out) = address(0x0e).staticcall(input);
        require(ok && out.length == 256, "precompile");
        // x.c0, x.c1, y.c0, y.c1, each as two words
        uint256[8] memory p = abi.decode(out, (uint256[8]));
        (uint256 hi, uint256 lo) = p[6] == 0 && p[7] == 0 ? (p[4], p[5]) : (p[6], p[7]);
        uint256 flags = hi > HALF_P_HI || (hi == HALF_P_HI && lo > HALF_P_LO) ? 0xa0 : 0x80;
        bytes memory compressed = abi.encodePacked(uint128(p[2] | (flags << 120)), p[3], uint128(p[0]), p[1]);
        require(keccak256(compressed) == keccak256(u), "wrong sigma");
    }
}
