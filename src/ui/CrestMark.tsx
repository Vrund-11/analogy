/** V's nine rounded cells, drawn in the surrounding text colour. Keep the component name for existing callers. */
export function CrestMark({ size, className, viewBox = "0 0 1024 1024" }: { size: number; className?: string; viewBox?: string }) {
  return (
    <svg width={size} height={size} viewBox={viewBox} className={className} aria-hidden fill="currentColor">
      {CELLS.map(([x, y]) => (
        <rect key={`${x},${y}`} x={x} y={y} width="120" height="120" rx="28.8" />
      ))}
    </svg>
  );
}

const CELLS = [
  [160,160], [744,160],
  [233,306], [671,306],
  [306,452], [598,452],
  [379,598], [525,598],
  [452,744],
] as const;
