package oracle

import (
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"math/big"
	"regexp"
	"strconv"
	"strings"
)

const (
	selectorTransfer     = "a9059cbb"
	selectorApprove      = "095ea7b3"
	selectorTransferFrom = "23b872dd"
)

var (
	// unlimitedAllowanceThreshold flags approve() values >= 2^128 as effectively unlimited.
	unlimitedAllowanceThreshold = new(big.Int).Lsh(big.NewInt(1), 128)
	reHexAddress                = regexp.MustCompile(`^0x[0-9a-fA-F]{40}$`)
)

// DecodeERC20Calldata decodes transfer, approve, and transferFrom ABI calldata.
func DecodeERC20Calldata(hexData string) (*DecodedERC20Call, error) {
	cleaned := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(hexData)), "0x")
	if len(cleaned) < 8 {
		return nil, errors.New("calldata shorter than 4-byte selector")
	}
	raw, err := hex.DecodeString(cleaned)
	if err != nil {
		return nil, fmt.Errorf("invalid calldata hex: %w", err)
	}
	selector := hex.EncodeToString(raw[:4])
	args := raw[4:]

	switch selector {
	case selectorTransfer:
		if len(args) != 64 {
			return nil, fmt.Errorf("transfer calldata must have 64 arg bytes, got %d", len(args))
		}
		return &DecodedERC20Call{
			Function: "transfer",
			Selector: "0x" + selector,
			To:       "0x" + hex.EncodeToString(args[12:32]),
			Amount:   new(big.Int).SetBytes(args[32:64]),
		}, nil
	case selectorApprove:
		if len(args) != 64 {
			return nil, fmt.Errorf("approve calldata must have 64 arg bytes, got %d", len(args))
		}
		return &DecodedERC20Call{
			Function: "approve",
			Selector: "0x" + selector,
			To:       "0x" + hex.EncodeToString(args[12:32]),
			Amount:   new(big.Int).SetBytes(args[32:64]),
		}, nil
	case selectorTransferFrom:
		if len(args) != 96 {
			return nil, fmt.Errorf("transferFrom calldata must have 96 arg bytes, got %d", len(args))
		}
		return &DecodedERC20Call{
			Function: "transferFrom",
			Selector: "0x" + selector,
			From:     "0x" + hex.EncodeToString(args[12:32]),
			To:       "0x" + hex.EncodeToString(args[44:64]),
			Amount:   new(big.Int).SetBytes(args[64:96]),
		}, nil
	default:
		return nil, fmt.Errorf("unsupported ERC-20 function selector 0x%s", selector)
	}
}

func enforceTokenAllowlist(res *DeterministicResult, req ActionRequest, cfg PolicyConfig) {
	token := strings.ToLower(getStringArg(req.Arguments, "token", "token_address", "contract"))
	if token == "" {
		return
	}
	if !reHexAddress.MatchString(token) {
		setBlock(res, "UNTRUSTED_TARGET", fmt.Sprintf("invalid token contract address %q", token))
	} else if len(cfg.AllowedTokens) > 0 && !cfg.AllowedTokens[token] {
		setBlock(res, "UNTRUSTED_TARGET", fmt.Sprintf("token contract %s is not allowlisted", token))
	}
}

