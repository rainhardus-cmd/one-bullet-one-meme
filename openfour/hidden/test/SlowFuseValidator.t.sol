// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IOpenFourPresetValidator, SlowFuseValidator, TokenInitParams} from "../src/SlowFuseValidator.sol";

contract OldRules is IOpenFourPresetValidator {
    function validate(uint256 presetId, TokenInitParams calldata params) external pure {
        require(presetId == 7, "old: preset");
        require(params.saleAmount != 0, "old: nothing on sale");
    }
}

contract SafeLike {
    uint256 public getThreshold;

    constructor(uint256 threshold) {
        getThreshold = threshold;
    }
}

contract Plain {}

contract SlowFuseValidatorTest is Test {
    SlowFuseValidator validator;
    address template = address(new Plain());
    address wbnb = address(new Plain());

    // the settings that each test changes in one place
    address quote = wbnb;
    uint256 buyFee = 300;
    uint256 sellFee = 300;
    uint256 rateFounder = 90;
    uint256 rateHolder = 10;
    bytes32 typeId = keccak256("SafuSkill.ForwardVault.v1");
    address used = template;
    address community = address(new SafeLike(2));
    uint32 votePeriod = 1 days;
    uint16 seats = 1000;
    uint16 maxSeats = 10;
    address creator = address(0xC4EA);
    uint16 creatorBps = 2500;

    function setUp() public {
        validator = new SlowFuseValidator(new OldRules(), template, wbnb);
    }

    function _params() private view returns (TokenInitParams memory p) {
        bytes memory vault = abi.encode(SlowFuseValidator.ForwardParams(used, abi.encode(community, votePeriod, seats, maxSeats, creator, creatorBps)));
        p.saleAmount = 1;
        p.quoteAsset = quote;
        p.tokenParams = abi.encode(
            SlowFuseValidator.TaxParams(address(this), buyFee, sellFee, rateFounder, rateHolder, 0, 0, 1 ether, typeId, vault)
        );
    }

    function _good() private view {
        validator.validate(7, _params());
        assertEq(validator.problem(quote, _params().tokenParams), "");
    }

    function _bad(string memory why) private {
        TokenInitParams memory p = _params();
        assertEq(validator.problem(quote, p.tokenParams), why);
        vm.expectRevert(bytes(why));
        validator.validate(7, p);
    }

    function test_goodSettings() public {
        _good();
        (buyFee, votePeriod, seats, rateHolder) = (0, 7 days, 4000, 1);
        (maxSeats, creatorBps) = (80, 5000);
        _good();
        (buyFee, sellFee, seats) = (1, 0, 100);
        (maxSeats, creatorBps, creator) = (2, 0, address(0)); // a creator who keeps nothing names nobody
        _good();
        community = address(new Plain()); // another kind of contract, such as a timelock: the creator's choice
        _good();
    }

    function test_theOldRulesStay() public {
        TokenInitParams memory p = _params();
        vm.expectRevert("old: preset");
        validator.validate(8, p);
        p.saleAmount = 0;
        vm.expectRevert("old: nothing on sale");
        validator.validate(7, p);
    }

    function test_onlyOurVaultAndWbnb() public {
        quote = address(this);
        _bad("SlowFuse: the quote must be WBNB");
        (quote, typeId) = (wbnb, 0);
        _bad("SlowFuse: the royalty must go to a vault");
        (typeId, used) = (keccak256("SafuSkill.ForwardVault.v1"), address(this));
        _bad("SlowFuse: another template");
    }

    function test_thereIsSomethingToVoteOn() public {
        rateFounder = 0;
        _bad("SlowFuse: nothing to vote on");
        (rateFounder, buyFee, sellFee) = (90, 0, 0);
        _bad("SlowFuse: nothing to vote on");
    }

    function test_holdersCanBePaid() public {
        rateHolder = 0;
        _bad("SlowFuse: holders need a share, or they can never be paid");
    }

    function test_theCommunityIsNotOneKey() public {
        string memory why = "SlowFuse: the community address is in one hand";
        community = makeAddr("ordinary wallet");
        _bad(why);
        vm.etch(community, abi.encodePacked(hex"ef0100", template)); // the same wallet, with lent code
        _bad(why);
        community = address(new SafeLike(1));
        _bad(why);
        community = address(0);
        _bad(why);
        vm.etch(makeAddr("23 bytes"), abi.encodePacked(hex"600100", template)); // as long as lent code, but code of its own
        community = makeAddr("23 bytes");
        _good();
    }

    function test_enoughTimeAndSeats() public {
        votePeriod = 1 days - 1;
        _bad("SlowFuse: a vote takes one to seven days");
        votePeriod = 7 days + 1;
        _bad("SlowFuse: a vote takes one to seven days");
        (votePeriod, seats) = (1 days, 99);
        _bad("SlowFuse: 100 to 4000 seats");
        seats = 4001;
        _bad("SlowFuse: 100 to 4000 seats");
    }

    function test_noWalletTakesManySeats() public {
        string memory why = "SlowFuse: a wallet takes at least one seat, at most 2% of them";
        maxSeats = 20;
        _good();
        maxSeats = 21;
        _bad(why);
        maxSeats = 0;
        _bad(why);
    }

    function test_theCreatorsPart() public {
        creatorBps = 5001;
        _bad("SlowFuse: the creator keeps at most half");
        (creatorBps, creator) = (1, address(0));
        _bad("SlowFuse: nobody to pay the creator's part to");
        creator = community;
        _bad("SlowFuse: the creator is not the community");
        creatorBps = 0;
        _good();
    }

    function test_setUpWithRealContracts() public {
        OldRules old = new OldRules();
        vm.expectRevert("no code");
        new SlowFuseValidator(IOpenFourPresetValidator(address(1000)), template, wbnb);
        vm.expectRevert("no code");
        new SlowFuseValidator(old, address(1000), wbnb);
        vm.expectRevert("no code");
        new SlowFuseValidator(old, template, address(1000));
    }
}
