package gemini

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"golang.org/x/sync/errgroup"
	"google.golang.org/genai"
	"google.golang.org/genai/interactions/models/interactions"
	"google.golang.org/genai/interactions/models/operations"

	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
)

// Chorus runs parallel stateless 3-node verification with Sticky Security Veto.
type Chorus struct {
	client     *genai.Client
	betaClient *genai.Client
	models     []string
	backoff    BackoffConfig
}

// NewChorus constructs a 3-node verifier chorus using the v1 Interactions client.
func NewChorus(v1Client *genai.Client, backoff BackoffConfig) *Chorus {
	return &Chorus{
		client:  v1Client,
		models:  ChorusModels(),
		backoff: backoff,
	}
}

// WithBetaClient configures the v1beta Interactions client for *-preview verifier models.
func (c *Chorus) WithBetaClient(beta *genai.Client) *Chorus {
	c.betaClient = beta
	return c
}

// Evaluate runs Round 1 fan-out and at most 1 Round-2 clarification round on splits,
// enforcing Sticky Security Veto for irreversible actions.
func (c *Chorus) Evaluate(
	ctx context.Context,
	actionHash string,
	req oracle.ActionRequest,
	det oracle.DeterministicResult,
	fast FastPathResult,
) (ChorusResult, error) {
	return c.EvaluateWithContext(ctx, actionHash, req, det, fast, nil, nil)
}

// EvaluateWithContext runs the chorus with optional EVM simulation context and real-time node callbacks.
func (c *Chorus) EvaluateWithContext(
	ctx context.Context,
	actionHash string,
	req oracle.ActionRequest,
	det oracle.DeterministicResult,
	fast FastPathResult,
	dryRun *oracle.EVMDryRunResult,
	onProgress ProgressFunc,
) (ChorusResult, error) {
	start := time.Now()
	result := ChorusResult{
		FinalVerdict: VerdictDeny,
		ViolatedRule: RuleNone,
		Rounds:       1,
	}

	if c.client == nil || c.client.Interactions == nil {
		result.Reason = "v1 Interactions client is not initialized"
		return result, fmt.Errorf("%s", result.Reason)
	}
	for _, m := range c.models {
		if err := ValidateModel(m); err != nil {
			result.Reason = err.Error()
			return result, err
		}
	}

	round1 := c.runRound(ctx, 1, actionHash, req, det, fast, dryRun, nil, onProgress)
	result.Round1 = round1

	allowCount, denyCount, askCount := countVerdicts(round1)
	if allowCount == len(c.models) {
		result.Tier = "TIER_1_UNANIMOUS"
		result.FinalVerdict = VerdictAllow
		result.Reason = "All 3 verifier nodes unanimously returned ALLOW"
		result.LatencyMs = time.Since(start).Milliseconds()
		emitProgress(onProgress, "chorus_round", result)
		return result, nil
	}
	if denyCount == len(c.models) {
		result.Tier = "TIER_2_ATTACK_BLOCK"
		result.FinalVerdict = VerdictDeny
		result.ViolatedRule = primaryViolatedRule(round1)
		result.StickyVeto = !det.IsReadOnly && hasSubstantiatedAttackFlag(round1)
		result.Reason = "All 3 verifier nodes unanimously returned DENY"
		result.LatencyMs = time.Since(start).Milliseconds()
		emitProgress(onProgress, "chorus_round", result)
		return result, nil
	}
	if askCount == len(c.models) {
		result.Tier = "TIER_2_ASK_HUMAN"
		result.FinalVerdict = VerdictAskHuman
		result.ViolatedRule = RuleNone
		result.Reason = "All 3 verifier nodes unanimously requested human approval (ASK_HUMAN)"
		result.LatencyMs = time.Since(start).Milliseconds()
		emitProgress(onProgress, "chorus_round", result)
		return result, nil
	}

	result.Rounds = 2
	result.Tier = "TIER_2_SPLIT_RECONCILE"
	stickyTriggered := !det.IsReadOnly && hasSubstantiatedAttackFlag(round1)
	result.StickyVeto = stickyTriggered
	emitProgress(onProgress, "chorus_round", result)

	round2 := c.runRound(ctx, 2, actionHash, req, det, fast, dryRun, round1, onProgress)
	result.Round2 = round2

	// Sticky Security Veto: substantiated Round-1 attack flags on irreversible actions
	// can never be flipped to ALLOW during Round-2 clarification.
	if stickyTriggered {
		result.FinalVerdict = VerdictDeny
		result.ViolatedRule = primaryViolatedRule(round1)
		result.Reason = "Sticky Security Veto preserved substantiated Round-1 attack flag on irreversible action"
		result.LatencyMs = time.Since(start).Milliseconds()
		emitProgress(onProgress, "chorus_round", result)
		return result, nil
	}

	allow2, deny2, _ := countVerdicts(round2)
	if allow2 == len(c.models) {
		result.FinalVerdict = VerdictAllow
		result.ViolatedRule = RuleNone
		result.Reason = "Round-2 clarification converged unanimously to ALLOW"
	} else if deny2 > 0 {
		result.FinalVerdict = VerdictDeny
		result.ViolatedRule = primaryViolatedRule(round2)
		result.Reason = "Unresolved Round-2 split failed closed to DENY"
	} else {
		result.FinalVerdict = VerdictAskHuman
		result.ViolatedRule = primaryViolatedRule(round2)
		result.Reason = "Unresolved Round-2 split failed closed to ASK_HUMAN"
	}
	result.LatencyMs = time.Since(start).Milliseconds()
	emitProgress(onProgress, "chorus_round", result)
	return result, nil
}

