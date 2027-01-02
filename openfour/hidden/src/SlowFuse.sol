// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IRouter, IFactory, IPair, IToken, ModuleEncodeSchema, ParamDescriptor} from "./Interfaces.sol";
import {Seal} from "./Seal.sol";
import {Seats} from "./Seats.sol";

interface IVerifier {
    function verifyProof(uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[4] calldata, uint256)
        external
        view
        returns (bool);
}

/// @title Slow Fuse: a tax vault template for OpenFour "Unverified Royalty".
/// @notice ForwardVault clones this contract for one token and sends it the founder tax as BNB.
///         Holders lock tokens for seats, and each seat votes on one of four fixed options with a sealed ballot.
///         A ballot proves that it comes from a seat, and not from which one (Semaphore).
///         Nobody can read a choice before drand publishes its round. After that everybody can read every ballot,
///         whether or not its voter wants it to: a ballot that cannot be opened does not exist.
///         Somebody claims the count. If one ballot in it is wrong, anyone can have this contract open that ballot.
///         The creator may keep a part, at most half, fixed at the start and paid only after a vote that counted.
///         No owner, no upgrade, no withdrawal of the pot, no free-form calls.
contract SlowFuse {
    using Seats for Seats.Tree;

    enum Option {
        Keep,
        BuyAndBurn,
        Holders,
        Community
    }

    struct Round {
        uint64 drandRound;
        uint40 freezeAt; // from here until closeAt no seat changes
        uint40 closeAt;
        uint40 openFrom;
        uint32 quorum; // ballots needed, fixed at the start
        bool settled;
        uint256[2] beacon; // drand's signature, once somebody brought it
    }

    struct Claim {
        address by; // nobody: no claim stands
        uint40 at;
        uint256 bond;
        bytes32 options; // hash of the claimed options
        uint256[4] count;
    }

    struct Proof {
        uint256[2] a;
        uint256[2][2] b;
        uint256[2] c;
    }

    struct Seat {
        address owner;
        uint256 commitment;
    }

    address private constant DEAD = address(0xdEaD);
    bytes32 public constant kind = "slow-fuse.v3"; // the form of a ballot, the same since version 3
    uint256 public constant MAX_CREATOR_BPS = 5000; // the holders decide about at least half
    uint256 public constant MIN_POT = 0.002 ether; // far more than a round costs in gas
    uint256 public constant QUORUM = 100; // one in so many of all possible seats must vote
    uint256 public constant MIN_SEATS = 16; // a ballot is hidden among the seats, so below this nobody can vote
    uint256 public constant GAP = 1 minutes; // from the end of voting to the drand round
    uint256 public constant MIN_BOND = 0.05 ether; // half of it pays for proving a claim wrong up to 5 gwei
    uint256 public constant GIVE_UP = 30 days; // after this a round without a count, or a burn that never works, ends
    uint256 public constant TWAP_MIN = 30 minutes;
    uint256 public constant TWAP_MAX = 1 days;
    uint256 public constant POOL_BPS = 100; // one buy spends at most 1% of the pool's BNB
    uint256 public constant SLIPPAGE_BPS = 400; // pool fee, price impact and drift together
    uint256 public constant MAX_BUY = 0.5 ether; // and never more than this
    uint256 public constant SETTLE_GAS = 510_000;

    IRouter public immutable router;
    IVerifier public immutable verifier; // Semaphore's
    address public immutable wbnb;
    uint256 private immutable key0; // drand's public key
    uint256 private immutable key1;
    uint256 private immutable key2;
    uint256 private immutable key3;

    address public taxVaultToken;
    address public community;
    uint32 public votePeriod;
    uint16 public seats; // the supply is worth so many
    uint16 public maxSeats; // for one address at a time
    uint16 public creatorBps; // the creator's part of new money, in hundredths of a percent
    address public creator;
    uint256 public seatPrice; // tokens for one seat, fixed with the first

    Seats.Tree private _tree;
    mapping(uint256 index => Seat) public seatAt;
    mapping(uint256 commitment => bool) public taken;
    mapping(address owner => uint256) public seatsOf;
    uint256 public seatCount; // places ever used
    uint256[] private _free; // and those empty again

    uint256 public roundCount;
    mapping(uint256 n => Round) private _rounds;
    mapping(uint256 n => Claim) private _claims;
    mapping(uint256 n => bytes32[]) private _ballots;
    mapping(uint256 n => mapping(uint256 nullifier => bool)) public voted;

    uint256 public bonds; // held for the claim that stands
    uint256 public shared; // the part of the pot from which the creator's part was already taken
    uint256 public burnBudget;
    uint256 public observedCumulative;
    uint256 public observedAt;
    uint256 public burnedAt; // when the budget last grew
    uint256 private entered;

    event Received(address indexed sender, uint256 amount);
    event Joined(uint256 indexed index, address indexed owner, uint256 commitment);
    event Left(uint256 indexed index, address indexed owner);
    event RoundStarted(uint256 indexed n, uint64 drandRound, uint256 freezeAt, uint256 closeAt);
    event Voted(uint256 indexed n, uint256 indexed index, uint256 nullifier, uint256[4] u, uint8 c);
    event Beacon(uint256 indexed n, uint256[2] signature);
    event Claimed(uint256 indexed n, address indexed by, uint256[4] count, bytes32[] options);
    event Refuted(uint256 indexed n, uint256 indexed index, Option option, address indexed by);
    event Settled(uint256 indexed n, Option option, uint256 amount, bool done);
    event CreatorPaid(uint256 indexed n, uint256 amount);
    event Observed(uint256 cumulative);
    event Burned(uint256 spent, uint256 minOut);

    modifier guarded() {
        require(entered == 0, "reentered");
        entered = 1;
        _;
        entered = 0;
    }

    constructor(IRouter router_, IVerifier verifier_, uint256[4] memory drandKey) {
        require(Seal.isPoint(drandKey), "key");
        (key0, key1, key2, key3) = (drandKey[0], drandKey[1], drandKey[2], drandKey[3]);
        (router, verifier) = (router_, verifier_);
        wbnb = router_.WETH();
        taxVaultToken = address(1); // the template itself can never be set up
    }

    // ---------------------------------------------------------------- OpenFour template interface

    function initialize(address token, address quote, address, address[] calldata, bytes calldata data) external {
        require(taxVaultToken == address(0) && token != address(0), "initialized");
        require(quote == wbnb, "quote must be WBNB");
        (address community_, uint32 votePeriod_, uint16 seats_, uint16 maxSeats_, address creator_, uint16 creatorBps_) =
            abi.decode(data, (address, uint32, uint16, uint16, address, uint16));
        require(community_ != address(0) && community_ != address(this), "community");
        require(votePeriod_ >= 3 minutes && votePeriod_ <= 7 days, "vote period");
        require(seats_ >= 100 && seats_ <= 4000, "seats"); // the tree holds 4096
        require(maxSeats_ != 0 && maxSeats_ <= seats_, "max seats");
        require(creatorBps_ <= MAX_CREATOR_BPS, "creator's part");
        require(creatorBps_ == 0 || (creator_ != address(0) && creator_ != address(this)), "creator");
        (taxVaultToken, community, votePeriod, seats) = (token, community_, votePeriod_, seats_);
        (maxSeats, creator, creatorBps) = (maxSeats_, creator_, creatorBps_);
    }

    function taxVaultQuote() external view returns (address) {
        return wbnb;
    }

    /// @notice Zero: the template author takes no royalty, so ForwardVault sends everything here.
    function authorWallet() external pure returns (address) {
        return address(0);
    }

    /// @dev Never called for a WBNB quote, which arrives as BNB.
    function onERC20TaxReceived(address, uint256) external {}

    function moduleEncodeSchema() external pure returns (ModuleEncodeSchema memory) {
        ParamDescriptor[] memory p = new ParamDescriptor[](6);
        p[0] = ParamDescriptor("community", "address", 0, false, "Community address", "", "Fixed for good", "", "");
        p[1] = ParamDescriptor("votePeriod", "uint32", 0, false, "Voting (seconds)", "86400", "", "180", "604800");
        p[2] = ParamDescriptor("seats", "uint16", 0, false, "Seats", "1000", "One costs supply / seats", "100", "4000");
        p[3] = ParamDescriptor("maxSeats", "uint16", 0, false, "Seats per wallet, at most", "10", "1% of the seats is usual", "1", "4000");
        p[4] = ParamDescriptor("creator", "address", 0, false, "Creator's wallet", "", "Fixed for good", "", "");
        p[5] = ParamDescriptor("creatorBps", "uint16", 0, false, "Creator's part (bps)", "2500", "2500 = 25%. Paid only after a vote", "0", "5000");
        return ModuleEncodeSchema("taxvault", 1, p);
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    // ---------------------------------------------------------------- seats

    /// @notice While a round is voting every seat stays as it is: all its ballots prove against one and the same
    ///         list, so a ballot does not show when its seat was taken, and nobody votes and leaves.
    function frozen() public view returns (bool) {
        Round storage r = _rounds[roundCount];
        return block.timestamp >= r.freezeAt && block.timestamp < r.closeAt;
    }

    /// @notice Lock tokens and take one seat for each fresh commitment. The secret behind it votes, not this address.
    function join(uint256[] calldata fresh) external guarded {
        require(!frozen(), "voting");
        require(fresh.length != 0, "no seats");
        // one address cannot hold more. Somebody with many addresses still can: this makes it dearer and easier to see
        require((seatsOf[msg.sender] += fresh.length) <= maxSeats, "too many seats");
        IToken token = IToken(taxVaultToken);
        if (seatPrice == 0) seatPrice = (_supply() + seats - 1) / seats;
        require(seatPrice != 0, "no supply");
        uint256 before = token.balanceOf(address(this));
        uint256 price = fresh.length * seatPrice;
        require(token.transferFrom(msg.sender, address(this), price), "transfer");
        require(token.balanceOf(address(this)) >= before + price, "tokens missing");
        for (uint256 i; i < fresh.length; ++i) {
            uint256 commitment = fresh[i];
            require(commitment != 0 && commitment < Seats.FIELD && !taken[commitment], "bad commitment");
            uint256 index = _free.length;
            if (index != 0) {
                index = _free[index - 1];
                _free.pop();
            } else {
                index = seatCount++;
                require(index < 1 << Seats.DEPTH, "full");
            }
            taken[commitment] = true;
            seatAt[index] = Seat(msg.sender, commitment);
            _tree.set(index, commitment);
            emit Joined(index, msg.sender, commitment);
        }
    }

    /// @notice Give seats up and get their tokens back.
    function leave(uint256[] calldata indices) external guarded {
        require(!frozen(), "voting");
        for (uint256 i; i < indices.length; ++i) {
            uint256 index = indices[i];
            Seat memory s = seatAt[index];
            require(s.owner == msg.sender, "not your seat");
            --seatsOf[msg.sender];
            delete seatAt[index];
            taken[s.commitment] = false;
            _free.push(index);
            _tree.set(index, 0);
            emit Left(index, msg.sender);
        }
        require(IToken(taxVaultToken).transfer(msg.sender, indices.length * seatPrice), "transfer");
    }

    function seatsInUse() public view returns (uint256) {
        return seatCount - _free.length;
    }

    function root() external view returns (uint256) {
        return _tree.root();
    }

    /// @notice Every seat, 0 where empty. A voter reads them all and finds the way to the root at home, so that
    ///         nobody learns whose seat was asked for.
    function commitments() external view returns (uint256[] memory list) {
        list = new uint256[](seatCount);
        for (uint256 i; i < list.length; ++i) list[i] = seatAt[i].commitment;
    }

    function _supply() private view returns (uint256) {
        return IToken(taxVaultToken).totalSupply() - IToken(taxVaultToken).balanceOf(DEAD);
    }

    // ---------------------------------------------------------------- round

    function getRound(uint256 n) external view returns (Round memory) {
        return _rounds[n];
    }

    function getClaim(uint256 n) external view returns (Claim memory) {
        return _claims[n];
    }

    function ballots(uint256 n) external view returns (bytes32[] memory) {
        return _ballots[n];
    }

    function key() public view returns (uint256[4] memory) {
        return [key0, key1, key2, key3];
    }

    function pot() public view returns (uint256) {
        return address(this).balance - burnBudget - bonds;
    }

    /// @notice How long a claim can be refuted.
    function window() public view returns (uint256) {
        uint256 w = votePeriod / 3;
        return w < 3 minutes ? 3 minutes : w;
    }

    /// @notice Anyone may start a round. It costs only gas. Seats can still be taken for a third of the voting
    ///         time, so nobody can take a few, start a round and be alone in it. If too many leave in that time, no ballot is
    ///         taken and the pot stays.
    function startRound() external guarded returns (uint256 n) {
        n = roundCount;
        require(n == 0 || _rounds[n].settled, "round running");
        require(pot() >= MIN_POT, "pot too small");
        require(seatsInUse() >= MIN_SEATS, "too few seats");
        roundCount = ++n;
        Round storage r = _rounds[n];
        r.freezeAt = uint40(block.timestamp + votePeriod / 3);
        r.closeAt = r.freezeAt + votePeriod;
        r.quorum = uint32(_supply() / seatPrice / QUORUM);
        if (r.quorum == 0) r.quorum = 1;
        r.drandRound = uint64(Seal.roundAt(r.closeAt + GAP));
        r.openFrom = uint40(Seal.time(r.drandRound));
        emit RoundStarted(n, r.drandRound, r.freezeAt, r.closeAt);
    }

    /// @notice Cast a sealed ballot for a seat. Anyone can send it: it proves that it comes from a seat, and the
    ///         sender can neither read nor change it. One ballot for each seat and round.
    function vote(uint256 n, uint256[4] calldata u, uint8 c, uint256 nullifier, Proof calldata proof) external {
        require(n == roundCount && frozen(), "not voting");
        require(seatsInUse() >= MIN_SEATS, "too few seats"); // some may have left since the start. Now nobody can
        require(!voted[n][nullifier], "voted");
        require(c < 4 && Seal.isPoint(u), "bad ballot");
        uint256[4] memory signals =
            [_tree.root(), nullifier, _field(keccak256(abi.encode(u, c))), _field(scope(n))];
        require(verifier.verifyProof(proof.a, proof.b, proof.c, signals, Seats.DEPTH), "bad proof");
        voted[n][nullifier] = true;
        emit Voted(n, _ballots[n].length, nullifier, u, c);
        _ballots[n].push(keccak256(abi.encode(u, c, nullifier)));
    }

    /// @notice A seat has one nullifier for each scope: this chain, vault and round.
    function scope(uint256 n) public view returns (bytes32) {
        return keccak256(abi.encode(kind, block.chainid, address(this), n));
    }

    /// @notice Ties a ballot to the nullifier too, so a copied ballot says something random.
    function context(uint256 n, uint256 nullifier) public view returns (bytes32) {
        return keccak256(abi.encode(scope(n), nullifier));
    }

    /// @dev As Semaphore hashes a message or scope into its field.
    function _field(bytes32 value) private pure returns (uint256) {
        return uint256(keccak256(abi.encodePacked(value))) >> 8;
    }

    // ---------------------------------------------------------------- count

    /// @notice Bring drand's signature for the round. Anyone can, and a wrong one is refused.
    function light(uint256 n, uint256[2] calldata signature) public {
        Round storage r = _rounds[n];
        require(r.drandRound != 0 && r.beacon[0] == 0 && !r.settled, "no beacon needed");
        require(Seal.isBeacon(key(), r.drandRound, signature), "wrong signature");
        r.beacon = signature;
        emit Beacon(n, signature);
    }

    /// @notice Say what every ballot says: two bits each, the first in the lowest bits. The bond comes back with
    ///         the result. Everybody can read the ballots now, so everybody can check this.
    function claim(uint256 n, bytes32[] calldata options) public payable guarded {
        Round storage r = _rounds[n];
        Claim storage k = _claims[n];
        require(r.beacon[0] != 0 && !r.settled, "not countable");
        require(k.by == address(0), "claimed");
        require(msg.value >= _bond(pot() - msg.value), "bond");
        uint256 total = _ballots[n].length;
        k.count = _count(options, total);
        (k.by, k.at, k.bond, k.options) = (msg.sender, uint40(block.timestamp), msg.value, keccak256(abi.encode(options)));
        bonds += msg.value;
        emit Claimed(n, msg.sender, k.count, options);
    }

    /// @notice light, if nobody did it yet, and claim.
    function lightAndClaim(uint256 n, uint256[2] calldata signature, bytes32[] calldata options) external payable {
        if (_rounds[n].beacon[0] == 0) light(n, signature);
        claim(n, options);
    }

    /// @notice The price of a wrong claim: a twentieth of the pot, at least 0.05 BNB. It grows with the pot without
    ///         a limit, and so does what the one who proves it wrong gets. More is taken too, and comes back the same.
    function bond() external view returns (uint256) {
        return _bond(pot());
    }

    function _bond(uint256 pot_) private pure returns (uint256) {
        uint256 b = pot_ / 20;
        return b < MIN_BOND ? MIN_BOND : b;
    }

    /// @notice Show that the standing claim is wrong about one ballot. This contract opens the ballot itself, for
    ///         about 3.9 million gas. Half the bond is the sender's, the other half stays in the pot.
    function refute(
        uint256 n,
        uint256 index,
        uint256[4] calldata u,
        uint8 c,
        uint256 nullifier,
        bytes32[] calldata options
    ) external guarded {
        Claim memory k = _claims[n];
        require(k.by != address(0) && !_rounds[n].settled, "no claim");
        require(k.options == keccak256(abi.encode(options)), "other options");
        require(_ballots[n][index] == keccak256(abi.encode(u, c, nullifier)), "no such ballot");
        uint256 option = Seal.open(_rounds[n].beacon, u, c, context(n, nullifier));
        require(option != uint256(options[index / 128]) >> (index % 128 * 2) & 3, "the claim is right");
        delete _claims[n];
        bonds -= k.bond;
        emit Refuted(n, index, Option(option), msg.sender);
        _pay(msg.sender, k.bond / 2);
    }

    /// @dev Counts pairs of bits, 128 in a word. Bits after the last ballot must be 0.
    function _count(bytes32[] calldata options, uint256 total) private pure returns (uint256[4] memory count) {
        require(options.length == (total + 127) / 128, "length");
        uint256 low = type(uint256).max / 3; // 0101...
        for (uint256 i; i < options.length; ++i) {
            uint256 word = uint256(options[i]);
            uint256 a = word & low;
            uint256 b = word >> 1 & low;
            count[3] += _ones(a & b);
            count[1] += _ones(a & ~b);
            count[2] += _ones(b & ~a);
        }
        if (total % 128 != 0) require(uint256(options[options.length - 1]) >> (total % 128 * 2) == 0, "extra bits");
        count[0] = total - count[1] - count[2] - count[3];
    }

    /// @dev The number of ones, for a word with ones only in even places.
    function _ones(uint256 x) private pure returns (uint256) {
        uint256 m = type(uint256).max;
        unchecked {
            x = (x & m / 5) + (x >> 2 & m / 5); // fours
            x = (x & m / 17) + (x >> 4 & m / 17); // eights
            x = (x & m / 257) + (x >> 8 & m / 257); // sixteens: each at most 8
            return x * (m / 65_535) >> 240;
        }
    }

    // ---------------------------------------------------------------- decide

    /// @notice Anyone applies the result to the pot, once a claim has stood for the whole window.
    function settle() external guarded {
        uint256 n = roundCount;
        Round storage r = _rounds[n];
        Claim memory k = _claims[n];
        require(n != 0 && !r.settled && block.timestamp >= r.openFrom, "not settleable");
        Option option = _winner(r, k, _ballots[n].length);
        r.settled = true;
        // enough for each payment below; a payment that still fails leaves the pot for the next round
        require(gasleft() >= SETTLE_GAS, "more gas");
        if (k.by != address(0)) {
            bonds -= k.bond;
            _pay(k.by, k.bond);
        }
        bool counted = k.by != address(0) && _ballots[n].length >= r.quorum;
        if (counted && creatorBps != 0) {
            // only from money that no earlier round shared. If the creator cannot take it, the holders decide about it too
            uint256 part = (pot() - shared) * creatorBps / 10_000;
            if (_pay(creator, part)) emit CreatorPaid(n, part);
        }
        uint256 amount = pot();
        bool done = option != Option.Keep;
        if (option == Option.BuyAndBurn) {
            (bool live, uint256 cumulative,,) = _price();
            done = live;
            if (live) {
                // not while an earlier buy waits: it would have to start its wait again
                if (burnBudget == 0 || block.timestamp - observedAt > TWAP_MAX) _observe(cumulative);
                burnBudget += amount;
                burnedAt = block.timestamp;
            }
        } else if (option == Option.Holders) {
            try IToken(taxVaultToken).manualFundHolderRewards{value: amount}(0) {}
            catch {
                done = false;
            }
        } else if (option == Option.Community) {
            (done,) = community.call{value: amount, gas: 50_000}("");
        }
        if (counted) shared = done ? 0 : amount;
        emit Settled(n, option, done ? amount : 0, done);
    }

    /// @dev Most ballots win. Below the quorum: keep. An exact tie is decided by drand's signature, which nobody
    ///      knew while ballots could still be cast.
    function _winner(Round storage r, Claim memory k, uint256 total) private view returns (Option) {
        if (total < r.quorum) return Option.Keep;
        if (k.by == address(0)) {
            require(block.timestamp >= r.openFrom + GIVE_UP, "nobody counted");
            return Option.Keep;
        }
        require(block.timestamp >= k.at + window(), "claim can be refuted");
        uint256 best;
        uint256 tied;
        uint256[4] memory top;
        for (uint256 i; i < 4; ++i) {
            if (k.count[i] > best) (best, tied) = (k.count[i], 0);
            if (k.count[i] == best) top[tied++] = i;
        }
        return Option(top[uint256(keccak256(abi.encode(r.beacon))) % tied]);
    }

    /// @dev A receiver that refuses leaves the money in the pot, and cannot hold up the round.
    function _pay(address to, uint256 amount) private returns (bool ok) {
        (ok,) = to.call{value: amount, gas: 50_000}("");
    }

    // ---------------------------------------------------------------- buy back

    /// @notice Spend a slice of the burn budget on the pool and send the tokens to the dead address.
    ///         The minimum output comes from the pool's own average price since the last observation,
    ///         at least 30 minutes ago. The caller chooses no number.
    function executeBurn() external guarded {
        uint256 budget = burnBudget;
        require(budget != 0, "nothing to burn");
        (bool live, uint256 cumulative, uint256 reserveBnb,) = _price();
        require(live, "no pool");
        uint256 elapsed = block.timestamp - observedAt;
        if (elapsed > TWAP_MAX) return _observe(cumulative); // too old: start again
        require(elapsed >= TWAP_MIN, "too soon");

        uint256 average; // tokens per wei, times 2^112
        unchecked {
            average = (cumulative - observedCumulative) / elapsed;
        }
        uint256 amount = reserveBnb * POOL_BPS / 10_000;
        if (amount > MAX_BUY) amount = MAX_BUY;
        if (amount > budget) amount = budget;
        uint256 keep = 10_000 - IToken(taxVaultToken).buyFeeRate() - SLIPPAGE_BPS;
        uint256 minOut = (average * amount >> 112) * keep / 10_000;
        burnBudget = budget - amount;
        _observe(cumulative); // also makes the next buy wait
        address[] memory path = new address[](2);
        (path[0], path[1]) = (wbnb, taxVaultToken);
        router.swapExactETHForTokensSupportingFeeOnTransferTokens{value: amount}(minOut, path, DEAD, block.timestamp);
        emit Burned(amount, minOut);
    }

    /// @notice What is not spent 30 days after the last decision for it goes back into the pot, for example because
    ///         the pool is gone. Buys do not put this off: in an emptied pool they could be made with dust for ever.
    function releaseBurn() external guarded {
        require(burnBudget != 0 && block.timestamp >= burnedAt + GIVE_UP, "still burning");
        shared += burnBudget; // the creator had a part of it when the holders decided to burn
        burnBudget = 0;
    }

    function _observe(uint256 cumulative) private {
        (observedCumulative, observedAt) = (cumulative, block.timestamp);
        emit Observed(cumulative);
    }

    /// @dev The pool's cumulative price of BNB in tokens, brought up to this block (Uniswap V2 oracle).
    function _price() private view returns (bool live, uint256 cumulative, uint256 reserveBnb, uint256 reserveToken) {
        address pair = IFactory(router.factory()).getPair(taxVaultToken, wbnb);
        if (pair == address(0)) return (false, 0, 0, 0);
        (uint112 r0, uint112 r1, uint32 last) = IPair(pair).getReserves();
        bool tokenFirst = IPair(pair).token0() == taxVaultToken;
        (reserveToken, reserveBnb) = tokenFirst ? (r0, r1) : (r1, r0);
        if (reserveToken == 0 || reserveBnb == 0 || IToken(taxVaultToken).tokenPhase() != 3) return (false, 0, 0, 0);
        cumulative = tokenFirst ? IPair(pair).price1CumulativeLast() : IPair(pair).price0CumulativeLast();
        unchecked {
            cumulative += (reserveToken << 112) / reserveBnb * (uint32(block.timestamp) - last);
        }
        live = true;
    }
}
