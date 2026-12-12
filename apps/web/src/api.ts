// Calls to the Ship API. Refusals come back as ApiRefusal with the SPEC copy from the server.
import {
  message,
  type CreateDeploymentRequest,
  type CreateDeploymentResponse,
  type ErrorBody,
  type GitHubReposResponse,
  type MeResponse,
  type PublicDeployment,
  type StatusResponse,
} from '@ship/shared';

export class ApiRefusal extends Error {
  constructor(
    readonly code: ErrorBody['error']['code'] | 'NETWORK',
    text: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(text);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiRefusal('NETWORK', "Ship can't be reached right now. Check your connection and try again.");
  }
  const body: unknown = await res.json().catch(() => null);
  if (res.ok) return body as T;
  const error = (body as ErrorBody | null)?.error;
  // Fastify's own 404 body has `error: "Not Found"`, a string, not an ErrorBody.
  if (error && typeof error === 'object') throw new ApiRefusal(error.code, error.message, error.details);
  if (res.status === 404) throw new ApiRefusal('NOT_FOUND', message('NOT_FOUND'));
  if (res.status === 429) throw new ApiRefusal('RATE_LIMITED', message('RATE_LIMITED'));
  throw new ApiRefusal('NETWORK', "Ship can't be reached right now. Check your connection and try again.");
}

/** The name goes before the file (SPEC 3.3). */
export function uploadZip(name: string, file: File) {
  const form = new FormData();
  form.append('name', name);
  form.append('file', file);
  return call<CreateDeploymentResponse>('/api/deployments/upload', { method: 'POST', body: form });
}

export const deployRepo = (source: CreateDeploymentRequest['source']) =>
  call<CreateDeploymentResponse>('/api/deployments', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source } satisfies CreateDeploymentRequest),
  });

export const getDeployment = (id: string) => call<PublicDeployment>(`/api/deployments/${id}`);

export const scuttle = (id: string, token: string) =>
  call<PublicDeployment>(`/api/deployments/${id}`, { method: 'DELETE', headers: { 'x-manage-token': token } });

/** Rebuilds a live repo shipment in place (section 4.1). */
export const redeploy = (id: string, token: string) =>
  call<PublicDeployment>(`/api/deployments/${id}/redeploy`, { method: 'POST', headers: { 'x-manage-token': token } });

export const getStatus = () => call<StatusResponse>('/api/status');
// Callers that mount together (the header and My deployments) share one request.
let meInFlight: Promise<MeResponse> | null = null;
export const getMe = () => (meInFlight ??= call<MeResponse>('/api/me').finally(() => (meInFlight = null)));

/** The connected account's repos; 'signed-out' without a session, 'off' when the server has no OAuth app (404). */
export async function getGitHubRepos(): Promise<GitHubReposResponse | 'signed-out' | 'off'> {
  try {
    return await call<GitHubReposResponse>('/api/github/repos');
  } catch (err) {
    if (err instanceof ApiRefusal && err.code === 'NOT_CONNECTED') return 'signed-out';
    if (err instanceof ApiRefusal && err.code === 'NOT_FOUND') return 'off';
    throw err;
  }
}

export const logout = () => call<null>('/api/auth/logout', { method: 'POST' });
