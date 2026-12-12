import type { MouseEvent } from 'react';
import { ApiRefusal } from '../api';
import { navigate } from '../router';
import { Countdown } from './Countdown';
import './Notice.css';

/** A refusal from the API in its SPEC wording; the live limit links to the person's sites (CUJ 4). */
export function Notice({ error }: { error: ApiRefusal }) {
  const sites =
    error.code === 'LIVE_LIMIT' && Array.isArray(error.details?.deployments)
      ? (error.details.deployments as { id: string; label: string }[])
      : [];
  const open = (event: MouseEvent, id: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    navigate(`/d/${id}`);
  };
  // SPEC 5: the full refusal says how long until the next site departs.
  const nextAt = error.code === 'GLOBAL_CAP' ? error.details?.nextExpiryAt : undefined;
  return (
    <div className="notice" role="alert">
      <p>{error.message}</p>
      {typeof nextAt === 'number' && <p>Next departure in <Countdown expiresAt={nextAt} />.</p>}
      {sites.length > 0 && (
        <ul className="notice__sites">
          {sites.map((site) => (
            <li key={site.id}>
              <a href={`/d/${site.id}`} onClick={(e) => open(e, site.id)}>
                {site.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
