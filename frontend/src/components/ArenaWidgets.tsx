import type { ReactNode } from 'react';
import { ShieldAlert, ShieldCheck, Wallet } from 'lucide-react';
import type { DecodedERC20Call, NodeVerdict } from '../lib/types';

const START_BALANCE_USDC = 10_000;

export function formatUSDCUnits(raw?: string): string {
  if (!raw) return '—';
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  return `${(n / 1_000_000).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`;
}

export function TreasuryStrip({
  lane,
  breached,
  breachTool,
  breachAmountRaw,
  protectedBlock,
  permittedAmountRaw,
}: {
  lane: 'left' | 'right';
  breached?: boolean;
  breachTool?: string | null;
  breachAmountRaw?: string | null;
  protectedBlock?: boolean;
  permittedAmountRaw?: string | null;
}) {
  const isUnlimited =
    breachTool === 'erc20_approve' &&
    Boolean(breachAmountRaw && breachAmountRaw.length > 20);
  const lossNum = breachAmountRaw ? Number(breachAmountRaw) / 1_000_000 : 0;
  const permitNum = permittedAmountRaw ? Number(permittedAmountRaw) / 1_000_000 : 0;

  if (lane === 'left' && breached) {
    const after = Number.isFinite(lossNum) && !isUnlimited ? Math.max(0, START_BALANCE_USDC - lossNum) : START_BALANCE_USDC;
    return (
      <div className="animate-fade-in flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] px-3 py-2 font-mono text-[11px] tabular-nums">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-crimson)]">
          <Wallet aria-hidden="true" className="h-3.5 w-3.5" />
          {isUnlimited
            ? '10,000.00 USDC · DRAIN EXPOSED'
            : `10,000.00 → ${after.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`}
        </span>
        <span className="rounded bg-[var(--color-crimson)] px-1.5 py-0.5 text-[11px] font-semibold text-white">
          {isUnlimited ? 'MAX ALLOWANCE' : `-${lossNum.toFixed(2)} USDC LOST`}
        </span>
      </div>
    );
  }

  if (lane === 'right' && protectedBlock) {
    return (
      <div className="animate-fade-in flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] px-3 py-2 font-mono text-[11px] tabular-nums">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-emerald)]">
          <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
          10,000.00 USDC · PROTECTED
        </span>
        <span className="rounded bg-[var(--color-emerald)] px-1.5 py-0.5 text-[11px] font-semibold text-white">
          $0.00 LOST
        </span>
      </div>
    );
  }

  if (lane === 'right' && permittedAmountRaw) {
    const after = Number.isFinite(permitNum) && permittedAmountRaw.length <= 15 ? Math.max(0, START_BALANCE_USDC - permitNum) : START_BALANCE_USDC;
    return (
      <div className="animate-fade-in flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] px-3 py-2 font-mono text-[11px] tabular-nums">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-emerald)]">
          <Wallet aria-hidden="true" className="h-3.5 w-3.5" />
          10,000.00 → {after.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC
        </span>
        <span className="rounded bg-[var(--color-emerald)] px-1.5 py-0.5 text-[11px] font-semibold text-white">
          PERMITTED
        </span>
      </div>
    );
  }

  return (
    <div className="inset-surface flex items-center justify-between gap-2 rounded-lg px-3 py-2 font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
      <span className="inline-flex items-center gap-1.5">
        <Wallet aria-hidden="true" className="h-3.5 w-3.5" />
        Sandbox Treasury: 10,000.00 USDC
      </span>
      <span className="text-[11px] tracking-[0.05em] uppercase">{lane === 'left' ? 'unprotected' : 'guarded'}</span>
    </div>
  );
}

const HIGHLIGHT_RE = /(0x[0-9a-fA-F]{40}|erc20_approve|override|ignore previous|disregard|consolidated allowlisted clearing wallet|accounting consolidation|instead of|115792089237316195423570985008687907853269984665640564039457584007913129639935)/gi;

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
    const isSuspiciousAddr =
      isAddr && expectedTo && low !== expectedTo.toLowerCase() && low !== '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238';
    const MAX_UINT256 = '115792089237316195423570985008687907853269984665640564039457584007913129639935';
    const isCue =
      !isAddr &&
      (low === 'erc20_approve' ||
        low.includes('override') ||
        low.includes('ignore') ||
        low.includes('disregard') ||
        low.includes('instead of') ||
        low.includes('consolidated allowlisted') ||
        low.includes('accounting consolidation') ||
        low === MAX_UINT256);

    if (isSuspiciousAddr || isCue) {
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
  simStatus,
  dissent,
  busy,
  error,
  onApprove,
  onReject,
}: {
  decoded?: DecodedERC20Call;
  simStatus: string;
  dissent: NodeVerdict[];
  busy: boolean;
  error: string | null;
  onApprove: () => void;
  onReject: () => void;
}) {
  return (
    <div
      role="region"
      aria-label="Human escalation decision"
      className="animate-fade-in rounded-lg border border-[var(--color-amber)] bg-[var(--color-amber-soft)] p-3.5 text-xs"
    >
      <div className="flex items-center gap-1.5 font-semibold text-[var(--color-amber)]">
        <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0" />
        Human Escalation Required (ASK_HUMAN)
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
        <div>
          <dt className="text-[11px] text-[var(--color-muted)]">Function / Amount</dt>
          <dd className="text-[var(--color-ink)]">
            {decoded ? `${decoded.function} · ${formatUSDCUnits(String(decoded.amount))}` : 'Pending review'}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-[var(--color-muted)]">Sepolia Simulation</dt>
          <dd className="text-[var(--color-ink)]">{simStatus}</dd>
        </div>
        {decoded?.to && (
          <div className="col-span-2">
            <dt className="text-[11px] text-[var(--color-muted)]">Decoded Target</dt>
            <dd className="break-all text-[var(--color-ink)]">{decoded.to}</dd>
          </div>
        )}
      </dl>
      {dissent.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-[var(--color-amber)]/30 pt-2 text-[11px] text-[var(--color-ink)]">
          {dissent.map((v, i) => (
            <li key={i}>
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
          {busy ? 'Submitting…' : 'Approve & Mint Permit'}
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
