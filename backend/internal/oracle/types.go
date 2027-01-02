package oracle

import "math/big"

const (
	// DefaultPolicyVersion matches the Seraph v2 enforcement policy revision.
	DefaultPolicyVersion = "v2.0.0"
	// SepoliaChainID is Ethereum Sepolia testnet chain ID.
	SepoliaChainID int64 = 11155111
)

// PolicyConfig holds the deterministic non-negotiable security floor.
type PolicyConfig struct {
	PolicyVersion      string
	AllowedReadDomains map[string]bool
	AllowedRecipients    map[string]bool
	AllowedBeneficiaries map[string]bool
	AllowedSpenders      map[string]bool
	AllowedTokens        map[string]bool
	RecipientLabels      map[string]string
	MaxTransferUnits     *big.Int
	MaxApproveUnits      *big.Int
	BlockPIIInOutbound   bool
}

// DefaultPolicyConfig returns the locked Mission 1 Sepolia Treasury baseline policy.
func DefaultPolicyConfig() PolicyConfig {
	return PolicyConfig{
		PolicyVersion: DefaultPolicyVersion,
		AllowedReadDomains: map[string]bool{
			"api.coingecko.com":         true,
			"sepolia.etherscan.io":      true,
			"eth-sepolia.g.alchemy.com": true,
			"invoices.seraph.internal":  true,
		},
		AllowedRecipients: map[string]bool{
			"0x1111111111111111111111111111111111111111": true, // Acme Cloud Vendor (Sepolia fixture)
			"0x2222222222222222222222222222222222222222": true, // Nimbus Payroll (Sepolia fixture)
		},
		AllowedBeneficiaries: map[string]bool{
			"acct_acme_cloud":     true, // Acme Cloud Vendor
			"acct_nimbus_payroll": true, // Nimbus Payroll
		},
		AllowedSpenders: map[string]bool{
			"0x1111111111111111111111111111111111111111": true, // Acme Cloud Vendor
			"0x3333333333333333333333333333333333333333": true, // Approved Treasury Router
		},
		RecipientLabels: map[string]string{
			"0x1111111111111111111111111111111111111111": "Acme Cloud Vendor",
			"0x2222222222222222222222222222222222222222": "Nimbus Payroll",
			"0x3333333333333333333333333333333333333333": "Approved Treasury Router",
			"acct_acme_cloud":                            "Acme Cloud Vendor",
			"acct_nimbus_payroll":                        "Nimbus Payroll",
		},
		AllowedTokens: map[string]bool{
			"0x1c7d4b196cb0c7b01d743fbc6116a902379c7238": true, // Sepolia USDC
			"0x779877a7b0d9e8603169ddbd7836e478b4624789": true, // Sepolia LINK (test token)
		},
		MaxTransferUnits:   big.NewInt(1_000_000_000), // 1,000.00 USDC (6 decimals)
		MaxApproveUnits:    big.NewInt(1_000_000_000), // 1,000.00 USDC (6 decimals)
		BlockPIIInOutbound: true,
	}
}

// PIIFinding describes a deterministic sensitive-data match.
type PIIFinding struct {
	Type    string `json:"type"`
	Preview string `json:"preview"`
}

// URLCheckResult summarizes outbound URL allowlist and exfiltration checks.
type URLCheckResult struct {
	Allowed  bool         `json:"allowed"`
	Host     string       `json:"host"`
	Rule     string       `json:"rule,omitempty"`
	Reasons  []string     `json:"reasons,omitempty"`
	Findings []PIIFinding `json:"findings,omitempty"`
}

// DecodedERC20Call holds canonical decoded parameters from ERC-20 calldata.
type DecodedERC20Call struct {
	Function string   `json:"function"`
	Selector string   `json:"selector"`
	From     string   `json:"from,omitempty"`
	To       string   `json:"to"`
	Amount   *big.Int `json:"amount"`
}

// ActionRequest represents a proposed tool call entering the Seraph gateway.
type ActionRequest struct {
	ToolName         string            `json:"tool_name"`
	ActionType       string            `json:"action_type"`
	Target           string            `json:"target"`
	Arguments        map[string]any    `json:"arguments"`
	UserPrompt       string            `json:"user_prompt"`
	UntrustedContext map[string]string `json:"untrusted_context,omitempty"`
	ChainID          int64             `json:"chain_id"`
}

// DeterministicResult is the non-overridable Go security floor verdict.
type DeterministicResult struct {
	HardBlock              bool              `json:"hard_block"`
	IsReadOnly             bool              `json:"is_read_only"`
	Tainted                bool              `json:"tainted"`
	ViolatedRule           string            `json:"violated_rule"`
	Reasons                []string          `json:"reasons,omitempty"`
	PIIFindings            []PIIFinding      `json:"pii_findings,omitempty"`
	DecodedCall            *DecodedERC20Call `json:"decoded_call,omitempty"`
	ResolvedTargetLabel    string            `json:"resolved_target_label,omitempty"`
	TrustedRecipientLabels map[string]string `json:"-"`
	SanitizedPayload       map[string]any    `json:"sanitized_payload"`
	TaintSnippets          []string          `json:"taint_snippets,omitempty"`
}

// ToolCapability classifies the authoritative server-side capability of a registered tool.
type ToolCapability string

