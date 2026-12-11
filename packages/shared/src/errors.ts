// Error codes and their exact copy (SPEC 12, 4, 5, 6; design doc section 8).
// `status` is the HTTP status for admission refusals; pipeline-only errors have none.

export const ERRORS = {
  // Refused at admission
  BAD_ORIGIN: {
    status: 403,
    message: 'Ship only accepts this from its own page.',
  },
  RATE_LIMITED: {
    status: 429,
    message: 'Too many requests. Try again in a minute.',
  },
  PAUSED: {
    status: 503,
    message: 'Ship is paused for maintenance. Try again soon.',
  },
  GLOBAL_CAP: {
    status: 503,
    message: 'Ship is full right now. A spot opens when a site departs.',
  },
  QUEUE_FULL: {
    status: 503,
    message: 'Ship is busy. Try again in a few minutes.',
  },
  LIVE_LIMIT: {
    status: 429,
    message: 'You have 3 sites live. Scuttle one or wait for one to depart.',
  },
  ATTEMPT_LIMIT: {
    status: 429,
    message: "You've used your 10 builds for today. Try again in {time}.",
  },
  BUILD_IN_FLIGHT: {
    status: 429,
    message: 'You already have a build running. Wait for it to finish.',
  },
  NOT_CONNECTED: {
    status: 401,
    message: 'Connect GitHub to pick one of your repos.',
  },
  BAD_REPO_URL: {
    status: 400,
    message: "That doesn't look like a GitHub repo URL.",
  },
  REPO_NOT_FOUND: {
    status: 422,
    message: "Ship can't see this repo. It may be private or misspelled.",
  },
  BRANCH_NOT_FOUND: {
    status: 422,
    message: "There's no branch called {branch} in this repo.",
  },
  REPO_TOO_LARGE: {
    status: 422,
    message: 'This repo is bigger than 100 MB. Ship is for small static sites.',
  },
  NAME_NOT_ALLOWED: {
    status: 422,
    message: "That name isn't allowed. Try another.",
  },
  ZIP_TOO_LARGE: { status: 413, message: 'Zips can be up to 10 MB.' },
  ZIP_INVALID: { status: 422, message: "That file isn't a zip Ship can open." },
  NOT_FOUND: { status: 404, message: "There's no shipment with that id." },
  FORBIDDEN: { status: 403, message: "That isn't your shipment to change." },
  NOT_LIVE: { status: 409, message: 'Only a live site can be redeployed.' },
  REDEPLOY_ZIP: {
    status: 409,
    message:
      "Zip shipments can't be redeployed. Scuttle this one and ship the new zip.",
  },

  // Admission (zips) and pipeline (repos)
  TOO_MANY_FILES: {
    status: 422,
    message:
      'This project has more than 500 files. Ship is for small static sites.',
  },
  NODE_MODULES: {
    status: 422,
    message:
      'Remove node_modules and try again. Ship installs dependencies itself.',
  },

  // Pipeline only: stored on the deployment
  ROOT_NOT_FOUND: { message: "There's no {folder} folder in this repo." },
  UNSAFE_ARCHIVE: {
    message: "This repo contains links or paths Ship doesn't accept.",
  },
  UNSUPPORTED_NEXT: {
    message:
      "Next.js apps aren't supported yet. Ship hosts static sites: plain HTML, Vite or Create React App.",
  },
  UNSUPPORTED: {
    message:
      "Ship couldn't find a static site here. It needs an index.html, or a Vite or Create React App project.",
  },
  LOCKFILE_MISSING: {
    message:
      'Ship needs a package-lock.json to install dependencies. Run npm install, commit the lockfile and try again.',
  },
  LOCKFILE_SOURCE: {
    message:
      'The lockfile points at packages outside the npm registry. Ship only installs from npm.',
  },
  BUILD_FAILED: {
    message: 'The build failed at {step}. The log shows the last error.',
  },
  TIMEOUT: {
    message: 'The build took longer than 5 minutes, so Ship stopped it.',
  },
  OUTPUT_TOO_LARGE: { message: 'The built site is bigger than 20 MB.' },
  OUTPUT_TOO_MANY: { message: 'The built site has more than 200 files.' },
  OUTPUT_DISALLOWED: {
    message: "The build produced files Ship doesn't host ({ext}).",
  },
  NO_INDEX: { message: "The build didn't produce an index.html." },
  INTERRUPTED: { message: 'Ship restarted during this build. Try again.' },
  LOW_MEMORY: {
    message: 'Ship was too low on memory to start this build. Try again in a few minutes.',
  },
} as const satisfies Record<string, { status?: number; message: string }>;

export type ErrorCode = keyof typeof ERRORS;

/** The message for `code`, with each `{name}` replaced from `vars`. */
export function message(
  code: ErrorCode,
  vars: Record<string, string> = {},
): string {
  return ERRORS[code].message.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = vars[name];
    if (value === undefined)
      throw new Error(`message(${code}) needs {${name}}`);
    return value;
  });
}
