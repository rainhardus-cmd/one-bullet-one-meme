// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IEngine, IRouter, IFactory, IPair, IToken, ModuleEncodeSchema, ParamDescriptor} from "./Interfaces.sol";
import {Opening} from "./Opening.sol";

/// @title SealedRoyalty: a tax vault template for OpenFour "Unverified Royalty".
/// @notice ForwardVault clones this contract for one token and sends it the founder tax as BNB.
///         Token holders lock tokens and vote with sealed envelopes on one of four fixed options.
///         Nobody can read a choice before drand round R; after it, anyone can open any envelope on chain.
///         No owner, no upgrade, no withdrawal of the pot, no free-form calls.
/// @dev Needs the BLS12-381 G2MSM precompile (EIP-2537).
contract SealedRoyalty {
    enum Option {
        Keep,
        BuyAndBurn,
        Holders,
        Community
    }

    struct Round {
        uint256 matchId;
        uint256 engineRound;
        uint64 drandRound;
        uint40 closeAt;
        uint40 openFrom;
        uint40 openUntil;
        bool settled;
        uint256 quorum; // opened weight needed, fixed at the start
        uint256[4] weight;
    }

    struct Vote {
        bytes32 ciphertextHash;
        uint256 weight;
    }

    address private constant DEAD = address(0xdEaD);
    bytes32 public constant kind = "sealed-royalty.v1";
    uint256 public constant MIN_POT = 0.01 ether;
    uint256 public constant QUORUM_BPS = 100; // opened votes must hold 1% of the supply
    uint256 public constant DRAW_GAP = 900; // seconds from the end of voting to drand round R
    uint256 public constant TWAP_MIN = 30 minutes;
    uint256 public constant TWAP_MAX = 1 days;
    uint256 public constant POOL_BPS = 100; // one buy spends at most 1% of the pool's BNB
    uint256 public constant SLIPPAGE_BPS = 400; // pool fee, price impact and drift together
    uint256 public constant MAX_BUY = 0.5 ether; // and never more than this
    uint256 public constant WITHHOLD_LOCK = 30 days; // for tokens whose vote nobody opened
    uint256 public constant SETTLE_GAS = 400_000;
    uint64 private constant MAX_GAS_PRICE = 5 gwei;
    bytes32 private constant BIND = keccak256("SealDrawEngine.bind.v1");

    IEngine public immutable engine;
    IRouter public immutable router;
    address public immutable wbnb;

    address public taxVaultToken;
    address public community;
    uint32 public votePeriod;
    uint32 public openPeriod;

    uint256 public roundCount;
    mapping(uint256 n => Round) private _rounds;
    mapping(uint256 n => mapping(address voter => Vote)) public votes;
    mapping(address voter => uint256) public locked;
    mapping(address voter => uint256) public lockedUntil;

    uint256 public burnBudget;
    uint256 public observedCumulative;
    uint256 public observedAt;
    uint256 private entered;

    event Received(address indexed sender, uint256 amount);
    event RoundStarted(uint256 indexed n, uint256 matchId, uint256 engineRound, uint64 drandRound, uint256 closeAt);
    event Voted(uint256 indexed n, address indexed voter, uint256 weight, bytes ciphertext);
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

    constructor(IEngine engine_, IRouter router_) {
        engine = engine_;
        router = router_;
        wbnb = router_.WETH();
        taxVaultToken = address(1); // the template itself can never be set up
    }

    // ---------------------------------------------------------------- OpenFour template interface

    function initialize(address token, address quote, address, address[] calldata, bytes calldata data) external {
        require(taxVaultToken == address(0) && token != address(0), "initialized");
        require(quote == wbnb, "quote must be WBNB");
        (address community_, uint32 votePeriod_, uint32 openPeriod_) = abi.decode(data, (address, uint32, uint32));
        require(community_ != address(0) && community_ != address(this), "community");
        require(votePeriod_ >= 10 minutes && votePeriod_ <= 7 days, "vote period");
        require(openPeriod_ >= 1 hours && openPeriod_ <= 7 days, "open period");
        (taxVaultToken, community, votePeriod, openPeriod) = (token, community_, votePeriod_, openPeriod_);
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
        ParamDescriptor[] memory p = new ParamDescriptor[](3);
        p[0] = ParamDescriptor("community", "address", 0, false, "Community address", "", "Fixed for good", "", "");
        p[1] = ParamDescriptor("votePeriod", "uint32", 0, false, "Voting (seconds)", "86400", "", "600", "604800");
        p[2] = ParamDescriptor("openPeriod", "uint32", 0, false, "Opening (seconds)", "86400", "", "3600", "604800");
        return ModuleEncodeSchema("taxvault", 1, p);
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    // ---------------------------------------------------------------- round

    /// @notice SealDrawEngine asks its rules for this: one side, four options, one round.
    function shape() external pure returns (uint8, uint8, uint8) {
        return (1, 4, 1);
    }

    function getRound(uint256 n) external view returns (Round memory) {
        return _rounds[n];
    }

    function pot() public view returns (uint256) {
        return address(this).balance - burnBudget;
    }

    /// @notice Anyone may start a round and pays the engine's random number budget.
    function startRound() external payable returns (uint256 n) {
        n = roundCount;
        require(n == 0 || _rounds[n].settled, "round running");
        require(address(this).balance - msg.value - burnBudget >= MIN_POT, "pot too small");
        roundCount = ++n;
        Round storage r = _rounds[n];
        r.closeAt = uint40(block.timestamp + votePeriod);
        r.quorum = (IToken(taxVaultToken).totalSupply() - IToken(taxVaultToken).balanceOf(DEAD)) * QUORUM_BPS / 10_000;
        // first drand round at or after closeAt + DRAW_GAP
        r.drandRound = uint64((r.closeAt + DRAW_GAP - engine.DRAND_GENESIS() + 2) / 3 + 1);
        r.openFrom = uint40(engine.drandTime(r.drandRound));
        r.openUntil = r.openFrom + openPeriod;
        IEngine.Schedule[] memory s = new IEngine.Schedule[](1);
        s[0] = IEngine.Schedule(uint40(block.timestamp), r.closeAt, r.drandRound);
        r.matchId = engine.openMatch{value: msg.value}(address(this), bytes32(0), MAX_GAS_PRICE, s);
        r.engineRound = engine.getMatch(r.matchId).firstRound;
        emit RoundStarted(n, r.matchId, r.engineRound, r.drandRound, r.closeAt);
    }

    /// @notice Lock tokens (they count as weight) and cast one sealed vote. `signature` is the engine's
    ///         envelope signature. Locked tokens come back with unlock() once voting is over and the
    ///         vote is opened. A vote that nobody opened holds them for 30 days.
    function vote(bytes calldata ciphertext, uint256 amount, bytes calldata signature) external guarded {
        uint256 n = roundCount;
        Round storage r = _rounds[n];
        require(block.timestamp < r.closeAt, "voting closed");
        require(votes[n][msg.sender].ciphertextHash == 0, "voted");
        require(block.timestamp >= lockedUntil[msg.sender], "earlier vote unopened");
        if (amount != 0) {
            IToken token = IToken(taxVaultToken);
            uint256 before = token.balanceOf(address(this));
            require(token.transferFrom(msg.sender, address(this), amount), "transfer");
            locked[msg.sender] += token.balanceOf(address(this)) - before;
        }
        uint256 weight = locked[msg.sender];
        require(weight != 0 && ciphertext.length == 160, "no vote");
        lockedUntil[msg.sender] = r.closeAt + WITHHOLD_LOCK; // open() shortens this
        votes[n][msg.sender] = Vote(keccak256(ciphertext), weight);

        IEngine.Envelope[] memory e = new IEngine.Envelope[](1);
        e[0] = IEngine.Envelope(msg.sender, 0, ciphertext, signature, new bytes32[](0));
        engine.submit(r.engineRound, e);
        // true also when someone else already published this envelope for the voter
        require(engine.hasSealed(r.engineRound, msg.sender), "bad signature");
        emit Voted(n, msg.sender, weight, ciphertext);
    }

    function unlock() external guarded {
        require(block.timestamp >= lockedUntil[msg.sender], "locked");
        uint256 amount = locked[msg.sender];
        locked[msg.sender] = 0;
        require(IToken(taxVaultToken).transfer(msg.sender, amount), "transfer");
    }

    // ---------------------------------------------------------------- open

    /// @notice Open anybody's envelope. `sigma` is computed from the ciphertext and drand's signature for R.
    ///         A wrong sigma reverts. V is not checked (see Opening), so the author of a
    ///         broken V can open alone, or not at all; not opening costs the 30 day lock.
    function open(uint256 n, address voter, bytes calldata ciphertext, bytes32 sigma) external {
        Round storage r = _rounds[n];
        require(block.timestamp >= r.openFrom && block.timestamp < r.openUntil, "not opening");
        Vote memory v = votes[n][voter];
        require(v.weight != 0 && keccak256(ciphertext) == v.ciphertextHash, "no such vote");
        bytes32 message = Opening.open(ciphertext, sigma);

        // version 1, side 0, option, 13 salt bytes, 16 bytes binding it to this voter and round
        bytes16 tag = bytes16(
            keccak256(
                abi.encode(
                    BIND, block.chainid, engine, r.matchId, r.engineRound, uint8(1), r.drandRound, uint8(0), voter
                )
            )
        );
        uint8 option = uint8(message[2]);
        require(message[0] == 0x01 && message[1] == 0 && option < 4, "bad vote");
        require(bytes16(message << 128) == tag, "sealed for another voter or round");

        delete votes[n][voter].weight;
        lockedUntil[voter] = r.closeAt;
        r.weight[option] += v.weight;
        emit Opened(n, voter, Option(option), v.weight);
    }

    // ---------------------------------------------------------------- decide

    /// @notice After the opening window, anyone applies the result to the pot.
    function settle() external {
        uint256 n = roundCount;
        Round storage r = _rounds[n];
        require(n != 0 && !r.settled && block.timestamp >= r.openUntil, "not settleable");
        r.settled = true;

        Option option = _winner(r);
        // so that a caller cannot make the payment fail by sending too little gas
        require(gasleft() >= SETTLE_GAS, "more gas");
        uint256 amount = pot();
        bool done = option != Option.Keep;
        if (option == Option.BuyAndBurn) {
            (bool live, uint256 cumulative,,) = _price();
            done = live;
            if (live) {
                burnBudget += amount;
                _observe(cumulative);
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

    /// @dev Most opened weight wins. Below quorum: keep. A tie is decided by the engine's VRF number,
    ///      or keeps the pot if nobody had that number drawn.
    function _winner(Round storage r) private view returns (Option) {
        uint256 best;
        uint256 tied;
        uint256 total;
        uint256[4] memory top;
        for (uint256 i; i < 4; ++i) {
            uint256 w = r.weight[i];
            total += w;
            if (w > best) {
                (best, tied, top[0]) = (w, 1, i);
            } else if (w != 0 && w == best) {
                top[tied++] = i;
            }
        }
        if (total == 0 || total < r.quorum) return Option.Keep;
        if (tied == 1) return Option(top[0]);
        if (engine.getRound(r.engineRound).state != IEngine.State.Drawn) return Option.Keep;
        return Option(top[uint256(keccak256(abi.encode(engine.vrfSeed(r.engineRound)))) % tied]);
    }

    // ---------------------------------------------------------------- buy back

    /// @notice Spend a slice of the burn budget on the pool and send the tokens to the dead address.
    ///         The minimum output comes from the pool's own average price since the last observation,
    ///         at least 30 minutes ago. The caller chooses no number.
    function executeBurn() external {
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
