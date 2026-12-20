import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, describe, hostError, mockHost, mountWorker, test } from 'orca/testing'
import * as worker from './index.ts'
import { buildOrcaThemes, contrastRatio } from './mapper.ts'
import { parseColorsToml, resolveOmarchyPalette } from './omarchy.ts'

const DARK_SAMPLE = `
mode = "dark"
accent = "#8fb874"
selection = "#1b3022"
muted = "#435c46"
background = "#0d110e"
dark_background = "#0a0e0b"
darker_background = "#060807"
lighter_background = "#131d16"
foreground = "#a8bc9e"
dark_foreground = "#6e876c"
light_foreground = "#b0c3a4"
bright_foreground = "#b8caa8"
red = "#a83e36"
yellow = "#b58e4c"
orange = "#c46a3a"
green = "#8fb874"
cyan = "#6e9e68"
blue = "#6e876c"
magenta = "#c46a3a"
`

const LIGHT_SAMPLE = `
mode = "light"
accent = "#1e66f5"
selection = "#ccd0da"
muted = "#acb0be"
background = "#eff1f5"
dark_background = "#e3e4e8"
darker_background = "#d7d8dc"
lighter_background = "#dce0e8"
foreground = "#4c4f69"
dark_foreground = "#9ca0b0"
light_foreground = "#5c5f77"
bright_foreground = "#4c4f69"
red = "#d20f39"
yellow = "#df8e1d"
orange = "#d84e2b"
green = "#40a02b"
cyan = "#179299"
blue = "#1e66f5"
magenta = "#ea76cb"
`

function assertValidBundle(rawToml: string, hasLightModeFile = false, label = 'theme') {
  const palette = resolveOmarchyPalette(parseColorsToml(rawToml), { hasLightModeFile })
  const bundle = buildOrcaThemes(palette)
  const appJson = JSON.stringify(bundle.app)
  const terminalJson = JSON.stringify(bundle.terminal)

  assert.ok(Buffer.byteLength(appJson, 'utf8') < 16384, `${label}: app theme exceeds 16 KiB`)
  assert.ok(Buffer.byteLength(terminalJson, 'utf8') < 16384, `${label}: terminal theme exceeds 16 KiB`)

  const t = bundle.app.tokens
  const pairs: Array<[string, string, number]> = [
    ['--foreground', '--background', 4.5],
    ['--card-foreground', '--card', 4.5],
    ['--popover-foreground', '--popover', 4.5],
    ['--primary-foreground', '--primary', 4.5],
    ['--secondary-foreground', '--secondary', 4.5],
    ['--accent-foreground', '--accent', 4.5],
    ['--muted-foreground', '--background', 4.5],
    ['--muted-foreground', '--sidebar', 4.5],
    ['--sidebar-foreground', '--sidebar', 4.5],
    ['--sidebar-accent-foreground', '--sidebar-accent', 4.5],
    ['--worktree-sidebar-foreground', '--worktree-sidebar', 4.5],
    ['--worktree-sidebar-foreground', '--worktree-sidebar-active', 4.5],
    ['--tab-active-foreground', '--tab-active', 4.5],
    ['--tab-inactive-foreground', '--tab-bar', 4.5],
    ['--text-link', '--editor-surface', 4.5],
    ['--text-link', '--background', 4.5],
    ['--text-link', '--chat-inline-code', 4.5],
    ['--text-link', '--chat-user-message', 4.5],
    ['--theme-accent-foreground', '--text-link', 4.5],
    ['--chat-bold-foreground', '--background', 4.5],
    ['--chat-bold-foreground', '--chat-user-message', 4.5],
    ['--chat-muted-foreground', '--background', 4.5],
    ['--chat-muted-foreground', '--chat-code-block', 4.5],
    ['--chat-inline-code-foreground', '--chat-inline-code', 4.5],
    ['--git-decoration-added', '--sidebar', 3.0],
    ['--git-decoration-modified', '--sidebar', 3.0],
    ['--git-decoration-deleted', '--sidebar', 3.0],
    ['--git-decoration-renamed', '--sidebar', 3.0],
    ['--git-decoration-untracked', '--sidebar', 3.0],
    ['--git-decoration-copied', '--sidebar', 3.0],
    ['--git-decoration-ignored', '--sidebar', 3.0]
  ]

  for (const [fgKey, bgKey, min] of pairs) {
    const ratio = contrastRatio(t[fgKey], t[bgKey])
    assert.ok(
      ratio >= min,
      `${label}: ${fgKey} (${t[fgKey]}) on ${bgKey} (${t[bgKey]}) contrast ${ratio.toFixed(2)} < ${min}`
    )
  }

  for (const rule of bundle.app.tokenColors) {
    if (rule.settings.foreground) {
      const ratio = contrastRatio(rule.settings.foreground, t['--editor-surface'])
      assert.ok(
        ratio >= 3.0,
        `${label}: tokenColor ${String(rule.scope)} (${rule.settings.foreground}) contrast ${ratio.toFixed(2)} < 3.0`
      )
    }
  }

  assert.equal(bundle.app.base, bundle.terminal.mode)

  if (bundle.app.base === 'light') {
    const term = bundle.terminal.terminal
    assert.ok(
      contrastRatio(term.black, term.background) >= 4.5,
      `${label}: light terminal black (${term.black}) unreadable on ${term.background}`
    )
    assert.ok(
      contrastRatio(term.brightBlack, term.background) >= 3.5,
      `${label}: light terminal brightBlack (${term.brightBlack}) unreadable on ${term.background}`
    )
    for (const key of [
      'cursor',
      'red',
      'green',
      'yellow',
      'blue',
      'magenta',
      'cyan',
      'brightRed',
      'brightGreen',
      'brightYellow',
      'brightBlue',
      'brightMagenta',
      'brightCyan'
    ] as const) {
      assert.ok(
        contrastRatio(term[key], term.background) >= 3.0,
        `${label}: light terminal ${key} (${term[key]}) contrast < 3.0 on ${term.background}`
      )
    }
  }

  return bundle
}

