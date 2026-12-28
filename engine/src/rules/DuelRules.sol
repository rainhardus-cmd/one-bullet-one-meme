// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IRules} from "../Interfaces.sol";
import {Uniform} from "./Uniform.sol";

/// @notice "One Bullet. One Meme.": two posses, six chambers, up to three rounds, 100 HP each.
///         Mirrors lib-js/rules/duel.js. state = abi.encode(uint256 leftHp, uint256 rightHp).
contract DuelRules is IRules {
    struct Bullet {
        uint256 chamber; // 1..6, 0 when the posse has no valid envelope
        uint256 pull; // 1..6, 0 when there is no bullet
        uint256 callers;
        uint256 players;
        uint256 tier;
        uint256 power;
        bool dodge;
    }

    bytes32 public constant kind = "one-bullet-one-meme.v1";

    function shape() external pure returns (uint8, uint8, uint8) {
        return (2, 6, 3);
    }

    function resolve(bytes32 seed, uint8 index, uint32[] calldata tally, bytes calldata state)
        external
        pure
        returns (bytes memory, bytes memory)
    {
        require(tally.length == 12 && index >= 1 && index <= 3, "shape");
        uint256[2] memory hp = [uint256(100), 100];
        if (state.length != 0) (hp[0], hp[1]) = abi.decode(state, (uint256, uint256));
        if (hp[0] == 0 || hp[1] == 0) return (abi.encode(hp[0], hp[1]), ""); // already over

        uint256 start = 1 + Uniform.pick(seed, index, "spin", 6);
        Bullet[2] memory b;
        for (uint256 side; side < 2; ++side) b[side] = _bullet(seed, index, side, tally, start);
        _pulls(b, hp);

        bytes memory result = abi.encode(
            start,
            [b[0].chamber, b[1].chamber],
            [b[0].dodge, b[1].dodge],
            [b[0].tier, b[1].tier],
            [b[0].power, b[1].power],
            hp
        );
        return (abi.encode(hp[0], hp[1]), result);
    }

    function _bullet(bytes32 seed, uint256 round, uint256 side, uint32[] calldata tally, uint256 start)
        private
        pure
        returns (Bullet memory b)
    {
        for (uint256 i; i < 6; ++i) {
            uint256 c = tally[side * 6 + i];
            b.players += c;
            if (c > b.callers) {
                b.callers = c; // a tie keeps the lower chamber
                b.chamber = i + 1;
            }
        }
        if (b.chamber != 0) b.pull = (b.chamber + 6 - start) % 6 + 1;

        bool left = side == 0;
        b.dodge = Uniform.pick(seed, round, left ? "left|act" : "right|act", 3) == 2;
        uint256 roll = Uniform.pick(seed, round, left ? "left|tier" : "right|tier", 100);
        uint8[5] memory chance = [45, 30, 20, 4, 1];
        while (roll >= chance[b.tier]) roll -= chance[b.tier++];
        uint8[5] memory low = [20, 31, 46, 66, 90];
        uint8[5] memory high = [30, 45, 65, 80, 100];
        b.power = low[b.tier]
            + Uniform.pick(seed, round, left ? "left|power" : "right|power", uint256(high[b.tier] - low[b.tier]) + 1);
    }

    /// @dev Both guns pull together. Shots on the same pull land at the same moment.
    function _pulls(Bullet[2] memory b, uint256[2] memory hp) private pure {
        uint256 last = b[0].pull > b[1].pull ? b[0].pull : b[1].pull;
        for (uint256 pull = 1; pull <= last && hp[0] > 0 && hp[1] > 0; ++pull) {
            uint256[2] memory done;
            for (uint256 side; side < 2; ++side) {
                Bullet memory me = b[side];
                Bullet memory foe = b[1 - side];
                if (me.pull != pull || me.dodge) continue;
                if (foe.pull == pull && foe.dodge) continue; // a dodge protects on its own pull only
                uint256 whole = me.players; // at least 1: this posse has a bullet
                uint256 quick = foe.pull == pull + 1 ? 2 : 1; // one chamber before theirs
                uint256 damage = me.power * (5000 * whole + 10000 * me.callers) * quick / (10000 * whole);
                uint256 cap = me.tier == 4 ? 100 : 90;
                if (damage > cap) damage = cap;
                done[side] = damage > hp[1 - side] ? hp[1 - side] : damage;
            }
            hp[1] -= done[0];
            hp[0] -= done[1];
        }
    }
}
