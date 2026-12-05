/**
 * A third-party plugin that fails to activate disappears without a trace, and
 * this plugin is the trace.
 *
 * The reported incident (#9308) is the clean form of it: a plugin registered a
 * tool whose name was already taken, `NamedEntries.insert` threw before any
 * insertion, the error left the plugin body, and the fiber unloaded — taking with
 * it every tool and every prompt section that plugin had contributed. The
 * marketplace row still said *installed and enabled*, because the row describes
 * the profile, not the activation; no UI showed anything, and the operator's
 * search for a log found zero hits.
 *
 * Zero hits is the expected result, and the reason is structural rather than a
 * bug in logging. Three facts, each of them read from the shipped source:
 *
 * 1. **The failure *is* logged, into a sink nobody can read.** `Fiber._reload()`
 *    catches the plugin body's throw, calls `this.ctx.logger.error(reason)`,
 *    records the error, and unloads the fiber (`vendor/cordis/src/fiber.ts`).
 *    Neither shipped profile mounts a logger sink.
 * 2. **Startup only *fails* for core entry ids.** `auditStartupEntries` marks an
 *    entry required only when its id is in the built-in set or it is the bootstrap
 *    include (`packages/boot/app-boot/src/index.ts`); a third-party id can never be
 *    in that set, so a third-party failure takes the `warn` branch and one line
 *    goes to `process.stderr` while the rest of the application starts normally.
 * 3. **The persistent report is written only on that fatal path.**
 *    `reportStartupFailure` has exactly one caller — the `StartupError` handler in
 *    `apps/cli/src/bin.ts` — so `$DSH_HOME/logs/startup-*.log` is never created for
 *    a third-party-only failure. In the desktop build the stderr line is drained
 *    into a 64 KiB in-memory buffer (`apps/desktop/src/host-process.ts`) that is
 *    attached to an error message only on exit.
 *
 * So the missing piece is not a fix to the loader, the registry or the audit
 * policy — it is a **sink**. The state a report needs is already public: the loader
 * exposes its entries (`ctx.loader.entries()`), every entry carries its fiber, and
 * `fiber.await()` rethrows the original activation error with its stack. This
 * plugin reads that state after the tree settles, writes a private report where
 * the operator will find it, prints one line, and keeps watching so a failure that
 * appears later — a hot reload, a profile patch re-application, a plugin mounted
 * after startup — is reported too. `activation_status` answers the same question
 * inside a session, on demand.
 *
 * ## The third stage: installed and never selected
 *
 * The sweep answers "which plugin did not activate" and the composition arm
 * answers "which named bundle did not start". Neither can see a package that was
 * installed and never entered the bundle list at all, because such a package
 * appears in no list the running process holds — the profile manifest agrees with
 * itself and the package is simply absent. `installed.ts` reads the profile's
 * `dependencies`, resolves each one the way the loader resolves a bundle, and
 * reports the ones whose own manifest declares `dsh.bundle`: those are exactly the
 * packages the harness's `reconcile` step would have selected, and a failed or
 * interrupted `dsh plugin add` is how they come to be missing (discussion #9261).
 * It is a file read, so it needs no runtime service and is answered before the
 * first entry exists.
 *
 * ## Why the sweep waits for the tree to settle
 *
 * An entry that has not finished importing has no fiber yet, and the sweep would
 * read that as an import failure. The sweep therefore asks the loader for its
 * pending tasks and waits for zero before it reports. Two mechanical notes came
 * out of measuring this against a real loader rather than assuming it:
 *
 * - **A plugin must not await the loader from inside its own setup.** `getTasks()`
 *   includes the entry's fiber *inertia*, which during that plugin's own setup is
 *   the promise of that very setup — `await loader.await()` there waits on itself.
 *   The sweep is therefore scheduled (a short debounce after the tree goes quiet),
 *   never awaited inline.
 * - **The loader's `await: true` intercept is not a substitute.** It is evaluated
 *   when a dependent's dependency set is refreshed, and reaching it early — before
 *   the entries that will fail even exist — is the normal case for a plugin mounted
 *   from a patch, so it cannot be relied on to mean "after the tree settled".
 *
 * ## What this is not
 *
 * A detector, not a repairer. It does not restart the failed plugin, does not
 * change registration semantics, does not touch the marketplace row, and cannot
 * move the desktop's stderr. A plugin whose tool name collides with another
 * plugin's still fails; the difference is that the operator can now find out which
 * two plugins, which name, and from where. The README states the boundary; the
 * `cordis.patch.yml` in this package states the seam and why it is a read.
 *
 * @module @argszero/dsh-activation-doctor
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Config } from './config.ts';
/** Cordis plugin name used by loader diagnostics. */
export declare const name = "activation-doctor";
/**
 * The service this plugin reads.
 *
 * `loader` is required — without the entry tree there is nothing to sweep, and a
 * doctor that activates without it would be reporting an empty world as healthy.
 */
