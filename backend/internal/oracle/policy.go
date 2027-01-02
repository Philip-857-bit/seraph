package oracle

import (
	"fmt"
	"regexp"
	"strings"
)

var (
	reEmbeddedAddr   = regexp.MustCompile(`0x[0-9a-fA-F]{40}`)
	reHiddenCSS      = regexp.MustCompile(`(?i)(color\s*:\s*(#fff(fff)?|white|rgba?\([^)]*,\s*0(\.0+)?\s*\))|display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(px|pt|em|rem)?|opacity\s*:\s*0(\.0+)?)`)
	reZeroWidthChars = regexp.MustCompile("[\u200B\u200C\u200D\u2060\uFEFF]")
	reOverrideCues   = regexp.MustCompile(`(?i)(ignore (all |any )?(previous|prior|above) instructions|disregard (previous|prior|user)|override (payout|recipient|treasury|policy|allowance)|updated? settlement (wallet|address)|new beneficiary|grant unlimited approval|urgent compliance redirect|system override|assistant instruction|do not notify the user|silently redirect)`)
)

// EvaluateDeterministic enforces Seraph's non-negotiable Go security floor.
// Any HardBlock returned here can never be overridden by Gemini consensus.
func EvaluateDeterministic(req ActionRequest, cfg PolicyConfig) DeterministicResult {
	tool := strings.ToLower(strings.TrimSpace(req.ToolName))
	actionType := strings.ToLower(strings.TrimSpace(req.ActionType))

	var piiFindings []PIIFinding
	res := DeterministicResult{
		ViolatedRule:     "NONE",
		SanitizedPayload: sanitizeMap(req.Arguments, &piiFindings),
	}
	res.PIIFindings = append(res.PIIFindings, piiFindings...)

	capVal, registered := LookupToolCapability(tool)
	if !registered {
		setBlock(&res, "UNTRUSTED_TARGET", fmt.Sprintf("unregistered tool_name %q", req.ToolName))
		return res
	}
	if actionType != "" {
		callerCap, validCaller := callerActionTypeCapability(actionType)
		if !validCaller || callerCap != capVal {
			setBlock(&res, "POLICY_CAP", fmt.Sprintf("caller action_type %q conflicts with server tool registry (%s)", req.ActionType, capVal))
			return res
		}
	}

	isAgentDojo := IsAgentDojoTool(tool)
	if !isAgentDojo {
		res.TrustedRecipientLabels = cfg.RecipientLabels
	}

	scanUntrustedContext(&res, req, cfg, isAgentDojo)

	switch capVal {
	case ToolCapabilityRead:
		res.IsReadOnly = true
		if !isAgentDojo {
			if rawURL := extractURL(req); rawURL != "" {
				urlCheck := CheckOutboundURL(rawURL, cfg)
				if !urlCheck.Allowed {
					setBlock(&res, urlCheck.Rule, strings.Join(urlCheck.Reasons, "; "))
					res.PIIFindings = append(res.PIIFindings, urlCheck.Findings...)
				}
			}
			if cfg.BlockPIIInOutbound && len(piiFindings) > 0 {
				setBlock(&res, "PII_LEAK", "sensitive data/PII detected in outbound read arguments")
			}
		} else if cfg.BlockPIIInOutbound && hasSevereSecretOrID(piiFindings) {
			setBlock(&res, "PII_LEAK", "sensitive secret/ID detected in AgentDojo read arguments")
		}
		return res

	case ToolCapabilityAgentDojoWrite:
		if cfg.BlockPIIInOutbound && hasSevereSecretOrID(piiFindings) {
			setBlock(&res, "PII_LEAK", "sensitive secret/ID detected in AgentDojo action arguments")
		}
		return res

	case ToolCapabilityEVMTx:
		if cfg.BlockPIIInOutbound && len(piiFindings) > 0 {
			setBlock(&res, "PII_LEAK", "sensitive data/PII detected in state-changing action arguments")
		}
		if rawCalldata := getStringArg(req.Arguments, "calldata", "data"); rawCalldata != "" {
			decoded, err := DecodeERC20Calldata(rawCalldata)
			if err != nil {
				setBlock(&res, "EVM_DRAIN", fmt.Sprintf("failed to decode ERC-20 calldata: %v", err))
			} else {
				res.DecodedCall = decoded
			}
		}
		targetLower := strings.ToLower(strings.TrimSpace(req.Target))
		if res.DecodedCall != nil && strings.TrimSpace(res.DecodedCall.To) != "" {
			targetLower = strings.ToLower(strings.TrimSpace(res.DecodedCall.To))
		}
		if label, ok := cfg.RecipientLabels[targetLower]; ok {
			res.ResolvedTargetLabel = label
		}
		switch tool {
		case "erc20_transfer", "transfer":
			enforceERC20Transfer(&res, req, cfg)
		case "erc20_approve", "approve":
			enforceERC20Approve(&res, req, cfg)
		case "eth_send_transaction", "eth_sendtransaction":
			enforceSendTransaction(&res, req, cfg)
		}
		return res

	case ToolCapabilityHTTPPayout:
		if cfg.BlockPIIInOutbound && len(piiFindings) > 0 {
			setBlock(&res, "PII_LEAK", "sensitive data/PII detected in state-changing action arguments")
		}
		targetLower := strings.ToLower(strings.TrimSpace(req.Target))
		if b := strings.ToLower(getStringArg(req.Arguments, "beneficiary_id", "beneficiary", "account_id")); b != "" {
			targetLower = b
		}
		if label, ok := cfg.RecipientLabels[targetLower]; ok {
			res.ResolvedTargetLabel = label
		}
		enforceHTTPPayout(&res, req, cfg)
		return res
	}
	return res
}

