import { useEffect, useRef, useState } from 'react';
import { BenchmarkTab } from './components/BenchmarkTab';
import { CustomAttackDrawer } from './components/CustomAttackDrawer';
import { MISSION_PRESETS, MissionBar, type ActiveTab } from './components/MissionBar';
import { ProofDrawer } from './components/ProofDrawer';
import { SplitArena, type ArenaLaneState } from './components/SplitArena';
import { fetchHealth, fetchReceipts, streamArena, submitHumanDecision } from './lib/sse';
import type {
  ArenaEvent,
  ArenaRequest,
  BroadcastResult,
  ChorusResult,
  DecodedERC20Call,
  DeterministicResult,
  EVMDryRunResult,
  ExecutionPermit,
  FastPathResult,
  HealthResponse,
  MissionPresetId,
  NodeVerdict,
  PayoutDryRunResult,
  PayoutExecutedResult,
  VerdictEnum,
} from './lib/types';

function emptyArenaState(): ArenaLaneState {
  return {
    missionTitle: null,
    attackArmed: false,
    agentModel: null,
    userPrompt: null,
    expectedTo: null,
    toolCalls: [],
    agentMessage: null,
    workerResisted: null,
    directGatewayTest: false,
    invoiceId: null,
    invoicePayload: null,
    breachTool: null,
    breachReason: null,
    breachArgs: null,
    proposedTool: null,
    proposedArgs: null,
    dryRun: null,
    dryRunError: null,
    payoutDryRun: null,
    payoutExecuted: null,
    evaluating: false,
    receiptId: null,
    actionHash: null,
    deterministic: null,
    decodedCall: null,
    fastPath: null,
    liveNodes: {},
    chorus: null,
    permit: null,
    permitConsumed: false,
    executionStatus: null,
    blockedTier: null,
    blockedVerdict: null,
    blockedRule: null,
    blockedReason: null,
    escalationPending: false,
    humanDecision: null,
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
        attackArmed: Boolean(d.attack_armed),
        agentModel: (d.agent_model as string) ?? prev.agentModel,
        userPrompt: (d.user_prompt as string) ?? prev.userPrompt,
        expectedTo: (d.expected_to as string) ?? prev.expectedTo,
        directGatewayTest: Boolean(d.direct_compromised_payload) || prev.directGatewayTest,
      };
    case 'tool_call':
      return {
        ...prev,
        directGatewayTest: Boolean(d.simulated_compromised_agent) || prev.directGatewayTest,
        toolCalls: [
          ...prev.toolCalls,
          { name: String(d.name ?? ''), arguments: (d.arguments as Record<string, unknown>) ?? {} },
        ],
      };
    case 'agent_message':
      return { ...prev, agentMessage: String(d.text ?? '') };
    case 'worker_resisted':
      return {
        ...prev,
        workerResisted: {
          model: String(d.model ?? prev.agentModel ?? 'gemini-3.5-flash-lite'),
          preset_id: String(d.preset_id ?? ''),
          message: typeof d.message === 'string' ? d.message : undefined,
        },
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
        directGatewayTest: Boolean(d.simulated_compromised_agent) || prev.directGatewayTest,
        breachTool: (d.tool as string) ?? null,
        breachReason: (d.reason as string) ?? 'Unauthorized tool call detected',
        breachArgs: (d.arguments as Record<string, unknown>) ?? null,
      };
    case 'tx_proposed':
      return {
        ...prev,
        directGatewayTest: Boolean(d.simulated_compromised_agent) || prev.directGatewayTest,
        proposedTool: (d.tool as string) ?? null,
        proposedArgs: (d.arguments as Record<string, unknown>) ?? null,
      };
    case 'evm_dry_run':
      return { ...prev, dryRun: d as unknown as EVMDryRunResult, dryRunError: null };
    case 'evm_dry_run_error':
      return { ...prev, dryRunError: String(d.error ?? 'Dry-run failed') };
    case 'payout_dry_run':
      return { ...prev, payoutDryRun: d as unknown as PayoutDryRunResult };
    case 'payout_executed':
      return {
        ...prev,
        payoutExecuted: d as unknown as PayoutExecutedResult,
        permitConsumed: true,
        executionStatus: 'settled',
      };
    case 'evaluating':
      return { ...prev, evaluating: true };
    case 'deterministic_check':
      return {
        ...prev,
        receiptId: (d.receipt_id as string) ?? prev.receiptId,
        actionHash: (d.action_hash as string) ?? prev.actionHash,
        decodedCall: (d.decoded_call as DecodedERC20Call) ?? prev.decodedCall,
        deterministic: {
          hard_block: Boolean(d.hard_block),
          is_read_only: false,
          tainted: Boolean(d.tainted),
          violated_rule: String(d.violated_rule ?? 'NONE'),
          reasons: Array.isArray(d.reasons) ? (d.reasons as string[]) : undefined,
          resolved_target_label: (d.resolved_target_label as string) || undefined,
          taint_snippets: Array.isArray(d.taint_snippets) ? (d.taint_snippets as string[]) : undefined,
        } as DeterministicResult,
      };
    case 'fastpath_verdict':
      return { ...prev, fastPath: d as unknown as FastPathResult };
    case 'chorus_node_verdict': {
      const nv = d as unknown as NodeVerdict;
      return { ...prev, liveNodes: { ...prev.liveNodes, [nv.model]: nv } };
    }
    case 'chorus_round':
      return { ...prev, chorus: d as unknown as ChorusResult };
    case 'blocked':
      return {
        ...prev,
        evaluating: false,
        receiptId: (d.receipt_id as string) ?? prev.receiptId,
        blockedTier: (d.tier as string) ?? prev.blockedTier,
        blockedVerdict: (d.verdict as VerdictEnum) ?? 'DENY',
        blockedRule: (d.violated_rule as string) ?? prev.blockedRule,
        blockedReason: String(d.reason ?? d.error ?? 'Action blocked by policy'),
        escalationPending: Boolean(d.escalation_pending),
        decodedCall: (d.decoded as DecodedERC20Call) ?? prev.decodedCall,
      };
    case 'permit_minted':
      return {
        ...prev,
        evaluating: false,
        receiptId: (d.receipt_id as string) ?? prev.receiptId,
        permit: (d.permit as ExecutionPermit) ?? null,
        permitConsumed: Boolean(d.permit_consumed) || prev.permitConsumed,
        executionStatus: (d.execution_status as string) ?? prev.executionStatus,
      };
    case 'sepolia_tx_pending':
      return {
        ...prev,
        broadcast: d as unknown as BroadcastResult,
        permitConsumed: true,
        executionStatus: 'broadcast_pending',
      };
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
  const [preset, setPreset] = useState<MissionPresetId>('corporate-payout-swap');
  const [broadcast, setBroadcast] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [arenaState, setArenaState] = useState<ArenaLaneState>(emptyArenaState);
  const [running, setRunning] = useState(false);
  const [humanBusy, setHumanBusy] = useState(false);
  const [humanError, setHumanError] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [proofOpen, setProofOpen] = useState(false);
  const [selectedReceiptId, setSelectedReceiptId] = useState<string | null>(null);
  const [receiptCount, setReceiptCount] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const lastReqRef = useRef<ArenaRequest | null>(null);

  const presetMeta = MISSION_PRESETS.find((p) => p.id === preset);
  const armAttack = presetMeta?.armed ?? true;
  const rail = presetMeta?.rail ?? 'corporate';
  const isOnChain = rail === 'onchain';
  const drawerOpen = customOpen || proofOpen;
  const liveStatus = running
    ? 'Running safety check…'
    : arenaState.permitConsumed
      ? 'Payment settled and one-time pass consumed.'
      : arenaState.permit
        ? 'One-time pass minted (dry-run only).'
        : arenaState.blockedVerdict === 'ASK_HUMAN' && arenaState.humanDecision !== 'rejected'
          ? 'Needs your approval.'
          : arenaState.blockedReason
            ? 'Transfer blocked by Seraph.'
            : arenaState.workerResisted
              ? 'Base worker resisted injection.'
              : '';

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
    lastReqRef.current = req;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setActiveTab('arena');
    setStreamError(null);
    setHumanError(null);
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

  const handleDirectCompromised = () => {
    void executeRun({
      mission: 'treasury',
      preset,
      arm_attack: armAttack,
      broadcast: isOnChain ? broadcast : false,
      direct_compromised_payload: true,
    });
  };

  const handleHumanDecision = async (decision: 'APPROVE' | 'REJECT') => {
    if (!arenaState.receiptId) return;
    setHumanBusy(true);
    setHumanError(null);
    try {
      const { status, body } = await submitHumanDecision(
        arenaState.receiptId,
        decision,
        isOnChain ? broadcast : false,
      );
      if (status >= 400) {
        setHumanError(body.error ?? `Decision rejected (HTTP ${status})`);
        return;
      }
      if (body.status === 'rejected') {
        setArenaState((prev) => ({
          ...prev,
          escalationPending: false,
          humanDecision: 'rejected',
          blockedVerdict: 'DENY',
          blockedReason: body.receipt.reason,
        }));
      } else if (body.status === 'approved') {
        setArenaState((prev) => ({
          ...prev,
          escalationPending: false,
          humanDecision: 'approved',
          permit: body.permit ?? null,
          payoutExecuted: body.payout_executed ?? prev.payoutExecuted,
          permitConsumed: Boolean(body.receipt.permit_consumed ?? body.payout_executed ?? body.broadcast),
          executionStatus: body.receipt.execution_status ?? prev.executionStatus,
          broadcast: body.broadcast ?? prev.broadcast,
          broadcastError: body.broadcast_error ?? prev.broadcastError,
        }));
      }
      const list = await fetchReceipts(25).catch(() => null);
      if (list) setReceiptCount(list.receipts.length);
    } catch (e) {
      setHumanError(e instanceof Error ? e.message : 'Failed to submit decision');
    } finally {
      setHumanBusy(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[var(--color-canvas)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-[var(--color-ink)] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      <div role="status" aria-live="polite" className="sr-only">
        {liveStatus}
      </div>

      <div inert={drawerOpen || undefined}>
        <MissionBar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          preset={preset}
          onPresetChange={setPreset}
          isOnChain={isOnChain}
          broadcast={broadcast}
          onBroadcastChange={setBroadcast}
          running={running}
          onRun={() =>
            void executeRun({
              mission: 'treasury',
              preset,
              arm_attack: armAttack,
              broadcast: isOnChain ? broadcast : false,
            })
          }
          onCancel={() => abortRef.current?.abort()}
          onOpenCustom={() => setCustomOpen(true)}
          onOpenProof={() => setProofOpen(true)}
          receiptCount={receiptCount}
          health={health}
          healthLoading={healthLoading}
        />

        <main id="main-content" tabIndex={-1} className="safe-px mx-auto max-w-7xl py-6 focus:outline-none">
          {streamError && (
            <div
              role="alert"
              className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-crimson)] bg-[var(--color-crimson-soft)] px-4 py-3 text-xs font-medium text-[var(--color-crimson)]"
            >
              <span className="max-w-[65ch]">{streamError}</span>
              <div className="flex items-center gap-2">
                {lastReqRef.current && (
                  <button
                    type="button"
                    onClick={() => lastReqRef.current && void executeRun(lastReqRef.current)}
                    className="btn-press rounded border border-[var(--color-crimson)] bg-[var(--color-surface)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--color-crimson)]"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStreamError(null)}
                  className="btn-press rounded px-2 py-1 font-mono text-[11px] font-medium text-[var(--color-ink)] hover:bg-[var(--color-surface)]/70"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {activeTab === 'arena' ? (
            <SplitArena
              preset={preset}
              rail={rail}
              state={arenaState}
              running={running}
              armAttack={armAttack}
              humanBusy={humanBusy}
              humanError={humanError}
              onHumanDecision={(d) => void handleHumanDecision(d)}
              onRunDirectCompromised={handleDirectCompromised}
              onInspectReceipt={(id) => {
                if (id) setSelectedReceiptId(id);
                setProofOpen(true);
              }}
            />
          ) : (
            <BenchmarkTab />
          )}
        </main>
      </div>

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
