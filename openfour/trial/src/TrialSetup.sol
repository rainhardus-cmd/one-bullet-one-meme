// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// Trial only. Not part of SealedRoyalty and not OpenFour: it stands in for the tax token and for
// ForwardVault, so that one transaction can set up a round on a public testnet.

/// @notice A stand-in for a meme token. A fixed supply to one address, no tax, no value.
contract TrialToken {
    string public constant name = "TRIAL stand-in token (not OpenFour, no value)";
    string public constant symbol = "TRIAL";
    uint8 public constant decimals = 18;
    uint256 public constant totalSupply = 1000e18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(address holder) {
        balanceOf[holder] = totalSupply;
        emit Transfer(address(0), holder, totalSupply);
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        allowance[from][msg.sender] -= value;
        _move(from, to, value);
        return true;
    }

    function _move(address from, address to, uint256 value) private {
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}

interface ITemplate {
    function wbnb() external view returns (address);
    function initialize(address token, address quote, address owner, address[] calldata roles, bytes calldata data)
        external;
}

/// @notice Everything in one deployment: the template from the code passed in, the stand-in token, a clone
///         of the template set up for it (10 minutes voting, 1 hour opening), and the value sent as its pot.
contract TrialSetup {
    event TrialCreated(address indexed founder, address template, address token, address vault, address community);

    constructor(bytes memory templateInitCode, address community) payable {
        address template;
        assembly {
            template := create(0, add(templateInitCode, 32), mload(templateInitCode))
        }
        require(template != address(0), "template");
        address token = address(new TrialToken(msg.sender));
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
            token,
            ITemplate(template).wbnb(),
            msg.sender,
            new address[](0),
            abi.encode(community, uint32(10 minutes), uint32(1 hours))
        );
        (bool ok,) = vault.call{value: msg.value}("");
        require(ok, "pot");
        emit TrialCreated(msg.sender, template, token, vault, community);
    }
}
