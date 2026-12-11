import { describe, expect, it } from 'vitest';
import { RESERVED_NAMES } from '@ship/shared';
import {
  cleanProject,
  ID_PATTERN,
  isBlocked,
  isValidBranch,
  isValidLabel,
  newId,
  newLabel,
  normalizeRoot,
  projectName,
} from './names.js';

describe('cleanProject', () => {
  it('lowercases and turns runs of other characters into one hyphen', () => {
    expect(cleanProject('My Cool_Site!!v2')).toBe('my-cool-site-v2');
    expect(cleanProject('a--b')).toBe('a-b');
  });

  it('trims hyphens from both ends', () => {
    expect(cleanProject('--site--')).toBe('site');
    expect(cleanProject('  portfolio.zip ')).toBe('portfolio-zip');
  });

  it('falls back to site when nothing is left', () => {
    expect(cleanProject('')).toBe('site');
    expect(cleanProject('---')).toBe('site');
    expect(cleanProject('日本語')).toBe('site');
  });

  it('removes unicode, so look-alike letters never reach a label', () => {
    expect(cleanProject('pаypal')).toBe('p-ypal'); // Cyrillic а
    expect(cleanProject('café')).toBe('caf');
  });

  it('cuts to 40 characters without a trailing hyphen', () => {
    expect(cleanProject('a'.repeat(60))).toHaveLength(40);
    expect(cleanProject('a'.repeat(39) + '-bcd')).toBe('a'.repeat(39));
  });
});

describe('projectName', () => {
  it('refuses reserved names for zips', () => {
    for (const name of RESERVED_NAMES) expect(projectName(name, false)).toBeNull();
    expect(projectName('API', false)).toBeNull();
  });

  it('allows reserved words inside a longer name', () => {
    expect(projectName('my-docs', false)).toBe('my-docs');
  });

  it('refuses brand words anywhere, also split by hyphens', () => {
    expect(projectName('paypal-login', false)).toBeNull();
    expect(projectName('my-google-clone', false)).toBeNull();
    expect(projectName('Pay Pal', false)).toBeNull();
    expect(projectName('pay--pal', false)).toBeNull();
  });

  it('falls back to site for repo sources (Q2)', () => {
    expect(projectName('paypal-login', true)).toBe('site');
    expect(projectName('admin', true)).toBe('site');
    expect(projectName('blog', true)).toBe('blog');
  });
});

describe('labels', () => {
  it('makes ids from the SPEC alphabet only', () => {
    for (let i = 0; i < 200; i++) {
      const id = newId();
      expect(id).toMatch(ID_PATTERN);
      expect(id).not.toMatch(/[01ilo]/);
    }
  });

  it('keeps the longest label within 63 characters and the pattern', () => {
    const { label } = newLabel(cleanProject('x'.repeat(100)), () => true);
    expect(label.length).toBeLessThanOrEqual(63);
    expect(isValidLabel(label)).toBe(true);
  });

  it('rejects labels that break the rules', () => {
    expect(isValidLabel('-a')).toBe(false);
    expect(isValidLabel('a-')).toBe(false);
    expect(isValidLabel('A')).toBe(false);
    expect(isValidLabel('a'.repeat(64))).toBe(false);
  });

  it('retries an id that is taken', () => {
    const seen: string[] = [];
    const { id } = newLabel('site', (candidate) => {
      seen.push(candidate);
      return seen.length > 2;
    });
    expect(seen).toHaveLength(3);
    expect(id).toBe(seen[2]);
  });

  it('never returns a label with a brand word made by the id', () => {
    // "aws" can only come from the id here.
    for (let i = 0; i < 2000; i++) {
      expect(isBlocked(newLabel('a', () => true).label)).toBe(false);
    }
  });
});

describe('isValidBranch', () => {
  it.each(['main', 'feature/x', 'v1.2.3', 'release-2026_12', 'a'.repeat(255)])('accepts %s', (b) => {
    expect(isValidBranch(b)).toBe(true);
  });

  it.each(['', 'a/../b', '..', '-rf', '/main', 'main/', 'a//b', 'x.lock', 'a%2fb', 'a?b', 'a b', 'a\\b', 'ü', 'a'.repeat(256)])(
    'refuses %s',
    (b) => {
      expect(isValidBranch(b)).toBe(false);
    },
  );
});

describe('normalizeRoot', () => {
  it.each([
    ['', '/'],
    ['/', '/'],
    ['site', '/site'],
    ['/site/', '/site'],
    ['./docs//v2', '/docs/v2'],
  ])('%s becomes %s', (raw, root) => {
    expect(normalizeRoot(raw)).toBe(root);
  });

  it.each(['..', '/../etc', 'a/../../b', 'a\\b', 'a\x00', 'a'.repeat(201)])('refuses %s', (raw) => {
    expect(normalizeRoot(raw)).toBeNull();
  });
});
