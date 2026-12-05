/**
 * Configuration, normalized once at mount.
 *
 * The knobs answer the two questions an operator asks about a diagnostic that
 * writes files: *where does it write* (`report`, `reportDir`) and *how much does
 * it say* (`log`, `includePending`, `maxEntries`, `errorChars`, `maxLiveReports`).
 * The stage switches (`composition`, `installed`, `denial`) are the third
 * question, *how much does it look at*.
 *
 * The defaults are the quiet-useful set: report to `$DSH_HOME/logs`, print one
 * line to stderr only when there is something to say, and re-report failures that
 * appear after startup. `log: 'off'` exists for a deployment that wants the file
 * and not the terminal line; `enabled: false` exists because "is this plugin
 * responsible for the file I am seeing" should be answerable without uninstalling
 * it.
 *
 * @module @argszero/dsh-activation-doctor/config
 */
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
/** The reference defaults, also exported as the plugin's `Config`. */
export const defaultConfig = {
    enabled: true,
    log: 'summary',
    report: true,
    reportDir: '',
    includePending: true,
    watch: true,
    tool: true,
    composition: true,
    installed: true,
    denial: true,
    maxEntries: 50,
    errorChars: 4000,
    maxLiveReports: 5,
    debounceMs: 50,
    maxSettleTries: 400,
};
/** Read a boolean, falling back for anything that is not one. */
function boolean(value, fallback) {
    return typeof value === 'boolean' ? value : fallback;
}
/** Read a positive integer, falling back when the value is absent or unusable. */
function positiveInteger(value, fallback) {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
}
/**
 * Expand a leading `~` against the account's home directory.
 *
 * The harness's own path helper normalizes a configured root this way
 * (`packages/util/home-paths`); a plugin that accepts a directory from a config
 * file has to do the same, or a `~/logs` override writes a directory literally
 * named `~` beside the process.
 * @param path - a configured path.
 * @returns the expanded path.
 */
export function expandHome(path) {
    if (path === '~')
        return homedir();
    if (path.startsWith('~/') || path.startsWith('~\\'))
        return join(homedir(), path.slice(2));
    return path;
}
/**
 * Resolve the harness home directory the way the shipped helper does, minus the
 * configured-path tier.
 *
 * Precedence is `$DSH_HOME` (ignoring a blank value, so a blank override never
 * resolves to the current directory) and then `~/.dsh`. The helper in
 * `packages/util/home-paths` additionally honours an explicit configured path
 * supplied by the launcher; a plugin mounted from a patch has no access to that
 * value, so an operator who configures a non-default home should set `reportDir`
 * explicitly. That boundary is stated in the README rather than papered over.
 * @param env - environment mapping; defaults to `process.env`.
 * @returns the absolute harness home directory.
 */
export function resolveHome(env = process.env) {
    const fromEnv = env.DSH_HOME;
    if (typeof fromEnv === 'string' && fromEnv.trim() !== '')
        return expandHome(fromEnv.trim());
    return join(homedir(), '.dsh');
}
/**
 * Resolve a user configuration into the settings the plugin runs with.
 *
 * Every value is read defensively: a configuration file is authored by hand, and
 * a diagnostic that throws on a typo is a diagnostic that loses the failure it
 * was mounted to report.
 * @param config - the configuration as mounted, possibly empty.
 * @returns every setting, with defaults applied.
 */
export function normalizeConfig(config) {
    const configuredDir = typeof config.reportDir === 'string' && config.reportDir.trim() !== ''
        ? expandHome(config.reportDir.trim())
        : '';
    return {
        enabled: boolean(config.enabled, defaultConfig.enabled),
        log: config.log === 'off' ? 'off' : 'summary',
        report: boolean(config.report, defaultConfig.report),
        reportDir: configuredDir === '' ? join(resolveHome(), 'logs') : configuredDir,
        includePending: boolean(config.includePending, defaultConfig.includePending),
        watch: boolean(config.watch, defaultConfig.watch),
        tool: boolean(config.tool, defaultConfig.tool),
        composition: boolean(config.composition, defaultConfig.composition),
        installed: boolean(config.installed, defaultConfig.installed),
        denial: boolean(config.denial, defaultConfig.denial),
        maxEntries: positiveInteger(config.maxEntries, defaultConfig.maxEntries),
        errorChars: positiveInteger(config.errorChars, defaultConfig.errorChars),
        maxLiveReports: positiveInteger(config.maxLiveReports, defaultConfig.maxLiveReports),
        debounceMs: positiveInteger(config.debounceMs, defaultConfig.debounceMs),
        maxSettleTries: positiveInteger(config.maxSettleTries, defaultConfig.maxSettleTries),
    };
}
/** Whether a configured report directory is usable as an absolute path. */
export function isUsableReportDir(dir) {
    return dir.trim() !== '' && isAbsolute(dir);
}
