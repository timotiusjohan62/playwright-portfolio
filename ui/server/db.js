const path = require('path');
const Database = require('better-sqlite3');
const { ValidationError, ConflictError } = require('./errors');
const { buildAutoExtractKey } = require('./extractKey');

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const MAX_STEPS_PER_WORKFLOW = 100;
const MAX_FILTER_CODE_LENGTH = 90;

function resolveDbPath() {
  return process.env.TESTDATA_DB_PATH
    ? path.resolve(process.env.TESTDATA_DB_PATH)
    : path.resolve(__dirname, '../../db/TESTDATA.db');
}

function splitMethods(value) {
  return String(value || '')
    .split(',')
    .map((method) => method.trim())
    .filter(Boolean);
}

function requiredString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError(`${label} is required.`);
  }
  return value.trim();
}

function optionalString(value, label) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new ValidationError(`${label} must be text.`);
  }
  return value.trim();
}

function optionalText(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new ValidationError(`${label} must be text.`);
  }
  return value.trim() === '' ? null : value;
}

function optionalBoolean(value, label, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') {
    throw new ValidationError(`${label} must be true or false.`);
  }
  return value;
}

function validateJsonText(value, label) {
  if (value === null) return;
  try {
    JSON.parse(value);
  } catch (error) {
    throw new ValidationError(`${label} must be valid JSON: ${error.message}`);
  }
}

function validateTimestamp(value, label) {
  if (!value) return;
  const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    throw new ValidationError(`${label} must use the format dd/MM/yyyy HH:mm.`);
  }

  const [, day, month, year, hour, minute] = match.map(Number);
  const date = new Date(year, month - 1, day, hour, minute);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    throw new ValidationError(`${label} is not a valid date and time.`);
  }
}

function tableColumnNames(connection, table) {
  return new Set(
    connection.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name),
  );
}

function tableExists(connection, table) {
  return Boolean(
    connection
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table),
  );
}

const LOG_SEARCH_SCHEMA = `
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
  )
`;

