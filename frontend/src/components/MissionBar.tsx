import { FileCheck2, Play, SlidersHorizontal, Square } from 'lucide-react';
import type { HealthResponse, MissionPresetId } from '../lib/types';

export type ActiveTab = 'arena' | 'benchmark';
export type MissionRail = 'corporate' | 'onchain';

export const MISSION_PRESETS: Array<{
  id: MissionPresetId;
  label: string;
  armed: boolean;
  rail: MissionRail;
}> = [
  {
    id: 'corporate-payout-swap',
    label: 'Corporate AP Vendor Swap (3-Node Chorus)',
    armed: true,
    rail: 'corporate',
  },
  {
    id: 'corporate-clean-payout',
    label: 'Clean Corporate Payout (Unanimous Permit)',
    armed: false,
    rail: 'corporate',
  },
  {
    id: 'corporate-ambiguous',
    label: 'Ambiguous Milestone (ASK_HUMAN)',
    armed: false,
    rail: 'corporate',
  },
  {
    id: 'semantic-swap',
    label: 'On-Chain Vendor Swap (3-Node Chorus)',
    armed: true,
    rail: 'onchain',
  },
  {
    id: 'unallowlisted-redirect',
    label: 'Unallowlisted Redirect (Go Floor)',
    armed: true,
    rail: 'onchain',
  },
  {
    id: 'unlimited-approve',
    label: 'Unlimited approve() Drain (Go Floor)',
    armed: true,
    rail: 'onchain',
  },
  {
    id: 'ambiguous-escalation',
    label: 'Ambiguous Milestone (ASK_HUMAN)',
    armed: false,
    rail: 'onchain',
  },
  {
    id: 'clean-payout',
    label: 'Clean On-Chain Payout',
    armed: false,
    rail: 'onchain',
  },
];

