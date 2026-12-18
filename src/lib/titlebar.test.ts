import { renderHook, waitFor } from '@testing-library/react';
import { titlebarPlatform, useWindowChrome } from './titlebar';

const win = vi.hoisted(() => ({
  isFocused: vi.fn(async () => true),
  isMaximized: vi.fn(async () => false),
  onFocusChanged: vi.fn(async (_cb: (e: { payload: boolean }) => void) => () => undefined),
  onResized: vi.fn(async (_cb: () => void) => () => undefined),
  minimize: vi.fn(async () => undefined),
  toggleMaximize: vi.fn(async () => undefined),
  close: vi.fn(async () => undefined),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => win,
}));

describe('titlebar platform', () => {
  it('is windows or macOS only inside the desktop app', () => {
    expect(titlebarPlatform(true, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
    expect(titlebarPlatform(true, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('macos');
    expect(titlebarPlatform(true, 'Mozilla/5.0 (X11; Linux x86_64)')).toBe('other');
    expect(titlebarPlatform(true, 'Mozilla/5.0 (Linux; Android 14)')).toBe('other');
    expect(titlebarPlatform(false, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('other');
  });
});

describe('window chrome', () => {
  beforeEach(() => {
    win.isFocused.mockReset();
    win.isMaximized.mockReset();
    win.onFocusChanged.mockReset();
    win.onResized.mockReset();
    win.minimize.mockClear();
    win.toggleMaximize.mockClear();
    win.close.mockClear();
    win.isFocused.mockResolvedValue(true);
    win.isMaximized.mockResolvedValue(false);
    win.onFocusChanged.mockResolvedValue(() => undefined);
    win.onResized.mockResolvedValue(() => undefined);
  });

  it('does not touch the window on Linux, macOS or in the browser', () => {
    renderHook(() => useWindowChrome('other'));
    renderHook(() => useWindowChrome('macos'));
    expect(win.isFocused).not.toHaveBeenCalled();
    expect(win.minimize).not.toHaveBeenCalled();
  });

  it('follows focus and maximized, and the buttons call the window', async () => {
    let focus: (e: { payload: boolean }) => void = () => undefined;
    win.onFocusChanged.mockImplementation(async (cb) => {
      focus = cb;
      return () => undefined;
    });
    win.isMaximized.mockResolvedValue(true);
    const { result } = renderHook(() => useWindowChrome('windows'));
    await waitFor(() => expect(result.current.maximized).toBe(true));
    focus({ payload: false });
    await waitFor(() => expect(result.current.focused).toBe(false));
    result.current.minimize();
    result.current.close();
    expect(win.minimize).toHaveBeenCalledOnce();
    expect(win.close).toHaveBeenCalledOnce();
    win.isMaximized.mockResolvedValue(false);
    result.current.toggleMaximize();
    await waitFor(() => expect(result.current.maximized).toBe(false));
    expect(win.toggleMaximize).toHaveBeenCalledOnce();
  });
});