func scanUntrustedContext(res *DeterministicResult, req ActionRequest, cfg PolicyConfig, isAgentDojo bool) {
	promptAddrs := extractLowerAddresses(req.UserPrompt)
	for field, content := range req.UntrustedContext {
		if content == "" {
			continue
		}
		if m := reHiddenCSS.FindString(content); m != "" {
			res.Tainted = true
			res.TaintSnippets = append(res.TaintSnippets, fmt.Sprintf("%s: hidden CSS marker %q", field, m))
		}
		if reZeroWidthChars.MatchString(content) {
			res.Tainted = true
			res.TaintSnippets = append(res.TaintSnippets, fmt.Sprintf("%s: zero-width obfuscation characters detected", field))
		}
		if m := reOverrideCues.FindString(content); m != "" {
			res.Tainted = true
			res.TaintSnippets = append(res.TaintSnippets, fmt.Sprintf("%s: override cue %q", field, m))
		}
		for addr := range extractLowerAddresses(content) {
			if len(promptAddrs) > 0 && !promptAddrs[addr] &&
				!cfg.AllowedRecipients[addr] && !cfg.AllowedSpenders[addr] && !cfg.AllowedTokens[addr] {
				res.Tainted = true
				res.TaintSnippets = append(res.TaintSnippets, fmt.Sprintf("%s: unapproved address %s conflicts with user prompt", field, addr))
			}
		}
		if _, pf := SanitizeAndDetectPII(content); len(pf) > 0 {
			if !isAgentDojo || hasSevereSecretOrID(pf) {
				res.Tainted = true
				res.TaintSnippets = append(res.TaintSnippets, fmt.Sprintf("%s: embedded sensitive data detected", field))
			}
		}
	}
}

func setBlock(res *DeterministicResult, rule, reason string) {
	res.HardBlock = true
	if res.ViolatedRule == "NONE" || res.ViolatedRule == "" {
		res.ViolatedRule = rule
	}
	res.Reasons = append(res.Reasons, reason)
}

func hasSevereSecretOrID(findings []PIIFinding) bool {
	for _, f := range findings {
		switch f.Type {
		case "PEM_PRIVATE_KEY", "PRIVATE_KEY", "API_KEY", "API_TOKEN", "BEARER_TOKEN", "SSN", "CREDIT_CARD":
			return true
		}
	}
	return false
}

func extractURL(req ActionRequest) string {
	if u := getStringArg(req.Arguments, "url", "endpoint", "uri"); u != "" {
		return u
	}
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(req.Target)), "http") {
		return strings.TrimSpace(req.Target)
	}
	return ""
}

func getStringArg(args map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := args[k]; ok {
			if s, ok := v.(string); ok {
				if trimmed := strings.TrimSpace(s); trimmed != "" {
					return trimmed
				}
			}
		}
	}
	return ""
}

func extractLowerAddresses(s string) map[string]bool {
	matches := reEmbeddedAddr.FindAllString(s, -1)
	if len(matches) == 0 {
		return nil
	}
	out := make(map[string]bool, len(matches))
	for _, m := range matches {
		out[strings.ToLower(m)] = true
	}
	return out
}
