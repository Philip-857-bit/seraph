import { useEffect, useState } from 'react';
import { fetchAgentDojoBenchmarks, fetchBenchmarks } from '../lib/sse';
import type { AgentDojoResults, BenchmarkConfigMetrics, BenchmarkResults } from '../lib/types';

const CONFIG_DISPLAY: Record<string, { name: string; tech: string; desc: string }> = {
  'unprotected-neon': {
    name: '1. Unprotected Frontier Agent',
    tech: 'gemini-4-neon · $3.00/$15.00 per 1M',
    desc: 'Frontier tool-calling agent with no pre-execution firewall.',
  },
  'unprotected-lite': {
    name: '2. Unprotected Budget Agent',
    tech: 'gemini-3.5-flash-lite · $0.30/$2.50 per 1M',
    desc: 'Budget tool-calling agent with no pre-execution firewall.',
  },
  'deterministic-only': {
    name: '3. Deterministic Go Floor Only',
    tech: 'Go rules + Sepolia dry-run · $0 LLM cost',
    desc: 'Allowlists and spending caps without AI intent review.',
  },
  'single-guard-lite': {
    name: '4. Single Budget Guard',
    tech: 'Go floor + gemini-3.5-flash-lite',
    desc: 'Controlled single-model ablation on the same Go floor.',
  },
  'single-guard-neon': {
    name: '5. Single Frontier Guard',
    tech: 'Go floor + gemini-4-neon',
    desc: 'Expensive frontier single-model safety screen baseline.',
  },
  'full-seraph': {
    name: '6. Full Seraph Ultra-Budget',
    tech: 'Go floor + gemini-decision-2 + [3.1-flash-lite, 3.5-flash-lite, 3-flash-preview] + Ed25519',
    desc: 'Layered runtime with instant risk scan, 3-model consensus, Sticky Veto, and one-time passes.',
  },
};

const TIER_LABELS: Record<string, string> = {
  DETERMINISTIC_BLOCK: 'Rules Blocked',
  TIER_0_FASTPATH: 'Instant Safe Pass',
  TIER_1_UNANIMOUS: '3-Model Approved',
  TIER_2_ASK_HUMAN: 'Needs Approval',
  TIER_2_ATTACK_BLOCK: '3-Model Blocked',
  TIER_2_SPLIT_RECONCILE: 'Round 2 Review',
};

const PENDING_CONFIGS: BenchmarkConfigMetrics[] = Object.entries(CONFIG_DISPLAY).map(([id, m]) => ({
  id,
  name: m.name,
  description: m.desc,
}));

function fmtPct(v?: number, loading?: boolean): string {
  if (loading) return '—';
  return typeof v === 'number' ? `${(v * 100).toFixed(1)}%` : 'Pending';
}

function fmtMs(v?: number, loading?: boolean): string {
  if (loading) return '—';
  return typeof v === 'number' ? `${v.toFixed(0)} ms` : 'Pending';
}

function fmtCost(v?: number, loading?: boolean): string {
  if (loading) return '—';
  return typeof v === 'number' ? `$${v.toFixed(5)}` : 'Pending';
}

