/* Start a round from another page and keep a way back. The 期末一周 card uses this for 练 5 道 (ui/app/page-views.jsx). */
export function practiseRound({ intents, learn, session }, scope) {
  const origin = learn.captureContext();
  intents.practice(scope, { fresh: false, then: (run) => { learn.rememberContext(origin); session.enterRun(run); } });
}
