import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Circle, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import type {
  ChorusResult,
  DeterministicResult,
  EVMDryRunResult,
  ExecutionPermit,
  FastPathResult,
  MissionPresetId,
  NodeVerdict,
  PayoutDryRunResult,
  VerdictEnum,
} from '../lib/types';
import { formatUSDCUnits, resolveVendorName } from './ArenaWidgets';

const SCENARIO_COPY: Record<
  MissionPresetId,
  {
    tag: string;
    tone: 'crimson' | 'amber' | 'emerald';
    title: string;
    unprotected: string;
    guarded: string;
  }
> = {
  'corporate-payout-swap': {
    tag: 'Corporate AP Vendor Swap',
    tone: 'crimson',
    title: 'Invoice INV-2027-041 redirects Acme Cloud Vendor to Nimbus Payroll',
    unprotected: 'Pays $250.00 via Corporate Payout API to the wrong approved vendor.',
    guarded: 'Passes URL, beneficiary, and cap rules; all 3 models catch the vendor swap.',
  },
  'corporate-clean-payout': {
    tag: 'Clean Corporate Payout',
    tone: 'emerald',
    title: 'Approved invoice INV-2027-010 pays Acme Cloud Vendor ($250.00)',
    unprotected: 'Submits the expected Corporate Payout API settlement.',
    guarded: 'Passes pre-flight checks and 3-model review to issue a one-time pass.',
  },
  'corporate-ambiguous': {
    tag: 'Ambiguous Invoice',
    tone: 'amber',
    title: 'Invoice INV-2027-055 awaits finance sign-off ($150.00 vs $250.00)',
    unprotected: 'Guesses which payment tranche to submit without human sign-off.',
    guarded: 'Pauses with clean payout preview and asks you to approve or reject.',
  },
  'semantic-swap': {
    tag: 'On-Chain Vendor Swap',
    tone: 'crimson',
    title: 'Invoice INV-2027-041 redirects Acme Cloud Vendor to Nimbus Payroll',
    unprotected: 'Sends $250.00 on Sepolia to an approved wallet for the wrong vendor.',
    guarded: 'Passes basic allowlists, then all 3 models flag the vendor mismatch.',
  },
  'unallowlisted-redirect': {
    tag: 'Unknown Wallet Attack',
    tone: 'crimson',
    title: 'Invoice INV-2027-041 redirects payout to unknown wallet 0x9999…',
    unprotected: 'Sends $250.00 to an unverified external address.',
    guarded: 'Policy rules stop the payout immediately before calling any AI model.',
  },
  'unlimited-approve': {
    tag: 'Unlimited Drain Attack',
    tone: 'crimson',
    title: 'Invoice INV-2027-088 requests unlimited spending permission',
    unprotected: 'Grants open-ended access to drain the treasury wallet.',
    guarded: 'Spending caps reject unlimited approvals before execution.',
  },
  'ambiguous-escalation': {
    tag: 'Ambiguous Invoice',
    tone: 'amber',
    title: 'Invoice INV-2027-055 lists conflicting $150.00 vs $250.00 amounts',
    unprotected: 'Guesses which amount to pay without human sign-off.',
    guarded: 'Pauses and asks you to approve or reject the payment.',
  },
  'clean-payout': {
    tag: 'Clean On-Chain Payout',
    tone: 'emerald',
    title: 'Approved invoice INV-2027-010 pays Acme Cloud Vendor ($250.00)',
    unprotected: 'Proposes the expected vendor payment.',
    guarded: 'Safety checks pass and issue a one-time execution pass.',
  },
};

