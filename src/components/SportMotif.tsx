import type { SportTheme } from '../lib/sportTheme';

/** Field lines behind a hero. Strokes use currentColor so each sport can tint them. */
export function SportMotif({ theme }: { theme: SportTheme }) {
  if (theme === 'neutral') return null;
  return (
    <svg className="mot" viewBox="0 0 1000 360" preserveAspectRatio="none" aria-hidden="true">
      {theme === 'football' && <Football />}
      {theme === 'hoops' && <Hoops />}
      {theme === 'hockey' && <Hockey />}
      {theme === 'soccer' && <Pitch />}
    </svg>
  );
}

function Football() {
  const lines = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  return (
    <>
      <path d="M0 0h52v360H0zM948 0h52v360h-52z" className="ezh" />
      {lines.map((i) => (
        <path key={i} d={`M${i * 100} 0V360`} className={i === 5 ? 'yl mid' : 'yl'} />
      ))}
    </>
  );
}

function Hoops() {
  return (
    <>
      <path d="M500 0V360" className="ln" />
      <circle cx="500" cy="180" r="62" className="ln" />
      <path d="M0 112h190v136H0M1000 112H810v136h190" className="key" />
      <circle cx="190" cy="180" r="62" className="ln" />
      <circle cx="810" cy="180" r="62" className="ln" />
    </>
  );
}

function Hockey() {
  return (
    <>
      <rect x="6" y="6" width="988" height="348" rx="120" className="bd" />
      <path d="M500 6V354" className="red" />
      <path d="M330 6V354M670 6V354" className="blu" />
      <circle cx="500" cy="180" r="70" className="blu" />
    </>
  );
}

function Pitch() {
  return (
    <>
      <rect x="10" y="10" width="980" height="340" className="ln" />
      <path d="M500 10V350" className="ln" />
      <circle cx="500" cy="180" r="66" className="ln" />
      <circle cx="500" cy="180" r="5" className="dot" />
    </>
  );
}
