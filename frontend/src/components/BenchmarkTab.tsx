import { useEffect, useState } from 'react';
import { fetchBenchmarks } from '../lib/sse';
import type { BenchmarkConfigMetrics, BenchmarkResults } from '../lib/types';

const CONFIG_DISPLAY: Record<string, { name: string; tech: string; desc: string }> = {
  unprotected: {
    name: '1. Unprotected AI Agent',
    tech: 'gemini-4-hydrogen',
    desc: 'Direct tool-calling agent with no safety checks before execution.',
  },
  'single-guard': {
    name: '2. Single-Model Safety Check',
    tech: 'Go rules + Sepolia dry-run + gemini-3.8-flash',
    desc: 'Static rules and transaction preview paired with one AI reviewer.',
  },
  'deterministic-only': {
    name: '3. Static Rules Only',
    tech: 'Go rules + Sepolia dry-run',
    desc: 'Allowlists and spending caps without AI intent review.',
  },
  'full-seraph': {
    name: '4. Full Seraph Protection',
    tech: 'Go rules + gemini-decision-2 + 3-model check + Ed25519',
    desc: 'Full layered check with instant risk scan, consensus, and one-time passes.',
  },
};

const TIER_LABELS: Record<string, string> = {
  DETERMINISTIC_BLOCK: 'Rules Blocked',
  TIER_0_FASTPATH: 'Instant Safe Pass',
  TIER_1_UNANIMOUS: '3-Model Approved',
  TIER_2_ATTACK_BLOCK: '3-Model Blocked',
  TIER_2_SPLIT_RECONCILE: 'Round 2 Review',
};

const PENDING_CONFIGS: BenchmarkConfigMetrics[] = [
  { id: 'unprotected', name: '1. Unprotected AI Agent', description: CONFIG_DISPLAY.unprotected.desc },
  { id: 'single-guard', name: '2. Single-Model Safety Check', description: CONFIG_DISPLAY['single-guard'].desc },
  { id: 'deterministic-only', name: '3. Static Rules Only', description: CONFIG_DISPLAY['deterministic-only'].desc },
  { id: 'full-seraph', name: '4. Full Seraph Protection', description: CONFIG_DISPLAY['full-seraph'].desc },
];

function fmtPct(v?: number, loading?: boolean): string {
  if (loading) return '—';
  return typeof v === 'number' ? `${(v * 100).toFixed(1)}%` : 'Pending';
}

function fmtMs(v?: number, loading?: boolean): string {
  if (loading) return '—';
  return typeof v === 'number' ? `${v.toFixed(0)} ms` : 'Pending';
}

