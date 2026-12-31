const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { createRepository } = require('./db');

function createFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-db-test-'));
  const dbPath = path.join(dir, 'testdata.db');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE DATA (
      TEST_CASE_NAME TEXT,
      TITLE TEXT,
      STEP_ORDER INTEGER,
      TYPE TEXT,
      PATH TEXT,
      PAYLOAD TEXT,
      EXTRACT_KEY TEXT,
      EXPECTED_SCHEMA TEXT,
      EXPECTED_STATUS INTEGER,
      IS_EXECUTED TEXT,
      ID INTEGER PRIMARY KEY AUTOINCREMENT
    );
    CREATE TABLE LOG_SEARCH (
      ID INTEGER PRIMARY KEY AUTOINCREMENT,
      SCENARIO_NAME TEXT NOT NULL,
      SEARCH_TEXT TEXT,
      START_TIME TEXT,
      END_TIME TEXT,
      FILTER_LABEL TEXT,
      FILTER_VALUE TEXT,
      FILTER_CODE TEXT,
      IS_EXECUTED TEXT DEFAULT '0',
      EXPECT_RESULTS TEXT DEFAULT '1'
    );
  `);

  const insertStep = db.prepare(`
    INSERT INTO DATA
      (TEST_CASE_NAME, TITLE, STEP_ORDER, TYPE, PATH, PAYLOAD, EXTRACT_KEY, EXPECTED_SCHEMA, EXPECTED_STATUS, IS_EXECUTED)
    VALUES (@name, @title, @order, @method, @path, NULL, NULL, NULL, 200, @executed)
  `);
  insertStep.run({ name: 'Alpha Workflow', title: 'First step', order: 1, method: 'GET', path: '/a', executed: '1' });
  insertStep.run({ name: 'Alpha Workflow', title: 'Second step', order: 2, method: 'POST', path: '/b', executed: '1' });
  insertStep.run({ name: 'Beta Workflow', title: 'Only step', order: 1, method: 'DELETE', path: '/c', executed: '0' });
  insertStep.run({ name: 'Gamma Workflow', title: 'Disabled first step', order: 1, method: 'GET', path: '/d', executed: '0' });
  insertStep.run({ name: 'Gamma Workflow', title: 'Enabled second step', order: 2, method: 'PUT', path: '/e', executed: '1' });

  const insertScenario = db.prepare(`
    INSERT INTO LOG_SEARCH
      (ID, SCENARIO_NAME, SEARCH_TEXT, START_TIME, END_TIME, FILTER_LABEL, FILTER_VALUE, FILTER_CODE, IS_EXECUTED, EXPECT_RESULTS)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertScenario.run(3, 'Shared name', 'http://NonMonetary/*', '01/01/2026 00:00', '01/01/2026 23:59', 'referenceNumber', 'REF-1', 'path/one', '1', '1');
  insertScenario.run(7, 'Shared name', 'http://Monetary/*', null, null, 'referenceNumber', 'REF-2', 'path/two', '0', '0');

  db.close();
  return { dir, dbPath };
}

