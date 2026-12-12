import { FINAL_HOUR_MS, type PublicDeployment, type SourceType } from '@ship/shared';
import { goTo } from './Header';
import { Countdown } from './Countdown';
import { Stamp } from './Stamp';
import './Ticket.css';

const SOURCE: Record<SourceType, string> = { repo: 'Repo URL', github: 'GitHub', zip: 'Zip' };
const STEP: Record<string, string> = {
  queued: 'queued',
  fetching: 'fetching',
  installing: 'installing',
  building: 'building',
  publishing: 'publishing',
};
const ENDED = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The compact manifest label for lists (DESIGN 6, frame E). The name links to /d/<id>. */
export function Ticket({
  deployment: d,
  cargo,
  clockOffset,
  now,
  onScuttle,
}: {
  deployment: PublicDeployment;
  cargo: string;
  clockOffset: number;
  now: number;
  /** Only where this browser holds the manage token (SPEC 8.4). */
  onScuttle?: () => void;
}) {
  const running = d.status in STEP;
  // Still served: live, or redeploying while the old version stays up.
  const serving = d.liveAt !== null && d.endedAt === null;
  const finalHour = serving && !!d.expiresAt && d.expiresAt - (now + clockOffset) < FINAL_HOUR_MS;

  let field: string;
  let value;
  if (serving && d.expiresAt) {
    field = 'Departs in';
    value = <Countdown expiresAt={d.expiresAt} clockOffset={clockOffset} />;
  } else if (running) {
    field = 'Status';
    value = STEP[d.status];
  } else if (d.status === 'failed') {
    field = 'Failed at';
    value = d.error?.step ?? 'start';
  } else {
    field = 'Ended';
    value = d.endedAt ? ENDED.format(d.endedAt) : '';
  }

  return (
    <article className="ticket" data-active={running || undefined} data-final={finalHour || undefined}>
      <header className="ticket__strip caps">
        <span>SHP · {d.id.toUpperCase()}</span>
        <span>{SOURCE[d.sourceType]}</span>
      </header>
      <div className="ticket__body">
        <h3 className="ticket__name">
          <a href={`/d/${d.id}`} onClick={goTo(`/d/${d.id}`)}>
            {d.label}
          </a>
        </h3>
        <p className="ticket__meta">
          {cargo} · {d.origin}
        </p>
      </div>
      <div className="ticket__foot">
        <div className="ticket__field">
          <span className="caps">{field}</span>
          <span className="ticket__value">{value}</span>
        </div>
        <Stamp status={d.status} queuePosition={d.queuePosition} finalHour={finalHour} />
      </div>
      {onScuttle && (
        <button className="ticket__scuttle" type="button" onClick={onScuttle} aria-label={`Scuttle ${d.label}`}>
          Scuttle
        </button>
      )}
    </article>
  );
}
