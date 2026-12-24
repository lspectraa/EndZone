import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLAYER_WAIT_MS } from '../../lib/clipPlayer';
import { clip, heard, playerFrame, say } from '../../test/clips';
import type { Clip } from '../../types';
import { ClipPlayer } from './ClipPlayer';

type Props = ComponentProps<typeof ClipPlayer>;
const CLIPS = [clip('a'), clip('b'), clip('c')];

function Player({ clips, start, ...over }: { clips: Clip[]; start: string } & Partial<Props>) {
  const [id, setId] = useState(start);
  return (
    <ClipPlayer
      open={{ clips, id }}
      demo={false}
      volume={80}
      muted={false}
      now={0}
      onSelect={setId}
      onClose={() => undefined}
      onOutside={() => undefined}
      onSettings={() => undefined}
      {...over}
    />
  );
}
function open(over: Partial<Props> & { clips?: Clip[]; start?: string } = {}) {
  const { clips = CLIPS, start = 'a', ...rest } = over;
  const on = { onClose: vi.fn(), onOutside: vi.fn(), onSettings: vi.fn() };
  const el = (more: Partial<Props> = {}) => (
    <Player clips={clips} start={start} {...on} {...rest} {...more} />
  );
  const view = render(el());
  return { ...on, user: userEvent.setup(), again: (more: Partial<Props>) => view.rerender(el(more)) };
}
const button = (name: string) => screen.getByRole('button', { name });
const frames = () => document.querySelectorAll('iframe');
const online = (on: boolean) => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(on);
  act(() => void window.dispatchEvent(new Event(on ? 'online' : 'offline')));
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ClipPlayer', () => {
  it('plays a clip in the official embed, in the same sandbox as an embedded tile', () => {
    open();
    const frame = playerFrame('Clip a');
    const src = new URL(frame.src);
    expect(src.origin + src.pathname).toBe('https://www.youtube-nocookie.com/embed/video-a');
    expect(src.searchParams.get('autoplay')).toBe('1');
    expect(src.searchParams.has('mute')).toBe(false);
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
    expect(frame).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    expect(frame.getAttribute('allow')).toContain('autoplay');
    expect(frames()).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'Clip a' })).toHaveTextContent('Live sound is off');
  });

  it('asks the player to report, then pauses and resumes it with the volume of the app', async () => {
    const { user, again } = open({ volume: 40 });
    const frame = playerFrame('Clip a');
    const sent = heard(frame);
    expect(button('Loading')).toHaveAttribute('aria-disabled', 'true');
    await user.click(button('Loading'));
    expect(sent()).toEqual([]);

    fireEvent.load(frame);
    expect(sent()).toEqual(['listening']);
    say(frame, { event: 'onReady' });
    expect(sent().slice(1)).toEqual(['setVolume(40)', 'unMute()']);
    say(frame, { event: 'infoDelivery', info: { playerState: 1 } });
    await user.click(button('Pause'));
    expect(sent().at(-1)).toBe('pauseVideo()');
    say(frame, { event: 'infoDelivery', info: { playerState: 2 } });
    await user.click(button('Play'));
    expect(sent().at(-1)).toBe('playVideo()');

    // Muting the app mutes the clip in place: the video is not loaded again.
    const src = frame.src;
    again({ volume: 40, muted: true });
    expect(sent().at(-1)).toBe('mute()');
    expect(playerFrame('Clip a')).toBe(frame);
    expect(frame.src).toBe(src);
  });

  it('plays on in a hidden desktop window', () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    open();
    const frame = playerFrame('Clip a');
    const sent = heard(frame);
    fireEvent.load(frame);
    say(frame, { event: 'onReady' });
    say(frame, { event: 'infoDelivery', info: { playerState: 1 } });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(sent()).toEqual(['listening', 'setVolume(80)', 'unMute()']);
  });

  it('starts muted when the app is muted', () => {
    open({ muted: true });
    expect(new URL(playerFrame('Clip a').src).searchParams.get('mute')).toBe('1');
  });

  it('listens to its own player only', () => {
    open();
    const frame = playerFrame('Clip a');
    fireEvent.load(frame);
    const error = { event: 'onError', info: 150 };
    say(frame, error, { origin: 'https://example.com' });
    say(frame, error, { source: window });
    say(frame, error, { source: null });
    say(frame, 'not json');
    expect(playerFrame('Clip a')).toBe(frame);
    expect(button('Loading')).toBeInTheDocument();
  });

  it('swaps a video YouTube refuses for the reason and the way out, and can try again', async () => {
    const { user, onOutside } = open();
    const frame = playerFrame('Clip a');
    fireEvent.load(frame);
    expect(button('Loading')).toHaveFocus();
    say(frame, { event: 'onError', info: 150 });
    expect(frames()).toHaveLength(0);
    expect(screen.getByRole('status')).toHaveTextContent(
      'its owner doesn’t allow it to play outside YouTube',
    );
    // Focus did not fall out of the dialog.
    expect(button('Try again')).toHaveFocus();
    await user.click(button('Open in browser'));
    expect(onOutside).toHaveBeenCalledExactlyOnceWith('https://www.youtube.com/watch?v=video-a');

    await user.click(button('Try again'));
    expect(playerFrame('Clip a')).not.toBe(frame);
    expect(screen.queryByRole('status')).toBeNull();
    expect(button('Loading')).toHaveFocus();
  });

  it.each([
    [100, 'removed or made private'],
    [153, 'refused to play inside this app'],
    [5, 'couldn’t play this clip'],
  ])('explains player error %i', (info, text) => {
    open();
    say(playerFrame('Clip a'), { event: 'onError', info });
    expect(screen.getByRole('status')).toHaveTextContent(text);
    expect(button('Open in browser')).toBeInTheDocument();
  });

  it('gives up on a player that never answers, and not on one that did', () => {
    vi.useFakeTimers();
    open();
    const silent = playerFrame('Clip a');
    const sent = heard(silent);
    fireEvent.load(silent);
    act(() => void vi.advanceTimersByTime(3_500));
    expect(sent()).toEqual(['listening', 'listening', 'listening', 'listening']);
    act(() => void vi.advanceTimersByTime(PLAYER_WAIT_MS));
    expect(screen.getByRole('status')).toHaveTextContent('The YouTube player didn’t load.');
    expect(frames()).toHaveLength(0);

    fireEvent.click(button('Try again'));
    const frame = playerFrame('Clip a');
    say(frame, { event: 'initialDelivery', info: {} });
    act(() => void vi.advanceTimersByTime(PLAYER_WAIT_MS * 2));
    expect(playerFrame('Clip a')).toBe(frame);
  });

  it('waits for a connection, starts when it is back, and keeps a clip that already loaded', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    open();
    expect(frames()).toHaveLength(0);
    expect(screen.getByRole('status')).toHaveTextContent('You’re offline');
    expect(button('Waiting')).toHaveFocus();
    expect(button('Open in browser')).toBeInTheDocument();
    online(true);
    const frame = playerFrame('Clip a');
    say(frame, { event: 'infoDelivery', info: { playerState: 1 } });
    online(false);
    expect(playerFrame('Clip a')).toBe(frame);
    expect(button('Pause')).toBeInTheDocument();
  });

  it('never loads a frame for a clip with no video or a broken id', async () => {
    const { user } = open({
      clips: [
        clip('a', { videoId: null, url: 'https://example.com/clip' }),
        clip('b', { videoId: 'x/../y', url: null }),
      ],
    });
    expect(frames()).toHaveLength(0);
    expect(screen.getByRole('status')).toHaveTextContent('without a video the app can play');
    expect(button('Open in browser')).toHaveFocus();
    await user.click(button('Next clip'));
    expect(frames()).toHaveLength(0);
    expect(screen.getByRole('status')).toHaveTextContent('video id is not valid');
    // Nowhere to go: no button that does nothing.
    expect(screen.queryByRole('button', { name: 'Open in browser' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('says a demo clip has no video and points to the setting', async () => {
    const { user, onSettings } = open({ clips: [clip('a', { videoId: null, url: null })], demo: true });
    expect(screen.getByRole('status')).toHaveTextContent('This is a demo clip');
    await user.click(button('Open News & clips'));
    expect(onSettings).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Next clip' })).toBeNull();
  });

  it('steps through the list, one player at a time, and stops at the ends', async () => {
    const { user } = open();
    expect(button('Previous clip')).toHaveAttribute('aria-disabled', 'true');
    await user.click(button('Previous clip'));
    expect(playerFrame('Clip a')).toBeInTheDocument();
    await user.click(button('Next clip'));
    await user.click(button('Next clip'));
    expect(playerFrame('Clip c').src).toContain('/embed/video-c?');
    expect(frames()).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'Clip c' })).toHaveTextContent('3 of 3');
    expect(button('Next clip')).toHaveAttribute('aria-disabled', 'true');
    // The end of the list keeps focus where it was.
    expect(button('Next clip')).toHaveFocus();
  });

  it('forgets an error when another clip opens', async () => {
    const { user } = open();
    say(playerFrame('Clip a'), { event: 'onError', info: 100 });
    await user.click(button('Next clip'));
    expect(playerFrame('Clip b')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('closes with Escape and Close, and Tab reaches the player and stays in the dialog', async () => {
    const { user, onClose } = open();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(button('Close'));
    expect(onClose).toHaveBeenCalledTimes(2);
    // The frame sits between two of the dialog's own buttons, so Tab goes in and comes back out.
    const dialog = screen.getByRole('dialog');
    const order = [...dialog.querySelectorAll('button, iframe')];
    const at = order.indexOf(playerFrame('Clip a'));
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(order.length - 1);
    within(dialog).getByRole('button', { name: 'Open in browser' }).focus();
    await user.tab();
    expect(button('Close')).toHaveFocus();
  });
});
