// Response shapes (design doc section 8).
import type { ErrorCode } from './errors.js';
import type { Status, Step } from './status.js';

export type SourceType = 'repo' | 'github' | 'zip';
/** `next` is only recorded on a refused build (Next.js isn't supported). */
export type Framework = 'static' | 'vite' | 'cra' | 'next';

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}

export interface PublicDeployment {
  id: string;
  label: string;
  url: string;
  sourceType: SourceType;
  /** `owner/repo` or the zip name */
  origin: string;
  branch: string | null;
  root: string;
  framework: Framework | null;
  status: Status;
  step: Step | null;
  queuePosition: number | null;
  /** Set on failure; on a live site it means the last redeploy failed. */
  error: { code: ErrorCode; message: string; step: Step | null } | null;
  createdAt: number;
  liveAt: number | null;
  expiresAt: number | null;
  endedAt: number | null;
}

/** POST /api/deployments (JSON). GitHub-connected sources (`type: 'github'`) come in M7. */
export interface CreateDeploymentRequest {
  source: { type: 'repo'; url: string; branch?: string; root?: string };
}

export interface CreateDeploymentResponse {
  id: string;
  label: string;
  manageToken: string;
  status: Status;
}

export interface StatusResponse {
  paused: boolean;
  queueLength: number;
  liveCount: number;
  liveCap: number;
  totalShipped: number;
  serverNow: number;
}

export interface MeResponse {
  identity: { type: 'anonymous' } | { type: 'github'; login: string };
  liveCount: number;
  liveLimit: number;
  attemptsLeft: number;
  attemptsResetAt: number | null;
  /** Live, plus ended in the last 7 days */
  deployments: PublicDeployment[];
  serverNow: number;
}

// Server-Sent Events on GET /api/deployments/:id/events
export interface LineEvent {
  seq: number;
  at: number;
  step: Step;
  text: string;
}
export type StatusEvent = PublicDeployment & {
  serverNow: number;
  waiting?: 'memory';
};
export type ResetEvent = Record<string, never>;
export interface DoneEvent {
  status: Status;
}
