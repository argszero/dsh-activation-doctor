/**
 * The integration harness: a REAL cordis context, the REAL loader plugin, the REAL
 * tool registry, and REAL plugin modules on disk.
 *
 * Nothing about the seam is simulated. The doctor is mounted either as a plain
 * cordis plugin or as a loader **entry** — the same way a profile mounts it —
 * and the entries it reports on are real modules the real loader imports and
 * really fails, including the incident's own mechanism: two plugins registering
 * the same tool name, with the second one's registration throwing out of its body
 * and taking its fiber down. A control arm mounts everything except the doctor,
 * so "the report names the failure" can be measured against the same failure
 * happening with nothing to name it.
 *
 * `process.stderr` is captured, not mocked away: the plugin deliberately writes
 * the line to the real sink, because the harness's own logger has no sink in
 * either shipped profile, and a test that injected a private sink would be
 * testing a different program.
 *
 * @module test/harness
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import * as doctor from '../lib/index.js'

/** The loader's base URL: fixture specifiers resolve beside this file. */
export const BASE_URL = import.meta.url

/** Capture `process.stderr` writes for the duration of one harness. */
function captureStderr() {
  const original = process.stderr.write
  const chunks = []
  process.stderr.write = chunk => {
    chunks.push(typeof chunk === 'string' ? chunk : String(chunk))
    return true
  }
  return {
    /** Everything written so far. */
    text: () => chunks.join(''),
    /** Forget what has been written, keeping the capture installed. */
    clear: () => { chunks.length = 0 },
    /** Put the real sink back. */
    restore: () => { process.stderr.write = original },
  }
}

/**
 * Whether a loader refusal is the one that validates `name` on an entry.
 *
 * `1.2.0-alpha.2` rejects a row with no `name` at create time and reports the
 * reason as a schema issue; older loaders accept the same row as written. Read
 * both spellings, because the issue list is the loader's own and its shape is
 * not this harness's to depend on.
 */
function refusesMissingName(error) {
  const issues = error?.issues
  if (Array.isArray(issues)) return issues.some(issue => /name is required/.test(String(issue?.message ?? '')))
  return /name is required/.test(String(error?.message ?? ''))
}

/**
 * Build a world.
 *
 * @param spec - `doctor: false` mounts everything except the doctor (the control
 *   arm); `doctor: 'entry'` mounts it the way a profile does, as a loader entry;
 *   `config` is the doctor's configuration; `entries` are the fixture entries to
 *   create after the doctor; `home` overrides the harness home directory;
 *   `profileContext` is the launcher's own service, provided exactly as a real
 *   `dsh` profile provides it — absent means this process is a plain cordis
 *   application, which is the other half of what the composition section has to
 *   get right.
 * @returns the context, the loader, the stderr capture, the home directory and a
 *   `dispose` that restores the process sink and removes the home directory.
 */
