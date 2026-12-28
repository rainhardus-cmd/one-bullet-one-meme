// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IRules, IVRFWrapper} from "./Interfaces.sol";

/// @title Seal, Draw, Decide, Check.
/// @notice Holds time-locked envelopes and one VRF number per round. It never decides a result:
///         anyone computes it from the chain and drand. There is no owner, pause or upgrade.
///         It holds no stakes or prizes: the only money is BNB that pays for VRF.
contract SealDrawEngine {
    // drand quicknet (bls-unchained-g1-rfc9380). Round r is published at GENESIS + (r - 1) * PERIOD.
    bytes32 public constant DRAND_CHAIN_HASH = 0x52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971;
    uint256 public constant DRAND_GENESIS = 1692803367;
    uint256 public constant DRAND_PERIOD = 3;

    /// @dev IBE ciphertext of a 32-byte message: U (96) + V (32) + W (32).
    uint256 public constant CIPHERTEXT_LENGTH = 160;
    uint256 public constant MAX_BATCH = 100;
    uint256 public constant MAX_ROUNDS = 32;
    uint256 public constant MAX_SIDES = 8;
    /// @dev Envelopes stop this long (at least) before drand round R. Twenty drand periods, so a block
    ///      timestamp a few seconds off cannot admit an envelope written after R. It is also the time
    ///      left to send draw().
    uint256 public constant MIN_SEAL_GAP = 60;
    uint256 public constant MAX_SEAL_GAP = 1 days;
    uint256 public constant MAX_AHEAD = 30 days;
    uint256 public constant STUCK_TIMEOUT = 1 days;
    uint32 public constant CALLBACK_GAS = 100_000;
    uint16 public constant CONFIRMATIONS = 10;
    /// @dev A match is funded for one draw per round at this price, and draw() may not use a higher one.
    uint256 public constant MAX_DRAW_GAS_PRICE = 3 gwei;

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant ENVELOPE_TYPEHASH =
        keccak256("Envelope(uint256 roundId,uint8 side,bytes32 ciphertextHash)");
    bytes32 private constant SEED_DOMAIN = keccak256("SealDrawEngine.seed.v1");

    enum State {
        None,
        Scheduled,
        Requested,
        Drawn,
        Void
    }

    enum Skip {
        Side,
        Length,
        Duplicate,
        NotListed,
        Signature
    }

    struct Schedule {
        uint40 openAt;
        uint40 closeAt;
        uint64 drandRound;
    }

    struct Envelope {
        address voter;
        uint8 side;
        bytes ciphertext;
        bytes signature;
        bytes32[] proof;
    }

    struct Match {
        address funder;
        uint8 rounds;
        uint8 sides;
        uint8 options;
        address rules;
        bytes32 voterRoot;
        uint256 firstRound;
        uint256 balance;
    }

    struct Round {
        uint64 matchId;
        uint8 index;
        State state;
        uint40 openAt;
        uint40 closeAt;
        uint40 requestedAt;
        uint64 drandRound;
        uint64 firstBlock;
        uint64 lastBlock;
        bytes32 envelopeHash;
        uint256 counts; // eight uint32 counters, side 0 in the lowest bits
        uint256 word;
    }

    IVRFWrapper public immutable wrapper;

    uint256 public matchCount;
    uint256 public roundCount;
    mapping(uint256 matchId => Match) private _matches;
    mapping(uint256 roundId => Round) private _rounds;
    mapping(uint256 roundId => mapping(address voter => bool)) public hasSealed;
    mapping(uint256 requestId => uint256 roundId) public roundOfRequest;

    event MatchOpened(uint256 indexed matchId, address indexed funder, address rules, bytes32 voterRoot);
    event RoundScheduled(uint256 indexed roundId, uint256 indexed matchId, uint8 index, Schedule schedule);
    event Sealed(uint256 indexed roundId, address indexed voter, uint8 side, bytes ciphertext);
    event Skipped(uint256 indexed roundId, address indexed voter, Skip reason);
    event DrawRequested(uint256 indexed roundId, uint256 requestId, uint256 fee);
    event Drawn(uint256 indexed roundId, uint256 word);
    event Voided(uint256 indexed roundId);
    event Funded(uint256 indexed matchId, uint256 amount);
    event Refunded(uint256 indexed matchId, uint256 amount);

    error BadShape();
    error BadSchedule(uint256 position);
    error Underfunded(uint256 required);
    error NotOpen();
    error BadBatch();
    error NotDrawable();
    error GasPriceTooHigh();
    error DuplicateRequest();
    error OnlyWrapper();
    error NotVoidable();
    error NotFinished();
    error NotDrawn();
    error TransferFailed();

    constructor(address vrfWrapper) {
        require(vrfWrapper.code.length != 0, "no wrapper");
        wrapper = IVRFWrapper(vrfWrapper);
    }

    // ---------------------------------------------------------------- open

    /// @notice Fix the rules, the voter list and every round's times before the first envelope.
    ///         Whoever opens pays the VRF budget and gets back what is left. Nothing can be changed later.
    /// @param voterRoot 0 lets anyone seal. Otherwise a Merkle root of (voter, side) pairs.
    function openMatch(address rules, bytes32 voterRoot, Schedule[] calldata schedule)
        external
        payable
        returns (uint256 matchId)
    {
        (uint8 sides, uint8 options, uint8 maxRounds) = IRules(rules).shape();
        uint256 n = schedule.length;
        if (sides == 0 || sides > MAX_SIDES || options == 0 || n == 0 || n > maxRounds || n > MAX_ROUNDS) {
            revert BadShape();
        }
        uint256 required = n * wrapper.estimateRequestPriceNative(CALLBACK_GAS, 1, MAX_DRAW_GAS_PRICE);
        if (msg.value < required) revert Underfunded(required);

        matchId = ++matchCount;
        uint256 first = roundCount + 1;
        roundCount += n;
        _matches[matchId] =
            Match(msg.sender, uint8(n), sides, options, rules, voterRoot, first, msg.value);
        emit MatchOpened(matchId, msg.sender, rules, voterRoot);
        emit Funded(matchId, msg.value);

        uint256 previousClose;
        for (uint256 i; i < n; ++i) {
            Schedule calldata s = schedule[i];
            uint256 opening = drandTime(s.drandRound);
            if (
                s.openAt < previousClose || s.closeAt <= s.openAt || s.closeAt <= block.timestamp
                    || s.closeAt > block.timestamp + MAX_AHEAD || opening < s.closeAt + MIN_SEAL_GAP
                    || opening > s.closeAt + MAX_SEAL_GAP
            ) revert BadSchedule(i);
            previousClose = s.closeAt;
            Round storage r = _rounds[first + i];
            r.matchId = uint64(matchId);
            r.index = uint8(i + 1);
            r.state = State.Scheduled;
            r.openAt = s.openAt;
            r.closeAt = s.closeAt;
            r.drandRound = s.drandRound;
            emit RoundScheduled(first + i, matchId, uint8(i + 1), s);
        }
    }

    function fund(uint256 matchId) external payable {
        if (_matches[matchId].funder == address(0)) revert BadShape();
        _matches[matchId].balance += msg.value;
        emit Funded(matchId, msg.value);
    }

    // ---------------------------------------------------------------- seal

    /// @notice Put envelopes on chain. Anyone may send: the operator for everybody, or a voter alone.
    ///         A bad entry is skipped with an event, so it cannot make the rest of a batch fail.
    function submit(uint256 roundId, Envelope[] calldata envelopes) external returns (uint256 accepted) {
        Round storage r = _rounds[roundId];
        if (r.state != State.Scheduled || block.timestamp < r.openAt || block.timestamp >= r.closeAt) revert NotOpen();
        uint256 n = envelopes.length;
        if (n == 0 || n > MAX_BATCH) revert BadBatch();

        Match storage m = _matches[r.matchId];
        uint256 sides = m.sides;
        bytes32 root = m.voterRoot;
        bytes32 domain = domainSeparator();
        bytes32 running = r.envelopeHash;
        uint256 counts = r.counts;

        for (uint256 i; i < n; ++i) {
            Envelope calldata e = envelopes[i];
            address voter = e.voter;
            if (e.side >= sides) {
                emit Skipped(roundId, voter, Skip.Side);
            } else if (e.ciphertext.length != CIPHERTEXT_LENGTH) {
                emit Skipped(roundId, voter, Skip.Length);
            } else if (hasSealed[roundId][voter]) {
                emit Skipped(roundId, voter, Skip.Duplicate);
            } else if (root != bytes32(0) && !_listed(root, voter, e.side, e.proof)) {
                emit Skipped(roundId, voter, Skip.NotListed);
            } else {
                bytes32 ciphertextHash = keccak256(e.ciphertext);
                if (
                    voter != msg.sender
                        && !_signedBy(voter, domain, roundId, e.side, ciphertextHash, e.signature)
                ) {
                    emit Skipped(roundId, voter, Skip.Signature);
                    continue;
                }
                hasSealed[roundId][voter] = true;
                running = keccak256(abi.encode(running, voter, e.side, ciphertextHash));
                counts += uint256(1) << (32 * uint256(e.side));
                ++accepted;
                emit Sealed(roundId, voter, e.side, e.ciphertext);
            }
        }
        if (accepted != 0) {
            r.envelopeHash = running;
            r.counts = counts;
            if (r.firstBlock == 0) r.firstBlock = uint64(block.number);
            r.lastBlock = uint64(block.number);
        }
    }

    // ---------------------------------------------------------------- draw

    /// @notice Ask VRF for this round's number. Anyone may call it, once, after envelopes close and
    ///         before drand round R, so nobody can see the choices and then decide whether to draw.
    function draw(uint256 roundId) external {
        Round storage r = _rounds[roundId];
        if (r.state != State.Scheduled || block.timestamp < r.closeAt || block.timestamp >= drandTime(r.drandRound)) {
            revert NotDrawable();
        }
        if (tx.gasprice > MAX_DRAW_GAS_PRICE) revert GasPriceTooHigh();
        Match storage m = _matches[r.matchId];
        uint256 fee = wrapper.calculateRequestPriceNative(CALLBACK_GAS, 1);
        if (m.balance < fee) revert Underfunded(fee);
        m.balance -= fee;
        r.state = State.Requested;
        r.requestedAt = uint40(block.timestamp);
        uint256 requestId = wrapper.requestRandomWordsInNative{value: fee}(
            CALLBACK_GAS,
            CONFIRMATIONS,
            1,
            abi.encodeWithSelector(bytes4(keccak256("VRF ExtraArgsV1")), true) // pay in native BNB
        );
        if (roundOfRequest[requestId] != 0) revert DuplicateRequest();
        roundOfRequest[requestId] = roundId;
        emit DrawRequested(roundId, requestId, fee);
    }

    /// @notice VRF callback. It stores one word and never reverts for the wrapper.
    ///         An answer later than STUCK_TIMEOUT is ignored: the round can only be void then.
    function rawFulfillRandomWords(uint256 requestId, uint256[] calldata words) external {
        if (msg.sender != address(wrapper)) revert OnlyWrapper();
        uint256 roundId = roundOfRequest[requestId];
        Round storage r = _rounds[roundId];
        if (r.state != State.Requested || words.length == 0 || block.timestamp > r.requestedAt + STUCK_TIMEOUT) return;
        r.state = State.Drawn;
        r.word = words[0];
        emit Drawn(roundId, words[0]);
    }

    /// @notice Public rule, no choice: a round with no request by drand round R, or no answer within
    ///         STUCK_TIMEOUT of the request, is void for good. It is never drawn again.
    function voidRound(uint256 roundId) external {
        Round storage r = _rounds[roundId];
        bool missed = r.state == State.Scheduled && block.timestamp >= drandTime(r.drandRound);
        bool stuck = r.state == State.Requested && block.timestamp > r.requestedAt + STUCK_TIMEOUT;
        if (!missed && !stuck) revert NotVoidable();
        r.state = State.Void;
        emit Voided(roundId);
    }

    /// @notice Return the unused VRF budget to whoever opened the match, once every round is final.
    function refund(uint256 matchId) external {
        Match storage m = _matches[matchId];
        uint256 end = m.firstRound + m.rounds;
        for (uint256 id = m.firstRound; id < end; ++id) {
            State s = _rounds[id].state;
            if (s != State.Drawn && s != State.Void) revert NotFinished();
        }
        uint256 amount = m.balance;
        if (m.funder == address(0) || amount == 0) revert NotFinished();
        m.balance = 0;
        emit Refunded(matchId, amount);
        (bool ok,) = m.funder.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ---------------------------------------------------------------- read

    function getMatch(uint256 matchId) external view returns (Match memory) {
        return _matches[matchId];
    }

    function getRound(uint256 roundId) external view returns (Round memory) {
        return _rounds[roundId];
    }

    function seed(uint256 roundId) public view returns (bytes32) {
        Round storage r = _rounds[roundId];
        if (r.state != State.Drawn) revert NotDrawn();
        return keccak256(abi.encode(SEED_DOMAIN, block.chainid, address(this), roundId, r.word));
    }

    function drandTime(uint64 round) public pure returns (uint256) {
        return round == 0 ? 0 : DRAND_GENESIS + (uint256(round) - 1) * DRAND_PERIOD;
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("SealDrawEngine"), keccak256("1"), block.chainid, address(this))
        );
    }

    // ---------------------------------------------------------------- internal

    function _signedBy(
        address voter,
        bytes32 domain,
        uint256 roundId,
        uint8 side,
        bytes32 ciphertextHash,
        bytes calldata signature
    ) private pure returns (bool) {
        if (signature.length != 65 || voter == address(0)) return false;
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01", domain, keccak256(abi.encode(ENVELOPE_TYPEHASH, roundId, side, ciphertextHash))
            )
        );
        bytes32 rr = bytes32(signature[0:32]);
        bytes32 ss = bytes32(signature[32:64]);
        return ecrecover(digest, uint8(signature[64]), rr, ss) == voter;
    }

    function _listed(bytes32 root, address voter, uint8 side, bytes32[] calldata proof) private pure returns (bool) {
        bytes32 node = keccak256(bytes.concat(keccak256(abi.encode(voter, side))));
        for (uint256 i; i < proof.length; ++i) {
            bytes32 p = proof[i];
            node = node < p ? keccak256(abi.encode(node, p)) : keccak256(abi.encode(p, node));
        }
        return node == root;
    }
}