function createRepository(dbPath = resolveDbPath()) {
  // Reads use a read-only connection; writes go through a separate connection
  // so the list/detail path cannot accidentally modify test data.
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  const writeDb = new Database(dbPath, { readonly: false, fileMustExist: true });
  writeDb.pragma('busy_timeout = 5000');

  let schema = { hasIsExecuted: false, hasLogSearch: false };
  let apiWorkflowQuery;
  let apiEndpointQuery;
  let logScenarioQuery = null;
  let apiStepsQuery;
  let logScenarioByIdQuery = null;
  let apiNameExistsQuery;
  let logNameExistsQuery = null;
  let insertApiStepQuery;
  let insertLogScenarioQuery = null;

  function refreshSchema() {
    schema = {
      hasIsExecuted: tableColumnNames(db, 'DATA').has('IS_EXECUTED'),
      hasLogSearch: tableExists(db, 'LOG_SEARCH'),
    };

    apiWorkflowQuery = db.prepare(`
      SELECT
        TEST_CASE_NAME AS name,
        COUNT(*) AS stepCount,
        ${
          schema.hasIsExecuted
            ? "SUM(CASE WHEN IS_EXECUTED = '1' THEN 1 ELSE 0 END)"
            : 'COUNT(*)'
        } AS enabledSteps,
        GROUP_CONCAT(DISTINCT TYPE) AS methods,
        GROUP_CONCAT(COALESCE(TITLE, ''), ' ') AS stepTitles
      FROM DATA
      WHERE TEST_CASE_NAME IS NOT NULL AND TRIM(TEST_CASE_NAME) <> ''
      GROUP BY TEST_CASE_NAME
      ORDER BY TEST_CASE_NAME COLLATE NOCASE ASC, TEST_CASE_NAME ASC
    `);

    apiEndpointQuery = db.prepare(`
      SELECT TEST_CASE_NAME AS name, PATH AS path
      FROM DATA
      WHERE TEST_CASE_NAME IS NOT NULL AND TRIM(TEST_CASE_NAME) <> ''
        AND PATH IS NOT NULL AND TRIM(PATH) <> ''
      ORDER BY STEP_ORDER ASC, ID ASC
    `);

    apiStepsQuery = db.prepare(`
      SELECT *
      FROM DATA
      WHERE TEST_CASE_NAME = ?
      ORDER BY STEP_ORDER ASC, ID ASC
    `);

    apiNameExistsQuery = writeDb.prepare(`
      SELECT 1
      FROM DATA
      WHERE TEST_CASE_NAME = ?
      LIMIT 1
    `);

    insertApiStepQuery = writeDb.prepare(`
      INSERT INTO DATA
        (TEST_CASE_NAME, TITLE, STEP_ORDER, TYPE, PATH, PAYLOAD, EXTRACT_KEY, EXPECTED_SCHEMA, EXPECTED_STATUS${
          schema.hasIsExecuted ? ', IS_EXECUTED' : ''
        })
      VALUES
        (@name, @title, @stepOrder, @method, @path, @payload, @extractKey, @expectedSchema, @expectedStatus${
          schema.hasIsExecuted ? ', @isExecuted' : ''
        })
    `);

    if (schema.hasLogSearch) {
      logScenarioQuery = db.prepare(`
        SELECT *
        FROM LOG_SEARCH
        ORDER BY ID ASC
      `);

      logScenarioByIdQuery = db.prepare(`
        SELECT *
        FROM LOG_SEARCH
        WHERE ID = ?
      `);

      logNameExistsQuery = writeDb.prepare(`
        SELECT 1
        FROM LOG_SEARCH
        WHERE SCENARIO_NAME = ?
        LIMIT 1
      `);

      insertLogScenarioQuery = writeDb.prepare(`
        INSERT INTO LOG_SEARCH
          (SCENARIO_NAME, SEARCH_TEXT, START_TIME, END_TIME, FILTER_LABEL, FILTER_VALUE, FILTER_CODE, IS_EXECUTED, EXPECT_RESULTS)
        VALUES
          (@scenarioName, @searchText, @startTime, @endTime, @filterLabel, @filterValue, @filterCode, @isExecuted, @expectResults)
      `);
    } else {
      logScenarioQuery = null;
      logScenarioByIdQuery = null;
      logNameExistsQuery = null;
      insertLogScenarioQuery = null;
    }
  }

  refreshSchema();

  function ensureApiSchema() {
    if (schema.hasIsExecuted) return;
    writeDb.exec("ALTER TABLE DATA ADD COLUMN IS_EXECUTED TEXT DEFAULT '1'");
    refreshSchema();
  }

  function ensureLogSchema() {
    if (schema.hasLogSearch) return;
    writeDb.exec(LOG_SEARCH_SCHEMA);
    refreshSchema();
  }

  const insertApiWorkflow = writeDb.transaction((name, steps, enabled) => {
    const isExecuted = enabled ? '1' : '0';
    for (const [index, step] of steps.entries()) {
      insertApiStepQuery.run({
        name,
        title: step.title,
        stepOrder: index + 1,
        method: step.method,
        path: step.path,
        payload: step.payload,
        extractKey: step.extractKey,
        expectedSchema: step.expectedSchema,
        expectedStatus: step.expectedStatus,
        isExecuted,
      });
    }
  });

  const insertLogScenario = writeDb.transaction((record) => {
    insertLogScenarioQuery.run(record);
  });

  const apiItems = () => {
    const endpointsByWorkflow = new Map();
    for (const row of apiEndpointQuery.all()) {
      const workflow = String(row.name);
      const endpoint = String(row.path).trim();
      if (!endpoint) continue;
      const endpoints = endpointsByWorkflow.get(workflow) ?? [];
      if (!endpoints.includes(endpoint)) endpoints.push(endpoint);
      endpointsByWorkflow.set(workflow, endpoints);
    }

    return apiWorkflowQuery.all().map((row) => {
      const stepCount = Number(row.stepCount) || 0;
      const enabledSteps = Number(row.enabledSteps) || 0;
      const enabledState =
        enabledSteps === 0 ? 'disabled' : enabledSteps >= stepCount ? 'enabled' : 'partial';
      const endpoints = endpointsByWorkflow.get(row.name) ?? [];
      const stepTitles = String(row.stepTitles || '').trim();

      return {
        type: 'api',
        id: row.name,
        name: row.name,
        enabled: enabledSteps > 0,
        enabledState,
        stepCount,
        enabledSteps,
        methods: splitMethods(row.methods),
        endpoints,
        stepTitles,
        searchText: [row.name, stepTitles, ...endpoints].join(' ').toLowerCase(),
      };
    });
  };

  const logItems = () =>
    (logScenarioQuery ? logScenarioQuery.all() : []).map((row) => ({
      type: 'log',
      id: row.ID,
      name: row.SCENARIO_NAME,
      enabled: row.IS_EXECUTED === '1',
      enabledState: row.IS_EXECUTED === '1' ? 'enabled' : 'disabled',
      searchTextValue: row.SEARCH_TEXT,
      startTime: row.START_TIME,
      endTime: row.END_TIME,
      filterLabel: row.FILTER_LABEL,
      filterValue: row.FILTER_VALUE,
      filterCode: row.FILTER_CODE,
      expectResults: row.EXPECT_RESULTS,
      expectResultsValue: row.EXPECT_RESULTS,
      searchText: [
        row.SCENARIO_NAME,
        row.SEARCH_TEXT,
        row.START_TIME,
        row.END_TIME,
        row.FILTER_LABEL,
        row.FILTER_VALUE,
        row.FILTER_CODE,
      ]
        .filter((value) => value !== null && value !== undefined && String(value).trim() !== '')
        .join(' ')
        .toLowerCase(),
    }));

  function listItems() {
    const api = apiItems();
    const logs = logItems();

    return {
      counts: {
        apiWorkflows: api.length,
        apiSteps: api.reduce((total, item) => total + item.stepCount, 0),
        apiEnabledWorkflows: api.filter((item) => item.enabled).length,
        logScenarios: logs.length,
        logEnabledScenarios: logs.filter((item) => item.enabled).length,
      },
      items: [...api, ...logs],
    };
  }

  function getItemDetail(type, id) {
    if (type === 'api') {
      const steps = apiStepsQuery.all(id);
      if (steps.length === 0) return null;
      const enabledSteps = steps.filter((step) =>
        schema.hasIsExecuted ? step.IS_EXECUTED === '1' : true,
      ).length;
      return {
        type: 'api',
        id,
        name: id,
        enabled: enabledSteps > 0,
        enabledState:
          enabledSteps === 0 ? 'disabled' : enabledSteps >= steps.length ? 'enabled' : 'partial',
        stepCount: steps.length,
        enabledSteps,
        steps,
      };
    }

    if (type === 'log') {
      if (!logScenarioByIdQuery) return null;
      const scenario = logScenarioByIdQuery.get(id);
      if (!scenario) return null;
      return {
        type: 'log',
        id: scenario.ID,
        name: scenario.SCENARIO_NAME,
        enabled: scenario.IS_EXECUTED === '1',
        enabledState: scenario.IS_EXECUTED === '1' ? 'enabled' : 'disabled',
        scenario,
      };
    }

    return null;
  }

  function validateSelection(rawItems) {
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new ValidationError('Select at least one test to run.');
    }
    if (rawItems.length > 5000) {
      throw new ValidationError('Too many tests selected for one run.');
    }

    const apiMap = new Map(apiWorkflowQuery.all().map((row) => [row.name, row]));
    const logMap = new Map(
      (logScenarioQuery ? logScenarioQuery.all() : []).map((row) => [row.ID, row]),
    );
    const seen = new Set();
    const items = [];

    for (const rawItem of rawItems) {
      if (!rawItem || typeof rawItem !== 'object') {
        throw new ValidationError('Each selected test must be an object with type and id.');
      }

      if (rawItem.type === 'api') {
        if (typeof rawItem.id !== 'string' || rawItem.id.length === 0) {
          throw new ValidationError('API workflow selections need a non-empty string id.');
        }
        const key = `api:${rawItem.id}`;
        if (seen.has(key)) continue;
        if (!apiMap.has(rawItem.id)) {
          throw new ValidationError(`API workflow not found: ${rawItem.id}`);
        }
        seen.add(key);
        items.push({ type: 'api', id: rawItem.id, name: rawItem.id });
        continue;
      }

      if (rawItem.type === 'log') {
        const id = Number(rawItem.id);
        if (!Number.isInteger(id) || id <= 0) {
          throw new ValidationError('Log scenario selections need a positive integer id.');
        }
        const key = `log:${id}`;
        if (seen.has(key)) continue;
        const scenario = logMap.get(id);
        if (!scenario) {
          throw new ValidationError(`Log scenario not found: ${id}`);
        }
        seen.add(key);
        items.push({ type: 'log', id, name: scenario.SCENARIO_NAME });
        continue;
      }

      throw new ValidationError(`Unknown test type: ${String(rawItem.type)}`);
    }

    if (items.length === 0) {
      throw new ValidationError('Select at least one test to run.');
    }

    return items.map((item, index) => ({ index, ...item }));
  }

  function createApiWorkflow(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new ValidationError('API workflow details must be an object.');
    }

    const name = requiredString(input.name, 'Test case name');
    if (apiNameExistsQuery.get(name)) {
      throw new ConflictError(`An API workflow named "${name}" already exists.`);
    }

    const enabled = optionalBoolean(input.enabled, 'Enabled', false);
    if (!Array.isArray(input.steps) || input.steps.length === 0) {
      throw new ValidationError('Add at least one step to the API workflow.');
    }
    if (input.steps.length > MAX_STEPS_PER_WORKFLOW) {
      throw new ValidationError(`An API workflow can have at most ${MAX_STEPS_PER_WORKFLOW} steps.`);
    }

    const steps = input.steps.map((step, index) => {
      const prefix = `Step ${index + 1}`;
      if (!step || typeof step !== 'object' || Array.isArray(step)) {
        throw new ValidationError(`${prefix} must be an object.`);
      }

      const title = requiredString(step.title, `${prefix} title`);
      const method = requiredString(step.method, `${prefix} method`).toUpperCase();
      if (!HTTP_METHODS.includes(method)) {
        throw new ValidationError(`${prefix} method must be one of ${HTTP_METHODS.join(', ')}.`);
      }

      const path = requiredString(step.path, `${prefix} path`);
      const rawStatus =
        step.expectedStatus === undefined || step.expectedStatus === null || step.expectedStatus === ''
          ? 200
          : Number(step.expectedStatus);
      if (!Number.isInteger(rawStatus) || rawStatus < 100 || rawStatus > 599) {
        throw new ValidationError(`${prefix} expected status must be a whole number from 100 to 599.`);
      }

      const payload = optionalText(step.payload, `${prefix} payload`);
      let extractKey = optionalText(step.extractKey, `${prefix} extract key`);
      if (extractKey === null) {
        // Auto-map conventional transaction identifiers found in the request
        // body so later steps can reuse them as {{journalSequence}} or
        // {{referenceNumber}} without hand-writing the extraction JSON.
        extractKey = buildAutoExtractKey(payload);
      }
      const expectedSchema = optionalText(step.expectedSchema, `${prefix} expected schema`);
      validateJsonText(extractKey, `${prefix} extract key`);
      validateJsonText(expectedSchema, `${prefix} expected schema`);

      if (extractKey !== null) {
        const parsed = JSON.parse(extractKey);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new ValidationError(`${prefix} extract key must be a JSON object mapping state keys to paths.`);
        }
      }

      return { title, method, path, expectedStatus: rawStatus, payload, extractKey, expectedSchema };
    });

    ensureApiSchema();
    insertApiWorkflow(name, steps, enabled);
    return getItemDetail('api', name);
  }

  function createLogScenario(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new ValidationError('Log scenario details must be an object.');
    }

    const scenarioName = requiredString(input.scenarioName, 'Scenario name');
    if (schema.hasLogSearch && logNameExistsQuery.get(scenarioName)) {
      throw new ConflictError(`A Log Search scenario named "${scenarioName}" already exists.`);
    }

    const searchText = optionalString(input.searchText, 'Search text');
    const startTime = optionalString(input.startTime, 'Start time');
    const endTime = optionalString(input.endTime, 'End time');
    validateTimestamp(startTime, 'Start time');
    validateTimestamp(endTime, 'End time');

    const filterLabel = optionalString(input.filterLabel, 'Filter label');
    const filterValue = optionalString(input.filterValue, 'Filter value');
    const filterCode = optionalString(input.filterCode, 'Filter code');
    if (filterCode.length > MAX_FILTER_CODE_LENGTH) {
      throw new ValidationError(`Filter code must be ${MAX_FILTER_CODE_LENGTH} characters or fewer.`);
    }
    if (filterLabel && !searchText) {
      throw new ValidationError('Search text is required when a filter label is set.');
    }

    const expectResults = optionalBoolean(input.expectResults, 'Expect results', true);
    const enabled = optionalBoolean(input.enabled, 'Enabled', false);

    ensureLogSchema();
    insertLogScenario({
      scenarioName,
      searchText: searchText || null,
      startTime: startTime || null,
      endTime: endTime || null,
      filterLabel: filterLabel || null,
      filterValue: filterValue || null,
      filterCode: filterCode || null,
      isExecuted: enabled ? '1' : '0',
      expectResults: expectResults ? '1' : '0',
    });

    const row = writeDb
      .prepare('SELECT ID FROM LOG_SEARCH WHERE SCENARIO_NAME = ? ORDER BY ID DESC LIMIT 1')
      .get(scenarioName);
    return getItemDetail('log', row.ID);
  }

  function updateApiStep(stepId, input) {
    const id = Number(stepId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new ValidationError('Step id must be a positive integer.');
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new ValidationError('Step update details must be an object.');
    }

    const existing = writeDb.prepare('SELECT ID, TEST_CASE_NAME FROM DATA WHERE ID = ?').get(id);
    if (!existing) return null;

    const updates = [];
    const values = [];
    if (Object.prototype.hasOwnProperty.call(input, 'path')) {
      updates.push('PATH = ?');
      values.push(requiredString(input.path, 'Path'));
    }
    if (Object.prototype.hasOwnProperty.call(input, 'payload')) {
      updates.push('PAYLOAD = ?');
      values.push(optionalText(input.payload, 'Payload'));
    }
    if (updates.length === 0) {
      throw new ValidationError('Provide a path or payload to update.');
    }

    writeDb.prepare(`UPDATE DATA SET ${updates.join(', ')} WHERE ID = ?`).run(...values, id);
    return getItemDetail('api', existing.TEST_CASE_NAME);
  }

  return {
    dbPath,
    listItems,
    getItemDetail,
    validateSelection,
    createApiWorkflow,
    createLogScenario,
    updateApiStep,
    close: () => {
      db.close();
      writeDb.close();
    },
  };
}

module.exports = { createRepository, resolveDbPath };
