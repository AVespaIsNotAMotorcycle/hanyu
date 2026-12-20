/**
 * A square checkbox whose border fills clockwise from the top as `fraction`
 * goes from 0 to 1. Full is a solid box with a check mark.
 */
export function ProgressBox({ fraction }: { fraction: number }) {
  const progress = Math.max(0, Math.min(1, fraction));
  const full = progress >= 1;
  // One loop round the border, from top centre; pathLength makes the dash
  // lengths percentages of it.
  const loop = 'M14 1.5H26.5V26.5H1.5V1.5H14';
  return (
    <span className={`check ${full ? 'full' : ''}`} aria-hidden="true">
      {full ? (
        '✓'
      ) : (
        <svg viewBox="0 0 28 28">
          <path className="track" d={loop} />
          {progress > 0 && (
            <path
              className="bar"
              d={loop}
              pathLength={100}
              strokeDasharray={`${progress * 100} 100`}
            />
          )}
        </svg>
      )}
    </span>
  );
}
