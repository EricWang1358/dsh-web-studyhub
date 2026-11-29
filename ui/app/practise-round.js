/* A round of chosen questions started from a page, with a way back to where it was started: the 期末一周 card's 练 5 道 (ui/app/page-views.jsx) and the
   Today strip's 会掉 round (#894, ui/board/TodayFocusStrip.jsx) start through this one path. `app`: the intents, learn and session of ui/app/app-context.js. */
export function practiseRound({ intents, learn, session }, scope) {
  const origin = learn.captureContext();
  // The service resolves a board reference against the current library at launch. Other callers already have their scope.
  const bound = scope?.boardStudyRef ? scope : undefined;
  return intents.practice(bound ? undefined : scope, {
    fresh: false, ...(bound && { extra: bound }), then: (run) => { learn.rememberContext(origin); session.enterRun(run); },
  });
}
