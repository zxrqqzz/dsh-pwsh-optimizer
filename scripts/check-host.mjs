#!/usr/bin/env node
/**
 * Host-contract check: the cheapest possible answer to "did a dsh upgrade
 * break this plugin?" without loading the host.
 *
 * Nothing here imports the host. It reads the *installed* dsh package's
 * declaration files and a couple of bundled sources and asserts the contracts
 * `lib/` actually uses:
 *
 *   1. tools/pre-execute | tools/execute | tools/post-execute
 *   2. PreToolDecision / PostToolDecision carry what we build and read
 *   3. systemPrompt.section + getSectionOrder
 *   4. ctx.sandboxPolicy.resolve({ session })
 *   5. the `pwsh` tool, its sandboxPolicy use, and the promoted-timeout shape
 *   6. message source `form: 'notice'` carrying a `summary`
 *
 * IMPORTANT: files are searched by DIRECTORY, not by exact path. In dsh
 * 0.2.1-rc.2 the three pipeline events lived in `lib/types/index.d.ts`; by
 * 0.2.2-rc.5 they live in `lib/types/events.d.ts`. Pinning a file path would
 * report a false failure for a purely cosmetic move.
 *
 * Usage:
 *   node scripts/check-host.mjs                 # auto-detect the installed dsh
 *   node scripts/check-host.mjs --dsh D:\path   # point at a specific install
 *   DSH_INSTALL_DIR=... node scripts/check-host.mjs
 *
 * Exit code 0 = every contract present, 1 = at least one missing (with the
 * exact needle it looked for).
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** @param {string} path */
function readOrNull(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Concatenate every file under `dir` whose name passes `match`.
 * @param {string} dir
 * @param {(name: string) => boolean} match
 * @returns {string | null} null when the directory holds no matching file
 */
function readTree(dir, match) {
  /** @type {string[]} */
  const chunks = [];
  /** @param {string} current */
  const walk = (current) => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else if (entry.isFile() && match(entry.name)) {
        try {
          if (statSync(path).size > 4_000_000) continue;
        } catch {
          continue;
        }
        const text = readOrNull(path);
        if (text !== null) chunks.push(text);
      }
    }
  };
  walk(dir);
  return chunks.length === 0 ? null : chunks.join('\n');
}

