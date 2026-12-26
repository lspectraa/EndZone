import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';
import { publishNewsArt } from '../lib/newsArtStore';

// jsdom has no canvas; demo tiles skip drawing when getContext returns null.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];

// A 60-card News page, and the first Live screen, can take longer than the default 1 s
// `findBy*` wait on a busy machine. The assertions stay the same; they just wait longer.
configure({ asyncUtilTimeout: 5_000 });

afterEach(() => {
  cleanup();
  // News thumbnails read the last published snapshot; each test starts with none.
  publishNewsArt(null);
});
