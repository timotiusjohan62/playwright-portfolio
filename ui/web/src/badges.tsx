import { CheckCircle2, Circle, MinusCircle, XCircle } from 'lucide-react';
import type { EnabledState, ItemResultStatus, RunResult, RunStatus } from './types';

export function enabledLabel(state: EnabledState): string {
  if (state === 'enabled') return 'Enabled';
  if (state === 'partial') return 'Partial';
  return 'Disabled';
}

export function itemResultLabel(status: ItemResultStatus): string {
  if (status === 'passed') return 'Passed';
  if (status === 'failed') return 'Failed';
  if (status === 'skipped') return 'Skipped';
  return 'Not run';
}

export function runStatusLabel(status: RunStatus): string {
  if (status === 'running') return 'Running';
  if (status === 'cancelling') return 'Cancelling';
  if (status === 'completed') return 'Completed';
  if (status === 'failed') return 'Failed';
  if (status === 'cancelled') return 'Cancelled';
  return 'Error';
}

export function EnabledBadge({ state }: { state: EnabledState }) {
  return (
    <span
      className={`enabled-pill enabled-${state}`}
      title={`CLI state: IS_EXECUTED (${enabledLabel(state)})`}
    >
      <span className="enabled-dot" aria-hidden="true" />
      {enabledLabel(state)}
    </span>
  );
}

function ResultIcon({ status }: { status: ItemResultStatus }) {
  if (status === 'passed') return <CheckCircle2 size={14} aria-hidden="true" />;
  if (status === 'failed') return <XCircle size={14} aria-hidden="true" />;
  if (status === 'skipped') return <MinusCircle size={14} aria-hidden="true" />;
  return <Circle size={14} aria-hidden="true" />;
}

export function ResultIconBadge({ status }: { status: ItemResultStatus }) {
  return <ResultIcon status={status} />;
}

export function ResultBadge({ result }: { result?: RunResult }) {
  if (!result) {
    return (
      <span className="result-empty" title="No result in the latest run">
        —
      </span>
    );
  }
  return (
    <span className={`result-pill result-${result.status}`}>
      <ResultIcon status={result.status} />
      <span>
        {itemResultLabel(result.status)}
        {result.flaky ? ' (flaky)' : ''}
      </span>
    </span>
  );
}

export function RunStatusBadge({ status }: { status: RunStatus }) {
  const working = status === 'running' || status === 'cancelling';
  return (
    <span className={`run-status run-status-${status}`}>
      {working && <span className="status-pulse" aria-hidden="true" />}
      {runStatusLabel(status)}
    </span>
  );
}

export function TypeBadge({ type }: { type: 'api' | 'log' }) {
  return <span className={`type-pill type-${type}`}>{type === 'api' ? 'API' : 'Log'}</span>;
}
