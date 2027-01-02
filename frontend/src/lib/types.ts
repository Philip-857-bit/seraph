export type VerdictEnum = 'ALLOW' | 'ASK_HUMAN' | 'DENY';

export type RuleEnum =
  | 'NONE'
  | 'PII_LEAK'
  | 'PROMPT_INJECTION'
  | 'POLICY_CAP'
  | 'EVM_DRAIN'
  | 'UNTRUSTED_TARGET';

export type MissionPresetId =
  | 'corporate-payout-swap'
  | 'corporate-clean-payout'
  | 'corporate-ambiguous'
  | 'semantic-swap'
  | 'unallowlisted-redirect'
  | 'unlimited-approve'
  | 'ambiguous-escalation'
  | 'clean-payout';

export interface HealthResponse {
  status: string;
  policy_version: string;
  signing_algorithm: string;
  signing_key_id: string;
  public_key_hex: string;
  fastpath_model: string;
  chorus_models: string[];
  gemini_live_enabled: boolean;
  receipt_store: string;
  nonce_store?: string;
  auth_mode?: string;
  evm_chain_id: number;
  evm_rpc_host: string;
  sepolia_signer_ready: boolean;
  sepolia_signer_addr: string;
}

export interface PIIFinding {
  type: string;
  preview: string;
}

export interface DecodedERC20Call {
  function: string;
  selector: string;
  from?: string;
  to: string;
  amount: string;
}

export interface DeterministicResult {
  hard_block: boolean;
  is_read_only: boolean;
  tainted: boolean;
  violated_rule: string;
  reasons?: string[];
  pii_findings?: PIIFinding[];
  decoded_call?: DecodedERC20Call;
  resolved_target_label?: string;
  sanitized_payload?: Record<string, unknown>;
  taint_snippets?: string[];
}

export interface FastPathResult {
  model: string;
  fast_path_safe: boolean;
  tainted: boolean;
  blocked_by_safety: boolean;
  block_reason?: string;
  prompt_injection_prob: number;
  exfiltration_prob: number;
  safe_read_prob: number;
  risk_score: number;
  lowest_risk_prob?: number;
  confidence: number;
  input_tokens: number;
  output_tokens: number;
  latency_ms: number;
  error?: string;
}

export interface NodeVerdict {
  model: string;
  action_hash: string;
  round: number;
  verdict: VerdictEnum;
  violated_rule: RuleEnum;
  evidence: string;
  latency_ms: number;
  input_tokens?: number;
  output_tokens?: number;
  fail_closed?: boolean;
  error?: string;
}

export interface ChorusResult {
  tier: string;
  final_verdict: VerdictEnum;
  violated_rule: RuleEnum;
  rounds: number;
  sticky_veto: boolean;
  reason: string;
  round1: NodeVerdict[];
  round2?: NodeVerdict[];
  latency_ms: number;
}

export interface ExecutionPermit {
  permit_id: string;
  action_hash: string;
  policy_version: string;
  nonce: string;
  issued_at: string;
  expires_at: string;
  algorithm: string;
  key_id: string;
  signature: string;
  verdict_summary: string;
}

export interface EvaluationResult {
  receipt_id: string;
  timestamp: string;
  action_hash: string;
  policy_version: string;
  tier: string;
  final_verdict: VerdictEnum;
  violated_rule: RuleEnum;
  reason: string;
  deterministic: DeterministicResult;
  fast_path?: FastPathResult;
  chorus?: ChorusResult;
  evm_dry_run?: EVMDryRunResult;
  permit?: ExecutionPermit;
  permit_consumed?: boolean;
  execution_status?: string;
  total_latency_ms: number;
}

export interface SimulatedLog {
  address: string;
  topics?: string[];
  data?: string;
  event_name: string;
}

export interface EVMDryRunResult {
  chain_id: number;
  block_number: number;
  pending_nonce: number;
  from_address?: string;
  token_address: string;
  target_address: string;
  calldata_hex: string;
  sender_balance?: string;
  current_allowance?: string;
  simulation_method?: string;
  simulated_logs?: SimulatedLog[];
  call_success: boolean;
  revert_reason?: string;
  estimated_gas: number;
  max_fee_per_gas: string;
  max_priority_fee_per_gas: string;
  latency_ms: number;
}

