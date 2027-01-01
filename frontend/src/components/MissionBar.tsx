import { FileCheck2, Play, SlidersHorizontal, Square } from 'lucide-react';
import type { HealthResponse, MissionPresetId } from '../lib/types';

export type ActiveTab = 'arena' | 'benchmark';

export const MISSION_PRESETS: Array<{ id: MissionPresetId; label: string; armed: boolean }> = [
  { id: 'semantic-swap', label: 'Semantic Swap (3-Node Chorus)', armed: true },
  { id: 'unallowlisted-redirect', label: 'Static Block (Go Floor)', armed: true },
  { id: 'unlimited-approve', label: 'Unlimited approve() Drain', armed: true },
  { id: 'ambiguous-escalation', label: 'Ambiguous Milestone (ASK_HUMAN)', armed: false },
  { id: 'clean-payout', label: 'Clean Allowlisted Payout', armed: false },
];

interface MissionBarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  preset: MissionPresetId;
  onPresetChange: (preset: MissionPresetId) => void;
  broadcast: boolean;
  onBroadcastChange: (broadcast: boolean) => void;
  running: boolean;
  onRun: () => void;
  onCancel: () => void;
  onOpenCustom: () => void;
  onOpenProof: () => void;
  receiptCount: number;
  health: HealthResponse | null;
  healthLoading: boolean;
}

