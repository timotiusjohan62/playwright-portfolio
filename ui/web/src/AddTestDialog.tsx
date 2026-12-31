import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Braces,
  ChevronDown,
  Plus,
  ScrollText,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { createApiWorkflow, createLogScenario } from './api';
import { buildAutoExtractKey } from './extractKey';
import type {
  ApiStepInput,
  CreateApiWorkflowInput,
  CreateLogScenarioInput,
  TestDetail,
} from './types';

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const MAX_FILTER_CODE_LENGTH = 90;
const TIMESTAMP_PATTERN = '\\d{2}/\\d{2}/\\d{4} \\d{2}:\\d{2}';

type FormMode = 'api' | 'log';

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isValidTimestamp(value: string): boolean {
  const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const [, day, month, year, hour, minute] = match.map(Number);
  const date = new Date(year, month - 1, day, hour, minute);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day &&
    date.getHours() === hour &&
    date.getMinutes() === minute
  );
}

function focusFieldById(id: string) {
  window.requestAnimationFrame(() => {
    const element = document.getElementById(id);
    if (!element) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}

interface AddTestDialogProps {
  suggestedSearchTexts: string[];
  onClose: () => void;
  onCreated: (detail: TestDetail) => void | Promise<void>;
}

export default function AddTestDialog({
  suggestedSearchTexts,
  onClose,
  onCreated,
}: AddTestDialogProps) {
  const [mode, setMode] = useState<FormMode>('api');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(submitting);
  const onCloseRef = useRef(onClose);
  submittingRef.current = submitting;
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    modalRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submittingRef.current) {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !modalRef.current) return;

      const focusable = Array.from(
        modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);

      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, []);

  function switchMode(nextMode: FormMode) {
    if (submitting || nextMode === mode) return;
    setMode(nextMode);
    setSubmitError(null);
    window.requestAnimationFrame(() => {
      modalRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    });
  }

  async function submitApi(input: CreateApiWorkflowInput) {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const detail = await createApiWorkflow(input);
      await onCreated(detail);
    } catch (error) {
      setSubmitError(getErrorMessage(error));
      setSubmitting(false);
    }
  }

  async function submitLog(input: CreateLogScenarioInput) {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const detail = await createLogScenario(input);
      await onCreated(detail);
    } catch (error) {
      setSubmitError(getErrorMessage(error));
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-test-title"
        ref={modalRef}
      >
        <header className="modal-head">
          <div className="modal-head-copy">
            <span className="modal-eyebrow">
              <Sparkles size={13} aria-hidden="true" />
              New test case
            </span>
            <h2 id="add-test-title">Add test case</h2>
            <p className="modal-subtitle">
              New test data is saved directly to <code>db/TESTDATA.db</code>.
            </p>
          </div>
          <button
            type="button"
            className="icon-button modal-close"
            aria-label="Close add test case dialog"
            onClick={onClose}
            disabled={submitting}
          >
            <X size={19} aria-hidden="true" />
          </button>
        </header>

        <div className="mode-tabs" role="tablist" aria-label="Test case type">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'api'}
            className={mode === 'api' ? 'mode-tab active' : 'mode-tab'}
            onClick={() => switchMode('api')}
            disabled={submitting}
          >
            <Braces size={16} aria-hidden="true" />
            <span>
              <strong>API workflow</strong>
              <small>Ordered HTTP steps</small>
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'log'}
            className={mode === 'log' ? 'mode-tab active' : 'mode-tab'}
            onClick={() => switchMode('log')}
            disabled={submitting}
          >
            <ScrollText size={16} aria-hidden="true" />
            <span>
              <strong>Log Search scenario</strong>
              <small>Collector search criteria</small>
            </span>
          </button>
        </div>

        <div
          className="modal-body"
          onInput={() => {
            if (submitError) setSubmitError(null);
          }}
        >
          {submitError && (
            <div className="alert alert-error form-error" role="alert">
              <span className="alert-content">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{submitError}</span>
              </span>
            </div>
          )}
          {mode === 'api' ? (
            <ApiWorkflowForm
              disabled={submitting}
              onCancel={onClose}
              onSubmit={(input) => void submitApi(input)}
            />
          ) : (
            <LogScenarioForm
              suggestedSearchTexts={suggestedSearchTexts}
              disabled={submitting}
              onCancel={onClose}
              onSubmit={(input) => void submitLog(input)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

let stepKeySequence = 0;

interface StepDraft {
  key: string;
  title: string;
  method: string;
  path: string;
  expectedStatus: string;
  payload: string;
  extractKey: string;
  extractKeyAuto: boolean;
  expectedSchema: string;
}

function newStepDraft(): StepDraft {
  stepKeySequence += 1;
  return {
    key: `step-${Date.now()}-${stepKeySequence}`,
    title: '',
    method: 'GET',
    path: '',
    expectedStatus: '200',
    payload: '',
    extractKey: '',
    extractKeyAuto: true,
    expectedSchema: '',
  };
}

function FormError({ message }: { message: string }) {
  return (
    <div className="alert alert-error form-error" role="alert">
      <span className="alert-content">
        <AlertCircle size={16} aria-hidden="true" />
        <span>{message}</span>
      </span>
    </div>
  );
}

function ApiWorkflowForm({
  disabled,
  onCancel,
  onSubmit,
}: {
  disabled: boolean;
  onCancel: () => void;
  onSubmit: (input: CreateApiWorkflowInput) => void;
}) {
  const [name, setName] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [steps, setSteps] = useState<StepDraft[]>(() => [newStepDraft()]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<string | null>(null);

  function clearLocalError() {
    if (localError || errorField) {
      setLocalError(null);
      setErrorField(null);
    }
  }

  function fail(message: string, fieldId?: string) {
    setLocalError(message);
    setErrorField(fieldId ?? null);
    if (fieldId) focusFieldById(fieldId);
  }

  function updateStep(key: string, patch: Partial<StepDraft>) {
    clearLocalError();
    setSteps((previous) =>
      previous.map((step) => (step.key === key ? { ...step, ...patch } : step)),
    );
  }

  function updatePayload(key: string, payload: string) {
    clearLocalError();
    setSteps((previous) =>
      previous.map((step) => {
        if (step.key !== key) return step;
        if (!step.extractKeyAuto) return { ...step, payload };
        return { ...step, payload, extractKey: buildAutoExtractKey(payload) ?? '' };
      }),
    );
  }

  function applyAutoExtract(key: string) {
    clearLocalError();
    setSteps((previous) =>
      previous.map((step) =>
        step.key === key
          ? {
              ...step,
              extractKeyAuto: true,
              extractKey: buildAutoExtractKey(step.payload) ?? '',
            }
          : step,
      ),
    );
  }

  function addStep() {
    clearLocalError();
    setSteps((previous) => [...previous, newStepDraft()]);
  }

  function removeStep(key: string) {
    clearLocalError();
    setSteps((previous) =>
      previous.length <= 1 ? previous : previous.filter((step) => step.key !== key),
    );
  }

  function moveStep(index: number, delta: number) {
    clearLocalError();
    setSteps((previous) => {
      const target = index + delta;
      if (target < 0 || target >= previous.length) return previous;
      const next = [...previous];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      fail('Test case name is required.', 'api-test-name');
      return;
    }

    const inputs: ApiStepInput[] = [];
    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index];
      const prefix = `Step ${index + 1}`;
      if (!step.title.trim()) {
        fail(`${prefix}: title is required.`, `step-title-${step.key}`);
        return;
      }
      if (!step.path.trim()) {
        fail(`${prefix}: path is required.`, `step-path-${step.key}`);
        return;
      }
      const status = Number(step.expectedStatus);
      if (!Number.isInteger(status) || status < 100 || status > 599) {
        fail(
          `${prefix}: expected status must be a whole number from 100 to 599.`,
          `step-status-${step.key}`,
        );
        return;
      }
      const extractKey = step.extractKeyAuto
        ? buildAutoExtractKey(step.payload) ?? ''
        : step.extractKey;
      if (extractKey.trim()) {
        try {
          const parsed: unknown = JSON.parse(extractKey);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            fail(
              `${prefix}: extract key must be a JSON object mapping state keys to paths.`,
              `step-extract-${step.key}`,
            );
            return;
          }
        } catch (error) {
          fail(
            `${prefix}: extract key is not valid JSON (${getErrorMessage(error)}).`,
            `step-extract-${step.key}`,
          );
          return;
        }
      }
      if (step.expectedSchema.trim()) {
        try {
          JSON.parse(step.expectedSchema);
        } catch (error) {
          fail(
            `${prefix}: expected schema is not valid JSON (${getErrorMessage(error)}).`,
            `step-schema-${step.key}`,
          );
          return;
        }
      }

      inputs.push({
        title: step.title.trim(),
        method: step.method,
        path: step.path.trim(),
        expectedStatus: status,
        payload: step.payload,
        extractKey,
        expectedSchema: step.expectedSchema,
      });
    }

    setLocalError(null);
    setErrorField(null);
    onSubmit({ name: trimmedName, enabled, steps: inputs });
  }

  return (
    <form className="add-form" onSubmit={handleSubmit} noValidate>
      <div className="form-lead">
        <span className="form-lead-icon" aria-hidden="true">
          <Braces size={18} />
        </span>
        <div>
          <h3>Build an API workflow</h3>
          <p>Each step is saved as a row in DATA and runs from top to bottom.</p>
        </div>
      </div>

      {localError && <FormError message={localError} />}

      <div className="field">
        <label htmlFor="api-test-name">
          Test case name <span className="required">*</span>
        </label>
        <input
          id="api-test-name"
          type="text"
          value={name}
          data-autofocus
          required
          aria-invalid={errorField === 'api-test-name'}
          placeholder="e.g. BP-MPN WORKSFLOW - 9111-INQUIRY MPN"
          onChange={(event) => {
            clearLocalError();
            setName(event.target.value);
          }}
          disabled={disabled}
        />
        <small className="field-hint">
          Must be unique. Steps are grouped by this name in <code>DATA</code>.
        </small>
      </div>

      <label className="checkbox-field">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
          disabled={disabled}
        />
        <span>
          <strong>Enabled for CLI runs</strong>
          <small>
            Sets <code>IS_EXECUTED = 1</code> on every step. UI runs work even when disabled.
          </small>
        </span>
      </label>

      <div className="steps-heading">
        <div>
          <h3>Execution steps</h3>
          <p className="field-hint">Steps run from top to bottom, in this order.</p>
        </div>
        <button type="button" className="button add-step-button" onClick={addStep} disabled={disabled}>
          <Plus size={14} aria-hidden="true" />
          Add step
        </button>
      </div>

      <div className="step-drafts">
        {steps.map((step, index) => {
          const method = step.method.toLowerCase();
          const hasError = Boolean(errorField?.includes(step.key));
          return (
            <section
              className={`step-draft${hasError ? ' has-error' : ''}`}
              key={step.key}
            >
              <header className="step-draft-head">
                <div className="step-draft-title">
                  <span className={`step-draft-number method-${method}`} aria-hidden="true">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <div>
                    <strong>Step {index + 1}</strong>
                    <small>
                      <span className={`method-chip method-${method}`}>{step.method}</span>
                      <span className="step-draft-path">{step.path.trim() || 'New request'}</span>
                    </small>
                  </div>
                </div>
                <div className="step-draft-actions">
                  <button
                    type="button"
                    className="icon-button icon-button-small"
                    onClick={() => moveStep(index, -1)}
                    disabled={disabled || index === 0}
                    aria-label={`Move step ${index + 1} up`}
                    title="Move step up"
                  >
                    <ArrowUp size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="icon-button icon-button-small"
                    onClick={() => moveStep(index, 1)}
                    disabled={disabled || index === steps.length - 1}
                    aria-label={`Move step ${index + 1} down`}
                    title="Move step down"
                  >
                    <ArrowDown size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="button button-small remove-step-button"
                    onClick={() => removeStep(step.key)}
                    disabled={disabled || steps.length === 1}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    Remove
                  </button>
                </div>
              </header>

              <div className="field-grid step-row">
                <div className="field field-grow">
                  <label htmlFor={`step-title-${step.key}`}>
                    Title <span className="required">*</span>
                  </label>
                  <input
                    id={`step-title-${step.key}`}
                    type="text"
                    value={step.title}
                    required
                    aria-invalid={errorField === `step-title-${step.key}`}
                    placeholder="e.g. Inquiry account"
                    onChange={(event) => updateStep(step.key, { title: event.target.value })}
                    disabled={disabled}
                  />
                </div>
                <div className="field method-field">
                  <label htmlFor={`step-method-${step.key}`}>Method</label>
                  <span className={`select-wrap select-wrap-method method-${method}`}>
                    <select
                      id={`step-method-${step.key}`}
                      className={`method-select method-${method}`}
                      value={step.method}
                      onChange={(event) => updateStep(step.key, { method: event.target.value })}
                      disabled={disabled}
                    >
                      {HTTP_METHODS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} aria-hidden="true" />
                  </span>
                </div>
                <div className="field status-field">
                  <label htmlFor={`step-status-${step.key}`}>Expected status</label>
                  <input
                    id={`step-status-${step.key}`}
                    type="number"
                    min={100}
                    max={599}
                    className="mono-input"
                    value={step.expectedStatus}
                    aria-invalid={errorField === `step-status-${step.key}`}
                    onChange={(event) =>
                      updateStep(step.key, { expectedStatus: event.target.value })
                    }
                    disabled={disabled}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor={`step-path-${step.key}`}>
                  Path <span className="required">*</span>
                </label>
                <input
                  id={`step-path-${step.key}`}
                  type="text"
                  className="mono-input path-input"
                  value={step.path}
                  required
                  aria-invalid={errorField === `step-path-${step.key}`}
                  placeholder=":7083/cf/cif/123/maintenance or /path/{{userId}}"
                  onChange={(event) => updateStep(step.key, { path: event.target.value })}
                  disabled={disabled}
                />
              </div>

              <div className="field-grid two">
                <div className="field">
                  <label htmlFor={`step-payload-${step.key}`}>Payload</label>
                  <textarea
                    id={`step-payload-${step.key}`}
                    className="mono-input"
                    rows={5}
                    value={step.payload}
                    placeholder={'{"referenceNumber": "B0109{{sequence}}"}'}
                    onChange={(event) => updatePayload(step.key, event.target.value)}
                    disabled={disabled}
                  />
                  <small className="field-hint">
                    Template variables such as <code>{'{{sequence}}'}</code> are allowed.
                  </small>
                </div>
                <div className="field">
                  <label htmlFor={`step-schema-${step.key}`}>Expected schema</label>
                  <textarea
                    id={`step-schema-${step.key}`}
                    className="mono-input"
                    rows={5}
                    value={step.expectedSchema}
                    aria-invalid={errorField === `step-schema-${step.key}`}
                    placeholder={'{"responseCode": "string", "amount": 0}'}
                    onChange={(event) =>
                      updateStep(step.key, { expectedSchema: event.target.value })
                    }
                    disabled={disabled}
                  />
                  <small className="field-hint">
                    Optional JSON schema-like example. Must be valid JSON if filled.
                  </small>
                </div>
              </div>

              <div className="field">
                <div className="extract-label-row">
                  <label htmlFor={`step-extract-${step.key}`}>Extract key</label>
                  {step.extractKeyAuto && step.extractKey.trim() ? (
                    <span className="auto-extract-tag" title="Auto-filled from journalSequence / referenceNumber in the payload">
                      Auto from payload
                    </span>
                  ) : !step.extractKeyAuto && buildAutoExtractKey(step.payload) ? (
                    <button
                      type="button"
                      className="auto-extract-action"
                      onClick={() => applyAutoExtract(step.key)}
                      disabled={disabled}
                    >
                      Auto-fill
                    </button>
                  ) : null}
                </div>
                <textarea
                  id={`step-extract-${step.key}`}
                  className="mono-input"
                  rows={2}
                  value={step.extractKey}
                  aria-invalid={errorField === `step-extract-${step.key}`}
                  placeholder={'{"newAccountNumber": "res.accountNumber"}'}
                  onChange={(event) =>
                    updateStep(step.key, {
                      extractKey: event.target.value,
                      extractKeyAuto: false,
                    })
                  }
                  disabled={disabled}
                />
                <small className="field-hint">
                  Auto-fills from top-level <code>journalSequence</code> or{' '}
                  <code>referenceNumber</code> in the payload using <code>req.*</code> paths. You
                  can edit or extend the JSON; it must be a valid object.
                </small>
              </div>

            </section>
          );
        })}
      </div>

      <div className="modal-actions">
        <button type="button" className="button" onClick={onCancel} disabled={disabled}>
          Cancel
        </button>
        <button type="submit" className="button button-primary" disabled={disabled}>
          {disabled ? 'Adding…' : 'Add API workflow'}
        </button>
      </div>
    </form>
  );
}

function LogScenarioForm({
  suggestedSearchTexts,
  disabled,
  onCancel,
  onSubmit,
}: {
  suggestedSearchTexts: string[];
  disabled: boolean;
  onCancel: () => void;
  onSubmit: (input: CreateLogScenarioInput) => void;
}) {
  const [scenarioName, setScenarioName] = useState('');
  const [searchText, setSearchText] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [filterLabel, setFilterLabel] = useState('');
  const [filterValue, setFilterValue] = useState('');
  const [filterCode, setFilterCode] = useState('');
  const [expectResults, setExpectResults] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<string | null>(null);

  function clearLocalError() {
    if (localError || errorField) {
      setLocalError(null);
      setErrorField(null);
    }
  }

  function fail(message: string, fieldId?: string) {
    setLocalError(message);
    setErrorField(fieldId ?? null);
    if (fieldId) focusFieldById(fieldId);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scenarioName.trim()) {
      fail('Scenario name is required.', 'log-scenario-name');
      return;
    }
    if (searchText.trim().length === 0 && filterLabel.trim().length > 0) {
      fail(
        'Search text is required when a filter label is set. The label dropdown only loads after the type is chosen.',
        'log-search-text',
      );
      return;
    }
    if (startTime.trim() && !isValidTimestamp(startTime.trim())) {
      fail('Start time must be a valid date using dd/MM/yyyy HH:mm.', 'log-start-time');
      return;
    }
    if (endTime.trim() && !isValidTimestamp(endTime.trim())) {
      fail('End time must be a valid date using dd/MM/yyyy HH:mm.', 'log-end-time');
      return;
    }
    if (filterCode.trim().length > MAX_FILTER_CODE_LENGTH) {
      fail(`Filter code must be ${MAX_FILTER_CODE_LENGTH} characters or fewer.`, 'log-filter-code');
      return;
    }

    setLocalError(null);
    setErrorField(null);
    onSubmit({
      scenarioName: scenarioName.trim(),
      searchText: searchText.trim(),
      startTime: startTime.trim(),
      endTime: endTime.trim(),
      filterLabel: filterLabel.trim(),
      filterValue: filterValue.trim(),
      filterCode: filterCode.trim(),
      expectResults,
      enabled,
    });
  }

  return (
    <form className="add-form" onSubmit={handleSubmit} noValidate>
      <div className="form-lead">
        <span className="form-lead-icon form-lead-icon-log" aria-hidden="true">
          <ScrollText size={18} />
        </span>
        <div>
          <h3>Describe a Log Search scenario</h3>
          <p>The search criteria are saved as one row in LOG_SEARCH.</p>
        </div>
      </div>

      {localError && <FormError message={localError} />}

      <div className="field">
        <label htmlFor="log-scenario-name">
          Scenario name <span className="required">*</span>
        </label>
        <input
          id="log-scenario-name"
          type="text"
          value={scenarioName}
          data-autofocus
          required
          aria-invalid={errorField === 'log-scenario-name'}
          placeholder="e.g. WSIOIND01-WSIOIND01"
          onChange={(event) => {
            clearLocalError();
            setScenarioName(event.target.value);
          }}
          disabled={disabled}
        />
        <small className="field-hint">
          Must be unique. Also used as the test title and screenshot folder name.
        </small>
      </div>

      <section className="form-card">
        <header className="form-card-head">
          <span>Search criteria</span>
          <small>Sent to the Log Collector query</small>
        </header>

        <div className="field-grid two">
          <div className="field">
            <label htmlFor="log-search-text">Search text / type filter</label>
            <input
              id="log-search-text"
              type="text"
              className="mono-input"
              list="log-search-text-options"
              value={searchText}
              aria-invalid={errorField === 'log-search-text'}
              placeholder="http://NonMonetary/*"
              onChange={(event) => {
                clearLocalError();
                setSearchText(event.target.value);
              }}
              disabled={disabled}
            />
            <datalist id="log-search-text-options">
              {suggestedSearchTexts.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
            <small className="field-hint">
              Required when a filter label is set. This is also picked in the type dropdown.
            </small>
          </div>
          <div className="field">
            <label htmlFor="log-filter-label">Filter label</label>
            <input
              id="log-filter-label"
              type="text"
              value={filterLabel}
              placeholder="referenceNumber"
              onChange={(event) => {
                clearLocalError();
                setFilterLabel(event.target.value);
              }}
              disabled={disabled}
            />
            <small className="field-hint">
              Dropdown option value or visible text, e.g. <code>v_12</code> or{' '}
              <code>referenceNumber</code>.
            </small>
          </div>
        </div>

        <div className="field-grid two">
          <div className="field">
            <label htmlFor="log-start-time">Start time</label>
            <input
              id="log-start-time"
              type="text"
              className="mono-input"
              value={startTime}
              placeholder="dd/MM/yyyy HH:mm"
              pattern={TIMESTAMP_PATTERN}
              title="Use dd/MM/yyyy HH:mm"
              aria-invalid={errorField === 'log-start-time'}
              onChange={(event) => {
                clearLocalError();
                setStartTime(event.target.value);
              }}
              disabled={disabled}
            />
          </div>
          <div className="field">
            <label htmlFor="log-end-time">End time</label>
            <input
              id="log-end-time"
              type="text"
              className="mono-input"
              value={endTime}
              placeholder="dd/MM/yyyy HH:mm"
              pattern={TIMESTAMP_PATTERN}
              title="Use dd/MM/yyyy HH:mm"
              aria-invalid={errorField === 'log-end-time'}
              onChange={(event) => {
                clearLocalError();
                setEndTime(event.target.value);
              }}
              disabled={disabled}
            />
          </div>
        </div>

        <div className="field-grid two">
          <div className="field">
            <label htmlFor="log-filter-value">Filter value</label>
            <input
              id="log-filter-value"
              type="text"
              value={filterValue}
              placeholder="B02502523581"
              onChange={(event) => {
                clearLocalError();
                setFilterValue(event.target.value);
              }}
              disabled={disabled}
            />
          </div>
          <div className="field">
            <label htmlFor="log-filter-code">Filter code</label>
            <input
              id="log-filter-code"
              type="text"
              className="mono-input"
              value={filterCode}
              maxLength={MAX_FILTER_CODE_LENGTH}
              aria-invalid={errorField === 'log-filter-code'}
              placeholder="tag/cf/individual/segmentation/cif/E568397"
              onChange={(event) => {
                clearLocalError();
                setFilterCode(event.target.value);
              }}
              disabled={disabled}
            />
            <small className="field-hint">
              Up to {MAX_FILTER_CODE_LENGTH} characters. The query string is ignored by the spec.
            </small>
          </div>
        </div>
      </section>

      <div className="checkbox-row">
        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={expectResults}
            onChange={(event) => setExpectResults(event.target.checked)}
            disabled={disabled}
          />
          <span>
            <strong>Expect search results</strong>
            <small>Uncheck when the scenario should verify that no results are found.</small>
          </span>
        </label>
        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            disabled={disabled}
          />
          <span>
            <strong>Enabled for CLI runs</strong>
            <small>
              Sets <code>IS_EXECUTED = 1</code>. UI runs work even when disabled.
            </small>
          </span>
        </label>
      </div>

      <div className="modal-actions">
        <button type="button" className="button" onClick={onCancel} disabled={disabled}>
          Cancel
        </button>
        <button type="submit" className="button button-primary" disabled={disabled}>
          {disabled ? 'Adding…' : 'Add Log Search scenario'}
        </button>
      </div>
    </form>
  );
}
