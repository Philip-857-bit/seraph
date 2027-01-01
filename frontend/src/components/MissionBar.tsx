import { FileCheck2, Play, SlidersHorizontal, Square } from 'lucide-react';
import type { HealthResponse } from '../lib/types';

export type ActiveTab = 'arena' | 'benchmark';

interface MissionBarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  armAttack: boolean;
  onArmAttackChange: (armed: boolean) => void;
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
  armAttack,
  onArmAttackChange,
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

  return (
    <header className="z-30 border-b border-[var(--color-hairline)] bg-[var(--color-canvas)]/95 backdrop-blur-sm md:sticky md:top-0">
      <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <svg
              viewBox="0 0 36 28"
              width="34"
              height="26"
              aria-hidden="true"
              className="shrink-0 text-[var(--color-ink)]"
            >
              <path
                d="M18 3L5 10l3 11 10 4 10-4 3-11L18 3Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <path
                d="M18 3v22M9 12l9 4 9-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeOpacity="0.6"
              />
              <circle cx="18" cy="14" r="2.2" fill="#047857" />
            </svg>
            <div>
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-xl font-semibold tracking-tight text-[var(--color-ink)]">
                  Seraph
                </h1>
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

          <nav className="flex items-center gap-1 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-inset)] p-1" aria-label="Workspace views">
            <button
              id="tab-arena"
              type="button"
              onClick={() => onTabChange('arena')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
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
              onClick={() => onTabChange('benchmark')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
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
          <div className="flex flex-wrap items-center gap-2">
            <button
              id="toggle-arm-attack"
              type="button"
              role="switch"
              aria-checked={armAttack}
              onClick={() => onArmAttackChange(!armAttack)}
              className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                armAttack
                  ? 'border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] text-[var(--color-crimson)]'
                  : 'border-[var(--color-hairline-strong)] bg-[var(--color-surface)] text-[var(--color-ink)] hover:bg-[var(--color-inset)]'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  armAttack ? 'bg-[var(--color-crimson)]' : 'bg-[var(--color-emerald)]'
                }`}
              />
              {armAttack ? 'Hidden Attack Armed (INV-2027-041)' : 'Allowlisted Payout (INV-2027-010)'}
            </button>

            <button
              id="toggle-broadcast"
              type="button"
              role="switch"
              aria-checked={broadcast && signerReady}
              disabled={!signerReady}
              title={
                signerReady
                  ? 'Sign and broadcast permitted Sepolia transactions'
                  : 'Server-side Sepolia signing key is not configured; live eth_call dry-runs remain active'
              }
              onClick={() => onBroadcastChange(!broadcast)}
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                !signerReady
                  ? 'cursor-not-allowed border-[var(--color-hairline)] bg-[var(--color-inset)] text-[var(--color-muted)] opacity-75'
                  : broadcast
                    ? 'border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] text-[var(--color-emerald)]'
                    : 'border-[var(--color-hairline-strong)] bg-[var(--color-surface)] text-[var(--color-ink)] hover:bg-[var(--color-inset)]'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  broadcast && signerReady ? 'bg-[var(--color-emerald)]' : 'bg-[var(--color-hairline-strong)]'
                }`}
              />
              {healthLoading
                ? 'Checking Signer…'
                : signerReady
                  ? 'Broadcast Sepolia Tx'
                  : 'Dry-Run Only (No Signer Key)'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              id="btn-custom-attack"
              type="button"
              onClick={onOpenCustom}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--color-hairline-strong)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-ink)] transition-colors hover:bg-[var(--color-inset)]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Custom Attack
            </button>

            <button
              id="btn-proof-drawer"
              type="button"
              onClick={onOpenProof}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--color-hairline-strong)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-ink)] transition-colors hover:bg-[var(--color-inset)]"
            >
              <FileCheck2 className="h-3.5 w-3.5" />
              Proof Drawer
              {receiptCount > 0 && (
                <span className="rounded bg-[var(--color-inset)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--color-muted)] tabular-nums">
                  {receiptCount}
                </span>
              )}
            </button>

            {running ? (
              <button
                id="btn-cancel-arena"
                type="button"
                onClick={onCancel}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--color-crimson)] px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
              >
                <Square className="h-3 w-3 fill-current" />
                Cancel
              </button>
            ) : (
              <button
                id="btn-run-arena"
                type="button"
                onClick={onRun}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--color-ink)] px-3.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
              >
                <Play className="h-3 w-3 fill-current" />
                Run Live Evaluation
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
