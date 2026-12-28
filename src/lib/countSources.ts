import type { Bridge } from '../bridge/types';

/**
 * How many streams are saved. The app asks every few seconds, so the desktop and phone shells answer
 * with the number; the whole list can be hundreds of kilobytes (ez-039).
 */
export async function countSources(bridge: Pick<Bridge, 'listSources' | 'sourceCount'>): Promise<number> {
  if (bridge.sourceCount) return bridge.sourceCount();
  return (await bridge.listSources()).sources.length;
}
