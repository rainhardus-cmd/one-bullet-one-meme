// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @dev `OpenFourTypes.TokenInitParams` of openfour-docs, field by field.
struct TokenInitParams {
    string name;
    string symbol;
    string tokenUri;
    uint256 maxSupply;
    uint256 saleAmount;
    uint256 raiseAmount;
    address quoteAsset;
    bytes32 tokenSalt;
    bytes tokenParams;
    bytes vaultParams;
    bytes curveParams;
    bytes tradeParams;
    bytes migrateParams;
    bytes customDataParams;
}

interface IOpenFourPresetValidator {
    function validate(uint256 presetId, TokenInitParams calldata params) external view;
}

/// @title Refuses a token whose royalty vote could not keep its promise.
/// @notice For a preset of its own that OpenFour would have to register. Nothing can be changed after a token is made,
///         so OpenFour's Core asks here first. Everybody else can ask `problem` for free.
contract SlowFuseValidator is IOpenFourPresetValidator {
    bytes32 public constant FORWARD_VAULT = keccak256("SafuSkill.ForwardVault.v1");

    /// @dev What the "Royalty" preset asks a creator for, in the order of its schema.
    struct TaxParams {
        address founder;
        uint256 buyFeeRate;
        uint256 sellFeeRate;
        uint256 rateFounder;
        uint256 rateHolder;
        uint256 rateBurn;
        uint256 rateLiquidity;
        uint256 minShare;
        bytes32 taxVaultTypeId;
        bytes taxVaultInitParams;
    }

    struct ForwardParams {
        address template;
        bytes initData;
    }

    /// @dev What SlowFuse.initialize takes, in its order.
    struct VaultParams {
        address community;
        uint32 votePeriod;
        uint16 seats;
        uint16 maxSeats;
        address creator;
        uint16 creatorBps;
    }

    IOpenFourPresetValidator public immutable base;
    address public immutable template;
    address public immutable wbnb;

    /// @param base_ the validator of the preset that this one is made from. All its rules stay.
    constructor(IOpenFourPresetValidator base_, address template_, address wbnb_) {
        require(address(base_).code.length != 0 && template_.code.length != 0 && wbnb_.code.length != 0, "no code");
        (base, template, wbnb) = (base_, template_, wbnb_);
    }

    function validate(uint256 presetId, TokenInitParams calldata params) external view {
        base.validate(presetId, params);
        string memory why = problem(params.quoteAsset, params.tokenParams);
        require(bytes(why).length == 0, why);
    }

    /// @notice What is wrong with these settings, or nothing.
    function problem(address quote, bytes calldata tokenParams) public view returns (string memory) {
        if (quote != wbnb) return "SlowFuse: the quote must be WBNB";
        TaxParams memory tax = abi.decode(tokenParams, (TaxParams));
        if (tax.taxVaultTypeId != FORWARD_VAULT) return "SlowFuse: the royalty must go to a vault";
        ForwardParams memory forward = abi.decode(tax.taxVaultInitParams, (ForwardParams));
        if (forward.template != template) return "SlowFuse: another template";
        if (tax.buyFeeRate + tax.sellFeeRate == 0 || tax.rateFounder == 0) return "SlowFuse: nothing to vote on";
        // a TaxToken made without a holder share refuses money for its holders for ever, and a vote for them would do nothing
        if (tax.rateHolder == 0) return "SlowFuse: holders need a share, or they can never be paid";
        VaultParams memory v = abi.decode(forward.initData, (VaultParams));
        if (_oneKey(v.community)) return "SlowFuse: the community address is in one hand";
        if (v.votePeriod < 1 days || v.votePeriod > 7 days) return "SlowFuse: a vote takes one to seven days";
        if (v.seats < 100 || v.seats > 4000) return "SlowFuse: 100 to 4000 seats";
        if (v.maxSeats == 0 || uint256(v.maxSeats) * 50 > v.seats) return "SlowFuse: a wallet takes at least one seat, at most 2% of them";
        if (v.creatorBps > 5000) return "SlowFuse: the creator keeps at most half";
        if (v.creatorBps != 0 && v.creator == address(0)) return "SlowFuse: nobody to pay the creator's part to";
        if (v.creatorBps != 0 && v.creator == v.community) return "SlowFuse: the creator is not the community";
        return "";
    }

    /// @dev An ordinary wallet, also one that lends itself code (EIP-7702), or a Safe that one signature opens.
    ///      It cannot see that several keys are in one hand, nor who stands behind another kind of contract.
    function _oneKey(address who) private view returns (bool) {
        bytes memory code = who.code;
        if (code.length == 0 || (code.length == 23 && bytes3(code) == 0xef0100)) return true;
        (bool ok, bytes memory answer) = who.staticcall{gas: 50_000}(abi.encodeWithSignature("getThreshold()"));
        return ok && answer.length == 32 && abi.decode(answer, (uint256)) < 2;
    }
}
