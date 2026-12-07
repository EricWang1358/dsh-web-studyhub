import React from 'react';
import HomeActivity, { HomeDrafts } from './HomeActivity.jsx';
import FirstRunLineView from '../first-run/FirstRunLine.jsx';
import { useFirstDeck } from '../first-run/use-first-deck.js';
import CourseCompanionsBar from '../companions/CourseCompanionsBar.jsx';

export { HomeActivity, HomeDrafts, CourseCompanionsBar };

/**
 * First-run line wrapper that runs `useFirstDeck` inside the on-demand chunk (#2388) so returning
 * learners (with >= 1 own deck) never pay for `TokenUsage`, `generate-form`, or `first-run.css`.
 * Callers that already supply `plan` (unit tests / custom embeddings) bypass the hook's estimate call.
 */
export function FirstRunLineWithDeck({ data, line, form, sample, sampleBusy, todayLabel, jobs, on, plan, deckProps }) {
  const computed = useFirstDeck(
    plan === undefined && deckProps
      ? {
          data,
          gen: deckProps.gen,
          setGen: deckProps.setGen,
          deck: line?.show ? line.steps[2] : null,
          reasoningEffort: deckProps.reasoningEffort,
          services: deckProps.services,
        }
      : { data: null, gen: null, deck: null },
  );
  const activePlan = plan !== undefined ? plan : (deckProps ? computed : null);
  const mergedOn = plan === undefined && deckProps && !on?.generate ? { ...on, generate: computed.start } : on;
  return (
    <FirstRunLineView
      line={line}
      form={form}
      sample={sample}
      sampleBusy={sampleBusy}
      todayLabel={todayLabel}
      jobs={jobs}
      on={mergedOn}
      plan={activePlan}
    />
  );
}
