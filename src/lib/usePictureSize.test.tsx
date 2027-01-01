import { act, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resizePicture, showPicture } from '../test/picture';
import { usePictureSize } from './usePictureSize';

function Host() {
  const ref = useRef<HTMLDivElement>(null);
  const size = usePictureSize(ref);
  return (
    <>
      <div ref={ref} data-testid="host" />
      <output>{size ? `${size.w}x${size.h}` : 'unknown'}</output>
    </>
  );
}
const told = () => screen.getByRole('status').textContent;

describe('usePictureSize', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('has the size once the stream says it, and follows it', () => {
    render(<Host />);
    expect(told()).toBe('unknown');
    const video = showPicture(screen.getByTestId('host'), 1280, 720);
    expect(told()).toBe('1280x720');
    resizePicture(video, 1920, 1080);
    expect(told()).toBe('1920x1080');
    // A reload after a freeze starts the same stream over. Its picture is where it was.
    resizePicture(video, 0, 0);
    expect(told()).toBe('1920x1080');
  });

  it('forgets it when another player comes or the player goes', async () => {
    render(<Host />);
    const host = screen.getByTestId('host');
    showPicture(host, 1280, 720);
    await act(async () => host.replaceChildren(document.createElement('video')));
    await waitFor(() => expect(told()).toBe('unknown'));
    showPicture(host, 640, 480);
    expect(told()).toBe('640x480');
    await act(async () => host.replaceChildren());
    await waitFor(() => expect(told()).toBe('unknown'));
  });

  it('goes by the box of a canvas, which has a size of its own before it is drawn', async () => {
    let seen: (() => void) | undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          seen = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    render(<Host />);
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: 456 }, clientHeight: { value: 205 } });
    expect([canvas.width, canvas.height]).toEqual([300, 150]);
    await act(async () => screen.getByTestId('host').append(canvas));
    act(() => seen!());
    expect(told()).toBe('456x205');
  });

  it('knows nothing of a tile without a picture of its own', () => {
    render(<Host />);
    screen.getByTestId('host').append(document.createElement('iframe'));
    expect(told()).toBe('unknown');
  });
});