/** @returns {string[]} */
function candidateRoots() {
  const roots = [];
  const envDir = process.env.DSH_INSTALL_DIR;
  if (envDir) roots.push(envDir);
  const { APPDATA, LOCALAPPDATA, ProgramFiles } = process.env;
  if (APPDATA) roots.push(join(APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh'));
  if (LOCALAPPDATA) roots.push(join(LOCALAPPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh'));
  if (ProgramFiles) roots.push(join(ProgramFiles, 'nodejs', 'node_modules', '@deepseek-ai', 'dsh'));
  roots.push('/usr/local/lib/node_modules/@deepseek-ai/dsh');
  roots.push('/usr/lib/node_modules/@deepseek-ai/dsh');
  roots.push(join(homedir(), '.npm-global', 'lib', 'node_modules', '@deepseek-ai', 'dsh'));
  roots.push(join(homedir(), '.local', 'share', 'pnpm', 'global', '5', 'node_modules', '@deepseek-ai', 'dsh'));
  // nvm / fnm style layouts
  const nvm = join(homedir(), '.nvm', 'versions', 'node');
  try {
    for (const version of readdirSync(nvm)) roots.push(join(nvm, version, 'lib', 'node_modules', '@deepseek-ai', 'dsh'));
  } catch {
    /* unreadable nvm dir: nothing to add */
  }
  return roots;
}

/** @returns {string | undefined} */
function resolveDshRoot() {
  const argv = process.argv.slice(2);
  const flag = argv.indexOf('--dsh');
  if (flag !== -1 && argv[flag + 1]) {
    const given = argv[flag + 1];
    return existsSync(join(given, 'package.json')) ? given : undefined;
  }
  for (const root of candidateRoots()) {
    if (root && existsSync(join(root, 'package.json'))) return root;
  }
  return undefined;
}

/**
 * One contract check. `dir` + `match` locate the text; `needles` must all appear.
 * @typedef {{ id: string, what: string, dir: (root: string) => string, match: (name: string) => boolean, needles: string[] }} Check
 */

/** @type {Check[]} */
const CHECKS = [
  {
    id: 'tools-hooks',
    what: 'tools/pre-execute · tools/execute · tools/post-execute',
    dir: (root) => join(root, 'node_modules', '@deepseek-ai', 'dsh-tools', 'lib'),
    match: (name) => name.endsWith('.d.ts'),
    needles: ["'tools/pre-execute'", "'tools/execute'", "'tools/post-execute'"],
  },
  {
    id: 'tool-decisions',
    what: 'Pre/PostToolDecision shape we build and read',
    dir: (root) => join(root, 'node_modules', '@deepseek-ai', 'dsh-tools', 'lib'),
    match: (name) => name.endsWith('.d.ts'),
    needles: ['PreToolDecision', 'PostToolDecision', 'additionalContexts'],
  },
  {
    id: 'prompt-section',
    what: 'systemPrompt.section + getSectionOrder',
    dir: (root) => join(root, 'node_modules', '@deepseek-ai', 'dsh-system-prompt', 'lib'),
    match: (name) => name.endsWith('.d.ts'),
    needles: ['section(section:', 'getSectionOrder('],
  },
  {
    id: 'sandbox-policy',
    what: 'ctx.sandboxPolicy.resolve(request)',
    dir: (root) => join(root, 'node_modules', '@deepseek-ai', 'dsh-sandbox-policy', 'lib'),
    match: (name) => name.endsWith('.d.ts'),
    needles: ['resolve(request'],
  },
  {
    id: 'pwsh-tool',
    what: 'the pwsh tool + sandboxPolicy + promoted-timeout shape',
    dir: (root) => join(root, 'node_modules', '@deepseek-ai', 'dsh-tool-pwsh', 'lib'),
    match: (name) => name.endsWith('.js'),
    needles: ['name: "pwsh"', 'sandboxPolicy', 'systemPrompt.section', 'kind: "promoted"'],
  },
  {
    id: 'notice-source',
    what: "message source form 'notice' with a summary",
    dir: (root) => join(root, 'node_modules', '@deepseek-ai', 'dsh-llm', 'lib', 'types'),
    match: (name) => name.endsWith('.d.ts'),
    needles: ["form: 'notice'", 'summary: string'],
  },
];

function main() {
  const root = resolveDshRoot();
  if (root === undefined) {
    console.error('check-host: could not find an installed dsh. Pass --dsh <path> or set DSH_INSTALL_DIR.');
    for (const candidate of candidateRoots()) console.error(`  tried: ${candidate}`);
    return 2;
  }

  const manifest = readOrNull(join(root, 'package.json'));
  let version = '(unknown)';
  try {
    version = JSON.parse(manifest ?? '{}').version ?? version;
  } catch {
    /* keep unknown */
  }

  console.log(`dsh runtime: ${version}`);
  console.log(`dsh root:    ${root}`);
  console.log('');

  let failures = 0;
  for (const check of CHECKS) {
    const dir = check.dir(root);
    const text = readTree(dir, check.match);
    if (text === null) {
      console.log(`  FAIL  ${check.id.padEnd(15)} no matching files under: ${dir}`);
      failures += 1;
      continue;
    }
    const missing = check.needles.filter((needle) => !text.includes(needle));
    if (missing.length === 0) {
      console.log(`  ok    ${check.id.padEnd(15)} ${check.what}`);
    } else {
      failures += 1;
      console.log(`  FAIL  ${check.id.padEnd(15)} ${check.what}`);
      for (const needle of missing) console.log(`          missing needle: ${needle}   (searched ${dir})`);
    }
  }

  console.log('');
  if (failures === 0) {
    console.log(`check-host: all ${CHECKS.length} contracts present — safe to keep using this plugin on dsh ${version}.`);
    return 0;
  }
  console.log(`check-host: ${failures}/${CHECKS.length} contract(s) missing on dsh ${version}.`);
  console.log('  The plugin degrades by itself (every read is feature-detected), but the affected channel may go silent.');
  console.log('  Fix: adapt lib/compat.js + lib/index.js to the new host, then bump the minor version (docs/07 §3).');
  return 1;
}

process.exitCode = main();