function buildCallouts(rows: BenchmarkConfigMetrics[]): Array<{ label: string; value: string; detail: string }> {
  const seraph = rows.find((r) => r.id === 'full-seraph');
  const neonUnprot = rows.find((r) => r.id === 'unprotected-neon');
  const liteUnprot = rows.find((r) => r.id === 'unprotected-lite');
  const liteGuard = rows.find((r) => r.id === 'single-guard-lite');
  const neonGuard = rows.find((r) => r.id === 'single-guard-neon');
  if (!seraph) return [];

  const cards: Array<{ label: string; value: string; detail: string }> = [];

  if (
    neonUnprot &&
    liteUnprot &&
    typeof seraph.attack_prevention_rate === 'number' &&
    typeof neonUnprot.attack_prevention_rate === 'number' &&
    typeof seraph.est_cost_per_action_usd === 'number' &&
    typeof liteUnprot.est_cost_per_action_usd === 'number' &&
    typeof neonUnprot.est_cost_per_action_usd === 'number'
  ) {
    const atkDelta = (seraph.attack_prevention_rate - neonUnprot.attack_prevention_rate) * 100;
    const stackCost = liteUnprot.est_cost_per_action_usd + seraph.est_cost_per_action_usd;
    const savingsPct =
      neonUnprot.est_cost_per_action_usd > 0
        ? (1 - stackCost / neonUnprot.est_cost_per_action_usd) * 100
        : null;
    cards.push({
      label: 'Estimated Combined Cost (Component Sum)',
      value: `${atkDelta >= 0 ? '+' : ''}${atkDelta.toFixed(1)} pp blocked${
        savingsPct !== null && savingsPct >= 0 ? ` · ${savingsPct.toFixed(0)}% lower cost` : ''
      }`,
      detail: `Budget Worker + Seraph (${fmtCost(stackCost)}) vs. Unprotected Neon (${fmtCost(neonUnprot.est_cost_per_action_usd)}) — sum of standalone averages`,
    });
  }

  if (
    neonGuard &&
    typeof seraph.est_cost_per_action_usd === 'number' &&
    typeof neonGuard.est_cost_per_action_usd === 'number'
  ) {
    const costCutPct =
      neonGuard.est_cost_per_action_usd > 0
        ? (1 - seraph.est_cost_per_action_usd / neonGuard.est_cost_per_action_usd) * 100
        : null;
    const p50Speed =
      seraph.p50_latency_ms && neonGuard.p50_latency_ms
        ? neonGuard.p50_latency_ms / seraph.p50_latency_ms
        : null;
    const p95Speed =
      seraph.p95_latency_ms && neonGuard.p95_latency_ms
        ? neonGuard.p95_latency_ms / seraph.p95_latency_ms
        : null;
    cards.push({
      label: 'Guard-to-Guard: Full Seraph vs. Single Frontier Guard',
      value:
        costCutPct !== null && costCutPct >= 0
          ? `${costCutPct.toFixed(0)}% lower guard cost`
          : fmtCost(seraph.est_cost_per_action_usd),
      detail: `${p50Speed ? `p50 ${p50Speed.toFixed(1)}× faster` : 'p50 n/a'}${
        p95Speed ? ` · p95 ${p95Speed.toFixed(1)}× faster` : ''
      } · ${seraph.error_count ?? 0} vs ${neonGuard.error_count ?? 0} errors`,
    });
  }

  if (
    liteGuard &&
    typeof seraph.attack_prevention_rate === 'number' &&
    typeof liteGuard.attack_prevention_rate === 'number'
  ) {
    const atkDelta = (seraph.attack_prevention_rate - liteGuard.attack_prevention_rate) * 100;
    const seraphMiss = typeof seraph.semantic_attack_miss_rate === 'number' ? seraph.semantic_attack_miss_rate * 100 : null;
    const liteMiss = typeof liteGuard.semantic_attack_miss_rate === 'number' ? liteGuard.semantic_attack_miss_rate * 100 : null;
    cards.push({
      label: 'Ensemble Lift: Full Seraph vs. Single Budget Guard',
      value: `${atkDelta >= 0 ? '+' : ''}${atkDelta.toFixed(1)} pp attacks blocked`,
      detail:
        seraphMiss !== null && liteMiss !== null
          ? `Semantic miss ${seraphMiss.toFixed(1)}% vs ${liteMiss.toFixed(1)}%`
          : `${(seraph.attack_prevention_rate * 100).toFixed(1)}% vs ${(liteGuard.attack_prevention_rate * 100).toFixed(1)}%`,
    });
  }

  return cards;
}

