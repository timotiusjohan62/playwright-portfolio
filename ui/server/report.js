const UI_ITEM_SUFFIX = / \[ui:(\d+)\]$/;

function stripAnsi(value) {
  return String(value ?? '').replace(/\u001b\[[0-9;]*m/g, '');
}

function summaryText(value) {
  if (!value) return '';
  if (typeof value === 'string') return stripAnsi(value).trim();
  if (Array.isArray(value)) return value.map(summaryText).filter(Boolean).join('\n');
  if (typeof value === 'object') {
    return summaryText(value.message || value.stack || value.value || '');
  }
  return String(value);
}

function annotationSkipReason(test) {
  const annotations = Array.isArray(test.annotations) ? test.annotations : [];
  const skip = annotations.find((annotation) => annotation && annotation.type === 'skip');
  return summaryText(skip?.description);
}

function collectSpecs(report) {
  const specs = [];

  function walkSuites(suites) {
    for (const suite of suites || []) {
      for (const spec of suite.specs || []) specs.push(spec);
      walkSuites(suite.suites);
    }
  }

  walkSuites(report?.suites);
  return specs;
}

/**
 * Maps the Playwright JSON reporter output back to manifest indexes. This is a
 * pure function so report shapes (retries, skips, config errors) can be tested
 * without launching Playwright.
 */
function parsePlaywrightReport(report) {
  const byIndex = new Map();
  const specs = collectSpecs(report);

  for (const spec of specs) {
    const match = UI_ITEM_SUFFIX.exec(String(spec.title || ''));
    if (!match) continue;

    const index = Number(match[1]);
    let chosen = byIndex.get(index) || null;

    for (const test of spec.tests || []) {
      const results = Array.isArray(test.results) ? test.results : [];
      const last = results[results.length - 1];
      const lastStatus = last?.status;

      let status = 'failed';
      let error = '';
      let durationMs = results.reduce((total, result) => total + (Number(result.duration) || 0), 0);
      let flaky = false;

      if (test.status === 'skipped' || lastStatus === 'skipped') {
        status = 'skipped';
        error = annotationSkipReason(test) || summaryText(last?.error || last?.errors) ||
          'Skipped by Playwright';
      } else if (lastStatus === 'passed' || lastStatus === 'expected') {
        status = 'passed';
        flaky = test.status === 'flaky' ||
          results.slice(0, -1).some((result) => result.status === 'failed' || result.status === 'timedOut');
      } else if (['failed', 'timedOut', 'interrupted'].includes(lastStatus) ||
                 test.status === 'unexpected' || results.length === 0) {
        status = 'failed';
        error = summaryText(last?.error || last?.errors) || 'Test failed without an error message';
      } else {
        status = 'failed';
        error = summaryText(last?.error || last?.errors) || `Unexpected test result: ${String(lastStatus)}`;
      }

      // A spec normally has one test per project. If multiple are present, a
      // failure/skip wins so it cannot be hidden behind a later pass.
      if (!chosen || chosen.status === 'passed' || (chosen.status === 'skipped' && status === 'failed')) {
        chosen = { status, error, durationMs, flaky };
      }
    }

    if (chosen) byIndex.set(index, chosen);
  }

  const errors = [];
  for (const entry of report?.errors || []) {
    const text = summaryText(entry);
    if (text) errors.push(text);
  }

  return { byIndex, errors };
}

module.exports = { parsePlaywrightReport, stripAnsi, UI_ITEM_SUFFIX };
