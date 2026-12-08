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

  return (
    <span
      className="stamp"
      data-tone={tone}
      style={{ rotate: `${finalHour ? -4 : TILT[status]}deg` }}
    >
      {text}
    </span>
  );
}
