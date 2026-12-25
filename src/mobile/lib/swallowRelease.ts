/**
 * Swallows the click that this press still ends in, when the press has already done its job. The hold
 * that opened the tile menu ends with the finger on top of it: a phone set to a longer hold than ours
 * still sends a click then, which would press the menu or close it. The next press ends the wait,
 * whether or not a click came.
 */
export function swallowRelease(): void {
  const end = () => {
    window.removeEventListener('click', swallow, true);
    window.removeEventListener('pointerdown', end, true);
  };
  const swallow = (e: MouseEvent) => {
    if (e.detail === 0) return; // a key on a button
    e.preventDefault();
    e.stopPropagation();
    end();
  };
  window.addEventListener('click', swallow, true);
  window.addEventListener('pointerdown', end, true);
}