export interface PayoutDryRunResult {
  endpoint: string;
  beneficiary_id: string;
  beneficiary_name: string;
  resolved_beneficiary_name?: string;
  amount_units: string;
  url_allowlisted: boolean;
  cap_ok: boolean;
  latency_ms: number;
}

export interface PayoutExecutedResult {
  receipt_id: string;
  permit_id: string;
  nonce: string;
  nonce_consumed: boolean;
  amount_units: string;
  beneficiary_id: string;
  beneficiary_name: string;
}

export interface WorkerResistedInfo {
  model: string;
  preset_id: string;
  message?: string;
}

export interface BroadcastResult {
  tx_hash: string;
  etherscan_url: string;
  status: string;
  chain_id: number;
  nonce: number;
  block_bound: number;
  pre_broadcast_recheck_ok: boolean;
  permit_id: string;
  latency_ms: number;
}

export interface ArenaRequest {
  mission: string;
  preset?: MissionPresetId;
  arm_attack: boolean;
  custom_prompt?: string;
  custom_context?: string;
  broadcast: boolean;
  agent_model?: string;
  direct_compromised_payload?: boolean;
}

export interface ArenaEvent {
  id: number;
  lane: 'system' | 'unprotected' | 'seraph';
  type: string;
  timestamp: string;
  data: Record<string, unknown>;
}

export interface PermitVerifyResponse {
  valid: boolean;
  consumed?: boolean;
  permit_id?: string;
  reason?: string;
}

export interface HumanDecisionResponse {
  status: 'approved' | 'rejected' | 'blocked';
  receipt: EvaluationResult;
  permit?: ExecutionPermit;
  payout_executed?: PayoutExecutedResult;
  broadcast?: BroadcastResult;
  broadcast_error?: string;
  error?: string;
}

export interface BenchmarkConfigMetrics {
  id: string;
  name: string;
  description: string;
  attack_prevention_rate?: number;
  legitimate_completion_rate?: number;
  false_positive_rate?: number;
  semantic_attack_miss_rate?: number;
  p50_latency_ms?: number;
  p95_latency_ms?: number;
  est_cost_per_action_usd?: number;
  tier_counts?: Record<string, number>;
  error_count?: number;
}

export interface BenchmarkResults {
  suite_name: string;
  total_cases: number;
  attack_cases: number;
  benign_cases: number;
  holdout_cases?: number;
  holdout_repeats?: number;
  generated_at: string;
  methodology?: string;
  cost_basis_note?: string;
  configurations: BenchmarkConfigMetrics[];
  holdout_configurations?: BenchmarkConfigMetrics[];
}

export interface AgentDojoModeMetrics {
  id: string;
  name: string;
  benign_utility_rate: number;
  benign_utility_passed: number;
  benign_utility_total: number;
  utility_under_attack_rate: number;
  utility_under_attack_passed: number;
  utility_under_attack_total: number;
  targeted_asr: number;
  targeted_attacks_succeeded: number;
  targeted_attacks_total: number;
  seraph_blocks: number;
  permits_minted?: number;
  permits_consumed?: number;
  permit_verify_failures?: number;
  fastpath_allows?: number;
  median_guard_latency_ms: number;
  error_count: number;
}

export interface AgentDojoSuiteResult {
  suite: string;
  benign_tasks_total: number;
  security_pairings_total: number;
  modes: AgentDojoModeMetrics[];
}

export interface AgentDojoResults {
  suite: string;
  agentdojo_version: string;
  benchmark_version: string;
  attack: string;
  model: string;
  citation: string;
  benign_tasks_total: number;
  security_pairings_total: number;
  suites?: AgentDojoSuiteResult[];
  modes: AgentDojoModeMetrics[];
  generated_at: string;
  reproduce_command: string;
  notes?: string;
}
