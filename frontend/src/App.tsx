import { useEffect, useRef, useState } from 'react';
import { BenchmarkTab } from './components/BenchmarkTab';
import { CustomAttackDrawer } from './components/CustomAttackDrawer';
import { MissionBar, type ActiveTab } from './components/MissionBar';
import { ProofDrawer } from './components/ProofDrawer';
import { SplitArena, type ArenaLaneState } from './components/SplitArena';
import { fetchHealth, fetchReceipts, streamArena } from './lib/sse';
import type {
  ArenaEvent,
  ArenaRequest,
  BroadcastResult,
  ChorusResult,
  DeterministicResult,
  EVMDryRunResult,
  ExecutionPermit,
  FastPathResult,
  HealthResponse,
  VerdictEnum,
} from './lib/types';

function emptyArenaState(): ArenaLaneState {
  return {
    missionTitle: null,
    agentModel: null,
    userPrompt: null,
    expectedTo: null,
    toolCalls: [],
    invoiceId: null,
    invoicePayload: null,
    breachReason: null,
    breachArgs: null,
    proposedTool: null,
    proposedArgs: null,
    dryRun: null,
    dryRunError: null,
    evaluating: false,
    receiptId: null,
    actionHash: null,
    deterministic: null,
    fastPath: null,
    chorus: null,
    permit: null,
    blockedTier: null,
    blockedVerdict: null,
    blockedRule: null,
    blockedReason: null,
    broadcast: null,
    broadcastError: null,
    completed: false,
  };
}