describe('Omarchy palette parsing and theme mapping', () => {
  test('maps dark and light Omarchy palettes with valid contrast', () => {
    const dark = assertValidBundle(DARK_SAMPLE, false, 'black-moss')
    assert.equal(dark.app.base, 'dark')
    assert.equal(dark.app.tokens['--background'], '#0d110e')
    assert.equal(dark.terminal.terminal.background, '#0d110e')

    const light = assertValidBundle(LIGHT_SAMPLE, false, 'catppuccin-latte')
    assert.equal(light.app.base, 'light')
    assert.equal(light.app.tokens['--background'], '#eff1f5')
    assert.equal(light.app.tokens['--popover'], '#eff1f5')
    assert.equal(light.terminal.terminal.background, '#eff1f5')
    assert.notEqual(light.terminal.terminal.black, '#eff1f5')
    assert.equal(light.terminal.terminal.brightWhite, '#eff1f5')
  })

  test('supports legacy ANSI color0..color15 palettes and light.mode sentinel', () => {
    const legacy = `
color0 = "#fbf1c7"
color1 = "#cc241d"
color2 = "#98971a"
color3 = "#d79921"
color4 = "#458588"
color5 = "#b16286"
color6 = "#689d6a"
color7 = "#3c3836"
color8 = "#928374"
`
    const bundle = assertValidBundle(legacy, true, 'legacy-light')
    assert.equal(bundle.app.base, 'light')
    assert.equal(bundle.terminal.terminal.red, '#cc241d')
  })

  test('validates every installed stock Omarchy theme on disk', () => {
    const stockDir = '/usr/share/omarchy/themes'
    if (!existsSync(stockDir)) return

    const slugs = readdirSync(stockDir).sort()
    let checked = 0
    for (const slug of slugs) {
      const colorsPath = join(stockDir, slug, 'colors.toml')
      if (!existsSync(colorsPath)) continue
      const content = readFileSync(colorsPath, 'utf8')
      const hasLight = existsSync(join(stockDir, slug, 'light.mode'))
      assertValidBundle(content, hasLight, slug)
      checked++
    }
    assert.ok(checked > 0, 'Expected at least one stock Omarchy theme to check')
  })
})

