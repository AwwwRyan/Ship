// One deployment, live: GET for the first paint and not-found, then the SSE stream (design doc 12).
import { useEffect, useState } from 'react';
import type { LineEvent, PublicDeployment, StatusEvent } from '@ship/shared';
import { ApiRefusal, getDeployment } from '../api';

export interface DeploymentState {
  deployment: (PublicDeployment & { waiting?: 'memory' }) | null;
  lines: LineEvent[];
  /** serverNow − Date.now() from the last status, for the countdown. */
  clockOffset: number;
  notFound: boolean;
  /** The stream is open, or finished; false while reconnecting. */
  connected: boolean;
}

export interface UseDeployment extends DeploymentState {
  /** Replace the deployment after an action (scuttle) once the stream has closed. */
  update: (deployment: PublicDeployment) => void;
  /** Open the stream again: a redeploy started after it closed on LIVE. */
  reconnect: () => void;
}

const RECONNECT_MS = 3000;

/** Mount it under a `key` of the id, so a new id starts from empty state. */
export function useDeployment(id: string): UseDeployment {
  const [state, setState] = useState<DeploymentState>({
    deployment: null,
    lines: [],
    clockOffset: 0,
    notFound: false,
    connected: false,
  });
  const [run, setRun] = useState(0);

  useEffect(() => {
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const open = () => {
      if (stopped) return;
      // A new EventSource has no Last-Event-ID, so it replays the whole log: start lines over.
      let fresh = true;
      source = new EventSource(`/api/deployments/${id}/events`);
      const take = <T>(e: Event) => JSON.parse((e as MessageEvent<string>).data) as T;
      source.addEventListener('open', () => setState((s) => ({ ...s, connected: true })));
      source.addEventListener('line', (e) => {
        const line = take<LineEvent>(e);
        // Read the flag here, not in the updater: React runs updaters later (and twice in dev).
        const restart = fresh;
        fresh = false;
        setState((s) => {
          const lines = restart ? [] : s.lines;
          return (lines.at(-1)?.seq ?? 0) >= line.seq ? { ...s, lines } : { ...s, lines: [...lines, line] };
        });
      });
      source.addEventListener('reset', () => setState((s) => ({ ...s, lines: [] })));
      source.addEventListener('status', (e) => {
        const { serverNow, ...deployment } = take<StatusEvent>(e);
        const restart = fresh;
        fresh = false;
        setState((s) => ({ ...s, lines: restart ? [] : s.lines, deployment, clockOffset: serverNow - Date.now() }));
      });
      // Nothing more will come; without close() the browser would reconnect when the server ends it.
      source.addEventListener('done', () => source?.close());
      source.addEventListener('error', () => {
        // The browser retries dropped connections itself; an HTTP error closes it for good.
        if (source?.readyState !== EventSource.CLOSED) return setState((s) => ({ ...s, connected: false }));
        setState((s) => ({ ...s, connected: false }));
        retry = setTimeout(open, RECONNECT_MS);
      });
    };

    // Until the first read succeeds, retry the read itself: the stream can't say "not found".
    const load = () =>
      getDeployment(id)
        .then((deployment) => {
          if (stopped) return;
          setState((s) => ({ ...s, deployment: run ? deployment : (s.deployment ?? deployment) }));
          open();
        })
        .catch((err: unknown) => {
          if (stopped) return;
          if (err instanceof ApiRefusal && err.code === 'NOT_FOUND') setState((s) => ({ ...s, notFound: true }));
          else retry = setTimeout(load, RECONNECT_MS);
        });
    void load();

    return () => {
      stopped = true;
      clearTimeout(retry);
      source?.close();
    };
  }, [id, run]);

  return {
    ...state,
    update: (deployment) => setState((s) => ({ ...s, deployment })),
    reconnect: () => setRun((n) => n + 1),
  };
}
