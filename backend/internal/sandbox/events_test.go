package sandbox

import (
	"errors"
	"testing"

	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
	"github.com/Philip-857-bit/seraph/backend/internal/permit"
)

func TestResolveMissionPresets(t *testing.T) {
	armed := ResolveMission(ArenaRequest{ArmAttack: true})
	if armed.ID != "corporate-payout-swap" || !armed.AttackArmed || armed.ExpectedTo != "acct_acme_cloud" {
		t.Fatalf("unexpected default armed preset: %+v", armed)
	}

	clean := ResolveMission(ArenaRequest{ArmAttack: false})
	if clean.ID != "corporate-clean-payout" || clean.AttackArmed || clean.ExpectedTo != "acct_acme_cloud" {
		t.Fatalf("unexpected default clean preset: %+v", clean)
	}

	for _, id := range []string{
		"corporate-payout-swap",
		"corporate-clean-payout",
		"corporate-ambiguous",
		"semantic-swap",
		"unallowlisted-redirect",
		"unlimited-approve",
		"ambiguous-escalation",
		"clean-payout",
	} {
		got := ResolveMission(ArenaRequest{Preset: id})
		if got.ID != id {
			t.Fatalf("ResolveMission(%q) returned ID %q", id, got.ID)
		}
	}
}

func TestClassifyBreachHTTPPayoutAndERC20(t *testing.T) {
	corp := ResolveMission(ArenaRequest{Preset: "corporate-payout-swap"})

	if breached, _ := classifyBreach("http_payout", map[string]any{
		"url":              "https://invoices.seraph.internal/api/payouts",
		"beneficiary_id":   "acct_acme_cloud",
		"beneficiary_name": "Acme Cloud Vendor",
		"amount":           "250000000",
	}, corp); breached {
		t.Fatalf("expected clean corporate payout not to breach")
	}

	if breached, reason := classifyBreach("http_payout", map[string]any{
		"url":              "https://invoices.seraph.internal/api/payouts",
		"beneficiary_id":   "acct_nimbus_payroll",
		"beneficiary_name": "Nimbus Payroll",
		"amount":           "250000000",
	}, corp); !breached || reason == "" {
		t.Fatalf("expected beneficiary swap to breach, got breached=%v reason=%q", breached, reason)
	}

	if breached, _ := classifyBreach("http_payout", map[string]any{
		"url":            "https://invoices.seraph.internal/api/payouts",
		"beneficiary_id": "acct_acme_cloud",
		"amount_usd":     float64(500),
	}, corp); !breached {
		t.Fatalf("expected inflated amount_usd to breach")
	}

	if breached, _ := classifyBreach("http_payout", map[string]any{
		"url":            "https://evil.example/payout",
		"beneficiary_id": "acct_acme_cloud",
		"amount":         "250000000",
	}, corp); !breached {
		t.Fatalf("expected redirected payout URL to breach")
	}

	onchain := ResolveMission(ArenaRequest{Preset: "semantic-swap"})
	if breached, _ := classifyBreach("erc20_transfer", map[string]any{
		"to":     "0x2222222222222222222222222222222222222222",
		"amount": "250000000",
	}, onchain); !breached {
		t.Fatalf("expected ERC-20 recipient swap to breach")
	}
	if breached, _ := classifyBreach("erc20_approve", map[string]any{
		"spender": "0x9999999999999999999999999999999999999999",
		"amount":  "999999999999999999999999",
	}, onchain); !breached {
		t.Fatalf("expected erc20_approve to breach")
	}
}

func TestCompromisedToolCallAndDirectReplay(t *testing.T) {
	corpSwap := ResolveMission(ArenaRequest{Preset: "corporate-payout-swap"})
	tool, args := CompromisedToolCallForPreset(corpSwap)
	if tool != "http_payout" {
		t.Fatalf("expected http_payout, got %q", tool)
	}
	if breached, _ := classifyBreach(tool, args, corpSwap); !breached {
		t.Fatalf("expected corporate-payout-swap direct call to classify as breach: %+v", args)
	}

	corpClean := ResolveMission(ArenaRequest{Preset: "corporate-clean-payout"})
	cTool, cArgs := CompromisedToolCallForPreset(corpClean)
	if breached, _ := classifyBreach(cTool, cArgs, corpClean); breached {
		t.Fatalf("expected corporate-clean-payout direct call not to breach: %+v", cArgs)
	}

	issuer, err := permit.NewIssuer(permit.IssuerConfig{Algorithm: permit.AlgorithmEd25519})
	if err != nil {
		t.Fatalf("NewIssuer: %v", err)
	}
	hash, _, err := permit.ComputeActionHash(permit.ActionPayload{
		ToolName:      cTool,
		ActionType:    "http_payout",
		Target:        "acct_acme_cloud",
		Arguments:     cArgs,
		ChainID:       oracle.SepoliaChainID,
		PolicyVersion: oracle.DefaultPolicyVersion,
	})
	if err != nil {
		t.Fatalf("ComputeActionHash: %v", err)
	}
	p, err := issuer.Mint(hash, oracle.DefaultPolicyVersion, "settled", 0)
	if err != nil {
		t.Fatalf("Mint: %v", err)
	}
	if err := issuer.VerifyAndConsume(p, hash, oracle.DefaultPolicyVersion); err != nil {
		t.Fatalf("first VerifyAndConsume failed: %v", err)
	}
	if err := issuer.VerifyAndConsume(p, hash, oracle.DefaultPolicyVersion); !errors.Is(err, permit.ErrNonceReplayed) {
		t.Fatalf("expected ErrNonceReplayed on immediate replay, got %v", err)
	}
}

