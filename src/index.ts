import { existsSync, watch, type FSWatcher } from 'node:fs'
import { dirname } from 'node:path'
import type { Disposable, HostCallError, OrcaWorkerApi } from 'orca/worker'
import { buildOrcaThemes } from './mapper.ts'
import {
  getOmarchyCandidateDirs,
  readCurrentOmarchyTheme,
  type OmarchyThemeSnapshot
} from './omarchy.ts'

const STATUS_BAR_ID = 'omarchy-status'
const SYNC_COMMAND_ID = 'omarchy-theme.sync'
const DEBOUNCE_MS = 120
const SWAP_RETRY_MS = 180
const FALLBACK_POLL_MS = 2500
const MAX_CONFLICT_RETRIES = 3

let activeCleanup: (() => void) | null = null

function isHostError(error: unknown): error is HostCallError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'string'
  )
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  let stopped = false
  let enabled = true
  let showStatusBar = true
  let lastAppliedFingerprint: string | null = null
  let lastThemeName = 'Omarchy'
  let lastThemeMode: 'dark' | 'light' | null = null
  let syncInFlight = false
  let pendingSync = false
  let pendingForce = false
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  const watchers: FSWatcher[] = []
  const disposables: Disposable[] = []

  const readSettings = async () => {
    try {
      const all = await orca.settings.get()
      enabled = all.enabled !== false
      showStatusBar = all.showStatusBar !== false
    } catch {
      enabled = true
      showStatusBar = true
    }
  }

  const updateStatusBar = async (opts?: {
    text?: string
    tooltip?: string
    tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
  }) => {
    if (stopped || !orca.host.has('statusBar.update')) return
    try {
      await orca.host.call('statusBar.update', {
        id: STATUS_BAR_ID,
        text: opts?.text ?? lastThemeName,
        tooltip:
          opts?.tooltip ??
          (enabled
            ? `Synced with Omarchy theme: ${lastThemeName}${lastThemeMode ? ` (${lastThemeMode})` : ''} — click to re-sync`
            : 'Omarchy auto-sync paused — click to sync once'),
        tone: opts?.tone ?? (enabled ? 'neutral' : 'warning'),
        visible: showStatusBar
      })
    } catch (error) {
      orca.log(`statusBar.update failed: ${String(error)}`)
    }
  }

  const applySnapshot = async (
    snapshot: OmarchyThemeSnapshot,
    signal?: AbortSignal
  ): Promise<{ mode: 'dark' | 'light'; themeId: string }> => {
    const bundle = buildOrcaThemes(snapshot.palette)
    const appJson = JSON.stringify(bundle.app)
    const terminalJson = JSON.stringify(bundle.terminal)

    for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt++) {
      const { revision } = await orca.host.call('appearance.read', undefined, { signal })
      try {
        const result = await orca.host.call(
          'appearance.apply',
          {
            expectedRevision: revision,
            app: appJson,
            terminal: terminalJson
          },
          { signal }
        )
        return { mode: result.mode, themeId: result.themeId }
      } catch (error) {
        if (isHostError(error) && error.code === 'conflict' && attempt < MAX_CONFLICT_RETRIES) {
          continue
        }
        if (isHostError(error) && error.code === 'rate_limited' && attempt < MAX_CONFLICT_RETRIES) {
          await delay(Math.min(2000, error.retryAfterMs ?? 300))
          continue
        }
        throw error
      }
    }

    throw new Error('Failed to apply Omarchy theme after conflict retries')
  }

  const syncOnce = async (
    options?: { force?: boolean; signal?: AbortSignal; fromWatcher?: boolean }
  ): Promise<string> => {
    if (stopped) return 'Omarchy Theme plugin is stopped.'
    if (!options?.force && !enabled) {
      return 'Omarchy auto-sync is disabled in plugin settings.'
    }

    if (!orca.host.has('appearance.read') || !orca.host.has('appearance.apply')) {
      const message = 'This Orca version does not support appearance.apply (requires Orca >= 1.4.251).'
      orca.log(message)
      await updateStatusBar({ text: 'Omarchy (unsupported)', tooltip: message, tone: 'warning' })
      return message
    }

    if (syncInFlight) {
      pendingSync = true
      if (options?.force) pendingForce = true
      return `Sync already running for ${lastThemeName}.`
    }

    syncInFlight = true
    try {
      const snapshot = readCurrentOmarchyTheme()
      if (!snapshot) {
        if (options?.fromWatcher && !stopped && !retryTimer) {
          retryTimer = setTimeout(() => {
            retryTimer = null
            void syncOnce({ force: false })
          }, SWAP_RETRY_MS)
        }
        const message =
          'No active Omarchy theme found in ~/.local/state/omarchy/current/theme/colors.toml.'
        if (options?.force) {
          orca.log(message)
          await updateStatusBar({ text: 'Omarchy (not found)', tooltip: message, tone: 'warning' })
        }
        return message
      }

      if (!options?.force && snapshot.fingerprint === lastAppliedFingerprint) {
        return `Already synced with ${snapshot.displayName} (${snapshot.palette.mode}).`
      }

      const applied = await applySnapshot(snapshot, options?.signal)
      lastAppliedFingerprint = snapshot.fingerprint
      lastThemeName = snapshot.displayName
      lastThemeMode = applied.mode

      orca.log(`Applied Omarchy theme "${snapshot.displayName}" (${applied.mode}) from ${snapshot.colorsPath}`)
      await updateStatusBar()
      return `Synced Omarchy theme: ${snapshot.displayName} (${applied.mode})`
    } catch (error) {
      const message = `Failed to sync Omarchy theme: ${error instanceof Error ? error.message : String(error)}`
      orca.log(message)
      await updateStatusBar({ tooltip: message, tone: 'danger' })
      if (options?.force) throw error
      return message
    } finally {
      syncInFlight = false
      if (pendingSync && !stopped) {
        const rerunForce = pendingForce
        pendingSync = false
        pendingForce = false
        void syncOnce({ force: rerunForce })
      }
    }
  }

  const scheduleSync = () => {
    if (stopped || !enabled) return
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void syncOnce({ fromWatcher: true })
    }, DEBOUNCE_MS)
  }

  const setupWatchers = () => {
    const dirsToWatch = new Set<string>()
    for (const candidate of getOmarchyCandidateDirs()) {
      if (existsSync(candidate)) {
        dirsToWatch.add(candidate)
      }
      const parent = dirname(candidate)
      if (existsSync(parent)) {
        dirsToWatch.add(parent)
      }
    }

    for (const dir of dirsToWatch) {
      try {
        const watcher = watch(dir, () => {
          scheduleSync()
        })
        watcher.on('error', (err) => {
          orca.log(`Watcher error on ${dir}: ${String(err)}`)
        })
        watchers.push(watcher)
      } catch (error) {
        orca.log(`Could not watch ${dir}: ${String(error)}`)
      }
    }
  }

  activeCleanup = () => {
    stopped = true
    if (debounceTimer) clearTimeout(debounceTimer)
    if (retryTimer) clearTimeout(retryTimer)
    if (pollTimer) clearInterval(pollTimer)
    debounceTimer = null
    retryTimer = null
    pollTimer = null
    for (const watcher of watchers) {
      try {
        watcher.close()
      } catch {
        // Ignore close errors during shutdown
      }
    }
    watchers.length = 0
    for (const d of disposables) {
      try {
        d.dispose()
      } catch {
        // Ignore disposal errors
      }
    }
    disposables.length = 0
  }

  await readSettings()

  disposables.push(
    orca.commands.register(SYNC_COMMAND_ID, async (_args, context) => {
      return await syncOnce({ force: true, signal: context.signal })
    })
  )

  disposables.push(
    orca.settings.onDidChange(async (change) => {
      if (change.key === 'enabled') {
        const value = await orca.settings.get('enabled')
        enabled = value !== false
        await updateStatusBar()
        if (enabled) {
          await syncOnce({ force: true })
        }
      } else if (change.key === 'showStatusBar') {
        const value = await orca.settings.get('showStatusBar')
        showStatusBar = value !== false
        await updateStatusBar()
      }
    })
  )

  setupWatchers()
  pollTimer = setInterval(() => {
    if (!stopped && enabled) {
      void syncOnce()
    }
  }, FALLBACK_POLL_MS)

  await updateStatusBar()
  await syncOnce()
}

export async function deactivate(): Promise<void> {
  activeCleanup?.()
  activeCleanup = null
}
