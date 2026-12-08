import type { ReactNode } from 'react';
import type { Status } from '@ship/shared';
import { Barcode } from './Barcode';
import { Stamp } from './Stamp';
import './ManifestLabel.css';

export interface ManifestLabelProps {
  id: string;
  /** Subdomain label, e.g. ship-demo-x7k2 */
  label: string;
  sitesDomain: string;
  origin: string;
  branch: string;
  cargo: string;
  build: string;
  status: Status;
  /** The countdown, or null before the site is live. */
  departs: ReactNode;
  /** The landing's sample: says EXAMPLE instead of the id, and is labelled as such for screen readers. */
  example?: boolean;
}

export function ManifestLabel(props: ManifestLabelProps) {
  const {
    id,
    label,
    sitesDomain,
    origin,
    branch,
    cargo,
    build,
    status,
    departs,
    example,
  } = props;

  return (
    <article
      className="manifest"
      aria-label={
        example ? 'Example shipping manifest' : `Shipping manifest ${id}`
      }
    >
      <header className="manifest__strip caps">
        <span>Shipping manifest</span>
        <span>{example ? 'Example' : id.toUpperCase()}</span>
      </header>
      <dl className="manifest__fields">
        <div className="manifest__field manifest__field--wide">
          <dt className="caps">Destination</dt>
          <dd>
            <span className="manifest__destination">{label}</span>
            <span className="manifest__domain">.{sitesDomain}</span>
          </dd>
        </div>
        <div className="manifest__field">
          <dt className="caps">Origin</dt>
          <dd className="manifest__value">{origin}</dd>
        </div>
        <div className="manifest__field">
          <dt className="caps">Branch</dt>
          <dd className="manifest__value">{branch}</dd>
        </div>
        <div className="manifest__field">
          <dt className="caps">Cargo</dt>
          <dd className="manifest__value">{cargo}</dd>
        </div>
        <div className="manifest__field">
          <dt className="caps">Build</dt>
          <dd className="manifest__value">{build}</dd>
        </div>
        <div className="manifest__field manifest__field--wide">
          <dt className="caps">Departs in</dt>
          <dd className="manifest__departs-row">
            <span className="manifest__countdown">{departs ?? '--:--:--'}</span>
            <Stamp status={status} />
          </dd>
        </div>
      </dl>
      <div className="manifest__barcode">
        <Barcode id={id} />
      </div>
    </article>
  );
}
