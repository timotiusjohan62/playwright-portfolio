/**
 * Database-Driven API Testing Framework
 * 
 * This script runs automated API tests driven entirely by a SQLite database.
 * It dynamically constructs requests, substitutes variables stored in state from previous steps,
 * validates HTTP status codes, verifies response payloads against dynamically generated Zod schemas,
 * and extracts data from responses to be used in subsequent requests.
 */
import Database from 'better-sqlite3';
import { assertSchema, generateDynamicSchema } from '../utils/schemaInferrer';
import { getSignedHeaders } from '../utils/signatureGenerator';
import { buildLogSearchRecord, findNestedValue } from '../utils/logSearch';
import { test, expect, allure, expectStatus } from '../fixtures/base';
import { getTestDataDbPath, readRunSelection, uiTitleSuffix } from '../utils/testSelection';

/**
 * Utility to extract deeply nested values from a JSON object using a dot-notation string path.
 * 
 * @param obj - The JSON object to search (usually the API response body)
 * @param path - The dot-notation path (e.g., 'data.user.id')
 * @returns The value at the specified path, or undefined if the path doesn't exist
 */
const getNestedValue = (obj: any, path: any) => {
  // 1. Safeguard: If path is missing or null, return undefined safely
  if (!path) return undefined;

  // 2. Coerce path to a string just in case SQLite returned a number or object
  const stringPath = typeof path === 'string' ? path : String(path);

  // 3. Normalize bracket indices (e.g. "benefOwner[0].sequence" -> "benefOwner.0.sequence")
  //    then resolve each segment so both dot keys and array indexes work.
  return stringPath
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean)
    .reduce((acc, part) => acc && acc[part], obj);
};

// Integer-only: drops decimals, non-digits and leading zeros
const toJsonInteger = (value: unknown): string => {
  const digits = String(value ?? '').trim().split('.')[0].replace(/\D/g, '');
  return digits.replace(/^0+(?=\d)/, '') || '0';
};

/**
 * Strips port numbers/prefixes from path strings specifically for HMAC signatures.
 * Example: ":7095/bp/bpjs" -> "/bp/bpjs"
 * Example: "/:7095/bp/bpjs" -> "/bp/bpjs"
 */
