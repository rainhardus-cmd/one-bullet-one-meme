// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// The parts of PancakeSwap V2 and OpenFour that SlowFuse uses.

interface IRouter {
    function WETH() external view returns (address);
    function factory() external view returns (address);
    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256, address[] calldata, address, uint256)
        external
        payable;
}

interface IFactory {
    function getPair(address, address) external view returns (address);
}

interface IPair {
    function token0() external view returns (address);
    function getReserves() external view returns (uint112, uint112, uint32);
    function price0CumulativeLast() external view returns (uint256);
    function price1CumulativeLast() external view returns (uint256);
}

/// @dev OpenFour TaxToken.
interface IToken {
    function totalSupply() external view returns (uint256);
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
    function tokenPhase() external view returns (uint8); // 3: migrated to the pool
    function buyFeeRate() external view returns (uint256);
    function manualFundHolderRewards(uint256) external payable;
}

// Field layout of OpenFour's OpenFourTypes, so its create page can read the parameters.
struct ParamDescriptor {
    string name;
    string abiType;
    uint8 decimals;
    bool optional;
    string title;
    string defaultValue;
    string hint;
    string minValue;
    string maxValue;
}

struct ModuleEncodeSchema {
    string kind;
    uint8 version;
    ParamDescriptor[] params;
}
