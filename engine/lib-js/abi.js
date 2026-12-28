export const ENGINE_ABI = [
  'function wrapper() view returns (address)',
  'function openMatch(address rules, bytes32 voterRoot, (uint40 openAt, uint40 closeAt, uint64 drandRound)[] schedule) payable returns (uint256)',
  'function fund(uint256 matchId) payable',
  'function submit(uint256 roundId, (address voter, uint8 side, bytes ciphertext, bytes signature, bytes32[] proof)[] envelopes) returns (uint256)',
  'function draw(uint256 roundId)',
  'function voidRound(uint256 roundId)',
  'function refund(uint256 matchId)',
  'function getMatch(uint256) view returns ((address funder, uint8 rounds, uint8 sides, uint8 options, address rules, bytes32 voterRoot, uint256 firstRound, uint256 balance))',
  'function getRound(uint256) view returns ((uint64 matchId, uint8 index, uint8 state, uint40 openAt, uint40 closeAt, uint40 requestedAt, uint64 drandRound, uint64 firstBlock, uint64 lastBlock, bytes32 envelopeHash, uint256 counts, uint256 word))',
  'function seed(uint256) view returns (bytes32)',
  'function hasSealed(uint256, address) view returns (bool)',
  'event MatchOpened(uint256 indexed matchId, address indexed funder, address rules, bytes32 voterRoot)',
  'event RoundScheduled(uint256 indexed roundId, uint256 indexed matchId, uint8 index, (uint40 openAt, uint40 closeAt, uint64 drandRound) schedule)',
  'event Sealed(uint256 indexed roundId, address indexed voter, uint8 side, bytes ciphertext)',
  'event Skipped(uint256 indexed roundId, address indexed voter, uint8 reason)',
  'event DrawRequested(uint256 indexed roundId, uint256 requestId, uint256 fee)',
  'event Drawn(uint256 indexed roundId, uint256 word)',
  'event Voided(uint256 indexed roundId)',
];
export const RULES_ABI = [
  'function kind() view returns (bytes32)',
  'function shape() view returns (uint8 sides, uint8 options, uint8 maxRounds)',
  'function resolve(bytes32 seed, uint8 index, uint32[] tally, bytes state) view returns (bytes newState, bytes result)',
];
export const STATE = ['None', 'Scheduled', 'Requested', 'Drawn', 'Void'];
