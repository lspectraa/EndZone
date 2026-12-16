import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { InputState } from '../lib/input/activeInput';
import { ControllerHints } from './ControllerHints';

const legend = () => screen.getByRole('note', { name: 'Controls' });
const chips = () => [...legend().querySelectorAll('kbd')].map((k) => k.textContent);
const labels = () => [...legend().querySelectorAll('.cl')].map((k) => k.textContent);

afterEach(() => {
  document.body.innerHTML = '';
});

describe('ControllerHints', () => {
  it('shows the approved legend with Xbox glyphs on the Multiview', () => {
    const pad: InputState = { active: 'pad', family: 'xbox', padConnected: true };
    render(<ControllerHints input={pad} deck={false} screen="watch" settingsOpen={false} />);
    expect(chips()).toEqual(['D-pad', 'A', 'R3', 'X', 'Y', 'A', 'B', 'LB', 'RB', 'LT', 'RT', 'Menu']);
    expect(labels()).toEqual([
      'Move',
      'Select',
      'Pin / unpin',
      'Mute all',
      'Game fullscreen',
      'Hold A · Options',
      'Back',
      'Pages',
      'Volume',
      'Settings',
    ]);
    expect(screen.getByLabelText('Right stick click')).toHaveTextContent('R3');
    expect(legend()).toHaveClass('k-xbox');
  });

  it('shows the side panel instead of the volume on Live', () => {
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'xbox', padConnected: true }}
        deck={false}
        screen="home"
        settingsOpen={false}
      />,
    );
    expect(labels()).toEqual([
      'Move',
      'Select',
      'Pin / unpin',
      'Mute all',
      'Game fullscreen',
      'Hold A · Options',
      'Back',
      'Pages',
      'Side panel',
      'Settings',
    ]);
  });

  it('keeps A as Select on a multiview tile (R3 pins it)', () => {
    const tile = document.createElement('div');
    tile.tabIndex = 0;
    tile.dataset.tile = '0';
    document.body.appendChild(tile);
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'xbox', padConnected: true }}
        deck={false}
        screen="watch"
        settingsOpen={false}
      />,
    );
    act(() => tile.focus());
    expect(labels()).toContain('Select');
    expect(labels()).toContain('Pin / unpin');
    expect(labels()).toContain('Hold A · Options');
    expect(labels()).not.toContain('Select · pin');
  });

  it('names the layout menu actions while it has focus: A chooses, B closes', () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="pop lmenu" role="dialog" id="lmenu"><button id="pick">Quad</button></div>',
    );
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'xbox', padConnected: true }}
        deck={false}
        screen="watch"
        settingsOpen={false}
      />,
    );
    act(() => document.getElementById('pick')!.focus());
    expect(labels()).toEqual(['Move', 'Choose layout', 'Close menu', 'Pages', 'Settings']);
  });

  it('names setup’s actions: B skips on step 1 and steps back after, LB/RB move between steps', () => {
    const pad: InputState = { active: 'pad', family: 'xbox', padConnected: true };
    const { rerender } = render(
      <ControllerHints input={pad} deck={false} screen="home" settingsOpen={false} setupStep={1} />,
    );
    expect(labels()).toEqual(['Move', 'Select', 'Skip setup', 'Previous / next step', 'Settings']);
    rerender(<ControllerHints input={pad} deck={false} screen="home" settingsOpen={false} setupStep={3} />);
    expect(labels()).toEqual(['Move', 'Select', 'Back a step', 'Previous / next step', 'Settings']);
    expect(chips()).toEqual(['D-pad', 'A', 'B', 'LB', 'RB', 'Menu']);
  });

  it('shows PlayStation symbols with spoken names', () => {
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'playstation', padConnected: true }}
        deck
        screen="home"
        settingsOpen={false}
      />,
    );
    expect(chips()).toEqual(['D-pad', '✕', 'R3', '□', '△', '✕', '○', 'L1', 'R1', 'Create', 'Options']);
    expect(labels()).toContain('Hold ✕ · Options');
    expect(screen.getAllByLabelText('Cross')[0]).toHaveTextContent('✕');
    expect(screen.getByLabelText('Circle')).toHaveTextContent('○');
  });

  it('shows keyboard keys, and leaves out hints with no key, when the keyboard is active', () => {
    render(
      <ControllerHints
        input={{ active: 'keyboard', family: 'xbox', padConnected: true }}
        deck
        screen="watch"
        settingsOpen={false}
      />,
    );
    expect(chips()).toEqual(['Arrows', 'Enter', 'M', 'F', 'Esc', '−', '+']);
    expect(labels()).not.toContain('Pages');
    expect(labels()).not.toContain('Pin / unpin');
    expect(labels().some((l) => l?.startsWith('Hold'))).toBe(false);
    expect(legend()).toHaveClass('k-key');
  });

  it('names the settings actions while Settings is open', () => {
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'xbox', padConnected: true }}
        deck
        screen="watch"
        settingsOpen
      />,
    );
    expect(labels()).toEqual(['Move', 'Select', 'Close settings', 'Sections', 'Close settings']);
  });

  it('says what X will do: mute all, or unmute all while everything is muted', () => {
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'xbox', padConnected: true }}
        deck={false}
        screen="watch"
        settingsOpen={false}
        muted
      />,
    );
    expect(labels()).toContain('Unmute all');
    expect(labels()).not.toContain('Mute all');
  });

  it('offers to adjust a focused slider, then shows how to change it and finish', () => {
    const slider = document.createElement('div');
    slider.setAttribute('role', 'slider');
    slider.tabIndex = 0;
    document.body.appendChild(slider);
    const input: InputState = { active: 'pad', family: 'xbox', padConnected: true };
    const { rerender } = render(
      <ControllerHints input={input} deck={false} screen="watch" settingsOpen={false} />,
    );
    act(() => slider.focus());
    expect(labels()).toContain('Adjust');
    expect(labels()).not.toContain('Select');
    rerender(<ControllerHints input={input} deck={false} screen="watch" settingsOpen={false} adjusting />);
    expect(labels()).toEqual(['Change', 'Done']);
    expect(chips()).toEqual(['D-pad', 'A', 'B']);
  });

  it('names LT and RT for the controls they press (the Live picks bar) instead of the volume', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<button data-pad-trigger="volumeDown" data-pad-label="Add to multiview">Add</button>' +
        '<button data-pad-trigger="volumeUp" data-pad-label="Clear">Clear</button>',
    );
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-pad-trigger]')];
    for (const b of buttons)
      b.getBoundingClientRect = () =>
        ({ width: 60, height: 24, top: 0, left: 0, right: 60, bottom: 24 }) as DOMRect;
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'xbox', padConnected: true }}
        deck={false}
        screen="watch"
        settingsOpen={false}
      />,
    );
    expect(labels()).toContain('Add to multiview');
    expect(labels()).toContain('Clear');
    expect(labels()).not.toContain('Volume');
    expect(chips()).toContain('LT');
    expect(chips()).toContain('RT');
    // The bar goes away: the triggers are the volume again.
    act(() => buttons.forEach((b) => b.remove()));
    await waitFor(() => expect(labels()).toContain('Volume'));
    expect(labels()).not.toContain('Add to multiview');
  });

  it('shows Nintendo letters by place (B is the bottom button)', () => {
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'nintendo', padConnected: true }}
        deck={false}
        screen="watch"
        settingsOpen={false}
      />,
    );
    expect(chips()).toEqual(['D-pad', 'B', 'RS', 'Y', 'X', 'B', 'A', 'L', 'R', 'ZL', 'ZR', '+']);
  });

  it('offers the Steam keyboard in Game Mode while a text field has focus', () => {
    const field = document.createElement('input');
    field.type = 'search';
    document.body.appendChild(field);
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'xbox', padConnected: true }}
        deck
        screen="news"
        settingsOpen={false}
      />,
    );
    expect(legend()).not.toHaveTextContent('opens the keyboard');
    act(() => field.focus());
    expect(legend()).toHaveTextContent('Steam+Xopens the keyboard');
    expect(labels()).toContain('Type');
    act(() => field.blur());
    expect(legend()).not.toHaveTextContent('opens the keyboard');
  });

  it('does not offer the Steam keyboard outside Game Mode', () => {
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'xbox', padConnected: true }}
        deck={false}
        screen="news"
        settingsOpen={false}
      />,
    );
    expect(legend()).not.toHaveTextContent('opens the keyboard');
  });
});
