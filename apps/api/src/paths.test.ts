import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { insideBase } from './paths.js';

const base = join(process.cwd(), 'base');

describe('insideBase', () => {
  it('accepts the base and paths inside it', () => {
    expect(insideBase(base, '.')).toBe(true);
    expect(insideBase(base, 'a/b.html')).toBe(true);
    expect(insideBase(base, 'a/../b')).toBe(true);
  });

  it('accepts names that only start with two dots', () => {
    expect(insideBase(base, '..foo')).toBe(true);
    expect(insideBase(base, 'a/..b/c')).toBe(true);
  });

  it('refuses paths that leave the base', () => {
    expect(insideBase(base, '..')).toBe(false);
    expect(insideBase(base, '../x')).toBe(false);
    expect(insideBase(base, 'a/../../x')).toBe(false);
    expect(insideBase(base, base + '-sibling/x')).toBe(false);
  });

  it('refuses absolute paths elsewhere', () => {
    expect(insideBase(base, '/etc/passwd')).toBe(false);
  });

  it.runIf(process.platform === 'win32')('refuses Windows drive paths', () => {
    const other = base.startsWith('Z:') ? 'Y:' : 'Z:';
    expect(insideBase(base, `${other}\\x`)).toBe(false);
    expect(insideBase(base, `${other}x`)).toBe(false);
    expect(insideBase(base, '\\\\server\\share\\x')).toBe(false);
  });
});
