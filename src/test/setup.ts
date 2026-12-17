import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { publishNewsArt } from '../lib/newsArtStore';

// jsdom has no canvas; demo tiles skip drawing when getContext returns null.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];

afterEach(() => {
  cleanup();
  // News thumbnails read the last published snapshot; each test starts with none.
  publishNewsArt(null);
});
