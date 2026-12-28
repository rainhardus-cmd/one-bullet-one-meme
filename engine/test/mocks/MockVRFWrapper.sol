// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Local stand-in for Chainlink's wrapper. NOT random: the caller of fulfill picks the word.
contract MockVRFWrapper {
    uint256 public constant OVERHEAD = 235_000;
    uint256 public nextId = 1;
    mapping(uint256 => address) public consumer;
    mapping(uint256 => uint32) public gasLimit;

    function estimateRequestPriceNative(uint32 callbackGasLimit, uint32, uint256 gasPriceWei)
        public
        pure
        returns (uint256)
    {
        return (uint256(callbackGasLimit) + OVERHEAD) * gasPriceWei;
    }

    function calculateRequestPriceNative(uint32 callbackGasLimit, uint32 words) public view returns (uint256) {
        return estimateRequestPriceNative(callbackGasLimit, words, tx.gasprice);
    }

    function requestRandomWordsInNative(uint32 callbackGasLimit, uint16, uint32 words, bytes calldata)
        public
        payable
        virtual
        returns (uint256 id)
    {
        require(msg.value >= calculateRequestPriceNative(callbackGasLimit, words), "fee too low");
        id = nextId++;
        consumer[id] = msg.sender;
        gasLimit[id] = callbackGasLimit;
    }

    function fulfill(uint256 id, uint256 word) external returns (bool ok) {
        uint256[] memory words = new uint256[](1);
        words[0] = word;
        (ok,) = consumer[id].call{gas: gasLimit[id]}(
            abi.encodeWithSignature("rawFulfillRandomWords(uint256,uint256[])", id, words)
        );
        require(ok, "callback failed"); // so that gas estimation gives the callback enough
    }
}
