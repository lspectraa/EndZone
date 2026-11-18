import { useState, type CSSProperties } from 'react';

export interface Kicker {
  /** Amber label after the field-number arrow, e.g. "Scoreboard". */
  label: string;
  /** Muted stat after the hash ticks, e.g. "demo slate". */
  stat?: string;
  /** Decoration only (the heading already says it): hidden from screen readers. */
  decorative?: boolean;
}

interface Props {
  /** One string per line, shown in caps. Two lines roll in 80 ms apart. */
  lines: string | string[];
  /** Accessible heading text. Defaults to the lines joined with a space. */
  label?: string;
  as?: 'h1' | 'h2' | 'h3';
  /** `amber` for page titles (ON NOW, SETTINGS); `paper` everywhere else. */
  tone?: 'amber' | 'paper';
  /** Run-on yard line length in px (0 when body text follows on the same line). */
  run?: number;
  /** Width 104% instead of 118% (the narrow Settings rail). */
  narrow?: boolean;
  /** Play the lamp-sweep entrance. Read once at mount, so a re-render never replays it. */
  animate?: boolean;
  kicker?: Kicker;
  id?: string;
  className?: string;
}

/** The kicker line: field-number arrow ▸ label ▸ hash ticks ▸ muted stat. */
export function KickerLine({ label, stat, decorative, className = '' }: Kicker & { className?: string }) {
  return (
    <p className={`kick ${className}`.trim()} aria-hidden={decorative ? true : undefined}>
      {label}
      <span className="hash" aria-hidden="true" />
      {stat ? <span className="m">{stat}</span> : null}
    </p>
  );
}

/**
 * "Endline" heading: Anybody Italic caps sliced by a yard line that runs on past the word.
 * The painted letters are aria-hidden; the real heading text is in a visually hidden span.
 */
export function Heading({
  lines,
  label,
  as: Tag = 'h2',
  tone = 'paper',
  run,
  narrow = false,
  animate = false,
  kicker,
  id,
  className = '',
}: Props) {
  const list = Array.isArray(lines) ? lines : [lines];
  const [go] = useState(animate);
  const text = label ?? list.join(' ');
  const style = run == null ? undefined : ({ ['--run' as string]: `${run}px` } as CSSProperties);
  const cls = ['eh', tone === 'amber' ? 'am' : '', narrow ? 'nar' : '', go ? 'go' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <>
      {kicker ? <KickerLine {...kicker} /> : null}
      <Tag id={id} className={`eh-h ${className}`.trim()}>
        <span className={cls} style={style} aria-hidden="true" data-testid="eh">
          {list.map((line, i) => (
            <span className="ln" key={i}>
              <span className="t">{line.toUpperCase()}</span>
            </span>
          ))}
        </span>
        <span className="sr-only">{text}</span>
      </Tag>
    </>
  );
}
