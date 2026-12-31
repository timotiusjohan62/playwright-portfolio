const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { parsePlaywrightReport, stripAnsi } = require('./report');
const { AppError, BusyError, NotFoundError, ValidationError } = require('./errors');

const MAX_LOG_CHARS = 200_000;
const MAX_RUNS = 20;
const KILL_GRACE_MS = 5_000;
const ACTIVE_STATUSES = new Set(['running', 'cancelling']);
const ENVIRONMENTS = ['sit', 'uat'];
const DEFAULT_ENVIRONMENT = 'sit';

function normalizeEnvironment(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_ENVIRONMENT;
  if (typeof value !== 'string') {
    throw new ValidationError(`Environment must be one of: ${ENVIRONMENTS.join(', ')}.`);
  }
  const normalized = value.trim().toLowerCase();
  if (!normalized) return DEFAULT_ENVIRONMENT;
  if (!ENVIRONMENTS.includes(normalized)) {
    throw new ValidationError(`Environment must be one of: ${ENVIRONMENTS.join(', ')}.`);
  }
  return normalized;
}

function createEmptyResult(item) {
  return {
    index: item.index,
    type: item.type,
    id: item.id,
    name: item.name,
    status: 'not_run',
    durationMs: null,
    error: null,
    flaky: false,
  };
}

class RunManager {
  constructor({
    repo,
    rootDir = path.resolve(__dirname, '../..'),
    runsDir = path.join(rootDir, '.ui-runs'),
    spawnFn = spawn,
    cliPath = require.resolve('@playwright/test/cli'),
    maxRuns = MAX_RUNS,
  }) {
    this.repo = repo;
    this.rootDir = rootDir;
    this.runsDir = runsDir;
    this.spawnFn = spawnFn;
    this.cliPath = cliPath;
    this.maxRuns = maxRuns;
    this.runs = [];
    this.activeRun = null;
  }