test('lists all API workflows and log scenarios grouped with accurate counts', (t) => {
  const { dir, dbPath } = createFixture();
  const repo = createRepository(dbPath);
  t.after(() => {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const { counts, items } = repo.listItems();
  assert.deepEqual(counts, {
    apiWorkflows: 3,
    apiSteps: 5,
    apiEnabledWorkflows: 2,
    logScenarios: 2,
    logEnabledScenarios: 1,
  });
  assert.equal(items.length, 5);

  const alpha = items.find((item) => item.type === 'api' && item.id === 'Alpha Workflow');
  assert.equal(alpha.stepCount, 2);
  assert.equal(alpha.enabledState, 'enabled');
  assert.deepEqual(alpha.methods.sort(), ['GET', 'POST']);
  assert.deepEqual(alpha.endpoints, ['/a', '/b']);
  assert.match(alpha.searchText, /\/a/);
  assert.match(alpha.searchText, /\/b/);

  const beta = items.find((item) => item.type === 'api' && item.id === 'Beta Workflow');
  assert.equal(beta.enabled, false);
  assert.equal(beta.enabledState, 'disabled');

  const gamma = items.find((item) => item.type === 'api' && item.id === 'Gamma Workflow');
  assert.equal(gamma.enabled, true);
  assert.equal(gamma.enabledState, 'partial');
  assert.equal(gamma.enabledSteps, 1);

  const logs = items.filter((item) => item.type === 'log');
  assert.deepEqual(logs.map((item) => item.id), [3, 7]);
  assert.equal(logs[0].enabled, true);
  assert.equal(logs[1].enabled, false);
  assert.equal(logs[0].name, 'Shared name');
});

test('returns complete details for workflows and scenarios', (t) => {
  const { dir, dbPath } = createFixture();
  const repo = createRepository(dbPath);
  t.after(() => {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const workflow = repo.getItemDetail('api', 'Alpha Workflow');
  assert.equal(workflow.steps.length, 2);
  assert.deepEqual(workflow.steps.map((step) => step.TITLE), ['First step', 'Second step']);

  const scenario = repo.getItemDetail('log', 7);
  assert.equal(scenario.name, 'Shared name');
  assert.equal(scenario.scenario.FILTER_VALUE, 'REF-2');
  assert.equal(scenario.scenario.EXPECT_RESULTS, '0');
  assert.equal(scenario.enabled, false);

  assert.equal(repo.getItemDetail('api', 'Missing'), null);
  assert.equal(repo.getItemDetail('log', 999), null);
  assert.equal(repo.getItemDetail('other', 3), null);
});

test('validates UI selections and allows disabled rows', (t) => {
  const { dir, dbPath } = createFixture();
  const repo = createRepository(dbPath);
  t.after(() => {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const items = repo.validateSelection([
    { type: 'api', id: 'Beta Workflow' },
    { type: 'log', id: '7' },
    { type: 'api', id: 'Beta Workflow' },
  ]);
  assert.deepEqual(items, [
    { index: 0, type: 'api', id: 'Beta Workflow', name: 'Beta Workflow' },
    { index: 1, type: 'log', id: 7, name: 'Shared name' },
  ]);

  assert.throws(() => repo.validateSelection([]), /Select at least one test/);
  assert.throws(() => repo.validateSelection([{ type: 'api', id: 'Missing' }]), /not found/i);
  assert.throws(() => repo.validateSelection([{ type: 'log', id: 999 }]), /not found/i);
  assert.throws(() => repo.validateSelection([{ type: 'log', id: 'abc' }]), /positive integer/i);
  assert.throws(() => repo.validateSelection([{ type: 'other', id: 1 }]), /Unknown test type/i);
});

test('creates an API workflow with ordered steps and normalizes fields', (t) => {
  const { dir, dbPath } = createFixture();
  const repo = createRepository(dbPath);
  t.after(() => {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const detail = repo.createApiWorkflow({
    name: '  New Checkout Flow  ',
    enabled: true,
    steps: [
      {
        title: '  Create order  ',
        method: 'post',
        path: '  /orders  ',
        expectedStatus: '201',
        payload: '{"amount": {{amount}}, "ref": "{{ref}}"}',
        extractKey: '{"orderId": "res.id"}',
        expectedSchema: '{"id": 0}',
      },
      {
        title: 'Fetch order',
        method: 'GET',
        path: '/orders/{{orderId}}',
        expectedStatus: '',
      },
    ],
  });

  assert.equal(detail.type, 'api');
  assert.equal(detail.name, 'New Checkout Flow');
  assert.equal(detail.enabled, true);
  assert.equal(detail.enabledState, 'enabled');
  assert.equal(detail.stepCount, 2);
  assert.equal(detail.steps.length, 2);

  const [first, second] = detail.steps;
  assert.equal(first.TEST_CASE_NAME, 'New Checkout Flow');
  assert.equal(first.STEP_ORDER, 1);
  assert.equal(first.TITLE, 'Create order');
  assert.equal(first.TYPE, 'POST');
  assert.equal(first.PATH, '/orders');
  assert.equal(first.EXPECTED_STATUS, 201);
  assert.equal(first.PAYLOAD, '{"amount": {{amount}}, "ref": "{{ref}}"}');
  assert.equal(first.EXTRACT_KEY, '{"orderId": "res.id"}');
  assert.equal(first.EXPECTED_SCHEMA, '{"id": 0}');
  assert.equal(first.IS_EXECUTED, '1');

  assert.equal(second.STEP_ORDER, 2);
  assert.equal(second.TITLE, 'Fetch order');
  assert.equal(second.TYPE, 'GET');
  assert.equal(second.PATH, '/orders/{{orderId}}');
  assert.equal(second.EXPECTED_STATUS, 200);
  assert.equal(second.PAYLOAD, null);
  assert.equal(second.IS_EXECUTED, '1');

  const { counts, items } = repo.listItems();
  assert.deepEqual(counts, {
    apiWorkflows: 4,
    apiSteps: 7,
    apiEnabledWorkflows: 3,
    logScenarios: 2,
    logEnabledScenarios: 1,
  });
  const created = items.find((item) => item.type === 'api' && item.name === 'New Checkout Flow');
  assert.equal(created.enabledState, 'enabled');
  assert.deepEqual(created.methods.sort(), ['GET', 'POST']);

  const disabled = repo.createApiWorkflow({
    name: 'Saved Disabled Flow',
    enabled: false,
    steps: [{ title: 'Only step', method: 'DELETE', path: '/resource' }],
  });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.enabledState, 'disabled');
  assert.equal(disabled.steps[0].IS_EXECUTED, '0');
});

test('auto-extracts journalSequence and referenceNumber unless rules are provided', (t) => {
  const { dir, dbPath } = createFixture();
  const repo = createRepository(dbPath);
  t.after(() => {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const auto = repo.createApiWorkflow({
    name: 'Auto Extract Flow',
    steps: [
      {
        title: 'Create transaction',
        method: 'POST',
        path: '/api/monetary',
        payload:
          '{\n  "referenceNumber": "B0109{{sequence}}",\n  "journalSequence": {{sequence}},\n  "transactionCode": 4600\n}',
      },
    ],
  });
  assert.deepEqual(JSON.parse(auto.steps[0].EXTRACT_KEY), {
    journalSequence: 'req.journalSequence',
    referenceNumber: 'req.referenceNumber',
  });

  const manual = repo.createApiWorkflow({
    name: 'Manual Extract Flow',
    steps: [
      {
        title: 'Create transaction',
        method: 'POST',
        path: '/api/monetary',
        payload: '{"journalSequence": 1, "referenceNumber": "B1"}',
        extractKey: '{"transaction": "res.transactionId"}',
      },
    ],
  });
  assert.equal(manual.steps[0].EXTRACT_KEY, '{"transaction": "res.transactionId"}');

  const plain = repo.createApiWorkflow({
    name: 'Plain Flow',
    steps: [{ title: 'Ping', method: 'GET', path: '/ping', payload: '{"ok": true}' }],
  });
  assert.equal(plain.steps[0].EXTRACT_KEY, null);
});

test('rejects invalid or duplicate API workflows without writing partial steps', (t) => {
  const { dir, dbPath } = createFixture();
  const repo = createRepository(dbPath);
  t.after(() => {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const before = repo.listItems().counts;

  const validStep = { title: 'Step', method: 'GET', path: '/ok' };
  assert.throws(
    () => repo.createApiWorkflow({ name: 'Beta Workflow', steps: [validStep] }),
    /already exists/,
  );
  assert.throws(() => repo.createApiWorkflow({ name: '   ', steps: [validStep] }), /Test case name is required/);
  assert.throws(() => repo.createApiWorkflow({ name: 'No Steps', steps: [] }), /at least one step/);
  assert.throws(
    () => repo.createApiWorkflow({ name: 'Bad Method', steps: [{ ...validStep, method: 'TRACE' }] }),
    /method must be one of/,
  );
  assert.throws(
    () => repo.createApiWorkflow({ name: 'Bad Status', steps: [{ ...validStep, expectedStatus: 42 }] }),
    /expected status/,
  );
  assert.throws(
    () => repo.createApiWorkflow({
      name: 'Bad Partial Save',
      steps: [validStep, { ...validStep, extractKey: '{not json' }],
    }),
    /extract key must be valid JSON/,
  );
  assert.throws(
    () => repo.createApiWorkflow({
      name: 'Bad Extract Shape',
      steps: [{ ...validStep, extractKey: '["res.id"]' }],
    }),
    /must be a JSON object/,
  );
  assert.throws(
    () => repo.createApiWorkflow({
      name: 'Bad Schema',
      steps: [{ ...validStep, expectedSchema: '{oops}' }],
    }),
    /expected schema must be valid JSON/,
  );

  const after = repo.listItems();
  assert.deepEqual(after.counts, before);
  assert.equal(after.items.some((item) => item.name === 'Bad Partial Save'), false);
});

test('creates a Log Search scenario with defaults and strict validation', (t) => {
  const { dir, dbPath } = createFixture();
  const repo = createRepository(dbPath);
  t.after(() => {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const detail = repo.createLogScenario({
    scenarioName: '  New log scenario  ',
    searchText: 'http://Monetary/*',
    startTime: '31/12/2026 23:59',
    endTime: '',
    filterLabel: 'referenceNumber',
    filterValue: 'B123',
    filterCode: 'x'.repeat(90),
    expectResults: false,
    enabled: true,
  });

  assert.equal(detail.type, 'log');
  assert.equal(detail.name, 'New log scenario');
  assert.equal(detail.id, 8);
  assert.equal(detail.enabled, true);
  assert.equal(detail.enabledState, 'enabled');
  assert.equal(detail.scenario.SEARCH_TEXT, 'http://Monetary/*');
  assert.equal(detail.scenario.START_TIME, '31/12/2026 23:59');
  assert.equal(detail.scenario.END_TIME, null);
  assert.equal(detail.scenario.FILTER_LABEL, 'referenceNumber');
  assert.equal(detail.scenario.FILTER_VALUE, 'B123');
  assert.equal(detail.scenario.FILTER_CODE, 'x'.repeat(90));
  assert.equal(detail.scenario.EXPECT_RESULTS, '0');
  assert.equal(detail.scenario.IS_EXECUTED, '1');

  const { counts, items } = repo.listItems();
  assert.equal(counts.logScenarios, 3);
  assert.equal(counts.logEnabledScenarios, 2);
  assert.equal(items.find((item) => item.type === 'log' && item.id === 8).name, 'New log scenario');

  const defaults = repo.createLogScenario({ scenarioName: 'Minimal scenario' });
  assert.equal(defaults.id, 9);
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.scenario.SEARCH_TEXT, null);
  assert.equal(defaults.scenario.EXPECT_RESULTS, '1');
  assert.equal(defaults.scenario.IS_EXECUTED, '0');
});

test('rejects invalid or duplicate Log Search scenarios', (t) => {
  const { dir, dbPath } = createFixture();
  const repo = createRepository(dbPath);
  t.after(() => {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const before = repo.listItems().counts;

  assert.throws(() => repo.createLogScenario({ scenarioName: 'Shared name' }), /already exists/);
  assert.throws(() => repo.createLogScenario({ scenarioName: ' ' }), /Scenario name is required/);
  assert.throws(
    () => repo.createLogScenario({ scenarioName: 'Label without type', filterLabel: 'referenceNumber' }),
    /Search text is required/,
  );
  assert.throws(
    () => repo.createLogScenario({ scenarioName: 'Bad time format', startTime: '2026-12-31 23:59' }),
    /format dd\/MM\/yyyy HH:mm/,
  );
  assert.throws(
    () => repo.createLogScenario({ scenarioName: 'Impossible time', endTime: '31/02/2026 10:00' }),
    /not a valid date/,
  );
  assert.throws(
    () => repo.createLogScenario({ scenarioName: 'Too long code', filterCode: 'x'.repeat(91) }),
    /90 characters or fewer/,
  );
  assert.throws(
    () => repo.createLogScenario({ scenarioName: 'Bad bool', expectResults: 'yes' }),
    /must be true or false/,
  );

  assert.deepEqual(repo.listItems().counts, before);
});

test('updates an API step path or payload and persists the change', (t) => {
  const { dir, dbPath } = createFixture();
  const repo = createRepository(dbPath);
  t.after(() => {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const before = repo.getItemDetail('api', 'Alpha Workflow');
  const first = before.steps[0];

  const updated = repo.updateApiStep(first.ID, {
    path: '  /alpha/{{id}}  ',
    payload: '{"amount": {{amount}}, "ref": "{{ref}}"}',
  });
  assert.equal(updated.type, 'api');
  assert.equal(updated.name, 'Alpha Workflow');
  const firstUpdated = updated.steps.find((step) => step.ID === first.ID);
  assert.equal(firstUpdated.PATH, '/alpha/{{id}}');
  assert.equal(firstUpdated.PAYLOAD, '{"amount": {{amount}}, "ref": "{{ref}}"}');
  assert.equal(updated.steps.find((step) => step.ID === before.steps[1].ID).PATH, '/b');

  const listItem = repo.listItems().items.find((item) => item.type === 'api' && item.id === 'Alpha Workflow');
  assert.ok(listItem.endpoints.includes('/alpha/{{id}}'));
  assert.match(listItem.searchText, /\/alpha\/\{\{id\}\}/);

  const payloadOnly = repo.updateApiStep(first.ID, { payload: '{"ok": true}' });
  assert.equal(payloadOnly.steps[0].PATH, '/alpha/{{id}}');
  assert.equal(payloadOnly.steps[0].PAYLOAD, '{"ok": true}');

  const pathOnly = repo.updateApiStep(first.ID, { path: '/alpha/next' });
  assert.equal(pathOnly.steps[0].PATH, '/alpha/next');
  assert.equal(pathOnly.steps[0].PAYLOAD, '{"ok": true}');

  const cleared = repo.updateApiStep(first.ID, { payload: '   ' });
  assert.equal(cleared.steps[0].PAYLOAD, null);

  assert.throws(() => repo.updateApiStep(first.ID, { path: '   ' }), /Path is required/);
  assert.throws(() => repo.updateApiStep(first.ID, {}), /Provide a path or payload/);
  assert.throws(() => repo.updateApiStep(first.ID, { payload: 42 }), /Payload must be text/);
  assert.throws(() => repo.updateApiStep(0, { path: '/x' }), /positive integer/);
  assert.equal(repo.updateApiStep(999999, { path: '/missing' }), null);

  const afterRejected = repo.getItemDetail('api', 'Alpha Workflow');
  assert.equal(afterRejected.steps[0].PATH, '/alpha/next');
  assert.equal(afterRejected.steps[0].PAYLOAD, null);
});

test('handles legacy DATA schemas without IS_EXECUTED or LOG_SEARCH', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-db-legacy-'));
  const dbPath = path.join(dir, 'testdata.db');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE DATA (
      ID INTEGER PRIMARY KEY AUTOINCREMENT,
      TEST_CASE_NAME TEXT,
      TITLE TEXT,
      STEP_ORDER INTEGER,
      TYPE TEXT,
      PATH TEXT,
      PAYLOAD TEXT,
      EXTRACT_KEY TEXT,
      EXPECTED_SCHEMA TEXT,
      EXPECTED_STATUS INTEGER
    );
    INSERT INTO DATA
      (TEST_CASE_NAME, TITLE, STEP_ORDER, TYPE, PATH, EXPECTED_STATUS)
    VALUES
      ('Legacy Flow', 'Fetch', 1, 'GET', '/legacy', 200);
  `);
  db.close();

  const repo = createRepository(dbPath);
  t.after(() => {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const before = repo.listItems();
  assert.equal(before.counts.apiWorkflows, 1);
  assert.equal(before.items[0].enabled, true);
  assert.equal(before.counts.logScenarios, 0);
  assert.equal(repo.getItemDetail('log', 1), null);

  const created = repo.createApiWorkflow({
    name: 'New Legacy Flow',
    enabled: false,
    steps: [{ title: 'Ping', method: 'GET', path: '/ping' }],
  });
  assert.equal(created.enabled, false);
  assert.equal(repo.getItemDetail('api', 'Legacy Flow').enabled, true);

  const log = repo.createLogScenario({
    scenarioName: 'Legacy Log',
    searchText: 'ERROR',
    enabled: true,
    expectResults: true,
  });
  assert.equal(log.enabled, true);
  assert.equal(repo.listItems().counts.logScenarios, 1);
});
