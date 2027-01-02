// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {SlowFuse, IVerifier} from "../src/SlowFuse.sol";
import {Seal} from "../src/Seal.sol";
import {IRouter} from "../src/Interfaces.sol";
import {MockToken, MockPancake} from "./Mocks.sol";

/// Says yes to a proof that names exactly the public numbers it is asked about. Proof.t.sol uses the real one.
contract MockVerifier is IVerifier {
    function verifyProof(
        uint256[2] calldata a,
        uint256[2][2] calldata,
        uint256[2] calldata,
        uint256[4] calldata signals,
        uint256 depth
    ) external pure returns (bool) {
        return a[0] == uint256(keccak256(abi.encode(signals, depth)));
    }
}

// Real: SlowFuse, the seats and drand's cryptography. Mocked: token, pool, router, the proof of a seat. The beacon has a test key, so that the
// tests can sign any round; Seal.t.sol uses drand's own key and a real round.
abstract contract Base is Test {
    struct Ballot {
        uint256[4] u;
        uint8 c;
        uint256 nullifier;
        uint8 option; // what it says
    }

    address constant POSEIDON = 0x3333333C0A88F9BE4fd23ed0536F9B6c427e3B93;

    receive() external payable {} // bonds

    uint256 constant SUPPLY = 1_000_000 ether;

    MockToken token;
    MockPancake pancake;
    IVerifier verifier;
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
        vm.etch(POSEIDON, vm.parseBytes(vm.readFile("test/poseidon.hex"))); // the code on BNB Chain
        token = new MockToken();
        pancake = new MockPancake();
        verifier = new MockVerifier();
        template = new SlowFuse(IRouter(address(pancake)), verifier, drandKey);
        vault = clone();
        vault.initialize(address(token), pancake.WETH(), address(0), new address[](0), params());
        token.mint(address(0xbeef), SUPPLY);
        vm.deal(address(this), 1000 ether);
    }

    function params() internal view returns (bytes memory) {
        return settings(1 days, 1000, 1000, address(0), 0);
    }

    function settings(uint256 period, uint256 seats, uint256 maxSeats, address creator, uint256 bps)
        internal
        view
        returns (bytes memory)
    {
        return abi.encode(community, period, seats, maxSeats, creator, bps);
    }

    /// A fresh vault with these settings
    function renew(uint256 period, uint256 seats, uint256 maxSeats, address creator, uint256 bps) internal {
        vault = clone();
        bytes memory data = settings(period, seats, maxSeats, creator, bps);
        vault.initialize(address(token), pancake.WETH(), address(0), new address[](0), data);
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

    /// Silent holders take seats until there are enough for a vote.
    function fill() internal {
        uint256 have = vault.seatsInUse();
        if (have < vault.MIN_SEATS()) join(makeAddr("crowd"), 1e9 + vault.seatCount(), vault.MIN_SEATS() - have);
    }

    /// Starts a round and waits for the voting.
    function start() internal returns (uint256 n) {
        fill();
        n = vault.startRound();
        vm.warp(vault.getRound(n).freezeAt);
    }

    function sign(uint256 round_) internal view returns (uint256[2] memory s) {
        (uint256 x, uint256 y) = Seal.hashToPoint(round_);
        (bool ok, bytes memory out) = address(7).staticcall(abi.encode(x, y, secret));
        assertTrue(ok);
        s = abi.decode(out, (uint256[2]));
    }

    /// Takes seats for somebody, one for each commitment.
    function join(address who, uint256[] memory commitments) internal {
        uint256 price = vault.seatPrice();
        if (price == 0) price = (token.totalSupply() - token.balanceOf(address(0xdEaD)) + 999) / 1000;
        deal_(who, price * commitments.length);
        vm.startPrank(who);
        token.approve(address(vault), price * commitments.length);
        vault.join(commitments);
        vm.stopPrank();
    }

    /// From a big holder, so that the supply stays the same
    function deal_(address who, uint256 amount) internal {
        vm.prank(address(0xbeef));
        token.transfer(who, amount);
    }

    function join(address who, uint256 first, uint256 count) internal {
        uint256[] memory fresh = new uint256[](count);
        for (uint256 i; i < count; ++i) fresh[i] = first + i;
        join(who, fresh);
    }

    /// The test knows the beacon's key, so it can seal without r: K = e(S, U)
    function seal(uint256 nullifier, uint8 option) internal returns (Ballot memory b) {
        uint256 n = vault.roundCount();
        uint256 i = used++ % 8 * 4;
        (b.nullifier, b.option) = (nullifier, option);
        b.u = [points[i], points[i + 1], points[i + 2], points[i + 3]];
        b.c = uint8(Seal.open(sign(vault.getRound(n).drandRound), b.u, option, vault.context(n, nullifier)));
    }

    function field(bytes32 v) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(v))) >> 8;
    }

    function proofOf(uint256 n, Ballot memory b, uint256 root) internal view returns (SlowFuse.Proof memory p) {
        uint256[4] memory signals =
            [root, b.nullifier, field(keccak256(abi.encode(b.u, b.c))), field(vault.scope(n))];
        p.a[0] = uint256(keccak256(abi.encode(signals, uint256(12))));
    }

    function cast_(Ballot memory b) internal {
        uint256 n = vault.roundCount();
        vault.vote(n, b.u, b.c, b.nullifier, proofOf(n, b, vault.root()));
    }

    /// Casts one ballot for each option.
    function castAll(uint8[] memory options) internal {
        for (uint256 i; i < options.length; ++i) cast_(seal(1000 + i, options[i]));
    }

    function toOpening(uint256 n) internal {
        vm.warp(vault.getRound(n).openFrom);
    }

    function pack(uint8[] memory options) internal pure returns (bytes32[] memory l) {
        l = new bytes32[]((options.length + 127) / 128);
        for (uint256 i; i < options.length; ++i) {
            l[i / 128] |= bytes32(uint256(options[i]) << (i % 128 * 2));
        }
    }

    function claim(uint256 n, uint8[] memory options) internal {
        uint256[2] memory s = sign(vault.getRound(n).drandRound);
        vault.lightAndClaim{value: vault.bond()}(n, s, pack(options));
    }

    function refute(uint256 n, uint256 i, Ballot memory b, uint8[] memory claimed) internal {
        vault.refute(n, i, b.u, b.c, b.nullifier, pack(claimed));
    }

    function list(uint8 a) internal pure returns (uint8[] memory l) {
        l = new uint8[](1);
        l[0] = a;
    }

    function list(uint8 a, uint8 b, uint8 c) internal pure returns (uint8[] memory l) {
        l = new uint8[](3);
        (l[0], l[1], l[2]) = (a, b, c);
    }

    /// A whole round: the ballots, a claim and the result.
    function round(uint8[] memory options) internal returns (uint256 n) {
        if (vault.seatPrice() == 0) join(makeAddr("holder"), 1, 1);
        if (vault.pot() == 0) fundPot(1 ether);
        n = start();
        castAll(options);
        // the quorum is ten of a thousand seats
        for (uint256 i; i < 10; ++i) if (vault.ballots(n).length < 10) cast_(seal(2000 + i, options[0]));
        uint8[] memory all = new uint8[](vault.ballots(n).length);
        for (uint256 i; i < all.length; ++i) all[i] = i < options.length ? options[i] : options[0];
        toOpening(n);
        claim(n, all);
        skip(vault.window());
        vault.settle();
    }
}
