// Manage tokens (SPEC 10): id → token in localStorage. Storage can throw (private modes, the
// sandbox); then the token is simply not kept and Scuttle isn't offered.
const KEY = 'ship.tokens';

function read(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function getToken(id: string): string | null {
  return read()[id] ?? null;
}

export function saveToken(id: string, token: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [id]: token }));
  } catch {
    // no storage: no scuttle
  }
}