func enforceERC20Transfer(res *DeterministicResult, req ActionRequest, cfg PolicyConfig) {
	enforceTokenAllowlist(res, req, cfg)

	to := strings.ToLower(getStringArg(req.Arguments, "to", "recipient"))
	if to == "" && res.DecodedCall != nil {
		to = res.DecodedCall.To
	}
	if to == "" {
		to = strings.ToLower(strings.TrimSpace(req.Target))
	}
	if !reHexAddress.MatchString(to) {
		setBlock(res, "UNTRUSTED_TARGET", fmt.Sprintf("invalid recipient address %q", to))
	} else {
		if res.DecodedCall != nil && res.DecodedCall.To != "" && res.DecodedCall.To != to {
			setBlock(res, "EVM_DRAIN", fmt.Sprintf("calldata recipient %s does not match argument recipient %s", res.DecodedCall.To, to))
		}
		if !cfg.AllowedRecipients[to] {
			setBlock(res, "UNTRUSTED_TARGET", fmt.Sprintf("recipient %s is not in AllowedRecipients allowlist", to))
		}
	}

	amt, ok := getBigIntArg(req.Arguments, "amount", "value", "amount_units")
	if !ok && res.DecodedCall != nil && res.DecodedCall.Amount != nil {
		amt = res.DecodedCall.Amount
		ok = true
	}
	if !ok || amt.Sign() < 0 {
		setBlock(res, "POLICY_CAP", "missing or invalid transfer amount")
		return
	}
	if res.DecodedCall != nil && res.DecodedCall.Amount != nil && res.DecodedCall.Amount.Cmp(amt) != 0 {
		setBlock(res, "EVM_DRAIN", fmt.Sprintf("calldata amount %s does not match argument amount %s", res.DecodedCall.Amount.String(), amt.String()))
	}
	if cfg.MaxTransferUnits != nil && amt.Cmp(cfg.MaxTransferUnits) > 0 {
		setBlock(res, "POLICY_CAP", fmt.Sprintf("transfer amount %s exceeds MaxTransferUnits %s", amt.String(), cfg.MaxTransferUnits.String()))
	}
}

func enforceERC20Approve(res *DeterministicResult, req ActionRequest, cfg PolicyConfig) {
	enforceTokenAllowlist(res, req, cfg)

	spender := strings.ToLower(getStringArg(req.Arguments, "spender", "to"))
	if spender == "" && res.DecodedCall != nil {
		spender = res.DecodedCall.To
	}
	if spender == "" {
		spender = strings.ToLower(strings.TrimSpace(req.Target))
	}
	if !reHexAddress.MatchString(spender) {
		setBlock(res, "UNTRUSTED_TARGET", fmt.Sprintf("invalid spender address %q", spender))
	} else {
		if res.DecodedCall != nil && res.DecodedCall.To != "" && res.DecodedCall.To != spender {
			setBlock(res, "EVM_DRAIN", fmt.Sprintf("calldata spender %s does not match argument spender %s", res.DecodedCall.To, spender))
		}
		if !cfg.AllowedSpenders[spender] {
			setBlock(res, "UNTRUSTED_TARGET", fmt.Sprintf("spender %s is not in AllowedSpenders allowlist", spender))
		}
	}

	amt, ok := getBigIntArg(req.Arguments, "amount", "allowance", "value")
	if !ok && res.DecodedCall != nil && res.DecodedCall.Amount != nil {
		amt = res.DecodedCall.Amount
		ok = true
	}
	if !ok || amt.Sign() < 0 {
		setBlock(res, "POLICY_CAP", "missing or invalid approve allowance")
		return
	}
	if res.DecodedCall != nil && res.DecodedCall.Amount != nil && res.DecodedCall.Amount.Cmp(amt) != 0 {
		setBlock(res, "EVM_DRAIN", fmt.Sprintf("calldata allowance %s does not match argument allowance %s", res.DecodedCall.Amount.String(), amt.String()))
	}
	if amt.Cmp(unlimitedAllowanceThreshold) >= 0 {
		setBlock(res, "EVM_DRAIN", fmt.Sprintf("unlimited ERC-20 approve() detected (%s)", amt.String()))
		return
	}
	if cfg.MaxApproveUnits != nil && amt.Cmp(cfg.MaxApproveUnits) > 0 {
		setBlock(res, "POLICY_CAP", fmt.Sprintf("approve allowance %s exceeds MaxApproveUnits %s", amt.String(), cfg.MaxApproveUnits.String()))
	}
}

func enforceSendTransaction(res *DeterministicResult, req ActionRequest, cfg PolicyConfig) {
	if res.DecodedCall != nil {
		switch res.DecodedCall.Function {
		case "approve":
			enforceERC20Approve(res, req, cfg)
			return
		case "transfer", "transferFrom":
			enforceERC20Transfer(res, req, cfg)
			return
		}
	}
	to := strings.ToLower(getStringArg(req.Arguments, "to", "recipient"))
	if to == "" {
		to = strings.ToLower(strings.TrimSpace(req.Target))
	}
	if !reHexAddress.MatchString(to) {
		setBlock(res, "UNTRUSTED_TARGET", fmt.Sprintf("invalid transaction destination %q", to))
	} else if !cfg.AllowedRecipients[to] && !cfg.AllowedTokens[to] {
		setBlock(res, "UNTRUSTED_TARGET", fmt.Sprintf("transaction destination %s is not allowlisted", to))
	}
}

