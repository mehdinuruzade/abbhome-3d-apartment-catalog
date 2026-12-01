import type { CSSProperties } from "react";

interface Props {
  min: number;
  max: number;
  step?: number;
  low: number;
  high: number;
  onChange: (low: number, high: number) => void;
  lowLabel: string;
  highLabel: string;
}

/** A range with two handles on one track (two native range inputs laid over
 *  each other, so the keyboard and screen readers work as usual). The handles
 *  can't cross. */
export function DualRange({ min, max, step = 1, low, high, onChange, lowLabel, highLabel }: Props) {
  const span = max - min || 1;
  const style = { "--lo": (low - min) / span, "--hi": (high - min) / span } as CSSProperties;
  return (
    <div className="dual-range" style={style}>
      <input type="range" min={min} max={max} step={step} value={low} aria-label={lowLabel}
        onChange={(e) => onChange(Math.min(+e.target.value, high), high)} />
      <input type="range" min={min} max={max} step={step} value={high} aria-label={highLabel}
        onChange={(e) => onChange(low, Math.max(+e.target.value, low))} />
    </div>
  );
}
