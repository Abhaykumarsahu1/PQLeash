// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import {InvoiceRegistry} from "../src/InvoiceRegistry.sol";
import {MockERC20} from "../src/MockERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract InvoiceRegistryTest is Test {
    InvoiceRegistry reg;
    MockERC20 token;

    address merchant = address(0xC10D);
    address payee    = address(0xBEEF);
    address payer    = address(0xABA7);

    uint256 constant AMOUNT = 12e6;
    bytes32 constant REF = keccak256("order-1");

    function setUp() public {
        reg = new InvoiceRegistry();
        token = new MockERC20();
    }

        function _create() internal returns (uint256 id) {
        vm.prank(merchant);
        id = reg.createInvoice(payee, IERC20(address(token)), AMOUNT, uint64(block.timestamp + 1 days), REF);
    }

    function _fundAndApprove(uint256 amount) internal {
        token.mint(payer, amount);
        vm.prank(payer);
        token.approve(address(reg), amount);
    }

        function test_create_stores_fields() public {
        uint256 id = _create();
        assertEq(id, 1);
        InvoiceRegistry.Invoice memory inv = reg.getInvoice(id);
        assertEq(inv.merchant, merchant);
        assertEq(inv.payee, payee);
        assertEq(address(inv.token), address(token));
        assertEq(inv.amount, AMOUNT);
        assertEq(inv.ref, REF);
        assertEq(uint8(inv.status), uint8(InvoiceRegistry.Status.Open));
    }

    function test_create_emits_event() public {
        uint64 expiry = uint64(block.timestamp + 1 days);
        vm.expectEmit(true, true, true, true);
        emit InvoiceRegistry.InvoiceCreated(1, merchant, payee, address(token), AMOUNT, expiry, REF);
        vm.prank(merchant);
        reg.createInvoice(payee, IERC20(address(token)), AMOUNT, expiry, REF);
    }

    function test_create_zero_amount_reverts() public {
        vm.expectRevert(InvoiceRegistry.ZeroAmount.selector);
        vm.prank(merchant);
        reg.createInvoice(payee, IERC20(address(token)), 0, uint64(block.timestamp + 1 days), REF);
    }

    function test_create_past_expiry_reverts() public {
        vm.expectRevert(InvoiceRegistry.BadExpiry.selector);
        vm.prank(merchant);
        reg.createInvoice(payee, IERC20(address(token)), AMOUNT, uint64(block.timestamp), REF);
    }

        function test_pay_ok() public {
        uint256 id = _create();
        _fundAndApprove(AMOUNT);
        vm.prank(payer);
        reg.pay(id);

        assertEq(token.balanceOf(payee), AMOUNT);
        assertEq(token.balanceOf(payer), 0);
        InvoiceRegistry.Invoice memory inv = reg.getInvoice(id);
        assertEq(uint8(inv.status), uint8(InvoiceRegistry.Status.Paid));
        assertEq(inv.paidBy, payer);
    }

    function test_pay_twice_reverts() public {
        uint256 id = _create();
        _fundAndApprove(AMOUNT * 2);
        vm.prank(payer);
        reg.pay(id);
        vm.expectRevert(InvoiceRegistry.NotOpen.selector);
        vm.prank(payer);
        reg.pay(id);
    }

    function test_pay_expired_reverts() public {
        uint256 id = _create();
        _fundAndApprove(AMOUNT);
        vm.warp(block.timestamp + 1 days + 1);
        vm.expectRevert(InvoiceRegistry.Expired.selector);
        vm.prank(payer);
        reg.pay(id);
    }

    function test_pay_unknown_id_reverts() public {
        vm.expectRevert(InvoiceRegistry.NotOpen.selector);
        reg.pay(999);
    }

    function test_pay_without_allowance_reverts() public {
        uint256 id = _create();
        token.mint(payer, AMOUNT);
        vm.expectRevert();
        vm.prank(payer);
        reg.pay(id);
    }

        function test_cancel_then_pay_reverts() public {
        uint256 id = _create();
        vm.prank(merchant);
        reg.cancel(id);
        _fundAndApprove(AMOUNT);
        vm.expectRevert(InvoiceRegistry.NotOpen.selector);
        vm.prank(payer);
        reg.pay(id);
    }

    function test_cancel_by_stranger_reverts() public {
        uint256 id = _create();
        vm.expectRevert(InvoiceRegistry.NotMerchant.selector);
        vm.prank(payer);
        reg.cancel(id);
    }

    function test_cancel_paid_reverts() public {
        uint256 id = _create();
        _fundAndApprove(AMOUNT);
        vm.prank(payer);
        reg.pay(id);
        vm.expectRevert(InvoiceRegistry.NotOpen.selector);
        vm.prank(merchant);
        reg.cancel(id);
    }

    function testFuzz_pay_moves_exact_amount(uint96 amount) public {
        vm.assume(amount > 0);
        vm.prank(merchant);
        uint256 id = reg.createInvoice(payee, IERC20(address(token)), amount, uint64(block.timestamp + 1 days), REF);
        _fundAndApprove(amount);
        vm.prank(payer);
        reg.pay(id);
        assertEq(token.balanceOf(payee), amount);
    }
}