import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock3,
  MinusCircle,
  PanelRightClose,
  PanelRightOpen,
  Square,
  Terminal,
  XCircle,
} from 'lucide-react';
import { ResultIconBadge, RunStatusBadge, TypeBadge, runStatusLabel } from './badges';
import type { RunSnapshot } from './types';

function formatDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return '';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${seconds}s`;
}

function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString();
}

function ResultErrorDetails({ error, defaultOpen }: { error: string; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      className="result-error-details"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <AlertTriangle size={13} aria-hidden="true" />
        <span>Error details</span>
        <ChevronDown size={14} className="details-chevron" aria-hidden="true" />
      </summary>
      <pre className="result-error">{error}</pre>
    </details>
  );
}

export default function RunConsole({
  run,
  active,
  collapsed,
  onToggleCollapsed,
  onCancel,
  cancelPending,
}: {
  run: RunSnapshot | null;
  active: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onCancel: () => void;
  cancelPending: boolean;
}) {
  if (collapsed) {
    return (
      <aside className="run-panel side-console collapsed" aria-label="Latest test run">
        <div className="console-rail">
          <button
            type="button"
            className="console-toggle"
            onClick={onToggleCollapsed}
            aria-label="Expand run console"
            title="Expand run console"
          >
            <PanelRightOpen size={18} aria-hidden="true" />
          </button>
          <span
            className={`rail-signal${run ? ` rail-${run.status}` : ''}`}
            title={
              run
                ? `Last run: ${runStatusLabel(run.status)} · ${run.environment.toUpperCase()}`
                : 'No runs yet'
            }
            aria-hidden="true"
          />
          <span className="rail-label">Run console</span>
          {run && <span className="rail-count">{run.results.length}</span>}
        </div>
      </aside>
    );
  }

  const total = run?.results.length ?? 0;
  const done = run ? run.counts.passed + run.counts.failed + run.counts.skipped : 0;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const barWidth = active && total > 0 ? Math.max(percent, 7) : percent;

  return (
    <aside
      className={`run-panel side-console${run ? ' has-run' : ''}${active ? ' is-active' : ''}`}
      aria-label="Latest test run"
    >
      <header className="console-head">
        <div className="console-heading">
          <span className="console-mark" aria-hidden="true">
            <Activity size={17} />
          </span>
          <div>
            <span className="console-kicker">Live output</span>
            <h2>Run console</h2>
          </div>
        </div>
        <button
          type="button"
          className="console-toggle"
          onClick={onToggleCollapsed}
          aria-label="Collapse run console"
          title="Collapse run console"
        >
          <PanelRightClose size={18} aria-hidden="true" />
        </button>
      </header>

      {!run ? (
        <div className="console-empty">
          <div className="console-empty-art" aria-hidden="true">
            <Activity size={24} />
          </div>
          <h3>No runs yet</h3>
          <p>
            Choose a test or select several, then run them. Live status, errors and
            Playwright output will appear here.
          </p>
          <div className="console-empty-flow" aria-hidden="true">
            <span>Select</span>
            <ArrowRight size={13} />
            <span>Run</span>
            <ArrowRight size={13} />
            <span>Inspect</span>
          </div>
        </div>
      ) : (
        <div className="console-body">
          <div className="run-meta">
            <div className="run-id-row">
              <code className="run-id" title={run.id}>
                {run.id}
              </code>
              <div className="run-id-tags">
                <span
                  className={`run-env run-env-${run.environment}`}
                  title={`Environment: ${run.environment.toUpperCase()}`}
                >
                  {run.environment.toUpperCase()}
                </span>
                <RunStatusBadge status={run.status} />
              </div>
            </div>
            <div className="run-actions">
              <span className="run-time">
                {run.environment.toUpperCase()} · Started {formatDateTime(run.startedAt)} ·{' '}
                {formatDuration(run.elapsedMs)}
                {run.exitCode !== null ? ` · exit ${run.exitCode}` : ''}
              </span>
              {active && (
                <button
                  type="button"
                  className="button button-danger button-small cancel-run-button"
                  onClick={onCancel}
                  disabled={cancelPending || run.status === 'cancelling'}
                >
                  <Square size={11} fill="currentColor" aria-hidden="true" />
                  {run.status === 'cancelling' || cancelPending ? 'Cancelling…' : 'Cancel run'}
                </button>
              )}
            </div>
          </div>

          <div className="run-progress">
            <div
              className={`progress-track progress-${run.status}`}
              role="progressbar"
              aria-label="Run progress"
              aria-valuemin={0}
              aria-valuemax={Math.max(total, 1)}
              aria-valuenow={done}
            >
              <span
                className={`progress-fill${active ? ' is-active' : ''}`}
                style={{ width: `${barWidth}%` }}
              />
            </div>
            <div className="progress-meta">
              <span>
                {total === 0
                  ? 'No results reported'
                  : active
                    ? `${done} of ${total} complete`
                    : `${done} of ${total} results`}
              </span>
              <strong>{total === 0 ? '—' : `${percent}%`}</strong>
            </div>
          </div>

          <div className="run-counts">
            <span className="count-pill count-passed">
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>Passed</span>
              <strong>{run.counts.passed}</strong>
            </span>
            <span className="count-pill count-failed">
              <XCircle size={14} aria-hidden="true" />
              <span>Failed</span>
              <strong>{run.counts.failed}</strong>
            </span>
            <span className="count-pill count-skipped">
              <MinusCircle size={14} aria-hidden="true" />
              <span>Skipped</span>
              <strong>{run.counts.skipped}</strong>
            </span>
            <span className="count-pill count-not_run">
              <Circle size={14} aria-hidden="true" />
              <span>Not run</span>
              <strong>{run.counts.not_run}</strong>
            </span>
          </div>

          {run.error && (
            <pre className="run-error" role="alert">
              {run.error}
            </pre>
          )}

          <div className="run-results-heading">
            <span>Results</span>
            <strong>{run.results.length}</strong>
          </div>

          {run.results.length === 0 ? (
            <p className="run-results-empty">No per-test results have been reported yet.</p>
          ) : (
            <ul className="run-results">
              {run.results.map((result) => {
                const duration = formatDuration(result.durationMs);
                return (
                  <li
                    className={`run-result run-result-${result.status}`}
                    key={`${result.index}-${result.type}-${result.id}`}
                  >
                    <span className={`run-result-icon status-${result.status}`} aria-hidden="true">
                      <ResultIconBadge status={result.status} />
                    </span>
                    <div className="run-result-main">
                      <div className="run-result-title">
                        <TypeBadge type={result.type} />
                        <span className="run-result-name">{result.name}</span>
                      </div>
                      {duration && (
                        <span className="run-duration">
                          <Clock3 size={12} aria-hidden="true" />
                          {duration}
                          {result.flaky ? ' · flaky' : ''}
                        </span>
                      )}
                      {result.error && (
                        <ResultErrorDetails
                          error={result.error}
                          defaultOpen={result.status === 'failed'}
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <details className="run-log">
            <summary>
              <span className="run-log-title">
                <Terminal size={14} aria-hidden="true" />
                Raw output
              </span>
              <span className="run-log-meta">
                {run.logs ? `${run.logs.length.toLocaleString()} chars` : 'empty'}
                <ChevronDown size={14} className="details-chevron" aria-hidden="true" />
              </span>
            </summary>
            <pre>{run.logs || 'No output captured.'}</pre>
          </details>
        </div>
      )}
    </aside>
  );
}
