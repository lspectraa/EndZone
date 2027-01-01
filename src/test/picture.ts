import { act } from '@testing-library/react';

/**
 * jsdom plays nothing, so no stream ever says how large it is. This puts a `<video>` of this size where
 * the player's picture was, and tells the tile that its metadata is in.
 */
export function showPicture(host: Element, width: number, height: number): HTMLVideoElement {
  for (const old of host.querySelectorAll('canvas, video')) old.remove();
  const video = document.createElement('video');
  resizePicture(video, width, height, false);
  host.prepend(video);
  act(() => void video.dispatchEvent(new Event('loadedmetadata')));
  return video;
}

/** The stream changes its size while it plays. */
export function resizePicture(video: HTMLVideoElement, width: number, height: number, tell = true): void {
  Object.defineProperty(video, 'videoWidth', { value: width, configurable: true });
  Object.defineProperty(video, 'videoHeight', { value: height, configurable: true });
  if (tell) act(() => void video.dispatchEvent(new Event('resize')));
}
