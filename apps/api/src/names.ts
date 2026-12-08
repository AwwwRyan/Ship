// Subdomain labels (SPEC 6, design doc section 6). Repo URL and branch rules come in M6.
import { randomInt } from 'node:crypto';
import {
  BLOCKED_WORDS,
  FALLBACK_PROJECT_NAME,
  ID_ALPHABET,
  ID_LENGTH,
  LABEL_MAX_CHARS,
  LABEL_PATTERN,
  PROJECT_MAX_CHARS,
  RESERVED_NAMES,
} from '@ship/shared';

export const ID_PATTERN = new RegExp(`^[${ID_ALPHABET}]{${ID_LENGTH}}$`);

/** SPEC 6 cleaning. Anything outside a-z0-9 (unicode included) becomes `-`. */
export function cleanProject(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, PROJECT_MAX_CHARS)
    .replace(/-+$/, '');
  return cleaned || FALLBACK_PROJECT_NAME;
}

/** A brand word anywhere in the text, also with hyphens removed (`pay-pal`). */
export function isBlocked(text: string): boolean {
  const joined = text.replace(/-/g, '');
  return BLOCKED_WORDS.some((w) => text.includes(w) || joined.includes(w));
}

/**
 * The project part of a label, or null when the name isn't allowed.
 * `fallback` (repo and GitHub sources, Q2) turns a refused name into `site`.
 */
export function projectName(raw: string, fallback: boolean): string | null {
  const project = cleanProject(raw);
  if (!RESERVED_NAMES.includes(project) && !isBlocked(project)) return project;
  return fallback ? FALLBACK_PROJECT_NAME : null;
}

export function newId(): string {
  let id = '';
  for (let i = 0; i < ID_LENGTH; i++) id += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
  return id;
}

export function isValidLabel(label: string): boolean {
  return label.length <= LABEL_MAX_CHARS && LABEL_PATTERN.test(label);
}

/**
 * A fresh id and its label. `claim(id)` returns false when the id is taken.
 * Ids that would put a brand word in the label (`site-awsx`) are skipped.
 */
export function newLabel(
  project: string,
  claim: (id: string) => boolean,
): { id: string; label: string } {
  for (;;) {
    const id = newId();
    const label = `${project}-${id}`;
    if (!isValidLabel(label)) throw new Error(`bad label ${label}`);
    if (!isBlocked(label) && claim(id)) return { id, label };
  }
}