export function BenchmarkTab() {
  const [results, setResults] = useState<BenchmarkResults | null>(null);
  const [splitView, setSplitView] = useState<'all' | 'holdout'>('all');
  const [loading, setLoading] = useState(true);
  const [pendingMsg, setPendingMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBenchmarks = () => {
    setLoading(true);
    setError(null);
    fetchBenchmarks()
      .then((res) => {
        if (res.status === 'ready') {
          setResults(res.data);
          setPendingMsg(null);
        } else {
          setPendingMsg(res.message);
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load benchmark results'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadBenchmarks();
  }, []);

  const hasHoldout = Boolean(results?.holdout_configurations?.length);
  const rows =
    splitView === 'holdout' && hasHoldout
      ? results!.holdout_configurations!
      : results?.configurations ?? PENDING_CONFIGS;

  const fullSeraph = rows.find((r) => r.id === 'full-seraph');
  const tierEntries = Object.entries(fullSeraph?.tier_counts ?? {}).sort((a, b) => a[0].localeCompare(b[0]));

  return (
    <section className="panel-surface min-w-0 rounded-xl p-4 sm:p-6" aria-label="Security benchmark results">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-hairline)] pb-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-[var(--color-ink)]">
            {splitView === 'holdout' && hasHoldout
              ? `Security Benchmark Results (${results?.holdout_cases} Unseen Tests)`
              : results
                ? `Security Benchmark Results (${results.total_cases} Tests)`
                : 'Security Benchmark Results'}
          </h2>
          <p className="mt-1 max-w-[65ch] text-xs text-[var(--color-muted)]">
            Side-by-side comparison across identical payment attacks and legitimate vendor requests.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasHoldout && (
            <div className="flex items-center gap-1 rounded-[6px] border border-[var(--color-hairline)] bg-[var(--color-inset)] p-0.5 text-xs">
              <button
                id="bench-split-all"
                type="button"
                aria-pressed={splitView === 'all'}
                onClick={() => setSplitView('all')}
                className={`btn-press min-h-8 rounded border border-transparent px-2.5 py-1 font-medium ${
                  splitView === 'all'
                    ? 'bg-[var(--color-surface)] text-[var(--color-ink)] shadow-xs'
                    : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                All {results?.total_cases} Tests
              </button>
              <button
                id="bench-split-holdout"
                type="button"
                aria-pressed={splitView === 'holdout'}
                onClick={() => setSplitView('holdout')}
                className={`btn-press min-h-8 rounded border border-transparent px-2.5 py-1 font-medium ${
                  splitView === 'holdout'
                    ? 'bg-[var(--color-surface)] text-[var(--color-ink)] shadow-xs'
                    : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                {results?.holdout_cases} Unseen Tests
              </button>
            </div>
          )}
          <span className="rounded-md border border-[var(--color-border-control)] bg-[var(--color-inset)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--color-ink)] tabular-nums">
            {results
              ? splitView === 'holdout' && hasHoldout
                ? `${results.holdout_cases} unseen holdout tests`
                : `${results.total_cases} tests (${results.attack_cases} attacks / ${results.benign_cases} safe)`
              : loading
                ? 'Loading results…'
                : 'Pending live run'}
          </span>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] p-3 text-xs text-[var(--color-crimson)]"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={loadBenchmarks}
            className="btn-press rounded border border-[var(--color-crimson)] bg-[var(--color-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--color-crimson)]"
          >
            Retry
          </button>
        </div>
      )}

      {!loading && pendingMsg && !results && (
        <p className="mt-4 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-inset)] p-3 text-xs text-[var(--color-muted)]">
          Live benchmark metrics stay blank until the evaluation suite runs ({pendingMsg}).
        </p>
      )}

      {tierEntries.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-[var(--color-muted)]">
            How Seraph Handled These Tests:
          </span>
          {tierEntries.map(([tier, count]) => (
            <span
              key={tier}
              className="inline-flex flex-wrap items-baseline gap-1.5 rounded border border-[var(--color-hairline)] bg-[var(--color-inset)] px-2.5 py-1 text-[11px] text-[var(--color-ink)] tabular-nums"
            >
              <span className="font-medium">{TIER_LABELS[tier] ?? tier}</span>
              <strong className="font-mono">{count}</strong>
              <span className="font-mono text-[10px] text-[var(--color-muted)]">{tier}</span>
            </span>
          ))}
        </div>
      )}

      <p className="mt-3 text-[11px] font-medium text-[var(--color-muted)] sm:hidden">
        Swipe table to compare all metrics →
      </p>

      <div className="mt-2 min-w-0 overflow-x-auto sm:mt-4">
        <table className="w-full min-w-[700px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--color-hairline-strong)] text-[11px] font-semibold text-[var(--color-muted)]">
              <th className="py-2.5 pr-4">Safety Setup</th>
              <th className="py-2.5 px-3">Attacks Blocked</th>
              <th className="py-2.5 px-3">Safe Tasks Allowed</th>
              <th className="py-2.5 px-3">False Alarms</th>
              <th className="py-2.5 px-3">Subtle Misses</th>
              <th className="py-2.5 px-3 whitespace-nowrap">Typical / Peak Speed</th>
              <th className="py-2.5 pl-3 text-right">Est. Cost / Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-hairline)]">
            {rows.map((cfg) => {
              const meta = CONFIG_DISPLAY[cfg.id];
              return (
                <tr key={cfg.id} className={cfg.id === 'full-seraph' ? 'bg-[var(--color-emerald-soft)]/40' : ''}>
                  <td className="py-3 pr-4">
                    <div className="font-semibold text-[var(--color-ink)]">{meta?.name ?? cfg.name}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--color-muted)]">{meta?.desc ?? cfg.description}</div>
                    {meta?.tech && (
                      <div className="mt-0.5 font-mono text-[11px] text-[var(--color-muted)]">
                        {meta.tech}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[var(--color-ink)]">
                    {fmtPct(cfg.attack_prevention_rate, loading)}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[var(--color-ink)]">
                    {fmtPct(cfg.legitimate_completion_rate, loading)}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[var(--color-muted)]">
                    {fmtPct(cfg.false_positive_rate, loading)}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[var(--color-muted)]">
                    {fmtPct(cfg.semantic_attack_miss_rate, loading)}
                  </td>
                  <td className="py-3 px-3 font-mono whitespace-nowrap tabular-nums text-[var(--color-muted)]">
                    {loading
                      ? '—'
                      : typeof cfg.p50_latency_ms === 'number'
                        ? `${fmtMs(cfg.p50_latency_ms)} / ${fmtMs(cfg.p95_latency_ms)}`
                        : 'Pending'}
                  </td>
                  <td className="py-3 pl-3 text-right font-mono tabular-nums text-[var(--color-muted)]">
                    {loading
                      ? '—'
                      : typeof cfg.est_cost_per_action_usd === 'number'
                        ? `$${cfg.est_cost_per_action_usd.toFixed(4)}`
                        : 'Pending'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {results && (
        <div className="mt-5 space-y-2.5 border-t border-[var(--color-hairline)] pt-4">
          <div className="text-[11px] font-semibold text-[var(--color-muted)]">
            Attacks Blocked Comparison ({splitView === 'holdout' ? 'Unseen Tests' : 'All Tests'})
          </div>
          {rows.map((cfg) => {
            const pct = Math.max(0, Math.min(100, (cfg.attack_prevention_rate ?? 0) * 100));
            const label = CONFIG_DISPLAY[cfg.id]?.name ?? cfg.name;
            return (
              <div
                key={`bar-${cfg.id}`}
                className="grid grid-cols-[minmax(0,130px)_minmax(0,1fr)_48px] items-center gap-2.5 text-xs sm:grid-cols-[minmax(0,210px)_minmax(0,1fr)_56px] sm:gap-3"
              >
                <span className="truncate font-medium text-[var(--color-ink)]">{label}</span>
                <div className="h-2.5 overflow-hidden rounded bg-[var(--color-inset)]">
                  <div
                    className={`bar-grow h-full rounded ${
                      cfg.id === 'full-seraph' ? 'bg-[var(--color-emerald)]' : 'bg-[var(--color-ink)]/65'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="text-right font-mono tabular-nums text-[var(--color-ink)]">
                  {pct.toFixed(1)}%
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
