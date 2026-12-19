// The product's one motif: a seismograph trace. Flat while nothing happens, a burst where an
// event was recorded, in the accent when that event is confirmed. Used by the summary bars and,
// taller, as the unlock moment.
import "./trace.css";

/** `at`: position along the strip, 0 (oldest) to 1 (now). `size`: 0 to 1 of the strip's half-height. */
export type Spike = { id: string; at: number; size: number; strong: boolean };

// One burst: a sharp onset, then a decaying swing. Relative amplitude at equal steps.
const BURST = [0, 0.16, -0.32, 1, -0.84, 0.58, -0.4, 0.27, -0.16, 0.08, 0];
const WIDTH = 1000;
const MID = 50;
const BURST_WIDTH = 46;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** The path of one burst in the 1000 × 100 box. It always ends inside the box. */
function burstPath(at: number, size: number): string {
  const start = clamp(at, 0, 1) * (WIDTH - BURST_WIDTH);
  const reach = 46 * clamp(size, 0.14, 1);
  return BURST.map((swing, index) => {
    const x = start + (index * BURST_WIDTH) / (BURST.length - 1);
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${(MID - swing * reach).toFixed(1)}`;
  }).join("");
}

export function Trace({
  spikes = [],
  live = false,
  tall = false,
  label,
}: {
  spikes?: Spike[];
  /** The pen at the right end glows: something is open right now. */
  live?: boolean;
  /** The unlock moment, not a strip in a bar. */
  tall?: boolean;
  /** What the trace says, for people who do not see it. */
  label: string;
}) {
  return (
    <div className={tall ? "trace trace--tall" : "trace"} role="img" aria-label={label}>
      <svg viewBox={`0 0 ${WIDTH} 100`} preserveAspectRatio="none" aria-hidden="true">
        <path className="trace__base" d={`M0 ${MID}H${WIDTH}`} />
        {spikes.map((spike) => (
          <path
            key={spike.id}
            className={spike.strong ? "trace__spike trace__spike--strong" : "trace__spike"}
            d={burstPath(spike.at, spike.size)}
            pathLength={1}
          />
        ))}
      </svg>
      <span className={live ? "trace__pen trace__pen--live" : "trace__pen"} />
    </div>
  );
}
