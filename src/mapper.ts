import { hexToRgb, mixHex, type OmarchyPalette, type ThemeMode } from './omarchy.ts'

export interface OrcaAppTheme {
  schemaVersion: 1
  base: ThemeMode
  tokens: Record<string, string>
  tokenColors: Array<{
    scope: string | string[]
    settings: {
      foreground?: string
      fontStyle?: string
    }
  }>
}

export interface OrcaTerminalTheme {
  schemaVersion: 1
  mode: ThemeMode
  terminal: {
    background: string
    foreground: string
    cursor: string
    black: string
    red: string
    green: string
    yellow: string
    blue: string
    magenta: string
    cyan: string
    white: string
    brightBlack: string
    brightRed: string
    brightGreen: string
    brightYellow: string
    brightBlue: string
    brightMagenta: string
    brightCyan: string
    brightWhite: string
  }
}

export interface OrcaThemeBundle {
  app: OrcaAppTheme
  terminal: OrcaTerminalTheme
}

function channelLuminance(c: number): number {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex)
  return (
    0.2126 * channelLuminance(r) +
    0.7152 * channelLuminance(g) +
    0.0722 * channelLuminance(b)
  )
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA)
  const l2 = relativeLuminance(hexB)
  const light = Math.max(l1, l2)
  const dark = Math.min(l1, l2)
  return (light + 0.05) / (dark + 0.05)
}

/**
 * Composites an rgb color with opacity alpha over an opaque hex background.
 */
function compositeOver(fgHex: string, bgHex: string, alpha: number): string {
  return mixHex(bgHex, fgHex, alpha)
}

/**
 * Nudges `color` along the path toward `target` (then extreme white/black if needed)
 * until it meets `minRatio` contrast against every background in `backgrounds`.
 */
export function ensureContrast(
  color: string,
  backgrounds: string[],
  minRatio: number,
  preferredTarget: string
): string {
  const meetsAll = (candidate: string) =>
    backgrounds.every((bg) => contrastRatio(candidate, bg) >= minRatio)

  if (meetsAll(color)) return color

  // Binary search toward preferredTarget first to preserve hue as much as possible.
  if (meetsAll(preferredTarget)) {
    let lo = 0
    let hi = 1
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2
      if (meetsAll(mixHex(color, preferredTarget, mid))) {
        hi = mid
      } else {
        lo = mid
      }
    }
    return mixHex(color, preferredTarget, hi)
  }

  // Otherwise nudge toward whichever extreme (white or black) gives stronger contrast.
  const avgLum =
    backgrounds.reduce((sum, bg) => sum + relativeLuminance(bg), 0) /
    Math.max(1, backgrounds.length)
  const extreme = avgLum > 0.5 ? '#000000' : '#ffffff'

  if (!meetsAll(extreme)) {
    return extreme
  }

  let lo = 0
  let hi = 1
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2
    if (meetsAll(mixHex(color, extreme, mid))) {
      hi = mid
    } else {
      lo = mid
    }
  }
  return mixHex(color, extreme, hi)
}

/**
 * Picks the best readable foreground on `surface` from Omarchy's own candidates,
 * nudging toward black/white only if none reach `minRatio`.
 */
function pickContrastForeground(
  surface: string,
  candidates: string[],
  minRatio = 4.55
): string {
  let best = candidates[0] ?? '#ffffff'
  let bestRatio = contrastRatio(best, surface)

  for (const candidate of candidates) {
    const ratio = contrastRatio(candidate, surface)
    if (ratio >= minRatio) {
      return candidate
    }
    if (ratio > bestRatio) {
      best = candidate
      bestRatio = ratio
    }
  }

  const extreme = relativeLuminance(surface) > 0.5 ? '#000000' : '#ffffff'
  return ensureContrast(best, [surface], minRatio, extreme)
}

/**
 * Produces a translucent rgba() tint that keeps `textColors` readable (>= minRatio)
 * when painted over `surface`.
 */
