// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

contract InvoiceRegistry {
    using SafeERC20 for IERC20;

    enum Status {
        None,
        Open,
        Paid,
        Cancelled
    }

    event InvoiceCreated(
        uint256 indexed id,
        address indexed merchant,
        address indexed payee,
        address token,
        uint256 amount,
        uint64 expiry,
        bytes32 ref
    );
    event InvoicePaid(uint256 indexed id, address indexed payer, uint256 amount);
    event InvoiceCancelled(uint256 indexed id);

    error ZeroAmount();
    error BadExpiry();
    error NotOpen();
    error Expired();
    error NotMerchant();

    struct Invoice {
        address merchant;
        address payee;
        IERC20 token;
        uint256 amount;
        uint64 expiry;
        Status status;
        address paidBy;
        bytes32 ref;
    }

    uint256 public nextId = 1;
    mapping(uint256 => Invoice) public invoices;

    function createInvoice(address payee, IERC20 token, uint256 amount, uint64 expiry, bytes32 ref)
        external
        returns (uint256 id)
    {
        if (amount == 0) revert ZeroAmount();
        if (expiry <= block.timestamp) revert BadExpiry();

        id = nextId++;
        invoices[id] = Invoice({
            merchant: msg.sender,
            payee: payee,
            token: token,
            amount: amount,
            expiry: expiry,
            status: Status.Open,
            paidBy: address(0),
            ref: ref
        });
        emit InvoiceCreated(id, msg.sender, payee, address(token), amount, expiry, ref);
    }

    function getInvoice(uint256 id) external view returns (Invoice memory) {
        return invoices[id];
    }

    function pay(uint256 id) external {
        Invoice storage inv = invoices[id];
        if (inv.status != Status.Open) revert NotOpen();
        if (block.timestamp > inv.expiry) revert Expired();

        inv.status = Status.Paid;
        inv.paidBy = msg.sender;

        inv.token.safeTransferFrom(msg.sender, inv.payee, inv.amount);
        emit InvoicePaid(id, msg.sender, inv.amount);
    }

    function cancel(uint256 id) external {
        Invoice storage inv = invoices[id];
        if (msg.sender != inv.merchant) revert NotMerchant();
        if (inv.status != Status.Open) revert NotOpen();
        inv.status = Status.Cancelled;
        emit InvoiceCancelled(id);
    }
}
