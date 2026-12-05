/**
 * Rendering and the durable file.
 *
 * The report exists because the harness already composes this text and then
 * writes it to a sink the user cannot reach. `auditStartupEntries` throws only for
 * a required entry id (`packages/boot/app-boot/src/index.ts`), so a third-party
 * plugin's failure takes the `warn` branch and goes to `process.stderr`; the
 * persistent file under `$DSH_HOME/logs` is written from exactly one place, the
 * `StartupError` handler in `apps/cli/src/bin.ts`, and is therefore never created
 * for a third-party-only failure. In the desktop build the line survives one hop
 * further: the host's stderr is drained into a bounded in-memory buffer
 * (`apps/desktop/src/host-process.ts`) that is attached to an error message only
 * on *exit*. While the application is running normally, that text exists nowhere
 * an operator can look. This module is the missing sink.
 *
 * The file follows the shipped diagnostic's conventions rather than inventing
 * new ones: a uniquely named `activation-<timestamp>-<uuid>.log` under
 * `<home>/logs`, a `0700` directory and a `0600` file created with `wx` so an
 * existing path is an error rather than an overwrite, and a first line warning
 * that raw plugin errors may contain configuration or credential values.
 *
 * @module @argszero/dsh-activation-doctor/report
 */
import type { EntryAudit } from './audit.ts';
import type { CompositionAudit } from './composition.ts';
import type { DenialCensus } from './denial.ts';
/** The warning the shipped diagnostic puts at the top of its report. */
export declare const CREDENTIAL_WARNING = "WARNING: Raw diagnostics may contain configuration or credential values from plugin errors. Review before sharing.";
/** What one report needs to know about where it came from. */
export interface ReportContext {
    /** The profile the process was launched with, when it is known. */
    readonly profile?: string | undefined;
    /** The application version, when it is known. */
    readonly version?: string | undefined;
    /** The phase that produced the report. */
    readonly phase: 'startup' | 'live' | 'on-demand';
    /**
     * Whether the loader had finished its pending work when the sweep ran.
     * `false` is reported rather than hidden: a tree that never settles is itself a
     * finding, and treating a slow import as an import failure is exactly the kind
     * of wrong answer this plugin exists to prevent.
     */
    readonly settled: boolean;
    /** How many entries the sweep inspected, when it is more than the rows given. */
    readonly totalEntries?: number | undefined;
    /**
     * The profile composition audit, when this process is a dsh profile.
     *
     * Absent is a fact rather than a gap: a plain cordis application has no profile
     * to audit, and the report says so by not making a claim about one.
     */
    readonly composition?: CompositionAudit | undefined;
    /**
     * The denial census, when entries were switched off and the arm ran.
     *
     * Absent is two facts at once — nothing was switched off, or the operator
     * switched the arm off — and the header says which by saying nothing either
     * way: a report that never inspected a denial must not read as a report that
     * found none.
     */
    readonly denial?: DenialCensus | undefined;
}
/** Rendering bounds shared by every projection of one sweep. */
export interface RenderOptions {
    /** Inclusive bound on the entries listed. */
    readonly maxEntries: number;
    /** Inclusive bound on one entry's rendered error. */
    readonly errorChars: number;
    /** Whether entries waiting for a service are listed. */
    readonly includePending: boolean;
    /** How much of an error the one-line projection carries. */
    readonly summaryChars: number;
}
/** The problems in a sweep, in tree order, after the configured filters. */
export declare function problems(rows: readonly EntryAudit[], includePending: boolean): readonly EntryAudit[];
/**
 * The terminal projection: what did not activate, and where the full report is.
 *
 * Kept to one line per entry plus one header, because the desktop shell truncates
 * stderr to the last 64 KiB and because a startup diagnostic that floods the
 * terminal is one an operator learns to skip. The stack lives in the file.
 * @param rows - the audited entries.
 * @param options - rendering bounds.
 * @param reportPath - the durable report, when one was written.
 * @param omitted - entries dropped by `maxEntries`.
 * @param composition - the profile composition audit, when this process is a dsh profile.
 * @param denial - the denial census, when entries were switched off.
 * @returns the text to write to stderr, or `''` when there is nothing to say.
 */
export declare function renderSummary(rows: readonly EntryAudit[], options: RenderOptions, reportPath?: string | undefined, omitted?: number, composition?: CompositionAudit | undefined, denial?: DenialCensus | undefined): string;
/**
 * The durable projection: every problem, with its original error and stack.
 *
 * The index comes first so the file is readable without scrolling past stacks,
 * and each entry is then repeated in full. Both projections come from the same
 * sweep, so the file can never disagree with the line the operator saw.
 * @param rows - the audited entries.
 * @param context - where the report came from.
 * @param options - rendering bounds.
 * @param now - the report's timestamp.
 * @returns the report text.
 */
export declare function renderReport(rows: readonly EntryAudit[], context: ReportContext, options: RenderOptions, now: Date): string;
/**
 * Write one report and return its path.
 *
 * The directory is created with `0700` and the file with `0600` and the `wx` flag,
 * so a report is private and a name collision is a failure rather than a
 * truncation of an earlier report. A failed write is not thrown: the caller prints
 * the full report to stderr instead, which is what the shipped diagnostic does in
 * the same situation.
 * @param dir - the report directory.
 * @param text - the report text.
 * @param now - the timestamp used in the file name.
 * @returns the written path.
 * @throws when the directory or the file cannot be created.
 */
export declare function writeReport(dir: string, text: string, now: Date): Promise<string>;
//# sourceMappingURL=report.d.ts.map