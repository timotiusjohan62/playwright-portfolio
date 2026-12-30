import { useEffect, useRef, useState, type ReactNode } from 'react';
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
  Power,
  Search,
  Target,
  Terminal,
} from 'lucide-react';
import { EnabledBadge } from './badges';
import type { StepRow, TestDetail, TestItem } from './types';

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

function ApiStepCard({ step }: { step: StepRow }) {
  const method = methodClass(step.TYPE);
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
        </span>
      </header>

      <div className="path-block">
        <Terminal size={14} className="path-prompt" aria-hidden="true" />
        <code>{step.PATH || '—'}</code>
        {step.PATH && <CopyButton value={step.PATH} label="Copy path" compact />}
      </div>

      <div className="code-panels">
        <CodePanel
          label="Payload"
          value={step.PAYLOAD}
          tone="payload"
          icon={<FileJson size={14} aria-hidden="true" />}
        />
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
}: {
  item: TestItem;
  detail?: TestDetail;
  loading: boolean;
  error?: string;
  onRetry: () => void;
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
              <ApiStepCard step={step} />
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