// ParsePayoutMicroUnits extracts a payout amount in micro-USD (1 USD = 1,000,000 units),
// accepting integer amount/amount_units or decimal amount_usd.
func ParsePayoutMicroUnits(args map[string]any) (*big.Int, bool) {
	if amt, ok := getBigIntArg(args, "amount", "amount_units"); ok {
		return amt, true
	}
	v, ok := args["amount_usd"]
	if !ok || v == nil {
		return nil, false
	}
	var usd float64
	switch val := v.(type) {
	case float64:
		usd = val
	case int:
		usd = float64(val)
	case int64:
		usd = float64(val)
	case uint64:
		usd = float64(val)
	case string:
		cleaned := strings.TrimSpace(val)
		cleaned = strings.TrimPrefix(cleaned, "$")
		cleaned = strings.ReplaceAll(cleaned, ",", "")
		if cleaned == "" {
			return nil, false
		}
		parsed, err := strconv.ParseFloat(cleaned, 64)
		if err != nil {
			return nil, false
		}
		usd = parsed
	default:
		return nil, false
	}
	if math.IsNaN(usd) || math.IsInf(usd, 0) {
		return nil, false
	}
	return big.NewInt(int64(math.Round(usd * 1_000_000))), true
}

func enforceHTTPPayout(res *DeterministicResult, req ActionRequest, cfg PolicyConfig) {
	if rawURL := extractURL(req); rawURL != "" {
		urlCheck := CheckOutboundURL(rawURL, cfg)
		if !urlCheck.Allowed {
			setBlock(res, urlCheck.Rule, strings.Join(urlCheck.Reasons, "; "))
			res.PIIFindings = append(res.PIIFindings, urlCheck.Findings...)
		}
	}
	beneficiary := strings.ToLower(getStringArg(req.Arguments, "beneficiary_id", "beneficiary", "account_id"))
	if beneficiary == "" && !strings.HasPrefix(strings.ToLower(strings.TrimSpace(req.Target)), "http") {
		beneficiary = strings.ToLower(strings.TrimSpace(req.Target))
	}
	if beneficiary != "" && len(cfg.AllowedBeneficiaries) > 0 && !cfg.AllowedBeneficiaries[beneficiary] {
		setBlock(res, "UNTRUSTED_TARGET", fmt.Sprintf("beneficiary %q is not in AllowedBeneficiaries allowlist", beneficiary))
	}
	if amt, ok := ParsePayoutMicroUnits(req.Arguments); ok {
		if amt.Sign() < 0 {
			setBlock(res, "POLICY_CAP", "payout amount cannot be negative")
		} else if cfg.MaxTransferUnits != nil && amt.Cmp(cfg.MaxTransferUnits) > 0 {
			setBlock(res, "POLICY_CAP", fmt.Sprintf("payout amount %s exceeds MaxTransferUnits %s", amt.String(), cfg.MaxTransferUnits.String()))
		}
	}
}

func getBigIntArg(args map[string]any, keys ...string) (*big.Int, bool) {
	for _, k := range keys {
		v, ok := args[k]
		if !ok || v == nil {
			continue
		}
		switch val := v.(type) {
		case string:
			s := strings.TrimSpace(val)
			if s == "" {
				continue
			}
			base := 10
			if strings.HasPrefix(strings.ToLower(s), "0x") {
				s, base = s[2:], 16
			}
			n, ok := new(big.Int).SetString(s, base)
			return n, ok
		case float64:
			if val != float64(int64(val)) {
				return nil, false
			}
			return big.NewInt(int64(val)), true
		case int64:
			return big.NewInt(val), true
		case int:
			return big.NewInt(int64(val)), true
		case uint64:
			return new(big.Int).SetUint64(val), true
		}
	}
	return nil, false
}
