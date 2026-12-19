import { describe, expect, it } from 'vitest';
import { blockNativeContextMenu } from './blockContextMenu';

describe('blockNativeContextMenu', () => {
  it('cancels the browser context menu', () => {
    blockNativeContextMenu();
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});