export async function world(spec = {}) {
  const home = spec.home ?? mkdtempSync(join(tmpdir(), 'activation-doctor-'))
  const stderr = captureStderr()
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  // `$DSH_HOME` is not the only input to a report path: a blank or absent override
  // falls through `homedir()` to the real profile, and the mutation arm that
  // disables `DSH_HOME` makes exactly that state reachable mid-run. Shadow both
  // spellings of the home directory for the world's lifetime, so a fixture cannot
  // be written into the developer's own home on either platform.
  const previousUserHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  process.env.HOME = home
  process.env.USERPROFILE = home

  const ctx = new Context()
  // The launcher's service, provided the way app-boot provides it — as a plain
  // service on the root context, before any fiber exists. A world that omits it
  // reproduces a plain cordis application, where `ctx.get` answers `undefined`.
  if (spec.profileContext !== undefined) ctx.provide('profileContext', spec.profileContext)
  await ctx.plugin(Loader, { baseUrl: BASE_URL })
  // The composition a profile mounts, in the order the packages need it. Each
  // link is a package of its own on the current lines, and mounting a subset
  // leaves the chain pending rather than failing loudly: measured on
  // `0.2.3-alpha.3`, `SystemPrompt` declares `inject: ['sessionProjections']`,
  // `ToolRuntime` declares `inject: ['systemPrompt']`, and `ctx.tools` offers
  // itself only once a registry root is selected — so a harness that mounted
  // `SystemPrompt` and `ToolRuntime` alone brought up neither service and
  // reported "the tool registry did not come up" about a tree no deployment has.
  //
  // A line that never shipped one of these simply does not have it installed,
  // and that is how it reads here: the import fails and the link is skipped, so
  // an older line composes exactly as it did. The failure of a link that *is*
  // installed is kept and reported, because a provider that loads and then
  // throws is a fact about the line, not an absence.
  //
  // The mountable value is the package's default export, never the module
  // namespace: the namespace is a plain object with no `apply`, so handing it to
  // `ctx.plugin` is refused as "invalid plugin". On every line measured the
  // default is the plugin class itself — `SessionProjectionRegistry`,
  // `SystemPrompt`, `ToolRuntime`.
  const skipped = []
  for (const provider of [
    '@deepseek-ai/dsh-session-projection',
    '@deepseek-ai/dsh-system-prompt',
    '@deepseek-ai/dsh-tools',
    '@deepseek-ai/dsh-tool-registry-native',
    '@deepseek-ai/dsh-tool-executor-native',
  ]) {
    let module
    try {
      module = await import(provider)
    } catch (error) {
      if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
      skipped.push(provider)
      continue
    }
    const plugin = module.default ?? module
    if (typeof plugin !== 'function' && typeof plugin?.apply !== 'function') {
      throw new Error(`harness: ${provider} exported no mountable plugin`)
    }
    await ctx.plugin(plugin)
  }
  if (ctx.get('tools') === undefined) {
    throw new Error(`harness: the tool registry did not come up${skipped.length > 0 ? ` (skipped: ${skipped.join(', ')})` : ''}`)
  }

  const config = { debounceMs: 10, reportDir: join(home, 'logs'), ...(spec.config ?? {}) }
  // Entries first, the doctor last: a profile appends the doctor's row to the
  // composition, so it is the last entry created and it observes a tree that is
  // already being mounted. Creating it first would hide any ordering assumption.
  // A row the launcher switched off before the loader ever saw it — a `--patch`
  // row with no `name` at all — is accepted as written by loader `1.1.0` and
  // refused by `1.2.0-alpha.2`, which validates `name` on create. The refusal is
  // the line's own fact rather than a fixture mistake, so it is recorded here and
  // the arms that need such a row skip with that reason instead of failing. What
  // must not happen is the row silently going missing: `refusedUnnamedRows` is
  // what a spec reads to tell "this line cannot hold the state" from "it held it".
  const refusedUnnamedRows = []
  for (const entry of spec.entries ?? []) {
    try {
      await ctx.loader.create(entry)
    } catch (error) {
      if (entry.name !== undefined || !refusesMissingName(error)) throw error
      refusedUnnamedRows.push(entry.id)
    }
  }
  await ctx.loader.await()
  if (spec.doctor === 'direct') {
    await ctx.plugin(doctor, config)
  } else if (spec.doctor !== false) {
    await ctx.loader.create({ id: 'activation-doctor', name: './fixtures/doctor.mjs', config })
  }
  await ctx.loader.await()

  return {
    ctx,
    home,
    config,
    stderr,
    /** Entries this line's loader refused for carrying no `name`; see above. */
    refusedUnnamedRows,
    /** Create one more entry after startup, as a hot reload or a late mount does. */
    async mount(entry) {
      await ctx.loader.create(entry)
      await ctx.loader.await()
    },
    /**
     * Create several entries at once, the way a profile's own tree does.
     *
     * `EntryTree.update` creates a configuration file's new rows through
     * `Promise.all`, so a plugin can be mid-import while another plugin's `apply`
     * is already running — which is the case the doctor's settle-first rule
     * exists for. Awaiting each `create` in turn would never produce it.
     */
    async mountTogether(entries) {
      await Promise.all(entries.map(entry => ctx.loader.create(entry)))
      await ctx.loader.await()
    },
    /** Wait for the loader to have no pending work at all. */
    async settle() {
      await ctx.loader.await()
    },
    /**
     * End the world: tear the context down, then restore the process sink.
     *
     * Disposing the root fiber is what stops the doctor — its effect disposer
     * clears the timer and its `internal/status` subscription, so a world that is
     * over cannot write into the next world's capture. The sink is restored
     * *after* the teardown, so anything the plugin says while unloading is still
     * captured rather than printed over the test output.
     */
    async dispose() {
      try {
        await ctx.fiber.dispose()
      } catch {
        // A world is over; a teardown that throws must not mask the assertion
        // that made the test fail.
      }
      stderr.restore()
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      for (const [name, value] of Object.entries(previousUserHome)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      rmSync(home, { recursive: true, force: true })
    },
  }
}

/**
 * Wait for a predicate, polling until it holds or the deadline passes.
 *
 * The doctor reports on a timer, so every assertion about its output has to wait
 * for the report rather than read it synchronously — and a fixed sleep would be
 * both slower and flakier than this.
 * @param predicate - the condition to wait for.
 * @param timeoutMs - how long to wait.
 * @returns whether the predicate held.
 */
export async function waitFor(predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return true
    await new Promise(resolve => { setTimeout(resolve, 10) })
  }
  return await predicate()
}

/** The fixture entry that registers a tool under a name another entry also uses. */
export function collideEntry(id, suffix) {
  return { id, name: `./fixtures/collide-${suffix}.mjs` }
}

/**
 * Run one registered tool the way a deployment does.
 *
 * The call shape belongs to the core, and it moved. `0.2.2-rc.5` and later take
 * a batch of raw call blocks — `{calls: [{id, name, arguments}]}`, spelled the
 * way the wire spells them, so `arguments` is still JSON text — and settle
 * `{results: [{callId, result}], additionalContexts, concluded}`. The pinned
 * `0.2.1-alpha.2` took the single call itself and returned its result.
 *
 * A root selector is the line's own evidence of which contract it carries:
 * `setRoot` and `setExecutor` exist only where execution is batched, and the
 * pinned line has neither. Handing one shape to the other line is a `TypeError`
 * inside the core ("cannot read properties of undefined"), which reads as a
 * failure of the tool rather than of the call — so the choice is made here, once,
 * instead of at every call site.
 *
 * @param ctx - the world's context, whose `tools` service is the real one.
 * @param name - the registered tool's name.
 * @param args - its arguments, as an object.
 * @returns the tool's own result, so a caller reads `content` on every line.
 */
export async function callTool(ctx, name, args = {}) {
  const { tools } = ctx
  const signal = new AbortController().signal
  const callId = `call-${Math.random().toString(36).slice(2)}`
  if (typeof tools.setRoot !== 'function' && typeof tools.setExecutor !== 'function') {
    return tools.execute({ signal, callId, name, arguments: args })
  }
  const settled = await tools.execute({
    signal,
    calls: [{ id: callId, name, arguments: JSON.stringify(args) }],
  })
  const entry = settled?.results?.find(candidate => candidate.callId === callId) ?? settled?.results?.[0]
  if (entry?.result === undefined) throw new Error(`harness: ${name} settled no result`)
  return entry.result
}
