import fs from 'fs';
import path from 'path';

export interface SelectionItem {
  index: number;
  type: 'api' | 'log';
  id: string | number;
  name: string;
}

export interface RunSelection {
  runId: string;
  items: SelectionItem[];
}

/**
 * Reads the manifest written by the UI run manager. When TEST_RUN_SELECTION_FILE
 * is set the manifest is authoritative: an unreadable manifest throws instead
 * of falling back to the normal enabled-row selection.
 */
export function readRunSelection(): RunSelection | null {
  const file = process.env.TEST_RUN_SELECTION_FILE;
  if (!file) return null;

  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as RunSelection;
  if (!parsed || !Array.isArray(parsed.items)) {
    throw new Error(`Invalid UI run selection manifest: ${file}`);
  }
  return parsed;
}

/** Adds the internal item marker only when a file is run from the UI. */
export function uiTitleSuffix(index: number | null | undefined): string {
  return index === null || index === undefined ? '' : ` [ui:${index}]`;
}

/** Database path used by the specs; updatable so UI tests can use a temp DB. */
export function getTestDataDbPath(): string {
  return process.env.TESTDATA_DB_PATH
    ? path.resolve(process.env.TESTDATA_DB_PATH)
    : path.resolve('db/TESTDATA.db');
}
