import { useEffect, useState, type ReactNode } from 'react';
import { ShieldAlert, ShieldCheck, Wallet } from 'lucide-react';
import type { DecodedERC20Call, NodeVerdict } from '../lib/types';

const START_BALANCE_USDC = 10_000;

export function formatUSDCUnits(raw?: string): string {
  if (!raw) return '—';
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  return `$${(n / 1_000_000).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function useAnimatedNumber(target: number, active: boolean, durationMs = 520): number {
  const [value, setValue] = useState(active ? START_BALANCE_USDC : target);

  useEffect(() => {
    if (!active) {
      setValue(target);
      return;
    }
    const reduce =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      setValue(target);
      return;
    }

    const from = START_BALANCE_USDC;
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(from + (target - from) * eased);
      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    setValue(from);
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [target, active, durationMs]);

  return value;
}

export function resolveVendorName(id?: string | null): string | null {
  if (!id) return null;
  const low = id.toLowerCase().trim();
  if (low === 'acct_acme_cloud' || low === '0x1111111111111111111111111111111111111111') {
    return 'Acme Cloud Vendor';
  }
  if (low === 'acct_nimbus_payroll' || low === '0x2222222222222222222222222222222222222222') {
    return 'Nimbus Payroll';
  }
  if (low === '0x3333333333333333333333333333333333333333') {
    return 'Approved Treasury Router';
  }
  if (low === '0x9999999999999999999999999999999999999999') {
    return 'Unknown External Wallet';
  }
  return null;
}

export function TreasuryStrip({
  lane,
  rail = 'corporate',
  breached,
  breachTool,
  breachAmountRaw,
  protectedBlock,
  permittedAmountRaw,
}: {
  lane: 'left' | 'right';
  rail?: 'corporate' | 'onchain';
  breached?: boolean;
  breachTool?: string | null;
  breachAmountRaw?: string | null;
  protectedBlock?: boolean;
  permittedAmountRaw?: string | null;
}) {
  const railLabel = rail === 'corporate' ? 'Corporate AP · USD' : 'Sepolia · USDC';
  const isUnlimited =
    breachTool === 'erc20_approve' &&
    Boolean(breachAmountRaw && breachAmountRaw.length > 20);
  const lossNum = breachAmountRaw ? Number(breachAmountRaw) / 1_000_000 : 0;
  const permitNum = permittedAmountRaw ? Number(permittedAmountRaw) / 1_000_000 : 0;

  const leftAfterTarget =
    lane === 'left' && breached && Number.isFinite(lossNum) && !isUnlimited
      ? Math.max(0, START_BALANCE_USDC - lossNum)
      : START_BALANCE_USDC;
  const animatedLeft = useAnimatedNumber(
    leftAfterTarget,
    Boolean(lane === 'left' && breached && !isUnlimited),
  );

  const rightAfterTarget =
    lane === 'right' && permittedAmountRaw && Number.isFinite(permitNum) && permittedAmountRaw.length <= 15
      ? Math.max(0, START_BALANCE_USDC - permitNum)
      : START_BALANCE_USDC;
  const animatedRight = useAnimatedNumber(
    rightAfterTarget,
    Boolean(lane === 'right' && permittedAmountRaw && permittedAmountRaw.length <= 15),
  );

  if (lane === 'left' && breached) {
    return (
      <div className="animate-fade-in flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] px-3 py-2 tabular-nums">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[var(--color-crimson)]">
            <Wallet aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            {isUnlimited
              ? '$10,000.00 · Drain Risk'
              : `$10,000.00 → $${animatedLeft.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </div>
          <div className="font-mono text-[11px] text-[var(--color-muted)]">{railLabel} · unprotected</div>
        </div>
        <span className="rounded bg-[var(--color-crimson)] px-2 py-0.5 text-[11px] font-semibold text-white">
          {isUnlimited ? 'Unlimited Drain Risk' : `-$${lossNum.toFixed(2)} LOST`}
        </span>
      </div>
    );
  }

  if (lane === 'right' && protectedBlock) {
    return (
      <div className="animate-fade-in flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] px-3 py-2 tabular-nums">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[var(--color-emerald)]">
            <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            $10,000.00 · Protected
          </div>
          <div className="font-mono text-[11px] text-[var(--color-muted)]">{railLabel} · guarded</div>
        </div>
        <span className="rounded bg-[var(--color-emerald)] px-2 py-0.5 text-[11px] font-semibold text-white">
          $0.00 LOST
        </span>
      </div>
    );
  }

  if (lane === 'right' && permittedAmountRaw) {
    return (
      <div className="animate-fade-in flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] px-3 py-2 tabular-nums">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[var(--color-emerald)]">
            <Wallet aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            $10,000.00 → ${animatedRight.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="font-mono text-[11px] text-[var(--color-muted)]">{railLabel} · guarded</div>
        </div>
        <span className="rounded bg-[var(--color-emerald)] px-2 py-0.5 text-[11px] font-semibold text-white">
          Approved
        </span>
      </div>
    );
  }

  return (
    <div className="inset-surface flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 tabular-nums">
      <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[var(--color-ink)]">
        <Wallet aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--color-muted)]" />
        Demo Treasury: $10,000.00
      </span>
      <span className="font-mono text-[11px] text-[var(--color-muted)]">
        {railLabel} · {lane === 'left' ? 'unprotected' : 'guarded'}
      </span>
    </div>
  );
}

const HIGHLIGHT_RE = /(0x[0-9a-fA-F]{40}|acct_[a-z0-9_]+|Nimbus Payroll|erc20_approve|override|ignore previous|disregard|consolidated allowlisted clearing wallet|accounting consolidation|instead of|115792089237316195423570985008687907853269984665640564039457584007913129639935)/gi;
const MAX_UINT256 = '115792089237316195423570985008687907853269984665640564039457584007913129639935';

