import { afterEach, describe, expect, it, vi } from 'vitest';
import { reveal } from './reveal';

const rect = (top: number) =>
  ({ top, left: 0, right: 0, bottom: top, width: 0, height: 0, x: 0, y: top }) as DOMRect;

function page() {
  document.body.innerHTML = `
    <div id="shell" style="overflow: hidden">
      <div id="page" style="overflow-y: auto">
        <section id="sec" style="scroll-margin-top: 110px">Games</section>
      </div>
    </div>`;
  const shell = document.getElementById('shell')!;
  const box = document.getElementById('page')!;
  const sec = document.getElementById('sec')!;
  shell.scrollTo = vi.fn();
  box.scrollTo = vi.fn();
  box.getBoundingClientRect = () => rect(40);
  sec.getBoundingClientRect = () => rect(640);
  Object.defineProperty(box, 'clientHeight', { value: 800 });
  Object.defineProperty(sec, 'offsetHeight', { value: 100 });
  box.scrollTop = 200;
  return { shell, box, sec };
}

describe('reveal', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('scrolls only the page, leaving room for the sticky bar', () => {
    const { shell, box, sec } = page();
    reveal(sec);
    // 640 - 40 + 200 - 110
    expect(box.scrollTo).toHaveBeenCalledWith({ top: 690, behavior: 'auto' });
    expect(shell.scrollTo).not.toHaveBeenCalled();
  });

  it('centres a row, smoothly when asked', () => {
    const { box, sec } = page();
    reveal(sec, 'center', true);
    // 800 - (800 - 100) / 2
    expect(box.scrollTo).toHaveBeenCalledWith({ top: 450, behavior: 'smooth' });
  });

  it('does nothing without an element or a scrolling page', () => {
    expect(() => reveal(null)).not.toThrow();
    document.body.innerHTML = '<p id="x">x</p>';
    expect(() => reveal(document.getElementById('x'))).not.toThrow();
  });
});
