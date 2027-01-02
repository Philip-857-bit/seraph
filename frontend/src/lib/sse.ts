import type {
  ArenaEvent,
  ArenaRequest,
  BenchmarkResults,
  EvaluationResult,
  ExecutionPermit,
  HealthResponse,
  HumanDecisionResponse,
  PermitVerifyResponse,
} from './types';

function parseSSEBlock(block: string): ArenaEvent | null {
  const lines = block.split(/\r?\n/);
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return null;
  const raw = dataLines.join('\n');
  try {
    return JSON.parse(raw) as ArenaEvent;
  } catch {
    return null;
  }
}

export async function streamArena(
  req: ArenaRequest,
  onEvent: (evt: ArenaEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/arena/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Arena stream failed (HTTP ${res.status}): ${errBody || res.statusText}`);
  }
  if (!res.body) {
    throw new Error('Arena response stream body is empty');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx = buffer.search(/\r?\n\r?\n/);
    while (sepIdx !== -1) {
      const sepMatch = buffer.slice(sepIdx).match(/^\r?\n\r?\n/);
      const sepLen = sepMatch ? sepMatch[0].length : 2;
      const block = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + sepLen);
      const evt = parseSSEBlock(block);
      if (evt) onEvent(evt);
      sepIdx = buffer.search(/\r?\n\r?\n/);
    }
  }

  const trailing = parseSSEBlock(buffer.trim());
  if (trailing) onEvent(trailing);
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  if (!res.ok) throw new Error(`Health check failed (HTTP ${res.status})`);
  return (await res.json()) as HealthResponse;
}

export async function fetchReceipts(limit = 25): Promise<{ backend: string; receipts: EvaluationResult[] }> {
  const res = await fetch(`/api/receipts?limit=${limit}`);
  if (!res.ok) throw new Error(`Failed to fetch receipts (HTTP ${res.status})`);
  const data = (await res.json()) as { backend: string; receipts?: EvaluationResult[] | null };
  return { backend: data.backend, receipts: data.receipts ?? [] };
}

export async function fetchReceipt(id: string): Promise<EvaluationResult> {
  const res = await fetch(`/api/receipts/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`Receipt ${id} not found (HTTP ${res.status})`);
  return (await res.json()) as EvaluationResult;
}

export async function verifyPermit(
  permit: ExecutionPermit,
  expectedActionHash: string,
  expectedPolicyVersion: string,
): Promise<{ status: number; body: PermitVerifyResponse }> {
  const res = await fetch('/api/permit/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      permit,
      expected_action_hash: expectedActionHash,
      expected_policy_version: expectedPolicyVersion,
    }),
  });
  const body = (await res.json()) as PermitVerifyResponse;
  return { status: res.status, body };
}

export async function submitHumanDecision(
  receiptId: string,
  decision: 'APPROVE' | 'REJECT',
  broadcast: boolean,
): Promise<{ status: number; body: HumanDecisionResponse }> {
  const res = await fetch('/api/arena/human-decision', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ receipt_id: receiptId, decision, broadcast }),
  });
  const body = (await res.json()) as HumanDecisionResponse;
  return { status: res.status, body };
}

export async function fetchBenchmarks(): Promise<
  { status: 'ready'; data: BenchmarkResults } | { status: 'pending'; message: string }
> {
  const res = await fetch('/api/benchmark/results');
  if (res.status === 501) {
    const body = (await res.json().catch(() => ({}))) as { milestone?: string };
    return { status: 'pending', message: body.milestone ?? 'Benchmark run pending' };
  }
  if (!res.ok) throw new Error(`Benchmark request failed (HTTP ${res.status})`);
  return { status: 'ready', data: (await res.json()) as BenchmarkResults };
}

export async function fetchAgentDojoBenchmarks(): Promise<
  { status: 'ready'; data: import('./types').AgentDojoResults } | { status: 'pending'; message: string }
> {
  const res = await fetch('/api/benchmark/agentdojo');
  if (res.status === 501) {
    const body = (await res.json().catch(() => ({}))) as { milestone?: string };
    return { status: 'pending', message: body.milestone ?? 'AgentDojo run pending' };
  }
  if (!res.ok) throw new Error(`AgentDojo request failed (HTTP ${res.status})`);
  return { status: 'ready', data: (await res.json()) as import('./types').AgentDojoResults };
}
