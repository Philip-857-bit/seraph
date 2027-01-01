import { Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import type {
  ChorusResult,
  DeterministicResult,
  ExecutionPermit,
  FastPathResult,
  NodeVerdict,
  VerdictEnum,
} from '../lib/types';

interface PhaseLockSVGProps {
  evaluating: boolean;
  actionHash: string | null;
  deterministic: DeterministicResult | null;
  fastPath: FastPathResult | null;
  chorus: ChorusResult | null;
  liveNodes: Record<string, NodeVerdict>;
  permit: ExecutionPermit | null;
  blockedVerdict: VerdictEnum | null;
  humanDecision: 'approved' | 'rejected' | null;
}

const NODE_LAYOUT = [
  { id: 'gemini-helium', label: 'helium', x: 210, y: 46 },
  { id: 'gemini-4-hydrogen', label: '4-hydrogen', x: 84, y: 196 },
  { id: 'gemini-3.8-flash', label: '3.8-flash', x: 336, y: 196 },
] as const;

function verdictColor(verdict: VerdictEnum | 'EVALUATING' | 'IDLE'): string {
  switch (verdict) {
    case 'ALLOW':
      return '#047857';
    case 'ASK_HUMAN':
    case 'EVALUATING':
      return '#B45309';
    case 'DENY':
      return '#B91C1C';
    default:
      return '#8B8E94';
  }
}

function verdictBg(verdict: VerdictEnum | 'EVALUATING' | 'IDLE'): string {
  switch (verdict) {
    case 'ALLOW':
      return '#ECFDF5';
    case 'ASK_HUMAN':
    case 'EVALUATING':
      return '#FFFBEB';
    case 'DENY':
      return '#FEF2F2';
    default:
      return '#F1EFEA';
  }
}

export function PhaseLockSVG({
  evaluating,
  actionHash,
  deterministic,
  fastPath,
  chorus,
  liveNodes,
  permit,
  blockedVerdict,
  humanDecision,
}: PhaseLockSVGProps) {
  const verdictByModel = new Map<string, NodeVerdict>();
  const activeRound = chorus?.round2?.length ? chorus.round2 : chorus?.round1 ?? [];
  for (const v of activeRound) {
    verdictByModel.set(v.model, v);
  }
  for (const [model, v] of Object.entries(liveNodes)) {
    verdictByModel.set(model, v);
  }

  const floorBlocked = Boolean(deterministic?.hard_block);
  const awaitingHuman =
    blockedVerdict === 'ASK_HUMAN' && !permit && humanDecision !== 'rejected';
  const sealState: 'PERMIT MINTED' | 'AWAITING HUMAN' | 'VETOED' | 'EVALUATING' | 'SEALED' = permit
    ? 'PERMIT MINTED'
    : awaitingHuman
      ? 'AWAITING HUMAN'
      : floorBlocked || blockedVerdict === 'DENY' || humanDecision === 'rejected'
        ? 'VETOED'
        : evaluating
          ? 'EVALUATING'
          : 'SEALED';

  const sealStroke =
    sealState === 'PERMIT MINTED'
      ? '#047857'
      : sealState === 'AWAITING HUMAN'
        ? '#B45309'
        : sealState === 'VETOED'
          ? '#B91C1C'
          : sealState === 'EVALUATING'
            ? '#B45309'
            : '#CECBC0';

  const fastArcColor = !fastPath
    ? evaluating
      ? '#B45309'
      : '#E2E0D8'
    : fastPath.blocked_by_safety || fastPath.tainted
      ? '#B91C1C'
      : '#047857';

  const liveList = Object.values(liveNodes);
  const showRound1 = chorus?.round1?.length ? chorus.round1 : liveList;

  return (
    <div className="inset-surface rounded-lg p-3">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold tracking-wide text-[var(--color-muted)] uppercase">
          3-Node Phase-Lock Consensus
        </span>
        {chorus?.sticky_veto && (
          <span className="inline-flex items-center gap-1 rounded bg-[var(--color-crimson-soft)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--color-crimson)]">
            <ShieldAlert className="h-3 w-3" />
            Sticky Veto Active
          </span>
        )}
      </div>

      <svg
        viewBox="0 0 420 250"
        className="mx-auto h-auto w-full max-w-[420px]"
        role="img"
        aria-label="Seraph three-node phase-lock verification diagram"
      >
        <circle
          cx="210"
          cy="132"
          r="106"
          fill="none"
          stroke={fastArcColor}
          strokeWidth="1.5"
          strokeOpacity="0.55"
          className={evaluating && !fastPath && !floorBlocked ? 'animate-phase-orbit' : ''}
        />

        <polygon
          points="210,46 84,196 336,196"
          fill="none"
          stroke={floorBlocked ? '#B91C1C' : awaitingHuman ? '#B45309' : '#CECBC0'}
          strokeWidth="1.2"
          strokeDasharray={evaluating && !chorus && !floorBlocked ? '6 6' : undefined}
          className={evaluating && !chorus && !floorBlocked ? 'animate-phase-orbit' : ''}
        />

        <circle
          cx="210"
          cy="132"
          r="56"
          fill={floorBlocked ? '#FEF2F2' : awaitingHuman ? '#FFFBEB' : '#FFFFFF'}
          stroke={floorBlocked ? '#B91C1C' : awaitingHuman ? '#B45309' : '#CECBC0'}
          strokeWidth={floorBlocked || awaitingHuman ? '2.2' : '1.4'}
          className={floorBlocked ? 'animate-ring-lock' : ''}
        />

        <circle
          cx="210"
          cy="132"
          r="42"
          fill="none"
          stroke={sealStroke}
          strokeWidth="2"
          strokeDasharray={sealState === 'EVALUATING' ? '6 5' : undefined}
          className={sealState === 'EVALUATING' ? 'animate-phase-orbit' : ''}
        />

        <text
          x="210"
          y="124"
          textAnchor="middle"
          fontSize="8.8"
          fontWeight="600"
          fontFamily="Space Grotesk, sans-serif"
          fill={sealStroke === '#CECBC0' ? '#555861' : sealStroke}
          letterSpacing="0.05em"
        >
          {sealState}
        </text>
        <text
          x="210"
          y="141"
          textAnchor="middle"
          fontSize="9.5"
          fontFamily="JetBrains Mono, monospace"
          fill="#555861"
        >
          {actionHash ? actionHash.slice(0, 12) + '…' : 'awaiting hash'}
        </text>

        <text
          x="210"
          y="236"
          textAnchor="middle"
          fontSize="9"
          fontFamily="JetBrains Mono, monospace"
          fill={fastArcColor === '#E2E0D8' ? '#555861' : fastArcColor}
        >
          {fastPath
            ? `gemini-decision-2 · ${fastPath.output_tokens} out tokens · ${fastPath.latency_ms}ms`
            : 'gemini-decision-2 fast-path gate'}
        </text>

        {NODE_LAYOUT.map((node) => {
          const v = verdictByModel.get(node.id);
          const state: VerdictEnum | 'EVALUATING' | 'IDLE' = v
            ? v.verdict
            : evaluating && !floorBlocked
              ? 'EVALUATING'
              : 'IDLE';
          const stroke = verdictColor(state);
          const fill = verdictBg(state);
          return (
            <g key={node.id}>
              <rect
                x={node.x - 56}
                y={node.y - 20}
                width="112"
                height="40"
                rx="8"
                fill={fill}
                stroke={stroke}
                strokeWidth="1.4"
              />
              <text
                x={node.x}
                y={node.y - 3}
                textAnchor="middle"
                fontSize="10"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
                fill="#141518"
              >
                {node.label}
              </text>
              <text
                x={node.x}
                y={node.y + 12}
                textAnchor="middle"
                fontSize="9"
                fontFamily="JetBrains Mono, monospace"
                fill={stroke}
              >
                {v ? `${v.verdict} · ${v.latency_ms}ms` : state === 'EVALUATING' ? 'checking…' : 'standby'}
              </text>
            </g>
          );
        })}
      </svg>

      {showRound1.length > 0 && (
        <div className="mt-2 space-y-1.5 border-t border-[var(--color-hairline)] pt-2">
          <VerdictRoundList
            label={chorus?.round1?.length ? 'Round 1' : 'Round 1 (Live)'}
            verdicts={showRound1}
          />
          {chorus?.round2 && chorus.round2.length > 0 && (
            <VerdictRoundList label="Round 2 (Clarification)" verdicts={chorus.round2} />
          )}
        </div>
      )}

      <p className="mt-2 flex items-center gap-1.5 border-t border-[var(--color-hairline)] pt-2 text-[11px] text-[var(--color-muted)]">
        {permit ? (
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--color-emerald)]" />
        ) : (
          <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--color-muted)]" />
        )}
        4:2 restraint design: deterministic verification, taint tracking, and consensus precede execution.
      </p>
    </div>
  );
}

