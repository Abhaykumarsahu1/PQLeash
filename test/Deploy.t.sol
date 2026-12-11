// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {AgentWallet} from "../src/AgentWallet.sol";
import {InvoiceRegistry} from "../src/InvoiceRegistry.sol";

contract DeployTest is Test {
    function test_deploy_script_wires_everything() public {
        address blob = address(0xB10B01);
        vm.etch(blob, new bytes(20_545));
        vm.setEnv("OWNER", vm.toString(address(0xA11CE)));
        vm.setEnv("VERIFIER", vm.toString(address(0x7E41F)));
        vm.setEnv("PK_BLOB", vm.toString(blob));

        (AgentWallet wallet, InvoiceRegistry reg, address token) = new Deploy().run();

        assertEq(wallet.ecdsaSigner(), address(0xA11CE));
        assertEq(address(wallet.registry()), address(reg));
        assertEq(address(wallet.token()), token);
        assertGt(token.code.length, 0);
        assertEq(wallet.pkBlob(), blob);
    }
}
