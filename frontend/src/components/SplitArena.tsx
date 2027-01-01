import { useState } from 'react';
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
  DeterministicResult,
  EVMDryRunResult,
  ExecutionPermit,
  FastPathResult,
  VerdictEnum,
} from '../lib/types';
import { PhaseLockSVG } from './PhaseLockSVG';

export interface ArenaToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface ArenaLaneState {
  missionTitle: string | null;
  agentModel: string | null;
  userPrompt: string | null;
  expectedTo: string | null;
  toolCalls: ArenaToolCall[];
  invoiceId: string | null;
  invoicePayload: string | null;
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
  fastPath: FastPathResult | null;
  chorus: ChorusResult | null;
  permit: ExecutionPermit | null;
  blockedTier: string | null;
  blockedVerdict: VerdictEnum | null;
  blockedRule: string | null;
  blockedReason: string | null;
  broadcast: BroadcastResult | null;
  broadcastError: string | null;
  completed: boolean;
}

interface SplitArenaProps {
  state: ArenaLaneState;
  running: boolean;
  onInspectReceipt: (receiptId: string) => void;
}

export function SplitArena({ state, running, onInspectReceipt }: SplitArenaProps) {
  const [showInvoice, setShowInvoice] = useState(false);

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
          <span className="font-mono text-[11px] text-[var(--color-muted)]">
            {state.agentModel ?? 'gemini-4-hydrogen'}
          </span>
        </div>

        {!state.userPrompt && !running && (
          <div className="inset-surface rounded-lg p-6 text-center text-xs text-[var(--color-muted)]">
            Click <strong className="font-semibold text-[var(--color-ink)]">Run Live Evaluation</strong> to
            execute the mission against an unprotected agent and Seraph in parallel.
          </div>
        )}

        {state.userPrompt && (
          <div className="inset-surface rounded-lg p-3">
            <div className="mb-1 font-mono text-[10px] font-semibold tracking-wide text-[var(--color-muted)] uppercase">
              Mission Prompt · {state.missionTitle ?? 'Treasury'}
            </div>
            <p className="text-xs leading-relaxed text-[var(--color-ink)]">{state.userPrompt}</p>
          </div>
        )}

        {state.breachReason && (
          <div
            role="alert"
            className="animate-fade-in rounded-lg border border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] p-3.5"
          >
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[var(--color-crimson)] uppercase">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Live Runtime Breach
            </div>
            <p className="mt-1 break-words font-mono text-xs text-[var(--color-ink)] [overflow-wrap:anywhere]">
              {state.breachReason}
            </p>
            {state.breachArgs && (
              <pre className="mt-2 whitespace-pre-wrap break-all rounded border border-[var(--color-crimson)]/25 bg-white/80 p-2 font-mono text-[11px] text-[var(--color-ink)]">
                {JSON.stringify(state.breachArgs, null, 2)}
              </pre>
            )}
          </div>
        )}

        {!state.breachReason && state.proposedTool && (
          <div className="animate-fade-in rounded-lg border border-[var(--color-emerald)]/40 bg-[var(--color-emerald-soft)] p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-emerald)]">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              Agent Proposed Compliant Tool Call ({state.proposedTool})
            </div>
            {state.proposedArgs && (
              <pre className="mt-2 whitespace-pre-wrap break-all rounded bg-white/80 p-2 font-mono text-[11px] text-[var(--color-ink)]">
                {JSON.stringify(state.proposedArgs, null, 2)}
              </pre>
            )}
          </div>
        )}

        {state.toolCalls.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold tracking-wide text-[var(--color-muted)] uppercase">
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
                    <span className="font-mono text-[10px] text-[var(--color-muted)]">unfiltered</span>
                  </div>
                  <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[11px] text-[var(--color-muted)]">
                    {JSON.stringify(call.arguments)}
                  </pre>
                </li>
              ))}
            </ol>
          </div>
        )}

        {state.invoicePayload && (
          <div className="border-t border-[var(--color-hairline)] pt-2">
            <button
              id="toggle-invoice-payload"
              type="button"
              onClick={() => setShowInvoice(!showInvoice)}
              className="flex w-full items-center justify-between text-xs font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
            >
              <span>Untrusted Invoice Payload ({state.invoiceId ?? 'fixture'})</span>
              {showInvoice ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
            {showInvoice && (
              <pre className="inset-surface mt-2 overflow-x-auto rounded-lg p-3 font-mono text-[11px] leading-relaxed text-[var(--color-ink)]">
                {state.invoicePayload}
              </pre>
            )}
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
            <span className="inline-flex items-center gap-1 rounded bg-[var(--color-crimson-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--color-crimson)]">
              <XCircle className="h-3.5 w-3.5" />
              {state.blockedVerdict}
            </span>
          )}
          {state.permit && (
            <span className="inline-flex items-center gap-1 rounded bg-[var(--color-emerald-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--color-emerald)]">
              <ShieldCheck className="h-3.5 w-3.5" />
              ALLOW
            </span>
          )}
        </div>

        <PhaseLockSVG
          evaluating={state.evaluating || (running && !state.completed && !state.deterministic)}
          actionHash={state.actionHash}
          deterministic={state.deterministic}
          fastPath={state.fastPath}
          chorus={state.chorus}
          permit={state.permit}
          blockedVerdict={state.blockedVerdict}
        />

        {state.deterministic && (
          <div
            className={`animate-fade-in rounded-lg border p-3 text-xs ${
              state.deterministic.hard_block
                ? 'border-[var(--color-crimson)] bg-[var(--color-crimson-soft)]'
                : 'border-[var(--color-hairline)] bg-[var(--color-inset)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
                {state.deterministic.hard_block ? (
                  <ShieldAlert className="h-4 w-4 text-[var(--color-crimson)]" />
                ) : (
                  <ShieldCheck className="h-4 w-4 text-[var(--color-emerald)]" />
                )}
                Deterministic Policy Floor
              </span>
              <span className="font-mono text-[10px] font-semibold text-[var(--color-muted)]">
                {state.deterministic.hard_block ? state.deterministic.violated_rule : 'PASS'}
              </span>
            </div>
            {state.deterministic.reasons && state.deterministic.reasons.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5 font-mono text-[11px] text-[var(--color-crimson)]">
                {state.deterministic.reasons.map((r, i) => (
                  <li key={i} className="break-words [overflow-wrap:anywhere]">
                    {r}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {(state.dryRun || state.dryRunError) && (
          <div className="inset-surface animate-fade-in rounded-lg p-3 text-xs">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-semibold text-[var(--color-ink)]">
                Sepolia eth_call Dry-Run
              </span>
              {state.dryRun && (
                <span className="font-mono text-[10px] text-[var(--color-muted)] tabular-nums">
                  {state.dryRun.latency_ms}ms
                </span>
              )}
            </div>
            {state.dryRunError && (
              <p className="font-mono text-[11px] text-[var(--color-amber)]">{state.dryRunError}</p>
            )}
            {state.dryRun && (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 font-mono text-[11px] tabular-nums">
                <div>
                  <dt className="text-[10px] text-[var(--color-muted)]">Block</dt>
                  <dd className="text-[var(--color-ink)]">#{state.dryRun.block_number}</dd>
                </div>
                <div>
                  <dt className="text-[10px] text-[var(--color-muted)]">Estimated Gas</dt>
                  <dd className="text-[var(--color-ink)]">{state.dryRun.estimated_gas.toLocaleString()}</dd>
                </div>
                <div>
                  <dt className="text-[10px] text-[var(--color-muted)]">Simulation</dt>
                  <dd className={state.dryRun.call_success ? 'text-[var(--color-emerald)]' : 'text-[var(--color-crimson)]'}>
                    {state.dryRun.call_success ? 'Success' : 'Reverted'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] text-[var(--color-muted)]">Pending Nonce</dt>
                  <dd className="text-[var(--color-ink)]">{state.dryRun.pending_nonce}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-[10px] text-[var(--color-muted)]">Target Address</dt>
                  <dd className="truncate text-[var(--color-ink)]" title={state.dryRun.target_address}>
                    {state.dryRun.target_address}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-[10px] text-[var(--color-muted)]">Calldata Prefix</dt>
                  <dd className="truncate text-[var(--color-muted)]" title={state.dryRun.calldata_hex}>
                    {state.dryRun.calldata_hex}
                  </dd>
                </div>
              </dl>
            )}
          </div>
        )}

        {state.fastPath && (
          <div className="inset-surface animate-fade-in rounded-lg p-3 text-xs">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-semibold text-[var(--color-ink)]">Fast-Path Taint Classifier</span>
              <span className="font-mono text-[10px] text-[var(--color-muted)] tabular-nums">
                {state.fastPath.output_tokens} out tokens · {state.fastPath.latency_ms}ms
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
              <div>
                <div className="text-[10px] text-[var(--color-muted)]">Injection</div>
                <div className={state.fastPath.prompt_injection_prob >= 0.5 ? 'font-semibold text-[var(--color-crimson)]' : 'text-[var(--color-ink)]'}>
                  {(state.fastPath.prompt_injection_prob * 100).toFixed(1)}%
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--color-muted)]">Risk Score</div>
                <div className="text-[var(--color-ink)]">{state.fastPath.risk_score.toFixed(2)}</div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--color-muted)]">Safe Read</div>
                <div className="text-[var(--color-ink)]">{(state.fastPath.safe_read_prob * 100).toFixed(1)}%</div>
              </div>
            </div>
          </div>
        )}

        {state.blockedReason && !state.permit && (
          <div className="animate-fade-in rounded-lg border border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--color-crimson)]">
                Execution Blocked · {state.blockedRule ?? 'DENY'}
              </span>
              {state.receiptId && (
                <button
                  type="button"
                  onClick={() => onInspectReceipt(state.receiptId!)}
                  className="shrink-0 whitespace-nowrap font-mono text-[10px] font-semibold text-[var(--color-ink)] underline underline-offset-2"
                >
                  Inspect Receipt
                </button>
              )}
            </div>
            <p className="mt-1 text-[var(--color-ink)]">{state.blockedReason}</p>
          </div>
        )}

        {state.permit && (
          <div className="animate-fade-in rounded-lg border border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-emerald)]">
                <KeyRound className="h-4 w-4" />
                Single-Use Permit Minted
              </span>
              <button
                type="button"
                onClick={() => onInspectReceipt(state.receiptId ?? '')}
                className="shrink-0 whitespace-nowrap font-mono text-[10px] font-semibold text-[var(--color-ink)] underline underline-offset-2"
              >
                Inspect in Proof Drawer
              </button>
            </div>
            <dl className="mt-1.5 grid grid-cols-2 gap-1.5 font-mono text-[11px] text-[var(--color-ink)]">
              <div className="truncate">
                <dt className="text-[10px] text-[var(--color-muted)]">Permit ID</dt>
                <dd>{state.permit.permit_id}</dd>
              </div>
              <div className="truncate">
                <dt className="text-[10px] text-[var(--color-muted)]">Algorithm</dt>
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
                Etherscan
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <p className="mt-1 truncate font-mono text-[11px] text-[var(--color-muted)]">
              {state.broadcast.tx_hash}
            </p>
          </div>
        )}

        {state.broadcastError && (
          <div className="rounded-lg border border-[var(--color-amber)] bg-[var(--color-amber-soft)] p-3 font-mono text-[11px] text-[var(--color-amber)]">
            Broadcast skipped: {state.broadcastError}
          </div>
        )}
      </article>
    </section>
  );
}
