import { act, screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Corner } from '../mobile/lib/rotary';

// The phone's rotary tile menu (ez-072). jsdom lays nothing out, so the tests say where things are.

/** 390 × 844, no system bars: the corner the disc is drawn around. */
export const ORIGIN: Record<Corner, { x: number; y: number }> = {
  left: { x: 0, y: 844 },
  right: { x: 390, y: 844 },
};

/** The point at this angle on the arc: 0 along the bottom edge, 45 in the slot, 90 straight up. */
export function onArc(corner: Corner, deg: number, radius = 300): { clientX: number; clientY: number } {
  const a = (deg * Math.PI) / 180;
  const inward = corner === 'right' ? -1 : 1;
  return {
    clientX: ORIGIN[corner].x + inward * radius * Math.cos(a),
    clientY: ORIGIN[corner].y - radius * Math.sin(a),
  };
}

type Rect = { left: number; top: number; width: number; height: number };
/** Gives elements a place, by selector: the first that matches. The others stay at 0,0 with no size. */
export function layOut(places: () => Record<string, Rect>): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const r = Object.entries(places()).find(([selector]) => this.matches(selector))?.[1];
    return new DOMRect(r?.left ?? 0, r?.top ?? 0, r?.width ?? 0, r?.height ?? 0);
  });
}

/** Takes the tile off with the keyboard, for which the menu asks first. The menu is open. */
export async function removeByKeys(user: UserEvent): Promise<void> {
  const chip = document.querySelector<HTMLElement>('.m-rot-rm');
  if (!chip) throw new Error('no tile menu with a Remove tile chip');
  act(() => chip.focus());
  await user.keyboard('{Enter}');
  within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }).focus();
  await user.keyboard('{Enter}');
}