const cleanPathForSignature = (rawPath: string): string => {
  let path = rawPath.trim();
  path = path.replace(/^https?:\/\/[^\/]+/, '');
  path = path.replace(/^(\/?:\d+|\d+)\//, '/');
  if (!path.startsWith('/')) path = `/${path}`;
  return path;
};

/**
 * Safely fetches and increments the sequence atomically using an exclusive transaction
 * with built-in retry handling for heavy parallel execution.
 */
const getNextSequence = () => {
  const updateSeq = db.transaction(() => {
    const row = db.prepare('SELECT SEQUENCE FROM UTILS').get() as { SEQUENCE?: number };
    const currentSeq = row?.SEQUENCE ?? 0;
    db.prepare('UPDATE UTILS SET SEQUENCE = SEQUENCE + 1').run();
    return currentSeq;
  });

  try {
    return updateSeq();
  } catch (err) {
    // Fallback pseudo-random unique number if lock persists briefly
    return Date.now().toString().slice(-6);
  }
};

/**
 * Resolves DB endpoints containing port prefixes (e.g., ":7095/bp/bpjs") into a fully qualified
 * request URL using Playwright's config `baseURL` host while preserving the specified port.
 * Example: ":7095/bp/bpjs" + baseURL ("http://172.18.30.26:7084") -> "http://172.18.30.26:7095/bp/bpjs"
 */
const resolveFetchEndpoint = (rawPath: string, configBaseUrl?: string): string => {
  let path = rawPath.trim();

  // 1. If path is already a complete HTTP/HTTPS URL, return as-is
  if (path.startsWith('http://') || path.startsWith('https://')) {
    return path;
  }

  // 2. Extract port prefix from paths like ":7095/bp/bpjs" or "/:7095/bp/bpjs"
  const portMatch = path.match(/^\/?:(\d+)/);
  const explicitPort = portMatch ? portMatch[1] : null;

  // 3. Clean path to standard relative format (e.g. "/bp/bpjs")
  const cleanPath = cleanPathForSignature(path);

  // 4. Resolve base host ()
  const defaultBase = configBaseUrl || process.env.BASE_URL || 'http://localhost:3000';
  const urlObj = new URL(defaultBase);

  // If DB endpoint defines a port (e.g., 7095), override the host's default port
  if (explicitPort) {
    urlObj.port = explicitPort;
  }

  return new URL(cleanPath, urlObj.origin).toString();
};

/**
 * Generates signed headers using a clean, port-free path string.
 */
const getSignedHeadersForStep = (
  type: string,
  path: string,
  payload: string | null
): Record<string, string> => {
  const cleanSignaturePath = cleanPathForSignature(path);
  return getSignedHeaders(type, cleanSignaturePath, payload);
};

// ==========================================
// 1. Database Typings
// ==========================================

// Represents a unique workflow (test case) grouping multiple API steps
interface WorkflowRow {
  TEST_CASE_NAME: string;
}

// Represents a single API execution step within a workflow
interface StepRow {
  ID: number;
  TEST_CASE_NAME: string;
  TITLE: string;
  STEP_ORDER: number;     // Determines execution sequence within a workflow
  TYPE: string;           // HTTP Method (e.g., 'GET', 'POST', 'PUT', 'DELETE')
  PATH: string;           // The API endpoint URL (can contain {{variables}})
  PAYLOAD: string | null; // The JSON request body stringified (can contain {{variables}})
  EXTRACT_KEY: string | null;     // JSON map of { "stateKey": "json.path.to.extract" }
  EXPECTED_SCHEMA: string | null; // JSON representation of the expected response schema 
  EXPECTED_STATUS: number;        // Expected HTTP status code (e.g., 200, 404)
}

// ==========================================
// 2. Database Initialization
// ==========================================

// When started from the UI, only the selected workflows are generated and the
// IS_EXECUTED flags are left untouched. Normal CLI runs keep their existing behaviour.
const uiSelection = readRunSelection();

// Open a read-only connection to the test data database
const db = new Database(getTestDataDbPath(), { readonly: false });
db.pragma('busy_timeout = 5000');

/**
 * Inserts or updates the LOG_SEARCH row for an executed step so the log
 * collector suite can search for the reference number that was just used.
 */
const saveLogSearchRecord = (record: ReturnType<typeof buildLogSearchRecord>) => {
  if (!record) return;

  try {
    const existing = db.prepare('SELECT ID FROM LOG_SEARCH WHERE SCENARIO_NAME = ?')
      .get(record.SCENARIO_NAME) as { ID?: number } | undefined;

    if (existing?.ID) {
      db.prepare(`
        UPDATE LOG_SEARCH
           SET SEARCH_TEXT = @SEARCH_TEXT, START_TIME = @START_TIME, END_TIME = @END_TIME,
               FILTER_LABEL = @FILTER_LABEL, FILTER_VALUE = @FILTER_VALUE, FILTER_CODE = @FILTER_CODE,
               IS_EXECUTED = @IS_EXECUTED, EXPECT_RESULTS = @EXPECT_RESULTS
         WHERE ID = @ID
      `).run({ ...record, ID: existing.ID });
    } else {
      db.prepare(`
        INSERT INTO LOG_SEARCH
          (SCENARIO_NAME, SEARCH_TEXT, START_TIME, END_TIME, FILTER_LABEL, FILTER_VALUE, FILTER_CODE, IS_EXECUTED, EXPECT_RESULTS)
        VALUES
          (@SCENARIO_NAME, @SEARCH_TEXT, @START_TIME, @END_TIME, @FILTER_LABEL, @FILTER_VALUE, @FILTER_CODE, @IS_EXECUTED, @EXPECT_RESULTS)
      `).run(record);
    }
  } catch (err: any) {
    console.warn(`Could not write LOG_SEARCH row for "${record.SCENARIO_NAME}": ${err.message}`);
  }
};

// Fetch the distinct test cases that should be generated for this run.
const selectedWorkflows: Array<WorkflowRow & { uiIndex: number | null }> = uiSelection
  ? uiSelection.items
      .filter((item) => item.type === 'api')
      .map((item) => ({ TEST_CASE_NAME: String(item.id), uiIndex: item.index }))
  : (db.prepare(`SELECT DISTINCT TEST_CASE_NAME FROM DATA WHERE IS_EXECUTED = '1'`).all() as WorkflowRow[])
      .map((workflow) => ({ ...workflow, uiIndex: null }));

// ==========================================
// 3. Playwright Test Suite
// ==========================================

test.describe('Database-Driven API Workflows', () => {

  // Dynamically generate a Playwright test for each selected TEST_CASE_NAME found in the DB
  for (const workflow of selectedWorkflows) {

    test(`Executes scenario: ${workflow.TEST_CASE_NAME}${uiTitleSuffix(workflow.uiIndex)}`, async ({ api, baseURL }) => {
      await allure.epic('Database-Driven API Testing');
      await allure.feature('Dynamic Workflow Execution');
      await allure.story(`Scenario: ${workflow.TEST_CASE_NAME}`);
      await allure.severity('all');
      await allure.owner('QA Team');
      await allure.description(`This test executes the API workflow defined in the database for the scenario: ${workflow.TEST_CASE_NAME}.
      It dynamically constructs requests, validates responses, and extracts state for subsequent steps.`);
      await allure.link(`${process.env}`, 'Site under test');

      test.setTimeout(90000);

      // Fetch all steps for this specific test case, ordered chronologically
      const steps = db.prepare(
        'SELECT * FROM DATA WHERE TEST_CASE_NAME = ? ORDER BY STEP_ORDER ASC'
      ).all(workflow.TEST_CASE_NAME) as StepRow[];

      // In-memory state store for this specific scenario.
      // Used to pass data (like auth tokens or generated IDs) from one step to the next.
      const testState: Record<string, any> = {};

      for (const step of steps) {
        await allure.step(`Step ${step.STEP_ORDER}: ${step.TITLE}`, async (ctx) => {
          await ctx.parameter('Expected status', String(step.EXPECTED_STATUS));
          // --- Phase 1: Variable Hydration ---

          let dynamicEndpoint = step.PATH;
          let dynamicPayload = step.PAYLOAD;

          // Iterate over current state to replace any {{variableName}} templates in the path or payload
          // 1. Process testState variables across endpoint and payload
          for (const [key, value] of Object.entries(testState) as [string, any][]) {
            const k = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

            dynamicEndpoint = dynamicEndpoint.replace(
              new RegExp(`\\{\\{${k}\\}\\}`, 'g'),
              () => String(value ?? '')
            );

            if (dynamicPayload) {
              // a) bare placeholder (": {{key}}") -> integer, or raw JSON for arrays/objects
              dynamicPayload = dynamicPayload.replace(
                new RegExp(`(:\\s*)\\{\\{${k}\\}\\}`, 'g'),
                (_m, prefix) =>
                  prefix + (value !== null && typeof value === 'object'
                    ? JSON.stringify(value)
                    : toJsonInteger(value))
              );

              // b) quoted / embedded placeholder ("{{key}}") -> escaped string, zeros kept
              dynamicPayload = dynamicPayload.replace(
                new RegExp(`\\{\\{${k}\\}\\}`, 'g'),
                () => JSON.stringify(String(value ?? '')).slice(1, -1)
              );
            }
          }

          const sequenceNumber = getNextSequence();

          // 2. Handle DB Sequence once outside the loop
          if (dynamicPayload && dynamicPayload.includes('{{sequence}}')) {
            const uniqueSequence = db.prepare('SELECT SEQUENCE FROM UTILS').get() as { SEQUENCE?: string | number };
            const seqValue = uniqueSequence?.SEQUENCE ?? 0;

            dynamicPayload = dynamicPayload.replace(/{{sequence}}/g, String(seqValue));
            db.prepare('UPDATE UTILS SET SEQUENCE = SEQUENCE + 1').run();
          }

          // Header Construction
          const headers = getSignedHeadersForStep(step.TYPE, dynamicEndpoint, dynamicPayload);

          // Fix potential port/host syntax malformations
          const finalUrl = resolveFetchEndpoint(dynamicEndpoint, baseURL);

          // --- Phase 2: Request Execution ---

          // Safely parse payload back to JSON object
          let requestData;
          try {
            requestData = dynamicPayload ? JSON.parse(dynamicPayload) : undefined;
          } catch (e: any) {
            throw new Error(`Invalid JSON payload for "${step.TITLE}": ${e.message}\n${dynamicPayload}`);
          }
          const uniqueSequenceHeader = db.prepare('SELECT SEQUENCE FROM UTILS').get() as { SEQUENCE?: string };

          // 2. Format request payload with JSON stringified data, or switch to ContentType.TEXT
          const requestPayload = {
            type: step.TYPE,
            data: requestData,
            sequence: uniqueSequenceHeader.SEQUENCE
          };

          // Execute the HTTP call with retry logic for transient timeouts
          let response;
          let attempt = 1;
          const maxRetries = 1;

          while (attempt <= maxRetries) {
            try {
              response = await api.call(step.TYPE, finalUrl, {
                timeout: 50000, // Increased timeout to 50s for slow server responses
                data: requestData,
                headers: {
                  ...headers,
                  'X-Btn-Key': process.env.API_KEY || '',
                  'Btn-Reference-Number': `B0250${sequenceNumber}`,
                  'Btn-User-Id': 'BTN0010042',
                  'Btn-Terminal-Id': 'PCDIMAS',
                  'Btn-Terminal-Ip': '10.99.17.134'
                }
              });
              break; // Break loop if successful
            } catch (err: any) {
              if (attempt === maxRetries) throw err;
              console.warn(`Attempt ${attempt} failed for ${finalUrl}: ${err.message}. Retrying...`);
              await new Promise((res) => setTimeout(res, 2000 * attempt)); // Wait before retry
              attempt++;
            }
          }

          let responseBody;
          try {
            responseBody = await response!.json();
          } catch (e) {
            responseBody = await response!.text();
          }

          const responseContent = JSON.stringify({
            status: response!.status(),
            headers: response!.headers(),
            body: responseBody
          }, null, 2);

          // Keep LOG_SEARCH in sync with the reference number used by this run,
          // so the log collector suite can search for it right away.
          const logSearchPath = cleanPathForSignature(dynamicEndpoint).split('?')[0];

          saveLogSearchRecord(buildLogSearchRecord({
            testCaseName: `${workflow.TEST_CASE_NAME} - ${step.STEP_ORDER}. ${step.TITLE}`,
            title: step.TITLE,
            urlPath: logSearchPath,
            headerReference: `B0250${sequenceNumber}`,
            bodyReference: findNestedValue(requestData, 'referenceNumber'),
            requestBody: requestData,
            timestamp: headers['x-timestamp'] || headers['X-Timestamp'],
            startEpochMs: Date.now(),
          }));

          db.prepare('UPDATE UTILS SET SEQUENCE = SEQUENCE + 1').run(); // Increment sequence for next use

          //console.log(`Step: ${step.TITLE } | Endpoint: ${finalUrl} | Status: ${response.status()} | Request Body: ${dynamicPayload || 'N/A'} | Response Body: ${await response.text()}`);

          // Base Assertion: Verify the HTTP status code matches the expected outcome from the DB
          expect(response!.status()).toBe(step.EXPECTED_STATUS);

          // --- Phase 3: Schema Validation ---

          if (step.EXPECTED_SCHEMA) {
            // Convert the stringified expected schema from the DB into an active validation schema (e.g., Zod)
            const InferredSchema = generateDynamicSchema(JSON.parse(step.EXPECTED_SCHEMA));

            // Parse response body if request succeeded, otherwise validate an empty object
            const validationResult = InferredSchema.safeParse(await response!.json());

            // Assert schema validity. If it fails, Playwright will log validationResult.error?.message
            expect(validationResult.success, validationResult.error?.message).toBe(true);
          }
          // --- Phase 4: State Extraction ---

          // If the database tells us to extract values from this response for future steps
          if (step.EXTRACT_KEY) {
            const body = await response!.json();
            const rules = JSON.parse(step.EXTRACT_KEY);

            for (const [stateKey, responsePath] of Object.entries(rules)) {
              let sourceData = body;
              let path = responsePath as string;

              // Direct extraction from request payload
              if (path.startsWith('req.') || path.startsWith('request.')) {
                sourceData = requestData; // Pass the request body object here
                path = path.replace(/^(req|request)\./, '');
              } else if (path.startsWith('res.') || path.startsWith('response.')) {
                path = path.replace(/^(res|response)\./, '');
              }

              const extractedValue = getNestedValue(sourceData, path);
              testState[stateKey] = extractedValue;
            }
          }
        });
      }

      if (!uiSelection) {
        db.prepare("UPDATE DATA SET IS_EXECUTED = '0' WHERE TEST_CASE_NAME = ? AND IS_EXECUTED = '1'").run(workflow.TEST_CASE_NAME);
      }
    });
  }
});