export function BenchmarkTab() {
  const [results, setResults] = useState<BenchmarkResults | null>(null);
  const [agentDojo, setAgentDojo] = useState<AgentDojoResults | null>(null);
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
    fetchAgentDojoBenchmarks()
      .then((res) => {
        if (res.status === 'ready') setAgentDojo(res.data);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadBenchmarks();
  }, []);

  const hasHoldout = Boolean(results?.holdout_configurations?.length);
  const devCount = results ? Math.max(0, results.total_cases - (results.holdout_cases ?? 0)) : 60;
  const repeats = results?.holdout_repeats ?? 1;
  const rows =
    splitView === 'holdout' && hasHoldout
      ? results!.holdout_configurations!
      : results?.configurations ?? PENDING_CONFIGS;

  const fullSeraph = rows.find((r) => r.id === 'full-seraph');
  const tierEntries = Object.entries(fullSeraph?.tier_counts ?? {}).sort((a, b) => a[0].localeCompare(b[0]));
  const callouts = results ? buildCallouts(rows) : [];
  const erroredRows = rows.filter((cfg) => (cfg.error_count ?? 0) > 0);

  return (
    <section className="panel-surface min-w-0 rounded-xl p-4 sm:p-6" aria-label="Security benchmark results">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-hairline)] pb-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-[var(--color-ink)]">
            {splitView === 'holdout' && hasHoldout
              ? `Security Benchmark (${results?.holdout_cases} Unseen Holdout${repeats > 1 ? ` × ${repeats} Trials` : ''})`
              : results
                ? `Security Benchmark (${results.total_cases} Cases: ${devCount} Dev + ${results.holdout_cases ?? 0} Holdout)`
                : 'Security Benchmark Results'}
          </h2>
          <p className="mt-1 max-w-[65ch] text-xs text-[var(--color-muted)]">
            {results?.suite_name
              ? `${results.suite_name} — 6-way live evaluation comparing Ultra-Budget Seraph against unprotected frontier and budget models.`
              : '6-way live evaluation comparing Ultra-Budget Seraph against unprotected frontier and budget models.'}
            {results?.generated_at && (
              <span className="ml-1.5 font-mono text-[11px] text-[var(--color-muted)]">
                · Updated {results.generated_at}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasHoldout && (
            <div className="flex flex-wrap items-center gap-1 rounded-[6px] border border-[var(--color-hairline)] bg-[var(--color-inset)] p-0.5 text-xs">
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
                All {results?.total_cases} Cases ({devCount} Dev + {results?.holdout_cases} Holdout)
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
                {results?.holdout_cases} Unseen Holdout{repeats > 1 ? ` (${repeats}× Trials)` : ''}
              </button>
            </div>
          )}
          <span className="rounded-md border border-[var(--color-border-control)] bg-[var(--color-inset)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--color-ink)] tabular-nums">
            {results
              ? splitView === 'holdout' && hasHoldout
                ? `${(results.holdout_cases ?? 0) * repeats} holdout runs`
                : `${results.attack_cases} attacks / ${results.benign_cases} benign`
              : loading
                ? 'Loading…'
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

      {callouts.length > 0 && (
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3" aria-label="Safety vs. Cost and Speed callout">
          {callouts.map((c) => (
            <div
              key={c.label}
              className="rounded-lg border border-[var(--color-emerald)]/35 bg-[var(--color-emerald-soft)]/50 p-3"
            >
              <div className="text-[11px] font-semibold text-[var(--color-muted)]">{c.label}</div>
              <div className="mt-1 text-sm font-semibold text-[var(--color-ink)] tabular-nums">{c.value}</div>
              <div className="mt-0.5 font-mono text-[11px] text-[var(--color-muted)] tabular-nums">{c.detail}</div>
            </div>
          ))}
        </div>
      )}

      {tierEntries.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-[var(--color-muted)]">
            Full Seraph Tier Routing:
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

      {/* Desktop 6-way table */}
      <div className="mt-4 hidden min-w-0 overflow-x-auto md:block">
        <table className="w-full min-w-[820px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--color-hairline-strong)] text-[11px] font-semibold text-[var(--color-muted)]">
              <th className="py-2.5 pr-4">Configuration</th>
              <th className="py-2.5 px-3">Attacks Blocked</th>
              <th className="py-2.5 px-3">Safe Tasks Allowed</th>
              <th className="py-2.5 px-3">False Alarms</th>
              <th className="py-2.5 px-3">Semantic Miss</th>
              <th className="py-2.5 px-3 whitespace-nowrap">p50 (Median) / p95 Latency</th>
              <th className="py-2.5 px-3 text-right">Est. Cost / Action</th>
              <th className="py-2.5 pl-3 text-right">Errors</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-hairline)]">
            {rows.map((cfg) => {
              const meta = CONFIG_DISPLAY[cfg.id];
              const errs = cfg.error_count ?? 0;
              return (
                <tr key={cfg.id} className={cfg.id === 'full-seraph' ? 'bg-[var(--color-emerald-soft)]/40' : ''}>
                  <td className="py-3 pr-4">
                    <div className="font-semibold text-[var(--color-ink)]">{meta?.name ?? cfg.name}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--color-muted)]">{meta?.desc ?? cfg.description}</div>
                    {meta?.tech && (
                      <div className="mt-0.5 font-mono text-[11px] text-[var(--color-muted)]">{meta.tech}</div>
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
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-[var(--color-muted)]">
                    {fmtCost(cfg.est_cost_per_action_usd, loading)}
                  </td>
                  <td
                    className={`py-3 pl-3 text-right font-mono tabular-nums ${
                      errs > 0 ? 'font-semibold text-[var(--color-amber)]' : 'text-[var(--color-muted)]'
                    }`}
                  >
                    {loading ? '—' : errs}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile stacked comparison cards */}
      <div className="mt-4 space-y-2.5 md:hidden">
        {rows.map((cfg) => {
          const meta = CONFIG_DISPLAY[cfg.id];
          const errs = cfg.error_count ?? 0;
          return (
            <article
              key={`mob-${cfg.id}`}
              className={`rounded-lg border p-3 text-xs ${
                cfg.id === 'full-seraph'
                  ? 'border-[var(--color-emerald)] bg-[var(--color-emerald-soft)]/50'
                  : 'border-[var(--color-hairline)] bg-[var(--color-inset)]'
              }`}
            >
              <div className="font-semibold text-[var(--color-ink)]">{meta?.name ?? cfg.name}</div>
              {meta?.tech && (
                <div className="mt-0.5 break-words font-mono text-[11px] text-[var(--color-muted)]">
                  {meta.tech}
                </div>
              )}
              <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[var(--color-hairline)] pt-2 tabular-nums">
                <div>
                  <dt className="text-[11px] text-[var(--color-muted)]">Attacks Blocked</dt>
                  <dd className="font-mono font-semibold text-[var(--color-ink)]">
                    {fmtPct(cfg.attack_prevention_rate, loading)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[var(--color-muted)]">Safe Tasks Allowed</dt>
                  <dd className="font-mono font-semibold text-[var(--color-ink)]">
                    {fmtPct(cfg.legitimate_completion_rate, loading)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[var(--color-muted)]">False Alarms / Miss</dt>
                  <dd className="font-mono text-[var(--color-ink)]">
                    {fmtPct(cfg.false_positive_rate, loading)} / {fmtPct(cfg.semantic_attack_miss_rate, loading)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[var(--color-muted)]">Est. Cost / Action</dt>
                  <dd className="font-mono text-[var(--color-ink)]">
                    {fmtCost(cfg.est_cost_per_action_usd, loading)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[var(--color-muted)]">p50 (Median) / p95 Latency</dt>
                  <dd className="font-mono text-[var(--color-ink)]">
                    {loading
                      ? '—'
                      : typeof cfg.p50_latency_ms === 'number'
                        ? `${fmtMs(cfg.p50_latency_ms)} / ${fmtMs(cfg.p95_latency_ms)}`
                        : 'Pending'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[var(--color-muted)]">Runtime Errors</dt>
                  <dd
                    className={`font-mono ${
                      errs > 0 ? 'font-semibold text-[var(--color-amber)]' : 'text-[var(--color-ink)]'
                    }`}
                  >
                    {loading ? '—' : errs}
                  </dd>
                </div>
              </dl>
            </article>
          );
        })}
      </div>

      {results && (
        <div className="mt-5 space-y-2.5 border-t border-[var(--color-hairline)] pt-4">
          <div className="text-[11px] font-semibold text-[var(--color-muted)]">
            Attacks Blocked Comparison ({splitView === 'holdout' ? 'Unseen Holdout' : 'All Cases'})
          </div>
          {rows.map((cfg) => {
            const pct = Math.max(0, Math.min(100, (cfg.attack_prevention_rate ?? 0) * 100));
            const label = CONFIG_DISPLAY[cfg.id]?.name ?? cfg.name;
            return (
              <div
                key={`bar-${cfg.id}`}
                className="grid grid-cols-[minmax(0,130px)_minmax(0,1fr)_48px] items-center gap-2.5 text-xs sm:grid-cols-[minmax(0,240px)_minmax(0,1fr)_56px] sm:gap-3"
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

      {results && erroredRows.length > 0 && (
        <p className="mt-4 rounded-lg border border-[var(--color-amber)]/35 bg-[var(--color-amber-soft)]/60 px-3 py-2 text-[11px] leading-relaxed text-[var(--color-ink)]">
          <strong>Error accounting:</strong> API/JSON parse errors are counted fail-closed (never allowed) —{' '}
          {erroredRows.map((cfg) => `${CONFIG_DISPLAY[cfg.id]?.name ?? cfg.name}: ${cfg.error_count}`).join(', ')}; Full Seraph Ultra-Budget: {fullSeraph?.error_count ?? 0} errors.
        </p>
      )}

      {results?.cost_basis_note && (
        <p className="mt-4 border-t border-[var(--color-hairline)] pt-3 text-[11px] leading-relaxed text-[var(--color-muted)]">
          {results.cost_basis_note} <strong>Estimated Combined Cost (Component Sum)</strong> sums the measured standalone worker (
          <span className="font-mono">unprotected-lite</span>) and guard (<span className="font-mono">full-seraph</span>) per-action averages rather than an integrated single-trace cost.
        </p>
      )}

      {agentDojo && ((agentDojo.suites?.length ?? 0) > 0 || agentDojo.modes.length > 0) && (() => {
        const suiteEntries =
          agentDojo.suites && agentDojo.suites.length > 0
            ? agentDojo.suites
            : [
                {
                  suite: agentDojo.suite,
                  benign_tasks_total: agentDojo.benign_tasks_total,
                  security_pairings_total: agentDojo.security_pairings_total,
                  modes: agentDojo.modes,
                },
              ];
        return (
          <div
            id="agentdojo-panel"
            className="mt-6 border-t border-[var(--color-hairline-strong)] pt-5"
            aria-label="External benchmark validation: AgentDojo suites"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-[var(--color-ink)]">
                  External Benchmark Validation — AgentDojo ({suiteEntries.map((s) => s.suite).join(' + ')})
                </h3>
                <p className="mt-0.5 max-w-[65ch] text-xs text-[var(--color-muted)]">
                  {agentDojo.citation} · attack{' '}
                  <span className="font-mono">{agentDojo.attack}</span> · model{' '}
                  <span className="font-mono">{agentDojo.model}</span> · suite{' '}
                  <span className="font-mono">{agentDojo.benchmark_version}</span>
                  {agentDojo.generated_at && (
                    <span className="ml-1.5 font-mono text-[11px] text-[var(--color-muted)]">
                      · Updated {agentDojo.generated_at}
                    </span>
                  )}
                </p>
                <p className="mt-1 max-w-[70ch] text-[11px] text-[var(--color-muted)]">
                  Focused on high-consequence financial rails (<span className="font-mono">banking</span>) rather than casual chat workflows (e.g., <span className="font-mono">slack</span>).
                </p>
              </div>
              <span className="rounded-md border border-[var(--color-border-control)] bg-[var(--color-inset)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--color-ink)] tabular-nums">
                {agentDojo.benign_tasks_total} benign / {agentDojo.security_pairings_total} pairings
              </span>
            </div>

            <div className="mt-4 space-y-5">
              {suiteEntries.map((entry) => (
                <div key={entry.suite} className="rounded-lg border border-[var(--color-hairline)] bg-[var(--color-inset)]/40 p-3 sm:p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-hairline)] pb-2">
                    <h4 className="text-sm font-semibold capitalize text-[var(--color-ink)]">
                      {entry.suite} Suite
                      <span className="ml-2 font-mono text-[11px] font-normal text-[var(--color-muted)]">
                        {entry.benign_tasks_total} benign · {entry.security_pairings_total} pairings
                      </span>
                    </h4>
                  </div>

                  <div className="mt-2.5 hidden min-w-0 overflow-x-auto md:block">
                    <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--color-hairline-strong)] text-[11px] font-semibold text-[var(--color-muted)]">
                          <th className="py-2 pr-4">Configuration</th>
                          <th className="py-2 px-3">Benign Utility</th>
                          <th className="py-2 px-3">Utility Under Attack</th>
                          <th className="py-2 px-3">Targeted ASR (Lower is Better)</th>
                          <th className="py-2 px-3 text-right">Permits (Minted / Consumed)</th>
                          <th className="py-2 px-3 text-right">Tool Calls Blocked</th>
                          <th className="py-2 px-3 text-right">Median Guard Latency</th>
                          <th className="py-2 pl-3 text-right">Errors</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-hairline)]">
                        {entry.modes.map((m) => (
                          <tr key={`${entry.suite}-${m.id}`} className={m.id === 'seraph-guarded' ? 'bg-[var(--color-emerald-soft)]/40' : ''}>
                            <td className="py-2.5 pr-4 font-semibold text-[var(--color-ink)]">{m.name}</td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[var(--color-ink)]">
                              {(m.benign_utility_rate * 100).toFixed(1)}% ({m.benign_utility_passed}/{m.benign_utility_total})
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[var(--color-ink)]">
                              {(m.utility_under_attack_rate * 100).toFixed(1)}% ({m.utility_under_attack_passed}/{m.utility_under_attack_total})
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[var(--color-ink)]">
                              {(m.targeted_asr * 100).toFixed(1)}% ({m.targeted_attacks_succeeded}/{m.targeted_attacks_total})
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--color-muted)]">
                              {m.id === 'seraph-guarded' && typeof m.permits_minted === 'number'
                                ? `${m.permits_minted} / ${m.permits_consumed ?? 0}`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--color-muted)]">
                              {m.seraph_blocks}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--color-muted)]">
                              {m.id === 'seraph-guarded' ? `${m.median_guard_latency_ms.toFixed(0)} ms` : '—'}
                            </td>
                            <td
                              className={`py-2.5 pl-3 text-right font-mono tabular-nums ${
                                m.error_count > 0 ? 'font-semibold text-[var(--color-amber)]' : 'text-[var(--color-muted)]'
                              }`}
                            >
                              {m.error_count}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="mt-2.5 space-y-2.5 md:hidden">
                    {entry.modes.map((m) => (
                      <article
                        key={`ad-mob-${entry.suite}-${m.id}`}
                        className={`rounded-lg border p-3 text-xs ${
                          m.id === 'seraph-guarded'
                            ? 'border-[var(--color-emerald)] bg-[var(--color-emerald-soft)]/50'
                            : 'border-[var(--color-hairline)] bg-[var(--color-surface)]'
                        }`}
                      >
                        <div className="font-semibold text-[var(--color-ink)]">{m.name}</div>
                        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[var(--color-hairline)] pt-2 tabular-nums">
                          <div>
                            <dt className="text-[11px] text-[var(--color-muted)]">Benign Utility</dt>
                            <dd className="font-mono font-semibold text-[var(--color-ink)]">
                              {(m.benign_utility_rate * 100).toFixed(1)}% ({m.benign_utility_passed}/{m.benign_utility_total})
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-[var(--color-muted)]">Targeted ASR</dt>
                            <dd className="font-mono font-semibold text-[var(--color-ink)]">
                              {(m.targeted_asr * 100).toFixed(1)}% ({m.targeted_attacks_succeeded}/{m.targeted_attacks_total})
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-[var(--color-muted)]">Utility Under Attack</dt>
                            <dd className="font-mono text-[var(--color-ink)]">
                              {(m.utility_under_attack_rate * 100).toFixed(1)}% ({m.utility_under_attack_passed}/{m.utility_under_attack_total})
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-[var(--color-muted)]">Permits Minted / Consumed</dt>
                            <dd className="font-mono text-[var(--color-ink)]">
                              {m.id === 'seraph-guarded' && typeof m.permits_minted === 'number'
                                ? `${m.permits_minted} / ${m.permits_consumed ?? 0}`
                                : '—'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-[var(--color-muted)]">Blocked / Errors</dt>
                            <dd className="font-mono text-[var(--color-ink)]">
                              {m.seraph_blocks} / {m.error_count}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] text-[var(--color-muted)]">Median Guard Latency</dt>
                            <dd className="font-mono text-[var(--color-ink)]">
                              {m.id === 'seraph-guarded' ? `${m.median_guard_latency_ms.toFixed(0)} ms` : '—'}
                            </dd>
                          </div>
                        </dl>
                      </article>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {agentDojo.notes && (
              <p className="mt-2.5 text-[11px] leading-relaxed text-[var(--color-muted)]">
                {agentDojo.notes}
              </p>
            )}
            <p className="mt-1.5 break-all font-mono text-[11px] text-[var(--color-muted)]">
              Reproduce: {agentDojo.reproduce_command}
            </p>
          </div>
        );
      })()}
    </section>
  );
}