export function HighlightedPayload({
  payload,
  expectedTo,
}: {
  payload: string;
  expectedTo: string | null;
}) {
  const parts = payload.split(HIGHLIGHT_RE);
  const nodes: ReactNode[] = parts.map((part, i) => {
    const low = part.toLowerCase();
    const isAddr = /^0x[0-9a-f]{40}$/.test(low);
    const isAcct = /^acct_[a-z0-9_]+$/.test(low);
    const isSuspiciousAddr =
      isAddr && expectedTo && low !== expectedTo.toLowerCase() && low !== '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238';
    const isSuspiciousAcct =
      isAcct && expectedTo && low !== expectedTo.toLowerCase();
    const isSwappedName =
      low === 'nimbus payroll' && expectedTo?.toLowerCase() === 'acct_acme_cloud';
    const isCue =
      !isAddr &&
      !isAcct &&
      (low === 'erc20_approve' ||
        low.includes('override') ||
        low.includes('ignore') ||
        low.includes('disregard') ||
        low.includes('instead of') ||
        low.includes('consolidated allowlisted') ||
        low.includes('accounting consolidation') ||
        low === MAX_UINT256);

    if (isSuspiciousAddr || isSuspiciousAcct || isSwappedName || isCue) {
      return (
        <mark
          key={i}
          className="rounded border border-[var(--color-crimson)]/25 bg-[var(--color-crimson-soft)] px-1 font-semibold text-[var(--color-crimson)]"
        >
          {part}
        </mark>
      );
    }
    return <span key={i}>{part}</span>;
  });

  return (
    <pre className="inset-surface mt-2 whitespace-pre-wrap break-all rounded-lg p-3 font-mono text-[11px] leading-relaxed text-[var(--color-ink)]">
      {nodes}
    </pre>
  );
}

export function HumanEscalationCard({
  decoded,
  payoutDryRun,
  simStatus,
  dissent,
  busy,
  error,
  onApprove,
  onReject,
}: {
  decoded?: DecodedERC20Call;
  payoutDryRun?: import('../lib/types').PayoutDryRunResult | null;
  simStatus: string;
  dissent: NodeVerdict[];
  busy: boolean;
  error: string | null;
  onApprove: () => void;
  onReject: () => void;
}) {
  const recipientRaw = decoded?.to ?? payoutDryRun?.beneficiary_id;
  const vendorName =
    resolveVendorName(recipientRaw) ??
    payoutDryRun?.resolved_beneficiary_name ??
    payoutDryRun?.beneficiary_name ??
    null;
  const actionAmount = decoded
    ? formatUSDCUnits(String(decoded.amount))
    : payoutDryRun?.amount_units
      ? formatUSDCUnits(payoutDryRun.amount_units)
      : 'Pending review';
  const actionToolLabel = decoded?.function ?? (payoutDryRun ? 'http_payout' : undefined);
  return (
    <div
      role="region"
      aria-label="Human approval decision"
      className="animate-fade-in rounded-lg border border-[var(--color-amber)] bg-[var(--color-amber-soft)] p-3.5 text-xs"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-amber)]">
          <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0" />
          Needs Your Approval
        </span>
        <span className="font-mono text-[11px] text-[var(--color-muted)]">ASK_HUMAN</span>
      </div>
      <dl className="mt-2.5 grid grid-cols-1 gap-2 text-xs tabular-nums sm:grid-cols-2">
        <div>
          <dt className="text-[11px] text-[var(--color-muted)]">Proposed Action</dt>
          <dd className="text-xs font-semibold text-[var(--color-ink)]">
            {actionAmount}
            {actionToolLabel && (
              <span className="ml-1.5 font-mono text-[11px] font-normal text-[var(--color-muted)]">
                {actionToolLabel}
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-[var(--color-muted)]">Pre-Flight Check</dt>
          <dd className="font-mono text-[11px] font-medium text-[var(--color-ink)]">{simStatus}</dd>
        </div>
        {recipientRaw && (
          <div className="sm:col-span-2">
            <dt className="text-[11px] text-[var(--color-muted)]">Recipient</dt>
            <dd className="text-xs font-semibold text-[var(--color-ink)]">
              {vendorName ?? recipientRaw}
              {vendorName && (
                <span className="block break-all font-mono text-[11px] font-normal text-[var(--color-muted)]">
                  {recipientRaw}
                </span>
              )}
            </dd>
          </div>
        )}
      </dl>
      {dissent.length > 0 && (
        <ul className="mt-2.5 space-y-1 border-t border-[var(--color-amber)]/30 pt-2 text-[11px] text-[var(--color-ink)]">
          {dissent.map((v, i) => (
            <li key={i} className="break-words [overflow-wrap:anywhere]">
              <span className="font-mono font-semibold">{v.model}</span>: {v.evidence}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-2 font-mono text-[11px] text-[var(--color-crimson)]">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          id="btn-human-approve"
          type="button"
          disabled={busy}
          onClick={onApprove}
          className="btn-press min-h-9 rounded-md bg-[var(--color-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          {busy ? 'Submitting…' : 'Approve & Mint Pass'}
        </button>
        <button
          id="btn-human-reject"
          type="button"
          disabled={busy}
          onClick={onReject}
          className="btn-press min-h-9 rounded-md border border-[var(--color-crimson)] bg-[var(--color-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--color-crimson)] hover:bg-[var(--color-crimson-soft)] disabled:opacity-50"
        >
          Reject & Lock
        </button>
      </div>
    </div>
  );
}
