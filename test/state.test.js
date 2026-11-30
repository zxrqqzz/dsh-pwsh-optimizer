/**
 * Session state: bounded timing hand-off plus per-agent counters.
 * Until now this module had no direct test, so the eviction path and the
 * "consume exactly once" contract were unverified.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createStateStore, noteHit } from '../lib/state.js';

test('a timing is remembered and consumed exactly once', () => {
  const state = createStateStore();
  state.rememberTiming('call-1', 1234.5);
  assert.equal(state.takeTiming('call-1'), 1234.5);
  assert.equal(state.takeTiming('call-1'), undefined, 'second read must not see it again');
  assert.equal(state.timingCount(), 0);
});

test('non-string call ids and non-finite durations are ignored', () => {
  const state = createStateStore();
  state.rememberTiming(undefined, 10);
  state.rememberTiming({}, 10);
  state.rememberTiming('call-x', Number.NaN);
  assert.equal(state.timingCount(), 0);
  assert.equal(state.takeTiming('call-x'), undefined);
});

test('the timing map is bounded and drops the oldest entry', () => {
  const state = createStateStore();
  for (let i = 0; i < 300; i += 1) state.rememberTiming(`call-${i}`, i);
  assert.equal(state.timingCount(), 256);
  assert.equal(state.takeTiming('call-0'), undefined, 'oldest must be evicted');
  assert.equal(state.takeTiming('call-299'), 299, 'newest must survive');
});

test('state is per agent object', () => {
  const state = createStateStore();
  const a = { id: 'a' };
  const b = { id: 'b' };
  state.of(a).denied.add('rule-1');
  assert.equal(state.of(b).denied.has('rule-1'), false);
  assert.equal(state.of(a).denied.has('rule-1'), true);
});

test('a missing agent degrades to one shared bucket', () => {
  const state = createStateStore();
  state.of(undefined).denied.add('rule-x');
  assert.equal(state.of(null).denied.has('rule-x'), true);
  state.of(undefined).denied.delete('rule-x');
});

test('noteHit accumulates count, max, last and total', () => {
  const state = createStateStore();
  const session = state.of({ id: 'agent' });
  assert.equal(noteHit(session, 'r', 500), 1);
  assert.equal(noteHit(session, 'r', 2000), 2);
  assert.equal(noteHit(session, 'r', undefined), 3);
  const stats = session.hits.get('r');
  assert.equal(stats.count, 3);
  assert.equal(stats.maxMs, 2000);
  assert.equal(stats.lastMs, 2000, 'a missing duration keeps the previous last');
  assert.equal(stats.totalMs, 2500);
});
