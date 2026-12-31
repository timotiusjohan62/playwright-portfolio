import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import {
  Activity,
  AlertTriangle,
  Braces,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Layers,
  ListChecks,
  Loader2,
  Moon,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  Server,
  SlidersHorizontal,
  Sun,
  Workflow,
  X,
} from 'lucide-react';
import AddTestDialog from './AddTestDialog';
import DetailPanel from './DetailPanel';
import RunConsole from './RunConsole';
import Toasts, { useToasts } from './Toasts';
import { EnabledBadge, ResultBadge } from './badges';
import {
  cancelRun,
  createRun,
  fetchDetail,
  fetchRun,
  fetchRuns,
  fetchTests,
} from './api';
import type {
  EnabledState,
  RunEnvironment,
  RunResult,
  RunSelectionInput,
  RunSnapshot,
  RunStatus,
  TestCounts,
  TestDetail,
  TestItem,
  TestListResponse,
} from './types';

const PAGE_SIZE = 50;
const ACTIVE_STATUSES = new Set<RunStatus>(['running', 'cancelling']);
const TYPE_FILTERS = ['all', 'api', 'log'] as const;
const ENABLED_FILTERS = ['all', 'enabled', 'disabled'] as const;
const THEME_KEY = 'signal-desk-theme';
const ENV_KEY = 'signal-desk-env';
const ENVIRONMENTS: readonly RunEnvironment[] = ['sit', 'uat'];
const SIGNAL_BARS = [
  34, 52, 40, 68, 46, 78, 58, 90, 66, 42, 72, 50, 84, 62, 38, 56, 76, 48, 66, 92, 54, 70, 44,
  60, 36, 50, 64, 40,
];

type TypeFilter = (typeof TYPE_FILTERS)[number];
type EnabledFilter = (typeof ENABLED_FILTERS)[number];
type Theme = 'light' | 'dark';

function itemKey(item: Pick<TestItem, 'type' | 'id'>): string {
  return `${item.type}:${item.id}`;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function getInitialTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Ignore unavailable storage and fall back to the OS preference.
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function getInitialEnvironment(): RunEnvironment {
  try {
    const stored = window.localStorage.getItem(ENV_KEY);
    if (stored === 'sit' || stored === 'uat') return stored;
  } catch {
    // Ignore unavailable storage and fall back to SIT.
  }
  return 'sit';
}

function summarizeItem(item: TestItem): string {
  if (item.type === 'api') {
    const steps = `${item.stepCount} step${item.stepCount === 1 ? '' : 's'}`;
    const base = `${steps} · ${item.methods.join(' / ') || 'No method'}`;
    return item.endpoints.length > 0 ? `${base} · ${item.endpoints.join(', ')}` : base;
  }

  const parts: string[] = [];
  if (item.searchTextValue) parts.push(item.searchTextValue);
  if (item.startTime || item.endTime) {
    parts.push(`${item.startTime ?? '…'} → ${item.endTime ?? '…'}`);
  }
  if (item.filterLabel) {
    parts.push(`${item.filterLabel}${item.filterValue ? `=${item.filterValue}` : ''}`);
  } else if (item.filterValue) {
    parts.push(item.filterValue);
  }
  if (item.filterCode) parts.push(item.filterCode);
  if (item.expectResultsValue === '0') parts.push('expect no results');
  return parts.join(' · ') || 'No search criteria';
}

function methodClass(method: string): string {
  return method.trim().toLowerCase();
}

function MethodChip({ method }: { method: string }) {
  return <span className={`method-chip method-${methodClass(method)}`}>{method}</span>;
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        <Activity size={19} strokeWidth={2.4} />
      </span>
      <span className="brand-copy">
        <strong>Signal Desk</strong>
        <small>Test Runner</small>
      </span>
    </div>
  );
}

function SelectAllCheckbox({
  checked,
  indeterminate,
  disabled,
  onChange,
}: {
  checked: boolean;
  indeterminate: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label="Select all rows on this page"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
    />
  );
}

