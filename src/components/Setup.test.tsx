import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../bridge';
import { INITIAL_INPUT, type InputState } from '../lib/input/activeInput';
import { sendKey } from '../lib/input/focusNav';
import { game, mockBridge, snapshot } from '../test/fixtures';
import type { GameView, Settings } from '../types';
import { Setup, type PadPress } from './Setup';

const pad: InputState = { active: 'pad', family: 'xbox', padConnected: true };

function renderStep(
  step: number,
  over: {
    settings?: Partial<Settings>;
    input?: InputState;
    lastPress?: PadPress | null;
    games?: GameView[];
  } = {},
) {
  const settings = { ...DEFAULT_SETTINGS, ...over.settings };
  const bridge = mockBridge(snapshot(), settings);
  const props = {
    onStep: vi.fn(),
    onChange: vi.fn(),
    onLayout: vi.fn(),
    onDirector: vi.fn(),
    onSources: vi.fn(),
    onSkip: vi.fn(),
    onFinish: vi.fn(),
  };
  const view = render(
    <Setup
      bridge={bridge}
      settings={settings}
      games={over.games ?? []}
      step={step}
      input={over.input ?? INITIAL_INPUT}
      display={null}
      layout={null}
      directorOn
      sources={0}
      lastPress={over.lastPress ?? null}
      {...props}
    />,
  );
  return { bridge, props, view, user: userEvent.setup() };
}

const dialog = () => screen.getByRole('dialog', { name: /./ });

