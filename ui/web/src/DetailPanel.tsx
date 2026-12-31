import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Braces,
  Check,
  Clock3,
  Copy,
  FileJson,
  Filter,
  GitBranch,
  Hash,
  ListChecks,
  Loader2,
  Power,
  Search,
  Target,
  Terminal,
} from 'lucide-react';
import { updateApiStep } from './api';
import { EnabledBadge } from './badges';
import type {
  ApiWorkflowDetail,
  StepRow,
  StepSaveStatus,
  TestDetail,
  TestItem,
  UpdateApiStepInput,
} from './types';

function prettyJson(value: string | null): string {
  if (!value) return '';
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

function methodClass(method: string | null): string {
  return (method || 'api').toLowerCase();
}

async function writeClipboard(value: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('Copy is not available in this browser.');
}

function CopyButton({
  value,
  label,
  compact = false,
}: {
  value: string;
  label: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current);
    };
  }, []);

  async function copy() {
    try {
      await writeClipboard(value);
      setCopied(true);
      if (timer.current !== undefined) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      className={`copy-button${copied ? ' copied' : ''}${compact ? ' copy-button-compact' : ''}`}
      onClick={() => void copy()}
      aria-label={copied ? 'Copied' : label}
      title={label}
    >
      {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
      <span>{copied ? 'Copied' : compact ? '' : 'Copy'}</span>
    </button>
  );
}

function CodePanel({
  label,
  value,
  tone,
  icon,
}: {
  label: string;
  value: string | null;
  tone: 'payload' | 'extract' | 'schema';
  icon: ReactNode;
}) {
  if (!value || !value.trim()) return null;
  const formatted = prettyJson(value);

  return (
    <section className={`code-panel code-${tone}`}>
      <header className="code-panel-head">
        <span className="code-panel-label">
          {icon}
          {label}
        </span>
        <CopyButton value={formatted} label={`Copy ${label.toLowerCase()}`} />
      </header>
      <pre>{formatted}</pre>
    </section>
  );
}

function ApiStepCard({
  step,
  editingDisabled,
  onStepUpdated,
}: {
  step: StepRow;
  editingDisabled: boolean;
  onStepUpdated: (detail: ApiWorkflowDetail) => void;
}) {
  const method = methodClass(step.TYPE);
  const initialSaved = useRef({
    path: step.PATH ?? '',
    payload: prettyJson(step.PAYLOAD),
  }).current;
  const [path, setPath] = useState(initialSaved.path);
  const [payload, setPayload] = useState(initialSaved.payload);
  const [status, setStatus] = useState<StepSaveStatus>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const savedRef = useRef(initialSaved);
  const draftRef = useRef({ path, payload });
  const savingRef = useRef(false);
  const queuedRef = useRef(false);
  const mountedRef = useRef(true);
  const debounceRef = useRef<number | undefined>(undefined);
  const savedTimerRef = useRef<number | undefined>(undefined);
  const onSavedRef = useRef(onStepUpdated);
  onSavedRef.current = onStepUpdated;
  const saveRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (debounceRef.current !== undefined) window.clearTimeout(debounceRef.current);
      if (savedTimerRef.current !== undefined) window.clearTimeout(savedTimerRef.current);
    };
  }, []);

  // Keep the editor in sync if the step changes from a refreshed detail,
  // unless the user already has an unsaved draft in progress.
  useEffect(() => {
    const next = { path: step.PATH ?? '', payload: prettyJson(step.PAYLOAD) };
    const previous = savedRef.current;
    if (next.path === previous.path && next.payload === previous.payload) return;
    const draft = draftRef.current;
    const wasClean = draft.path === previous.path && draft.payload === previous.payload;
    savedRef.current = next;
    if (wasClean && !savingRef.current) {
      draftRef.current = next;
      setPath(next.path);
      setPayload(next.payload);
    }
  }, [step.PATH, step.PAYLOAD]);

  const save = useCallback(async () => {
    if (editingDisabled) return;
    if (savingRef.current) {
      queuedRef.current = true;
      return;
    }

    const draft = draftRef.current;
    const saved = savedRef.current;
    const pathChanged = draft.path !== saved.path;
    const payloadChanged = draft.payload !== saved.payload;
    if (!pathChanged && !payloadChanged) return;

    if (pathChanged && draft.path.trim() === '') {
      setStatus('error');
      setSaveError('Path is required.');
      return;
    }

    const input: UpdateApiStepInput = {};
    if (pathChanged) input.path = draft.path;
    if (payloadChanged) input.payload = draft.payload;

    savingRef.current = true;
    queuedRef.current = false;
    if (savedTimerRef.current !== undefined) {
      window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = undefined;
    }
    setSaveError(null);
    setStatus('saving');

    try {
      const detail = await updateApiStep(step.ID, input);
      onSavedRef.current(detail);
      if (!mountedRef.current) return;

      const updatedStep = detail.steps.find((candidate) => candidate.ID === step.ID);
      const nextSaved = {
        path: updatedStep?.PATH ?? (pathChanged ? draft.path.trim() : saved.path),
        payload: prettyJson(updatedStep?.PAYLOAD ?? null),
      };
      savedRef.current = nextSaved;

      const latest = draftRef.current;
      if (latest.path === draft.path && latest.payload === draft.payload) {
        draftRef.current = nextSaved;
        setPath(nextSaved.path);
        setPayload(nextSaved.payload);
        setStatus('saved');
        savedTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) {
            setStatus((current) => (current === 'saved' ? 'idle' : current));
          }
        }, 2400);
      } else {
        setStatus('dirty');
      }
    } catch (error) {
      if (!mountedRef.current) return;
      setStatus('error');
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      savingRef.current = false;
      if (mountedRef.current && queuedRef.current && !editingDisabled) {
        queuedRef.current = false;
        void saveRef.current();
      }
    }
  }, [editingDisabled, step.ID]);

  saveRef.current = save;

  useEffect(() => {
    draftRef.current = { path, payload };
    const saved = savedRef.current;
    const dirty = path !== saved.path || payload !== saved.payload;

    if (!dirty) {
      setSaveError(null);
      setStatus((current) => (current === 'dirty' || current === 'error' ? 'idle' : current));
      return;
    }

    if (editingDisabled) return;

    if (path.trim() === '') {
      setStatus('error');
      setSaveError('Path is required.');
      return;
    }

    setSaveError(null);
    setStatus((current) => (current === 'saving' ? current : 'dirty'));
    if (debounceRef.current !== undefined) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = undefined;
      void saveRef.current();
    }, 700);

    return () => {
      if (debounceRef.current !== undefined) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = undefined;
      }
    };
  }, [path, payload, editingDisabled]);

  function flushSave() {
    if (debounceRef.current !== undefined) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = undefined;
    }
    void saveRef.current();
  }

  return (
    <article className="step-card">
      <header className="step-header">
        <span className={`method-chip method-${method}`}>{step.TYPE || 'API'}</span>
        <strong className="step-title">
          Step {step.STEP_ORDER}: {step.TITLE || '(untitled)'}
        </strong>
        <span className="step-facts">
          <span className="step-meta">ID #{step.ID}</span>
          <span className="status-chip">Expect {step.EXPECTED_STATUS ?? '—'}</span>
          <EnabledBadge state={step.IS_EXECUTED === '1' ? 'enabled' : 'disabled'} />
          {status !== 'idle' && (
            <span
              className={`save-state save-state-${status}`}
              role="status"
              aria-live="polite"
            >
              {status === 'saving' ? (
                <Loader2 size={12} className="spin" aria-hidden="true" />
              ) : status === 'saved' ? (
                <Check size={12} aria-hidden="true" />
              ) : status === 'error' ? (
                <AlertTriangle size={12} aria-hidden="true" />
              ) : (
                <span className="save-dot" aria-hidden="true" />
              )}
              {status === 'dirty'
                ? 'Unsaved'
                : status === 'saving'
                  ? 'Saving…'
                  : status === 'saved'
                    ? 'Saved'
                    : 'Save failed'}
            </span>
          )}
        </span>
      </header>

      <div className="path-block">
        <Terminal size={14} className="path-prompt" aria-hidden="true" />
        <input
          className="path-input"
          value={path}
          onChange={(event) => setPath(event.target.value)}
          onBlur={flushSave}
          disabled={editingDisabled}
          aria-label={`Path for step ${step.STEP_ORDER}`}
          placeholder="/api/path"
          spellCheck={false}
          autoComplete="off"
        />
        {path.trim() && <CopyButton value={path.trim()} label="Copy path" compact />}
      </div>

      {saveError && (
        <p className="step-save-error" role="alert">
          <AlertTriangle size={13} aria-hidden="true" />
          {saveError}
        </p>
      )}

      <div className="code-panels">
        <section className="code-panel code-payload code-payload-editable">
          <header className="code-panel-head">
            <span className="code-panel-label">
              <FileJson size={14} aria-hidden="true" />
              Payload
            </span>
            <CopyButton value={payload} label="Copy payload" />
          </header>
          <textarea
            className="payload-editor"
            value={payload}
            onChange={(event) => setPayload(event.target.value)}
            onBlur={flushSave}
            disabled={editingDisabled}
            aria-label={`Payload for step ${step.STEP_ORDER}`}
            placeholder="No payload — add JSON or leave empty"
            spellCheck={false}
            rows={Math.min(14, Math.max(4, payload.split('\n').length + 1))}
          />
        </section>
        <CodePanel
          label="Extract key"
          value={step.EXTRACT_KEY}
          tone="extract"
          icon={<GitBranch size={14} aria-hidden="true" />}
        />
        <CodePanel
          label="Expected schema"
          value={step.EXPECTED_SCHEMA}
          tone="schema"
          icon={<Braces size={14} aria-hidden="true" />}
        />
      </div>
    </article>
  );
}

