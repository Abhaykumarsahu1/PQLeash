// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SmartWallet} from "./SmartWallet.sol";
import {InvoiceRegistry} from "./InvoiceRegistry.sol";

contract AgentWallet is SmartWallet {
    using SafeERC20 for IERC20;

    IERC20 public immutable token;
    InvoiceRegistry public immutable registry;

    struct SessionConfig {
        uint64 expiry;
        uint128 perPaymentCap;
        uint128 dailyCap;
    }

    struct Session {
        bool active;
        uint64 expiry;
        uint128 perPaymentCap;
        uint128 dailyCap;
        uint64 lastDay;
        uint128 spentToday;
    }

    mapping(address => Session) public sessions;
    mapping(address => bool) public payeeAllowed;

    bytes32 public constant SET_AGENT_TYPEHASH =
        keccak256("SetAgent(address agent,uint64 expiry,uint128 perPaymentCap,uint128 dailyCap)");
    bytes32 public constant ALLOW_PAYEE_TYPEHASH = keccak256("AllowPayee(address payee)");
    bytes32 public constant PAY_TYPEHASH =
        keccak256("PayInvoice(uint256 id,address payee,address token,uint256 amount)");

            event AgentSet(address indexed agent, uint64 expiry, uint128 perPaymentCap, uint128 dailyCap);
    event AgentRevoked(address indexed agent);
    event PayeeAllowed(address indexed payee);
    event PayeeDisallowed(address indexed payee);
    event AgentPaid(uint256 indexed id, address indexed agent, address indexed payee, uint256 amount);
    event OwnerApprovedPayment(uint256 indexed id, address indexed payee, uint256 amount);

    error NotOwner();
    error NotAgent();
    error SessionExpired();
    error BadSessionConfig();
    error PayeeNotAllowed();
    error WrongToken();
    error OverPerPaymentCap();
    error OverDailyCap();

    modifier onlyOwner() {
        if (msg.sender != ecdsaSigner) revert NotOwner();
        _;
    }

    constructor(
        address _ecdsaSigner,
        address _mldsaVerifier,
        address _pkBlob,
        IERC20 _token,
        InvoiceRegistry _registry
    ) SmartWallet(_ecdsaSigner, _mldsaVerifier, _pkBlob) {
        token = _token;
        registry = _registry;
    }

        function setAgent(
        address agent,
        SessionConfig calldata cfg,
        bytes calldata sigEcdsa,
        bytes calldata sigMldsa
    ) external {
        if (cfg.expiry <= block.timestamp || cfg.perPaymentCap == 0 || cfg.perPaymentCap > cfg.dailyCap) {
            revert BadSessionConfig();
        }
        bytes32 digest = keccak256(
            abi.encode(
                block.chainid, address(this), nonce, SET_AGENT_TYPEHASH,
                agent, cfg.expiry, cfg.perPaymentCap, cfg.dailyCap
            )
        );
        _verifyBoth(digest, sigEcdsa, sigMldsa);
        nonce++;

        sessions[agent] = Session({
            active: true,
            expiry: cfg.expiry,
            perPaymentCap: cfg.perPaymentCap,
            dailyCap: cfg.dailyCap,
            lastDay: 0,
            spentToday: 0
        });
        emit AgentSet(agent, cfg.expiry, cfg.perPaymentCap, cfg.dailyCap);
    }

    function allowPayee(address payee, bytes calldata sigEcdsa, bytes calldata sigMldsa) external {
        bytes32 digest = keccak256(
            abi.encode(block.chainid, address(this), nonce, ALLOW_PAYEE_TYPEHASH, payee)
        );
        _verifyBoth(digest, sigEcdsa, sigMldsa);
        nonce++;
        payeeAllowed[payee] = true;
        emit PayeeAllowed(payee);
    }

        function revokeAgent(address agent) external onlyOwner {
        delete sessions[agent];
        emit AgentRevoked(agent);
    }

    function disallowPayee(address payee) external onlyOwner {
        payeeAllowed[payee] = false;
        emit PayeeDisallowed(payee);
    }

        function payInvoice(uint256 id) external {
        Session storage s = sessions[msg.sender];
        if (!s.active) revert NotAgent();
        if (block.timestamp > s.expiry) revert SessionExpired();

        InvoiceRegistry.Invoice memory inv = registry.getInvoice(id);
        if (address(inv.token) != address(token)) revert WrongToken();
        if (!payeeAllowed[inv.payee]) revert PayeeNotAllowed();
        if (inv.amount > s.perPaymentCap) revert OverPerPaymentCap();

        uint64 today = uint64(block.timestamp / 1 days);
        if (s.lastDay != today) {
            s.lastDay = today;
            s.spentToday = 0;
        }
        if (s.spentToday + inv.amount > s.dailyCap) revert OverDailyCap();
        s.spentToday += uint128(inv.amount);

        _settle(id, inv.amount);
        emit AgentPaid(id, msg.sender, inv.payee, inv.amount);
    }

        function approveAndPay(uint256 id, bytes calldata sigEcdsa, bytes calldata sigMldsa) external {
        InvoiceRegistry.Invoice memory inv = registry.getInvoice(id);
        if (address(inv.token) != address(token)) revert WrongToken();

        bytes32 digest = keccak256(
            abi.encode(
                block.chainid, address(this), nonce, PAY_TYPEHASH,
                id, inv.payee, address(inv.token), inv.amount
            )
        );
        _verifyBoth(digest, sigEcdsa, sigMldsa);
        nonce++;

        _settle(id, inv.amount);
        emit OwnerApprovedPayment(id, inv.payee, inv.amount);
    }

    function _settle(uint256 id, uint256 amount) internal {
        token.forceApprove(address(registry), amount);
        registry.pay(id);
    }
}