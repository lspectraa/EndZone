import { act, renderHook } from '@testing-library/react';
import {
  defaultPicture,
  loadPicture,
  ownPicture,
  pictureHint,
  pictureLabel,
  saveDefaultPicture,
  savePicture,
  usePictures,
} from './picture';

const KEY = 'endzone.picture';

describe('picture crop', () => {
  beforeEach(() => localStorage.removeItem(KEY));
  afterEach(() => vi.restoreAllMocks());

  it('starts on fill and remembers a stream on its own', () => {
    expect(loadPicture('tile:0')).toBe('fill');
    savePicture('src-1', 'stretch');
    expect(loadPicture('src-1')).toBe('stretch');
    // ez-071: a pick is that stream's only. The others stay on the default.
    expect(loadPicture('src-2')).toBe('fill');
    savePicture('src-2', '43');
    expect(loadPicture('src-1')).toBe('stretch');
    expect(loadPicture('src-2')).toBe('43');
    expect(defaultPicture()).toBe('fill');
    expect(pictureLabel('43')).toBe('4:3');
    expect(pictureHint('fit')).toBe('Whole picture');
  });

  it('ignores a stored value that is not a crop mode', () => {
    localStorage.setItem(KEY, JSON.stringify({ mode: 'cinema', bySource: { a: 'fit', c: 'wide' } }));
    expect(loadPicture('a')).toBe('fit');
    expect(loadPicture('b')).toBe('fill');
    expect(ownPicture('c')).toBeNull();
    localStorage.setItem(KEY, '{');
    expect(loadPicture('a')).toBe('fill');
  });

  it("uses the caller's default until one is set (the phone shows the whole picture)", () => {
    expect(loadPicture('tile:0', 'fit')).toBe('fit');
    savePicture('src-1', 'zoom');
    expect(loadPicture('src-1', 'fit')).toBe('zoom');
    expect(loadPicture('src-9', 'fit')).toBe('fit');
    saveDefaultPicture('169');
    expect(loadPicture('src-9', 'fit')).toBe('169');
  });

  it('follows later changes of the default only without a picture of its own (ez-071)', () => {
    savePicture('src-1', '43');
    saveDefaultPicture('stretch');
    expect(loadPicture('src-1')).toBe('43');
    expect(loadPicture('src-2')).toBe('stretch');
    saveDefaultPicture('fit');
    expect(loadPicture('src-1')).toBe('43');
    expect(loadPicture('src-2')).toBe('fit');
    // Use default: the setting as it is now, and as it changes from here on.
    savePicture('src-1', null);
    expect(ownPicture('src-1')).toBeNull();
    expect(loadPicture('src-1')).toBe('fit');
    saveDefaultPicture('zoom');
    expect(loadPicture('src-1')).toBe('zoom');
  });

  it('keeps an own picture that is the same as the default', () => {
    savePicture('src-1', 'fill');
    expect(ownPicture('src-1')).toBe('fill');
    saveDefaultPicture('fit');
    expect(loadPicture('src-1')).toBe('fill');
  });

  it('reads what was saved before ez-071: the last pick is the default, each stream keeps its own', () => {
    localStorage.setItem(KEY, JSON.stringify({ mode: 'stretch', bySource: { a: 'fit', b: 'stretch' } }));
    expect(loadPicture('a')).toBe('fit');
    expect(loadPicture('new')).toBe('stretch');
    savePicture('a', null);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ mode: 'stretch', bySource: { b: 'stretch' } });
  });

  it('keeps the 40 newest picks, and a stream picked again is new', () => {
    for (let i = 0; i < 40; i++) savePicture(`s${i}`, 'fit');
    savePicture('s0', 'zoom');
    savePicture('s40', 'fit');
    expect(ownPicture('s0')).toBe('zoom');
    expect(ownPicture('s1')).toBeNull();
    expect(ownPicture('s2')).toBe('fit');
  });

  it('tells whoever is showing pictures, and gives the same object until something changes', () => {
    const { result, rerender } = renderHook(() => usePictures());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
    act(() => saveDefaultPicture('zoom'));
    expect(loadPicture('any', 'fill', result.current)).toBe('zoom');
  });

  it('holds a choice for this session when it cannot be saved', () => {
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    savePicture('src-1', 'zoom');
    expect(loadPicture('src-1')).toBe('zoom');
    full.mockRestore();
    // The next one that can be saved takes the earlier choice along.
    savePicture('src-2', 'fit');
    expect(JSON.parse(localStorage.getItem(KEY)!).bySource).toEqual({ 'src-1': 'zoom', 'src-2': 'fit' });
  });
});
