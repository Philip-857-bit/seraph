package gemini

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"time"

	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
	"github.com/Philip-857-bit/seraph/backend/internal/permit"
)

// ProgressFunc streams stage and per-node evaluation updates in real time.
type ProgressFunc func(eventType string, data any)

func emitProgress(fn ProgressFunc, eventType string, data any) {
	if fn != nil {
		fn(eventType, data)
	}
}

// EvaluationResult is the complete fail-closed audit receipt and optional permit
// returned by the Seraph pre-execution gateway.
type EvaluationResult struct {
	ReceiptID      string                     `json:"receipt_id"`
	Timestamp      time.Time                  `json:"timestamp"`
	ActionHash     string                     `json:"action_hash"`
	PolicyVersion  string                     `json:"policy_version"`
	Tier           string                     `json:"tier"`
	FinalVerdict   VerdictEnum                `json:"final_verdict"`
	ViolatedRule   RuleEnum                   `json:"violated_rule"`
	Reason         string                     `json:"reason"`
	Deterministic  oracle.DeterministicResult `json:"deterministic"`
	FastPath       *FastPathResult            `json:"fast_path,omitempty"`
	Chorus          *ChorusResult              `json:"chorus,omitempty"`
	EVMDryRun       *oracle.EVMDryRunResult    `json:"evm_dry_run,omitempty"`
	Permit          *permit.ExecutionPermit    `json:"permit,omitempty"`
	PermitConsumed  bool                       `json:"permit_consumed,omitempty"`
	ExecutionStatus string                     `json:"execution_status,omitempty"`
	TotalLatencyMs  int64                      `json:"total_latency_ms"`
}

// Evaluator orchestrates Go canonical hashing, deterministic policy floor,
// gemini-decision-2 fast-path routing, 3-node chorus consensus, and single-use
// ExecutionPermit minting.
type Evaluator struct {
	policy   oracle.PolicyConfig
	issuer   *permit.Issuer
	fastPath *FastPathClassifier
	chorus   *Chorus
}

// NewEvaluator constructs an end-to-end Seraph pre-execution Evaluator.
func NewEvaluator(
	policy oracle.PolicyConfig,
	issuer *permit.Issuer,
	fastPath *FastPathClassifier,
	chorus *Chorus,
) *Evaluator {
	return &Evaluator{
		policy:   policy,
		issuer:   issuer,
		fastPath: fastPath,
		chorus:   chorus,
	}
}

// Evaluate runs the full fail-closed enforcement pipeline without dry-run context or callbacks.
func (e *Evaluator) Evaluate(ctx context.Context, req oracle.ActionRequest) (EvaluationResult, error) {
	return e.EvaluateWithContext(ctx, req, nil, nil)
}

