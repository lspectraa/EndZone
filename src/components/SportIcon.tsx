type SportMark = 'football' | 'basketball' | 'hockey' | 'baseball';

function markFor(sport: string): SportMark {
  switch (sport) {
    case 'Basketball':
      return 'basketball';
    case 'Hockey':
      return 'hockey';
    case 'Baseball':
      return 'baseball';
    case 'Football':
    default:
      return 'football';
  }
}

/** A plain mark for a sport section. Original shapes, no league marks. */
export function SportIcon({ sport }: { sport: string }) {
  const mark = markFor(sport);
  return (
    <svg
      className="sport-icon"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      data-sport={mark}
    >
      {mark === 'football' && (
        <g transform="rotate(-28 12 12)" fill="none" stroke="currentColor" strokeLinecap="round">
          <ellipse cx="12" cy="12" rx="8.4" ry="5" strokeWidth="1.8" />
          <path d="M12 9.3v5.4" strokeWidth="1.3" />
          <path d="M10.5 10.5h3M10.5 12h3M10.5 13.5h3" strokeWidth="1.2" />
        </g>
      )}
      {mark === 'basketball' && (
        <>
          <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.7" />
          <path d="M12 4v16M4 12h16" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path
            d="M6.4 6.8c2.2 1.6 3.4 3.2 3.6 5.2M17.6 6.8c-2.2 1.6-3.4 3.2-3.6 5.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
          />
        </>
      )}
      {mark === 'hockey' && (
        <>
          <path
            d="M5 11.6c0-1.5 3.1-2.7 7-2.7s7 1.2 7 2.7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <ellipse cx="12" cy="13.2" rx="7" ry="2.4" fill="currentColor" />
          <path
            d="M5 13.2v1.8c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-1.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </>
      )}
      {mark === 'baseball' && (
        <>
          <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.7" />
          <path
            d="M8.2 5.2c1.4 2.2 1.4 11.4 0 13.6M15.8 5.2c-1.4 2.2-1.4 11.4 0 13.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}
