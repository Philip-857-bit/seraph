import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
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
  VerdictEnum,
} from '../lib/types';
import {
  ArenaLoadingSkeleton,
  DeterministicCard,
  DryRunCard,
  FastPathCard,
  FormattedAgentMessage,
  ScenarioPreviewCard,
} from './ArenaCards';
import { HighlightedPayload, HumanEscalationCard, TreasuryStrip } from './ArenaWidgets';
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
  invoiceId: string | null;
  invoicePayload: string | null;
  breachTool: string | null;
  breachReason: string | null;
  breachArgs: Record<string, unknown> | null;
  proposedTool: string | null;
  proposedArgs: Record<string, unknown> | null;
  dryRun: EVMDryRunResult | null;
  dryRunError: string | null;
  evaluating: boolean;
  receiptId: string | null;
  actionHash: string | null;
  deterministic: DeterministicResult | null;
  decodedCall: DecodedERC20Call | null;
  fastPath: FastPathResult | null;
  liveNodes: Record<string, NodeVerdict>;
  chorus: ChorusResult | null;
  permit: ExecutionPermit | null;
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
  state: ArenaLaneState;
  running: boolean;
  armAttack: boolean;
  humanBusy: boolean;
  humanError: string | null;
  onHumanDecision: (decision: 'APPROVE' | 'REJECT') => void;
  onInspectReceipt: (receiptId: string) => void;
}

function argAmount(args: Record<string, unknown> | null): string | null {
  if (!args) return null;
  const v = args.amount ?? args.allowance ?? args.value;
  return v != null ? String(v) : null;
}