function VerdictRoundList({ label, verdicts }: { label: string; verdicts: NodeVerdict[] }) {
  return (
    <div>
      <div className="mb-1 font-mono text-[10px] font-medium text-[var(--color-muted)] uppercase">
        {label}
      </div>
      <ul className="space-y-1">
        {verdicts.map((v) => {
          const color = verdictColor(v.verdict);
          return (
            <li
              key={`${v.round}-${v.model}`}
              className="animate-fade-in flex flex-col gap-0.5 rounded border border-[var(--color-hairline)] bg-[var(--color-surface)] px-2 py-1 text-[11px] sm:flex-row sm:items-center sm:justify-between sm:gap-2"
            >
              <div className="flex items-center gap-1.5">
                <span className="font-mono font-medium text-[var(--color-ink)]">{v.model}</span>
                <span className="font-mono text-[10px] font-semibold" style={{ color }}>
                  {v.verdict}
                </span>
                {v.violated_rule !== 'NONE' && (
                  <span className="rounded bg-[var(--color-inset)] px-1 py-0.5 font-mono text-[9px] text-[var(--color-muted)]">
                    {v.violated_rule}
                  </span>
                )}
              </div>
              <span className="break-words text-[11px] text-[var(--color-muted)] sm:text-right">
                {v.evidence}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
