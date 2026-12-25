/** Talks to the worker. `ask` answers one question; `follow` answers only the latest of many. */
export function makeOracle() {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const waiting = new Map();
  let last = 0;
  worker.addEventListener('message', ({ data: { id, result, error } }) => {
    const { resolve, reject } = waiting.get(id);
    waiting.delete(id);
    if (error) reject(new Error(error));
    else resolve(result);
  });
  worker.addEventListener('error', (event) => {
    for (const { reject } of waiting.values()) reject(new Error(event.message || 'Il calcolo non è partito'));
    waiting.clear();
  });

  const ask = (kind, question = {}) =>
    new Promise((resolve, reject) => {
      waiting.set(++last, { resolve, reject });
      worker.postMessage({ id: last, kind, ...question });
    });

  /**
   * Moving the mouse asks faster than anyone can look: one question at a time, and the ones in between are dropped.
   * `passing`: only the hour has moved on since the question before, whose answer is still worth showing. While the
   * day plays there is a new question at every frame: on a slow phone no answer would ever be the latest.
   */
  function follow() {
    let busy = false, next = null, turn = 0;
    const run = async () => {
      busy = true;
      while (next) {
        const { kind, question, use, mine } = next;
        next = null;
        const result = await ask(kind, question);
        if (mine === turn || next) use(result, mine === turn);
      }
      busy = false;
    };
    return {
      ask(kind, question, use, passing = false) {
        if (!passing) turn++;
        next = { kind, question, use: (result, fresh) => fresh && use(result), mine: turn };
        if (!busy) run();
      },
      cancel() {
        next = null;
        turn++;
      },
    };
  }
  return { ask, follow };
}
