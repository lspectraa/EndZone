import type { ReactNode } from 'react';

/** Straight Windows caption buttons. 46×53, unslanted, sitting in the existing top bar. */

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1,
} as const;

function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      {children}
    </svg>
  );
}

function MinimizeGlyph() {
  return (
    <Glyph>
      <path d="M2 6.5h8" {...stroke} />
    </Glyph>
  );
}

function MaximizeGlyph() {
  return (
    <Glyph>
      <rect x="1.5" y="1.5" width="9" height="9" {...stroke} />
    </Glyph>
  );
}

function RestoreGlyph() {
  return (
    <Glyph>
      <path d="M4.5 2.5H10.5V8.5" {...stroke} />
      <rect x="1.5" y="4.5" width="6" height="6" {...stroke} />
    </Glyph>
  );
}

function CloseGlyph() {
  return (
    <Glyph>
      <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" {...stroke} />
    </Glyph>
  );
}

interface Props {
  maximized: boolean;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
}

export function WindowControls(p: Props) {
  return (
    <div className="win-chrome">
      <span className="win-rule" aria-hidden="true" />
      <button type="button" className="win-ctl" aria-label="Minimize" onClick={p.onMinimize}>
        <MinimizeGlyph />
      </button>
      <button
        type="button"
        className="win-ctl"
        aria-label={p.maximized ? 'Restore' : 'Maximize'}
        onClick={p.onToggleMaximize}
      >
        {p.maximized ? <RestoreGlyph /> : <MaximizeGlyph />}
      </button>
      <button type="button" className="win-ctl win-close" aria-label="Close" onClick={p.onClose}>
        <CloseGlyph />
      </button>
    </div>
  );
}