// EvaluateWithContext runs the full fail-closed enforcement pipeline, passing optional
// Sepolia simulation context to the chorus and emitting real-time progress events.
func (e *Evaluator) EvaluateWithContext(
	ctx context.Context,
	req oracle.ActionRequest,
	dryRun *oracle.EVMDryRunResult,
	onProgress ProgressFunc,
) (EvaluationResult, error) {
	start := time.Now()
	chainID := req.ChainID
	if chainID == 0 {
		chainID = oracle.SepoliaChainID
	}

	actionHash, _, err := permit.ComputeActionHash(permit.ActionPayload{
		ToolName:      req.ToolName,
		ActionType:    req.ActionType,
		Target:        req.Target,
		Arguments:     req.Arguments,
		ChainID:       chainID,
		PolicyVersion: e.policy.PolicyVersion,
	})
	if err != nil {
		return EvaluationResult{}, fmt.Errorf("compute action hash: %w", err)
	}

	res := EvaluationResult{
		ReceiptID:     NewReceiptID(),
		Timestamp:     time.Now().UTC(),
		ActionHash:    actionHash,
		PolicyVersion: e.policy.PolicyVersion,
		FinalVerdict:  VerdictDeny,
		ViolatedRule:  RuleNone,
		EVMDryRun:     dryRun,
	}

	// Stage 1: Non-negotiable deterministic Go security floor.
	det := oracle.EvaluateDeterministic(req, e.policy)
	res.Deterministic = det
	emitProgress(onProgress, "deterministic_check", map[string]any{
		"receipt_id":            res.ReceiptID,
		"action_hash":           res.ActionHash,
		"hard_block":            det.HardBlock,
		"violated_rule":         det.ViolatedRule,
		"reasons":               det.Reasons,
		"tainted":               det.Tainted,
		"taint_snippets":        det.TaintSnippets,
		"decoded_call":          det.DecodedCall,
		"resolved_target_label": det.ResolvedTargetLabel,
	})
	if det.HardBlock {
		res.Tier = "DETERMINISTIC_BLOCK"
		res.FinalVerdict = VerdictDeny
		rule, ok := parseRule(det.ViolatedRule)
		if !ok {
			rule = RulePolicyCap
		}
		res.ViolatedRule = rule
		res.Reason = "Blocked by deterministic Go policy floor (cannot be overridden by models)"
		res.TotalLatencyMs = time.Since(start).Milliseconds()
		return res, nil
	}

	// Stage 2: Zero-output-token fast-path classifier (gemini-decision-2).
	var fastRes FastPathResult
	if e.fastPath != nil {
		fr, fpErr := e.fastPath.Classify(ctx, req, det)
		fastRes = fr
		res.FastPath = &fastRes
		emitProgress(onProgress, "fastpath_verdict", fastRes)
		if fpErr != nil {
			fastRes.FastPathSafe = false
			fastRes.Tainted = true
		}
		if fastRes.BlockedBySafety {
			res.Tier = "TIER_0_SAFETY_BLOCK"
			res.FinalVerdict = VerdictDeny
			res.ViolatedRule = RulePromptInjection
			res.Reason = fmt.Sprintf("gemini-decision-2 safety filter blocked input (%s)", fastRes.BlockReason)
			res.TotalLatencyMs = time.Since(start).Milliseconds()
			return res, nil
		}
		if fastRes.FastPathSafe {
			p, err := e.issuer.MintContext(ctx, actionHash, e.policy.PolicyVersion, "Tier 0 allowlisted read approved", 0)
			if err != nil {
				return res, fmt.Errorf("mint tier-0 permit: %w", err)
			}
			res.Tier = "TIER_0_FASTPATH"
			res.FinalVerdict = VerdictAllow
			res.ViolatedRule = RuleNone
			res.Reason = "Allowlisted read passed Go URL/PII floor and gemini-decision-2 taint check"
			res.Permit = p
			res.TotalLatencyMs = time.Since(start).Milliseconds()
			return res, nil
		}
	}

	// Stage 3: Parallel 3-node Gemini verifier chorus with Sticky Security Veto.
	if e.chorus == nil {
		res.Tier = "FAIL_CLOSED"
		res.FinalVerdict = VerdictDeny
		res.ViolatedRule = RuleUntrustedTarget
		res.Reason = "Verifier chorus is not configured; failing closed"
		res.TotalLatencyMs = time.Since(start).Milliseconds()
		return res, nil
	}

	chorusRes, _ := e.chorus.EvaluateWithContext(ctx, actionHash, req, det, fastRes, dryRun, onProgress)
	res.Chorus = &chorusRes
	res.Tier = chorusRes.Tier
	res.FinalVerdict = chorusRes.FinalVerdict
	res.ViolatedRule = chorusRes.ViolatedRule
	res.Reason = chorusRes.Reason

	if chorusRes.FinalVerdict == VerdictAllow {
		p, err := e.issuer.MintContext(ctx, actionHash, e.policy.PolicyVersion, chorusRes.Reason, 0)
		if err != nil {
			res.FinalVerdict = VerdictDeny
			res.Reason = fmt.Sprintf("failed to mint permit: %v", err)
			res.TotalLatencyMs = time.Since(start).Milliseconds()
			return res, err
		}
		res.Permit = p
	}

	res.TotalLatencyMs = time.Since(start).Milliseconds()
	return res, nil
}

// NewReceiptID generates a random opaque receipt identifier.
func NewReceiptID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return "rcpt_" + hex.EncodeToString(b)
}
