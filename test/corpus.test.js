/**
 * Golden corpus: realistic PowerShell commands and the decision each must get.
 *
 * `samples` inside `rules.json` proves each regex against its own rule. This
 * file proves the COMBINATION: statement splitting, comment/string stripping,
 * allowlist vs rules, case-insensitivity, aliases, and commands that must never
 * be flagged.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { compileRules, isAllowlisted, matchRules, rankOf } from '../lib/rules.js';
import { statementsOf } from '../lib/strip.js';

const doc = JSON.parse(readFileSync(fileURLToPath(new URL('../rules/rules.json', import.meta.url)), 'utf8'));
const compiled = compileRules(doc);

/** The worst rule hit among non-allowlisted statements (mirrors lib/index.js). */
function bestHit(command) {
  let best = null;
  for (const statement of statementsOf(command)) {
    if (isAllowlisted(compiled, statement) !== null) continue;
    const candidate = matchRules(compiled, statement);
    if (candidate === null) continue;
    if (best === null || rankOf(candidate.severity, candidate.rule.family) > rankOf(best.severity, best.rule.family)) {
      best = candidate;
    }
  }
  return best;
}

/** Guard-mode decision (high severity only), mirroring the shipped `decide`. */
function guardDecide(command) {
  const hit = bestHit(command);
  if (hit === null) return 'allow';
  return hit.severity === 'high' ? 'deny' : 'allow';
}

/** Commands that must match a rule. `flags` = acceptable winners (ties happen). */
const FLAGGED = [
  { command: 'Get-ChildItem -Path C:\\repo -Recurse -File', flags: ['gci-recurse-nofilter'] },
  { command: 'gci C:\\repo -Recurse', flags: ['gci-recurse-nofilter'] },
  { command: 'gci . -Recurse | ? { $_.Extension -eq ".cs" }', flags: ['recurse-then-where', 'gci-recurse-nofilter'] },
  { command: 'Get-ChildItem -Recurse | Where-Object { $_.Name -like "*.json" }', flags: ['recurse-then-where', 'gci-recurse-nofilter'] },
  { command: 'Get-ChildItem -Recurse | Select-String "TODO"', flags: ['selectstring-recurse', 'gci-recurse-nofilter'] },
  { command: '(Get-ChildItem . -Recurse | Measure-Object).Count', flags: ['measure-after-recurse', 'gci-recurse-nofilter'] },
  { command: 'Get-Content .\\web.log -Raw | Select-String "ERROR"', flags: ['getcontent-raw-big'] },
  { command: 'Get-Content .\\app.log -Wait', flags: ['getcontent-wait'] },
  { command: 'gc .\\app.log -Tail 10 -Wait', flags: ['getcontent-wait'] },
  // PowerShell is case-insensitive; the guard must be too.
  { command: 'get-content .\\app.log -wait', flags: ['getcontent-wait'] },
  { command: "Read-Host 'name'", flags: ['interactive-input'] },
  { command: 'Remove-Item .\\x -Confirm', flags: ['interactive-input'] },
  { command: 'while (-not (Test-Path $f)) { Start-Sleep 2 }', flags: ['busy-wait-loop'] },
  { command: 'do { Start-Sleep 2 } while (-not (Test-Path $f))', flags: ['busy-wait-loop'] },
  { command: 'while ($true) {}', flags: ['busy-wait-loop'] },
  { command: 'WHILE ($TRUE) {}', flags: ['busy-wait-loop'] },
  { command: 'Wait-Process -Name notepad', flags: ['blocking-wait-process'] },
  { command: 'Start-Process code -Wait', flags: ['blocking-wait-process'] },
  { command: 'Start-Process code -Wait -NoNewWindow', flags: ['blocking-wait-process'] },
  { command: 'Get-ChildItem | Format-Table -AutoSize', flags: ['wide-format-output'] },
];

/** Commands no rule may match (observed through statement splitting). */
const CLEAN = [
  'Get-ChildItem . -File',
  'Start-Sleep -Seconds 2',
  'git status',
  'dotnet build -c Release',
  'Get-Process | Where-Object { $_.CPU -gt 10 }',
  '$x = Get-Content .\\small.txt',
  'Get-ChildItem -Filter *.json | Where-Object { $_.Length -gt 1MB }',
  'Select-String -Path .\\a.log -Pattern TODO',
  '$Host.Version',
  'Write-Host "-Recurse"',
  'Remove-Item .\\x -Force',
  'Start-Process git -ArgumentList "--version" -PassThru',
  'npm run build',
  // Fails instantly: Select-String has no -Recurse parameter, so it is not slow.
  'Select-String -Path . -Pattern apiKey -Recurse',
  // Explicitly-disabled confirmation is not interactive.
  'Remove-Item .\\tmp -Confirm:$false',
  'Start-Process code -Wait:$false',
  // Prose and quoted examples are not commands.
  'Get-ChildItem . -File  # 别用 -Recurse',
  '<# Get-ChildItem -Recurse #>',
  `Select-String -LiteralPath .\\a.md -Pattern 'Read-Host'`,
  // Bounded loops are not hangs.
  'for ($i=0; $i -lt 3; $i++) { Start-Sleep -Seconds 1 }',
  'Write-Host a#b',
];

