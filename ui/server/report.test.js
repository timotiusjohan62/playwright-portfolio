const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePlaywrightReport } = require('./report');

function spec(title, tests, extra = {}) {
  return { title, ok: true, tests, ...extra };
}

function testCase(status, results, annotations = []) {
  return { status, annotations, results };
}

test('maps Playwright JSON results back to manifest indexes', () => {
  const report = {
    errors: [{ message: 'top level \u001b[31mconfig error\u001b[0m' }],
    suites: [
      {
        title: 'api.spec.ts',
        suites: [
          {
            title: 'Database-Driven API Workflows',
            specs: [
              spec('Executes scenario: Alpha [ui:0]', [
                testCase('expected', [{ status: 'passed', duration: 120 }]),
              ]),
              spec('Executes scenario: Broken [ui:1]', [
                testCase('unexpected', [
                  { status: 'failed', duration: 50, error: { message: '\u001b[31mExpected 200\u001b[0m' } },
                ]),
              ]),
              spec('Executes scenario: Skipped [ui:2]', [
                testCase('skipped', [{ status: 'skipped', duration: 0 }], [
                  { type: 'skip', description: 'LOG_COLLECTOR_BASE_URL is not set' },
                ]),
              ]),
              spec('Executes scenario: Flaky [ui:3]', [
                testCase('flaky', [
                  { status: 'failed', duration: 30, error: { message: 'first attempt' } },
                  { status: 'passed', duration: 40 },
                ]),
              ]),
              spec('Executes scenario: Timeout [ui:4]', [
                testCase('unexpected', [
                  { status: 'timedOut', duration: 30000, error: { message: 'Test timeout' } },
                ]),
              ]),
              spec('Executes scenario: Not a UI run', [
                testCase('expected', [{ status: 'passed', duration: 10 }]),
              ]),
            ],
          },
        ],
      },
    ],
  };

  const parsed = parsePlaywrightReport(report);
  assert.deepEqual(parsed.errors, ['top level config error']);

  assert.deepEqual(parsed.byIndex.get(0), { status: 'passed', error: '', durationMs: 120, flaky: false });
  assert.equal(parsed.byIndex.get(1).status, 'failed');
  assert.equal(parsed.byIndex.get(1).error, 'Expected 200');
  assert.equal(parsed.byIndex.get(2).status, 'skipped');
  assert.equal(parsed.byIndex.get(2).error, 'LOG_COLLECTOR_BASE_URL is not set');
  assert.deepEqual(parsed.byIndex.get(3), { status: 'passed', error: '', durationMs: 70, flaky: true });
  assert.equal(parsed.byIndex.get(4).status, 'failed');
  assert.equal(parsed.byIndex.get(4).error, 'Test timeout');
  assert.equal(parsed.byIndex.size, 5);
});

test('handles missing, malformed and empty reports safely', () => {
  assert.deepEqual(parsePlaywrightReport(null).byIndex.size, 0);
  assert.deepEqual(parsePlaywrightReport({}).errors, []);

  const parsed = parsePlaywrightReport({
    suites: [
      {
        specs: [
          spec('Executes scenario: No results [ui:0]', [{ status: 'unexpected', results: [] }]),
          spec('Executes scenario: No error text [ui:1]', [
            { status: 'unexpected', results: [{ status: 'failed', duration: 5 }] },
          ]),
        ],
      },
    ],
  });
  assert.equal(parsed.byIndex.get(0).status, 'failed');
  assert.match(parsed.byIndex.get(0).error, /without an error message/);
  assert.match(parsed.byIndex.get(1).error, /without an error message/);
});
