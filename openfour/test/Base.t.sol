// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {SealDrawEngine} from "engine/src/SealDrawEngine.sol";
import {MockVRFWrapper} from "engine/test/mocks/MockVRFWrapper.sol";
import {SealedRoyalty} from "../src/SealedRoyalty.sol";
import {IEngine, IRouter} from "../src/Interfaces.sol";
import {MockToken, MockPancake} from "./Mocks.sol";

// Real: SealDrawEngine, SealedRoyalty, the BLS12-381 precompile. Mocked: token, pool, router, VRF wrapper.
abstract contract Base is Test {
    uint256 constant ORDER = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001;
    uint256 constant SUPPLY = 1_000_000 ether;

    MockVRFWrapper wrapper;
    SealDrawEngine engine;
    MockToken token;
    MockPancake pancake;
    SealedRoyalty template;
    SealedRoyalty royalty;
    address community = makeAddr("community");

    struct Sealed {
        address voter;
        uint256 key;
        bytes ciphertext;
        bytes32 sigma;
        bytes signature;
    }

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        vm.txGasPrice(1 gwei);
        wrapper = new MockVRFWrapper();
        engine = new SealDrawEngine(address(wrapper));
        token = new MockToken();
        pancake = new MockPancake();
        template = new SealedRoyalty(IEngine(address(engine)), IRouter(address(pancake)));
        royalty = clone();
        royalty.initialize(address(token), pancake.WETH(), address(0), new address[](0), params());
        token.mint(address(0xbeef), SUPPLY - 100_000 ether);
        vm.deal(address(this), 1000 ether);
    }

    function params() internal view returns (bytes memory) {
        return abi.encode(community, uint32(1 days), uint32(1 hours));
    }

    /// EIP-1167, as ForwardVault does it
    function clone() internal returns (SealedRoyalty) {
        bytes memory code = abi.encodePacked(
            hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", address(template), hex"5af43d82803e903d91602b57fd5bf3"
        );
        address a;
        assembly {
            a := create(0, add(code, 32), mload(code))
        }
        return SealedRoyalty(payable(a));
    }

    function fundPot(uint256 amount) internal {
        (bool ok,) = address(royalty).call{value: amount}("");
        assertTrue(ok);
    }

    function start() internal returns (uint256) {
        return royalty.startRound{value: 0.01 ether}();
    }

    /// k times the G2 generator, compressed
    function g2(uint256 k) internal view returns (bytes memory) {
        (bool ok, bytes memory out) = address(0x0e)
            .staticcall(
                abi.encodePacked(
                    abi.encode(
                        0x00000000000000000000000000000000024aa2b2f08f0a91260805272dc51051,
                        0xc6e47ad4fa403b02b4510b647ae3d1770bac0326a805bbefd48056c8c121bdb8,
                        0x0000000000000000000000000000000013e02b6052719f607dacd3a088274f65,
                        0x596bd0d09920b61ab5da61bbdc7f5049334cf11213945d57e5ac7d055d042b7e
                    ),
                    abi.encode(
                        0x000000000000000000000000000000000ce5d527727d6e118cc9cdc6da2e351a,
                        0xadfd9baa8cbdd3a76d429a695160d12c923ac9cc3baca289e193548608b82801,
                        0x000000000000000000000000000000000606c4a02ea734cc32acd2b02bc28b99,
                        0xcb3e287e85a763af267492ab572e99ab3f370d275cec1da1aaa9075ff05f79be
                    ),
                    k
                )
            );
        assertTrue(ok);
        uint256[8] memory p = abi.decode(out, (uint256[8]));
        (uint256 hi, uint256 lo) = p[6] == 0 && p[7] == 0 ? (p[4], p[5]) : (p[6], p[7]);
        bool big = hi > 0x0d0088f51cbff34d258dd3db21a5d66b
            || (hi == 0x0d0088f51cbff34d258dd3db21a5d66b
                && lo > 0xb23ba5c279c2895fb39869507b587b120f55ffff58a9ffffdcff7fffffffd555);
        return abi.encodePacked(uint128(p[2] | (uint256(big ? 0xa0 : 0x80) << 120)), p[3], uint128(p[0]), p[1]);
    }

    function scalar(bytes32 sigma, bytes32 message) internal pure returns (uint256 k) {
        bytes32 h = sha256(abi.encodePacked("IBE-H3", sigma, message));
        for (uint256 i = 1;; ++i) {
            uint256 d = uint256(sha256(abi.encodePacked(uint8(i), uint8(0), h)));
            k = (d & type(uint248).max) | ((d >> 249) << 248);
            if (k < ORDER) return k;
        }
    }

    /// A sender's side of tlock, without V (which the contract never reads).
    function encrypt(bytes32 message, bytes32 sigma) internal view returns (bytes memory) {
        return abi.encodePacked(
            g2(scalar(sigma, message)), keccak256("V"), message ^ sha256(abi.encodePacked("IBE-H4", sigma))
        );
    }

    function plaintext(uint256 n, address voter, uint8 option) internal view returns (bytes32) {
        SealedRoyalty.Round memory r = royalty.getRound(n);
        bytes32 tag = keccak256(
            abi.encode(
                keccak256("SealDrawEngine.bind.v1"),
                block.chainid,
                address(engine),
                r.matchId,
                r.engineRound,
                uint8(1),
                r.drandRound,
                uint8(0),
                voter
            )
        );
        return bytes32(uint256(0x01) << 248 | uint256(option) << 232 | uint256(tag >> 128));
    }

    function seal(string memory name, uint8 option) internal returns (Sealed memory s) {
        (s.voter, s.key) = makeAddrAndKey(name);
        uint256 n = royalty.roundCount();
        s.sigma = keccak256(abi.encode(name, n, option));
        s.ciphertext = encrypt(plaintext(n, s.voter, option), s.sigma);
        s.signature = sign(s.key, royalty.getRound(n).engineRound, s.ciphertext);
    }

    function sign(uint256 key, uint256 roundId, bytes memory c) internal view returns (bytes memory) {
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                engine.domainSeparator(),
                keccak256(
                    abi.encode(
                        keccak256("Envelope(uint256 roundId,uint8 side,bytes32 ciphertextHash)"),
                        roundId,
                        uint8(0),
                        keccak256(c)
                    )
                )
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function cast_(Sealed memory s, uint256 amount) internal {
        token.mint(s.voter, amount);
        vm.startPrank(s.voter);
        token.approve(address(royalty), amount);
        royalty.vote(s.ciphertext, amount, s.signature);
        vm.stopPrank();
    }

    function open(uint256 n, Sealed memory s) internal {
        royalty.open(n, s.voter, s.ciphertext, s.sigma);
    }

    function toOpening(uint256 n) internal {
        vm.warp(royalty.getRound(n).openFrom);
    }

    function toSettle(uint256 n) internal {
        vm.warp(royalty.getRound(n).openUntil);
    }
}
