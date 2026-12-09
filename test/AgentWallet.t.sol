// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {AgentWallet} from "../src/AgentWallet.sol";
import {SmartWallet} from "../src/SmartWallet.sol";
import {InvoiceRegistry} from "../src/InvoiceRegistry.sol";
import {MockERC20} from "../src/MockERC20.sol";
import {IMLDSAVerifier} from "../src/IMLDSAVerifier.sol";

contract MockMLDSA is IMLDSAVerifier {
    function verify(address, bytes calldata message, bytes calldata sig) external pure returns (bool) {
        return sig.length == 32 && bytes32(sig) == keccak256(message);
    }
}

contract AgentWalletTest is Test {
    using MessageHashUtils for bytes32;

    uint256 constant OWNER_PK = 0xA11CE;
    address owner;
    address agent    = address(0xA9E17);
    address merchant = address(0xC10D);
    address payee    = address(0xBEEF);
    address stranger = address(0x57A4);
    address blob     = address(0xB10B01);
    bytes32 constant REF = keccak256("order");

    MockERC20 token;
    InvoiceRegistry reg;
    AgentWallet w;

    function setUp() public {
        owner = vm.addr(OWNER_PK);
        token = new MockERC20();
        reg = new InvoiceRegistry();
        vm.etch(blob, _blob(1));
        w = new AgentWallet(owner, address(new MockMLDSA()), blob, IERC20(address(token)), reg);
        token.mint(address(w), 1000e6);

        _grant(agent, 50e6, 100e6, uint64(block.timestamp + 7 days));
        _allow(payee);
    }

        function _blob(uint8 fill) internal pure returns (bytes memory b) {
        b = new bytes(20_545);
        for (uint256 i = 1; i < b.length; i += 997) b[i] = bytes1(fill);
    }

    function _sign(bytes32 digest) internal pure returns (bytes memory e, bytes memory m) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, digest.toEthSignedMessageHash());
        e = abi.encodePacked(r, s, v);
        m = abi.encodePacked(keccak256(abi.encodePacked(digest)));
    }

    function _grant(address a, uint128 perCap, uint128 dailyCap, uint64 expiry) internal {
        bytes32 digest = keccak256(abi.encode(
            block.chainid, address(w), w.nonce(), w.SET_AGENT_TYPEHASH(), a, expiry, perCap, dailyCap
        ));
        (bytes memory e, bytes memory m) = _sign(digest);
        w.setAgent(a, AgentWallet.SessionConfig(expiry, perCap, dailyCap), e, m);
    }

    function _allow(address p) internal {
        bytes32 digest = keccak256(abi.encode(block.chainid, address(w), w.nonce(), w.ALLOW_PAYEE_TYPEHASH(), p));
        (bytes memory e, bytes memory m) = _sign(digest);
        w.allowPayee(p, e, m);
    }

    function _invoice(address to, uint256 amount) internal returns (uint256 id) {
        vm.prank(merchant);
        id = reg.createInvoice(to, IERC20(address(token)), amount, uint64(block.timestamp + 1 days), REF);
    }

    function _approvalDigest(uint256 id, address to, uint256 amount) internal view returns (bytes32) {
        return keccak256(abi.encode(
            block.chainid, address(w), w.nonce(), w.PAY_TYPEHASH(), id, to, address(token), amount
        ));
    }

    function _pay(uint256 id) internal {
        vm.prank(agent);
        w.payInvoice(id);
    }

        function test_agent_pays_small_invoice() public {
        uint256 id = _invoice(payee, 12e6);
        _pay(id);
        assertEq(token.balanceOf(payee), 12e6);
        assertEq(token.balanceOf(address(w)), 988e6);
        assertEq(reg.getInvoice(id).paidBy, address(w));
        assertEq(w.nonce(), 2);
    }

    function test_pay_emits_AgentPaid() public {
        uint256 id = _invoice(payee, 12e6);
        vm.expectEmit(true, true, true, true);
        emit AgentWallet.AgentPaid(id, agent, payee, 12e6);
        _pay(id);
    }

    function test_exact_per_payment_cap_is_allowed() public {
        _pay(_invoice(payee, 50e6));
        assertEq(token.balanceOf(payee), 50e6);
    }

    function test_over_per_payment_cap_reverts() public {
        uint256 id = _invoice(payee, 50e6 + 1);
        vm.expectRevert(AgentWallet.OverPerPaymentCap.selector);
        _pay(id);
    }

    function test_daily_cap_blocks_extra_spend() public {
        uint256 a = _invoice(payee, 50e6);
        _pay(a);
        uint256 b = _invoice(payee, 50e6);
        _pay(b);
        uint256 c = _invoice(payee, 1e6);
        vm.expectRevert(AgentWallet.OverDailyCap.selector);
        _pay(c);
    }

    function test_daily_cap_resets_next_day() public {
        uint256 a = _invoice(payee, 50e6);
        _pay(a);
        uint256 b = _invoice(payee, 50e6);
        _pay(b);
        vm.warp(block.timestamp + 1 days);
        uint256 c = _invoice(payee, 50e6);
        _pay(c);
        assertEq(token.balanceOf(payee), 150e6);
    }

    function testFuzz_agent_never_exceeds_daily_cap(uint64 a, uint64 b, uint64 c) public {
        uint256[3] memory amts = [bound(uint256(a), 1, 50e6), bound(uint256(b), 1, 50e6), bound(uint256(c), 1, 50e6)];
        for (uint256 i = 0; i < 3; i++) {
            uint256 id = _invoice(payee, amts[i]);
            vm.prank(agent);
            try w.payInvoice(id) {} catch {}
        }
        assertLe(token.balanceOf(payee), 100e6);
    }

        function test_unlisted_payee_reverts() public {
        uint256 id = _invoice(address(0xE711), 5e6);
        vm.expectRevert(AgentWallet.PayeeNotAllowed.selector);
        _pay(id);
    }

    function test_wrong_token_reverts() public {
        MockERC20 junk = new MockERC20();
        vm.prank(merchant);
        uint256 id = reg.createInvoice(payee, IERC20(address(junk)), 5e6, uint64(block.timestamp + 1 days), REF);
        vm.expectRevert(AgentWallet.WrongToken.selector);
        _pay(id);
    }

    function test_unknown_invoice_reverts() public {
        vm.expectRevert(AgentWallet.WrongToken.selector);
        _pay(999);
    }

    function test_non_agent_reverts() public {
        uint256 id = _invoice(payee, 5e6);
        vm.expectRevert(AgentWallet.NotAgent.selector);
        vm.prank(stranger);
        w.payInvoice(id);
    }

    function test_expired_session_reverts() public {
        vm.warp(block.timestamp + 7 days + 1);
        uint256 id = _invoice(payee, 5e6);
        vm.expectRevert(AgentWallet.SessionExpired.selector);
        _pay(id);
    }

    function test_pay_same_invoice_twice_reverts() public {
        uint256 id = _invoice(payee, 5e6);
        _pay(id);
        vm.expectRevert(InvoiceRegistry.NotOpen.selector);
        _pay(id);
    }

    function test_agent_cannot_use_base_wallet_path() public {
        vm.expectRevert(SmartWallet.InvalidECDSASignature.selector);
        vm.prank(agent);
        w.executeTransaction(stranger, 1, "", "", "");
    }

        function test_revoked_agent_cannot_pay() public {
        vm.prank(owner);
        w.revokeAgent(agent);
        uint256 id = _invoice(payee, 5e6);
        vm.expectRevert(AgentWallet.NotAgent.selector);
        _pay(id);
    }

    function test_revoke_only_owner() public {
        vm.expectRevert(AgentWallet.NotOwner.selector);
        vm.prank(stranger);
        w.revokeAgent(agent);
    }

    function test_disallowed_payee_blocks_agent() public {
        vm.prank(owner);
        w.disallowPayee(payee);
        uint256 id = _invoice(payee, 5e6);
        vm.expectRevert(AgentWallet.PayeeNotAllowed.selector);
        _pay(id);
    }

    function test_disallow_only_owner() public {
        vm.expectRevert(AgentWallet.NotOwner.selector);
        vm.prank(stranger);
        w.disallowPayee(payee);
    }

        function test_large_payment_with_hybrid_approval() public {
        uint256 id = _invoice(payee, 300e6);
        bytes32 d = _approvalDigest(id, payee, 300e6);
        (bytes memory e, bytes memory m) = _sign(d);
        vm.prank(stranger);
        w.approveAndPay(id, e, m);

        assertEq(token.balanceOf(payee), 300e6);
        assertEq(w.nonce(), 3);
        (, , , , , uint128 spent) = w.sessions(agent);
        assertEq(spent, 0);
    }

    function test_approval_replay_reverts() public {
        uint256 id = _invoice(payee, 300e6);
        bytes32 d = _approvalDigest(id, payee, 300e6);
        (bytes memory e, bytes memory m) = _sign(d);
        w.approveAndPay(id, e, m);
        vm.expectRevert(SmartWallet.InvalidECDSASignature.selector);
        w.approveAndPay(id, e, m);
    }

    function test_approval_bound_to_invoice() public {
        uint256 id1 = _invoice(payee, 300e6);
        uint256 id2 = _invoice(payee, 400e6);
        bytes32 d = _approvalDigest(id1, payee, 300e6);
        (bytes memory e, bytes memory m) = _sign(d);
        vm.expectRevert(SmartWallet.InvalidECDSASignature.selector);
        w.approveAndPay(id2, e, m);
    }

    function test_approval_with_bad_mldsa_reverts() public {
        uint256 id = _invoice(payee, 300e6);
        bytes32 d = _approvalDigest(id, payee, 300e6);
        (bytes memory e, ) = _sign(d);
        vm.expectRevert(SmartWallet.InvalidMLDSASignature.selector);
        w.approveAndPay(id, e, abi.encodePacked(bytes32(uint256(1))));
    }

    function test_approval_with_bad_ecdsa_reverts() public {
        uint256 id = _invoice(payee, 300e6);
        bytes32 d = _approvalDigest(id, payee, 300e6);
        (, bytes memory m) = _sign(d);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xBAD, d.toEthSignedMessageHash());
        vm.expectRevert(SmartWallet.InvalidECDSASignature.selector);
        w.approveAndPay(id, abi.encodePacked(r, s, v), m);
    }

        function test_attacker_cannot_self_grant() public {
        AgentWallet.SessionConfig memory cfg =
            AgentWallet.SessionConfig(uint64(block.timestamp + 1 days), 1000e6, 1000e6);
        vm.expectRevert(SmartWallet.InvalidECDSASignature.selector);
        vm.prank(stranger);
        w.setAgent(stranger, cfg, hex"1234", "");
    }

    function test_setAgent_rejects_cap_above_daily() public {
        AgentWallet.SessionConfig memory cfg =
            AgentWallet.SessionConfig(uint64(block.timestamp + 1 days), 100e6, 50e6);
        vm.expectRevert(AgentWallet.BadSessionConfig.selector);
        w.setAgent(agent, cfg, "", "");
    }

    function test_setAgent_rejects_past_expiry() public {
        AgentWallet.SessionConfig memory cfg =
            AgentWallet.SessionConfig(uint64(block.timestamp), 10e6, 50e6);
        vm.expectRevert(AgentWallet.BadSessionConfig.selector);
        w.setAgent(agent, cfg, "", "");
    }

    function test_allowPayee_signature_bound_to_payee() public {
        address good = address(0x111);
        address evil = address(0x222);
        bytes32 d = keccak256(abi.encode(block.chainid, address(w), w.nonce(), w.ALLOW_PAYEE_TYPEHASH(), good));
        (bytes memory e, bytes memory m) = _sign(d);
        vm.expectRevert(SmartWallet.InvalidECDSASignature.selector);
        w.allowPayee(evil, e, m);
    }

        function test_owner_withdraws_tokens_with_two_signatures() public {
        bytes memory data = abi.encodeCall(IERC20.transfer, (stranger, 10e6));
        bytes32 d = keccak256(abi.encode(block.chainid, address(w), w.nonce(), address(token), uint256(0), data));
        (bytes memory e, bytes memory m) = _sign(d);
        w.executeTransaction(address(token), 0, data, e, m);
        assertEq(token.balanceOf(stranger), 10e6);
    }

    function test_agent_cannot_withdraw() public {
        bytes memory data = abi.encodeCall(IERC20.transfer, (agent, 10e6));
        vm.expectRevert(SmartWallet.InvalidECDSASignature.selector);
        vm.prank(agent);
        w.executeTransaction(address(token), 0, data, hex"1234", "");
    }
}