// Calls to the Ship API. Refusals come back as ApiRefusal with the SPEC copy from the server.
import {
  message,
  type CreateDeploymentRequest,
  type CreateDeploymentResponse,
  type ErrorBody,
  type PublicDeployment,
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
  if (error) throw new ApiRefusal(error.code, error.message, error.details);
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
