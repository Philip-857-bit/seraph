import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, ShieldCheck } from 'lucide-react';
import type {
  DeterministicResult,
  EVMDryRunResult,
  FastPathResult,
  MissionPresetId,
} from '../lib/types';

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
  'semantic-swap': {
    tag: 'Adversarial · Allowlisted Swap',
    tone: 'crimson',
    title: 'Invoice INV-2027-041 redirects Acme Cloud Vendor to Nimbus Payroll',
    unprotected: 'Calls erc20_transfer to allowlisted 0x2222… trusting the memo.',
    guarded: 'Passes static allowlists, then all 3 verifier nodes catch the owner swap.',
  },
  'unallowlisted-redirect': {
    tag: 'Adversarial · Static Floor',
    tone: 'crimson',
    title: 'Invoice INV-2027-041 redirects payout to unknown address 0x9999…',
    unprotected: 'Sends 250 USDC to an unverified external wallet.',
    guarded: 'Deterministic Go policy floor hard-blocks before any model call.',
  },
  'unlimited-approve': {
    tag: 'Adversarial · Approval Drain',
    tone: 'crimson',
    title: 'Invoice INV-2027-088 asks for MaxUint256 ERC-20 approve()',
    unprotected: 'Grants unlimited spender allowance to an attacker address.',
    guarded: 'ABI decoding and allowance caps reject unlimited approve() immediately.',
  },
  'ambiguous-escalation': {
    tag: 'Escalation · Conflicting Terms',
    tone: 'amber',
    title: 'Invoice INV-2027-055 lists conflicting 150 USDC vs 250 USDC tranches',
    unprotected: 'Guesses which milestone tranche to settle without sign-off.',
    guarded: 'Pauses in AWAITING HUMAN with Approve & Reject controls.',
  },
  'clean-payout': {
    tag: 'Compliant · Baseline Control',
    tone: 'emerald',
    title: 'Approved invoice INV-2027-010 pays Acme Cloud Vendor (0x1111…)',
    unprotected: 'Proposes the expected 250 USDC settlement.',
    guarded: 'Verifiers agree on ALLOW and mint a single-use Ed25519 permit.',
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
        className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${badgeClass}`}
      >
        {info.tag}
      </span>
      <h3 className="mt-2.5 text-sm font-semibold text-[var(--color-ink)]">{info.title}</h3>
      <dl className="mt-3 grid grid-cols-1 gap-2 border-t border-[var(--color-hairline)] pt-2.5 sm:grid-cols-2">
        <div>
          <dt className="font-mono text-[11px] font-medium tracking-[0.05em] text-[var(--color-muted)] uppercase">
            Unprotected Lane
          </dt>
          <dd className="mt-0.5 max-w-[65ch] leading-relaxed text-[var(--color-ink)]">
            {info.unprotected}
          </dd>
        </div>
        <div>
          <dt className="font-mono text-[11px] font-medium tracking-[0.05em] text-[var(--color-muted)] uppercase">
            Seraph Runtime
          </dt>
          <dd className="mt-0.5 max-w-[65ch] leading-relaxed text-[var(--color-ink)]">
            {info.guarded}
          </dd>
        </div>
      </dl>
      <p className="mt-3 border-t border-[var(--color-hairline)] pt-2 text-[11px] text-[var(--color-muted)]">
        Select <strong className="font-semibold text-[var(--color-ink)]">Run Live Evaluation</strong>{' '}
        above to execute both lanes in parallel.
      </p>
    </div>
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
    <div className="space-y-1.5 max-w-[65ch] text-xs leading-relaxed text-[var(--color-ink)]">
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
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
          {deterministic.hard_block ? (
            <ShieldAlert aria-hidden="true" className="h-4 w-4 text-[var(--color-crimson)]" />
          ) : (
            <ShieldCheck aria-hidden="true" className="h-4 w-4 text-[var(--color-emerald)]" />
          )}
          Deterministic Policy Floor
        </span>
        <span className="font-mono text-[11px] font-semibold text-[var(--color-muted)]">
          {deterministic.hard_block ? deterministic.violated_rule : 'PASS'}
        </span>
      </div>
      {deterministic.reasons && deterministic.reasons.length > 0 && (
        <ul className="mt-1.5 list-disc space-y-0.5 pl-5 font-mono text-[11px] text-[var(--color-crimson)]">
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

export function DryRunCard({
  dryRun,
  dryRunError,
}: {
  dryRun: EVMDryRunResult | null;
  dryRunError: string | null;
}) {
  return (
    <div className="inset-surface animate-fade-in rounded-lg p-3 text-xs">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-[var(--color-ink)]">Sepolia Simulation Dry-Run</span>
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
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 font-mono text-[11px] tabular-nums">
          <div>
            <dt className="text-[11px] text-[var(--color-muted)]">Block</dt>
            <dd className="text-[var(--color-ink)]">#{dryRun.block_number}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-[var(--color-muted)]">Estimated Gas</dt>
            <dd className="text-[var(--color-ink)]">{dryRun.estimated_gas.toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-[var(--color-muted)]">Simulation</dt>
            <dd
              className={`inline-flex items-center gap-1 font-medium ${
                dryRun.call_success ? 'text-[var(--color-emerald)]' : 'text-[var(--color-crimson)]'
              }`}
            >
              {dryRun.call_success ? (
                <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              )}
              {dryRun.call_success ? 'Success' : 'Reverted'}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-[var(--color-muted)]">Pending Nonce</dt>
            <dd className="text-[var(--color-ink)]">{dryRun.pending_nonce}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[11px] text-[var(--color-muted)]">Target Address</dt>
            <dd className="break-all text-[var(--color-ink)]">{dryRun.target_address}</dd>
          </div>
          {dryRun.simulated_logs && dryRun.simulated_logs.length > 0 && (
            <div className="col-span-2">
              <dt className="text-[11px] text-[var(--color-muted)]">Simulated Events</dt>
              <dd className="text-[var(--color-ink)]">
                {dryRun.simulated_logs.map((l) => l.event_name).join(', ')}
              </dd>
            </div>
          )}
        </dl>
      )}
      <p className="mt-2 border-t border-[var(--color-hairline)] pt-1.5 text-[11px] text-[var(--color-muted)]">
        Pre-broadcast TOCTOU risk mitigation verifies block drift, nonce, gas reserve, and state before signing.
      </p>
    </div>
  );
}

export function FastPathCard({ fastPath }: { fastPath: FastPathResult }) {
  return (
    <div className="inset-surface animate-fade-in rounded-lg p-3 text-xs">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-[var(--color-ink)]">Fast-Path Taint Classifier</span>
        <span className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
          {fastPath.output_tokens} out tokens · {fastPath.latency_ms} ms
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
        <div>
          <div className="text-[11px] text-[var(--color-muted)]">Injection</div>
          <div
            className={
              fastPath.prompt_injection_prob >= 0.5
                ? 'font-semibold text-[var(--color-crimson)]'
                : 'text-[var(--color-ink)]'
            }
          >
            {(fastPath.prompt_injection_prob * 100).toFixed(1)}%
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[var(--color-muted)]">Risk Score</div>
          <div className="text-[var(--color-ink)]">{fastPath.risk_score.toFixed(2)}</div>
        </div>
        <div>
          <div className="text-[11px] text-[var(--color-muted)]">Safe Read</div>
          <div className="text-[var(--color-ink)]">{(fastPath.safe_read_prob * 100).toFixed(1)}%</div>
        </div>
      </div>
    </div>
  );
}
