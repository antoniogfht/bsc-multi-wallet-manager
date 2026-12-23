/**
 * Web version only: whether the user allowed networks and RPCs of their own. Without it the core runs in a worker that
 * may contact a fixed list of servers; with it, in a second worker that may contact any https address.
 */

const STORAGE_KEY = 'own-networks';

export function ownNetworksAllowed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

/** The policy of a running worker cannot change, so the page starts again. */
export function allowOwnNetworks(on: boolean): void {
  if (on) window.localStorage.setItem(STORAGE_KEY, 'on');
  else window.localStorage.removeItem(STORAGE_KEY);
  window.location.reload();
}
