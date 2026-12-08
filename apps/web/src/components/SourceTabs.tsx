import { useRef, type KeyboardEvent } from 'react';
import './SourceTabs.css';

export const SOURCES = [
  { key: 'github', label: 'GitHub' },
  { key: 'repo', label: 'Repo URL' },
  { key: 'zip', label: 'Upload zip' },
] as const;
export type Source = (typeof SOURCES)[number]['key'];

export const tabId = (key: Source) => `source-tab-${key}`;
export const panelId = (key: Source) => `source-panel-${key}`;

/** Tablist with roving tabindex; arrows, Home and End move and select (automatic activation). */
export function SourceTabs({
  value,
  onChange,
}: {
  value: Source;
  onChange: (source: Source) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(event: KeyboardEvent, index: number) {
    const last = SOURCES.length - 1;
    const next = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onChange(SOURCES[next]!.key);
    refs.current[next]?.focus();
  }

  return (
    <div className="tabs" role="tablist" aria-label="Source">
      {SOURCES.map((source, index) => {
        const selected = source.key === value;
        return (
          <button
            key={source.key}
            ref={(el) => {
              refs.current[index] = el;
            }}
            id={tabId(source.key)}
            className="tabs__tab"
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId(source.key)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(source.key)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {source.label}
          </button>
        );
      })}
    </div>
  );
}
