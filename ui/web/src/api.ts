import type {
  ApiWorkflowDetail,
  CreateApiWorkflowInput,
  CreateLogScenarioInput,
  LogScenarioDetail,
  RunEnvironment,
  RunSelectionInput,
  RunSnapshot,
  RunSummary,
  TestDetail,
  TestListResponse,
  UpdateApiStepInput,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new Error('Could not reach the Test Runner server. Is it still running?');
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Non-JSON responses fall through to the generic status error below.
  }

  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `Request failed with status ${response.status}.`;
    throw new Error(message);
  }

  return body as T;
}

export function fetchTests(): Promise<TestListResponse> {
  return request<TestListResponse>('/api/tests');
}

export function fetchDetail(
  type: 'api' | 'log',
  id: string | number,
): Promise<TestDetail> {
  const params = new URLSearchParams({ type, id: String(id) });
  return request<TestDetail>(`/api/tests/detail?${params.toString()}`);
}

export function createApiWorkflow(input: CreateApiWorkflowInput): Promise<ApiWorkflowDetail> {
  return request<ApiWorkflowDetail>('/api/tests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'api', ...input }),
  });
}

export function createLogScenario(input: CreateLogScenarioInput): Promise<LogScenarioDetail> {
  return request<LogScenarioDetail>('/api/tests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'log', ...input }),
  });
}

export function updateApiStep(
  stepId: number,
  input: UpdateApiStepInput,
): Promise<ApiWorkflowDetail> {
  return request<ApiWorkflowDetail>('/api/tests/step', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: stepId, ...input }),
  });
}

export function createRun(
  items: RunSelectionInput[],
  environment: RunEnvironment,
): Promise<RunSnapshot> {
  return request<RunSnapshot>('/api/runs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items, environment }),
  });
}

export async function fetchRuns(): Promise<RunSummary[]> {
  const data = await request<{ runs: RunSummary[] }>('/api/runs');
  return data.runs;
}

export function fetchRun(id: string): Promise<RunSnapshot> {
  return request<RunSnapshot>(`/api/runs/${encodeURIComponent(id)}`);
}

export function cancelRun(id: string): Promise<RunSnapshot> {
  return request<RunSnapshot>(`/api/runs/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  });
}