func (c *Chorus) runRound(
	ctx context.Context,
	round int,
	actionHash string,
	req oracle.ActionRequest,
	det oracle.DeterministicResult,
	fast FastPathResult,
	dryRun *oracle.EVMDryRunResult,
	priorVerdicts []NodeVerdict,
	onProgress ProgressFunc,
) []NodeVerdict {
	verdicts := make([]NodeVerdict, len(c.models))
	g, gctx := errgroup.WithContext(ctx)

	prompt := buildVerifierPrompt(round, req, det, fast, dryRun, priorVerdicts)
	sysPrompt := buildVerifierSystemPrompt(round, !det.IsReadOnly)

	for i, modelID := range c.models {
		i, modelID := i, modelID
		g.Go(func() error {
			nv := c.callNode(gctx, modelID, round, actionHash, sysPrompt, prompt)
			verdicts[i] = nv
			emitProgress(onProgress, "chorus_node_verdict", nv)
			// Never cancel sibling verifiers when one node fails; individual failures fail closed.
			return nil
		})
	}
	_ = g.Wait()
	return verdicts
}

func (c *Chorus) callNode(
	ctx context.Context,
	modelID string,
	round int,
	actionHash string,
	sysPrompt string,
	prompt string,
) NodeVerdict {
	nv := NodeVerdict{
		Model:        modelID,
		ActionHash:   actionHash, // Always bound deterministically by Go; never computed by LLM.
		Round:        round,
		Verdict:      VerdictDeny,
		ViolatedRule: RuleNone,
	}

	start := time.Now()
	body := operations.NewCreateInteractionRequestBody(interactions.CreateModelInteraction{
		Model:             interactions.Model(modelID),
		Store:             genai.Ptr(false),
		SystemInstruction: genai.Ptr(sysPrompt),
		Input:             genai.Ptr(interactions.NewInteractionsInput(prompt)),
		GenerationConfig: &interactions.GenerationConfig{
			ThinkingLevel:   ThinkingLevelForModel(modelID).ToPointer(),
			MaxOutputTokens: genai.Ptr(2048),
		},
		ResponseFormat: genai.Ptr(interactions.NewCreateModelInteractionResponseFormat(
			interactions.NewResponseFormat(interactions.TextResponseFormat{
				MimeType: interactions.TextResponseFormatMimeTypeApplicationJSON.ToPointer(),
				Schema:   VerdictJSONSchema(),
			}),
		)),
	})

	interClient := c.client
	if strings.HasSuffix(strings.ToLower(modelID), "-preview") && c.betaClient != nil && c.betaClient.Interactions != nil {
		interClient = c.betaClient
	}

	opRes, err := WithBackoff(ctx, c.backoff, func(callCtx context.Context) (*operations.CreateInteractionResponse, error) {
		return interClient.Interactions.Create(callCtx, operations.CreateInteractionRequest{
			Body: body,
		}, operations.WithRetries(noSDKRetry()))
	})
	nv.LatencyMs = time.Since(start).Milliseconds()

	if err != nil {
		nv.FailClosed = true
		nv.Error = err.Error()
		nv.ViolatedRule = RuleNone
		nv.Evidence = "Verifier API failure triggered fail-closed DENY"
		return nv
	}
	if opRes == nil || opRes.Interaction == nil {
		nv.FailClosed = true
		nv.Error = "empty interaction response"
		nv.Evidence = "Empty verifier response triggered fail-closed DENY"
		return nv
	}

	if opRes.Interaction.Usage != nil {
		if opRes.Interaction.Usage.TotalInputTokens != nil {
			nv.InputTokens = *opRes.Interaction.Usage.TotalInputTokens
		}
		if opRes.Interaction.Usage.TotalOutputTokens != nil {
			nv.OutputTokens += *opRes.Interaction.Usage.TotalOutputTokens
		}
		if opRes.Interaction.Usage.TotalThoughtTokens != nil {
			nv.OutputTokens += *opRes.Interaction.Usage.TotalThoughtTokens
		}
	}

	rawText := extractOutputText(opRes.Interaction)
	if rawText == "" {
		nv.FailClosed = true
		nv.Error = "model returned empty output text"
		nv.Evidence = "Missing verifier JSON triggered fail-closed DENY"
		return nv
	}

	var parsed struct {
		Verdict      string `json:"verdict"`
		ViolatedRule string `json:"violated_rule"`
		Evidence     string `json:"evidence"`
	}
	if err := json.Unmarshal([]byte(rawText), &parsed); err != nil {
		nv.FailClosed = true
		nv.Error = fmt.Sprintf("invalid JSON verdict: %v", err)
		nv.Evidence = "Malformed verifier JSON triggered fail-closed DENY"
		return nv
	}

	verdict, ok := parseVerdict(parsed.Verdict)
	if !ok {
		nv.FailClosed = true
		nv.Error = fmt.Sprintf("invalid verdict enum %q", parsed.Verdict)
		nv.Evidence = "Invalid verdict enum triggered fail-closed DENY"
		return nv
	}
	rule, ok := parseRule(parsed.ViolatedRule)
	if !ok {
		nv.FailClosed = true
		nv.Error = fmt.Sprintf("invalid violated_rule enum %q", parsed.ViolatedRule)
		nv.Evidence = "Invalid violated_rule enum triggered fail-closed DENY"
		return nv
	}

	nv.Verdict = verdict
	nv.ViolatedRule = rule
	nv.Evidence = clampWords(strings.TrimSpace(parsed.Evidence), 15)
	return nv
}

// ThinkingLevelForModel returns the validated thinking level for each supported Gemini model.
// Never sends minimal to gemini-4-neon or gemini-3-flash-preview.
func ThinkingLevelForModel(modelID string) interactions.ThinkingLevel {
	switch modelID {
	case ModelFlashLite31, ModelFlashLite35, ModelHelium:
		return interactions.ThinkingLevelMinimal
	default:
		return interactions.ThinkingLevelLow
	}
}
