// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {SlowFuse} from "../src/SlowFuse.sol";
import {Seal} from "../src/Seal.sol";
import {Pairing} from "../src/Pairing.sol";
import {IRouter} from "../src/Interfaces.sol";
import {MockToken, MockPancake} from "./Mocks.sol";

// Real: SlowFuse and all its cryptography. Mocked: token, pool, router. The beacon has a test key, so that the
// tests can sign any round; Seal.t.sol uses drand's own key and a real round.
abstract contract Base is Test {
    receive() external payable {} // opening fees

    uint256 constant SUPPLY = 1_000_000 ether;

    MockToken token;
    MockPancake pancake;
    SlowFuse template;
    SlowFuse vault;
    address community = makeAddr("community");
    uint256 secret;
    uint256[4] drandKey;
    uint256[] points; // eight ballots' U, used in turn
    uint256 used;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        string memory json = vm.readFile("test/seal.json");
        secret = vm.parseJsonUint(json, ".testSecret");
        uint256[] memory k = vm.parseJsonUintArray(json, ".testKey");
        drandKey = [k[0], k[1], k[2], k[3]];
        points = vm.parseJsonUintArray(json, ".testPoints");
        token = new MockToken();
        pancake = new MockPancake();
        template = new SlowFuse(IRouter(address(pancake)), drandKey);
        vault = clone();
        vault.initialize(address(token), pancake.WETH(), address(0), new address[](0), params());
        token.mint(address(0xbeef), SUPPLY - 100_000 ether);
        vm.deal(address(this), 1000 ether);
    }

    function params() internal view returns (bytes memory) {
        return abi.encode(community, uint32(1 days));
    }

    /// EIP-1167, as ForwardVault does it
    function clone() internal returns (SlowFuse) {
        bytes memory code = abi.encodePacked(
            hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", address(template), hex"5af43d82803e903d91602b57fd5bf3"
        );
        address a;
        assembly {
            a := create(0, add(code, 32), mload(code))
        }
        return SlowFuse(payable(a));
    }

    function fundPot(uint256 amount) internal {
        (bool ok,) = address(vault).call{value: amount}("");
        assertTrue(ok);
    }

    function start() internal returns (uint256) {
        return vault.startRound();
    }

    function sign(uint256 round) internal view returns (uint256[2] memory s) {
        (uint256 x, uint256 y) = Seal.hashToPoint(round);
        (bool ok, bytes memory out) = address(7).staticcall(abi.encode(x, y, secret));
        assertTrue(ok);
        s = abi.decode(out, (uint256[2]));
    }

    /// The test knows the beacon's key, so it can seal without r: K = e(S, U)
    function seal(string memory name, uint8 option) internal returns (SlowFuse.Ballot memory b) {
        uint256 n = vault.roundCount();
        uint256 i = used++ % 8 * 4;
        b.voter = makeAddr(name);
        b.u = [points[i], points[i + 1], points[i + 2], points[i + 3]];
        b.c = uint8(Seal.open(sign(vault.getRound(n).drandRound), b.u, option, vault.context(n, b.voter)));
    }

    function cast_(SlowFuse.Ballot memory b, uint256 amount) internal {
        token.mint(b.voter, amount);
        vm.deal(b.voter, b.voter.balance + 0.0004 ether);
        vm.startPrank(b.voter);
        token.approve(address(vault), amount);
        vault.vote{value: 0.0004 ether}(b.u, b.c, amount);
        vm.stopPrank();
    }

    function toOpening(uint256 n) internal {
        vm.warp(vault.getRound(n).openFrom);
    }

    function one(SlowFuse.Ballot memory b) internal pure returns (SlowFuse.Ballot[] memory l) {
        l = new SlowFuse.Ballot[](1);
        l[0] = b;
    }

    function open(uint256 n, SlowFuse.Ballot memory b) internal {
        vault.lightAndOpen(n, sign(vault.getRound(n).drandRound), one(b));
    }
}
