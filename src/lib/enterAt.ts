import type { CSSProperties } from 'react';

/** `--i`, the section's turn in the entrance (styles/slash.css). */
export function enterAt(index: number | undefined): CSSProperties | undefined {
  return index == null ? undefined : { ['--i' as string]: index };
}
