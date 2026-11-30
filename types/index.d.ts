/**
 * Public surface of this package as a dsh plugin module.
 *
 * The host loads a plugin by importing its ESM entry and reading three named
 * exports. `config` is the `config:` block of the profile patch row, already
 * parsed from YAML and unvalidated — `lib/config.js` normalizes it.
 *
 * `ctx` is deliberately `unknown`: the precise Cordis context surface this
 * plugin uses is documented in `./dsh.d.ts` (ambient, for in-repo type
 * checking) and re-verified against the installed host by
 * `scripts/check-host.mjs`. Re-declaring the full host type here would rot.
 */

/** Plugin id; equals the `id` used by the profile patch row. */
export declare const name: string;

/** Required services — empty: every host read is feature-detected. */
export declare const inject: readonly string[];

/** Install the guard: one prompt section and three tool-pipeline hooks. */
export declare function apply(ctx: unknown, config?: Record<string, unknown>): void;
