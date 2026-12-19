import { loadPicture, pictureHint, pictureLabel, savePicture } from './picture';

describe('picture crop', () => {
  beforeEach(() => localStorage.removeItem('endzone.picture'));

  it('starts on fill and remembers a stream on its own', () => {
    expect(loadPicture('tile:0')).toBe('fill');
    savePicture('src-1', 'stretch');
    expect(loadPicture('src-1')).toBe('stretch');
    expect(loadPicture('src-2')).toBe('stretch');
    savePicture('src-2', '43');
    expect(loadPicture('src-1')).toBe('stretch');
    expect(loadPicture('src-2')).toBe('43');
    expect(pictureLabel('43')).toBe('4:3');
    expect(pictureHint('fit')).toBe('Whole picture');
  });

  it('ignores a stored value that is not a crop mode', () => {
    localStorage.setItem('endzone.picture', JSON.stringify({ mode: 'cinema', bySource: { a: 'fit' } }));
    expect(loadPicture('a')).toBe('fit');
    expect(loadPicture('b')).toBe('fill');
  });

  it("uses the caller's default until a crop is picked (the phone shows the whole picture)", () => {
    expect(loadPicture('tile:0', 'fit')).toBe('fit');
    savePicture('src-1', 'zoom');
    expect(loadPicture('src-1', 'fit')).toBe('zoom');
    expect(loadPicture('src-9', 'fit')).toBe('zoom');
  });
});
