/**
 * Degradation matrix: what the guard does when the host is not the shape it
 * expects. Every case must end with "no crash, at worst less guarding" —
 * that is the failure-safety invariant (AGENTS.md §3.1).
 *
 * These are the cases a dsh upgrade is most likely to introduce: a service
 * that throws, a field that disappears, a value whose shape nobody documented.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { apply } from '../lib/index.js';

const SLOW_MS = 20;

/** @param {Record<string, any>} [options] */
function harness(options = {}) {
  /** @type {Map<string, Function[]>} */
  const listeners = new Map();
  /** @type {any[]} */
  const sections = [];
  const agent = { id: 'agent-1' };
  const ctx = {
    logger: () => ({ warn() {}, error() {} }),
    on(event, fn) {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
      return () => {};
    },
    get(name) {
      if (options.getThrows) throw new Error('ctx.get failed');
      if (name === 'sandboxPolicy' && options.sandbox !== false) {
        return {
          resolve() {
            if (options.resolveThrows) throw new Error('resolve failed');
            return { mode: options.mode ?? 'workspace-write' };
          },
        };
      }
      if (name === 'sessions' && options.sessions !== false) {
        return {
          get() {
            if (options.sessionsThrows) throw new Error('sessions failed');
            return { id: 's1' };
          },
        };
      }
      return undefined;
    },
    inject(_deps, callback) {
      callback(ctx);
    },
    systemPrompt:
      options.systemPrompt === 'missing'
        ? undefined
        : {
            section(section) {
              if (options.sectionThrows) throw new Error('section failed');
              sections.push(section);
            },
            getSectionOrder() {
              return 1010;
            },
          },
  };
  apply(ctx, { slowMs: SLOW_MS, mode: 'guard', ...options.config });
  return { listeners, sections, agent };
}

function waterfall(list = [], args = [], terminal) {
  let index = 0;
  const next = () => (index >= list.length ? terminal() : list[index++](...args, next));
  return next();
}

async function call(env, { command = 'Start-Sleep -Seconds 1', delay = 0, agent = env.agent, value = { kind: 'foreground' }, isError = false } = {}) {
  const exec = { callId: `c-${Math.random()}`, name: 'pwsh', arguments: { command }, agent, signal: new AbortController().signal };
  const pre = await waterfall(env.listeners.get('tools/pre-execute'), [exec], async () => ({ kind: 'allow' }));
  const result = await waterfall(env.listeners.get('tools/execute'), [exec], async () => {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    return { isError, value, content: [{ type: 'text', text: 'ok' }] };
  });
  const post = await waterfall(env.listeners.get('tools/post-execute'), [exec, result], async () => ({ kind: 'accept' }));
  return { pre, result, post };
}

test('a throwing sandboxPolicy.resolve only disables denial', async () => {
  const env = harness({ resolveThrows: true });
  const { pre, post } = await call(env, { command: 'Get-ChildItem . -Recurse', delay: SLOW_MS + 15 });
  assert.equal(pre.kind, 'allow', 'cannot prove confinement → never deny');
  assert.ok(post.additionalContexts, 'the timing channel still works');
});

test('a throwing session store falls back to the agentless policy', async () => {
  // Losing the session does not lose the mode: `resolve()` with no argument is
  // the documented agentless form and yields the deployment default.
  const env = harness({ sessionsThrows: true });
  const { pre } = await call(env, { command: 'Get-ChildItem . -Recurse', agent: { id: 'no-session' } });
  assert.equal(pre.kind, 'deny');
});

test('a throwing ctx.get never breaks apply', async () => {
  const env = harness({ getThrows: true });
  const { pre } = await call(env, { command: 'Get-ChildItem . -Recurse' });
  assert.equal(pre.kind, 'allow');
});

test('an unknown or missing result value does not crash', async () => {
  for (const value of [undefined, null, 'a string', 42, { kind: 'something-new' }, {}]) {
    const env = harness();
    const { post } = await call(env, { command: 'Start-Sleep -Seconds 1', delay: SLOW_MS + 15, value });
    assert.equal(post.kind, 'accept');
    assert.ok(post.additionalContexts, `slow notice expected for value=${JSON.stringify(value)}`);
  }
});

test('an error result without a value does not crash', async () => {
  const env = harness();
  const { post } = await call(env, { command: 'Start-Sleep -Seconds 1', isError: true, value: undefined });
  assert.equal(post.kind, 'accept');
});

test('a throwing systemPrompt.section leaves the hooks working', async () => {
  const env = harness({ sectionThrows: true });
  assert.equal(env.sections.length, 0);
  const { pre } = await call(env, { command: 'Get-ChildItem . -Recurse' });
  assert.equal(pre.kind, 'deny', 'hooks are independent of the section');
});

test('a missing systemPrompt service leaves the hooks working', async () => {
  const env = harness({ systemPrompt: 'missing' });
  assert.equal(env.sections.length, 0);
  const { pre } = await call(env, { command: 'Get-ChildItem . -Recurse' });
  assert.equal(pre.kind, 'deny');
});

test('a missing agent degrades to one shared bucket', async () => {
  const env = harness();
  const first = await call(env, { command: 'Get-ChildItem . -Recurse', agent: undefined });
  assert.equal(first.pre.kind, 'deny');
  const second = await call(env, { command: 'Get-ChildItem . -Recurse', agent: undefined });
  assert.equal(second.pre.kind, 'allow', 'deny-once still applies to the shared bucket');
});

test('a second workspace-write mode string is not guessed at', async () => {
  // Only the two documented confined modes allow denial; anything else is a no.
  const env = harness({ mode: 'something-else' });
  const { pre } = await call(env, { command: 'Get-ChildItem . -Recurse' });
  assert.equal(pre.kind, 'allow');
});
