import { describe, expect, it } from 'vitest';
import { parseRepoUrl } from './repo.js';

describe('parseRepoUrl', () => {
  it.each([
    ['github.com/AwwwRyan/ship-demo', 'AwwwRyan', 'ship-demo', null],
    ['https://github.com/AwwwRyan/ship-demo', 'AwwwRyan', 'ship-demo', null],
    ['http://github.com/a/b.git', 'a', 'b', null],
    ['github.com/a/b/', 'a', 'b', null],
    ['  github.com/a/b.js  ', 'a', 'b.js', null],
    ['github.com/a/b/tree/main', 'a', 'b', 'main'],
    ['https://github.com/a/b/tree/feature/x', 'a', 'b', 'feature/x'],
    ['www.github.com/a/b', 'a', 'b', null],
    ['github.com/a/b.git/', 'a', 'b', null],
    ['github.com/a/b/tree/main/', 'a', 'b', 'main'],
  ])('accepts %s', (url, owner, repo, branch) => {
    expect(parseRepoUrl(url)).toEqual({ owner, repo, branch });
  });

  it.each([
    'gitlab.com/a/b',
    'github.com/a',
    'github.com/a/b/c',
    'github.com/a/b/issues',
    'github.com.evil.dev/a/b',
    'ftp://github.com/a/b',
    'github.com/-a/b',
    'github.com/a/..',
    'github.com/a/b/tree/',
    'github.com/a/b?tab=readme',
    'github.com/a/b#readme',
    '',
  ])('refuses %s', (url) => {
    expect(parseRepoUrl(url)).toBeNull();
  });
});
