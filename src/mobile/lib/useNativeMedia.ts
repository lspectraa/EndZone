import { useCallback, useEffect, useRef, useState } from 'react';
import type { Insets, NativeEvent, NativeMedia, NativeState } from '../../bridge/mobileNative';

export interface MediaSessionInfo {
  /** A game is playing with sound (or would be, but for the mute): keep the session up. */
  active: boolean;
  title: string;
  subtitle: string;
  muted: boolean;
}

interface Options {
  media: NativeMedia;
  session: MediaSessionInfo;
  /** Background audio is on (Settings › Playback › Phone). */
  background: boolean;
  /** Auto picture-in-picture when leaving the app. */
  pipAllowed: boolean;
  /** Notification / headset / PiP buttons: mute or unmute everything. */
  onMute: (muted: boolean) => void;
  /** The session's Stop button: mute and drop the session. */
  onStop: () => void;
  /** An event to the focus policy (phase 4 hook-in). */
  onFocus?: (state: 'gain' | 'loss' | 'loss_transient' | 'duck') => void;
  /** Browser preview: `?pip=1` draws the PiP layout. */
  forcePip?: boolean;
  /** Browser preview: `?saver=1`, as if the phone's battery saver were on. */
  forceSaver?: boolean;
}

export interface NativeView {
  available: boolean;
  pip: boolean;
  pipSupported: boolean;
  /** Phone media volume (STREAM_MUSIC) and its maximum; null where there is no phone. */
  systemVolume: number | null;
  systemMax: number | null;
  notifications: NativeState['notifications'];
  /** The phone's battery saver is on. */
  powerSave: boolean;
  background: boolean;
  setSystemVolume: (level: number) => void;
  enterPip: () => void;
  requestNotifications: () => void;
  /** Hide or show the system bars (the phone's full screen). */
  immersive: boolean;
  setImmersive: (on: boolean) => void;
  /** Keep the screen on, or let it time out again (ez-055). */
  setKeepAwake: (on: boolean) => void;
}

/** Writes the phone's system-bar and cutout insets into CSS (env() is unreliable in the WebView). */
export function applyInsets(i: Insets, root: HTMLElement = document.documentElement): void {
  root.style.setProperty('--m-native-top', `${i.top}px`);
  root.style.setProperty('--m-native-bottom', `${i.bottom}px`);
  root.style.setProperty('--m-native-left', `${i.left}px`);
  root.style.setProperty('--m-native-right', `${i.right}px`);
}

/** The Android media plugin, seen from the phone UI: session, PiP, insets, phone volume. */
export function useNativeMedia(o: Options): NativeView {
  const { media } = o;
  const [state, setState] = useState<NativeState | null>(null);
  const [pip, setPip] = useState(false);
  const [background, setBackground] = useState(false);
  const [immersive, setImmersiveState] = useState(false);
  // The phone features turn on once the plugin answers `get_state` (E9: no blind calls).
  const [ready, setReady] = useState(false);
  const cb = useRef(o);
  cb.current = o;

  const take = useCallback((s: NativeState | null) => {
    if (!s) return;
    setState(s);
    setPip(s.pip);
    applyInsets(s.insets);
  }, []);

  useEffect(() => {
    if (!media.available) return;
    let live = true;
    void media.command({ type: 'get_state' }).then((s) => {
      take(s);
      if (live) setReady(s !== null);
    });
    const off = media.subscribe((e: NativeEvent) => {
      switch (e.type) {
        case 'pip':
          setPip(e.active);
          break;
        case 'insets':
          applyInsets(e.insets);
          setState((s) => (s ? { ...s, insets: e.insets } : s));
          break;
        case 'volume':
          setState((s) => (s ? { ...s, systemVolume: e.level, systemMax: e.max } : s));
          break;
        case 'power_save':
          setState((s) => (s ? { ...s, powerSave: e.on } : s));
          break;
        case 'notifications':
          setState((s) => (s ? { ...s, notifications: e.state } : s));
          break;
        case 'media_action':
          if (e.action === 'stop') cb.current.onStop();
          else if (e.action === 'mute') cb.current.onMute(true);
          else if (e.action === 'unmute') cb.current.onMute(false);
          else cb.current.onMute(!cb.current.session.muted);
          break;
        case 'noisy':
          // Headphones out: mute before the speaker plays.
          cb.current.onMute(true);
          break;
        case 'focus':
          cb.current.onFocus?.(e.state);
          break;
        case 'lifecycle':
          setBackground(e.state === 'background');
          break;
      }
    });
    return () => {
      live = false;
      off();
    };
  }, [media, take]);

  // Keep the phone's media session in step with what plays.
  const { active, title, subtitle, muted } = o.session;
  const sessionOn = active && o.background;
  useEffect(() => {
    if (!ready) return;
    void media.command({ type: 'set_session', active: sessionOn, title, subtitle, muted }).then(take);
  }, [media, ready, sessionOn, title, subtitle, muted, take]);

  useEffect(() => {
    if (!ready) return;
    void media.command({ type: 'set_pip', allowed: o.pipAllowed && active }).then(take);
  }, [media, ready, o.pipAllowed, active, take]);

  return {
    available: ready,
    pip: pip || !!o.forcePip,
    pipSupported: state?.pipSupported ?? false,
    systemVolume: state ? state.systemVolume : null,
    systemMax: state ? state.systemMax : null,
    notifications: state?.notifications ?? 'unknown',
    powerSave: (state?.powerSave ?? false) || !!o.forceSaver,
    background,
    setSystemVolume: useCallback(
      (level: number) => void media.command({ type: 'set_system_volume', level }).then(take),
      [media, take],
    ),
    enterPip: useCallback(() => void media.command({ type: 'enter_pip' }).then(take), [media, take]),
    immersive,
    setImmersive: useCallback(
      (on: boolean) => {
        setImmersiveState(on);
        void media.command({ type: 'set_immersive', on }).then(take);
      },
      [media, take],
    ),
    setKeepAwake: useCallback(
      (on: boolean) => void media.command({ type: 'set_keep_awake', on }).then(take),
      [media, take],
    ),
    requestNotifications: useCallback(
      () => void media.command({ type: 'request_notifications' }).then(take),
      [media, take],
    ),
  };
}
