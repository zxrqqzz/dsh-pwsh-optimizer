/**
 * Sanitizing is the foundation of every decision: if it strips too little, the
 * guard denies prose; if it strips too much, it silently stops working. These
 * cases pin both directions.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { sanitize, statementsOf } from '../lib/strip.js';

test('line comments are removed', () => {
  assert.equal(sanitize('Get-ChildItem . -File  # 别用 -Recurse').trim(), 'Get-ChildItem . -File');
  assert.equal(sanitize('# whole line\nGet-ChildItem .').trim(), 'Get-ChildItem .');
  assert.equal(sanitize('  # only a comment  ').trim(), '');
});

test('a # inside a token is not a comment', () => {
  // PowerShell only starts a comment at a token boundary.
  assert.match(sanitize('Write-Host a#b'), /a#b/);
  assert.match(sanitize('Write-Host "a#b"'), /a#b|""/);
});

test('block comments are removed, including their contents', () => {
  assert.equal(sanitize('<# Get-ChildItem -Recurse #>').trim(), '');
  assert.equal(sanitize('Get-Item . <# -Wait #> -Force').replace(/\s+/g, ' ').trim(), 'Get-Item . -Force');
});

test('single-quoted strings are replaced, doubled quotes included', () => {
  assert.equal(sanitize("Write-Host 'Get-Content -Wait'").trim(), "Write-Host ''");
  assert.equal(sanitize("Write-Host 'it''s -Raw'").trim(), "Write-Host ''");
});

test('double-quoted strings are replaced, backtick escapes included', () => {
  assert.equal(sanitize('Write-Host "Get-ChildItem -Recurse"').trim(), 'Write-Host ""');
  // A backtick escapes the quote in PowerShell, so the string runs to the last ".
  assert.equal(sanitize('Write-Host "escaped `" quote"').trim(), 'Write-Host ""');
  // A BACKSLASH does not escape in PowerShell: `\"` closes the string.
  assert.equal(sanitize('Write-Host "open \\" rest"').trim(), 'Write-Host "" rest""');
});

test('here-strings are replaced whole', () => {
  const command = "@'\nGet-ChildItem -Recurse\nGet-Content -Wait\n'@ | Set-Content notes.md";
  const sanitized = sanitize(command);
  assert.ok(!sanitized.includes('-Recurse'), sanitized);
  assert.ok(!sanitized.includes('-Wait'), sanitized);
  assert.match(sanitized, /Set-Content notes\.md/);
});

test('statements split on ; and newlines at top level', () => {
  assert.deepEqual(statementsOf('a; b'), ['a', 'b']);
  assert.deepEqual(statementsOf('a\nb\r\nc'), ['a', 'b', 'c']);
  assert.deepEqual(statementsOf('a | b'), ['a | b'], 'a pipeline is one statement');
  assert.deepEqual(statementsOf('  ;  '), []);
});

test('inner ; belongs to the statement, not to a split', () => {
  const forLoop = 'for ($i=0; $i -lt 3; $i++) { Start-Sleep -Seconds 1 }';
  assert.deepEqual(statementsOf(forLoop), [forLoop]);
  const scriptBlock = '& { $a = 1; $b = 2 }';
  assert.deepEqual(statementsOf(scriptBlock), [scriptBlock]);
});

test('comments do not split or leak into the next statement', () => {
  assert.deepEqual(statementsOf('# note\nGet-ChildItem . -Recurse'), ['Get-ChildItem . -Recurse']);
  assert.deepEqual(statementsOf('Get-ChildItem . -Recurse # -Filter faster'), ['Get-ChildItem . -Recurse']);
});

test('non-string input is tolerated', () => {
  assert.equal(sanitize(undefined), '');
  assert.equal(sanitize(42), '');
  assert.deepEqual(statementsOf(null), []);
});
