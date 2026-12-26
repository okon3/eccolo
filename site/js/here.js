// Where you are. The position never leaves the page.
import { toMetres } from './ground.js';

const SETTLE = 9000; // The first fix is often a guess: for a while a better one can still change the stop.

/**
 * `arrived(place, settling)`: a position. While it is settling, it is worth choosing the stop again.
 * `failed(why)`: 'denied', 'insecure' or 'lost'.
 */
export function makeHere({ arrived, failed }) {
  let watch = null, until = 0, best = Infinity, place = null;

  function stop() {
    if (watch !== null) navigator.geolocation.clearWatch(watch);
    watch = null;
  }
  function start() {
    stop();
    watch = navigator.geolocation.watchPosition(
      ({ coords: { latitude, longitude, accuracy } }) => {
        const settling = Date.now() < until && accuracy < best;
        if (settling) best = accuracy * 0.8;
        place = { ...toMetres(latitude, longitude), accuracy, at: Date.now() };
        arrived(place, settling);
      },
      ({ code }) => {
        const asked = best === Infinity;
        if (code === 1) stop();
        if (asked) failed(code === 1 ? 'denied' : 'lost');
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 5000 },
    );
  }

  return {
    /** Somebody asked, or the page has just been opened. */
    find() {
      if (!isSecureContext || !navigator.geolocation) return failed('insecure');
      until = Date.now() + SETTLE;
      best = Infinity;
      start();
    },
    /** A stop was chosen by hand: the dot goes on moving, the stop stays. */
    settle() {
      until = 0;
    },
    pause: stop,
    resume: () => place && watch === null && start(),
    /** Whether the page may look without the browser asking. */
    allowed: async () => (await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null))?.state === 'granted',
    get place() {
      return place;
    },
  };
}
