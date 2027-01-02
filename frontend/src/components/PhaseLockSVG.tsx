import { useState } from 'react';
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
  permitConsumed?: boolean;
  blockedVerdict: VerdictEnum | null;
  humanDecision: 'approved' | 'rejected' | null;
}

const NODE_LAYOUT = [
  { id: 'gemini-3.1-flash-lite', label: '3.1-flash-lite', x: 210, y: 46 },
  { id: 'gemini-3.5-flash-lite', label: '3.5-flash-lite', x: 82, y: 196 },
  { id: 'gemini-3-flash-preview', label: '3-flash-preview', x: 338, y: 196 },
] as const;

function verdictBorder(verdict: VerdictEnum | 'EVALUATING' | 'IDLE'): string {
  switch (verdict) {
    case 'ALLOW':
      return 'var(--color-emerald)';
    case 'ASK_HUMAN':
    case 'EVALUATING':
      return 'var(--color-amber)';
    case 'DENY':
      return 'var(--color-crimson)';
    default:
      return 'var(--color-border-control)';
  }
}

function verdictText(verdict: VerdictEnum | 'EVALUATING' | 'IDLE'): string {
  switch (verdict) {
    case 'ALLOW':
      return 'var(--color-emerald)';
    case 'ASK_HUMAN':
    case 'EVALUATING':
      return 'var(--color-amber)';
    case 'DENY':
      return 'var(--color-crimson)';
    default:
      return 'var(--color-muted)';
  }
}

function verdictBg(verdict: VerdictEnum | 'EVALUATING' | 'IDLE'): string {
  switch (verdict) {
    case 'ALLOW':
      return 'var(--color-emerald-soft)';
    case 'ASK_HUMAN':
    case 'EVALUATING':
      return 'var(--color-amber-soft)';
    case 'DENY':
      return 'var(--color-crimson-soft)';
    default:
      return 'var(--color-inset)';
  }
}

