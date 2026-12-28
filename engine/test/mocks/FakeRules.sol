// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {DuelRules} from "../../src/rules/DuelRules.sol";

/// Claims to be the duel but has twelve options, so side 0's upper half is read as side 1.
contract WrongShapeRules {
    DuelRules private immutable duel = new DuelRules();
    bytes32 public constant kind = "one-bullet-one-meme.v1";

    function shape() external pure returns (uint8, uint8, uint8) {
        return (2, 12, 3);
    }

    function resolve(bytes32 seed, uint8 index, uint32[] calldata tally, bytes calldata state)
        external
        view
        returns (bytes memory, bytes memory)
    {
        return duel.resolve(seed, index, tally[0:12], state);
    }
}

/// A module no checker knows.
contract UnknownRules {
    bytes32 public constant kind = "somebody-else.v1";

    function shape() external pure returns (uint8, uint8, uint8) {
        return (1, 4, 1);
    }

    function resolve(bytes32, uint8, uint32[] calldata, bytes calldata) external pure returns (bytes memory, bytes memory) {
        return ("", hex"01");
    }
}
