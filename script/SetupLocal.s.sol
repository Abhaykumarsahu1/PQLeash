// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {AgentWallet} from "../src/AgentWallet.sol";
import {MockERC20} from "../src/MockERC20.sol";

/// LOCAL DEV ONLY: acts as the owner, signs with the mock ML-DSA scheme.
contract SetupLocal is Script {
    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory e, bytes memory m) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, MessageHashUtils.toEthSignedMessageHash(digest));
        e = abi.encodePacked(r, s, v);
        m = abi.encodePacked(keccak256(abi.encodePacked(digest)));
    }

    function run() external {
        AgentWallet w = AgentWallet(payable(vm.envAddress("WALLET")));
        uint256 ownerPk = vm.envUint("OWNER_PK");
        address agent = vm.envAddress("AGENT");
        address payee = vm.envAddress("PAYEE");
        uint64 expiry = uint64(block.timestamp + 7 days);

        vm.startBroadcast(ownerPk);

        MockERC20(address(w.token())).mint(address(w), 1000e6);

        bytes32 d1 = keccak256(
            abi.encode(
                block.chainid,
                address(w),
                w.nonce(),
                w.SET_AGENT_TYPEHASH(),
                agent,
                expiry,
                uint128(50e6),
                uint128(100e6)
            )
        );
        (bytes memory e1, bytes memory m1) = _sign(ownerPk, d1);
        w.setAgent(agent, AgentWallet.SessionConfig(expiry, 50e6, 100e6), e1, m1);

        bytes32 d2 = keccak256(abi.encode(block.chainid, address(w), w.nonce(), w.ALLOW_PAYEE_TYPEHASH(), payee));
        (bytes memory e2, bytes memory m2) = _sign(ownerPk, d2);
        w.allowPayee(payee, e2, m2);

        vm.stopBroadcast();
    }
}
