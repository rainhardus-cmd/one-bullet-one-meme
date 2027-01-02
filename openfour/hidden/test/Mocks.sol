// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// MOCKS. Stand-ins for the OpenFour TaxToken and PancakeSwap V2. The fork run uses the real ones.

contract MockToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public totalSupply;
    uint256 public buyFeeRate = 100;
    uint8 public tokenPhase = 1;
    bool public noHolders;
    uint256 fee;

    function setFee(uint256 fee_) external {
        fee = fee_;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
    }

    function set(uint8 phase, bool noHolders_) external {
        (tokenPhase, noHolders) = (phase, noHolders_);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) public returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount - fee;
        return true;
    }

    function manualFundHolderRewards(uint256) external payable {
        require(!noHolders, "no holders");
    }
}

contract MockWETH {}

/// @dev Factory, router and pair in one. token0 is always the token here.
contract MockPancake {
    address public immutable WETH;
    address public token0;
    uint112 r0;
    uint112 r1;
    uint32 last;
    uint256 public price0CumulativeLast;
    uint256 public price1CumulativeLast;

    constructor() {
        WETH = address(new MockWETH());
    }

    function factory() external view returns (address) {
        return address(this);
    }

    function getPair(address, address) external view returns (address) {
        return token0 == address(0) ? address(0) : address(this);
    }

    function getReserves() external view returns (uint112, uint112, uint32) {
        return (r0, r1, last);
    }

    function set(address token, uint112 tokens, uint112 bnb) public {
        unchecked {
            if (r0 != 0) price1CumulativeLast += (uint256(r0) << 112) / r1 * (uint32(block.timestamp) - last);
        }
        (token0, r0, r1, last) = (token, tokens, bnb, uint32(block.timestamp));
    }

    function swapExactETHForTokensSupportingFeeOnTransferTokens(
        uint256 minOut,
        address[] calldata path,
        address to,
        uint256
    ) external payable {
        require(path[1] == token0, "path");
        uint256 input = msg.value * 9975;
        uint256 out = input * r0 / (uint256(r1) * 10_000 + input);
        uint256 received = out - out * MockToken(token0).buyFeeRate() / 10_000;
        require(received >= minOut, "min out");
        MockToken(token0).mint(to, received);
        set(token0, uint112(r0 - out), uint112(r1 + msg.value));
    }
}