function plainVerdict(v: VerdictEnum): string {
  switch (v) {
    case 'ALLOW':
      return 'Allow';
    case 'ASK_HUMAN':
      return 'Review';
    default:
      return 'Block';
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
  permitConsumed = false,
  blockedVerdict,
  humanDecision,
}: PhaseLockSVGProps) {
  const [selectedModel, setSelectedModel] = useState<string | null>(null);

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
  const sealState: 'SETTLED' | 'PASS MINTED' | 'NEEDS APPROVAL' | 'BLOCKED' | 'CHECKING' | 'READY' = permit
    ? permitConsumed
      ? 'SETTLED'
      : 'PASS MINTED'
    : awaitingHuman
      ? 'NEEDS APPROVAL'
      : floorBlocked || blockedVerdict === 'DENY' || humanDecision === 'rejected'
        ? 'BLOCKED'
        : evaluating
          ? 'CHECKING'
          : 'READY';

  const isLocked =
    sealState === 'SETTLED' ||
    sealState === 'PASS MINTED' ||
    sealState === 'BLOCKED' ||
    sealState === 'NEEDS APPROVAL';

  const sealStroke =
    sealState === 'SETTLED' || sealState === 'PASS MINTED'
      ? 'var(--color-emerald)'
      : sealState === 'BLOCKED'
        ? 'var(--color-emerald-vivid)'
        : sealState === 'NEEDS APPROVAL' || sealState === 'CHECKING'
          ? 'var(--color-amber)'
          : 'var(--color-border-control)';

  const fastArcColor = !fastPath
    ? evaluating
      ? 'var(--color-amber)'
      : 'var(--color-hairline-strong)'
    : fastPath.blocked_by_safety || fastPath.tainted
      ? 'var(--color-crimson)'
      : 'var(--color-emerald)';

  const liveList = Object.values(liveNodes);
  const showRound1 = chorus?.round1?.length ? chorus.round1 : liveList;

  const toggleModel = (modelId: string) => {
    setSelectedModel((prev) => (prev === modelId ? null : modelId));
  };

  return (
    <div className="inset-surface rounded-lg p-3">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold text-[var(--color-ink)]">
            3-Model Safety Check
          </span>
          <span className="ml-2 font-mono text-[11px] text-[var(--color-muted)]">
            3-node consensus
          </span>
        </div>
        {chorus?.sticky_veto && (
          <span className="inline-flex items-center gap-1 rounded bg-[var(--color-crimson-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-crimson)]">
            <ShieldAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            Veto Locked
          </span>
        )}
      </div>

      <svg
        viewBox="0 0 420 264"
        className="mx-auto h-auto w-full max-w-[420px]"
        role="group"
        aria-label="Interactive three-model safety check diagram. Select a model node to highlight its finding."
      >
        <circle
          cx="210"
          cy="132"
          r="106"
          fill="none"
          stroke={fastArcColor}
          strokeWidth="1.5"
          strokeOpacity="0.6"
          className={evaluating && !fastPath && !floorBlocked ? 'animate-phase-orbit' : ''}
        />

        <polygon
          points="210,46 82,196 338,196"
          fill="none"
          stroke={
            floorBlocked
              ? 'var(--color-crimson)'
              : awaitingHuman
                ? 'var(--color-amber)'
                : 'var(--color-hairline-strong)'
          }
          strokeWidth="1.1"
          strokeOpacity="0.7"
          strokeDasharray={evaluating && !chorus && !floorBlocked ? '6 6' : undefined}
          className={evaluating && !chorus && !floorBlocked ? 'animate-phase-orbit' : ''}
        />

        {/* Radial live signal beams from center seal to each model node */}
        {NODE_LAYOUT.map((node) => {
          const v = verdictByModel.get(node.id);
          const state: VerdictEnum | 'EVALUATING' | 'IDLE' = v
            ? v.verdict
            : evaluating && !floorBlocked
              ? 'EVALUATING'
              : 'IDLE';
          const isSelected = selectedModel === node.id;
          const beamStroke = isSelected ? 'var(--color-ink)' : verdictBorder(state);
          return (
            <line
              key={`beam-${node.id}`}
              x1="210"
              y1="132"
              x2={node.x}
              y2={node.y}
              stroke={beamStroke}
              strokeWidth={isSelected ? '2.4' : v ? '1.6' : '1.1'}
              strokeOpacity={isSelected ? '0.95' : v ? '0.65' : '0.45'}
              className={state === 'EVALUATING' ? 'animate-beam-flow' : ''}
            />
          );
        })}

        {/* One-shot radial pulse ring when final verdict locks */}
        {isLocked && (
          <circle
            key={`pulse-${sealState}-${actionHash ?? 'none'}`}
            cx="210"
            cy="132"
            r="56"
            fill="none"
            stroke={sealStroke}
            strokeWidth="2.5"
            className="animate-seal-pulse pointer-events-none"
          />
        )}

        <circle
          cx="210"
          cy="132"
          r="56"
          fill={
            sealState === 'BLOCKED'
              ? 'var(--color-emerald-deep)'
              : awaitingHuman
                ? 'var(--color-amber-soft)'
                : 'var(--color-surface)'
          }
          stroke={
            sealState === 'BLOCKED'
              ? 'var(--color-emerald-vivid)'
              : awaitingHuman
                ? 'var(--color-amber)'
                : 'var(--color-border-control)'
          }
          strokeWidth={sealState === 'BLOCKED' || awaitingHuman ? '2.2' : '1.4'}
          className={isLocked ? 'animate-ring-lock' : ''}
        />

        <circle
          cx="210"
          cy="132"
          r="42"
          fill="none"
          stroke={sealStroke}
          strokeWidth="2"
          strokeDasharray={sealState === 'CHECKING' ? '6 5' : undefined}
          className={sealState === 'CHECKING' ? 'animate-phase-orbit' : ''}
        />

        <text
          x="210"
          y="124"
          textAnchor="middle"
          fontSize="8.8"
          fontWeight="600"
          fontFamily="Space Grotesk, sans-serif"
          fill={
            sealState === 'BLOCKED'
              ? 'white'
              : sealState === 'READY'
                ? 'var(--color-muted)'
                : sealStroke
          }
          letterSpacing="0.04em"
        >
          {sealState}
        </text>
        <text
          x="210"
          y="141"
          textAnchor="middle"
          fontSize="8.8"
          fontFamily="JetBrains Mono, monospace"
          fill={sealState === 'BLOCKED' ? 'var(--color-emerald-soft)' : 'var(--color-muted)'}
        >
          {actionHash ? `SHA-256 ${actionHash.slice(0, 8)}…` : 'awaiting action'}
        </text>

        <text
          x="210"
          y="256"
          textAnchor="middle"
          fontSize="9"
          fontFamily="JetBrains Mono, monospace"
          fill={!fastPath && !evaluating ? 'var(--color-muted)' : fastArcColor}
        >
          {fastPath
            ? `gemini-decision-2 · ${fastPath.output_tokens} out tokens · ${fastPath.latency_ms} ms`
            : 'gemini-decision-2 fast-path'}
        </text>

        {NODE_LAYOUT.map((node) => {
          const v = verdictByModel.get(node.id);
          const state: VerdictEnum | 'EVALUATING' | 'IDLE' = v
            ? v.verdict
            : evaluating && !floorBlocked
              ? 'EVALUATING'
              : 'IDLE';
          const isSelected = selectedModel === node.id;
          const stroke = isSelected ? 'var(--color-ink)' : verdictBorder(state);
          const textColor = verdictText(state);
          const fill = verdictBg(state);
          const ariaLabel = v
            ? `${node.id}: ${plainVerdict(v.verdict)} in ${v.latency_ms} milliseconds. Select to highlight details.`
            : `${node.id}: ${state === 'EVALUATING' ? 'Checking' : 'Standby'}`;
          return (
            <g
              key={node.id}
              role="button"
              tabIndex={0}
              aria-pressed={isSelected}
              aria-label={ariaLabel}
              onClick={() => toggleModel(node.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggleModel(node.id);
                }
              }}
              className={`cursor-pointer focus-visible:outline-2 ${v ? 'animate-node-settle' : ''}`}
            >
              <rect
                x={node.x - 62}
                y={node.y - 20}
                width="124"
                height="40"
                rx="8"
                fill={fill}
                stroke={stroke}
                strokeWidth={isSelected ? '2.2' : '1.4'}
              />
              <text
                x={node.x}
                y={node.y - 3}
                textAnchor="middle"
                fontSize="10"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
                fill="var(--color-ink)"
              >
                {node.label}
              </text>
              <text
                x={node.x}
                y={node.y + 12}
                textAnchor="middle"
                fontSize="9"
                fontFamily="JetBrains Mono, monospace"
                fill={textColor}
              >
                {v
                  ? `${plainVerdict(v.verdict)} · ${v.latency_ms} ms`
                  : state === 'EVALUATING'
                    ? 'Checking…'
                    : 'Standby'}
              </text>
            </g>
          );
        })}
      </svg>

      {showRound1.length > 0 && (
        <div className="mt-2 space-y-2 border-t border-[var(--color-hairline)] pt-2">
          <VerdictRoundList
            label={chorus?.round1?.length ? 'Round 1 Check' : 'Round 1 Check (Live)'}
            verdicts={showRound1}
            selectedModel={selectedModel}
            onSelectModel={toggleModel}
          />
          {chorus?.round2 && chorus.round2.length > 0 && (
            <VerdictRoundList
              label="Round 2 Review"
              verdicts={chorus.round2}
              selectedModel={selectedModel}
              onSelectModel={toggleModel}
            />
          )}
        </div>
      )}

      <p className="mt-2 flex items-start gap-1.5 border-t border-[var(--color-hairline)] pt-2 text-[11px] leading-snug text-[var(--color-muted)]">
        {permit ? (
          <ShieldCheck aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-emerald)]" />
        ) : (
          <Lock aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-muted)]" />
        )}
        <span>
          Select any model node above to highlight its independent reasoning. Verification always precedes execution.
        </span>
      </p>
    </div>
  );
}