function RowSummary({ item }: { item: TestItem }) {
  const summary = summarizeItem(item);
  if (item.type === 'api') {
    return (
      <span className="row-summary" title={summary}>
        <span className="summary-count">
          {item.stepCount} step{item.stepCount === 1 ? '' : 's'}
        </span>
        {item.methods.length > 0 ? (
          <span className="method-list">
            {item.methods.map((method) => (
              <MethodChip key={method} method={method} />
            ))}
          </span>
        ) : (
          <span className="summary-text">No method</span>
        )}
      </span>
    );
  }
  return (
    <span className="summary-text" title={summary}>
      {summary}
    </span>
  );
}

function RowFragment({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [environment, setEnvironment] = useState<RunEnvironment>(getInitialEnvironment);
  const [list, setList] = useState<TestListResponse | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [enabledFilter, setEnabledFilter] = useState<EnabledFilter>('all');
  const [endpointFilter, setEndpointFilter] = useState('all');
  const [page, setPage] = useState(1);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [detailCache, setDetailCache] = useState<Record<string, TestDetail>>({});
  const [detailLoading, setDetailLoading] = useState<Record<string, boolean>>({});
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});

  const [run, setRun] = useState<RunSnapshot | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [consoleCollapsed, setConsoleCollapsed] = useState(() =>
    window.matchMedia('(max-width: 1279px)').matches,
  );

  const searchRef = useRef<HTMLInputElement>(null);
  const { toasts, pushToast, removeToast } = useToasts();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Theme still applies for this session when storage is unavailable.
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.env = environment;
    try {
      window.localStorage.setItem(ENV_KEY, environment);
    } catch {
      // The selected environment still applies for this session.
    }
  }, [environment]);

  const loadTests = useCallback(async (showSpinner = true) => {
    if (showSpinner) setListLoading(true);
    try {
      const data = await fetchTests();
      setList(data);
      setListError(null);
    } catch (error) {
      setListError(getErrorMessage(error));
    } finally {
      if (showSpinner) setListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTests();
  }, [loadTests]);

  const handleStepUpdated = useCallback(
    (detail: TestDetail) => {
      const key = itemKey(detail);
      setDetailCache((previous) => ({ ...previous, [key]: detail }));
      setDetailErrors((previous) => {
        if (!(key in previous)) return previous;
        const next = { ...previous };
        delete next[key];
        return next;
      });
      void loadTests(false);
    },
    [loadTests],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const runs = await fetchRuns();
        if (cancelled || runs.length === 0) return;
        const latest = await fetchRun(runs[0].id);
        if (!cancelled) setRun(latest);
      } catch (error) {
        if (!cancelled) setActionError(getErrorMessage(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeRunId = run && ACTIVE_STATUSES.has(run.status) ? run.id : null;
  const runIsActive = activeRunId !== null;

  useEffect(() => {
    if (!activeRunId) return;
    let cancelled = false;
    let timer: number | undefined;
    let errorNotified = false;

    const poll = async () => {
      try {
        const next = await fetchRun(activeRunId);
        if (cancelled) return;
        errorNotified = false;
        setRun(next);
        setActionError(null);
        if (!ACTIVE_STATUSES.has(next.status)) {
          void loadTests(false);

          const hasFailures =
            next.counts.failed > 0 || next.status === 'failed' || next.status === 'error';
          const isCancelled = next.status === 'cancelled';
          const title = isCancelled
            ? 'Run cancelled'
            : hasFailures
              ? next.status === 'failed' || next.status === 'error'
                ? 'Run failed'
                : 'Run finished with failures'
              : 'Run completed';
          const kind = isCancelled ? 'info' : hasFailures ? 'error' : 'success';
          const parts = [
            `${next.counts.passed} passed`,
            `${next.counts.failed} failed`,
            `${next.counts.skipped} skipped`,
          ];
          if (next.counts.not_run > 0) parts.push(`${next.counts.not_run} not run`);
          pushToast(kind, title, parts.join(' · '));
          return;
        }
      } catch (error) {
        if (!cancelled) {
          const message = getErrorMessage(error);
          setActionError(message);
          if (!errorNotified) {
            errorNotified = true;
            pushToast('error', 'Run status unavailable', message);
          }
        }
      }
      if (!cancelled) timer = window.setTimeout(poll, 1000);
    };

    timer = window.setTimeout(poll, 600);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [activeRunId, loadTests, pushToast]);

  useEffect(() => {
    setPage(1);
  }, [query, typeFilter, enabledFilter, endpointFilter]);

  useEffect(() => {
    if (!list) return;
    setSelected((previous) => {
      if (previous.size === 0) return previous;
      const valid = new Set(list.items.map((item) => itemKey(item)));
      const next = new Set<string>();
      let changed = false;
      for (const key of previous) {
        if (valid.has(key)) next.add(key);
        else changed = true;
      }
      return changed ? next : previous;
    });
  }, [list]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || showAdd) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.closest('input, textarea, select, [contenteditable="true"]') ||
          target.closest('[role="dialog"]'))
      ) {
        return;
      }
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showAdd]);

  if (listError && !list) {
    return (
      <div className="app">
        <header className="hero hero-fatal">
          <div className="hero-inner">
            <div className="hero-top">
              <Brand />
              <div className="hero-actions">
                <span className="live-indicator">
                  <span className="live-dot" aria-hidden="true" />
                  Local workspace
                </span>
                <button
                  type="button"
                  className="hero-button"
                  onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
                  aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
                >
                  {theme === 'light' ? (
                    <Moon size={15} aria-hidden="true" />
                  ) : (
                    <Sun size={15} aria-hidden="true" />
                  )}
                  <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
                </button>
              </div>
            </div>
          </div>
        </header>
        <main className="content content-fatal">
          <div className="fatal-card" role="alert">
            <span className="fatal-icon" aria-hidden="true">
              <AlertTriangle size={22} />
            </span>
            <div className="fatal-copy">
              <h2>Could not load test data</h2>
              <p>{listError}</p>
            </div>
            <button
              type="button"
              className="button button-primary"
              onClick={() => void loadTests()}
              disabled={listLoading}
            >
              <RefreshCw size={15} aria-hidden="true" />
              {listLoading ? 'Retrying…' : 'Retry'}
            </button>
          </div>
        </main>
      </div>
    );
  }

  const items = list?.items ?? [];
  const counts: TestCounts | null = list?.counts ?? null;
  const normalizedQuery = query.trim().toLowerCase();
  const endpointOptions = Array.from(
    new Set(
      items.flatMap((item) => (item.type === 'api' ? item.endpoints : [])),
    ),
  ).sort((a, b) => a.localeCompare(b));
  const filtered = items.filter((item) => {
    if (typeFilter !== 'all' && item.type !== typeFilter) return false;
    if (enabledFilter === 'enabled' && !item.enabled) return false;
    if (enabledFilter === 'disabled' && item.enabled) return false;
    if (
      endpointFilter !== 'all' &&
      (item.type !== 'api' || !item.endpoints.includes(endpointFilter))
    ) {
      return false;
    }
    if (normalizedQuery && !item.searchText.includes(normalizedQuery)) return false;
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(pageStart, pageStart + PAGE_SIZE);

  const allPageSelected = pageItems.length > 0 && pageItems.every((item) => selected.has(itemKey(item)));
  const somePageSelected = pageItems.some((item) => selected.has(itemKey(item)));
  const selectedItems = items.filter((item) => selected.has(itemKey(item)));

  const resultByKey = new Map<string, RunResult>();
  for (const result of run?.results ?? []) {
    resultByKey.set(`${result.type}:${result.id}`, result);
  }

  const suggestedSearchTexts = Array.from(
    new Set(
      items.flatMap((item) =>
        item.type === 'log' && item.searchTextValue ? [item.searchTextValue] : [],
      ),
    ),
  ).sort();

  const apiItemCount = items.reduce((total, item) => total + (item.type === 'api' ? 1 : 0), 0);
  const logItemCount = items.length - apiItemCount;
  const enabledCliCount = counts
    ? counts.apiEnabledWorkflows + counts.logEnabledScenarios
    : null;
  const hasActiveFilters =
    query.trim() !== '' ||
    typeFilter !== 'all' ||
    enabledFilter !== 'all' ||
    endpointFilter !== 'all';

  const metrics = [
    {
      label: 'API workflows',
      value: counts?.apiWorkflows,
      icon: <Workflow size={19} aria-hidden="true" />,
      tone: 'blue',
      hint: counts ? `${counts.apiEnabledWorkflows} enabled for CLI` : 'Grouped from DATA',
    },
    {
      label: 'API steps',
      value: counts?.apiSteps,
      icon: <ListChecks size={19} aria-hidden="true" />,
      tone: 'amber',
      hint: 'Total rows in DATA',
    },
    {
      label: 'Log scenarios',
      value: counts?.logScenarios,
      icon: <ScrollText size={19} aria-hidden="true" />,
      tone: 'violet',
      hint: counts ? `${counts.logEnabledScenarios} enabled for CLI` : 'Rows in LOG_SEARCH',
    },
    {
      label: 'Enabled for CLI',
      value: enabledCliCount ?? undefined,
      icon: <Power size={19} aria-hidden="true" />,
      tone: 'green',
      hint: counts
        ? `${counts.apiEnabledWorkflows} API · ${counts.logEnabledScenarios} Log`
        : 'Across both suites',
    },
  ];

  async function handleCreated(detail: TestDetail) {
    setShowAdd(false);
    const key = itemKey(detail);
    setDetailCache((previous) => ({ ...previous, [key]: detail }));
    setDetailErrors((previous) => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
    setExpandedKey(key);
    setQuery(detail.name);
    setTypeFilter(detail.type);
    setEnabledFilter('all');
    setEndpointFilter('all');
    setPage(1);
    await loadTests(false);
    pushToast(
      'success',
      'Test case added',
      `${detail.type === 'api' ? 'API workflow' : 'Log Search scenario'} "${detail.name}" saved to TESTDATA.db.${
        detail.enabled ? '' : ' Disabled for CLI runs, still runnable here.'
      }`,
    );
  }

  function toggleSelected(key: string) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function togglePageSelection() {
    setSelected((previous) => {
      const next = new Set(previous);
      if (allPageSelected) {
        for (const item of pageItems) next.delete(itemKey(item));
      } else {
        for (const item of pageItems) next.add(itemKey(item));
      }
      return next;
    });
  }

  function clearSelection() {
    setSelected(new Set());
  }

  function clearFilters() {
    setQuery('');
    setTypeFilter('all');
    setEnabledFilter('all');
    setEndpointFilter('all');
    setPage(1);
  }

  async function loadDetail(item: TestItem) {
    const key = itemKey(item);
    if (detailCache[key] || detailLoading[key]) return;
    setDetailLoading((previous) => ({ ...previous, [key]: true }));
    setDetailErrors((previous) => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
    try {
      const detail = await fetchDetail(item.type, item.id);
      setDetailCache((previous) => ({ ...previous, [key]: detail }));
    } catch (error) {
      setDetailErrors((previous) => ({ ...previous, [key]: getErrorMessage(error) }));
    } finally {
      setDetailLoading((previous) => ({ ...previous, [key]: false }));
    }
  }

  function toggleExpanded(item: TestItem) {
    const key = itemKey(item);
    if (expandedKey === key) {
      setExpandedKey(null);
      return;
    }
    setExpandedKey(key);
    if (!detailCache[key]) void loadDetail(item);
  }

  async function startRun(selection: RunSelectionInput[]) {
    if (selection.length === 0) return;
    setStarting(true);
    setActionError(null);
    try {
      const snapshot = await createRun(selection, environment);
      setRun(snapshot);
      setConsoleCollapsed(false);
    } catch (error) {
      const message = getErrorMessage(error);
      setActionError(message);
      pushToast('error', 'Could not start run', message);
    } finally {
      setStarting(false);
    }
  }

  async function handleCancel() {
    if (!run) return;
    setCancelPending(true);
    setActionError(null);
    try {
      const snapshot = await cancelRun(run.id);
      setRun(snapshot);
      if (!ACTIVE_STATUSES.has(snapshot.status)) {
        void loadTests(false);
        pushToast(
          'info',
          snapshot.status === 'cancelled' ? 'Run cancelled' : 'Run already finished',
          snapshot.status === 'cancelled'
            ? 'The active run was stopped.'
            : 'There was no active process left to cancel.',
        );
      }
    } catch (error) {
      const message = getErrorMessage(error);
      setActionError(message);
      pushToast('error', 'Could not cancel run', message);
    } finally {
      setCancelPending(false);
    }
  }

  function handleSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      if (query) setQuery('');
      else event.currentTarget.blur();
    }
  }

  return (
    <div className="app">
      <header className="hero">
        <div className="hero-glow" aria-hidden="true" />
        <div className="hero-inner">
          <div className="hero-top">
            <Brand />
            <div className="hero-actions">
              <span className="live-indicator">
                <span className="live-dot" aria-hidden="true" />
                Local workspace
              </span>
              <label
                className={`env-picker env-picker-${environment}${
                  runIsActive || starting ? ' is-disabled' : ''
                }`}
                title={`${environment.toUpperCase()} environment · loaded from .env.${environment} for the next run`}
              >
                <Server size={14} aria-hidden="true" />
                <span className="env-picker-label">ENV</span>
                <select
                  aria-label="Run environment"
                  value={environment}
                  onChange={(event) => setEnvironment(event.target.value as RunEnvironment)}
                  disabled={runIsActive || starting}
                >
                  {ENVIRONMENTS.map((value) => (
                    <option key={value} value={value}>
                      {value.toUpperCase()}
                    </option>
                  ))}
                </select>
                <ChevronDown size={13} className="env-picker-chevron" aria-hidden="true" />
              </label>
              <button
                type="button"
                className="hero-button"
                onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
                aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
                title={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              >
                {theme === 'light' ? (
                  <Moon size={15} aria-hidden="true" />
                ) : (
                  <Sun size={15} aria-hidden="true" />
                )}
                <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
              </button>
              <button
                type="button"
                className="hero-button"
                onClick={() => void loadTests()}
                disabled={listLoading}
                aria-label="Refresh test data"
              >
                <RefreshCw size={15} className={listLoading ? 'spin' : ''} aria-hidden="true" />
                <span>{listLoading ? 'Refreshing…' : 'Refresh'}</span>
              </button>
            </div>
          </div>

          <div className="hero-main">
            <div className="hero-copy">
              <p className="hero-eyebrow">
                <span className="eyebrow-line" aria-hidden="true" />
                Signal Desk / Local quality workspace
                <span
                  className={`hero-env-tag hero-env-tag-${environment}`}
                  role="status"
                  aria-live="polite"
                >
                  <span className="hero-env-dot" aria-hidden="true" />
                  {environment.toUpperCase()}
                </span>
              </p>
              <h1>
                Every test on <span className="hero-highlight">one desk.</span>
              </h1>
              <p className="hero-subtitle">
                Inspect API workflows and Log Search scenarios, add new cases, then run
                exactly what you need.
              </p>
            </div>

            <div className="hero-scope" aria-hidden="true">
              <div className="scope-head">
                <span className="scope-lights">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="scope-title">signal / {environment}</span>
                <span className={`scope-badge scope-badge-${environment}`}>
                  {environment.toUpperCase()}
                </span>
              </div>
              <div className="scope-wave">
                {SIGNAL_BARS.map((height, index) => (
                  <span key={index} style={{ height: `${height}%` }} />
                ))}
              </div>
              <div className="scope-meta">
                <span>API</span>
                <strong>{counts ? counts.apiWorkflows : '—'}</strong>
                <span>LOG</span>
                <strong>{counts ? counts.logScenarios : '—'}</strong>
                <span className="scope-streaming">
                  <i />
                  streaming
                </span>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="content">
        <div className="stats" aria-label="Test data counts">
          {metrics.map((metric) => (
            <article className={`metric-card metric-${metric.tone}`} key={metric.label}>
              <span className="metric-icon" aria-hidden="true">
                {metric.icon}
              </span>
              <div className="metric-copy">
                <strong className="metric-value">
                  {metric.value === undefined ? '—' : metric.value.toLocaleString()}
                </strong>
                <span className="metric-label">{metric.label}</span>
                <small className="metric-hint">{metric.hint}</small>
              </div>
            </article>
          ))}
        </div>

        {(actionError || (listError && list)) && (
          <div className="notice-stack">
            {actionError && (
              <div className="alert alert-error" role="alert">
                <span className="alert-content">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>{actionError}</span>
                </span>
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => setActionError(null)}
                >
                  Dismiss
                </button>
              </div>
            )}
            {listError && list && (
              <div className="alert alert-error" role="alert">
                <span className="alert-content">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>Refreshing test data failed: {listError}</span>
                </span>
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => void loadTests()}
                >
                  Retry
                </button>
              </div>
            )}
          </div>
        )}

        <div className={`workspace${consoleCollapsed ? ' console-is-collapsed' : ''}`}>
          <section className="tests-section library" aria-label="Test data">
            <div className="library-head">
              <div className="library-title">
                <h2>Test library</h2>
                <p>
                  {filtered.length === items.length
                    ? `${items.length.toLocaleString()} test case${items.length === 1 ? '' : 's'}`
                    : `${filtered.length.toLocaleString()} of ${items.length.toLocaleString()} test cases`}
                  {hasActiveFilters ? ' · filtered' : ''}
                </p>
              </div>
              <button
                type="button"
                className="button button-primary add-test-button"
                onClick={() => setShowAdd(true)}
                disabled={runIsActive || starting}
                title={
                  runIsActive || starting
                    ? 'Wait for the active run to finish before adding a test'
                    : 'Add a test case to TESTDATA.db'
                }
              >
                <Plus size={16} aria-hidden="true" />
                Add test
              </button>
            </div>

            <div className="toolbar">
              <div className="search-box">
                <Search size={16} className="search-icon" aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="search"
                  className="search-input"
                  placeholder="Search workflows, endpoints, steps, scenarios, filters…"
                  aria-label="Search test data"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={handleSearchKeyDown}
                />
                {query ? (
                  <button
                    type="button"
                    className="search-clear"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery('');
                      searchRef.current?.focus();
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                ) : (
                  <kbd className="search-kbd" title="Press / to search">
                    /
                  </kbd>
                )}
              </div>

              <div className="filter-row">
                <div className="segmented" role="group" aria-label="Type filter">
                  {TYPE_FILTERS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={typeFilter === value ? 'segment active' : 'segment'}
                      aria-pressed={typeFilter === value}
                      onClick={() => setTypeFilter(value)}
                    >
                      {value === 'all' ? 'All' : value === 'api' ? 'API' : 'Log'}
                      <span className="segment-count" aria-hidden="true">
                        {value === 'all'
                          ? items.length
                          : value === 'api'
                            ? apiItemCount
                            : logItemCount}
                      </span>
                    </button>
                  ))}
                </div>

                <span className="toolbar-divider" aria-hidden="true" />

                <div className="filter-chips" role="group" aria-label="CLI state filter">
                  {ENABLED_FILTERS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={enabledFilter === value ? 'filter-chip active' : 'filter-chip'}
                      aria-pressed={enabledFilter === value}
                      onClick={() => setEnabledFilter(value)}
                    >
                      {value !== 'all' && (
                        <span className={`chip-dot chip-dot-${value}`} aria-hidden="true" />
                      )}
                      {value === 'all' ? 'Any state' : value === 'enabled' ? 'Enabled' : 'Disabled'}
                    </button>
                  ))}
                </div>

                <span className="toolbar-divider" aria-hidden="true" />

                <label className="endpoint-filter">
                  <span className="endpoint-filter-label">Endpoint</span>
                  <span className="select-wrap endpoint-filter-select">
                    <select
                      aria-label="Filter by endpoint"
                      value={endpointFilter}
                      onChange={(event) => setEndpointFilter(event.target.value)}
                    >
                      <option value="all">All endpoints</option>
                      {endpointOptions.map((endpoint) => (
                        <option key={endpoint} value={endpoint}>
                          {endpoint}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} aria-hidden="true" />
                  </span>
                </label>
              </div>
            </div>

            <div className="table-wrap">
              <table className="tests-table">
                <thead>
                  <tr>
                    <th className="col-check">
                      <SelectAllCheckbox
                        checked={allPageSelected}
                        indeterminate={!allPageSelected && somePageSelected}
                        disabled={pageItems.length === 0}
                        onChange={togglePageSelection}
                      />
                    </th>
                    <th className="col-type">
                      <span className="sr-only">Type</span>
                    </th>
                    <th className="col-name">Test</th>
                    <th className="col-summary">Details</th>
                    <th className="col-enabled">CLI state</th>
                    <th className="col-result">Last result</th>
                    <th className="col-action">
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {listLoading && !list &&
                    Array.from({ length: 8 }, (_, index) => (
                      <tr className="skeleton-row" key={index} aria-hidden="true">
                        <td className="col-check">
                          <span className="skeleton skeleton-check" />
                        </td>
                        <td className="col-type">
                          <span className="skeleton skeleton-tile" />
                        </td>
                        <td className="col-name">
                          <span
                            className="skeleton skeleton-line"
                            style={{ width: `${48 + ((index * 11) % 34)}%` }}
                          />
                        </td>
                        <td className="col-summary">
                          <span
                            className="skeleton skeleton-line"
                            style={{ width: `${38 + ((index * 17) % 38)}%` }}
                          />
                        </td>
                        <td className="col-enabled">
                          <span className="skeleton skeleton-line" style={{ width: 64 }} />
                        </td>
                        <td className="col-result">
                          <span className="skeleton skeleton-line" style={{ width: 72 }} />
                        </td>
                        <td className="col-action">
                          <span className="skeleton skeleton-button" />
                        </td>
                      </tr>
                    ))}
                  {!listLoading && pageItems.length === 0 && (
                    <tr className="empty-row">
                      <td colSpan={7} className="empty-cell">
                        <div className="empty-state">
                          <span className="empty-icon" aria-hidden="true">
                            {items.length === 0 ? <Layers size={23} /> : <SlidersHorizontal size={23} />}
                          </span>
                          <h3>
                            {items.length === 0
                              ? 'No test data found'
                              : 'No tests match these filters'}
                          </h3>
                          <p>
                            {items.length === 0
                              ? 'Add your first API workflow or Log Search scenario to get started.'
                              : 'Try a different search term or reset the type, CLI state and endpoint filters.'}
                          </p>
                          {items.length > 0 && (
                            <button type="button" className="button" onClick={clearFilters}>
                              <RotateCcw size={14} aria-hidden="true" />
                              Clear filters
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                  {pageItems.map((item) => {
                    const key = itemKey(item);
                    const expanded = expandedKey === key;
                    const isSelected = selected.has(key);
                    const result = resultByKey.get(key);
                    return (
                      <RowFragment key={key}>
                        <tr
                          className={`test-row${expanded ? ' expanded' : ''}${
                            isSelected ? ' selected' : ''
                          }`}
                        >
                          <td className="col-check">
                            <input
                              type="checkbox"
                              aria-label={`Select ${item.name}`}
                              checked={isSelected}
                              onChange={() => toggleSelected(key)}
                            />
                          </td>
                          <td className="col-type">
                            <span
                              className={`type-pill type-tile type-${item.type}`}
                              title={item.type === 'api' ? 'API workflow' : 'Log Search scenario'}
                            >
                              {item.type === 'api' ? (
                                <Braces size={16} aria-hidden="true" />
                              ) : (
                                <ScrollText size={16} aria-hidden="true" />
                              )}
                              <span className="sr-only">
                                {item.type === 'api' ? 'API workflow' : 'Log Search scenario'}
                              </span>
                            </span>
                          </td>
                          <td className="col-name">
                            <button
                              type="button"
                              className="expand-button"
                              aria-expanded={expanded}
                              onClick={() => toggleExpanded(item)}
                            >
                              <span
                                className={`expand-chevron${expanded ? ' open' : ''}`}
                                aria-hidden="true"
                              >
                                <ChevronRight size={15} />
                              </span>
                              <span className="test-name">{item.name}</span>
                            </button>
                          </td>
                          <td className="col-summary">
                            <RowSummary item={item} />
                          </td>
                          <td className="col-enabled">
                            <EnabledBadge state={item.enabledState as EnabledState} />
                          </td>
                          <td className="col-result">
                            <ResultBadge result={result} />
                          </td>
                          <td className="col-action">
                            <button
                              type="button"
                              className="run-button"
                              disabled={runIsActive || starting}
                              onClick={() => void startRun([{ type: item.type, id: item.id }])}
                              title={
                                runIsActive || starting
                                  ? 'Wait for the active run to finish'
                                  : `Run ${item.name}`
                              }
                            >
                              <Play size={12} fill="currentColor" aria-hidden="true" />
                              Run
                            </button>
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="detail-row">
                            <td colSpan={7}>
                              <DetailPanel
                                item={item}
                                detail={detailCache[key]}
                                loading={Boolean(detailLoading[key])}
                                error={detailErrors[key]}
                                onRetry={() => void loadDetail(item)}
                                onStepUpdated={handleStepUpdated}
                                editingDisabled={runIsActive || starting}
                              />
                            </td>
                          </tr>
                        )}
                      </RowFragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="pagination">
              <span className="pagination-info">
                {filtered.length === 0
                  ? 'Showing 0 of 0'
                  : `Showing ${pageStart + 1}–${Math.min(pageStart + PAGE_SIZE, filtered.length)} of ${filtered.length}`}
              </span>
              <div className="pagination-buttons">
                <button
                  type="button"
                  className="page-button"
                  disabled={currentPage <= 1}
                  onClick={() => setPage(currentPage - 1)}
                >
                  <ChevronLeft size={15} aria-hidden="true" />
                  Previous
                </button>
                <span className="page-label">
                  Page <strong>{currentPage}</strong> of {totalPages}
                </span>
                <button
                  type="button"
                  className="page-button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage(currentPage + 1)}
                >
                  Next
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          </section>

          <RunConsole
            run={run}
            active={runIsActive}
            collapsed={consoleCollapsed}
            onToggleCollapsed={() => setConsoleCollapsed((previous) => !previous)}
            onCancel={() => void handleCancel()}
            cancelPending={cancelPending}
          />
        </div>
      </main>

      {selected.size > 0 && (
        <div className="selection-dock" role="region" aria-label="Selection actions">
          <span className="dock-count">
            <strong>{selected.size}</strong> selected
          </span>
          <span className="dock-divider" aria-hidden="true" />
          <button
            type="button"
            className="dock-button dock-primary"
            disabled={runIsActive || starting}
            onClick={() =>
              void startRun(selectedItems.map((item) => ({ type: item.type, id: item.id })))
            }
            title={
              runIsActive || starting
                ? 'Wait for the active run to finish'
                : `Run ${selected.size} selected test${selected.size === 1 ? '' : 's'}`
            }
          >
            {starting ? (
              <Loader2 size={14} className="spin" aria-hidden="true" />
            ) : (
              <Play size={13} fill="currentColor" aria-hidden="true" />
            )}
            {starting ? 'Starting…' : `Run selected (${selected.size})`}
          </button>
          <button
            type="button"
            className="dock-button dock-ghost"
            onClick={clearSelection}
            disabled={starting}
            aria-label="Clear selection"
          >
            Clear
          </button>
        </div>
      )}

      {showAdd && (
        <AddTestDialog
          suggestedSearchTexts={suggestedSearchTexts}
          onClose={() => setShowAdd(false)}
          onCreated={handleCreated}
        />
      )}

      <Toasts toasts={toasts} onDismiss={removeToast} />
    </div>
  );
}
