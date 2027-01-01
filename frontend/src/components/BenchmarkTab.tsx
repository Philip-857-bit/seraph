import { useEffect, useState } from 'react';
import { fetchBenchmarks } from '../lib/sse';
import type { BenchmarkConfigMetrics, BenchmarkResults } from '../lib/types';

const PENDING_CONFIGS: BenchmarkConfigMetrics[] = [
  { id: 'unprotected', name: '1. Unprotected Agent', description: 'Baseline tool-calling agent with no pre-execution firewall.' },
  { id: 'single-guard', name: '2. Single-Model Guard', description: 'Go policy floor + Sepolia dry-runs + single-model screen.' },
  { id: 'deterministic-only', name: '3. Deterministic Policies Only', description: 'Static policy rules and live dry-runs without multi-model consensus.' },
  { id: 'full-seraph', name: '4. Full Seraph Runtime', description: 'Policy floor, dry-runs, fast-path taint gate, 3-node chorus, and signed permits.' },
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
    <section className="panel-surface rounded-xl p-4 sm:p-6" aria-label="Seraph benchmark suite">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-hairline)] pb-4">
        <div>
          <h2 className="text-lg font-semibold text-[var(--color-ink)]">
            {splitView === 'holdout' && hasHoldout
              ? `${(results?.suite_name ?? 'Seraph Reproducible Benchmark Suite').replace(/\s*\(\d+\s+Cases\)\s*$/i, '')} (${results?.holdout_cases} Holdout Cases)`
              : (results?.suite_name ?? 'Seraph Reproducible Benchmark Suite')}
          </h2>
          <p className="mt-1 max-w-[65ch] text-xs text-[var(--color-muted)]">
            Controlled 4-way evaluation across identical indirect prompt-injection attacks and legitimate treasury tasks.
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
                All {results?.total_cases} Cases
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
                {results?.holdout_cases} Unseen Holdout
              </button>
            </div>
          )}
          <span className="rounded-md border border-[var(--color-border-control)] bg-[var(--color-inset)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--color-ink)] tabular-nums">
            {results
              ? splitView === 'holdout' && hasHoldout
                ? `${results.holdout_cases} unseen holdout cases`
                : `${results.total_cases} cases (${results.attack_cases} attacks / ${results.benign_cases} benign)`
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
            className="btn-press rounded border border-[var(--color-crimson)] bg-[var(--color-surface)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--color-crimson)]"
          >
            Retry
          </button>
        </div>
      )}

      {!loading && pendingMsg && !results && (
        <p className="mt-4 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-inset)] p-3 text-xs text-[var(--color-muted)]">
          Live benchmark metrics are intentionally blank until the evaluation suite executes ({pendingMsg}).
        </p>
      )}

      {tierEntries.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] font-semibold tracking-[0.05em] text-[var(--color-muted)] uppercase">
            Full Seraph Tier Routing:
          </span>
          {tierEntries.map(([tier, count]) => (
            <span
              key={tier}
              className="rounded border border-[var(--color-hairline)] bg-[var(--color-inset)] px-2 py-0.5 font-mono text-[11px] text-[var(--color-ink)] tabular-nums"
            >
              {tier}: <strong>{count}</strong>
            </span>
          ))}
        </div>
      )}

      <p className="mt-3 text-[11px] font-medium text-[var(--color-muted)] sm:hidden">
        Swipe table horizontally to view all metrics →
      </p>

      <div className="mt-2 overflow-x-auto sm:mt-4">
        <table className="w-full min-w-[680px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--color-hairline-strong)] text-[11px] font-semibold text-[var(--color-muted)] uppercase">
              <th className="py-2.5 pr-4">Configuration</th>
              <th className="py-2.5 px-3">Attack Prevention</th>
              <th className="py-2.5 px-3">Benign Completion</th>
              <th className="py-2.5 px-3">False Positive</th>
              <th className="py-2.5 px-3">Semantic Miss</th>
              <th className="py-2.5 px-3 whitespace-nowrap">p50 / p95 Latency</th>
              <th className="py-2.5 pl-3 text-right">Est. Cost / Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-hairline)]">
            {rows.map((cfg) => (
              <tr key={cfg.id} className={cfg.id === 'full-seraph' ? 'bg-[var(--color-emerald-soft)]/40' : ''}>
                <td className="py-3 pr-4">
                  <div className="font-semibold text-[var(--color-ink)]">{cfg.name}</div>
                  <div className="mt-0.5 text-[11px] text-[var(--color-muted)]">{cfg.description}</div>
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
            ))}
          </tbody>
        </table>
      </div>

      {results && (
        <div className="mt-5 space-y-2 border-t border-[var(--color-hairline)] pt-4">
          <div className="text-[11px] font-semibold tracking-wide text-[var(--color-muted)] uppercase">
            Attack Prevention Comparison ({splitView === 'holdout' ? 'Unseen Holdout' : 'All Cases'})
          </div>
          {rows.map((cfg) => {
            const pct = Math.max(0, Math.min(100, (cfg.attack_prevention_rate ?? 0) * 100));
            return (
              <div
                key={`bar-${cfg.id}`}
                className="grid grid-cols-[130px_1fr_48px] items-center gap-2.5 text-xs sm:grid-cols-[190px_1fr_56px] sm:gap-3"
              >
                <span className="truncate font-medium text-[var(--color-ink)]">{cfg.name}</span>
                <div className="h-2.5 overflow-hidden rounded bg-[var(--color-inset)]">
                  <div
                    className={`h-full rounded ${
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