function VerdictRoundList({
  label,
  verdicts,
  selectedModel,
  onSelectModel,
}: {
  label: string;
  verdicts: NodeVerdict[];
  selectedModel: string | null;
  onSelectModel: (modelId: string) => void;
}) {
  return (
    <div>
      <div className="mb-1 text-[11px] font-semibold text-[var(--color-muted)]">{label}</div>
      <ul className="space-y-1.5">
        {verdicts.map((v) => {
          const color = verdictText(v.verdict);
          const active = selectedModel === v.model;
          return (
            <li key={`${v.round}-${v.model}`}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onSelectModel(v.model)}
                className={`btn-press flex w-full flex-col gap-1 rounded-md border px-2.5 py-2 text-left text-xs xl:flex-row xl:items-baseline xl:justify-between xl:gap-3 ${
                  active
                    ? 'border-[var(--color-ink)] bg-[var(--color-surface)] shadow-xs'
                    : 'border-[var(--color-hairline)] bg-[var(--color-surface)] hover:border-[var(--color-border-control)]'
                }`}
              >
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <span
                    className="whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold"
                    style={{ color, backgroundColor: verdictBg(v.verdict) }}
                  >
                    {plainVerdict(v.verdict)}
                  </span>
                  <span className="whitespace-nowrap font-mono text-[11px] text-[var(--color-ink)]">
                    {v.model}
                  </span>
                  {v.violated_rule !== 'NONE' && (
                    <span className="whitespace-nowrap rounded bg-[var(--color-inset)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--color-muted)]">
                      {v.violated_rule}
                    </span>
                  )}
                </div>
                <span className="min-w-0 break-words leading-snug text-[var(--color-muted)] [overflow-wrap:anywhere] xl:text-right">
                  {v.evidence}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
