/**
 * Small, defensive readers for the exec/result objects.
 *
 * `exec.arguments` is already schema-validated by the pwsh tool (it rejects an
 * empty `command`), but this plugin must still behave when another tool, a PTC
 * sub-dispatch, or a future version hands it a different shape.
 *
 * @module dsh-pwsh-optimizer/probe
 */

import { sanitize } from './strip.js';

const ESCAPE_HATCH = /#\s*pwsh-guard:allow/i;

/**
 * The PowerShell command text of a call, if it has one.
 * @param {{ arguments?: unknown } | undefined} exec
 * @returns {string | undefined}
 */
export function commandOf(exec) {
  if (!exec || typeof exec !== 'object') return undefined;
  const args = /** @type {{ command?: unknown }} */ (exec).arguments;
  if (!args || typeof args !== 'object') return undefined;
  const command = /** @type {{ command?: unknown }} */ (args).command;
  return typeof command === 'string' && command.trim() !== '' ? command : undefined;
}

/**
 * `# pwsh-guard:allow` anywhere in the command: never deny, never nag.
 * @param {string | undefined} command
 * @returns {boolean}
 */
export function hasEscapeHatch(command) {
  return typeof command === 'string' && ESCAPE_HATCH.test(command);
}

/**
 * True when the command contains no executable statement at all — only comments
 * (`#` lines, `<# ... #>` blocks) and whitespace.
 *
 * Matching rules against prose like `# Get-ChildItem -Recurse` would deny a call
 * that never enumerates anything.
 * @param {string | undefined} command
 * @returns {boolean}
 */
export function isCommentOnly(command) {
  if (typeof command !== 'string' || command.trim() === '') return false;
  return sanitize(command).trim() === '';
}

/**
 * The tool's own structured value, when it produced one.
 * @param {{ value?: unknown } | undefined} result
 * @returns {Record<string, unknown> | undefined}
 */
export function resultValueOf(result) {
  if (!result || typeof result !== 'object') return undefined;
  const value = /** @type {{ value?: unknown }} */ (result).value;
  return value !== null && typeof value === 'object' ? /** @type {Record<string, unknown>} */ (value) : undefined;
}

/**
 * Whether the call exhausted its timeout window.
 *
 * Two shapes count, and the second one is the DEFAULT on Windows:
 *   - a killed foreground run: `{ timedOut: true, timeoutMs }`
 *   - a promoted run (host `promoteOnTimeout: true`): `{ kind: 'promoted', jobId, timeoutMs }`
 *     — this value has NO `timedOut` field, so checking only that flag silently
 *     mislabels every long command as an ordinary slow one.
 * @param {{ value?: unknown } | undefined} result
 * @returns {boolean}
 */
export function isTimedOut(result) {
  const value = resultValueOf(result);
  return value !== undefined && (value.timedOut === true || value.kind === 'promoted');
}

/**
 * The background job a timed-out call was promoted into, when it was.
 * @param {{ value?: unknown } | undefined} result
 * @returns {{ jobId?: string, timeoutMs?: number } | undefined}
 */
export function promotedOf(result) {
  const value = resultValueOf(result);
  if (value === undefined || value.kind !== 'promoted') return undefined;
  return {
    jobId: typeof value.jobId === 'string' ? value.jobId : undefined,
    timeoutMs: typeof value.timeoutMs === 'number' ? value.timeoutMs : undefined,
  };
}

/**
 * True when the call requested a sandbox escalation, which means part of the
 * measured wall time is a human answering an approval — worth excluding.
 * @param {{ arguments?: unknown } | undefined} exec
 * @returns {boolean}
 */
export function isApprovalGated(exec) {
  if (!exec || typeof exec !== 'object') return false;
  const args = /** @type {{ sandbox_permissions?: unknown, justification?: unknown }} */ (exec).arguments;
  if (!args || typeof args !== 'object') return false;
  return args.sandbox_permissions !== undefined || args.justification !== undefined;
}
