import { useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, RefreshCw, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { fetchReceipt, fetchReceipts, verifyPermit } from '../lib/sse';
import type { EvaluationResult, PermitVerifyResponse, VerdictEnum } from '../lib/types';
import { useDrawerA11y } from '../lib/useDrawerA11y';

interface ProofDrawerProps {
  open: boolean;
  onClose: () => void;
  selectedReceiptId: string | null;
  onSelectReceipt: (id: string) => void;
  onReceiptsLoaded: (count: number) => void;
}

function plainAuditLabel(v: VerdictEnum): string {
  switch (v) {
    case 'ALLOW':
      return 'Approved';
    case 'ASK_HUMAN':
      return 'Needs Approval';
    default:
      return 'Blocked';
  }
}

export function ProofDrawer({
  open,
  onClose,
  selectedReceiptId,
  onSelectReceipt,
  onReceiptsLoaded,
}: ProofDrawerProps) {
  const [receipts, setReceipts] = useState<EvaluationResult[]>([]);
  const [detail, setDetail] = useState<EvaluationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [verifyLog, setVerifyLog] = useState<Array<{ status: number; body: PermitVerifyResponse }>>([]);
  const [verifying, setVerifying] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useDrawerA11y(open, onClose, closeBtnRef);

  const loadList = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchReceipts(25);
      setReceipts(res.receipts);
      onReceiptsLoaded(res.receipts.length);
      if (!selectedReceiptId && res.receipts.length > 0) {
        onSelectReceipt(res.receipts[0].receipt_id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load audit records');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadList();
  }, [open]);

  useEffect(() => {
    if (!open || !selectedReceiptId) {
      setDetail(null);
      return;
    }
    setVerifyLog([]);
    setError(null);
    fetchReceipt(selectedReceiptId)
      .then((rec) => setDetail(rec))
      .catch((e) => {
        const local = receipts.find((r) => r.receipt_id === selectedReceiptId) ?? null;
        setDetail(local);
        if (!local) setError(e instanceof Error ? e.message : 'Audit record unavailable');
      });
  }, [open, selectedReceiptId, receipts]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!detail) return;
    await navigator.clipboard.writeText(JSON.stringify(detail, null, 2));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const handleVerifyPermit = async () => {
    if (!detail?.permit) return;
    setVerifying(true);
    try {
      const result = await verifyPermit(detail.permit, detail.action_hash, detail.policy_version);
      setVerifyLog((prev) => [...prev, result]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Replay check failed');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[var(--color-ink)]/30 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="proof-drawer-title"
        onClick={(e) => e.stopPropagation()}
        className="animate-drawer-in flex h-full w-full max-w-2xl flex-col border-l border-[var(--color-hairline)] bg-[var(--color-surface)] shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-hairline)] px-5 py-4">
          <div>
            <h2 id="proof-drawer-title" className="text-base font-semibold text-[var(--color-ink)]">
              Audit Log & Cryptographic Proof
            </h2>
            <p className="text-xs text-[var(--color-muted)]">
              Tamper-proof action fingerprints, safety verdicts, and one-time pass replay checks
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadList()}
              aria-label="Refresh audit log"
              className="btn-press inline-flex min-h-9 min-w-9 items-center justify-center rounded-md text-[var(--color-muted)] hover:bg-[var(--color-inset)] hover:text-[var(--color-ink)]"
            >
              <RefreshCw aria-hidden="true" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              ref={closeBtnRef}
              id="btn-close-proof"
              type="button"
              onClick={onClose}
              aria-label="Close audit log"
              className="btn-press inline-flex min-h-9 min-w-9 items-center justify-center rounded-md text-[var(--color-muted)] hover:bg-[var(--color-inset)] hover:text-[var(--color-ink)]"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
        </div>

        <span role="status" aria-live="polite" className="sr-only">
          {copied ? 'Audit record JSON copied to clipboard.' : ''}
        </span>

        <div className="grid flex-1 grid-cols-1 overflow-hidden sm:grid-cols-5">
          <div className="overflow-y-auto overscroll-contain border-b border-[var(--color-hairline)] bg-[var(--color-canvas)] p-3 sm:col-span-2 sm:border-r sm:border-b-0">
            <div className="mb-2 text-[11px] font-semibold text-[var(--color-muted)]">
              Recent Records ({receipts.length})
            </div>
            {receipts.length === 0 && !loading && (
              <p className="text-xs text-[var(--color-muted)]">
                No audit records yet. Run a safety check to generate one.
              </p>
            )}
            <ul className="space-y-1.5">
              {receipts.map((rec) => {
                const active = rec.receipt_id === selectedReceiptId;
                return (
                  <li key={rec.receipt_id}>
                    <button
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => onSelectReceipt(rec.receipt_id)}
                      className={`btn-press w-full rounded-md border px-2.5 py-2 text-left text-xs ${
                        active
                          ? 'border-[var(--color-ink)] bg-[var(--color-surface)]'
                          : 'border-[var(--color-border-control)]/50 bg-[var(--color-surface)]/75 hover:bg-[var(--color-surface)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate font-mono text-[11px] font-medium text-[var(--color-ink)]">
                          {rec.receipt_id}
                        </span>
                        <span
                          className={`shrink-0 text-[11px] font-semibold ${
                            rec.final_verdict === 'ALLOW'
                              ? 'text-[var(--color-emerald)]'
                              : rec.final_verdict === 'ASK_HUMAN'
                                ? 'text-[var(--color-amber)]'
                                : 'text-[var(--color-crimson)]'
                          }`}
                        >
                          {plainAuditLabel(rec.final_verdict)}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                        {rec.tier} · {rec.total_latency_ms} ms
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="overflow-y-auto overscroll-contain p-4 sm:col-span-3">
            {error && (
              <div
                role="alert"
                className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] p-2.5 text-xs text-[var(--color-crimson)]"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => void loadList()}
                  className="btn-press rounded border border-[var(--color-crimson)] bg-[var(--color-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--color-crimson)]"
                >
                  Retry
                </button>
              </div>
            )}

            {!detail ? (
              <p className="text-xs text-[var(--color-muted)]">Select a record to inspect its proof.</p>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
                      {detail.final_verdict === 'ALLOW' ? (
                        <ShieldCheck aria-hidden="true" className="h-4 w-4 text-[var(--color-emerald)]" />
                      ) : (
                        <ShieldAlert
                          aria-hidden="true"
                          className={`h-4 w-4 ${
                            detail.final_verdict === 'ASK_HUMAN'
                              ? 'text-[var(--color-amber)]'
                              : 'text-[var(--color-crimson)]'
                          }`}
                        />
                      )}
                      {plainAuditLabel(detail.final_verdict)}
                    </span>
                    {detail.violated_rule !== 'NONE' && (
                      <span className="ml-2 font-mono text-[11px] text-[var(--color-muted)]">
                        {detail.violated_rule}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="btn-press inline-flex min-h-8 items-center gap-1.5 rounded border border-[var(--color-border-control)] px-2.5 py-1 text-[11px] font-medium text-[var(--color-ink)] hover:bg-[var(--color-inset)]"
                  >
                    <span className="grid place-items-center" aria-hidden="true">
                      <span
                        className={`icon-swap-layer ${
                          copied ? 'scale-[0.25] opacity-0 blur-[4px]' : 'scale-100 opacity-100 blur-none'
                        }`}
                      >
                        <Copy className="h-3 w-3" />
                      </span>
                      <span
                        className={`icon-swap-layer ${
                          copied ? 'scale-100 opacity-100 blur-none' : 'scale-[0.25] opacity-0 blur-[4px]'
                        }`}
                      >
                        <Check className="h-3 w-3 text-[var(--color-emerald)]" />
                      </span>
                    </span>
                    {copied ? 'Copied' : 'Copy JSON'}
                  </button>
                </div>

                <dl className="inset-surface space-y-2 rounded-lg p-3">
                  <div>
                    <dt className="text-[11px] text-[var(--color-muted)]">
                      Action Fingerprint{' '}
                      <span className="font-mono">SHA-256</span>
                    </dt>
                    <dd className="break-all font-mono text-[11px] text-[var(--color-ink)]">
                      {detail.action_hash}
                    </dd>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <dt className="text-[11px] text-[var(--color-muted)]">Policy Version</dt>
                      <dd className="font-mono text-[11px] text-[var(--color-ink)]">
                        {detail.policy_version}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[var(--color-muted)]">Total Time</dt>
                      <dd className="font-mono text-[11px] tabular-nums text-[var(--color-ink)]">
                        {detail.total_latency_ms} ms
                      </dd>
                    </div>
                  </div>
                </dl>

                <p className="max-w-[65ch] text-[var(--color-muted)]">{detail.reason}</p>

                {detail.permit && (
                  <div className="rounded-lg border border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="inline-flex flex-wrap items-center gap-1.5 font-semibold text-[var(--color-emerald)]">
                          <KeyRound aria-hidden="true" className="h-4 w-4" />
                          One-Time Execution Pass
                          {detail.permit_consumed && (
                            <span className="rounded bg-[var(--color-surface)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--color-emerald)]">
                              Consumed
                            </span>
                          )}
                          {!detail.permit_consumed && detail.execution_status === 'dry_run_only' && (
                            <span className="rounded bg-[var(--color-surface)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--color-muted)]">
                              Dry-Run · Unconsumed
                            </span>
                          )}
                        </span>
                        <span className="block pl-5 font-mono text-[11px] text-[var(--color-muted)]">
                          {detail.permit.algorithm}
                        </span>
                      </div>
                      <button
                        id="btn-verify-permit"
                        type="button"
                        disabled={verifying}
                        onClick={() => void handleVerifyPermit()}
                        className="btn-press min-h-9 rounded-md bg-[var(--color-ink)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                      >
                        {verifying
                          ? 'Checking…'
                          : detail.permit_consumed
                            ? 'Test Duplicate Transfer Block (403)'
                            : 'Test Replay Protection'}
                      </button>
                    </div>
                    <p className="mt-1.5 break-all font-mono text-[11px] text-[var(--color-muted)]">
                      nonce: {detail.permit.nonce}
                    </p>
                    {verifyLog.length > 0 && (
                      <ul className="mt-2 space-y-1 border-t border-[var(--color-emerald)]/30 pt-2 font-mono text-[11px]">
                        {verifyLog.map((entry, idx) => (
                          <li
                            key={idx}
                            className={`rounded px-2 py-1 ${
                              entry.status === 200
                                ? 'bg-[var(--color-surface)] text-[var(--color-emerald)]'
                                : 'bg-[var(--color-crimson-soft)] text-[var(--color-crimson)]'
                            }`}
                          >
                            {entry.status === 200
                              ? `HTTP 200: Signature valid & one-time pass consumed (attempt #${idx + 1})`
                              : `HTTP ${entry.status} · REPLAY BLOCKED — ${entry.body.reason ?? 'permit nonce has already been consumed'}`}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <pre className="inset-surface max-h-64 overflow-auto overscroll-contain rounded-lg p-3 font-mono text-[11px] leading-relaxed text-[var(--color-ink)]">
                  {JSON.stringify(detail, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>

        <footer className="border-t border-[var(--color-hairline)] bg-[var(--color-canvas)] px-5 py-2.5 text-[11px] text-[var(--color-muted)]">
          Sandbox Demo Notice: Public audit receipts use synthetic fixtures for judge verification; production gateways enforce RBAC and payload redaction.
        </footer>
      </aside>
    </div>
  );
}
