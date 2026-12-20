import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export type ThemeMode = 'dark' | 'light'

export interface OmarchyPalette {
  mode: ThemeMode
  accent: string
  selection: string
  selection_background: string
  selection_foreground: string
  muted: string

  background: string
  dark_background: string
  darker_background: string
  lighter_background: string

  foreground: string
  dark_foreground: string
  light_foreground: string
  bright_foreground: string
  cursor: string

  red: string
  yellow: string
  orange: string
  green: string
  cyan: string
  blue: string
  magenta: string
  brown: string

  bright_red: string
  bright_yellow: string
  bright_green: string
  bright_cyan: string
  bright_blue: string
  bright_magenta: string
}

export interface OmarchyThemeSnapshot {
  name: string
  displayName: string
  generation: string
  sourceDir: string
  colorsPath: string
  fingerprint: string
  palette: OmarchyPalette
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/

export function isHexColor(value: string | undefined): value is string {
  return typeof value === 'string' && HEX_RE.test(value)
}

export function normalizeHex(value: string): string {
  return value.trim().toLowerCase()
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ]
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)))
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
  )
}

/**
 * Mixes two #rrggbb hex colors linearly, matching Omarchy's `omarchy-theme-color`.
 * `amount` is in [0, 1], where 0 = start and 1 = end.
 */
export function mixHex(start: string, end: string, amount: number): string {
  const t = Math.max(0, Math.min(1, amount))
  const [sr, sg, sb] = hexToRgb(start)
  const [er, eg, eb] = hexToRgb(end)
  return rgbToHex(
    sr * (1 - t) + er * t,
    sg * (1 - t) + eg * t,
    sb * (1 - t) + eb * t
  )
}

/**
 * Parses an Omarchy colors.toml file the same way `omarchy-theme-color` does.
 */