function DetailSkeleton() {
  return (
    <div className="detail-panel" aria-label="Loading test data">
      <div className="detail-skeleton">
        <div className="skeleton skeleton-line" style={{ width: '32%', height: 16 }} />
        <div className="skeleton skeleton-block" />
        <div className="skeleton skeleton-block" />
      </div>
    </div>
  );
}

export default function DetailPanel({
  item,
  detail,
  loading,
  error,
  onRetry,
  onStepUpdated,
  editingDisabled = false,
}: {
  item: TestItem;
  detail?: TestDetail;
  loading: boolean;
  error?: string;
  onRetry: () => void;
  onStepUpdated?: (detail: ApiWorkflowDetail) => void;
  editingDisabled?: boolean;
}) {
  if (loading && !detail) return <DetailSkeleton />;

  if (error && !detail) {
    return (
      <div className="detail-panel">
        <div className="alert alert-error" role="alert">
          <span className="alert-content">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
          </span>
          <button type="button" className="button button-small" onClick={onRetry}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!detail) return null;

  if (detail.type === 'api') {
    return (
      <div className="detail-panel">
        <div className="detail-head">
          <div className="detail-heading">
            <span className="detail-kicker">
              <GitBranch size={13} aria-hidden="true" />
              API workflow
            </span>
            <h3>{detail.name}</h3>
          </div>
          <div className="detail-facts">
            <span className="fact-chip">
              <ListChecks size={13} aria-hidden="true" />
              {detail.stepCount} step{detail.stepCount === 1 ? '' : 's'}
            </span>
            <span className="fact-chip">
              <Power size={13} aria-hidden="true" />
              {detail.enabledSteps} enabled for CLI
            </span>
            {item.type === 'api' && item.methods.length > 0 && (
              <span className="fact-methods">
                {item.methods.map((method) => (
                  <span key={method} className={`method-chip method-${methodClass(method)}`}>
                    {method}
                  </span>
                ))}
              </span>
            )}
          </div>
        </div>

        <ol className="step-timeline">
          {detail.steps.map((step, index) => (
            <li className="step-item" key={step.ID}>
              <span className={`step-node method-${methodClass(step.TYPE)}`} aria-hidden="true">
                {String(index + 1).padStart(2, '0')}
              </span>
              <ApiStepCard
                step={step}
                editingDisabled={editingDisabled}
                onStepUpdated={onStepUpdated ?? (() => {})}
              />
            </li>
          ))}
        </ol>
      </div>
    );
  }

  const scenario = detail.scenario;
  const expectNoResults = scenario.EXPECT_RESULTS === '0';
  const fields: Array<{ label: string; icon: ReactNode; value: ReactNode; wide?: boolean }> = [
    {
      label: 'Search text',
      icon: <Search size={13} aria-hidden="true" />,
      value: scenario.SEARCH_TEXT ? <code className="value-code">{scenario.SEARCH_TEXT}</code> : '—',
      wide: true,
    },
    {
      label: 'Start time',
      icon: <Clock3 size={13} aria-hidden="true" />,
      value: scenario.START_TIME || '—',
    },
    {
      label: 'End time',
      icon: <Clock3 size={13} aria-hidden="true" />,
      value: scenario.END_TIME || '—',
    },
    {
      label: 'Filter label',
      icon: <Filter size={13} aria-hidden="true" />,
      value: scenario.FILTER_LABEL ? <code className="value-code">{scenario.FILTER_LABEL}</code> : '—',
    },
    {
      label: 'Filter value',
      icon: <Filter size={13} aria-hidden="true" />,
      value: scenario.FILTER_VALUE ? <code className="value-code">{scenario.FILTER_VALUE}</code> : '—',
    },
    {
      label: 'Filter code',
      icon: <Hash size={13} aria-hidden="true" />,
      value: scenario.FILTER_CODE ? <code className="value-code">{scenario.FILTER_CODE}</code> : '—',
      wide: true,
    },
    {
      label: 'Expect results',
      icon: <Target size={13} aria-hidden="true" />,
      value: (
        <span className={`expect-chip ${expectNoResults ? 'expect-no' : 'expect-yes'}`}>
          {expectNoResults ? 'No (0)' : 'Yes (1)'}
        </span>
      ),
    },
    {
      label: 'CLI state',
      icon: <Power size={13} aria-hidden="true" />,
      value: <EnabledBadge state={scenario.IS_EXECUTED === '1' ? 'enabled' : 'disabled'} />,
    },
  ];

  return (
    <div className="detail-panel">
      <div className="detail-head">
        <div className="detail-heading">
          <span className="detail-kicker detail-kicker-log">
            <Search size={13} aria-hidden="true" />
            Log Search scenario
          </span>
          <h3>{scenario.SCENARIO_NAME}</h3>
        </div>
        <div className="detail-facts">
          <span className="fact-chip">
            <Hash size={13} aria-hidden="true" />
            Scenario ID {scenario.ID}
          </span>
          <span className="fact-chip">LOG_SEARCH</span>
        </div>
      </div>

      <dl className="scenario-grid kv-grid">
        {fields.map((field) => (
          <div className={`scenario-card kv-row${field.wide ? ' scenario-wide' : ''}`} key={field.label}>
            <dt>
              {field.icon}
              {field.label}
            </dt>
            <dd>{field.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
