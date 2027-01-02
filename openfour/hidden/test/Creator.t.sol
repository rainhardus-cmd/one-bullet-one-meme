// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {SlowFuse} from "../src/SlowFuse.sol";

/// Takes everything a payment gives it, and then refuses or not.
contract Hungry {
    bool public refuses;

    constructor(bool refuses_) {
        refuses = refuses_;
    }

    function claim(SlowFuse vault, uint256 n, uint256[2] calldata s, bytes32[] calldata o) external payable {
        vault.lightAndClaim{value: msg.value}(n, s, o);
    }

    receive() external payable {
        if (refuses) revert();
        while (true) {}
    }
}

/// Sends a payment straight back.
contract Generous {
    receive() external payable {
        (bool ok,) = msg.sender.call{value: msg.value}("");
        require(ok);
    }
}

/// The creator's part and the limit for each wallet.
contract CreatorTest is Base {
    address creator = makeAddr("creator");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    function setUp() public override {
        super.setUp();
        renew(1 days, 1000, 1000, creator, 2500);
    }

    /// Everything but the last call, with exactly the quorum: ten ballots for one option.
    function decided(uint8 option) internal returns (uint256 n) {
        fundPot(1 ether);
        join(alice, 1, 1);
        n = start();
        uint8[] memory o = new uint8[](10);
        for (uint256 i; i < 10; ++i) {
            o[i] = option;
            cast_(seal(i, option));
        }
        toOpening(n);
        claim(n, o);
        skip(vault.window());
    }

    // ------------------------------------------------------------ the creator's part

    event CreatorPaid(uint256 indexed n, uint256 amount);
    event Settled(uint256 indexed n, SlowFuse.Option option, uint256 amount, bool done);

    function test_aQuarterForTheCreatorAndTheRestForTheVote() public {
        assertEq(vault.creator(), creator);
        assertEq(vault.creatorBps(), 2500);
        decided(3);
        vm.expectEmit(address(vault));
        emit CreatorPaid(1, 0.25 ether);
        vm.expectEmit(address(vault));
        emit Settled(1, SlowFuse.Option.Community, 0.75 ether, true);
        vault.settle();
        assertEq(creator.balance, 0.25 ether);
        assertEq(community.balance, 0.75 ether);
        assertEq(address(vault).balance, 0);
        fundPot(2 ether);
        round(list(2));
        assertEq(creator.balance, 0.75 ether);
        assertEq(address(token).balance, 1.5 ether);
    }

    function test_theBordersOfThePart() public {
        renew(1 days, 1000, 1, creator, 5000);
        assertEq(vault.maxSeats(), 1);
        renew(1 days, 1000, 1000, creator, 5000);
        round(list(3));
        assertEq(creator.balance, community.balance);
        renew(1 days, 1000, 1000, creator, 1);
        round(list(3));
        assertEq(creator.balance, 0.5 ether + 0.0001 ether);
        renew(1 days, 1000, 1000, creator, 0); // named, and keeps nothing
        round(list(3));
        assertEq(creator.balance, 0.5 ether + 0.0001 ether);
    }

    /// Money that stays in the pot is voted on again and again. The creator has a part of it once.
    function test_keepingDoesNotPayTheCreatorTwice() public {
        round(list(0));
        for (uint256 i; i < 3; ++i) {
            assertEq(creator.balance, 0.25 ether);
            assertEq(vault.pot(), 0.75 ether);
            assertEq(vault.shared(), 0.75 ether);
            round(list(0));
        }
        fundPot(1 ether);
        round(list(0));
        assertEq(creator.balance, 0.5 ether);
        assertEq(vault.pot(), 1.5 ether);
        round(list(3));
        assertEq(creator.balance, 0.5 ether);
        assertEq(community.balance, 1.5 ether);
        assertEq(vault.shared(), 0);
        fundPot(1 ether); // and new money is new again
        round(list(3));
        assertEq(creator.balance, 0.75 ether);
    }

    /// No vote, no pay: too few ballots, or nobody who counts them.
    function test_noPayWithoutAVote() public {
        fundPot(1 ether);
        join(alice, 1, 1);
        uint256 n = start();
        cast_(seal(1, 3));
        toOpening(n);
        claim(n, list(3)); // one ballot, and the quorum is ten
        skip(vault.window());
        vault.settle();
        assertEq(creator.balance, 0);
        assertEq(vault.pot(), 1 ether);
        assertEq(vault.shared(), 0);

        n = start();
        for (uint256 i; i < 10; ++i) cast_(seal(100 + i, 3));
        vm.warp(vault.getRound(n).openFrom + 30 days);
        vault.settle();
        assertEq(creator.balance, 0);
        assertEq(vault.shared(), 0);

        round(list(3));
        assertEq(creator.balance, 0.25 ether); // it waited for the first vote that counts
        assertEq(community.balance, 0.75 ether);
    }

    function test_exactlyTheQuorumPays() public {
        decided(0);
        vault.settle();
        assertEq(creator.balance, 0.25 ether);
    }

    function test_aCreatorThatRefusesLeavesItToTheHolders() public {
        address no = address(new Hungry(true));
        renew(1 days, 1000, 1000, no, 2500);
        round(list(0));
        assertEq(vault.pot(), 1 ether);
        assertEq(vault.shared(), 1 ether);
        round(list(3));
        assertEq(no.balance, 0);
        assertEq(community.balance, 1 ether);
    }

    function test_aCreatorThatGivesItBack() public {
        renew(1 days, 1000, 1000, address(new Generous()), 2500);
        round(list(3));
        assertEq(community.balance, 1 ether);
        assertEq(vault.pot(), 0);
    }

    /// When the token refuses, the holders' money stays, and it stays shared.
    function test_aResultThatFailsDoesNotPayTwice() public {
        token.set(1, true);
        round(list(2));
        assertEq(creator.balance, 0.25 ether);
        assertEq(vault.shared(), 0.75 ether);
        round(list(1)); // no pool either
        assertEq(creator.balance, 0.25 ether);
        assertEq(vault.pot(), 0.75 ether);
    }

    function test_aBurnThatComesBackDoesNotPayTwice() public {
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        round(list(1));
        assertEq(creator.balance, 0.25 ether);
        assertEq(vault.burnBudget(), 0.75 ether);
        assertEq(vault.shared(), 0);
        fundPot(1 ether);
        skip(30 days);
        vault.releaseBurn();
        assertEq(vault.pot(), 1.75 ether);
        assertEq(vault.shared(), 0.75 ether);
        round(list(3));
        assertEq(creator.balance, 0.5 ether);
        assertEq(community.balance, 1.5 ether);
    }

    /// A claimer and a creator that burn all the gas they get cannot make the holders' payment fail.
    function test_hungryReceiversDoNotSpoilTheResult() public {
        renew(1 days, 1000, 1000, address(new Hungry(false)), 2500);
        fundPot(1 ether);
        join(alice, 1, 1);
        uint256 n = start();
        uint8[] memory o = new uint8[](10);
        for (uint256 i; i < 10; ++i) {
            o[i] = 3;
            cast_(seal(i, 3));
        }
        toOpening(n);
        Hungry h = new Hungry(false);
        h.claim{value: 0.05 ether}(vault, n, sign(vault.getRound(n).drandRound), pack(o));
        skip(vault.window());
        vault.settle{gas: 600_000}();
        assertEq(community.balance, 1.05 ether);
    }

    // ------------------------------------------------------------ seats for each wallet

    function test_noWalletHasMoreThanItsSeats() public {
        renew(1 days, 1000, 3, creator, 2500);
        join(alice, 1, 2);
        assertEq(vault.seatsOf(alice), 2);
        deal_(alice, 10_000 ether);
        vm.startPrank(alice);
        token.approve(address(vault), type(uint256).max);
        uint256[] memory two = new uint256[](2);
        (two[0], two[1]) = (10, 11);
        vm.expectRevert("too many seats");
        vault.join(two);
        uint256[] memory one = new uint256[](1);
        one[0] = 10;
        vault.join(one);
        one[0] = 11;
        vm.expectRevert("too many seats");
        vault.join(one);
        vm.stopPrank();
        join(bob, 20, 3); // somebody else, or the same person with another wallet: the contract cannot tell
        vm.startPrank(alice);
        one[0] = 0;
        vault.leave(one);
        assertEq(vault.seatsOf(alice), 2);
        one[0] = 11;
        vault.join(one); // a place given up can be taken again
        vm.stopPrank();
        assertEq(vault.seatsOf(alice), 3);
        assertEq(vault.seatsOf(bob), 3);
    }
}
