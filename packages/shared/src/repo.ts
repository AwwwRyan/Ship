// Repo URL forms from SPEC 3.1: github.com/<owner>/<repo>, with or without https://, .git or a
// trailing slash, or …/tree/<branch>. The web form checks the format; the API (M6) checks it again.
const REPO_URL =
  /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/tree\/([^\s?#]+?))?\/?$/;

export interface RepoRef {
  owner: string;
  repo: string;
  branch: string | null;
}

export function parseRepoUrl(input: string): RepoRef | null {
  const m = REPO_URL.exec(input.trim());
  if (!m || m[2] === '.' || m[2] === '..') return null;
  return { owner: m[1]!, repo: m[2]!, branch: m[3] ?? null };
}
