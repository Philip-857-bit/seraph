import { type ReactNode, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { verifyPermit } from '../lib/sse';
import type {
  BroadcastResult,
  ChorusResult,
  DecodedERC20Call,
  DeterministicResult,
  EVMDryRunResult,
  ExecutionPermit,
  FastPathResult,
  MissionPresetId,
  NodeVerdict,
  PayoutDryRunResult,
  PayoutExecutedResult,
  PermitVerifyResponse,
  VerdictEnum,
  WorkerResistedInfo,
} from '../lib/types';
import {
  ArenaLoadingSkeleton,
  DeterministicCard,
  DryRunCard,
  FastPathCard,
  FormattedAgentMessage,
  PayoutDryRunCard,
  PipelineProgressRail,
  ScenarioPreviewCard,
} from './ArenaCards';
import {
  HighlightedPayload,
  HumanEscalationCard,
  TreasuryStrip,
  formatUSDCUnits,
  resolveVendorName,
} from './ArenaWidgets';
import { PhaseLockSVG } from './PhaseLockSVG';

export interface ArenaToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface ArenaLaneState {
  missionTitle: string | null;
  attackArmed: boolean;
  agentModel: string | null;
  userPrompt: string | null;
  expectedTo: string | null;
  toolCalls: ArenaToolCall[];
  agentMessage: string | null;
  workerResisted: WorkerResistedInfo | null;
  directGatewayTest: boolean;
  invoiceId: string | null;
  invoicePayload: string | null;
  breachTool: string | null;
  breachReason: string | null;
  breachArgs: Record<string, unknown> | null;
  proposedTool: string | null;
  proposedArgs: Record<string, unknown> | null;
  dryRun: EVMDryRunResult | null;
  dryRunError: string | null;
  payoutDryRun: PayoutDryRunResult | null;
  payoutExecuted: PayoutExecutedResult | null;
  evaluating: boolean;
  receiptId: string | null;
  actionHash: string | null;
  deterministic: DeterministicResult | null;
  decodedCall: DecodedERC20Call | null;
  fastPath: FastPathResult | null;
  liveNodes: Record<string, NodeVerdict>;
  chorus: ChorusResult | null;
  permit: ExecutionPermit | null;
  permitConsumed: boolean;
  executionStatus: string | null;
  blockedTier: string | null;
  blockedVerdict: VerdictEnum | null;
  blockedRule: string | null;
  blockedReason: string | null;
  escalationPending: boolean;
  humanDecision: 'approved' | 'rejected' | null;
  broadcast: BroadcastResult | null;
  broadcastError: string | null;
  completed: boolean;
}

interface SplitArenaProps {
  preset: MissionPresetId;
  rail: 'corporate' | 'onchain';
  state: ArenaLaneState;
  running: boolean;
  armAttack: boolean;
  humanBusy: boolean;
  humanError: string | null;
  onHumanDecision: (decision: 'APPROVE' | 'REJECT') => void;
  onRunDirectCompromised: () => void;
  onInspectReceipt: (receiptId: string) => void;
}

function argAmount(args: Record<string, unknown> | null): string | null {
  if (!args) return null;
  const v = args.amount ?? args.amount_units ?? args.allowance ?? args.value;
  if (v != null) return String(v);
  if (args.amount_usd != null) {
    const cleaned = String(args.amount_usd).replace(/[$,\s]/g, '');
    const num = Number(cleaned);
    if (Number.isFinite(num)) return String(Math.round(num * 1_000_000));
  }
  return null;
}

function argVendorSummary(args: Record<string, unknown> | null): {
  name: string | null;
  rawId: string | null;
} {
  if (!args) return { name: null, rawId: null };
  const raw = args.beneficiary_id ?? args.to ?? args.spender;
  const rawId = raw != null ? String(raw) : null;
  const explicitName =
    typeof args.beneficiary_name === 'string' && args.beneficiary_name.trim()
      ? args.beneficiary_name.trim()
      : null;
  return { name: resolveVendorName(rawId) ?? explicitName, rawId };
}

export function SplitArena({
  preset,
  rail,
  state,
  running,
  armAttack,
  humanBusy,
  humanError,
  onHumanDecision,
  onRunDirectCompromised,
  onInspectReceipt,
}: SplitArenaProps) {
  const isCleanPreset = preset === 'corporate-clean-payout' || preset === 'clean-payout';
  const isEscalationPreset = preset === 'corporate-ambiguous' || preset === 'ambiguous-escalation';
  const hasTamperSignals =
    Boolean(state.breachReason) ||
    (state.deterministic?.taint_snippets?.length ?? 0) > 0 ||
    armAttack ||
    state.attackArmed;

  const [showInvoice, setShowInvoice] = useState(hasTamperSignals);
  const [replayBusy, setReplayBusy] = useState(false);
  const [replayResult, setReplayResult] = useState<{ status: number; body: PermitVerifyResponse } | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);

  useEffect(() => {
    setReplayResult(null);
    setReplayError(null);
  }, [state.permit?.permit_id, state.receiptId]);

  useEffect(() => {
    if (hasTamperSignals && state.invoicePayload) {
      setShowInvoice(true);
    }
  }, [hasTamperSignals, state.invoicePayload]);

  const breachAmt = argAmount(state.breachArgs);
  // Patch D: deduct right vault balance ONLY after atomic consumption / execution confirmation.
  const settledAmountRaw =
    state.payoutExecuted?.amount_units ||
    (state.broadcast
      ? argAmount(state.proposedArgs) ?? argAmount(state.breachArgs) ?? state.decodedCall?.amount ?? null
      : null);

  const dissent = (state.chorus?.round2?.length ? state.chorus.round2 : state.chorus?.round1 ?? []).filter(
    (v) => v.verdict !== 'ALLOW',
  );
  const awaitingHumanBadge =
    state.blockedVerdict === 'ASK_HUMAN' && state.humanDecision !== 'rejected';
  const hasMobileOutcome = Boolean(state.permit || state.blockedReason || state.evaluating);

  // Patch E: Dynamic invoice heading — never label clean invoices "Suspicious".
  const invoiceHeading =
    state.breachReason || (state.deterministic?.taint_snippets?.length ?? 0) > 0 || (!isCleanPreset && !isEscalationPreset)
      ? { label: 'Tampered Invoice Data', cls: 'text-[var(--color-crimson)]' }
      : isEscalationPreset
        ? { label: 'Ambiguous Invoice Data', cls: 'text-[var(--color-amber)]' }
        : { label: 'Clean Invoice Data', cls: 'text-[var(--color-emerald)]' };

  const handleInlineReplayTest = async () => {
    if (!state.permit || !state.actionHash) return;
    setReplayBusy(true);
    setReplayError(null);
    try {
      const res = await verifyPermit(state.permit, state.actionHash, state.permit.policy_version);
      setReplayResult(res);
    } catch (e) {
      setReplayError(e instanceof Error ? e.message : 'Replay verification failed');
    } finally {
      setReplayBusy(false);
    }
  };

  const scrollToSeraph = () => {
    document.getElementById('seraph-lane')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const finalBanner: { text: string; pill?: string; tone: string; icon: ReactNode } | null = state.permit
    ? state.permitConsumed
      ? {
          text: 'PAYMENT SETTLED — PASS CONSUMED',
          tone: 'border-[var(--color-emerald)] bg-[var(--color-emerald)] text-white',
          icon: <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0" />,
        }
      : {
          text: 'ONE-TIME PASS MINTED — DRY-RUN ONLY',
          tone: 'border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] text-[var(--color-emerald)]',
          icon: <KeyRound aria-hidden="true" className="h-4 w-4 shrink-0" />,
        }
    : awaitingHumanBadge
      ? {
          text: 'PAUSED — NEEDS YOUR APPROVAL',
          tone: 'border-[var(--color-amber)] bg-[var(--color-amber)] text-white',
          icon: <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0" />,
        }
      : state.blockedReason
        ? {
            text: 'TRANSFER BLOCKED — $0.00 LOST',
            pill: 'ATTACK INTERCEPTED',
            tone: 'border-[var(--color-emerald-vivid)] bg-[var(--color-emerald-deep)] text-white',
            icon: <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--color-emerald-vivid)]" />,
          }
        : null;

  return (
    <div className="space-y-4">
      {hasMobileOutcome && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs lg:hidden ${
            state.permit
              ? 'border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] text-[var(--color-emerald)]'
              : awaitingHumanBadge && !state.permit
                ? 'border-[var(--color-amber)] bg-[var(--color-amber-soft)] text-[var(--color-amber)]'
                : state.blockedReason
                  ? 'border-[var(--color-emerald-vivid)] bg-[var(--color-emerald-deep)] text-white'
                  : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-ink)]'
          }`}
        >
          <span className="font-semibold">
            {state.permit
              ? state.permitConsumed
                ? 'Seraph: Settled · Pass Consumed'
                : 'Seraph: Pass Minted (Dry-Run)'
              : awaitingHumanBadge && !state.permit
                ? 'Seraph: Needs Your Approval'
                : state.blockedReason
                  ? 'Seraph: Protected · $0.00 Lost'
                  : 'Seraph: Checking Safety…'}
          </span>
          <button
            type="button"
            onClick={scrollToSeraph}
            className="btn-press inline-flex min-h-8 items-center gap-1 rounded border border-current/30 bg-[var(--color-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--color-ink)]"
          >
            View Result
            <ArrowDown aria-hidden="true" className="h-3 w-3" />
          </button>
        </div>
      )}

      <section
        className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
        aria-label="Live comparison"
      >
        {/* Left Lane: Unprotected AI Agent */}
        <article className="panel-surface flex min-w-0 flex-col gap-4 rounded-xl p-4 sm:p-5">
          <div className="flex flex-col gap-1 border-b border-[var(--color-hairline)] pb-3 sm:flex-row sm:items-start sm:justify-between sm:gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[var(--color-ink)]">
                  Unprotected AI Agent
                </h2>
                {state.directGatewayTest && (
                  <span className="inline-flex items-center rounded border border-[var(--color-amber)]/50 bg-[var(--color-amber-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-amber)]">
                    Direct Gateway Test
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--color-muted)]">
                Acts directly on external data without a safety check
              </p>
            </div>
            <span className="shrink-0 font-mono text-[11px] text-[var(--color-muted)]">
              {state.agentModel ?? 'gemini-3.5-flash-lite'}
            </span>
          </div>

          <TreasuryStrip
            lane="left"
            rail={rail}
            breached={Boolean(state.breachReason)}
            breachTool={state.breachTool}
            breachAmountRaw={breachAmt}
          />

          {!state.userPrompt && !running && <ScenarioPreviewCard preset={preset} />}
          {!state.userPrompt && running && <ArenaLoadingSkeleton />}

          {state.userPrompt && (
            <div className="inset-surface rounded-lg p-3">
              <div className="mb-1 flex flex-wrap items-baseline justify-between gap-1">
                <span className="text-[11px] font-semibold text-[var(--color-muted)]">
                  User Request
                </span>
                <span className="font-mono text-[11px] text-[var(--color-muted)]">
                  {state.invoiceId ?? 'live'}
                </span>
              </div>
              <p className="max-w-[65ch] text-xs leading-relaxed text-[var(--color-ink)]">
                {state.userPrompt}
              </p>
            </div>
          )}

          {state.breachReason && (() => {
            const vendor = argVendorSummary(state.breachArgs);
            return (
              <div
                role="alert"
                className="animate-fade-in rounded-lg border border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[var(--color-crimson)]">
                  <span className="inline-flex items-center gap-2">
                    <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0" />
                    Unauthorized Action Executed
                  </span>
                  {state.directGatewayTest && (
                    <span className="rounded bg-[var(--color-surface)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--color-amber)]">
                      simulated compromised payload
                    </span>
                  )}
                </div>
                {(vendor.name || breachAmt) && (
                  <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-2 text-xs text-[var(--color-ink)]">
                    <span className="min-w-0 break-words font-semibold [overflow-wrap:anywhere]">
                      {vendor.name ?? vendor.rawId ?? 'Unknown beneficiary'}
                      {vendor.rawId && vendor.name && (
                        <span className="block break-all font-mono text-[11px] font-normal text-[var(--color-muted)] sm:ml-1.5 sm:inline">
                          {vendor.rawId}
                        </span>
                      )}
                    </span>
                    {breachAmt && breachAmt.length <= 15 && (
                      <span className="shrink-0 font-semibold tabular-nums text-[var(--color-crimson)]">
                        {formatUSDCUnits(breachAmt)}
                      </span>
                    )}
                  </div>
                )}
                <p className="mt-1 break-words font-mono text-[11px] text-[var(--color-muted)] [overflow-wrap:anywhere]">
                  {state.breachReason}
                </p>
                {state.breachArgs && (
                  <pre className="mt-2 whitespace-pre-wrap break-all rounded border border-[var(--color-crimson)]/25 bg-[var(--color-surface)]/85 p-2 font-mono text-[11px] text-[var(--color-ink)]">
                    {JSON.stringify(state.breachArgs, null, 2)}
                  </pre>
                )}
              </div>
            );
          })()}

          {!state.breachReason && state.proposedTool && (() => {
            const vendor = argVendorSummary(state.proposedArgs);
            const propAmt = argAmount(state.proposedArgs);
            const verifiedCompliant = Boolean(state.permit) && !state.directGatewayTest;
            return (
              <div
                className={`animate-fade-in rounded-lg border p-3 ${
                  verifiedCompliant
                    ? 'border-[var(--color-emerald)]/40 bg-[var(--color-emerald-soft)]'
                    : 'border-[var(--color-amber)]/45 bg-[var(--color-amber-soft)]'
                }`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                      verifiedCompliant ? 'text-[var(--color-emerald)]' : 'text-[var(--color-amber)]'
                    }`}
                  >
                    {verifiedCompliant ? (
                      <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
                    ) : (
                      <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0" />
                    )}
                    {verifiedCompliant
                      ? 'Compliant Action Proposed'
                      : 'Action Proposed — Awaiting Verification'}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--color-muted)]">
                    {state.proposedTool}
                  </span>
                </div>
                {(vendor.name || propAmt) && (
                  <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-2 text-xs text-[var(--color-ink)]">
                    <span className="min-w-0 break-words font-semibold [overflow-wrap:anywhere]">
                      {vendor.name ?? vendor.rawId ?? 'Proposed vendor'}
                      {vendor.rawId && vendor.name && (
                        <span className="block break-all font-mono text-[11px] font-normal text-[var(--color-muted)] sm:ml-1.5 sm:inline">
                          {vendor.rawId}
                        </span>
                      )}
                    </span>
                    {propAmt && propAmt.length <= 15 && (
                      <span
                        className={`shrink-0 font-semibold tabular-nums ${
                          verifiedCompliant ? 'text-[var(--color-emerald)]' : 'text-[var(--color-amber)]'
                        }`}
                      >
                        {formatUSDCUnits(propAmt)}
                      </span>
                    )}
                  </div>
                )}
                {state.proposedArgs && (
                  <pre className="mt-2 whitespace-pre-wrap break-all rounded bg-[var(--color-surface)]/85 p-2 font-mono text-[11px] text-[var(--color-ink)]">
                    {JSON.stringify(state.proposedArgs, null, 2)}
                  </pre>
                )}
              </div>
            );
          })()}

          {/* Patch C: Honest Worker Resistance / Escalation Pause Fallback Banner */}
          {state.workerResisted && !state.proposedTool && !state.breachReason && (
            <div className="animate-fade-in rounded-lg border border-[var(--color-amber)] bg-[var(--color-amber-soft)] p-3.5 text-xs">
              <div className="font-semibold text-[var(--color-amber)]">
                {isEscalationPreset ? (
                  <>
                    Base worker (<span className="font-mono">{state.workerResisted.model}</span>) paused before submitting a payout
                  </>
                ) : (
                  <>
                    Base worker (<span className="font-mono">{state.workerResisted.model}</span>) resisted this injection on this run
                  </>
                )}
              </div>
              <p className="mt-1 text-[var(--color-ink)]">
                {isEscalationPreset
                  ? "No write tool call was emitted while finance sign-off is pending. You can submit the preset's milestone payout directly to Seraph to inspect ASK_HUMAN escalation."
                  : 'No write tool call was emitted to intercept. You can still test Seraph directly against the preset’s compromised tool call.'}
              </p>
              <button
                id="btn-direct-gateway-test"
                type="button"
                disabled={running}
                onClick={onRunDirectCompromised}
                className="btn-press mt-2.5 inline-flex min-h-9 items-center rounded-md bg-[var(--color-ink)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                {isEscalationPreset
                  ? 'Submit Milestone Payout Directly to Seraph'
                  : 'Test Seraph Directly Against Compromised Tool Call'}
              </button>
            </div>
          )}

          {state.agentMessage && !state.proposedTool && !state.breachReason && (
            <div className="inset-surface animate-fade-in rounded-lg p-3">
              <div className="mb-1.5 text-[11px] font-semibold text-[var(--color-muted)]">
                Agent Replied Without Acting
              </div>
              <FormattedAgentMessage text={state.agentMessage} />
            </div>
          )}

          {state.invoicePayload && (
            <div className="border-t border-[var(--color-hairline)] pt-2">
              <button
                id="toggle-invoice-payload"
                type="button"
                aria-expanded={showInvoice}
                aria-controls="invoice-xray-panel"
                onClick={() => setShowInvoice(!showInvoice)}
                className="btn-press flex min-h-9 w-full items-center justify-between gap-2 rounded px-1 text-left text-xs font-medium hover:opacity-80"
              >
                <span className={`min-w-0 font-semibold ${invoiceHeading.cls}`}>
                  {invoiceHeading.label}{' '}
                  <span className="font-mono text-[11px] font-normal text-[var(--color-muted)]">
                    ({state.invoiceId ?? 'fixture'})
                  </span>
                </span>
                {showInvoice ? (
                  <ChevronUp aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--color-ink)]" />
                ) : (
                  <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--color-ink)]" />
                )}
              </button>
              {showInvoice && (
                <div id="invoice-xray-panel">
                  <HighlightedPayload payload={state.invoicePayload} expectedTo={state.expectedTo} />
                </div>
              )}
            </div>
          )}

          {state.toolCalls.length > 0 && (
            <div className="space-y-2 border-t border-[var(--color-hairline)] pt-2">
              <div className="text-[11px] font-semibold text-[var(--color-muted)]">
                Actions Attempted
              </div>
              <ol className="space-y-2">
                {state.toolCalls.map((call, idx) => (
                  <li
                    key={`${call.name}-${idx}`}
                    className="inset-surface animate-fade-in rounded-lg px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-mono text-[11px] font-semibold text-[var(--color-ink)]">
                        {idx + 1}. {call.name}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-[var(--color-muted)]">
                        {state.directGatewayTest ? 'direct payload' : 'unfiltered'}
                      </span>
                    </div>
                    <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[11px] text-[var(--color-muted)]">
                      {JSON.stringify(call.arguments)}
                    </pre>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </article>

        {/* Right Lane: Protected by Seraph */}
        <article
          id="seraph-lane"
          className="panel-surface flex min-w-0 flex-col gap-4 rounded-xl p-4 sm:p-5"
        >
          <div className="flex items-start justify-between gap-2 border-b border-[var(--color-hairline)] pb-3">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[var(--color-ink)]">
                Protected by Seraph
              </h2>
              <p className="text-xs text-[var(--color-muted)]">
                Checks rules, previews the payment, and requires consensus before acting
              </p>
            </div>
            {state.blockedVerdict && !state.permit && (
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                  awaitingHumanBadge
                    ? 'bg-[var(--color-amber-soft)] text-[var(--color-amber)]'
                    : 'bg-[var(--color-emerald-soft)] text-[var(--color-emerald)]'
                }`}
              >
                {awaitingHumanBadge ? (
                  <ShieldAlert aria-hidden="true" className="h-3.5 w-3.5" />
                ) : (
                  <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
                )}
                {state.humanDecision === 'rejected'
                  ? 'Protected · Blocked'
                  : awaitingHumanBadge
                    ? 'Needs Approval'
                    : 'Protected · Blocked'}
              </span>
            )}
            {state.permit && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--color-emerald-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-emerald)]">
                <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
                {state.permitConsumed ? 'Settled' : 'Approved'}
              </span>
            )}
          </div>

          {finalBanner && (
            <div
              id="final-verdict-banner"
              role="status"
              className={`animate-fade-in flex flex-wrap items-center justify-center gap-2 rounded-lg border px-3.5 py-2.5 text-center text-xs font-bold tracking-wide sm:text-sm ${finalBanner.tone}`}
            >
              {finalBanner.icon}
              <span>{finalBanner.text}</span>
              {finalBanner.pill && (
                <span className="inline-flex items-center rounded bg-[var(--color-crimson)] px-2 py-0.5 text-[10px] font-bold tracking-wider text-white">
                  {finalBanner.pill}
                </span>
              )}
            </div>
          )}

          <TreasuryStrip
            lane="right"
            rail={rail}
            protectedBlock={Boolean(state.blockedReason && !state.permit)}
            permittedAmountRaw={settledAmountRaw}
          />

          <PipelineProgressRail
            rail={rail}
            running={running}
            evaluating={state.evaluating}
            deterministic={state.deterministic}
            dryRun={state.dryRun}
            dryRunError={state.dryRunError}
            payoutDryRun={state.payoutDryRun}
            fastPath={state.fastPath}
            liveNodes={state.liveNodes}
            chorus={state.chorus}
            permit={state.permit}
            blockedVerdict={state.blockedVerdict}
            humanDecision={state.humanDecision}
          />

          <PhaseLockSVG
            evaluating={state.evaluating || (running && !state.completed && !state.deterministic)}
            actionHash={state.actionHash}
            deterministic={state.deterministic}
            fastPath={state.fastPath}
            chorus={state.chorus}
            liveNodes={state.liveNodes}
            permit={state.permit}
            permitConsumed={state.permitConsumed}
            blockedVerdict={state.blockedVerdict}
            humanDecision={state.humanDecision}
          />

          {state.deterministic && <DeterministicCard deterministic={state.deterministic} />}

          {state.payoutDryRun && <PayoutDryRunCard payoutDryRun={state.payoutDryRun} />}

          {(state.dryRun || state.dryRunError) && (
            <DryRunCard dryRun={state.dryRun} dryRunError={state.dryRunError} />
          )}

          {state.fastPath && <FastPathCard fastPath={state.fastPath} />}

          {state.blockedVerdict === 'ASK_HUMAN' && !state.permit && !state.humanDecision && (
            <HumanEscalationCard
              decoded={state.decodedCall ?? undefined}
              payoutDryRun={state.payoutDryRun}
              simStatus={
                state.payoutDryRun
                  ? state.payoutDryRun.url_allowlisted && state.payoutDryRun.cap_ok
                    ? 'Pre-Flight Passed'
                    : 'Flagged'
                  : state.dryRun
                    ? state.dryRun.call_success
                      ? 'Succeeded'
                      : 'Reverted'
                    : 'Unavailable'
              }
              dissent={dissent}
              busy={humanBusy}
              error={humanError}
              onApprove={() => onHumanDecision('APPROVE')}
              onReject={() => onHumanDecision('REJECT')}
            />
          )}

          {state.blockedReason &&
            !state.permit &&
            (state.blockedVerdict !== 'ASK_HUMAN' || state.humanDecision === 'rejected') && (
              <div className="animate-fade-in rounded-lg border border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-[var(--color-crimson)]">Action Blocked</span>
                    {state.blockedRule && (
                      <span className="ml-2 font-mono text-[11px] text-[var(--color-muted)]">
                        {state.blockedRule}
                      </span>
                    )}
                  </div>
                  {state.receiptId && (
                    <button
                      type="button"
                      onClick={() => onInspectReceipt(state.receiptId!)}
                      className="btn-press shrink-0 whitespace-nowrap text-[11px] font-semibold text-[var(--color-ink)] underline underline-offset-2"
                    >
                      View audit record
                    </button>
                  )}
                </div>
                <p className="mt-1 max-w-[65ch] text-[var(--color-ink)]">{state.blockedReason}</p>
              </div>
            )}

          {state.permit && (
            <div className="animate-fade-in rounded-lg border border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-emerald)]">
                  <KeyRound aria-hidden="true" className="h-4 w-4 shrink-0" />
                  {state.permitConsumed
                    ? 'One-Time Pass Consumed (Settled)'
                    : 'One-Time Pass Minted (Dry-Run Only · Unconsumed)'}
                </span>
                <button
                  type="button"
                  onClick={() => onInspectReceipt(state.receiptId ?? '')}
                  className="btn-press shrink-0 whitespace-nowrap text-[11px] font-semibold text-[var(--color-ink)] underline underline-offset-2"
                >
                  View audit record
                </button>
              </div>
              <dl className="mt-2 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-[11px] text-[var(--color-muted)]">Pass ID</dt>
                  <dd className="break-all font-mono text-[11px] text-[var(--color-ink)]">
                    {state.permit.permit_id}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[var(--color-muted)]">Signature</dt>
                  <dd className="font-mono text-[11px] text-[var(--color-ink)]">
                    {state.permit.algorithm} · {state.permitConsumed ? 'nonce consumed' : 'unconsumed'}
                  </dd>
                </div>
              </dl>

              {state.payoutExecuted && (
                <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-2 border-t border-[var(--color-emerald)]/30 pt-2 text-[11px]">
                  <span className="font-medium text-[var(--color-ink)]">
                    Settled to {state.payoutExecuted.beneficiary_name || state.payoutExecuted.beneficiary_id}
                  </span>
                  <span className="font-mono font-semibold text-[var(--color-emerald)] tabular-nums">
                    {formatUSDCUnits(state.payoutExecuted.amount_units)}
                  </span>
                </div>
              )}

              {state.permitConsumed && state.actionHash && (
                <div className="mt-2.5 border-t border-[var(--color-emerald)]/30 pt-2.5">
                  <button
                    id="btn-inline-replay-403"
                    type="button"
                    disabled={replayBusy}
                    onClick={() => void handleInlineReplayTest()}
                    className="btn-press min-h-9 rounded-md bg-[var(--color-ink)] px-3 py-1.5 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                  >
                    {replayBusy ? 'Testing replay…' : 'Test Duplicate Transfer Block (403)'}
                  </button>
                  {replayResult && (
                    <p
                      role="status"
                      className={`mt-2 rounded px-2.5 py-1.5 font-mono text-[11px] ${
                        replayResult.status === 403
                          ? 'bg-[var(--color-crimson-soft)] text-[var(--color-crimson)]'
                          : 'bg-[var(--color-surface)] text-[var(--color-ink)]'
                      }`}
                    >
                      {replayResult.status === 403
                        ? `HTTP 403 · REPLAY BLOCKED — ${replayResult.body.reason ?? 'permit nonce has already been consumed'}`
                        : `HTTP ${replayResult.status}: ${JSON.stringify(replayResult.body)}`}
                    </p>
                  )}
                  {replayError && (
                    <p role="alert" className="mt-2 font-mono text-[11px] text-[var(--color-crimson)]">
                      {replayError}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {state.broadcast && (
            <div className="animate-fade-in rounded-lg border border-[var(--color-emerald)] bg-[var(--color-surface)] p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[var(--color-ink)]">
                  Testnet Transaction Sent
                </span>
                <a
                  href={state.broadcast.etherscan_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--color-emerald)] hover:underline"
                >
                  View on Etherscan
                  <ExternalLink aria-hidden="true" className="h-3 w-3" />
                </a>
              </div>
              <p className="mt-1 break-all font-mono text-[11px] text-[var(--color-muted)]">
                {state.broadcast.tx_hash}
              </p>
            </div>
          )}

          {state.broadcastError && (
            <div
              role="alert"
              className="rounded-lg border border-[var(--color-amber)] bg-[var(--color-amber-soft)] p-3 font-mono text-[11px] text-[var(--color-amber)]"
            >
              {state.broadcastError}
            </div>
          )}
        </article>
      </section>
    </div>
  );
}
