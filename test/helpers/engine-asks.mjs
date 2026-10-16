// test/helpers/engine-asks.mjs - what platform-api's engine does with a role
// step that answers held "drafting" (fix round 4, D-ROLE-STEP-TIMEOUT): the
// product drafts in the background (its defer seam, stubbed here to queue the
// work), wakes the run (POST /internal/flows/resume, stubbed fetch), and the
// engine asks the step again. Tests that are about what the draft comes to use
// these wrapped handlers; tests about the 15 seconds use the raw ones.

/** The stubbed seams: a defer that queues, and a fetch that records the wake-ups. */
export function backgroundSeams() {
  const deferred = [];
  const wakes = [];
  return {
    deferred,
    wakes,
    env: { PLATFORM_API_URL: 'https://platform.test', PLATFORM_INTERNAL_TOKEN: 'platform-token' },
    defer: (fn) => { deferred.push(fn); },
    fetchImpl: async (url, init) => {
      wakes.push({ url, token: init?.headers?.['x-internal-token'], body: JSON.parse(init?.body || '{}') });
      return { status: 200 };
    },
    /** Run every queued background draft, in order. */
    async drain() {
      while (deferred.length) await deferred.shift()();
    },
  };
}

/**
 * Wrap the role handlers the way the engine asks them: a held "drafting"
 * answer runs the queued background draft, then the step is asked again.
 * @returns {{ h: object, drafting: object[] }} the wrapped handlers and every drafting answer seen
 */
export function engineAsks(raw, seams, keys = ['run-role', 'ask-web-writer', 'ask-review-replies']) {
  const drafting = [];
  const h = { ...raw };
  for (const k of keys) {
    if (typeof raw[k] !== 'function') continue;
    h[k] = async (body) => {
      const first = await raw[k](body);
      if (!(first?.body?.held === true && first.body.outcome === 'drafting' && seams.deferred.length)) return first;
      drafting.push(first.body);
      await seams.drain();
      return raw[k](body);
    };
  }
  return { h, drafting };
}
