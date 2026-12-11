// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IMLDSAVerifier} from "../IMLDSAVerifier.sol";

/// LOCAL DEV ONLY. Never deploy this on a real network.
contract MockMLDSAVerifier is IMLDSAVerifier {
    function verify(address, bytes calldata message, bytes calldata sig) external pure returns (bool) {
        return sig.length == 32 && bytes32(sig) == keccak256(message);
    }
}
