const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const { RunManager } = require('./runner');
const { BusyError, NotFoundError } = require('./errors');

class FakeChild extends EventEmitter {
  constructor() {
    super();
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this.pid = undefined;
    this.killed = [];
    this.kill = (signal) => this.killed.push(signal);
  }
}

function fakeRepo() {
  return {
    validateSelection(rawItems) {
      if (!Array.isArray(rawItems) || rawItems.length === 0) throw new Error('empty');
      return rawItems.map((item, index) => ({ index, ...item }));
    },
  };
}

function setup(t, spawnFn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-runner-test-'));
  const runsDir = path.join(root, '.ui-runs');
  const manager = new RunManager({ repo: fakeRepo(), rootDir: root, runsDir, spawnFn, maxRuns: 3 });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, runsDir, manager };
}

function report(entries, errors = []) {
  return {
    errors,
    suites: [
      {
        specs: entries.map(({ index, status, message = '' }) => ({
          title: `Executes scenario: Test ${index} [ui:${index}]`,
          ok: status === 'passed',
          tests: [
            {
              status: status === 'failed' ? 'unexpected' : status === 'skipped' ? 'skipped' : 'expected',
              annotations: [],
              results: [
                status === 'failed'
                  ? { status: 'failed', duration: 25, error: { message } }
                  : { status: 'passed', duration: 25 },
              ],
            },
          ],
        })),
      },
    ],
  };
}

test('starts a run, captures output, parses the report and reports results', (t) => {
  const child = new FakeChild();
  const { runsDir, manager } = setup(t, () => child);

  const started = manager.start([
    { type: 'api', id: 'Alpha Workflow' },
    { type: 'log', id: 7 },
  ]);
  assert.equal(started.status, 'running');
  assert.equal(started.results.length, 2);
  assert.equal(started.results[0].status, 'not_run');

  child.stdout.write('working...\n');
  assert.match(manager.getRun(started.id).logs, /working/);
  assert.ok(fs.existsSync(path.join(runsDir, started.id, 'manifest.json')));

  assert.throws(
    () => manager.start([{ type: 'api', id: 'Beta Workflow' }]),
    (error) => error instanceof BusyError,
  );

  fs.writeFileSync(
    path.join(runsDir, started.id, 'report.json'),
    JSON.stringify(report([
      { index: 0, status: 'passed' },
      { index: 1, status: 'failed', message: 'boom' },
    ])),
  );
  child.emit('close', 1, null);

  const finished = manager.getRun(started.id);
  assert.equal(finished.status, 'failed');
  assert.equal(finished.exitCode, 1);
  assert.deepEqual(finished.counts, { passed: 1, failed: 1, skipped: 0, not_run: 0 });
  assert.equal(finished.results[1].error, 'boom');
  assert.equal(manager.listRuns()[0].itemCount, 2);
});

test('a clean report with skipped tests is completed and can start the next run', (t) => {
  const children = [];
  const { runsDir, manager } = setup(t, () => {
    const child = new FakeChild();
    children.push(child);
    return child;
  });

  const first = manager.start([{ type: 'log', id: 7 }]);
  fs.writeFileSync(
    path.join(runsDir, first.id, 'report.json'),
    JSON.stringify(report([{ index: 0, status: 'skipped' }])),
  );
  children[0].emit('close', 0, null);
  assert.equal(manager.getRun(first.id).status, 'completed');
  assert.equal(manager.getRun(first.id).counts.skipped, 1);

  const second = manager.start([{ type: 'api', id: 'Alpha Workflow' }]);
  assert.notEqual(second.id, first.id);
  assert.equal(second.status, 'running');
  children[1].emit('close', null, 'SIGKILL');
});

test('marks a run failed when Playwright does not write a usable report', (t) => {
  const child = new FakeChild();
  const { manager } = setup(t, () => child);
  const run = manager.start([{ type: 'api', id: 'Alpha Workflow' }]);
  child.emit('close', 2, null);
  const finished = manager.getRun(run.id);
  assert.equal(finished.status, 'failed');
  assert.match(finished.error, /readable JSON report/);
  assert.equal(finished.results[0].status, 'not_run');
});

test('cancels an active run and kills the child process', (t) => {
  const child = new FakeChild();
  const { manager } = setup(t, () => child);
  const run = manager.start([{ type: 'api', id: 'Alpha Workflow' }]);

  const cancelling = manager.cancel(run.id);
  assert.equal(cancelling.status, 'cancelling');
  assert.deepEqual(child.killed, ['SIGTERM']);

  child.emit('close', null, 'SIGTERM');
  const cancelled = manager.getRun(run.id);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.counts.not_run, 1);
  assert.equal(manager.cancel(run.id).status, 'cancelled');
  assert.throws(() => manager.cancel('run-missing'), (error) => error instanceof NotFoundError);
});

test('a spawn failure becomes an error state instead of throwing', (t) => {
  const { manager } = setup(t, () => {
    throw new Error('spawn exploded');
  });
  const run = manager.start([{ type: 'api', id: 'Alpha Workflow' }]);
  assert.equal(run.status, 'error');
  assert.match(run.error, /spawn exploded/);
  assert.equal(manager.activeRun, null);
});

test('passes the selected SIT/UAT environment to Playwright and rejects unknown envs', (t) => {
  const calls = [];
  const children = [];
  const { runsDir, manager } = setup(t, (command, args, options) => {
    calls.push({ command, args, options });
    const child = new FakeChild();
    children.push(child);
    return child;
  });

  const uatRun = manager.start([{ type: 'api', id: 'Alpha Workflow' }], 'UAT');
  assert.equal(uatRun.environment, 'uat');
  assert.equal(calls[0].options.env.NODE_ENV, 'uat');
  assert.equal(calls[0].options.env.TEST_ENV, 'uat');
  const manifest = JSON.parse(
    fs.readFileSync(path.join(runsDir, uatRun.id, 'manifest.json'), 'utf8'),
  );
  assert.equal(manifest.environment, 'uat');
  assert.equal(manager.listRuns()[0].environment, 'uat');

  fs.writeFileSync(
    path.join(runsDir, uatRun.id, 'report.json'),
    JSON.stringify(report([{ index: 0, status: 'passed' }])),
  );
  children[0].emit('close', 0, null);

  const defaultRun = manager.start([{ type: 'api', id: 'Alpha Workflow' }]);
  assert.equal(defaultRun.environment, 'sit');
  assert.equal(calls[1].options.env.NODE_ENV, 'sit');
  assert.equal(calls[1].options.env.TEST_ENV, 'sit');
  children[1].emit('close', null, 'SIGKILL');

  assert.throws(
    () => manager.start([{ type: 'api', id: 'Alpha Workflow' }], 'prod'),
    /Environment must be one of: sit, uat/,
  );
  assert.equal(calls.length, 2);
});
