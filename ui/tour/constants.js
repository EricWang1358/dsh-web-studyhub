/* Lightweight constants shared by the first-run line, tour progress storage and tour step registry
   so initial load never pulls ui/tour/steps.js (32 KB) until a tour actually starts or resumes. */

/** Which order of the full tour's list a paused full tour's step belongs to (ui/tour/progress.js). It goes up when steps move or are put before others:
    the step a learner paused on then no longer says which steps they have seen. (1, never written down, is the order before 5.4.1.) */
export const FULL_TOUR_ORDER = 2;

/** How many steps the short tour has once the sample is loaded (the number the welcome page may say): one of its two last steps is shown.
    Verified against TOUR_STEPS in tests/perf-first-load.test.mjs & tests/wp29-tour-refresh.test.mjs. */
export const CORE_TOUR_LENGTH = 7;