export function parseColorsToml(content: string): Record<string, string> {
  const raw: Record<string, string> = {}

  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const eqIndex = trimmed.indexOf('=')
    if (eqIndex <= 0) continue

    const key = trimmed.slice(0, eqIndex).replace(/["'\s]/g, '')
    if (!key || !/^[A-Za-z0-9_-]+$/.test(key)) continue

    let value = trimmed.slice(eqIndex + 1).trim()
    const quoteMatch = value.match(/^["']([^"']*)["']/)
    if (quoteMatch) {
      value = quoteMatch[1].trim()
    } else {
      const commentIndex = value.indexOf('#')
      // Only strip inline comments if not a bare hex color
      if (commentIndex > 0 && !HEX_RE.test(value.slice(0, 7))) {
        value = value.slice(0, commentIndex).trim()
      }
    }

    if (value) {
      raw[key] = HEX_RE.test(value) ? normalizeHex(value) : value
    }
  }

  return raw
}

/**
 * Resolves raw colors.toml keys into a complete OmarchyPalette using the same
 * alias and fallback cascade as `/usr/share/omarchy/bin/omarchy-theme-color`.
 */
export function resolveOmarchyPalette(
  raw: Record<string, string>,
  options?: { hasLightModeFile?: boolean }
): OmarchyPalette {
  const c: Record<string, string> = { ...raw }

  const alias = (key: string, fallback: string) => {
    if (!c[key] && c[fallback]) {
      c[key] = c[fallback]
    }
  }

  // Legacy short-name aliases
  alias('background', 'bg')
  alias('dark_background', 'dark_bg')
  alias('darker_background', 'darker_bg')
  alias('lighter_background', 'lighter_bg')
  alias('foreground', 'fg')
  alias('dark_foreground', 'dark_fg')
  alias('light_foreground', 'light_fg')
  alias('bright_foreground', 'bright_fg')

  // Legacy ANSI color0..color15 aliases
  alias('background', 'color0')
  alias('foreground', 'color7')
  if (c.background) c.color0 = c.background
  if (c.foreground) c.color7 = c.foreground

  alias('red', 'color1')
  alias('green', 'color2')
  alias('yellow', 'color3')
  alias('blue', 'color4')
  alias('magenta', 'color5')
  alias('cyan', 'color6')
  alias('bright_red', 'color9')
  alias('bright_green', 'color10')
  alias('bright_yellow', 'color11')
  alias('bright_blue', 'color12')
  alias('bright_magenta', 'color13')
  alias('bright_cyan', 'color14')
  alias('magenta', 'purple')
  alias('bright_magenta', 'bright_purple')

  // Mode resolution: explicit mode -> theme_type -> light.mode sentinel -> background luminance
  let mode: ThemeMode = 'dark'
  const explicitMode = (c.mode ?? c.theme_type ?? '').toLowerCase()
  if (explicitMode === 'light' || explicitMode === 'dark') {
    mode = explicitMode
  } else if (options?.hasLightModeFile) {
    mode = 'light'
  } else if (isHexColor(c.background)) {
    const [r, g, b] = hexToRgb(c.background)
    const lum =
      0.2126 * (r / 255) + 0.7152 * (g / 255) + 0.0722 * (b / 255)
    mode = lum > 0.5 ? 'light' : 'dark'
  }

  const background = isHexColor(c.background)
    ? c.background
    : mode === 'light'
      ? '#f5f5f5'
      : '#1a1b26'
  const foreground = isHexColor(c.foreground)
    ? c.foreground
    : mode === 'light'
      ? '#1f2328'
      : '#c0caf5'

  const hex = (key: string, fallback: string): string =>
    isHexColor(c[key]) ? c[key] : fallback

  const light_foreground = hex('light_foreground', hex('color7', foreground))
  const bright_foreground = hex('bright_foreground', hex('color15', foreground))
  const cursor = bright_foreground
  const lighter_background = hex(
    'lighter_background',
    mixHex(background, foreground, 0.08)
  )
  const dark_foreground = hex(
    'dark_foreground',
    hex('color8', mixHex(background, foreground, 0.65))
  )
  const muted = hex('muted', hex('color8', dark_foreground))
  const selection = hex(
    'selection',
    hex('selection_background', hex('color8', mixHex(background, foreground, 0.16)))
  )
  const selection_background = hex('selection_background', selection)
  const selection_foreground = hex('selection_foreground', bright_foreground)

  const red = hex('red', mode === 'light' ? '#cf222e' : '#f7768e')
  const green = hex('green', mode === 'light' ? '#1a7f37' : '#9ece6a')
  const yellow = hex('yellow', mode === 'light' ? '#9a6700' : '#e0af68')
  const blue = hex('blue', mode === 'light' ? '#0969da' : '#7aa2f7')
  const magenta = hex('magenta', mode === 'light' ? '#8250df' : '#bb9af7')
  const cyan = hex('cyan', mode === 'light' ? '#1b7c83' : '#7dcfff')
  const orange = hex('orange', yellow)
  const brown = hex('brown', mixHex(orange, '#000000', 0.5))
  const accent = hex('accent', blue)

  const dark_background = hex(
    'dark_background',
    mixHex(background, '#000000', mode === 'light' ? 0.06 : 0.25)
  )
  const darker_background = hex(
    'darker_background',
    mixHex(background, '#000000', mode === 'light' ? 0.12 : 0.5)
  )

  const brightMixTarget = mode === 'light' ? '#000000' : '#ffffff'
  const brightMixAmount = mode === 'light' ? 0.15 : 0.2
  const bright_red = hex('bright_red', mixHex(red, brightMixTarget, brightMixAmount))
  const bright_yellow = hex('bright_yellow', mixHex(yellow, brightMixTarget, brightMixAmount))
  const bright_green = hex('bright_green', mixHex(green, brightMixTarget, brightMixAmount))
  const bright_cyan = hex('bright_cyan', mixHex(cyan, brightMixTarget, brightMixAmount))
  const bright_blue = hex('bright_blue', mixHex(blue, brightMixTarget, brightMixAmount))
  const bright_magenta = hex('bright_magenta', mixHex(magenta, brightMixTarget, brightMixAmount))

  return {
    mode,
    accent,
    selection,
    selection_background,
    selection_foreground,
    muted,
    background,
    dark_background,
    darker_background,
    lighter_background,
    foreground,
    dark_foreground,
    light_foreground,
    bright_foreground,
    cursor,
    red,
    yellow,
    orange,
    green,
    cyan,
    blue,
    magenta,
    brown,
    bright_red,
    bright_yellow,
    bright_green,
    bright_cyan,
    bright_blue,
    bright_magenta
  }
}

export function formatThemeDisplayName(slug: string): string {
  if (!slug) return 'Omarchy'
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

export function getOmarchyCandidateDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const home = env.HOME || homedir()
  const stateHome = env.XDG_STATE_HOME || join(home, '.local', 'state')
  const configHome = env.XDG_CONFIG_HOME || join(home, '.config')

  return [
    join(stateHome, 'omarchy', 'current'),
    join(configHome, 'omarchy', 'current')
  ]
}

function readTrimmedIfExists(path: string): string {
  try {
    return readFileSync(path, 'utf8').trim()
  } catch {
    return ''
  }
}

/**
 * Reads the currently active Omarchy theme snapshot from disk, checking
 * `~/.local/state/omarchy/current` first and falling back to `~/.config/omarchy/current`.
 */
export function readCurrentOmarchyTheme(
  candidateDirs: string[] = getOmarchyCandidateDirs()
): OmarchyThemeSnapshot | null {
  for (const currentDir of candidateDirs) {
    const themeDir = join(currentDir, 'theme')
    const colorsPath = join(themeDir, 'colors.toml')
    if (!existsSync(colorsPath)) continue

    try {
      const content = readFileSync(colorsPath, 'utf8')
      const stat = statSync(colorsPath)
      const name = readTrimmedIfExists(join(currentDir, 'theme.name')) || 'omarchy'
      const generation = readTrimmedIfExists(join(currentDir, 'theme.generation'))
      const hasLightModeFile = existsSync(join(themeDir, 'light.mode'))
      const raw = parseColorsToml(content)
      const palette = resolveOmarchyPalette(raw, { hasLightModeFile })
      const fingerprint = `${currentDir}|${name}|${generation}|${hasLightModeFile ? 'light' : 'auto'}|${stat.mtimeMs}|${stat.size}|${content}`

      return {
        name,
        displayName: formatThemeDisplayName(name),
        generation,
        sourceDir: currentDir,
        colorsPath,
        fingerprint,
        palette
      }
    } catch {
      // Directory may be mid-swap during `omarchy theme set`; caller will retry.
      continue
    }
  }

  return null
}
