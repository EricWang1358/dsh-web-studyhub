/* Start a round from another page, keeping a way back to the originating context. */
export function practiseRound({ intents, learn, session }, scope, { originDetails, extra } = {}) {
  const origin = learn.captureContext(originDetails);
  return intents.practice(scope, { fresh: false, extra, then: (run) => { learn.rememberContext(origin); session.enterRun(run); } });
}
