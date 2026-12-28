// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, Vm, console2} from "forge-std/Test.sol";
import {SealDrawEngine} from "../src/SealDrawEngine.sol";
import {VoteRules} from "../src/rules/VoteRules.sol";

interface IWrapperView {
    function estimateRequestPriceNative(uint32, uint32, uint256) external view returns (uint256);
    function s_vrfCoordinator() external view returns (address);
    function typeAndVersion() external view returns (string memory);
}

interface IWrapperFulfill {
    function rawFulfillRandomWords(uint256, uint256[] calldata) external;
}

/// Read-only: a local fork of BNB testnet. Nothing is signed or sent. Run with FORK=1.
contract ForkTest is Test {
    address constant WRAPPER = 0x471506e6ADED0b9811D05B8cAc8Db25eE839Ac94;

    receive() external payable {}

    function test_fork_realWrapper() public {
        if (!vm.envOr("FORK", false)) {
            vm.skip(true);
        }
        vm.createSelectFork(vm.envOr("BSC_TESTNET_RPC", string("https://bsc-testnet.bnbchain.org")));
        require(block.chainid == 97, "not BNB testnet");
        console2.log("fork block", block.number);
        console2.log(IWrapperView(WRAPPER).typeAndVersion());

        SealDrawEngine engine = new SealDrawEngine(WRAPPER);
        VoteRules rules = new VoteRules(4);
        uint32 gasLimit = engine.CALLBACK_GAS();
        console2.log("fee at 0.05 gwei (wei)", IWrapperView(WRAPPER).estimateRequestPriceNative(gasLimit, 1, 0.05 gwei));
        console2.log("fee at 1 gwei (wei)", IWrapperView(WRAPPER).estimateRequestPriceNative(gasLimit, 1, 1 gwei));

        SealDrawEngine.Schedule[] memory s = new SealDrawEngine.Schedule[](1);
        uint256 close = block.timestamp + 100;
        s[0] = SealDrawEngine.Schedule(
            uint40(block.timestamp), uint40(close), uint64((close + 240 - engine.DRAND_GENESIS() + 2) / 3 + 1)
        );
        vm.deal(address(this), 1 ether);
        engine.openMatch{value: 0.01 ether}(address(rules), 0, 3 gwei, s);
        vm.warp(close);
        vm.txGasPrice(0.1 gwei);

        vm.recordLogs();
        engine.draw(1);
        uint256 spent = 0.01 ether - engine.getMatch(1).balance;
        console2.log("fee paid by draw at 0.1 gwei (wei)", spent);

        // find the request id, then answer as the coordinator does, through the real wrapper
        uint256 id = _requestId();
        require(id != 0, "no DrawRequested log");
        address coordinator = IWrapperView(WRAPPER).s_vrfCoordinator();
        uint256[] memory words = new uint256[](1);
        words[0] = 12345;
        vm.prank(coordinator);
        uint256 before = gasleft();
        IWrapperFulfill(WRAPPER).rawFulfillRandomWords(id, words);
        console2.log("wrapper fulfil gas incl. callback", before - gasleft());
        assertEq(engine.getRound(1).word, 12345, "callback did not fit in CALLBACK_GAS");
    }

    function _requestId() private returns (uint256) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == SealDrawEngine.DrawRequested.selector) {
                (uint256 id,) = abi.decode(logs[i].data, (uint256, uint256));
                return id;
            }
        }
        return 0;
    }
}
