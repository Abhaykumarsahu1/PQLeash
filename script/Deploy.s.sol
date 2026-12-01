// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AgentWallet} from "../src/AgentWallet.sol";
import {InvoiceRegistry} from "../src/InvoiceRegistry.sol";
import {MockERC20} from "../src/MockERC20.sol";

contract Deploy is Script {
    function run() external returns (AgentWallet wallet, InvoiceRegistry reg, address token) {
        address owner    = vm.envAddress("OWNER");
        address verifier = vm.envAddress("VERIFIER");
        address pkBlob   = vm.envAddress("PK_BLOB");
        token            = vm.envOr("TOKEN", address(0));

        vm.startBroadcast();
        if (token == address(0)) token = address(new MockERC20());
        reg = new InvoiceRegistry();
        wallet = new AgentWallet(owner, verifier, pkBlob, IERC20(token), reg);
        vm.stopBroadcast();

        console2.log("Token:           ", token);
        console2.log("InvoiceRegistry: ", address(reg));
        console2.log("AgentWallet:     ", address(wallet));
    }
}