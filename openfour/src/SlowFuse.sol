// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IRouter, IFactory, IPair, IToken, ModuleEncodeSchema, ParamDescriptor} from "./Interfaces.sol";
import {Seal} from "./Seal.sol";

/// @title Slow Fuse: a tax vault template for OpenFour "Unverified Royalty".
/// @notice ForwardVault clones this contract for one token and sends it the founder tax as BNB.
///         Token holders lock tokens and vote on one of four fixed options with sealed ballots.
///         Nobody can read a choice before drand publishes its round. After that every ballot opens,
///         whether or not its voter wants it to: a ballot that cannot be opened does not exist.
///         The result stands only when the ballots still closed could not change it. If nobody opens
///         enough of them for 30 days, the pot stays where it is.
///         No owner, no upgrade, no withdrawal of the pot, no free-form calls.
contract SlowFuse {
    enum Option {
        Keep,
        BuyAndBurn,
        Holders,
        Community
    }

    struct Round {
        uint64 drandRound;
        uint40 closeAt;
        uint40 openFrom;
        bool settled;
        uint256 quorum; // weight that must vote, fixed at the start
        uint256 cast; // weight of all ballots
        uint256[4] weight; // weight of the opened ballots, by option
        uint256[2] beacon; // drand's signature, once somebody brought it
    }

    struct Vote {
        bytes32 ballot;
        uint256 weight; // zero once opened or taken back
    }

    struct Ballot {
        address voter;
        uint256[4] u;
        uint8 c;
    }

    address private constant DEAD = address(0xdEaD);
    bytes32 public constant kind = "slow-fuse.v1";
    uint256 public constant MIN_POT = 0.01 ether;
    uint256 public constant QUORUM_BPS = 100; // all votes together must hold 1% of the supply
    uint256 public constant GAP = 5 minutes; // from the end of voting to the drand round
    uint256 public constant LOCK = 15 minutes; // tokens stay locked this long after voting ends
    uint256 public constant OPEN_FEE = 0.0004 ether; // each ballot carries the money for its own opening
    uint256 public constant GIVE_UP = 30 days; // after this a round nobody opened, or a burn that never works, ends
    uint256 public constant TWAP_MIN = 30 minutes;
    uint256 public constant TWAP_MAX = 1 days;
    uint256 public constant POOL_BPS = 100; // one buy spends at most 1% of the pool's BNB
    uint256 public constant SLIPPAGE_BPS = 400; // pool fee, price impact and drift together
    uint256 public constant MAX_BUY = 0.5 ether; // and never more than this
    uint256 public constant SETTLE_GAS = 400_000;

    IRouter public immutable router;
    address public immutable wbnb;
    uint256 private immutable key0; // drand's public key
    uint256 private immutable key1;
    uint256 private immutable key2;
    uint256 private immutable key3;

    address public taxVaultToken;
    address public community;
    uint32 public votePeriod;

    uint256 public roundCount;
    mapping(uint256 n => Round) private _rounds;
    mapping(uint256 n => mapping(address voter => Vote)) public votes;
    mapping(address voter => uint256) public locked;
    mapping(address voter => uint256) public lockedUntil;

    uint256 public openFees; // held for ballots that are still closed
    uint256 public burnBudget;
    uint256 public observedCumulative;
    uint256 public observedAt;
    uint256 public burnedAt; // when the budget last grew or a buy last worked
    uint256 private entered;

    event Received(address indexed sender, uint256 amount);
    event RoundStarted(uint256 indexed n, uint64 drandRound, uint256 closeAt);
    event Voted(uint256 indexed n, address indexed voter, uint256 weight, uint256[4] u, uint8 c);
    event Beacon(uint256 indexed n, uint256[2] signature);
    event Opened(uint256 indexed n, address indexed voter, Option option, uint256 weight);
    event Settled(uint256 indexed n, Option option, uint256 amount, bool done);
    event Observed(uint256 cumulative);
    event Burned(uint256 spent, uint256 minOut);

    modifier guarded() {
        require(entered == 0, "reentered");
        entered = 1;
        _;
        entered = 0;
    }

    constructor(IRouter router_, uint256[4] memory drandKey) {
        require(Seal.isPoint(drandKey), "key");
        (key0, key1, key2, key3) = (drandKey[0], drandKey[1], drandKey[2], drandKey[3]);
        router = router_;
        wbnb = router_.WETH();
        taxVaultToken = address(1); // the template itself can never be set up
    }

    // ---------------------------------------------------------------- OpenFour template interface

    function initialize(address token, address quote, address, address[] calldata, bytes calldata data) external {
        require(taxVaultToken == address(0) && token != address(0), "initialized");
        require(quote == wbnb, "quote must be WBNB");
        (address community_, uint32 votePeriod_) = abi.decode(data, (address, uint32));
        require(community_ != address(0) && community_ != address(this), "community");
        require(votePeriod_ >= 10 minutes && votePeriod_ <= 7 days, "vote period");
        (taxVaultToken, community, votePeriod) = (token, community_, votePeriod_);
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
        ParamDescriptor[] memory p = new ParamDescriptor[](2);
        p[0] = ParamDescriptor("community", "address", 0, false, "Community address", "", "Fixed for good", "", "");
        p[1] = ParamDescriptor("votePeriod", "uint32", 0, false, "Voting (seconds)", "86400", "", "600", "604800");
        return ModuleEncodeSchema("taxvault", 1, p);
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    // ---------------------------------------------------------------- round

    function getRound(uint256 n) external view returns (Round memory) {
        return _rounds[n];
    }

    function key() public view returns (uint256[4] memory) {
        return [key0, key1, key2, key3];
    }

    function pot() public view returns (uint256) {
        return address(this).balance - burnBudget - openFees;
    }

    /// @notice Anyone may start a round. It costs only gas.
    function startRound() external returns (uint256 n) {
        n = roundCount;
        require(n == 0 || _rounds[n].settled, "round running");
        require(pot() >= MIN_POT, "pot too small");
        roundCount = ++n;
        Round storage r = _rounds[n];
        r.closeAt = uint40(block.timestamp + votePeriod);
        r.quorum = (IToken(taxVaultToken).totalSupply() - IToken(taxVaultToken).balanceOf(DEAD)) * QUORUM_BPS / 10_000;
        r.drandRound = uint64(Seal.roundAt(r.closeAt + GAP));
        r.openFrom = uint40(Seal.time(r.drandRound));
        emit RoundStarted(n, r.drandRound, r.closeAt);
    }

    /// @notice Lock tokens (they count as weight) and cast one sealed ballot, made for this voter and round.
    ///         unlock() returns the tokens 15 minutes after voting ends, opened or not.
    ///         The fee goes to whoever opens the ballot, so many small ballots cannot hold up a result.
    function vote(uint256[4] calldata u, uint8 c, uint256 amount) external payable guarded {
        uint256 n = roundCount;
        Round storage r = _rounds[n];
        require(block.timestamp < r.closeAt, "voting closed");
        require(votes[n][msg.sender].ballot == 0, "voted");
        require(c < 4 && Seal.isPoint(u), "bad ballot");
        require(msg.value == OPEN_FEE, "opening fee");
        openFees += OPEN_FEE;
        if (amount != 0) {
            IToken token = IToken(taxVaultToken);
            uint256 before = token.balanceOf(address(this));
            require(token.transferFrom(msg.sender, address(this), amount), "transfer");
            locked[msg.sender] += token.balanceOf(address(this)) - before;
        }
        uint256 weight = locked[msg.sender];
        require(weight != 0, "no tokens");
        lockedUntil[msg.sender] = r.closeAt + LOCK;
        votes[n][msg.sender] = Vote(keccak256(abi.encode(u, c)), weight);
        r.cast += weight;
        emit Voted(n, msg.sender, weight, u, c);
    }

    function unlock() external guarded {
        require(block.timestamp >= lockedUntil[msg.sender], "locked");
        uint256 amount = locked[msg.sender];
        locked[msg.sender] = 0;
        require(IToken(taxVaultToken).transfer(msg.sender, amount), "transfer");
    }

    // ---------------------------------------------------------------- open

    /// @notice Bring drand's signature for the round. Anyone can, and a wrong one is refused.
    function light(uint256 n, uint256[2] calldata signature) public {
        Round storage r = _rounds[n];
        require(r.drandRound != 0 && r.beacon[0] == 0 && !r.settled, "no beacon needed");
        require(Seal.isBeacon(key(), r.drandRound, signature), "wrong signature");
        r.beacon = signature;
        emit Beacon(n, signature);
    }

    /// @notice Open anybody's ballots, about 3.9 million gas each, and earn their fees. Ballots opened
    ///         before are skipped.
    function open(uint256 n, Ballot[] calldata ballots) public guarded {
        Round storage r = _rounds[n];
        uint256[2] memory beacon = r.beacon;
        require(beacon[0] != 0, "no beacon yet");
        require(!r.settled, "settled");
        uint256 opened;
        for (uint256 i; i < ballots.length; ++i) {
            Ballot calldata b = ballots[i];
            Vote memory v = votes[n][b.voter];
            require(v.ballot != 0 && keccak256(abi.encode(b.u, b.c)) == v.ballot, "no such vote");
            if (v.weight == 0) continue;
            uint256 option = Seal.open(beacon, b.u, b.c, context(n, b.voter));
            votes[n][b.voter].weight = 0;
            r.weight[option] += v.weight;
            ++opened;
            emit Opened(n, b.voter, Option(option), v.weight);
        }
        if (opened != 0) _payFee(msg.sender, opened * OPEN_FEE);
    }

    /// @notice light, if nobody did it yet, and open.
    function lightAndOpen(uint256 n, uint256[2] calldata signature, Ballot[] calldata ballots) external {
        if (_rounds[n].beacon[0] == 0) light(n, signature);
        open(n, ballots);
    }

    /// @notice The result did not need your ballot? Then its fee is yours again.
    function takeBack(uint256 n, address to) external guarded {
        require(_rounds[n].settled && votes[n][msg.sender].weight != 0, "nothing to take back");
        votes[n][msg.sender].weight = 0;
        _payFee(to, OPEN_FEE);
    }

    function _payFee(address to, uint256 amount) private {
        openFees -= amount;
        (bool ok,) = to.call{value: amount}("");
        require(ok, "fee refused");
    }

    /// @notice Read any ballot without a transaction, with the code that open() uses.
    function peek(uint64 drandRound, uint256[2] calldata signature, uint256[4] calldata u, uint8 c, bytes32 context_)
        external
        view
        returns (Option)
    {
        require(Seal.isBeacon(key(), drandRound, signature), "wrong signature");
        require(c < 4 && Seal.isPoint(u), "bad ballot");
        return Option(Seal.open(signature, u, c, context_));
    }

    /// @notice Ties a ballot to this chain, vault, round and voter, so a copied ballot says something random.
    function context(uint256 n, address voter) public view returns (bytes32) {
        return keccak256(abi.encode(kind, block.chainid, address(this), n, voter));
    }

    // ---------------------------------------------------------------- decide

    /// @notice Anyone applies the result to the pot, as soon as the closed ballots cannot change it.
    function settle() external guarded {
        uint256 n = roundCount;
        Round storage r = _rounds[n];
        require(n != 0 && !r.settled && block.timestamp >= r.openFrom, "not settleable");
        Option option = _winner(r);
        r.settled = true;
        // enough for each payment below; a payment that still fails leaves the pot for the next round
        require(gasleft() >= SETTLE_GAS, "more gas");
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
        emit Settled(n, option, done ? amount : 0, done);
    }

    /// @dev Most weight wins. Below the quorum: keep. An exact tie is decided by drand's signature,
    ///      which nobody knew while ballots could still be cast.
    function _winner(Round storage r) private view returns (Option) {
        if (r.cast == 0 || r.cast < r.quorum) return Option.Keep;
        uint256 closed = r.cast;
        uint256 best;
        uint256 second;
        uint256 tied;
        uint256[4] memory top;
        for (uint256 i; i < 4; ++i) {
            uint256 w = r.weight[i];
            closed -= w;
            if (w > best) {
                (second, best, tied, top[0]) = (best, w, 1, i);
            } else {
                if (w > second) second = w;
                if (w == best) top[tied++] = i;
            }
        }
        if (tied == 1 && best - second > closed) return Option(top[0]);
        if (closed == 0) return Option(top[uint256(keccak256(abi.encode(r.beacon))) % tied]);
        require(block.timestamp >= r.openFrom + GIVE_UP, "open more ballots");
        return Option.Keep;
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
        burnedAt = block.timestamp;
        _observe(cumulative); // also makes the next buy wait
        address[] memory path = new address[](2);
        (path[0], path[1]) = (wbnb, taxVaultToken);
        router.swapExactETHForTokensSupportingFeeOnTransferTokens{value: amount}(minOut, path, DEAD, block.timestamp);
        emit Burned(amount, minOut);
    }

    /// @notice If nothing could be bought for 30 days, for example because the pool is gone, what is left
    ///         goes back into the pot.
    function releaseBurn() external guarded {
        require(burnBudget != 0 && block.timestamp >= burnedAt + GIVE_UP, "still burning");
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
