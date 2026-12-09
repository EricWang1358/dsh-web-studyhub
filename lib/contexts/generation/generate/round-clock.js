/* The time limit of a round of a coverage run. A COVERAGE RUN has `jobTimeoutMinutes` per ROUND (a long run is rounds on rounds, and each may take as long as a run
    did), and no limit as a whole:
   it ends by its stop conditions. A round that reaches its limit keeps the questions that passed review (they are saved as they pass) and the run goes on from there.
   The limit is the time the round WORKS: the clock stops when the pause is reached (no call is running) and goes on with what is left when the learner resumes, so a
   long pause never costs the round.
   The same holds for the `ms` a round records (what the projection of the time left is made of): the time it stood still in a pause is not in it. */

const ROUND_BUDGET_CODE = 'GENERATION_BUDGET';

/** @typedef {{draftId?: string | null, stage?: string}} RoundJob */
/** @typedef {{t0?: number | null}} RoundPlan */

/** `signal` is the job's, and the round's own while a round is armed. `plan` is read for when the round started (`plan.t0`).
 * @param {{job: RoundJob, controller: AbortController, plan?: RoundPlan | null, roundMs: number}} input
 */
export function createRoundClock({ job, controller, plan, roundMs }) {
  let signal = controller.signal;
  /** @type {AbortController | null} */
  let abort = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {(() => void) | undefined} */
  let link;
  let left = roundMs, since = 0, stopped = false, idleSince = 0, idleMs = 0;
  const now = () => Date.now();
  const start = () => {
    since = now();
    if (!(roundMs > 0)) return;
    timer = setTimeout(() => {
      job.stage = 'Time budget of this round reached; stopping workers';
      const minutes = Math.max(1, Math.round(roundMs / 60000));
      abort?.abort(Object.assign(new Error(`Generation reached its ${minutes}-minute budget for this round; approved questions were retained`), { code: ROUND_BUDGET_CODE }));
    }, left);
  };
  const stop = () => {
    if (!since) return;
    clearTimeout(timer);
    left = Math.max(1, left - Math.max(0, now() - since));
    since = 0;
    stopped = true;
  };
  return {
    get signal() { return signal; },
    workedMs() {
      const current = now();
      return Math.max(0, current - (plan?.t0 || current) - idleMs - (idleSince ? Math.max(0, current - idleSince) : 0));
    },
    idleMs() {
      const current = now();
      return Math.max(0, idleMs + (idleSince ? Math.max(0, current - idleSince) : 0));
    },
    /** Nothing is running: a pause was reached, or the queue holds the job after a model error. */
    hold() { idleSince ||= now(); stop(); },
    resume() {
      if (idleSince) { idleMs += Math.max(0, now() - idleSince); idleSince = 0; }
      if (stopped) { stopped = false; start(); }
    },
    /** A round begins: what it records as its time is counted from here. A round that begins while the clock is held (the queue holds the job, or a pause) is idle
        from here until it resumes: its idle span restarts here, so neither the wait before the round nor the hold after its start is counted as worked time. */
    restartMeasure() { idleMs = 0; idleSince = idleSince ? now() : 0; },
    arm() {
      abort = new AbortController();
      link = () => abort?.abort(controller.signal.reason);
      if (controller.signal.aborted) link(); else controller.signal.addEventListener('abort', link, { once: true });
      left = roundMs;
      stopped = false;
      start();
      signal = abort.signal;
    },
    disarm() {
      clearTimeout(timer);
      since = 0;
      stopped = false;
      if (link) controller.signal.removeEventListener('abort', link);
      signal = controller.signal;
    },
    /** A failure of the round that is its own limit, not a stop of the job. @param {unknown} failure */
    timedOut(failure) {
      if (!failure || controller.signal.aborted) return false;
      if (!abort?.signal.aborted) return abort?.signal.aborted;
      const reason = /** @type {unknown} */ (abort.signal.reason);
      return reason instanceof Error && 'code' in reason && reason.code === ROUND_BUDGET_CODE;
    },
    clear() { clearTimeout(timer); },
  };
}

/** One round, up to the point its failure is decided on. A single job is as it always was: the failure is the job's. A coverage run settles the round unless it is a
    stop, or a first round that left no draft behind.
 * @template Context, Fresh, Deck
 * @template {{job: RoundJob, plan?: RoundPlan | null, controller: AbortController,
 *   clock: ReturnType<typeof createRoundClock>, deck?: Deck}} Run
 * @param {Run} run @param {Context} ctx @param {{fresh: Fresh}} begun
 * @param {(run: Run, ctx: Context, fresh: Fresh) => Deck | PromiseLike<Deck>} step
 */
export async function runOneRound(run, ctx, begun, step) {
  const { job, plan, controller, clock } = run;
  if (plan) clock.arm();
  /** @type {unknown} */
  let failure = null;
  try { run.deck = await step(run, ctx, begun.fresh); } catch (error) { failure = error; }
  const timedOut = clock.timedOut(failure);
  if (plan) clock.disarm();
  if (failure && (!plan || controller.signal.aborted || !job.draftId)) throw failure;
  return { failure, timedOut };
}
