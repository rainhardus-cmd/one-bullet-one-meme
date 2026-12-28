// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// The parts of SealDrawEngine, PancakeSwap V2 and OpenFour that SealedRoyalty uses.

interface IEngine {
    enum State {
        None,
        Scheduled,
        Requested,
        Drawn,
        Void
    }

    struct Schedule {
        uint40 openAt;
        uint40 closeAt;
        uint64 drandRound;
    }

    struct Envelope {
        address voter;
        uint8 side;
        bytes ciphertext;
        bytes signature;
        bytes32[] proof;
    }

    struct Match {
        address funder;
        uint8 rounds;
        uint8 sides;
        uint8 options;
        uint64 maxGasPrice;
        address rules;
        bytes32 voterRoot;
        uint256 firstRound;
        uint256 balance;
    }

    struct Round {
        uint64 matchId;
        uint8 index;
        uint8 lead;
        State state;
        uint40 openAt;
        uint40 closeAt;
        uint40 requestedAt;
        uint40 answeredAt;
        uint64 drandRound;
        uint64 firstBlock;
        uint64 lastBlock;
        bytes32 envelopeHash;
        uint256 counts;
        uint256 word;
    }

    function DRAND_GENESIS() external view returns (uint256);
    function drandTime(uint64 round) external view returns (uint256);
    function openMatch(address rules, bytes32 voterRoot, uint64 maxGasPrice, Schedule[] calldata schedule)
        external
        payable
        returns (uint256);
    function getMatch(uint256 matchId) external view returns (Match memory);
    function getRound(uint256 roundId) external view returns (Round memory);
    function submit(uint256 roundId, Envelope[] calldata envelopes) external returns (uint256);
    function hasSealed(uint256 roundId, address voter) external view returns (bool);
    function vrfSeed(uint256 roundId) external view returns (bytes32);
}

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
