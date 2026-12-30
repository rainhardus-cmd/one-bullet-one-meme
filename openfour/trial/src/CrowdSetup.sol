// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ITemplate, TrialToken} from "./TrialSetup.sol";

// Trial only, like TrialSetup. One transaction sets up a round with several voters and starts it.

interface IVault {
    function startRound() external payable returns (uint256);
}

/// @notice A stand-in token, a clone of an already deployed SealedRoyalty template (10 minutes voting, 3 hours
///         opening), a pot, tokens and gas money for the voters, and the start of round 1. What is left of the
///         value after pot and gas money pays for the round's random number.
contract CrowdSetup {
    event CrowdCreated(
        address indexed founder, address template, address token, address vault, address community, address[] voters
    );

    constructor(
        address template,
        address community,
        address[] memory voters,
        uint256[] memory amounts,
        uint256 pot,
        uint256 gasEach
    ) payable {
        require(voters.length == amounts.length, "lists");
        TrialToken token = new TrialToken(address(this));
        // EIP-1167, as ForwardVault clones it
        bytes memory code = abi.encodePacked(
            hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", template, hex"5af43d82803e903d91602b57fd5bf3"
        );
        address vault;
        assembly {
            vault := create(0, add(code, 32), mload(code))
        }
        require(vault != address(0), "clone");
        ITemplate(vault).initialize(
            address(token),
            ITemplate(template).wbnb(),
            msg.sender,
            new address[](0),
            abi.encode(community, uint32(10 minutes), uint32(3 hours))
        );
        (bool ok,) = vault.call{value: pot}("");
        require(ok, "pot");
        uint256 rest = token.totalSupply();
        for (uint256 i; i < voters.length; ++i) {
            rest -= amounts[i];
            token.transfer(voters[i], amounts[i]);
            (ok,) = voters[i].call{value: gasEach}("");
            require(ok, "gas money");
        }
        token.transfer(msg.sender, rest);
        IVault(vault).startRound{value: address(this).balance}();
        emit CrowdCreated(msg.sender, template, address(token), vault, community, voters);
    }
}
