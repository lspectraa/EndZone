import type { Bridge } from '../bridge/types';
import type { Settings } from '../types';

/** Waits between reads that failed, in ms. The last one repeats. */
export const SETTINGS_RETRY_MS = [250, 500, 1000, 2000, 5000];
/** Reads that fail before the user is told. A page that beats the shell to it is over by then. */
export const SETTINGS_TELL_AFTER = 3;

/**
 * Read the saved settings, and keep trying until they are there. The UI starts on
 * `DEFAULT_SETTINGS`, so one failed read with no second one makes every saved choice (the ESPN
 * confirmation and the data source with it) look lost until the app is started again (ez-040).
 * Returns a stop function.
 */
export function loadSettings(
  bridge: Pick<Bridge, 'getSettings'>,
  onLoaded: (s: Settings) => void,
  onProblem: (message: string) => void,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  const read = () => {
    bridge.getSettings().then(
      (s) => {
        if (!stopped) onLoaded(s);
      },
      (e: unknown) => {
        if (stopped) return;
        failures += 1;
        if (failures === SETTINGS_TELL_AFTER) onProblem(e instanceof Error ? e.message : String(e));
        timer = setTimeout(read, SETTINGS_RETRY_MS[Math.min(failures, SETTINGS_RETRY_MS.length) - 1]);
      },
    );
  };
  read();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