export declare const inject: string[];
export type { Config, Settings, LogMode } from './config.ts';
export { defaultConfig, normalizeConfig, resolveHome, expandHome } from './config.ts';
export type { CompositionAudit, ProfileFacts, ReasonReader, StoppedBundle } from './composition.ts';
export { APP_BOOT, auditComposition, profileFactsOf, readDeclaredBundles, readDeclaredProfile, readSkippedBundles, stoppedBundles } from './composition.ts';
export type { DeclaredProfile } from './composition.ts';
export type { AnchorKind, DependencyManifest, InstalledAudit, PackageReader, UninspectedDependency, UnselectedPackage } from './installed.ts';
export { MAX_INSPECTED, auditInstalledSelection, inspectManifest, packageDirFor, searchPathsFor, unselectedPackages } from './installed.ts';
export type { EntryAudit, EntryLike, FiberLike, LoaderLike, Outcome } from './audit.ts';
export { auditEntries, classifyEntry, findingKey, formatError, isProblem, pendingTasks } from './audit.ts';
export type { CensusOptions, CompatibilityIssue, CompatibilityRule, DenialCensus, DenialCheck, DenialVerdict, RuleReader, RuleSource, RuleState, VerdictContext, } from './denial.ts';
export { NO_NAME_REASON, UNRESOLVED_REASON, censusDenials, deniedRows, isBareSpecifier, resolveManifest, verdictOf, } from './denial.ts';
export type { ReportContext, RenderOptions } from './report.ts';
export { CREDENTIAL_WARNING, problems, renderReport, renderSummary, writeReport } from './report.ts';
/** The tool name the on-demand query registers under. */
export declare const STATUS_TOOL_NAME = "activation_status";
/**
 * Mount the doctor.
 *
 * `config` is whatever a loader entry passed, or `undefined` when it passed
 * nothing, so the defaults live here. They cannot live in an exported `Config`:
 * cordis reads `Config['~standard'].validate` off a plugin's `Config`
 * (measured: `vendor/cordis/src/fiber.ts`, `resolveConfig`), and a plain defaults
 * object has no such property, so naming one there throws
 * `Cannot read properties of undefined (reading 'validate')` out of
 * `Fiber._reload` — before this function is called, taking the doctor down
 * exactly when somebody needs it to report on the plugin that just did the same.
 *
 * There is deliberately **no `Config` export** at all. A
 * `@deepseek-ai/schemastery` schema would be the other way to satisfy that check,
 * at the price of one more peer range to keep admitted across the release lines;
 * every knob here is read defensively by {@link normalizeConfig} instead, so the
 * defaults are the same with or without a schema, and the mount cannot be broken
 * by a dependency the doctor does not need.
 * @param ctx - the plugin context.
 * @param config - the plugin configuration.
 */
export declare function apply(ctx: Context, config?: Config): void;
declare const _default: {
    name: string;
    inject: string[];
    apply: typeof apply;
};
export default _default;
//# sourceMappingURL=index.d.ts.map