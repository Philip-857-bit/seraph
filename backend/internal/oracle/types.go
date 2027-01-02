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
