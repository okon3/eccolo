// Where the buses really are. TPER's Hello Bus doesn't answer pages of other sites, so our own server asks for us
// (tools/hellobus.mjs). Where there is no such server the timetable is all there is, and nothing breaks.
const FRESH = 25_000, STALE = 100_000, REST = 60_000;

/** `changed` is called when there is something new. */
export function makeLive(changed) {
  const known = new Map(), asking = new Set();
  let missing = false, resting = 0;

  async function ask(stop, line, key) {
    asking.add(key);
    try {
      const response = await fetch(`passaggi?fermata=${encodeURIComponent(stop)}&linea=${encodeURIComponent(line)}`, { signal: AbortSignal.timeout(9000) });
      if (response.status === 404) missing = true;
      if (!response.ok) throw new Error(response.status);
      known.set(key, { at: Date.now(), buses: (await response.json()).buses });
      changed();
    } catch {
      resting = Date.now() + REST;
    } finally {
      asking.delete(key);
    }
  }

  return {
    /** What is on the page now, as [stop code, line]. Call it often: it asks only what it doesn't know yet. */
    want(list) {
      if (missing || Date.now() < resting) return;
      for (const [stop, line] of list) {
        const key = `${stop}|${line}`;
        if (asking.has(key) || Date.now() - (known.get(key)?.at ?? 0) < FRESH) continue;
        ask(stop, line, key);
      }
    },
    /** The next buses of a line at a stop: hour and minute, and whether a satellite sees them. Null if we don't know. */
    buses(stop, line) {
      const it = known.get(`${stop}|${line}`);
      return it && Date.now() - it.at < STALE ? it.buses : null;
    },
  };
}
