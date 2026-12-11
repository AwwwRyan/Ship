import { useEffect, useRef, type CSSProperties } from 'react';
import { STAMPS, type Status } from '@ship/shared';
import './Stamp.css';

// Fixed tilt per state (DESIGN 6): the same status always lands at the same angle.
const TILT: Record<Status, number> = {
  queued: -3,
  fetching: 2,
  installing: 2,
  building: 2,
  publishing: 2,
  live: -6,
  failed: 4,
  departed: -5,
  scuttled: 5,
};

export function Stamp({
  status,
  queuePosition,
  finalHour = false,
}: {
  status: Status;
  queuePosition?: number | null;
  finalHour?: boolean;
}) {
  let text = STAMPS[status];
  if (status === 'queued' && queuePosition) text += ` · #${queuePosition}`;
  if (status === 'live' && finalHour) text = 'FINAL HOUR';
  const tone = status === 'live' ? 'signal' : 'ink';

  // Thunk only when the word changes in front of the reader, never on first paint (DESIGN 7).
  const shown = useRef(text);
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (shown.current === text || !el.current) return;
    shown.current = text;
    el.current.removeAttribute('data-thunk');
    void el.current.offsetWidth; // restart the keyframes for each new word
    el.current.setAttribute('data-thunk', '');
  }, [text]);

  return (
    <span
      ref={el}
      className="stamp"
      data-tone={tone}
      style={{ '--tilt': `${finalHour ? -4 : TILT[status]}deg` } as CSSProperties}
    >
      {text}
    </span>
  );
}
