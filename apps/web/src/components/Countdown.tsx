import { useEffect, useState } from 'react';

const pad = (n: number) => String(n).padStart(2, '0');

/** HH:MM:SS, never negative. */
export function formatHms(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

type Props =
  /** A fixed value that never ticks (the example label under reduced motion). */
  | { frozenMs: number }
  /** `clockOffset` = serverNow − Date.now() from the last response, so a wrong browser clock doesn't skew it. */
  | { expiresAt: number; clockOffset?: number };

export function Countdown(props: Props) {
  const frozen = 'frozenMs' in props;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (frozen) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [frozen]);

  const ms = frozen
    ? props.frozenMs
    : props.expiresAt - (now + (props.clockOffset ?? 0));
  return <span className="countdown">{formatHms(ms)}</span>;
}