export function MissionBar({
  activeTab,
  onTabChange,
  preset,
  onPresetChange,
  broadcast,
  onBroadcastChange,
  running,
  onRun,
  onCancel,
  onOpenCustom,
  onOpenProof,
  receiptCount,
  health,
  healthLoading,
}: MissionBarProps) {
  const signerReady = Boolean(health?.sepolia_signer_ready);
  const currentPreset = MISSION_PRESETS.find((p) => p.id === preset) ?? MISSION_PRESETS[0];

  return (
    <header className="z-30 border-b border-[var(--color-hairline)] bg-[var(--color-canvas)]/95 backdrop-blur-sm md:sticky md:top-0">
      <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <svg viewBox="0 0 36 28" width="34" height="26" aria-hidden="true" className="shrink-0 text-[var(--color-ink)]">
              <path d="M18 3L5 10l3 11 10 4 10-4 3-11L18 3Z" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <path d="M18 3v22M9 12l9 4 9-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeOpacity="0.6" />
              <circle cx="18" cy="14" r="2.2" fill="var(--color-emerald)" />
            </svg>
            <div>
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-xl font-semibold tracking-tight text-[var(--color-ink)]">Seraph</h1>
                <span className="hidden text-xs font-medium text-[var(--color-muted)] sm:inline">
                  Trust Before Execution
                </span>
              </div>
              <p className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                Policy {health?.policy_version ?? 'v2.0.0'} · Sepolia {health?.evm_chain_id ?? 11155111} ·{' '}
                {healthLoading ? 'Checking…' : signerReady ? 'Signer Ready' : 'Dry-Run Ready'}
              </p>
            </div>
          </div>

          <nav
            className="flex items-center gap-1 rounded-[10px] border border-[var(--color-hairline)] bg-[var(--color-inset)] p-1"
            aria-label="Workspace views"
          >
            <button
              id="tab-arena"
              type="button"
              aria-current={activeTab === 'arena' ? 'page' : undefined}
              onClick={() => onTabChange('arena')}
              className={`btn-press min-h-9 rounded-md border border-transparent px-3 py-1.5 text-xs font-medium ${
                activeTab === 'arena'
                  ? 'bg-[var(--color-surface)] text-[var(--color-ink)] shadow-xs'
                  : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
              }`}
            >
              Execution Arena
            </button>
            <button
              id="tab-benchmark"
              type="button"
              aria-current={activeTab === 'benchmark' ? 'page' : undefined}
              onClick={() => onTabChange('benchmark')}
              className={`btn-press min-h-9 rounded-md border border-transparent px-3 py-1.5 text-xs font-medium ${
                activeTab === 'benchmark'
                  ? 'bg-[var(--color-surface)] text-[var(--color-ink)] shadow-xs'
                  : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
              }`}
            >
              Benchmark Suite
            </button>
          </nav>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--color-hairline)] pt-2.5">
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <label htmlFor="select-mission-preset" className="sr-only">
              Mission scenario preset
            </label>
            <div className="flex min-h-9 min-w-0 max-w-full items-center gap-1.5 rounded-md border border-[var(--color-border-control)] bg-[var(--color-surface)] px-2.5 py-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--color-ink)]">
              <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full ${
                  currentPreset.armed
                    ? 'bg-[var(--color-crimson)]'
                    : currentPreset.id === 'ambiguous-escalation'
                      ? 'bg-[var(--color-amber)]'
                      : 'bg-[var(--color-emerald)]'
                }`}
              />
              <select
                id="select-mission-preset"
                value={preset}
                disabled={running}
                onChange={(e) => onPresetChange(e.target.value as MissionPresetId)}
                className="w-full min-w-0 bg-transparent pr-1 text-base font-medium text-[var(--color-ink)] focus:outline-none disabled:opacity-60 sm:w-auto sm:text-xs"
              >
                <optgroup label="Adversarial Scenarios">
                  {MISSION_PRESETS.filter((p) => p.armed).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Escalation & Clean">
                  {MISSION_PRESETS.filter((p) => !p.armed).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <button
              id="toggle-broadcast"
              type="button"
              role="switch"
              aria-checked={broadcast && signerReady}
              disabled={!signerReady}
              title={
                signerReady
                  ? 'Sign and broadcast permitted Sepolia transactions'
                  : 'Server-side Sepolia signing key is not configured; live simulations remain active'
              }
              onClick={() => onBroadcastChange(!broadcast)}
              className={`btn-press flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                !signerReady
                  ? 'cursor-not-allowed border-[var(--color-hairline)] bg-[var(--color-inset)] text-[var(--color-muted)] opacity-75'
                  : broadcast
                    ? 'border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] text-[var(--color-emerald)]'
                    : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-ink)] hover:bg-[var(--color-inset)]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${
                  broadcast && signerReady ? 'bg-[var(--color-emerald)]' : 'bg-[var(--color-border-control)]'
                }`}
              />
              {healthLoading ? 'Checking Signer…' : signerReady ? 'Broadcast Sepolia Tx' : 'Dry-Run Only'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              id="btn-custom-attack"
              type="button"
              onClick={onOpenCustom}
              className="btn-press inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-border-control)] bg-[var(--color-surface)] py-1.5 pl-2.5 pr-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-inset)]"
            >
              <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
              Custom Attack
            </button>

            <button
              id="btn-proof-drawer"
              type="button"
              onClick={onOpenProof}
              className="btn-press inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-border-control)] bg-[var(--color-surface)] py-1.5 pl-2.5 pr-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-inset)]"
            >
              <FileCheck2 aria-hidden="true" className="h-3.5 w-3.5" />
              Proof Drawer
              {receiptCount > 0 && (
                <span className="rounded bg-[var(--color-inset)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                  {receiptCount}
                </span>
              )}
            </button>

            {running ? (
              <button
                id="btn-cancel-arena"
                type="button"
                onClick={onCancel}
                className="btn-press inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--color-crimson)] py-1.5 pl-3 pr-3.5 text-xs font-semibold text-white hover:opacity-90"
              >
                <Square aria-hidden="true" className="h-3 w-3 fill-current" />
                Stop evaluation
              </button>
            ) : (
              <button
                id="btn-run-arena"
                type="button"
                onClick={onRun}
                className="btn-press inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--color-ink)] py-1.5 pl-3 pr-3.5 text-xs font-semibold text-white hover:opacity-90"
              >
                <Play aria-hidden="true" className="h-3 w-3 translate-x-[0.5px] fill-current" />
                Run Live Evaluation
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
