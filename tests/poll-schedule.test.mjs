import test from "node:test";
import assert from "node:assert/strict";
import {
  pollDelay,
  backoffDelay,
  reviewPollDelay,
  failureBackoffDelay,
  POLL_FAST_MS,
  FAILURE_BACKOFF_MAX_MS,
  REVIEW_POLL_MAX_MS,
} from "../ui/poll-schedule.js";

test("the panel polls quickly until the host has answered unchanged for a while", () => {
  assert.equal(pollDelay({ unchanged: 0 }), POLL_FAST_MS);
  assert.equal(pollDelay({ unchanged: 11 }), POLL_FAST_MS);
  assert.equal(pollDelay({ unchanged: 12 }), 5000);
  assert.equal(pollDelay({ unchanged: 47 }), 5000);
  assert.equal(pollDelay({ unchanged: 48 }), 10000);
  assert.equal(pollDelay({ unchanged: 5000 }), 10000, "never slower than ten seconds, so another writer's change shows within one poll");
});

test("a running job keeps the quick rhythm whatever the streak", () => {
  assert.equal(pollDelay({ unchanged: 500, running: true }), POLL_FAST_MS);
});

test("defaults are the quick rhythm", () => {
  assert.equal(pollDelay(), POLL_FAST_MS);
});

test("failureBackoffDelay doubles after the first failure up to FAILURE_BACKOFF_MAX_MS without speeding up slow polls", () => {
  assert.equal(failureBackoffDelay(POLL_FAST_MS, 0), POLL_FAST_MS);
  assert.equal(failureBackoffDelay(POLL_FAST_MS, 1), POLL_FAST_MS, "first transient failure retries promptly");
  assert.equal(failureBackoffDelay(POLL_FAST_MS, 2), 5000);
  assert.equal(failureBackoffDelay(POLL_FAST_MS, 3), 10000);
  assert.equal(failureBackoffDelay(POLL_FAST_MS, 4), 20000);
  assert.equal(failureBackoffDelay(POLL_FAST_MS, 5), FAILURE_BACKOFF_MAX_MS);
  assert.equal(failureBackoffDelay(POLL_FAST_MS, 1000), FAILURE_BACKOFF_MAX_MS, "large failure streaks stay finite and capped");
  assert.equal(failureBackoffDelay(60000, 3), 60000, "a base interval slower than the ceiling never speeds up on failure");
});

test("consecutive failures back off even when running is true across pollDelay, backoffDelay, and reviewPollDelay", () => {
  assert.equal(pollDelay({ running: true, failed: true, failures: 1 }), POLL_FAST_MS);
  assert.equal(pollDelay({ running: true, failed: true, failures: 2 }), 5000);
  assert.equal(pollDelay({ running: true, failed: true, failures: 3 }), 10000);
  assert.equal(pollDelay({ running: true, failed: true, failures: 5 }), FAILURE_BACKOFF_MAX_MS);
  assert.equal(pollDelay({ running: true, failed: false, failures: 0 }), POLL_FAST_MS);

  assert.equal(backoffDelay(1500, { running: true, failed: true, failures: 1 }), 1500);
  assert.equal(backoffDelay(1500, { running: true, failed: true, failures: 2 }), 3000);
  assert.equal(backoffDelay(1500, { running: true, failed: true, failures: 4 }), 12000);
  assert.equal(backoffDelay(1500, { running: true, failed: true, failures: 6 }), FAILURE_BACKOFF_MAX_MS);

  assert.equal(reviewPollDelay(4000, { running: true, failed: true, failures: 1 }), 4000);
  assert.equal(reviewPollDelay(4000, { running: true, failed: true, failures: 2 }), 8000);
  assert.equal(reviewPollDelay(4000, { running: true, failed: true, failures: 3 }), 16000);
  assert.equal(reviewPollDelay(4000, { running: true, failed: true, failures: 4 }), REVIEW_POLL_MAX_MS);
});

// How the library snapshot poll behaves in a browser (wake events, an in-flight request, a hidden panel, teardown, a stale
// library) is exercised in tests/wp2f-snapshot-poll.test.mjs, against the shared polling loop that App uses since #125.
