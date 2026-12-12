// Screenshots go to docs/screenshots/ only under `npm run screenshots` (the `screenshots` project);
// `npm run test:e2e` runs the same tests and layout checks without writing any file.
import { join } from 'node:path';
import { test } from '@playwright/test';

const DOCS = join(import.meta.dirname, '../../../docs/screenshots');

// A run writes every screenshot into the current milestone's folder; older folders stay as history.
const MILESTONE = 'm9';

/** Where to write `<milestone>/<name>.png`, or undefined in a normal test run. */
export function shotPath(name: string): string | undefined {
  return test.info().project.name === 'screenshots' ? join(DOCS, MILESTONE, `${name}.png`) : undefined;
}
