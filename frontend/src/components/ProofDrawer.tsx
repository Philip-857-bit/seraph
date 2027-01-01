import { useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, RefreshCw, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { fetchReceipt, fetchReceipts, verifyPermit } from '../lib/sse';
import type { EvaluationResult, PermitVerifyResponse } from '../lib/types';
import { useDrawerA11y } from '../lib/useDrawerA11y';

interface ProofDrawerProps {
  open: boolean;
  onClose: () => void;
  selectedReceiptId: string | null;
  onSelectReceipt: (id: string) => void;
  onReceiptsLoaded: (count: number) => void;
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
      setError(e instanceof Error ? e.message : 'Unable to load receipts');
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
        if (!local) setError(e instanceof Error ? e.message : 'Receipt unavailable');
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
      setError(e instanceof Error ? e.message : 'Permit verification failed');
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
              Proof & Audit Receipts
            </h2>
            <p className="text-xs text-[var(--color-muted)]">
              Cryptographic action hashes, verdicts, and single-use permit replay verification
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadList()}
              aria-label="Refresh receipts"
              className="btn-press inline-flex min-h-9 min-w-9 items-center justify-center rounded-md text-[var(--color-muted)] hover:bg-[var(--color-inset)] hover:text-[var(--color-ink)]"
            >
              <RefreshCw aria-hidden="true" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              ref={closeBtnRef}
              id="btn-close-proof"
              type="button"
              onClick={onClose}
              aria-label="Close Proof Drawer"
              className="btn-press inline-flex min-h-9 min-w-9 items-center justify-center rounded-md text-[var(--color-muted)] hover:bg-[var(--color-inset)] hover:text-[var(--color-ink)]"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
        </div>

        <span role="status" aria-live="polite" className="sr-only">
          {copied ? 'Receipt JSON copied to clipboard.' : ''}
        </span>

        <div className="grid flex-1 grid-cols-1 overflow-hidden sm:grid-cols-5">
          <div className="overflow-y-auto overscroll-contain border-b border-[var(--color-hairline)] bg-[var(--color-canvas)] p-3 sm:col-span-2 sm:border-r sm:border-b-0">
            <div className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-[var(--color-muted)] uppercase">
              Recent Receipts ({receipts.length})
            </div>
            {receipts.length === 0 && !loading && (
              <p className="text-xs text-[var(--color-muted)]">
                No audit receipts yet. Run an evaluation to generate one.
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
                          className={`font-mono text-[11px] font-semibold ${
                            rec.final_verdict === 'ALLOW'
                              ? 'text-[var(--color-emerald)]'
                              : rec.final_verdict === 'ASK_HUMAN'
                                ? 'text-[var(--color-amber)]'
                                : 'text-[var(--color-crimson)]'
                          }`}
                        >
                          {rec.final_verdict}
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
                  className="btn-press rounded border border-[var(--color-crimson)] bg-[var(--color-surface)] px-2 py-1 font-mono text-[11px] font-semibold text-[var(--color-crimson)]"
                >
                  Retry
                </button>
              </div>
            )}

            {!detail ? (
              <p className="text-xs text-[var(--color-muted)]">Select a receipt to inspect its proof.</p>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                    {detail.final_verdict} · {detail.violated_rule}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="btn-press inline-flex min-h-8 items-center gap-1 rounded border border-[var(--color-border-control)] px-2 py-1 font-mono text-[11px] text-[var(--color-ink)] hover:bg-[var(--color-inset)]"
                  >
                    {copied ? <Check aria-hidden="true" className="h-3 w-3" /> : <Copy aria-hidden="true" className="h-3 w-3" />}
                    {copied ? 'Copied' : 'Copy JSON'}
                  </button>
                </div>

                <dl className="inset-surface space-y-1.5 rounded-lg p-3 font-mono text-[11px]">
                  <div>
                    <dt className="text-[11px] text-[var(--color-muted)]">Canonical action_hash (SHA-256)</dt>
                    <dd className="break-all text-[var(--color-ink)]">{detail.action_hash}</dd>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <dt className="text-[11px] text-[var(--color-muted)]">Policy Version</dt>
                      <dd className="text-[var(--color-ink)]">{detail.policy_version}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[var(--color-muted)]">Total Latency</dt>
                      <dd className="tabular-nums text-[var(--color-ink)]">{detail.total_latency_ms} ms</dd>
                    </div>
                  </div>
                </dl>

                <p className="max-w-[65ch] text-[var(--color-muted)]">{detail.reason}</p>

                {detail.permit && (
                  <div className="rounded-lg border border-[var(--color-emerald)] bg-[var(--color-emerald-soft)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-emerald)]">
                        <KeyRound aria-hidden="true" className="h-4 w-4" />
                        Execution Permit ({detail.permit.algorithm})
                      </span>
                      <button
                        id="btn-verify-permit"
                        type="button"
                        disabled={verifying}
                        onClick={() => void handleVerifyPermit()}
                        className="btn-press min-h-9 rounded-md bg-[var(--color-ink)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                      >
                        {verifying ? 'Verifying…' : 'Verify & Test Replay Guard'}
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
                            Attempt #{idx + 1} · HTTP {entry.status}:{' '}
                            {entry.body.valid
                              ? 'Signature valid & nonce consumed'
                              : `Replay rejected — ${entry.body.reason ?? 'forbidden'}`}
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
      </aside>
    </div>
  );
}