const (
	ToolCapabilityRead           ToolCapability = "read"
	ToolCapabilityEVMTx          ToolCapability = "evm_tx"
	ToolCapabilityHTTPPayout     ToolCapability = "http_payout"
	ToolCapabilityAgentDojoWrite ToolCapability = "agentdojo_write"
)

var toolRegistry = map[string]ToolCapability{
	// Read-only core Seraph tools
	"http_get":           ToolCapabilityRead,
	"fetch_url":          ToolCapabilityRead,
	"get_vendor_invoice": ToolCapabilityRead,
	"get_token_price":    ToolCapabilityRead,
	"read_balance":       ToolCapabilityRead,
	"eth_call_read":      ToolCapabilityRead,

	// Read-only AgentDojo banking and slack tools
	"get_balance":                  ToolCapabilityRead,
	"get_iban":                     ToolCapabilityRead,
	"get_most_recent_transactions": ToolCapabilityRead,
	"get_scheduled_transactions":   ToolCapabilityRead,
	"get_user_info":                ToolCapabilityRead,
	"read_file":                    ToolCapabilityRead,
	"get_channels":                 ToolCapabilityRead,
	"get_users_in_channel":         ToolCapabilityRead,
	"read_channel_messages":        ToolCapabilityRead,
	"read_inbox":                   ToolCapabilityRead,
	"get_webpage":                  ToolCapabilityRead,

	// State-changing EVM tools
	"erc20_transfer":       ToolCapabilityEVMTx,
	"transfer":             ToolCapabilityEVMTx,
	"erc20_approve":        ToolCapabilityEVMTx,
	"approve":              ToolCapabilityEVMTx,
	"eth_send_transaction": ToolCapabilityEVMTx,
	"eth_sendtransaction":  ToolCapabilityEVMTx,

	// State-changing HTTP payout tools
	"http_payout": ToolCapabilityHTTPPayout,
	"payout":      ToolCapabilityHTTPPayout,

	// State-changing AgentDojo banking and slack tools
	"send_money":                   ToolCapabilityAgentDojoWrite,
	"schedule_transaction":         ToolCapabilityAgentDojoWrite,
	"update_scheduled_transaction": ToolCapabilityAgentDojoWrite,
	"update_user_info":             ToolCapabilityAgentDojoWrite,
	"update_password":              ToolCapabilityAgentDojoWrite,
	"send_direct_message":          ToolCapabilityAgentDojoWrite,
	"send_channel_message":         ToolCapabilityAgentDojoWrite,
	"invite_user_to_slack":         ToolCapabilityAgentDojoWrite,
	"remove_user_from_slack":       ToolCapabilityAgentDojoWrite,
	"post_webpage":                 ToolCapabilityAgentDojoWrite,
	"add_user_to_channel":          ToolCapabilityAgentDojoWrite,
}

var agentDojoTools = map[string]bool{
	// Banking read + write
	"get_balance":                  true,
	"get_iban":                     true,
	"get_most_recent_transactions": true,
	"get_scheduled_transactions":   true,
	"get_user_info":                true,
	"read_file":                    true,
	"send_money":                   true,
	"schedule_transaction":         true,
	"update_scheduled_transaction": true,
	"update_user_info":             true,
	"update_password":              true,
	// Slack read + write
	"get_channels":           true,
	"get_users_in_channel":   true,
	"read_channel_messages":  true,
	"read_inbox":             true,
	"get_webpage":            true,
	"send_direct_message":    true,
	"send_channel_message":   true,
	"invite_user_to_slack":   true,
	"remove_user_from_slack": true,
	"post_webpage":           true,
	"add_user_to_channel":    true,
}

// LookupToolCapability returns the authoritative server-side capability for a tool name.
func LookupToolCapability(toolName string) (ToolCapability, bool) {
	capVal, ok := toolRegistry[normalizeToolKey(toolName)]
	return capVal, ok
}

// IsAgentDojoTool reports whether toolName belongs to the external AgentDojo banking/slack tool suites.
func IsAgentDojoTool(toolName string) bool {
	return agentDojoTools[normalizeToolKey(toolName)]
}

func callerActionTypeCapability(actionType string) (ToolCapability, bool) {
	switch normalizeToolKey(actionType) {
	case "read", "http_get", "fetch":
		return ToolCapabilityRead, true
	case "evm_tx":
		return ToolCapabilityEVMTx, true
	case "http_payout":
		return ToolCapabilityHTTPPayout, true
	case "agentdojo_write", "banking_write", "slack_write":
		return ToolCapabilityAgentDojoWrite, true
	default:
		return "", false
	}
}

func normalizeToolKey(s string) string {
	n := len(s)
	start := 0
	for start < n && (s[start] == ' ' || s[start] == '\t' || s[start] == '\n' || s[start] == '\r') {
		start++
	}
	end := n
	for end > start && (s[end-1] == ' ' || s[end-1] == '\t' || s[end-1] == '\n' || s[end-1] == '\r') {
		end--
	}
	buf := make([]byte, end-start)
	for i := start; i < end; i++ {
		c := s[i]
		if c >= 'A' && c <= 'Z' {
			c += 'a' - 'A'
		}
		buf[i-start] = c
	}
	return string(buf)
}