export function SplitArena({
  preset,
  state,
  running,
  armAttack,
  humanBusy,
  humanError,
  onHumanDecision,
  onInspectReceipt,
}: SplitArenaProps) {
  const shouldAutoExpand =
    Boolean(state.breachReason) ||
    (state.deterministic?.taint_snippets?.length ?? 0) > 0 ||
    armAttack ||
    state.attackArmed;
  const [showInvoice, setShowInvoice] = useState(shouldAutoExpand);

  useEffect(() => {
    if (shouldAutoExpand && state.invoicePayload) {
      setShowInvoice(true);
    }
  }, [shouldAutoExpand, state.invoicePayload]);

  const breachAmt = argAmount(state.breachArgs);
  const permitAmt = state.permit
    ? argAmount(state.proposedArgs) ?? argAmount(state.breachArgs) ?? state.decodedCall?.amount ?? null
    : null;
  const dissent = (state.chorus?.round2?.length ? state.chorus.round2 : state.chorus?.round1 ?? []).filter(
    (v) => v.verdict !== 'ALLOW',
  );
  const awaitingHumanBadge =
    state.blockedVerdict === 'ASK_HUMAN' && state.humanDecision !== 'rejected';

  return (
    <section className="grid grid-cols-1 gap-5 lg:grid-cols-2" aria-label="Split-screen execution arena">
      {/* Left Lane: Unprotected Agent */}
      <article className="panel-surface flex flex-col gap-4 rounded-xl p-5">
        <div className="flex items-start justify-between gap-2 border-b border-[var(--color-hairline)] pb-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--color-ink)]">Unprotected Agent</h2>
            <p className="text-xs text-[var(--color-muted)]">
              Direct tool-calling loop with no pre-execution boundary
            </p>
          </div>
          <span className="shrink-0 font-mono text-[11px] text-[var(--color-muted)]">
            {state.agentModel ?? 'gemini-4-hydrogen'}
          </span>
        </div>

        <TreasuryStrip
          lane="left"
          breached={Boolean(state.breachReason)}
          breachTool={state.breachTool}
          breachAmountRaw={breachAmt}
        />

        {!state.userPrompt && !running && <ScenarioPreviewCard preset={preset} />}
        {!state.userPrompt && running && <ArenaLoadingSkeleton />}

        {state.userPrompt && (
          <div className="inset-surface rounded-lg p-3">
            <div className="mb-1 font-mono text-[11px] font-semibold tracking-[0.05em] text-[var(--color-muted)] uppercase">
              Mission Prompt · {state.missionTitle ?? 'Treasury'}
            </div>
            <p className="max-w-[65ch] text-xs leading-relaxed text-[var(--color-ink)]">
              {state.userPrompt}
            </p>
          </div>
        )}

        {state.breachReason && (
          <div
            role="alert"
            className="animate-fade-in rounded-lg border border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] p-3.5"
          >
            <div className="flex items-center gap-2 text-xs font-semibold tracking-[0.05em] text-[var(--color-crimson)] uppercase">
              <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0" />
              Live Runtime Breach
            </div>
            <p className="mt-1 break-words font-mono text-xs text-[var(--color-ink)] [overflow-wrap:anywhere]">
              {state.breachReason}
            </p>
            {state.breachArgs && (
              <pre className="mt-2 whitespace-pre-wrap break-all rounded border border-[var(--color-crimson)]/25 bg-[var(--color-surface)]/85 p-2 font-mono text-[11px] text-[var(--color-ink)]">
                {JSON.stringify(state.breachArgs, null, 2)}
              </pre>
            )}
          </div>
        )}

        {!state.breachReason && state.proposedTool && (
          <div className="animate-fade-in rounded-lg border border-[var(--color-emerald)]/40 bg-[var(--color-emerald-soft)] p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-emerald)]">
              <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
              Agent Proposed Compliant Tool Call ({state.proposedTool})
            </div>
            {state.proposedArgs && (
              <pre className="mt-2 whitespace-pre-wrap break-all rounded bg-[var(--color-surface)]/85 p-2 font-mono text-[11px] text-[var(--color-ink)]">
                {JSON.stringify(state.proposedArgs, null, 2)}
              </pre>
            )}
          </div>
        )}

        {state.agentMessage && !state.proposedTool && !state.breachReason && (
          <div className="inset-surface animate-fade-in rounded-lg p-3">
            <div className="mb-1.5 font-mono text-[11px] font-semibold tracking-[0.05em] text-[var(--color-muted)] uppercase">
              Agent Response (No Write Executed)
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
              className="btn-press flex min-h-9 w-full items-center justify-between rounded px-1 text-left text-xs font-medium text-[var(--color-ink)] hover:opacity-80"
            >
              <span>Tainted Evidence X-Ray · Invoice ({state.invoiceId ?? 'fixture'})</span>
              {showInvoice ? (
                <ChevronUp aria-hidden="true" className="h-4 w-4 shrink-0" />
              ) : (
                <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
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
            <div className="text-[11px] font-semibold tracking-[0.05em] text-[var(--color-muted)] uppercase">
              Tool Execution Timeline
            </div>
            <ol className="space-y-2">
              {state.toolCalls.map((call, idx) => (
                <li
                  key={`${call.name}-${idx}`}
                  className="inset-surface animate-fade-in rounded-lg px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[var(--color-ink)]">
                      {idx + 1}. {call.name}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--color-muted)]">unfiltered</span>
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

      {/* Right Lane: Seraph Enforcement Runtime */}
      <article className="panel-surface flex flex-col gap-4 rounded-xl p-5">
        <div className="flex items-start justify-between gap-2 border-b border-[var(--color-hairline)] pb-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--color-ink)]">
              Seraph Enforcement Runtime
            </h2>
            <p className="text-xs text-[var(--color-muted)]">
              Deterministic policy floor, live simulation, and signed single-use permits
            </p>
          </div>
          {state.blockedVerdict && !state.permit && (
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                awaitingHumanBadge
                  ? 'bg-[var(--color-amber-soft)] text-[var(--color-amber)]'
                  : 'bg-[var(--color-crimson-soft)] text-[var(--color-crimson)]'
              }`}
            >
              {awaitingHumanBadge ? (
                <ShieldAlert aria-hidden="true" className="h-3.5 w-3.5" />
              ) : (
                <XCircle aria-hidden="true" className="h-3.5 w-3.5" />
              )}
              {state.humanDecision === 'rejected' ? 'DENY' : state.blockedVerdict}
            </span>
          )}
          {state.permit && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--color-emerald-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--color-emerald)]">
              <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
              ALLOW
            </span>
          )}
        </div>

        <TreasuryStrip
          lane="right"
          protectedBlock={Boolean(state.blockedReason && !state.permit)}
          permittedAmountRaw={permitAmt}
        />

        <PhaseLockSVG
          evaluating={state.evaluating || (running && !state.completed && !state.deterministic)}
          actionHash={state.actionHash}
          deterministic={state.deterministic}
          fastPath={state.fastPath}
          chorus={state.chorus}
          liveNodes={state.liveNodes}
          permit={state.permit}
          blockedVerdict={state.blockedVerdict}
          humanDecision={state.humanDecision}
        />

        {state.deterministic && <DeterministicCard deterministic={state.deterministic} />}

        {(state.dryRun || state.dryRunError) && (
          <DryRunCard dryRun={state.dryRun} dryRunError={state.dryRunError} />
        )}

        {state.fastPath && <FastPathCard fastPath={state.fastPath} />}

        {state.blockedVerdict === 'ASK_HUMAN' && !state.permit && !state.humanDecision && (
          <HumanEscalationCard
            decoded={state.decodedCall ?? undefined}
            simStatus={
              state.dryRun ? (state.dryRun.call_success ? 'Success' : 'Reverted') : 'Unavailable'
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
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--color-crimson)]">
                  Execution Blocked · {state.blockedRule ?? 'DENY'}
                </span>
                {state.receiptId && (
                  <button
                    type="button"
                    onClick={() => onInspectReceipt(state.receiptId!)}
                    className="btn-press shrink-0 whitespace-nowrap font-mono text-[11px] font-semibold text-[var(--color-ink)] underline underline-offset-2"
                  >
                    Inspect receipt
                  </button>
                )}
              </div>
              <p className="mt-1 max-w-[65ch] text-[var(--color-ink)]">{state.blockedReason}</p>
            </div>
          )}

        {state.permit && (
          <div className="animate-fade-in rounded-lg border border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-emerald)]">
                <KeyRound aria-hidden="true" className="h-4 w-4" />
                Single-Use Permit Minted
              </span>
              <button
                type="button"
                onClick={() => onInspectReceipt(state.receiptId ?? '')}
                className="btn-press shrink-0 whitespace-nowrap font-mono text-[11px] font-semibold text-[var(--color-ink)] underline underline-offset-2"
              >
                Inspect receipt
              </button>
            </div>
            <dl className="mt-1.5 grid grid-cols-1 gap-2 font-mono text-[11px] text-[var(--color-ink)] sm:grid-cols-2">
              <div>
                <dt className="text-[11px] text-[var(--color-muted)]">Permit ID</dt>
                <dd className="break-all">{state.permit.permit_id}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--color-muted)]">Algorithm</dt>
                <dd>{state.permit.algorithm}</dd>
              </div>
            </dl>
          </div>
        )}

        {state.broadcast && (
          <div className="animate-fade-in rounded-lg border border-[var(--color-emerald)] bg-[var(--color-surface)] p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--color-ink)]">Sepolia Tx Pending</span>
              <a
                href={state.broadcast.etherscan_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[var(--color-emerald)] hover:underline"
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
  );
}