/** Commands the allowlist must accept (even if a rule would match). */
const ALLOWLISTED = [
  ['Get-ChildItem . -Recurse -Filter *.js', 'has-filter'],
  ['Get-ChildItem . -Recurse -filter *.js', 'has-filter'],
  ['Get-ChildItem . -Depth 3 -Recurse', 'has-depth'],
  ['Get-Content .\\a.json -TotalCount 20', 'streaming-head'],
  ['Select-String -InputObject $text -Pattern error -List', 'list-mode'],
  ['Select-String -Path .\\a.log -Pattern x', 'single-file-read'],
  ['Select-String -Path .\\a.log -Pattern error -List', 'single-file-read'],
  ['Get-ChildItem -Recurse -Filter *.js | Measure-Object', 'has-filter'],
];

/**
 * Whole-command decisions. These are the cases a naive "match the raw text"
 * guard gets wrong: the second statement or a comment must not excuse the first.
 */
const COMPOUND = [
  ['Get-ChildItem . -Recurse; Get-ChildItem . -Filter *.js', 'deny', 'a -Filter in another statement must not excuse recursion'],
  ['Get-ChildItem . -Recurse # -Filter is faster', 'deny', 'a trailing comment must not excuse recursion'],
  ['# -Depth 3\nGet-ChildItem . -Recurse', 'deny', 'a comment line must not excuse recursion'],
  ['Get-ChildItem . -Recurse\nGet-ChildItem . -File', 'deny', 'a newline separates statements'],
  ['Get-ChildItem . -File  # 别用 -Recurse', 'allow', 'prose mentioning -Recurse is not recursion'],
  ['<# Get-ChildItem -Recurse #>', 'allow', 'block comment only'],
  ['# Get-ChildItem -Recurse', 'allow', 'line comment only'],
  ['Get-ChildItem . -Recurse -Filter *.js', 'allow', 'the fast spelling is allowed'],
  ['Get-Content .\\a.log -Raw # 只读一次', 'allow', 'medium severity: learn-mode allows it'],
  ['Get-ChildItem . -Recurse | Select-Object -First 3', 'deny', 'still recursion'],
];

test('flagged commands match a rule', () => {
  for (const { command, flags } of FLAGGED) {
    const hit = bestHit(command);
    assert.ok(hit, `expected a rule hit: ${command}`);
    assert.ok(flags.includes(hit.rule.id), `unexpected winner ${hit.rule.id} for: ${command}`);
  }
});

test('clean commands match no rule and are allowed', () => {
  for (const command of CLEAN) {
    assert.equal(bestHit(command), null, `must stay clean: ${command}`);
    assert.equal(guardDecide(command), 'allow', `must be allowed: ${command}`);
  }
});

test('allowlisted commands are accepted by the allowlist', () => {
  for (const [command, entry] of ALLOWLISTED) {
    const allowed = isAllowlisted(compiled, command);
    assert.ok(allowed, `expected allowlist hit: ${command}`);
    assert.equal(allowed.id, entry, `wrong allowlist entry for: ${command}`);
  }
});

test('compound commands are judged per statement', () => {
  for (const [command, expected, why] of COMPOUND) {
    assert.equal(guardDecide(command), expected, `${why} ← ${JSON.stringify(command)}`);
  }
});

test('comment-only commands are inert', () => {
  assert.equal(guardDecide('# Get-ChildItem -Recurse'), 'allow');
  assert.equal(guardDecide('# first line\n# second: Get-Content -Wait'), 'allow');
  assert.equal(guardDecide('   # indented comment   '), 'allow');
  // A real command with a trailing comment still gets judged.
  assert.equal(guardDecide('# note\nGet-ChildItem -Recurse'), 'deny');
  assert.equal(guardDecide('Get-ChildItem -Recurse # list'), 'deny');
});

test('no generated command string makes the matcher throw', () => {
  const tokens = [
    'Get-ChildItem', 'gci', 'gc', '-Recurse', '-Filter', '*.js', '-Depth', '2', '|', 'Where-Object',
    'Select-String', 'Get-Content', '-Wait', '-Raw', '-TotalCount', '#', '"', "'", '`', '(', ')', '{', '}',
    ';', 'while', '$true', 'Start-Sleep', 'Read-Host', '-Confirm', 'C:\\', 'node_modules', '\\\\', '[[[',
    'Wait-Process', '-PassThru', 'Format-Table', '-AutoSize', '',
  ];
  let seed = 42;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let i = 0; i < 400; i += 1) {
    const parts = [];
    const length = 1 + Math.floor(random() * 7);
    for (let j = 0; j < length; j += 1) parts.push(tokens[Math.floor(random() * tokens.length)]);
    const command = parts.join(' ');
    assert.doesNotThrow(() => {
      bestHit(command);
      statementsOf(command);
    }, `threw on: ${command}`);
  }
});

test('an under-cap adversarial input still completes quickly', () => {
  // 14,009 chars — below the analysis cap, so the regexes DO run.
  const adversarial = 'while ('.repeat(2000) + 'Start-Sleep';
  assert.ok(adversarial.length < 20000, `setup: ${adversarial.length} chars`);
  const started = performance.now();
  matchRules(compiled, adversarial);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 1000, `adversarial input took ${elapsed.toFixed(1)}ms`);
});

test('over-cap input is refused without running any regex', () => {
  const huge = `while (${'x'.repeat(30000)}`;
  const started = performance.now();
  assert.equal(matchRules(compiled, huge), null);
  assert.equal(isAllowlisted(compiled, huge), null);
  assert.ok(performance.now() - started < 20, 'the cap must short-circuit');
});