function translucentTint(
  tintHex: string,
  surface: string,
  textColors: string[],
  preferredAlpha: number,
  minRatio = 4.55
): string {
  const [r, g, b] = hexToRgb(tintHex)
  let alpha = preferredAlpha

  for (let step = 0; step < 16; step++) {
    const composited = compositeOver(tintHex, surface, alpha)
    if (textColors.every((fg) => contrastRatio(fg, composited) >= minRatio)) {
      return `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(2))})`
    }
    alpha *= 0.8
  }

  return `rgba(${r}, ${g}, ${b}, ${Number(Math.max(0.08, alpha).toFixed(2))})`
}

/**
 * Converts an OmarchyPalette into a full Orca app+editor theme and terminal theme.
 * Tuned for both dark and light Omarchy themes, with every token pair checked
 * against Orca's WCAG contrast rules so Orca never drops a token back to defaults.
 */
export function buildOrcaThemes(p: OmarchyPalette): OrcaThemeBundle {
  const isLight = p.mode === 'light'
  const contrastTarget = isLight ? '#000000' : '#ffffff'
  const textTarget = isLight ? p.foreground : p.bright_foreground

  // Surfaces: in dark mode raised cards/popovers lift lighter; in light mode
  // sidebars recess to dark_background while popovers stay clean & bright.
  const background = p.background
  const editorSurface = p.background
  const sidebar = p.dark_background
  const card = isLight
    ? mixHex(background, sidebar, 0.55)
    : mixHex(background, p.foreground, 0.04)
  const popover = isLight
    ? background
    : mixHex(background, p.foreground, 0.06)
  const muted = isLight
    ? sidebar
    : mixHex(background, p.foreground, 0.08)
  const secondary = isLight
    ? mixHex(background, p.foreground, 0.06)
    : mixHex(background, p.foreground, 0.1)
  const hoverFill = isLight
    ? mixHex(background, p.foreground, 0.07)
    : mixHex(background, p.foreground, 0.12)
  const sidebarHoverFill = isLight
    ? mixHex(sidebar, p.foreground, 0.07)
    : mixHex(sidebar, p.foreground, 0.12)
  const hostBadge = isLight
    ? mixHex(sidebar, p.foreground, 0.06)
    : mixHex(sidebar, p.foreground, 0.1)

  // Foregrounds (strict >= 4.55:1 margin over Orca's 4.5:1 floor)
  const foreground = ensureContrast(p.foreground, [background, editorSurface], 4.55, contrastTarget)
  const cardForeground = ensureContrast(foreground, [card], 4.55, contrastTarget)
  const popoverForeground = ensureContrast(foreground, [popover], 4.55, contrastTarget)
  const secondaryForeground = ensureContrast(foreground, [secondary], 4.55, contrastTarget)
  const accentForeground = ensureContrast(foreground, [hoverFill], 4.55, contrastTarget)
  const sidebarForeground = ensureContrast(foreground, [sidebar], 4.55, contrastTarget)
  const sidebarAccentForeground = ensureContrast(foreground, [sidebarHoverFill], 4.55, contrastTarget)

  // Secondary/muted text: in light mode ensure dark_foreground isn't darker than body text.
  const fgLum = relativeLuminance(foreground)
  const rawMutedCandidate = p.dark_foreground || mixHex(background, foreground, 0.68)
  const mutedBase =
    isLight && relativeLuminance(rawMutedCandidate) < fgLum
      ? mixHex(background, foreground, 0.68)
      : rawMutedCandidate
  const mutedForeground = ensureContrast(
    mutedBase,
    [background, card, popover, sidebar, muted, hostBadge],
    4.55,
    textTarget
  )

  // Borders & dividers
  const border = mixHex(background, foreground, isLight ? 0.14 : 0.15)
  const floatingBorder = mixHex(background, foreground, isLight ? 0.18 : 0.18)
  const inputBorder = mixHex(background, foreground, isLight ? 0.22 : 0.22)
  const sidebarBorder = mixHex(sidebar, foreground, isLight ? 0.14 : 0.15)
  const sectionDivider = mixHex(sidebar, foreground, isLight ? 0.11 : 0.11)

  // Worktree active row (ensure foreground reads >= 4.55:1 on it)
  let worktreeActive = mixHex(sidebar, p.accent, isLight ? 0.12 : 0.16)
  if (contrastRatio(sidebarForeground, worktreeActive) < 4.55) {
    worktreeActive = mixHex(sidebar, foreground, isLight ? 0.08 : 0.1)
  }
  const worktreeActiveBorder = mixHex(sidebar, p.accent, isLight ? 0.38 : 0.38)

  // Tabs
  const tabBar = sidebar
  const tabActive = background
  const tabActiveForeground = ensureContrast(foreground, [tabActive], 4.55, contrastTarget)
  const tabInactiveForeground = ensureContrast(mutedForeground, [tabBar], 4.55, textTarget)

  // Chat surfaces (compute before --text-link so links meet 4.5:1 on inline code too)
  let chatUserMessage = mixHex(background, p.accent, isLight ? 0.1 : 0.14)
  if (contrastRatio(foreground, chatUserMessage) < 4.55) {
    chatUserMessage = mixHex(background, foreground, isLight ? 0.06 : 0.08)
  }
  const chatCodeBlock = sidebar
  const chatInlineCode = isLight
    ? mixHex(background, sidebar, 0.65)
    : mixHex(background, foreground, 0.08)
  const chatInlineCodeBorder = mixHex(background, foreground, isLight ? 0.14 : 0.14)

  // Primary action button & brand accent
  const primary = p.accent
  const primaryForeground = pickContrastForeground(
    primary,
    isLight
      ? ['#ffffff', p.background, p.darker_background, '#000000']
      : [p.darker_background, p.dark_background, p.background, '#000000', '#ffffff'],
    4.55
  )

  // Links & accent fills (checked against editor, canvas, inline code, and user messages)
  const textLink = ensureContrast(
    p.accent,
    [editorSurface, background, chatInlineCode, chatUserMessage],
    4.55,
    textTarget
  )
  const themeAccentForeground = pickContrastForeground(
    textLink,
    isLight
      ? ['#ffffff', p.background, '#000000']
      : [p.darker_background, p.background, '#000000', '#ffffff'],
    4.55
  )

  // Chat text & selection
  const boldBase = isLight ? p.bright_foreground : p.bright_foreground
  const chatBoldForeground = ensureContrast(
    boldBase,
    [background, chatUserMessage],
    4.55,
    contrastTarget
  )
  const chatMutedForeground = ensureContrast(
    mutedForeground,
    [background, chatCodeBlock, chatUserMessage],
    4.55,
    textTarget
  )
  const chatInlineCodeForeground = ensureContrast(
    p.bright_foreground,
    [chatInlineCode],
    4.55,
    contrastTarget
  )
  const chatSelectionForeground = ensureContrast(
    p.bright_foreground,
    [background],
    4.55,
    contrastTarget
  )
  const chatSelection = translucentTint(
    p.accent,
    background,
    [chatSelectionForeground, foreground],
    isLight ? 0.2 : 0.28,
    4.55
  )

  // Code editor selection (translucent so find matches show through)
  const editorSelection = translucentTint(
    p.accent,
    editorSurface,
    [foreground],
    isLight ? 0.2 : 0.28,
    4.55
  )

  // Git & diff decorations (Orca requires >= 3:1 on --sidebar)
  const gitAdded = ensureContrast(p.green, [sidebar, editorSurface], 3.1, textTarget)
  const gitModified = ensureContrast(p.yellow, [sidebar, editorSurface], 3.1, textTarget)
  const gitDeleted = ensureContrast(p.red, [sidebar, editorSurface], 3.1, textTarget)
  const gitRenamed = ensureContrast(p.cyan, [sidebar, editorSurface], 3.1, textTarget)
  const gitUntracked = ensureContrast(p.bright_green, [sidebar, editorSurface], 3.1, textTarget)
  const gitCopied = ensureContrast(p.blue, [sidebar, editorSurface], 3.1, textTarget)
  const gitIgnored = ensureContrast(p.muted, [sidebar], 3.1, textTarget)

  // Syntax colors (Orca drops tokenColors under 3:1 against --editor-surface)
  const codeColor = (hex: string) => ensureContrast(hex, [editorSurface], 3.2, textTarget)
  const tokComment = codeColor(mutedBase)
  const tokKeyword = codeColor(p.magenta)
  const tokOperator = codeColor(p.bright_blue)
  const tokString = codeColor(p.green)
  const tokEscape = codeColor(p.bright_cyan)
  const tokNumber = codeColor(p.orange)
  const tokFunction = codeColor(p.blue)
  const tokType = codeColor(p.yellow)
  const tokTag = codeColor(p.red)
  const tokProperty = codeColor(p.cyan)
  const tokConstant = codeColor(p.bright_yellow)
  const tokHeading = codeColor(p.accent)
  const tokInvalid = codeColor(p.bright_red)

  const app: OrcaAppTheme = {
    schemaVersion: 1,
    base: p.mode,
    tokens: {
      '--background': background,
      '--editor-surface': editorSurface,
      '--foreground': foreground,

      '--card': card,
      '--card-foreground': cardForeground,
      '--popover': popover,
      '--popover-foreground': popoverForeground,

      '--primary': primary,
      '--primary-foreground': primaryForeground,
      '--secondary': secondary,
      '--secondary-foreground': secondaryForeground,
      '--muted': muted,
      '--muted-foreground': mutedForeground,
      '--accent': hoverFill,
      '--accent-foreground': accentForeground,

      '--border': border,
      '--floating-border': floatingBorder,
      '--menu-separator': border,
      '--input': inputBorder,
      '--ring': p.accent,

      '--chart-1': p.accent,
      '--chart-2': p.green,
      '--chart-3': p.yellow,
      '--chart-4': p.magenta,
      '--chart-5': p.cyan,

      '--sidebar': sidebar,
      '--sidebar-foreground': sidebarForeground,
      '--sidebar-primary': primary,
      '--sidebar-primary-foreground': primaryForeground,
      '--sidebar-accent': sidebarHoverFill,
      '--sidebar-accent-foreground': sidebarAccentForeground,
      '--sidebar-border': sidebarBorder,
      '--sidebar-ring': p.accent,

      '--worktree-sidebar': sidebar,
      '--worktree-sidebar-foreground': sidebarForeground,
      '--worktree-sidebar-accent': sidebarHoverFill,
      '--worktree-sidebar-accent-foreground': sidebarAccentForeground,
      '--worktree-sidebar-border': sidebarBorder,
      '--worktree-sidebar-section-divider': sectionDivider,
      '--worktree-sidebar-ring': p.accent,
      '--worktree-sidebar-active': worktreeActive,
      '--worktree-sidebar-active-border': worktreeActiveBorder,

      '--host-badge': hostBadge,
      '--host-badge-foreground': mutedForeground,

      '--tab-bar': tabBar,
      '--tab-active': tabActive,
      '--tab-active-foreground': tabActiveForeground,
      '--tab-inactive-foreground': tabInactiveForeground,

      '--split-divider': border,
      '--split-divider-hover': p.accent,

      '--chat-user-message': chatUserMessage,
      '--chat-bold-foreground': chatBoldForeground,
      '--chat-muted-foreground': chatMutedForeground,
      '--chat-inline-code': chatInlineCode,
      '--chat-inline-code-foreground': chatInlineCodeForeground,
      '--chat-inline-code-border': chatInlineCodeBorder,
      '--chat-code-block': chatCodeBlock,
      '--chat-selection': chatSelection,
      '--chat-selection-foreground': chatSelectionForeground,

      '--text-link': textLink,
      '--theme-accent-foreground': themeAccentForeground,
      '--editor-selection': editorSelection,

      '--diff-added': gitAdded,
      '--diff-removed': gitDeleted,

      '--git-decoration-added': gitAdded,
      '--git-decoration-modified': gitModified,
      '--git-decoration-deleted': gitDeleted,
      '--git-decoration-renamed': gitRenamed,
      '--git-decoration-untracked': gitUntracked,
      '--git-decoration-copied': gitCopied,
      '--git-decoration-ignored': gitIgnored
    },
    tokenColors: [
      {
        scope: ['comment', 'punctuation.definition.comment', 'string.comment'],
        settings: { foreground: tokComment, fontStyle: 'italic' }
      },
      {
        scope: ['keyword', 'storage', 'storage.type', 'storage.modifier'],
        settings: { foreground: tokKeyword }
      },
      {
        scope: ['keyword.operator', 'punctuation.separator', 'punctuation.accessor'],
        settings: { foreground: tokOperator }
      },
      {
        scope: ['string', 'string.template', 'markup.inline.raw', 'markup.fenced_code'],
        settings: { foreground: tokString }
      },
      {
        scope: ['string.regexp', 'constant.character.escape'],
        settings: { foreground: tokEscape }
      },
      {
        scope: ['constant.numeric', 'constant.language', 'constant.other', 'variable.other.enummember'],
        settings: { foreground: tokNumber }
      },
      {
        scope: ['entity.name.function', 'support.function', 'meta.function-call'],
        settings: { foreground: tokFunction }
      },
      {
        scope: ['entity.name.type', 'entity.name.class', 'support.type', 'support.class'],
        settings: { foreground: tokType }
      },
      {
        scope: ['entity.name.tag', 'support.class.component'],
        settings: { foreground: tokTag }
      },
      {
        scope: [
          'entity.other.attribute-name',
          'variable.parameter',
          'support.type.property-name',
          'meta.property-name'
        ],
        settings: { foreground: tokProperty }
      },
      {
        scope: ['variable', 'variable.other'],
        settings: { foreground }
      },
      {
        scope: ['variable.other.constant'],
        settings: { foreground: tokConstant }
      },
      {
        scope: ['markup.heading', 'meta.separator'],
        settings: { foreground: tokHeading, fontStyle: 'bold' }
      },
      {
        scope: 'markup.italic',
        settings: { foreground, fontStyle: 'italic' }
      },
      {
        scope: 'markup.bold',
        settings: { foreground: chatBoldForeground, fontStyle: 'bold' }
      },
      {
        scope: 'markup.underline',
        settings: { fontStyle: 'underline' }
      },
      {
        scope: 'markup.strikethrough',
        settings: { fontStyle: 'strikethrough' }
      },
      {
        scope: ['markup.underline.link', 'string.other.link'],
        settings: { foreground: tokFunction, fontStyle: 'underline' }
      },
      {
        scope: ['markup.inserted', 'punctuation.definition.inserted'],
        settings: { foreground: gitAdded }
      },
      {
        scope: ['markup.deleted', 'punctuation.definition.deleted'],
        settings: { foreground: gitDeleted }
      },
      {
        scope: ['markup.changed', 'punctuation.definition.changed'],
        settings: { foreground: gitModified }
      },
      {
        scope: ['invalid', 'invalid.illegal', 'invalid.deprecated'],
        settings: { foreground: tokInvalid, fontStyle: 'italic' }
      }
    ]
  }

  // Terminal ANSI palette:
  // In dark mode, black/brightBlack are background/muted and white/brightWhite are foreground/bright_foreground.
  // In light mode, black must be dark ink and brightBlack a readable muted tone (never white-on-white),
  // while white/brightWhite stay light surface shades and ANSI hues meet >= 3:1 contrast on light canvas.
  const termAccent = (hex: string) =>
    isLight ? ensureContrast(hex, [p.background], 3.0, textTarget) : hex
  const termCursor = ensureContrast(p.cursor, [p.background], 3.0, contrastTarget)
  const termBlack = isLight ? foreground : p.background
  const termBrightBlack = isLight
    ? ensureContrast(mutedBase, [p.background], 3.5, foreground)
    : p.muted
  const termWhite = isLight ? p.darker_background : p.foreground
  const termBrightWhite = isLight ? p.background : p.bright_foreground

  const terminal: OrcaTerminalTheme = {
    schemaVersion: 1,
    mode: p.mode,
    terminal: {
      background: p.background,
      foreground: p.foreground,
      cursor: termCursor,
      black: termBlack,
      red: termAccent(p.red),
      green: termAccent(p.green),
      yellow: termAccent(p.yellow),
      blue: termAccent(p.blue),
      magenta: termAccent(p.magenta),
      cyan: termAccent(p.cyan),
      white: termWhite,
      brightBlack: termBrightBlack,
      brightRed: termAccent(p.bright_red),
      brightGreen: termAccent(p.bright_green),
      brightYellow: termAccent(p.bright_yellow),
      brightBlue: termAccent(p.bright_blue),
      brightMagenta: termAccent(p.bright_magenta),
      brightCyan: termAccent(p.bright_cyan),
      brightWhite: termBrightWhite
    }
  }

  return { app, terminal }
}
