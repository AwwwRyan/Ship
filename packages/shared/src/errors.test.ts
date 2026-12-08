import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ERRORS, message } from './errors.js';

const spec = readFileSync(
  new URL('../../../docs/SPEC.md', import.meta.url),
  'utf8',
);

// Quoted copy in the SPEC sections that define user-facing errors.
function quotes(section: string): string[] {
  const start = spec.indexOf(`\n## ${section}.`);
  const end = spec.indexOf('\n## ', start + 1);
  const text = spec.slice(start, end === -1 ? undefined : end);
  return [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
}

// Quoted strings in those sections that are headings, labels or references, not messages.
const NOT_ERRORS = new Set([
  'person',
  'Queue full',
  'Waiting for memory',
  'Last redeploy failed at <step>',
]);

const specMessages = new Set(
  ['4', '5', '6', '12']
    .flatMap(quotes)
    .filter((q) => !NOT_ERRORS.has(q))
    // Quotes wrap across lines; SPEC writes placeholders as `<name>`, sometimes in backticks.
    .map((q) =>
      q
        .replace(/\s+/g, ' ')
        .replace(/`/g, '')
        .replace(/<(\w+)>/g, '{$1}'),
    ),
);
const ourMessages = new Set(
  Object.values(ERRORS).map((e) => e.message as string),
);

describe('error messages', () => {
  it('found the SPEC copy', () => {
    expect(specMessages.size).toBeGreaterThan(25);
  });

  it('every SPEC message exists word for word', () => {
    expect([...specMessages].filter((m) => !ourMessages.has(m))).toEqual([]);
  });

  it('every message is in SPEC word for word', () => {
    expect([...ourMessages].filter((m) => !specMessages.has(m))).toEqual([]);
  });

  it('fills placeholders', () => {
    expect(message('BUILD_FAILED', { step: 'build' })).toBe(
      'The build failed at build. The log shows the last error.',
    );
    expect(message('PAUSED')).toBe(ERRORS.PAUSED.message);
  });

  it('throws when a placeholder is missing', () => {
    expect(() => message('BRANCH_NOT_FOUND')).toThrow('{branch}');
  });
});