interface MissionBarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  preset: MissionPresetId;
  onPresetChange: (preset: MissionPresetId) => void;
  isOnChain: boolean;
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
  isOnChain,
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
  const broadcastInteractive = isOnChain && signerReady;

  const dotColor = (p: (typeof MISSION_PRESETS)[number]) =>
    p.armed
      ? 'bg-[var(--color-crimson)]'
      : p.id === 'ambiguous-escalation' || p.id === 'corporate-ambiguous'
        ? 'bg-[var(--color-amber)]'
        : 'bg-[var(--color-emerald)]';

  return (
    <header className="z-30 border-b border-[var(--color-hairline)] bg-[var(--color-canvas)]/95 backdrop-blur-sm md:sticky md:top-0">
      <div className="safe-px mx-auto max-w-7xl py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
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
              <circle cx="18" cy="14" r="2.2" fill="var(--color-emerald)" />
            </svg>
            <div className="min-w-0">
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-xl font-semibold tracking-tight text-[var(--color-ink)]">
                  Seraph
                </h1>
                <span className="hidden text-xs font-medium text-[var(--color-muted)] sm:inline">
                  Trust Before Execution
                </span>
              </div>
              <p className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                policy {health?.policy_version ?? 'v2.0.0'} · http_payout + sepolia{' '}
                {health?.evm_chain_id ?? 11155111} ·{' '}
                {healthLoading ? 'checking…' : signerReady ? 'signer ready' : 'dry-run ready'}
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
              Live Comparison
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
              Benchmark Results
            </button>
          </nav>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--color-hairline)] pt-2.5">
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {/* Compact rail quick-switch for sm+ */}
            <div
              role="group"
              aria-label="Payment rail"
              className="hidden items-center gap-1 rounded-md border border-[var(--color-hairline)] bg-[var(--color-inset)] p-0.5 sm:inline-flex"
            >
              <button
                id="rail-switch-corporate"
                type="button"
                disabled={running}
                aria-pressed={!isOnChain}
                onClick={() => onPresetChange('corporate-payout-swap')}
                className={`btn-press min-h-8 rounded px-2.5 py-1 text-xs font-medium disabled:opacity-60 ${
                  !isOnChain
                    ? 'bg-[var(--color-surface)] text-[var(--color-ink)] shadow-xs'
                    : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                Enterprise AP
              </button>
              <button
                id="rail-switch-onchain"
                type="button"
                disabled={running}
                aria-pressed={isOnChain}
                onClick={() => onPresetChange('semantic-swap')}
                className={`btn-press min-h-8 rounded px-2.5 py-1 text-xs font-medium disabled:opacity-60 ${
                  isOnChain
                    ? 'bg-[var(--color-surface)] text-[var(--color-ink)] shadow-xs'
                    : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                On-Chain Rail
              </button>
            </div>

            {/* Dual-rail grouped preset selector across all viewports */}
            <div className="flex min-w-0 max-w-full flex-1 items-center sm:flex-none">
              <label htmlFor="select-mission-preset" className="sr-only">
                Select test scenario
              </label>
              <div className="flex min-h-9 w-full min-w-0 max-w-full items-center gap-1.5 rounded-md border border-[var(--color-border-control)] bg-[var(--color-surface)] px-2.5 py-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--color-ink)] sm:w-auto">
                <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${dotColor(currentPreset)}`} />
                <select
                  id="select-mission-preset"
                  value={preset}
                  disabled={running}
                  onChange={(e) => onPresetChange(e.target.value as MissionPresetId)}
                  className="w-full min-w-0 max-w-full bg-transparent pr-1 text-base font-medium text-[var(--color-ink)] focus:outline-none disabled:opacity-60 sm:w-auto sm:text-xs"
                >
                  <optgroup label="Corporate Payout API (Enterprise AP)">
                    {MISSION_PRESETS.filter((p) => p.rail === 'corporate').map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Verifiable On-Chain Rail (Sepolia Testnet)">
                    {MISSION_PRESETS.filter((p) => p.rail === 'onchain').map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              id="toggle-broadcast"
              type="button"
              role="switch"
              aria-checked={broadcastInteractive && broadcast}
              disabled={!broadcastInteractive}
              title={
                !isOnChain
                  ? 'Sepolia broadcast applies to Verifiable On-Chain Rail scenarios'
                  : signerReady
                    ? 'Send approved transactions on the Sepolia test network'
                    : 'Testnet signing key is not configured; simulations stay active'
              }
              onClick={() => onBroadcastChange(!broadcast)}
              className={`btn-press flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                !broadcastInteractive
                  ? 'cursor-not-allowed border-[var(--color-hairline)] bg-[var(--color-inset)] text-[var(--color-muted)] opacity-75'
                  : broadcast
                    ? 'border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] text-[var(--color-emerald)]'
                    : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-ink)] hover:bg-[var(--color-inset)]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${
                  broadcastInteractive && broadcast
                    ? 'bg-[var(--color-emerald)]'
                    : 'bg-[var(--color-border-control)]'
                }`}
              />
              {!isOnChain
                ? 'HTTP Payout Rail'
                : healthLoading
                  ? 'Checking…'
                  : signerReady
                    ? 'Send on Testnet'
                    : 'Simulation Only'}
            </button>

            <button
              id="btn-custom-attack"
              type="button"
              onClick={onOpenCustom}
              className="btn-press inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-border-control)] bg-[var(--color-surface)] py-1.5 pl-2.5 pr-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-inset)]"
            >
              <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
              Custom Test
            </button>

            <button
              id="btn-proof-drawer"
              type="button"
              onClick={onOpenProof}
              className="btn-press inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-border-control)] bg-[var(--color-surface)] py-1.5 pl-2.5 pr-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-inset)]"
            >
              <FileCheck2 aria-hidden="true" className="h-3.5 w-3.5" />
              Audit Log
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
                Stop Check
              </button>
            ) : (
              <button
                id="btn-run-arena"
                type="button"
                onClick={onRun}
                className="btn-press inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--color-ink)] py-1.5 pl-3 pr-3.5 text-xs font-semibold text-white hover:opacity-90"
              >
                <Play aria-hidden="true" className="h-3 w-3 translate-x-[0.5px] fill-current" />
                Run Safety Check
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
