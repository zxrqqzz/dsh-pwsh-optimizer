/**
 * Command sanitizing: turn a PowerShell command into something a text matcher
 * can judge safely.
 *
 * Why this exists. The rules are regexes over text, but PowerShell has three
 * ways to make text that is NOT a command:
 *
 *   1. comments      `Get-ChildItem . -File  # 别用 -Recurse`
 *   2. strings       `Select-String -Path a.md -Pattern 'Read-Host'`
 *   3. here-strings  `@' ... Get-Content -Wait ... '@`
 *
 * and one way to make TWO commands in one call:
 *
 *   4. statement separators (`;`, newlines) — `gci . -Recurse; gci . -Filter *.js`
 *
 * Matching raw text gets all four wrong: it denies harmless prose, and it lets a
 * `-Filter` in the SECOND statement (or in a trailing comment) excuse a real
 * recursive enumeration in the first.
 *
 * So: strip 1–3, then split 4 at top level (respecting (), {}, [] so a
 * `for ($i=0; $i -lt 3; $i++)` stays one statement). Every rule and allowlist
 * decision is then made per statement, on code only.
 *
 * Direction of error is deliberate: over-stripping hides a slow command (we
 * under-block), never invents a denial.
 *
 * @module dsh-pwsh-optimizer/strip
 */

/** Characters that may precede `#` for it to start a comment (as in PowerShell). */
const COMMENT_PRECEDERS = new Set(['', ' ', '\t', '\r', '\n', ';', '|', '(', ')', '{', '}', '&', ',']);

/**
 * Replace comments and string literals with inert placeholders.
 * Quoted segments become `''` / `""` so neighbouring tokens keep their boundary.
 * @param {string} command
 * @returns {string}
 */
export function sanitize(command) {
  if (typeof command !== 'string') return '';
  let out = '';
  let i = 0;
  const n = command.length;

  while (i < n) {
    const ch = command[i];

    // Block comment: <# ... #>
    if (ch === '<' && command[i + 1] === '#') {
      const end = command.indexOf('#>', i + 2);
      i = end === -1 ? n : end + 2;
      out += ' ';
      continue;
    }

    // Here-string: @' ... '@  /  @" ... "@  (terminator starts a line)
    if (ch === '@' && (command[i + 1] === "'" || command[i + 1] === '"')) {
      const quote = command[i + 1];
      const terminator = `\n${quote}@`;
      const end = command.indexOf(terminator, i + 2);
      i = end === -1 ? n : end + terminator.length;
      out += ' ';
      continue;
    }

    // Line comment: `#` at the start of a token.
    if (ch === '#') {
      const previous = out.length === 0 ? '' : out[out.length - 1];
      if (COMMENT_PRECEDERS.has(previous)) {
        while (i < n && command[i] !== '\n') i += 1;
        continue;
      }
    }

    // Single-quoted string; `''` is an escaped quote.
    if (ch === "'") {
      i += 1;
      while (i < n) {
        if (command[i] === "'") {
          if (command[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      out += "''";
      continue;
    }

    // Double-quoted string; backtick escapes the next character.
    if (ch === '"') {
      i += 1;
      while (i < n) {
        if (command[i] === '`') {
          i += 2;
          continue;
        }
        if (command[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      out += '""';
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Sanitize, then split into top-level statements.
 *
 * Separators are `;` and newlines at bracket depth 0 — an inner `;` belongs to
 * a `for (...)` header or a script block and must not split the statement.
 * Pipes do NOT split: `gci -Recurse | Select-String x` is one pipeline.
 *
 * @param {string} command
 * @returns {string[]} trimmed, non-empty statements of code
 */
export function statementsOf(command) {
  const text = sanitize(command);
  /** @type {string[]} */
  const statements = [];
  let depth = 0;
  let current = '';

  for (const ch of text) {
    if (ch === '(' || ch === '{' || ch === '[') depth += 1;
    else if (ch === ')' || ch === '}' || ch === ']') depth = Math.max(0, depth - 1);

    if (depth === 0 && (ch === ';' || ch === '\n' || ch === '\r')) {
      statements.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  statements.push(current);

  return statements.map((statement) => statement.trim()).filter((statement) => statement !== '');
}
