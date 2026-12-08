import './Barcode.css';

// FNV-1a, then mulberry32: the same id always draws the same bars.
function seeded(id: string) {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A hard-stop gradient of bars 1–3 units wide with 1–3 unit gaps, as percentages of the width. */
export function barcodeGradient(id: string, units = 160): string {
  const random = seeded(id);
  const stops: string[] = [];
  let x = 0;
  while (x < units) {
    const bar = 1 + Math.floor(random() * 3);
    const gap = 1 + Math.floor(random() * 3);
    const end = Math.min(x + bar, units);
    stops.push(`var(--ink) ${pct(x, units)} ${pct(end, units)}`);
    stops.push(
      `transparent ${pct(end, units)} ${pct(Math.min(end + gap, units), units)}`,
    );
    x = end + gap;
  }
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

const pct = (n: number, of: number) => `${((n / of) * 100).toFixed(3)}%`;

export function Barcode({ id }: { id: string }) {
  return (
    <div className="barcode">
      <div
        className="barcode__bars"
        style={{ backgroundImage: barcodeGradient(id) }}
        aria-hidden="true"
      />
      <p className="barcode__code">SHP · {id.toUpperCase()}</p>
    </div>
  );
}
