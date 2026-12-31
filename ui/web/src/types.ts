export type EnabledState = 'enabled' | 'partial' | 'disabled';

export type RunEnvironment = 'sit' | 'uat';

export type StepSaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

export interface ApiWorkflowItem {
  type: 'api';
  id: string;
  name: string;
  enabled: boolean;
  enabledState: EnabledState;
  stepCount: number;
  enabledSteps: number;
  methods: string[];
  endpoints: string[];
  stepTitles: string;
  searchText: string;
}

export interface LogScenarioItem {
  type: 'log';
  id: number;
  name: string;
  enabled: boolean;
  enabledState: EnabledState;
  searchTextValue: string | null;
  startTime: string | null;
  endTime: string | null;
  filterLabel: string | null;
  filterValue: string | null;
  filterCode: string | null;
  expectResults: string | null;
  expectResultsValue: string | null;
  searchText: string;
}

export type TestItem = ApiWorkflowItem | LogScenarioItem;

export interface TestCounts {
  apiWorkflows: number;
  apiSteps: number;
  apiEnabledWorkflows: number;
  logScenarios: number;
  logEnabledScenarios: number;
}

export interface TestListResponse {
  counts: TestCounts;
  items: TestItem[];
}

export interface StepRow {
  ID: number;
  TEST_CASE_NAME: string;
  TITLE: string | null;
  STEP_ORDER: number;
  TYPE: string | null;
  PATH: string | null;
  PAYLOAD: string | null;
  EXTRACT_KEY: string | null;
  EXPECTED_SCHEMA: string | null;
  EXPECTED_STATUS: number | null;
  IS_EXECUTED: string | null;
}

export interface ApiWorkflowDetail {
  type: 'api';
  id: string;
  name: string;
  enabled: boolean;
  enabledState: EnabledState;
  stepCount: number;
  enabledSteps: number;
  steps: StepRow[];
}

export interface LogScenarioRow {
  ID: number;
  SCENARIO_NAME: string;
  SEARCH_TEXT: string | null;
  START_TIME: string | null;
  END_TIME: string | null;
  FILTER_LABEL: string | null;
  FILTER_VALUE: string | null;
  FILTER_CODE: string | null;
  IS_EXECUTED: string | null;
  EXPECT_RESULTS: string | null;
}

export interface LogScenarioDetail {
  type: 'log';
  id: number;
  name: string;
  enabled: boolean;
  enabledState: EnabledState;
  scenario: LogScenarioRow;
}

export type TestDetail = ApiWorkflowDetail | LogScenarioDetail;

export type ItemResultStatus = 'passed' | 'failed' | 'skipped' | 'not_run';

export interface RunResult {
  index: number;
  type: 'api' | 'log';
  id: string | number;
  name: string;
  status: ItemResultStatus;
  durationMs: number | null;
  error: string | null;
  flaky: boolean;
}

export type RunStatus = 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled' | 'error';

export interface RunCounts {
  passed: number;
  failed: number;
  skipped: number;
  not_run: number;
}

export interface RunSnapshot {
  id: string;
  environment: RunEnvironment;
  status: RunStatus;
  startedAt: number;
  finishedAt: number | null;
  elapsedMs: number;
  exitCode: number | null;
  signal: string | null;
  error: string | null;
  logs: string;
  counts: RunCounts;
  results: RunResult[];
}

export interface RunSummary {
  id: string;
  environment: RunEnvironment;
  status: RunStatus;
  startedAt: number;
  finishedAt: number | null;
  elapsedMs: number;
  itemCount: number;
  counts: RunCounts;
}

export interface RunSelectionInput {
  type: 'api' | 'log';
  id: string | number;
}

export interface ApiStepInput {
  title: string;
  method: string;
  path: string;
  expectedStatus: number;
  payload?: string;
  extractKey?: string;
  expectedSchema?: string;
}

export interface CreateApiWorkflowInput {
  name: string;
  enabled: boolean;
  steps: ApiStepInput[];
}

export interface UpdateApiStepInput {
  path?: string;
  payload?: string | null;
}

export interface CreateLogScenarioInput {
  scenarioName: string;
  searchText?: string;
  startTime?: string;
  endTime?: string;
  filterLabel?: string;
  filterValue?: string;
  filterCode?: string;
  expectResults: boolean;
  enabled: boolean;
}