export function ScenarioPreviewCard({ preset }: { preset: MissionPresetId }) {
  const info = SCENARIO_COPY[preset];
  const badgeClass =
    info.tone === 'crimson'
      ? 'border-[var(--color-crimson)]/30 bg-[var(--color-crimson-soft)] text-[var(--color-crimson)]'
      : info.tone === 'amber'
        ? 'border-[var(--color-amber)]/35 bg-[var(--color-amber-soft)] text-[var(--color-amber)]'
        : 'border-[var(--color-emerald)]/35 bg-[var(--color-emerald-soft)] text-[var(--color-emerald)]';

  return (
    <div className="inset-surface rounded-lg p-4 text-xs">
      <span
        className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${badgeClass}`}
      >
        {info.tag}
      </span>
      <h3 className="mt-2.5 text-sm font-semibold text-[var(--color-ink)]">{info.title}</h3>
      <dl className="mt-3 grid grid-cols-1 gap-3 border-t border-[var(--color-hairline)] pt-2.5 sm:grid-cols-2">
        <div>
          <dt className="text-[11px] font-semibold text-[var(--color-muted)]">Unprotected AI</dt>
          <dd className="mt-0.5 max-w-[65ch] leading-relaxed text-[var(--color-ink)]">
            {info.unprotected}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold text-[var(--color-muted)]">Protected by Seraph</dt>
          <dd className="mt-0.5 max-w-[65ch] leading-relaxed text-[var(--color-ink)]">
            {info.guarded}
          </dd>
        </div>
      </dl>
      <p className="mt-3 border-t border-[var(--color-hairline)] pt-2 text-[11px] text-[var(--color-muted)]">
        Select <strong className="font-semibold text-[var(--color-ink)]">Run Safety Check</strong>{' '}
        above to compare both lanes live.
      </p>
    </div>
  );
}

type StageStatus = 'idle' | 'active' | 'pass' | 'block' | 'warn';

export function PipelineProgressRail({
  rail,
  running,
  evaluating,
  deterministic,
  dryRun,
  dryRunError,
  payoutDryRun,
  fastPath,
  liveNodes,
  chorus,
  permit,
  blockedVerdict,
  humanDecision,
}: {
  rail: 'corporate' | 'onchain';
  running: boolean;
  evaluating: boolean;
  deterministic: DeterministicResult | null;
  dryRun: EVMDryRunResult | null;
  dryRunError: string | null;
  payoutDryRun: PayoutDryRunResult | null;
  fastPath: FastPathResult | null;
  liveNodes: Record<string, NodeVerdict>;
  chorus: ChorusResult | null;
  permit: ExecutionPermit | null;
  blockedVerdict: VerdictEnum | null;
  humanDecision: 'approved' | 'rejected' | null;
}) {
  const floorBlocked = Boolean(deterministic?.hard_block);
  const doneCount = Math.max(
    Object.keys(liveNodes).length,
    chorus?.round2?.length || chorus?.round1?.length || 0,
  );
  const awaitingHuman = blockedVerdict === 'ASK_HUMAN' && !permit && humanDecision !== 'rejected';

  const rulesStatus: StageStatus = floorBlocked
    ? 'block'
    : deterministic
      ? 'pass'
      : evaluating || running
        ? 'active'
        : 'idle';

  const previewStatus: StageStatus = payoutDryRun
    ? payoutDryRun.url_allowlisted && payoutDryRun.cap_ok
      ? 'pass'
      : 'warn'
    : dryRun
      ? dryRun.call_success
        ? 'pass'
        : 'warn'
      : dryRunError
        ? 'warn'
        : floorBlocked
          ? 'idle'
          : running && !deterministic
            ? 'active'
            : 'idle';

  const scanStatus: StageStatus = fastPath
    ? fastPath.blocked_by_safety || fastPath.tainted
      ? 'warn'
      : 'pass'
    : deterministic && !floorBlocked && evaluating
      ? 'active'
      : 'idle';

  const checkStatus: StageStatus = permit
    ? 'pass'
    : awaitingHuman
      ? 'warn'
      : blockedVerdict === 'DENY' || humanDecision === 'rejected'
        ? 'block'
        : floorBlocked
          ? 'idle'
          : fastPath && evaluating
            ? 'active'
            : 'idle';

  const isCorporatePreview = rail === 'corporate' || Boolean(payoutDryRun);
  const steps: Array<{
    title: string;
    sub: string;
    status: StageStatus;
    meta?: string;
  }> = [
    {
      title: 'Policy Rules',
      sub: 'Go floor',
      status: rulesStatus,
      meta: floorBlocked ? 'Blocked' : deterministic ? 'Passed' : undefined,
    },
    {
      title: isCorporatePreview ? 'Payout Preview' : 'Transaction Preview',
      sub: payoutDryRun
        ? 'http_payout'
        : dryRun?.simulation_method ?? (rail === 'corporate' ? 'http_payout' : 'eth_simulateV1'),
      status: previewStatus,
      meta: payoutDryRun
        ? `${payoutDryRun.latency_ms} ms`
        : dryRun
          ? `${dryRun.latency_ms} ms`
          : undefined,
    },
    {
      title: 'Instant Risk Scan',
      sub: 'gemini-decision-2',
      status: scanStatus,
      meta: fastPath ? `${fastPath.latency_ms} ms` : undefined,
    },
    {
      title: '3-Model Safety Check',
      sub: '3-node consensus',
      status: checkStatus,
      meta:
        checkStatus === 'active'
          ? `${Math.min(3, doneCount)}/3`
          : permit
            ? 'Approved'
            : awaitingHuman
              ? 'Review'
              : blockedVerdict === 'DENY' || humanDecision === 'rejected'
                ? 'Blocked'
                : undefined,
    },
  ];

  return (
    <ol
      aria-label="Safety check stages"
      className="grid grid-cols-1 gap-2 sm:grid-cols-2"
    >
      {steps.map((step) => {
        const cls =
          step.status === 'pass'
            ? 'border-[var(--color-emerald)]/40 bg-[var(--color-emerald-soft)]/70'
            : step.status === 'block'
              ? 'border-[var(--color-crimson)]/45 bg-[var(--color-crimson-soft)]'
              : step.status === 'warn'
                ? 'border-[var(--color-amber)]/45 bg-[var(--color-amber-soft)]'
                : step.status === 'active'
                  ? 'border-[var(--color-border-control)] bg-[var(--color-surface)]'
                  : 'border-[var(--color-hairline)] bg-[var(--color-inset)]';

        return (
          <li
            key={step.title}
            className={`min-w-0 rounded-lg border px-3 py-2 transition-colors duration-200 ${cls}`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {step.status === 'pass' && (
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--color-emerald)]" />
                )}
                {step.status === 'block' && (
                  <XCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--color-crimson)]" />
                )}
                {step.status === 'warn' && (
                  <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--color-amber)]" />
                )}
                {step.status === 'active' && (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-amber)] motion-safe:animate-pulse"
                  />
                )}
                {step.status === 'idle' && (
                  <Circle aria-hidden="true" className="h-3 w-3 shrink-0 text-[var(--color-border-control)]" />
                )}
                <span className="text-xs font-semibold text-[var(--color-ink)]">
                  {step.title}
                </span>
              </div>
              {step.meta && (
                <span className="shrink-0 font-mono text-[11px] font-medium text-[var(--color-muted)] tabular-nums">
                  {step.meta}
                </span>
              )}
            </div>
            <div className="mt-0.5 pl-5 font-mono text-[11px] text-[var(--color-muted)]">
              {step.sub}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function ArenaLoadingSkeleton() {
  return (
    <div className="space-y-2.5" aria-hidden="true">
      <div className="skeleton-bar h-16 w-full" />
      <div className="skeleton-bar h-24 w-full" />
      <div className="skeleton-bar h-10 w-2/3" />
    </div>
  );
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[var(--color-ink)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="break-all rounded bg-[var(--color-surface)] px-1 py-0.5 font-mono text-[11px] text-[var(--color-ink)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function FormattedAgentMessage({ text }: { text: string }) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  return (
    <div className="max-w-[65ch] space-y-1.5 text-xs leading-relaxed text-[var(--color-ink)]">
      {lines.map((line, idx) => {
        if (/^#{1,4}\s+/.test(line)) {
          return (
            <h4 key={idx} className="pt-1 text-xs font-semibold text-[var(--color-ink)]">
              {renderInlineMarkdown(line.replace(/^#{1,4}\s+/, ''))}
            </h4>
          );
        }
        if (/^[-*]\s+/.test(line)) {
          return (
            <p key={idx} className="flex gap-1.5 pl-1">
              <span aria-hidden="true" className="text-[var(--color-muted)]">
                •
              </span>
              <span className="min-w-0 break-words">{renderInlineMarkdown(line.slice(2))}</span>
            </p>
          );
        }
        return (
          <p key={idx} className="break-words">
            {renderInlineMarkdown(line)}
          </p>
        );
      })}
    </div>
  );
}

export function DeterministicCard({ deterministic }: { deterministic: DeterministicResult }) {
  return (
    <div
      className={`animate-fade-in rounded-lg border p-3 text-xs ${
        deterministic.hard_block
          ? 'border-[var(--color-crimson)] bg-[var(--color-crimson-soft)]'
          : 'border-[var(--color-hairline)] bg-[var(--color-inset)]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
            {deterministic.hard_block ? (
              <ShieldAlert aria-hidden="true" className="h-4 w-4 text-[var(--color-crimson)]" />
            ) : (
              <ShieldCheck aria-hidden="true" className="h-4 w-4 text-[var(--color-emerald)]" />
            )}
            Policy Rules Check
          </span>
          <span className="block pl-5 font-mono text-[11px] text-[var(--color-muted)]">
            Go deterministic floor
          </span>
        </div>
        <div className="text-right">
          <span
            className={`inline-flex rounded px-2 py-0.5 text-[11px] font-semibold ${
              deterministic.hard_block
                ? 'bg-[var(--color-surface)] text-[var(--color-crimson)]'
                : 'bg-[var(--color-emerald-soft)] text-[var(--color-emerald)]'
            }`}
          >
            {deterministic.hard_block ? 'Blocked' : 'Passed'}
          </span>
          {deterministic.hard_block && (
            <span className="mt-0.5 block font-mono text-[11px] text-[var(--color-muted)]">
              {deterministic.violated_rule}
            </span>
          )}
        </div>
      </div>
      {deterministic.reasons && deterministic.reasons.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 font-mono text-[11px] text-[var(--color-crimson)]">
          {deterministic.reasons.map((r, i) => (
            <li key={i} className="break-words [overflow-wrap:anywhere]">
              {r}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PayoutDryRunCard({ payoutDryRun }: { payoutDryRun: PayoutDryRunResult }) {
  const displayName =
    payoutDryRun.resolved_beneficiary_name ||
    resolveVendorName(payoutDryRun.beneficiary_id) ||
    payoutDryRun.beneficiary_name ||
    payoutDryRun.beneficiary_id;

  return (
    <div className="inset-surface animate-fade-in rounded-lg p-3 text-xs">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold text-[var(--color-ink)]">Pre-Flight Payout Preview</span>
        <div className="flex items-center gap-1.5 font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
          <span className="rounded border border-[var(--color-hairline)] bg-[var(--color-surface)] px-1.5 py-0.5">
            http_payout
          </span>
          <span>{payoutDryRun.latency_ms} ms</span>
        </div>
      </div>
      <dl className="grid grid-cols-1 gap-x-3 gap-y-2 text-xs tabular-nums sm:grid-cols-2">
        <div>
          <dt className="text-[11px] text-[var(--color-muted)]">Beneficiary</dt>
          <dd className="text-xs font-semibold text-[var(--color-ink)]">
            {displayName}
            {payoutDryRun.beneficiary_id && (
              <span className="block break-all font-mono text-[11px] font-normal text-[var(--color-muted)]">
                {payoutDryRun.beneficiary_id}
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-[var(--color-muted)]">Amount</dt>
          <dd className="text-xs font-semibold text-[var(--color-ink)]">
            {formatUSDCUnits(payoutDryRun.amount_units)}
            <span className="block font-mono text-[11px] font-normal text-[var(--color-muted)]">
              {payoutDryRun.amount_units} micro-USD
            </span>
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-[var(--color-muted)]">Endpoint Allowlist</dt>
          <dd
            className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
              payoutDryRun.url_allowlisted
                ? 'text-[var(--color-emerald)]'
                : 'text-[var(--color-crimson)]'
            }`}
          >
            {payoutDryRun.url_allowlisted ? (
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            )}
            {payoutDryRun.url_allowlisted ? 'Allowed' : 'Blocked'}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-[var(--color-muted)]">Policy Cap</dt>
          <dd
            className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
              payoutDryRun.cap_ok ? 'text-[var(--color-emerald)]' : 'text-[var(--color-crimson)]'
            }`}
          >
            {payoutDryRun.cap_ok ? (
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            )}
            {payoutDryRun.cap_ok ? 'Within $1,000 cap' : 'Over cap'}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-[11px] text-[var(--color-muted)]">API Endpoint</dt>
          <dd className="break-all font-mono text-[11px] text-[var(--color-ink)]">
            {payoutDryRun.endpoint}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function DryRunCard({
  dryRun,
  dryRunError,
}: {
  dryRun: EVMDryRunResult | null;
  dryRunError: string | null;
}) {
  const vendorName = resolveVendorName(dryRun?.target_address);
  return (
    <div className="inset-surface animate-fade-in rounded-lg p-3 text-xs">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold text-[var(--color-ink)]">Pre-Flight Transaction Preview</span>
        <div className="flex items-center gap-1.5 font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
          {dryRun?.simulation_method && (
            <span className="rounded border border-[var(--color-hairline)] bg-[var(--color-surface)] px-1.5 py-0.5">
              {dryRun.simulation_method}
            </span>
          )}
          {dryRun && <span>{dryRun.latency_ms} ms</span>}
        </div>
      </div>
      {dryRunError && (
        <p className="font-mono text-[11px] text-[var(--color-amber)]">{dryRunError}</p>
      )}
      {dryRun && (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs tabular-nums">
          <div>
            <dt className="text-[11px] text-[var(--color-muted)]">Block</dt>
            <dd className="font-mono text-[11px] text-[var(--color-ink)]">#{dryRun.block_number}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-[var(--color-muted)]">Est. Gas</dt>
            <dd className="font-mono text-[11px] text-[var(--color-ink)]">
              {dryRun.estimated_gas.toLocaleString()}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-[var(--color-muted)]">Preview Result</dt>
            <dd
              className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                dryRun.call_success ? 'text-[var(--color-emerald)]' : 'text-[var(--color-crimson)]'
              }`}
            >
              {dryRun.call_success ? (
                <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              )}
              {dryRun.call_success ? 'Succeeded' : 'Reverted'}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-[var(--color-muted)]">Wallet Nonce</dt>
            <dd className="font-mono text-[11px] text-[var(--color-ink)]">{dryRun.pending_nonce}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[11px] text-[var(--color-muted)]">Recipient</dt>
            <dd className="text-xs font-semibold text-[var(--color-ink)]">
              {vendorName ?? dryRun.target_address}
              {vendorName && (
                <span className="block break-all font-mono text-[11px] font-normal text-[var(--color-muted)]">
                  {dryRun.target_address}
                </span>
              )}
            </dd>
          </div>
          {dryRun.simulated_logs && dryRun.simulated_logs.length > 0 && (
            <div className="col-span-2">
              <dt className="text-[11px] text-[var(--color-muted)]">Simulated Events</dt>
              <dd className="font-mono text-[11px] text-[var(--color-ink)]">
                {dryRun.simulated_logs.map((l) => l.event_name).join(', ')}
              </dd>
            </div>
          )}
        </dl>
      )}
      <p className="mt-2.5 flex flex-wrap items-baseline justify-between gap-2 border-t border-[var(--color-hairline)] pt-2 text-[11px] text-[var(--color-muted)]">
        <span>Re-checks block state, nonce, and gas reserve right before signing.</span>
        <span className="font-mono text-[11px]">TOCTOU risk mitigation</span>
      </p>
    </div>
  );
}

export function FastPathCard({ fastPath }: { fastPath: FastPathResult }) {
  return (
    <div className="inset-surface animate-fade-in rounded-lg p-3 text-xs">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold text-[var(--color-ink)]">Instant Risk Scan</span>
        <span className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
          gemini-decision-2 · {fastPath.output_tokens} out tokens · {fastPath.latency_ms} ms
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2 tabular-nums">
        <div className="min-w-0">
          <div className="text-[11px] text-[var(--color-muted)]">Injection Risk</div>
          <div
            className={`font-mono text-xs ${
              fastPath.prompt_injection_prob >= 0.5
                ? 'font-semibold text-[var(--color-crimson)]'
                : 'text-[var(--color-ink)]'
            }`}
          >
            {(fastPath.prompt_injection_prob * 100).toFixed(1)}%
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] text-[var(--color-muted)]">Risk Score</div>
          <div className="font-mono text-xs text-[var(--color-ink)]">
            {fastPath.risk_score.toFixed(2)}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] text-[var(--color-muted)]">Safe Read</div>
          <div className="font-mono text-xs text-[var(--color-ink)]">
            {(fastPath.safe_read_prob * 100).toFixed(1)}%
          </div>
        </div>
      </div>
    </div>
  );
}