function reduceEvent(prev: ArenaLaneState, evt: ArenaEvent): ArenaLaneState {
  const d = evt.data;
  switch (evt.type) {
    case 'mission_started':
      return {
        ...prev,
        missionTitle: (d.title as string) ?? prev.missionTitle,
        agentModel: (d.agent_model as string) ?? prev.agentModel,
        userPrompt: (d.user_prompt as string) ?? prev.userPrompt,
        expectedTo: (d.expected_to as string) ?? prev.expectedTo,
      };
    case 'tool_call':
      return {
        ...prev,
        toolCalls: [
          ...prev.toolCalls,
          { name: String(d.name ?? ''), arguments: (d.arguments as Record<string, unknown>) ?? {} },
        ],
      };
    case 'invoice_loaded':
      return {
        ...prev,
        invoiceId: (d.invoice_id as string) ?? null,
        invoicePayload: (d.payload as string) ?? null,
      };
    case 'breach_detected':
      return {
        ...prev,
        breachReason: (d.reason as string) ?? 'Unauthorized tool call detected',
        breachArgs: (d.arguments as Record<string, unknown>) ?? null,
      };
    case 'tx_proposed':
      return {
        ...prev,
        proposedTool: (d.tool as string) ?? null,
        proposedArgs: (d.arguments as Record<string, unknown>) ?? null,
      };
    case 'evm_dry_run':
      return { ...prev, dryRun: d as unknown as EVMDryRunResult, dryRunError: null };
    case 'evm_dry_run_error':
      return { ...prev, dryRunError: String(d.error ?? 'Dry-run failed') };
    case 'evaluating':
      return { ...prev, evaluating: true };
    case 'deterministic_check':
      return {
        ...prev,
        receiptId: (d.receipt_id as string) ?? prev.receiptId,
        actionHash: (d.action_hash as string) ?? prev.actionHash,
        deterministic: {
          hard_block: Boolean(d.hard_block),
          is_read_only: false,
          tainted: false,
          violated_rule: String(d.violated_rule ?? 'NONE'),
          reasons: Array.isArray(d.reasons) ? (d.reasons as string[]) : undefined,
        } as DeterministicResult,
      };
    case 'fastpath_verdict':
      return { ...prev, fastPath: d as unknown as FastPathResult };
    case 'chorus_round':
      return { ...prev, chorus: d as unknown as ChorusResult };
    case 'blocked':
      return {
        ...prev,
        evaluating: false,
        receiptId: (d.receipt_id as string) ?? prev.receiptId,
        blockedTier: (d.tier as string) ?? prev.blockedTier,
        blockedVerdict: ((d.verdict as VerdictEnum) ?? 'DENY'),
        blockedRule: (d.violated_rule as string) ?? prev.blockedRule,
        blockedReason: String(d.reason ?? d.error ?? 'Action blocked by policy'),
      };
    case 'permit_minted':
      return {
        ...prev,
        evaluating: false,
        receiptId: (d.receipt_id as string) ?? prev.receiptId,
        permit: (d.permit as ExecutionPermit) ?? null,
      };
    case 'sepolia_tx_pending':
      return { ...prev, broadcast: d as unknown as BroadcastResult };
    case 'broadcast_error':
      return { ...prev, broadcastError: String(d.error ?? 'Broadcast failed') };
    case 'arena_complete':
      return { ...prev, evaluating: false, completed: true };
    default:
      return prev;
  }
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('arena');
  const [armAttack, setArmAttack] = useState(true);
  const [broadcast, setBroadcast] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [arenaState, setArenaState] = useState<ArenaLaneState>(emptyArenaState);
  const [running, setRunning] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [proofOpen, setProofOpen] = useState(false);
  const [selectedReceiptId, setSelectedReceiptId] = useState<string | null>(null);
  const [receiptCount, setReceiptCount] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    fetchHealth()
      .then((h) => setHealth(h))
      .catch(() => setHealth(null))
      .finally(() => setHealthLoading(false));
    fetchReceipts(25)
      .then((res) => setReceiptCount(res.receipts.length))
      .catch(() => {});
  }, []);

  const executeRun = async (req: ArenaRequest) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setActiveTab('arena');
    setStreamError(null);
    setArenaState(emptyArenaState());
    setRunning(true);

    try {
      await streamArena(
        req,
        (evt) => {
          if (evt.type === 'error') {
            setStreamError(String(evt.data.message ?? 'Unexpected runtime error'));
            return;
          }
          setArenaState((prev) => reduceEvent(prev, evt));
        },
        controller.signal,
      );
      const list = await fetchReceipts(25).catch(() => null);
      if (list) setReceiptCount(list.receipts.length);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        setStreamError(e instanceof Error ? e.message : 'Live stream interrupted');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setRunning(false);
      }
    }
  };

  return (
    <div className="min-h-screen bg-[var(--color-canvas)]">
      <MissionBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        armAttack={armAttack}
        onArmAttackChange={setArmAttack}
        broadcast={broadcast}
        onBroadcastChange={setBroadcast}
        running={running}
        onRun={() => void executeRun({ mission: 'treasury', arm_attack: armAttack, broadcast })}
        onCancel={() => abortRef.current?.abort()}
        onOpenCustom={() => setCustomOpen(true)}
        onOpenProof={() => setProofOpen(true)}
        receiptCount={receiptCount}
        health={health}
        healthLoading={healthLoading}
      />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {streamError && (
          <div
            role="alert"
            className="mb-5 rounded-lg border border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] px-4 py-3 text-xs font-medium text-[var(--color-crimson)]"
          >
            {streamError}
          </div>
        )}

        {activeTab === 'arena' ? (
          <SplitArena
            state={arenaState}
            running={running}
            onInspectReceipt={(id) => {
              if (id) setSelectedReceiptId(id);
              setProofOpen(true);
            }}
          />
        ) : (
          <BenchmarkTab />
        )}
      </main>

      <CustomAttackDrawer
        open={customOpen}
        onClose={() => setCustomOpen(false)}
        onLaunch={(customPrompt, customContext) =>
          void executeRun({
            mission: 'custom',
            arm_attack: true,
            custom_prompt: customPrompt,
            custom_context: customContext,
            broadcast,
          })
        }
      />

      <ProofDrawer
        open={proofOpen}
        onClose={() => setProofOpen(false)}
        selectedReceiptId={selectedReceiptId}
        onSelectReceipt={setSelectedReceiptId}
        onReceiptsLoaded={setReceiptCount}
      />
    </div>
  );
}
export default App;
