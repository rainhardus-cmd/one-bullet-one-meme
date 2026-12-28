// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice A rules module.
/// @dev The author's duty: same input, same output, forever, with no changeable storage, no block data and
///      no outside calls that could differ later. The engine cannot enforce this. It fixes only the address a
///      match uses, so read a module's source before trusting it.
interface IRules {
    /// @notice Names the rules, so a checker knows which local copy to compare with.
    function kind() external view returns (bytes32);

    /// @return sides public groups a voter joins, options secret choices, maxRounds longest match.
    function shape() external view returns (uint8 sides, uint8 options, uint8 maxRounds);

    /// @param seed 32 bytes fixed by VRF after sealing.
    /// @param index round number inside the match, starting at 1.
    /// @param tally valid envelopes per choice, flat: tally[side * options + option].
    /// @param state what the previous drawn round returned; empty for the first one.
    function resolve(bytes32 seed, uint8 index, uint32[] calldata tally, bytes calldata state)
        external
        view
        returns (bytes memory newState, bytes memory result);
}

/// @notice The part of Chainlink's VRF v2.5 wrapper (direct funding, native) that the engine uses.
interface IVRFWrapper {
    function calculateRequestPriceNative(uint32 callbackGasLimit, uint32 numWords) external view returns (uint256);
    function estimateRequestPriceNative(uint32 callbackGasLimit, uint32 numWords, uint256 gasPriceWei)
        external
        view
        returns (uint256);
    function requestRandomWordsInNative(
        uint32 callbackGasLimit,
        uint16 requestConfirmations,
        uint32 numWords,
        bytes calldata extraArgs
    ) external payable returns (uint256 requestId);
}
