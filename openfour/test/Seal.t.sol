// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Seal} from "../src/Seal.sol";
import {Pairing} from "../src/Pairing.sol";

// Answers from noble-curves (scripts/vectors.js) and one real drand round.
contract SealTest is Test {
    uint256 constant ORDER = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 constant FIELD = 21888242871839275222246405745257275088696311157297823662689037894645226208583;
    string json;

    function setUp() public {
        json = vm.readFile("test/seal.json");
    }

    function list(string memory path) internal view returns (uint256[] memory) {
        return vm.parseJsonUintArray(json, path);
    }

    function test_pairingMatchesNoble() public view {
        uint256[] memory a = list(".pairingInputs");
        uint256[] memory b = list(".pairingOutputs");
        assertEq(a.length, 600);
        for (uint256 i; i < 100; ++i) {
            uint256 j = i * 6;
            uint256[12] memory f = Pairing.pairing(a[j], a[j + 1], a[j + 2], a[j + 3], a[j + 4], a[j + 5]);
            for (uint256 k; k < 12; ++k) {
                assertEq(f[k], b[i * 12 + k]);
            }
        }
    }

    function mul(uint256 x, uint256 y, uint256 k) internal view returns (uint256, uint256) {
        (bool ok, bytes memory out) = address(7).staticcall(abi.encode(x, y, k));
        assertTrue(ok);
        return abi.decode(out, (uint256, uint256));
    }

    /// e(aS, Q) and e(S, aQ) are the same number: the heart of the design, for random points
    function testFuzz_theVoterAndTheBeaconGetTheSameNumber(uint256 a, uint256 b, uint256 i) public view {
        uint256[] memory p = list(".testPoints");
        uint256[] memory key = list(".testKey");
        uint256 secret = vm.parseJsonUint(json, ".testSecret");
        a = bound(a, 1, ORDER - 1);
        b = bound(b, 1, ORDER - 1);
        i = bound(i, 0, 7) * 4;
        // e(a*b*G, U) computed as e(b*(a*G), U)
        (uint256 x, uint256 y) = mul(1, 2, mulmod(a, b, ORDER));
        (uint256 x2, uint256 y2) = mul(1, 2, a);
        (x2, y2) = mul(x2, y2, b);
        assertEq(
            keccak256(abi.encode(Pairing.pairing(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]))),
            keccak256(abi.encode(Pairing.pairing(x2, y2, p[i], p[i + 1], p[i + 2], p[i + 3])))
        );
        // e(a*G, secret*G2) = e(secret*a*G, G2)
        (x, y) = mul(1, 2, a);
        (x2, y2) = mul(x, y, secret);
        assertEq(
            keccak256(abi.encode(Pairing.pairing(x, y, key[0], key[1], key[2], key[3]))),
            keccak256(
                abi.encode(
                    Pairing.pairing(
                        x2,
                        y2,
                        10857046999023057135944570762232829481370756359578518086990519993285655852781,
                        11559732032986387107991004021392285783925812861821192530917403151452391805634,
                        8495653923123431417604973247489272438418190587263600148770280649306958101930,
                        4082367875863433681332203403145435568316851327593401208105741076214120093531
                    )
                )
            )
        );
    }

    function test_hashToPointMatches() public view {
        uint256[] memory rounds = list(".rounds");
        uint256[] memory points = list(".points");
        for (uint256 i; i < rounds.length; ++i) {
            (uint256 x, uint256 y) = Seal.hashToPoint(rounds[i]);
            assertEq(x, points[2 * i]);
            assertEq(y, points[2 * i + 1]);
        }
    }

    function realKey() internal pure returns (uint256[4] memory) {
        return [
            2416910118189096557713698606232949750075245832257361418817199221841198809231,
            3565178688866727608783247307855519961161197286613423629330948765523825963906,
            18766085122067595057703228467555884757373773082319035490740181099798629248523,
            263980444642394177375858669180402387903005329333277938776544051059273779190
        ];
    }

    function test_realDrandRoundOpensRealBallots() public view {
        uint256 round = vm.parseJsonUint(json, ".real.round");
        uint256[] memory s = list(".real.signature");
        uint256[2] memory sig = [s[0], s[1]];
        assertTrue(Seal.isBeacon(realKey(), round, sig));
        assertFalse(Seal.isBeacon(realKey(), round + 1, sig));
        assertFalse(Seal.isBeacon(realKey(), round, [s[0], FIELD - s[1]]));
        assertFalse(Seal.isBeacon(realKey(), round, [uint256(1), 2]));
        assertFalse(Seal.isBeacon(realKey(), round, [uint256(0), 0]));
        assertFalse(Seal.isBeacon(realKey(), round, [s[0] + 1, s[1]]));
        uint256[] memory b = list(".real.ballots");
        for (uint256 i; i < 12; ++i) {
            uint256 j = i * 7;
            uint256[4] memory u = [b[j], b[j + 1], b[j + 2], b[j + 3]];
            assertTrue(Seal.isPoint(u));
            assertEq(Seal.open(sig, u, b[j + 4], bytes32(b[j + 5])), b[j + 6]);
        }
    }

    function test_badPointsAreRefused() public view {
        uint256[] memory p = list(".testPoints");
        assertTrue(Seal.isPoint([p[0], p[1], p[2], p[3]]));
        assertFalse(Seal.isPoint([uint256(0), 0, 0, 0]));
        assertFalse(Seal.isPoint([p[0], p[1], p[2], p[3] ^ 1]));
        assertFalse(Seal.isPoint([p[1], p[0], p[3], p[2]]));
        assertFalse(Seal.isPoint([p[0] + FIELD, p[1], p[2], p[3]])); // same point, written another way
        // on the curve y^2 = x^3 + 3/(9+u), but outside the group (found with x = 1 + 0u upward)
        uint256[] memory o = list(".outside");
        assertFalse(Seal.isPoint([o[0], o[1], o[2], o[3]]));
    }

    function test_time() public pure {
        assertEq(Seal.time(1), 1_727_521_075);
        for (uint256 t = 1_800_000_000; t < 1_800_000_010; ++t) {
            uint256 r = Seal.roundAt(t);
            assertGe(Seal.time(r), t);
            assertLt(Seal.time(r - 1), t);
        }
    }

    function test_gas() public {
        uint256[] memory s = list(".real.signature");
        uint256[] memory b = list(".real.ballots");
        uint256 g = gasleft();
        Seal.isBeacon(realKey(), 23705162, [s[0], s[1]]);
        emit log_named_uint("beacon", g - gasleft());
        uint256[4] memory u = [b[0], b[1], b[2], b[3]];
        g = gasleft();
        Seal.isPoint(u);
        emit log_named_uint("point", g - gasleft());
        g = gasleft();
        Seal.open([s[0], s[1]], u, b[4], bytes32(b[5]));
        emit log_named_uint("open", g - gasleft());
    }
}