  _newRunId() {
    return `run-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  }

  start(rawItems, environment) {
    if (this.activeRun && ACTIVE_STATUSES.has(this.activeRun.status)) {
      throw new BusyError(`A run is already in progress (${this.activeRun.id}). Wait for it to finish or cancel it.`);
    }

    const items = this.repo.validateSelection(rawItems);
    const selectedEnvironment = normalizeEnvironment(environment);
    const id = this._newRunId();
    const runDir = path.join(this.runsDir, id);
    fs.mkdirSync(runDir, { recursive: true });

    const run = {
      id,
      environment: selectedEnvironment,
      status: 'running',
      startedAt: Date.now(),
      finishedAt: null,
      exitCode: null,
      signal: null,
      error: null,
      logs: '',
      cancelRequested: false,
      manifestPath: path.join(runDir, 'manifest.json'),
      reportPath: path.join(runDir, 'report.json'),
      logPath: path.join(runDir, 'run.log'),
      items,
      results: items.map(createEmptyResult),
      _child: null,
      _killTimer: null,
      _settled: false,
    };

    fs.writeFileSync(
      run.manifestPath,
      JSON.stringify({ runId: id, environment: selectedEnvironment, items }, null, 2),
    );
    this.runs.unshift(run);
    this.activeRun = run;
    this._trimHistory();

    const env = {
      ...process.env,
      NODE_ENV: selectedEnvironment,
      TEST_ENV: selectedEnvironment,
      TEST_RUN_SELECTION_FILE: run.manifestPath,
      PLAYWRIGHT_JSON_OUTPUT_NAME: run.reportPath,
    };

    let child;
    try {
      child = this.spawnFn(
        process.execPath,
        [this.cliPath, 'test', '--reporter=json'],
        {
          cwd: this.rootDir,
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: process.platform !== 'win32',
        },
      );
    } catch (error) {
      this._finalize(run, { spawnError: error });
      return this.toPublic(run);
    }

    run._child = child;

    child.stdout?.on('data', (chunk) => this._appendLog(run, chunk));
    child.stderr?.on('data', (chunk) => this._appendLog(run, chunk));
    child.on('error', (error) => this._finalize(run, { spawnError: error }));
    child.on('close', (code, signal) => this._finalize(run, { code, signal }));

    return this.toPublic(run);
  }

  _appendLog(run, chunk) {
    const text = stripAnsi(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (!text) return;
    run.logs = `${run.logs}${text}`.slice(-MAX_LOG_CHARS);
    try {
      fs.appendFileSync(run.logPath, text);
    } catch {
      // The in-memory log is still available if the run folder cannot be written.
    }
  }

  _trimHistory() {
    while (this.runs.length > this.maxRuns) {
      const last = this.runs[this.runs.length - 1];
      if (last === this.activeRun) break;
      this.runs.pop();
    }
  }

  _finalize(run, { code = null, signal = null, spawnError = null } = {}) {
    if (run._settled) return;
    run._settled = true;
    if (run._killTimer) clearTimeout(run._killTimer);

    run.finishedAt = Date.now();
    run.exitCode = typeof code === 'number' ? code : null;
    run.signal = signal || null;
    run._child = null;

    if (run.cancelRequested) {
      run.status = 'cancelled';
    } else if (spawnError) {
      run.status = 'error';
      run.error = `Could not start Playwright: ${stripAnsi(spawnError.message || spawnError)}`;
    } else {
      this._applyReport(run);
    }

    if (this.activeRun === run) this.activeRun = null;
  }

  _applyReport(run) {
    let report;
    try {
      report = JSON.parse(fs.readFileSync(run.reportPath, 'utf8'));
    } catch (error) {
      run.status = 'failed';
      run.error = `Playwright did not produce a readable JSON report: ${stripAnsi(error.message)}`;
      return;
    }

    let parsed;
    try {
      parsed = parsePlaywrightReport(report);
    } catch (error) {
      run.status = 'failed';
      run.error = `Could not parse the Playwright JSON report: ${stripAnsi(error.message)}`;
      return;
    }

    let failed = 0;
    run.results = run.results.map((result) => {
      const mapped = parsed.byIndex.get(result.index);
      if (!mapped) return result;
      if (mapped.status === 'failed') failed += 1;
      return {
        ...result,
        status: mapped.status,
        durationMs: mapped.durationMs,
        error: mapped.error || null,
        flaky: Boolean(mapped.flaky),
      };
    });

    const errorText = parsed.errors.filter(Boolean).join('\n');
    run.error = errorText || null;
    run.status = failed === 0 && run.exitCode === 0 ? 'completed' : 'failed';
    if (run.status === 'failed' && !run.error) {
      const missing = run.results.filter((result) => result.status === 'not_run').length;
      run.error = missing > 0
        ? `${missing} selected test${missing === 1 ? '' : 's'} did not produce a result.`
        : `Playwright exited with code ${run.exitCode ?? 'unknown'}.`;
    }
  }

  _killChild(child, signal) {
    if (!child) return;
    if (process.platform === 'win32') {
      if (signal === 'SIGTERM' && child.pid) {
        const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        killer.unref?.();
      } else {
        child.kill(signal);
      }
      return;
    }

    if (child.pid) {
      try {
        process.kill(-child.pid, signal);
        return;
      } catch (error) {
        if (error.code !== 'ESRCH') {
          // Fall through to child.kill() when the process group cannot be signalled.
        }
      }
    }
    try {
      child.kill(signal);
    } catch {
      // The process may have exited between the close event and this call.
    }
  }

  cancel(id) {
    const run = this.runs.find((candidate) => candidate.id === id);
    if (!run) throw new NotFoundError(`Run not found: ${id}`);

    if (!ACTIVE_STATUSES.has(run.status) || this.activeRun !== run) {
      return this.toPublic(run);
    }

    if (!run.cancelRequested) {
      run.cancelRequested = true;
      run.status = 'cancelling';
      this._appendLog(run, '\n[ui] Cancelling run...\n');
      this._killChild(run._child, 'SIGTERM');
      run._killTimer = setTimeout(() => {
        if (!run._settled) this._killChild(run._child, 'SIGKILL');
      }, KILL_GRACE_MS);
      run._killTimer.unref?.();
    }

    return this.toPublic(run);
  }

  shutdown() {
    const run = this.activeRun;
    if (!run || !run._child) return;
    run.cancelRequested = true;
    this._killChild(run._child, 'SIGKILL');
  }

  getRun(id) {
    const run = this.runs.find((candidate) => candidate.id === id);
    if (!run) throw new NotFoundError(`Run not found: ${id}`);
    return this.toPublic(run);
  }

  listRuns() {
    return this.runs.map((run) => {
      const snapshot = this.toPublic(run);
      return {
        id: snapshot.id,
        environment: snapshot.environment,
        status: snapshot.status,
        startedAt: snapshot.startedAt,
        finishedAt: snapshot.finishedAt,
        elapsedMs: snapshot.elapsedMs,
        itemCount: snapshot.results.length,
        counts: snapshot.counts,
      };
    });
  }

  toPublic(run) {
    const end = run.finishedAt ?? Date.now();
    const counts = { passed: 0, failed: 0, skipped: 0, not_run: 0 };
    for (const result of run.results) counts[result.status] += 1;

    return {
      id: run.id,
      environment: run.environment,
      status: run.status,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      elapsedMs: Math.max(0, end - run.startedAt),
      exitCode: run.exitCode,
      signal: run.signal,
      error: run.error,
      logs: run.logs,
      counts,
      results: run.results.map((result) => ({ ...result })),
    };
  }
}

module.exports = {
  RunManager,
  createEmptyResult,
  ACTIVE_STATUSES,
  ENVIRONMENTS,
  DEFAULT_ENVIRONMENT,
  normalizeEnvironment,
};