describe('Omarchy Theme worker lifecycle', () => {
  test('syncs on activation, retries conflicts, and updates live when theme swaps', async () => {
    const prevStateHome = process.env.XDG_STATE_HOME
    const prevConfigHome = process.env.XDG_CONFIG_HOME
    const root = mkdtempSync(join(tmpdir(), 'omarchy-orca-test-'))
    const currentDir = join(root, 'omarchy', 'current')
    const themeDir = join(currentDir, 'theme')
    mkdirSync(themeDir, { recursive: true })
    writeFileSync(join(themeDir, 'colors.toml'), DARK_SAMPLE)
    writeFileSync(join(currentDir, 'theme.name'), 'black-moss\n')
    writeFileSync(join(currentDir, 'theme.generation'), 'gen-1\n')

    process.env.XDG_STATE_HOME = root
    process.env.XDG_CONFIG_HOME = join(root, 'empty-config')

    let rev = 1
    const makeRev = (n: number) => n.toString(16).padStart(64, '0')
    let failFirstApplyWithConflict = true
    const appliedPayloads: Array<{ app: string; terminal: string }> = []

    const host = mockHost({
      settings: { enabled: true, showStatusBar: true },
      results: {
        'appearance.read': () => ({ revision: makeRev(rev) }),
        'appearance.apply': (params: { expectedRevision: string; app: string; terminal: string }) => {
          if (failFirstApplyWithConflict) {
            failFirstApplyWithConflict = false
            rev++
            throw hostError('conflict', 'stale revision')
          }
          assert.equal(params.expectedRevision, makeRev(rev))
          rev++
          appliedPayloads.push({ app: params.app, terminal: params.terminal })
          const parsed = JSON.parse(params.app) as { base: 'dark' | 'light' }
          return {
            revision: makeRev(rev),
            themeId: 'plugin:local.omarchy-theme:live',
            mode: parsed.base,
            delivery: 'published'
          }
        },
        'statusBar.update': () => ({ ok: true })
      }
    })

    const w = await mountWorker(worker, { host })
    try {
      assert.equal(w.refusals.length, 0, `Refusals: ${JSON.stringify(w.refusals)} Logs: ${JSON.stringify(w.logs)}`)
      assert.equal(appliedPayloads.length, 1, `Logs: ${JSON.stringify(w.logs)} Calls: ${JSON.stringify(host.calls)}`)
      assert.equal(JSON.parse(appliedPayloads[0].app).base, 'dark')

      // Simulate `omarchy theme set catppuccin-latte` atomic directory swap
      const nextDir = join(currentDir, 'next-theme')
      mkdirSync(nextDir, { recursive: true })
      writeFileSync(join(nextDir, 'colors.toml'), LIGHT_SAMPLE)
      rmSync(themeDir, { recursive: true, force: true })
      renameSync(nextDir, themeDir)
      writeFileSync(join(currentDir, 'theme.generation'), 'gen-2\n')
      writeFileSync(join(currentDir, 'theme.name'), 'catppuccin-latte\n')

      // Wait for watcher debounce to apply the new theme
      const deadline = Date.now() + 2000
      while (appliedPayloads.length < 2 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 40))
      }

      assert.equal(appliedPayloads.length, 2)
      assert.equal(JSON.parse(appliedPayloads[1].app).base, 'light')
      assert.equal(JSON.parse(appliedPayloads[1].terminal).terminal.background, '#eff1f5')

      // Manual sync command should force an immediate re-apply
      const msg = await w.command('omarchy-theme.sync')
      assert.equal(msg, 'Synced Omarchy theme: Catppuccin Latte (light)')
      assert.equal(appliedPayloads.length, 3)
      assert.equal(w.refusals.length, 0)
    } finally {
      await w.deactivate()
      if (prevStateHome === undefined) delete process.env.XDG_STATE_HOME
      else process.env.XDG_STATE_HOME = prevStateHome
      if (prevConfigHome === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = prevConfigHome
      rmSync(root, { recursive: true, force: true })
    }
  })
})
