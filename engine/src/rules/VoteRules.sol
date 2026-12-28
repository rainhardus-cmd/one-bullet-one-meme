// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IRules} from "../Interfaces.sol";
import {Uniform} from "./Uniform.sol";

/// @notice Sealed fan vote. Most votes wins; a tie is drawn among the tied options only.
///         Mirrors lib-js/rules/vote.js. result = abi.encode(uint256 winner, uint256 tiedMask),
///         winner is NONE when no valid envelope exists.
contract VoteRules is IRules {
    uint256 public constant NONE = 255;
    uint8 public immutable options;
    bytes32 public constant kind = "fan-vote.v1";

    constructor(uint8 optionCount) {
        require(optionCount >= 2 && optionCount <= 32, "options");
        options = optionCount;
    }

    function shape() external view returns (uint8, uint8, uint8) {
        return (1, options, 32);
    }

    function resolve(bytes32 seed, uint8 index, uint32[] calldata tally, bytes calldata)
        external
        view
        returns (bytes memory, bytes memory)
    {
        require(tally.length == options, "shape");
        uint256 best;
        uint256 tied;
        uint256 mask;
        for (uint256 i; i < tally.length; ++i) {
            if (tally[i] > best) {
                best = tally[i];
                tied = 1;
                mask = 1 << i;
            } else if (best != 0 && tally[i] == best) {
                ++tied;
                mask |= 1 << i;
            }
        }
        uint256 winner = NONE;
        if (tied != 0) {
            uint256 k = Uniform.pick(seed, index, "vote|tie", tied);
            for (uint256 i; i < tally.length; ++i) {
                if (mask & (1 << i) == 0) continue;
                if (k == 0) {
                    winner = i;
                    break;
                }
                --k;
            }
        }
        return ("", abi.encode(winner, mask));
    }
}
