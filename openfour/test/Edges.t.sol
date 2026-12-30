// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {SlowFuse} from "../src/SlowFuse.sol";
import {IRouter} from "../src/Interfaces.sol";

/// Opens a ballot and, while it is being paid, calls the vault again.
contract Reenter {
    SlowFuse immutable vault;
    bytes again;
    bool public tried;
    bytes public answer;

    constructor(SlowFuse vault_) {
        vault = vault_;
    }

    function go(uint256 n, SlowFuse.Ballot[] calldata b, bytes calldata again_) external {
        again = again_;
        vault.open(n, b);
    }

    receive() external payable {
        bool ok;
        (ok, answer) = address(vault).call(again);
        require(!ok, "went through");
        tried = true;
    }
}

contract Refuses {}

/// Exact borders, found by scripts/mutate.py: each test fails if the check it names is changed.
contract EdgesTest is Base {
    function test_noCallFromInsideAPayment() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot[7] memory b;
        for (uint256 i; i < 7; ++i) {
            b[i] = seal(string(abi.encode("v", i)), 1);
            cast_(b[i], 20_000 ether);
        }
        toOpening(n);
        vault.light(n, sign(vault.getRound(n).drandRound));
        bytes[7] memory calls = [
            abi.encodeCall(vault.vote, (b[0].u, 0, 0)),
            abi.encodeCall(vault.unlock, ()),
            abi.encodeCall(vault.open, (n, new SlowFuse.Ballot[](0))),
            abi.encodeCall(vault.takeBack, (n, address(this))),
            abi.encodeCall(vault.settle, ()),
            abi.encodeCall(vault.executeBurn, ()),
            abi.encodeCall(vault.releaseBurn, ())
        ];
        for (uint256 i; i < 7; ++i) {
            Reenter r = new Reenter(vault);
            r.go(n, one(b[i]), calls[i]);
            assertTrue(r.tried());
            assertEq(r.answer(), abi.encodeWithSignature("Error(string)", "reentered"));
        }
    }

    function test_aFeeThatCannotBePaidIsNotLost() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot memory a = seal("alice", 0);
        SlowFuse.Ballot memory b = seal("bob", 2);
        cast_(a, 20_000 ether);
        cast_(b, 10_000 ether);
        toOpening(n);
        open(n, a);
        vault.settle();
        address refuses = address(new Refuses());
        vm.startPrank(b.voter);
        vm.expectRevert("fee refused");
        vault.takeBack(n, refuses);
        vault.takeBack(n, b.voter);
        vm.stopPrank();
    }

    function test_theTemplateNeedsARealKey() public {
        vm.expectRevert(bytes("key"));
        new SlowFuse(IRouter(address(pancake)), [uint256(1), 2, 3, 4]);
    }

    function test_theSmallestPotIsEnough() public {
        fundPot(0.01 ether - 1);
        vm.expectRevert("pot too small");
        vault.startRound();
        fundPot(1);
        vault.startRound();
    }

    /// 1% of what is not burned, and exactly that is enough
    function test_quorumLeavesOutBurnedTokens() public {
        token.mint(address(0xdEaD), 500_000 ether);
        fundPot(2 ether);
        uint256 supply = token.totalSupply() - 500_000 ether;
        for (uint256 less; less < 2; ++less) {
            uint256 n = start();
            assertEq(vault.getRound(n).quorum, supply / 100);
            SlowFuse.Ballot memory a = seal(string(abi.encode(less)), 3);
            uint256 weight = supply / 100 - 1 + less;
            cast_(a, weight);
            supply += weight;
            toOpening(n);
            open(n, a);
            vault.settle();
            assertEq(community.balance, less * 2 ether);
        }
    }

    function test_peekRefusesWhatVoteAndLightRefuse() public {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot memory a = seal("alice", 2);
        uint64 round = vault.getRound(n).drandRound;
        uint256[2] memory s = sign(round);
        bytes32 ctx = vault.context(n, a.voter);
        assertTrue(vault.peek(round, s, a.u, a.c, ctx) == SlowFuse.Option.Holders);
        vm.expectRevert("wrong signature");
        vault.peek(round + 1, s, a.u, a.c, ctx);
        for (uint8 c = 4; c < 9; ++c) {
            vm.expectRevert("bad ballot");
            vault.peek(round, s, a.u, c, ctx);
        }
        a.u[0] ^= 1;
        vm.expectRevert("bad ballot");
        vault.peek(round, s, a.u, a.c, ctx);
    }

    function test_borderOfAnOldObservation() public {
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        for (uint256 late; late < 2; ++late) {
            vault = clone();
            vault.initialize(address(token), pancake.WETH(), address(0), new address[](0), abi.encode(community, 600));
            burnRound(string(abi.encode("a", late)), 0);
            uint256 at = vault.observedAt();
            burnRound(string(abi.encode("b", late)), at + 1 days + late);
            assertEq(vault.observedAt(), late == 0 ? at : at + 1 days + 1);
        }
    }

    event Settled(uint256 indexed n, SlowFuse.Option option, uint256 amount, bool done);
    event Burned(uint256 spent, uint256 minOut);

    function test_theLogSaysWhatHappened() public {
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        for (uint8 option; option < 4; ++option) {
            vault = clone();
            vault.initialize(address(token), pancake.WETH(), address(0), new address[](0), params());
            fundPot(1 ether);
            uint256 n = start();
            SlowFuse.Ballot memory a = seal("alice", option);
            cast_(a, 20_000 ether);
            toOpening(n);
            open(n, a);
            vm.expectEmit(address(vault));
            emit Settled(n, SlowFuse.Option(option), option == 0 ? 0 : 1 ether, option != 0);
            vault.settle();
        }
    }

    function test_bordersOfABuyBack() public {
        vm.expectRevert("nothing to burn");
        vault.executeBurn();
        token.set(3, false);
        pancake.set(address(token), 1_000_000 ether, 10 ether);
        burnRound("alice", 0);
        uint256 at = vault.observedAt();
        vm.warp(at + 1 days); // the last second at which the old price still counts
        // 0.1 BNB at 100,000 tokens each, less 1% token fee and 4%
        uint256 minOut = ((uint256(100_000) << 112) * 0.1 ether >> 112) * 9_500 / 10_000;
        vm.expectEmit(address(vault));
        emit Burned(0.1 ether, minOut);
        vault.executeBurn();
        // a pool with nothing on one side is no pool
        pancake.set(address(token), 0, 10 ether);
        skip(1 hours);
        vm.expectRevert("no pool");
        vault.executeBurn();
    }

    function burnRound(string memory name, uint256 settleAt) internal {
        fundPot(1 ether);
        uint256 n = start();
        SlowFuse.Ballot memory a = seal(name, 1);
        cast_(a, 20_000 ether);
        toOpening(n);
        open(n, a);
        if (settleAt != 0) vm.warp(settleAt);
        vault.settle();
    }
}
