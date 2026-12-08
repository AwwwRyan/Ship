export const STATUSES = [
  'queued',
  'fetching',
  'installing',
  'building',
  'publishing',
  'live',
  'failed',
  'departed',
  'scuttled',
] as const;
export type Status = (typeof STATUSES)[number];

// Pipeline step names, used in status, log lines and errors.
export const STEPS = [
  'fetch',
  'detect',
  'install',
  'build',
  'validate',
  'badge',
  'publish',
  'cleanup',
] as const;
export type Step = (typeof STEPS)[number];

// QUEUED gets " · #n" and LIVE becomes FINAL HOUR under 1 h left; both added where shown.
export const STAMPS: Record<Status, string> = {
  queued: 'QUEUED',
  fetching: 'LOADING',
  installing: 'LOADING',
  building: 'LOADING',
  publishing: 'LOADING',
  live: 'LIVE',
  failed: 'FAILED',
  departed: 'DEPARTED',
  scuttled: 'SCUTTLED',
};