describe('Setup (Blitz ez-007)', () => {
  it('opens on Welcome with Skip setup on screen twice, and B / Esc skips from step 1', async () => {
    const { props, user } = renderStep(1, { input: pad });
    expect(dialog()).toHaveAccessibleName('Welcome to EndZone');
    expect(screen.getByText('Step 1 of 9 · Welcome')).toBeInTheDocument();
    const skips = screen.getAllByRole('button', { name: /^Skip setup/ });
    expect(skips).toHaveLength(2);
    expect(screen.getByText('Controller detected')).toBeInTheDocument();
    // The step list is not a focus stop.
    const steps = screen.getByRole('list', { name: 'Setup steps' });
    expect(within(steps).queryAllByRole('button')).toHaveLength(0);
    expect(within(steps).getByText('Welcome').closest('li')).toHaveAttribute('aria-current', 'step');
    await user.keyboard('{Escape}');
    expect(props.onSkip).toHaveBeenCalledWith(false);
    await user.click(skips[1]!);
    expect(props.onSkip).toHaveBeenCalledTimes(2);
  });

  it('starts the nine steps, or the demo slate', async () => {
    const { props, user } = renderStep(1);
    expect(screen.getByText('Mouse and keyboard')).toBeInTheDocument();
    const start = () => screen.getByRole('button', { name: /^Start( Enter)?$/ });
    await user.click(start());
    expect(props.onStep).toHaveBeenCalledWith(2);
    await user.click(screen.getByRole('button', { name: /Start with the demo slate/ }));
    await user.click(start());
    expect(props.onSkip).toHaveBeenCalledWith(true);
  });

  it('goes back a step with B / Esc after step 1, and Next skips a step without a choice', async () => {
    const { props, user } = renderStep(4);
    await user.keyboard('{Escape}');
    expect(props.onStep).toHaveBeenCalledWith(3);
    await user.click(screen.getByRole('button', { name: /^Next/ }));
    expect(props.onStep).toHaveBeenCalledWith(5);
  });

  it('keeps the personal-use gate on the score data step', async () => {
    const { bridge, user } = renderStep(2);
    await user.click(screen.getByRole('radio', { name: 'ESPN site API' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Confirm the personal-use notice');
    expect(bridge.saveSettings).not.toHaveBeenCalledWith({ dataAdapter: 'espn' });
    expect(screen.getByText('ESPN site API adapter: personal use only')).toBeInTheDocument();
  });

  it('tags the six Limited sports, and picking a sport only favorites it (no path to type)', async () => {
    const { bridge, props, user } = renderStep(3, {
      settings: { dataAdapter: 'espn', espnPersonalUseAck: true },
    });
    const limited = screen.getAllByRole('button', { name: /, limited$/ });
    expect(limited.map((b) => b.getAttribute('aria-label'))).toEqual([
      "Women's college basketball, limited",
      "Women's pro basketball, limited",
      'College hockey, limited',
      'College baseball, limited',
      'College softball, limited',
      "Women's soccer, limited",
    ]);
    expect(screen.getByRole('button', { name: 'Soccer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Soccer, Soccer' })).toBeNull();
    expect(screen.getByText(/the scoreboard doesn’t fully cover this sport yet/)).toBeInTheDocument();
    expect(
      screen.getByText('Choosing a sport adds its scoreboard for you, so there is nothing to type.'),
    ).toBeInTheDocument();
    expect(within(dialog()).queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Pro football, NFL' }));
    expect(bridge.saveSettings).toHaveBeenCalledWith({ favoriteSports: ['pro_football'] });
    expect(props.onChange).toHaveBeenCalled();
  });

  it('Cancel on the news step clears the checked feed and returns to the address', async () => {
    const { bridge, user } = renderStep(7);
    const address = screen.getByRole('textbox', { name: 'Feed address' });
    await user.type(address, 'https://example.org/rss');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(address).toHaveValue('');
    await waitFor(() => expect(address).toHaveFocus());
    expect(screen.getByText('Add feed cleared')).toBeInTheDocument();
    expect(bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('offers Auto and the seven layouts with the 8 / 4 tile caps, and the director choices', async () => {
    const { props, user } = renderStep(6);
    const group = screen.getByRole('group', { name: 'Starting layout' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.querySelector('b')?.textContent),
    ).toEqual(['Auto', 'Focus', '1 + 3', 'Quad', '1 + 5', 'Six', '1 + 7', 'Eight']);
    expect(
      screen.getByText(
        'Layout groups by tile count: 1 · 4 · 6 · 8. Up to 8 tiles on desktop and Steam Deck. Android is capped at 4.',
      ),
    ).toBeInTheDocument();
    await user.click(within(group).getByRole('button', { name: /Quad/ }));
    expect(props.onLayout).toHaveBeenCalledWith('quad');
    await user.click(screen.getByRole('switch', { name: /Director auto-switch/ }));
    expect(props.onDirector).toHaveBeenCalledWith(false);
  });

  it('lists the approved legend and lights up the buttons pressed', () => {
    const press: PadPress = { action: 'mute', at: 1 };
    renderStep(8, { input: pad, lastPress: press });
    const legend = screen.getByRole('table');
    const rows = within(legend)
      .getAllByRole('row')
      .map((r) => r.textContent);
    expect(rows).toContain('R3Pin / unpin the focused tile');
    expect(rows).toContain('XMute all');
    expect(rows).toContain('YGame fullscreen');
    expect(rows).toContain('ASelect');
    expect(rows?.at(-1)).toMatch(/Settings$/);
    expect(screen.getByText('X pressed')).toBeInTheDocument();
    // A pressed on the test box lights up instead of moving on.
    const box = screen.getByRole('group', { name: 'Try it: press any button' });
    act(() => box.focus());
    let ev: KeyboardEvent | null = null;
    act(() => {
      ev = sendKey('Enter', box);
    });
    expect(ev!.defaultPrevented).toBe(true);
    expect(screen.getByText('A pressed')).toBeInTheDocument();
  });

  it('keeps every sport toggle that lands before saveSettings resolves', async () => {
    const { bridge, props, user } = renderStep(3, {
      settings: { dataAdapter: 'espn', espnPersonalUseAck: true },
    });
    const calls: Partial<Settings>[] = [];
    const pending: Array<() => void> = [];
    vi.mocked(bridge.saveSettings).mockImplementation((patch) => {
      calls.push(patch);
      return new Promise((resolve) => {
        pending.push(() =>
          resolve({ ...DEFAULT_SETTINGS, dataAdapter: 'espn', espnPersonalUseAck: true, ...patch }),
        );
      });
    });
    const pro = screen.getByRole('button', { name: 'Pro football, NFL' });
    await user.click(pro);
    await user.click(pro);
    await user.click(screen.getByRole('button', { name: 'Hockey, NHL' }));
    expect(pro).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Hockey, NHL' })).toHaveAttribute('aria-pressed', 'true');
    for (let i = 0; i < 6 && pending.length; i++) {
      const batch = pending.splice(0, pending.length);
      for (const resolve of batch) resolve();
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(calls.at(-1)?.favoriteSports).toEqual(['hockey']);
    await waitFor(() => expect(props.onChange).toHaveBeenCalled());
    const applied = props.onChange.mock.calls.map((c) => c[0].favoriteSports as string[]);
    expect(applied.at(-1)).toEqual(['hockey']);
    expect(applied).not.toContainEqual(['pro_football']);
  });

  it('keeps every team star that lands before saveSettings resolves', async () => {
    const { bridge, props, user } = renderStep(4, { games: [game('g1')] });
    const calls: Partial<Settings>[] = [];
    const pending: Array<() => void> = [];
    vi.mocked(bridge.saveSettings).mockImplementation((patch) => {
      calls.push(patch);
      return new Promise((resolve) => {
        pending.push(() => resolve({ ...DEFAULT_SETTINGS, ...patch }));
      });
    });
    await user.click(screen.getByRole('button', { name: 'CWT, Coldwater Tech' }));
    await user.click(screen.getByRole('button', { name: 'IWS, Ironwood State' }));
    for (let i = 0; i < 6 && pending.length; i++) {
      const batch = pending.splice(0, pending.length);
      for (const resolve of batch) resolve();
      await act(async () => {
        await Promise.resolve();
      });
    }
    const ids = (calls.at(-1)?.favoriteTeams ?? []).map((t) => t.id);
    expect(ids).toEqual(['cwt', 'iws']);
    await waitFor(() => expect(props.onChange).toHaveBeenCalled());
    const applied = props.onChange.mock.calls.map((c) =>
      ((c[0] as Settings).favoriteTeams ?? []).map((team) => team.id),
    );
    expect(applied.at(-1)).toEqual(['cwt', 'iws']);
    expect(applied).not.toContainEqual(['iws']);
  });

  it('reverts a sport toggle when that save fails', async () => {
    const { bridge, user } = renderStep(3, {
      settings: { dataAdapter: 'espn', espnPersonalUseAck: true },
    });
    vi.mocked(bridge.saveSettings).mockRejectedValueOnce(new Error('nope'));
    const pro = screen.getByRole('button', { name: 'Pro football, NFL' });
    await user.click(pro);
    expect(await screen.findByRole('alert')).toHaveTextContent('nope');
    expect(pro).toHaveAttribute('aria-pressed', 'false');
  });

  it('sums up and opens Live or the Multiview', async () => {
    const { props, user } = renderStep(9);
    expect(screen.getByText('Scores')).toBeInTheDocument();
    expect(screen.getByText('Auto · Director on')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open Multiview' }));
    expect(props.onFinish).toHaveBeenCalledWith('watch');
    await user.click(screen.getByRole('button', { name: /^Finish/ }));
    expect(props.onFinish).toHaveBeenCalledWith('home');
  });
});
