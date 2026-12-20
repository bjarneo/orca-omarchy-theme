# orca-omarchy-theme

**Live [Omarchy](https://omarchy.org) desktop theme sync for [Orca](https://orca.dev).**

Switch your Omarchy theme once — with `omarchy theme set` or from the Omarchy menu — and Orca's **app chrome**, **code editor**, and **integrated terminal** retint themselves automatically in real time. No manual exports, no shell hooks, and no restarting Orca.

[![Orca](https://img.shields.io/badge/Orca-%3E%3D1.4.251-111827?style=flat-square)](https://orca.dev)
[![Omarchy](https://img.shields.io/badge/Omarchy-Live%20Sync-2f855a?style=flat-square)](https://omarchy.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

![Omarchy Theme for Orca — Dark and Light preview](images/cover.png)

---

## Why

Omarchy themes your entire Linux desktop from a single `colors.toml` palette — your bar, terminal, editor, browser, and window borders all move together. **orca-omarchy-theme** plugs Orca straight into that loop using Orca's native `appearance.apply` plugin API, so switching from *Black Moss* to *Tokyo Night* to *Catppuccin Latte* keeps Orca completely in sync.

## Features

- **Full-surface sync** — Themes Orca's workspace chrome, sidebars, tabs, popovers, agent chat bubbles, diff & Git decorations, Monaco editor `tokenColors`, and the 16-color ANSI terminal palette from one source of truth.
- **Instant live updates** — Watches Omarchy's active theme state directory and handles `omarchy-theme-set`'s atomic directory swap cleanly, with a lightweight fallback poll so changes are never missed.
- **Automatic dark & light mode** — Follows `mode`, `theme_type`, `light.mode`, or background luminance automatically, switching Orca's appearance mode, surface elevation, and light-safe ANSI terminal palette (readable dark ink for `black`/`brightBlack` and contrast-checked ANSI hues on light canvases).
- **WCAG contrast protection** — Orca drops any theme token that falls below its contrast floors (`4.5:1` for UI text/surface pairs, `3:1` for Git decorations and syntax tokens). Every mapped pair is checked and minimally nudged when needed so every stock and custom Omarchy theme renders cleanly without falling back to Orca defaults.
- **Modern + legacy Omarchy paths** — Reads `~/.local/state/omarchy/current/theme/colors.toml` first and falls back to `~/.config/omarchy/current/theme/colors.toml` for older Omarchy installs.
- **Zero external hooks or build step** — Pure TypeScript loaded directly by Orca's plugin runtime.

---

## Install

### Option 1: Install from GitHub via the Orca CLI (recommended)

```bash
orca plugin install bjarneo/orca-omarchy-theme
```

Orca will display the plugin's requested permissions and print an `--approve <fingerprint>` command to confirm installation. Re-run with that flag to activate live syncing immediately.

### Option 2: Install from Orca Settings

1. Open **Orca → Settings → Plugins** and make sure plugins are turned on.
2. Install from Git URL: `https://github.com/bjarneo/orca-omarchy-theme`.
3. Review and approve the requested permissions.

### Option 3: Load locally for hacking

```bash
git clone https://github.com/bjarneo/orca-omarchy-theme.git
orca plugin dev load ./orca-omarchy-theme
```

Once active, test it by switching your Omarchy theme:

```bash
omarchy theme set tokyo-night
omarchy theme set catppuccin-latte
```

---

## Permissions

Because this plugin watches local Omarchy theme files and updates Orca's live appearance, Orca asks you to explicitly approve its permissions before running:

| Permission | Why it is needed |
| --- | --- |
| `trusted-worker` | Runs a background Node.js worker to read and watch `~/.local/state/omarchy/current/`. |
| `appearance:write` | Calls `appearance.read` and `appearance.apply` to publish and select your app, editor, and terminal colors. |
| `settings:own` | Reads and persists this plugin's own settings (`enabled`, `showStatusBar`). |

The plugin makes **zero network requests**, never reads workspace files or secrets, and only inspects Omarchy's active theme metadata (`colors.toml`, `theme.name`, `theme.generation`, `light.mode`).

---

## Commands & Settings

### Commands
- **`Sync Omarchy Theme Now`** (`omarchy-theme.sync`) — Available in the Command Palette or by clicking the Omarchy status bar item. Forces an immediate re-read and re-apply.

### Settings (`Settings → Plugins → Omarchy Theme`)
| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| **Auto-sync with Omarchy** (`enabled`) | `boolean` | `true` | Automatically update Orca whenever your Omarchy theme changes. |
| **Show active theme in status bar** (`showStatusBar`) | `boolean` | `true` | Display the current Omarchy theme name in Orca's status bar (hiding it keeps background sync running). |

---

## How It Works

```text
~/.local/state/omarchy/current/
├── theme/colors.toml      ─┐
├── theme/light.mode       ─┼─▶ src/omarchy.ts   (resolve semantic palette + mode)
├── theme.name             ─┤        │
└── theme.generation       ─┘        ▼
                             src/mapper.ts       (WCAG contrast-checked Orca tokens,
                                     │            Monaco tokenColors & 16-color ANSI)
                                     ▼
                             src/index.ts        (fs.watch + atomic-swap debounce +
                                                  appearance.read/apply with retry)
```

1. **Palette resolution (`src/omarchy.ts`)** mirrors `/usr/share/omarchy/bin/omarchy-theme-color`: legacy `color0`–`color15` and short-name aliases, derived background/bright shades, and mode detection.
2. **Token mapping (`src/mapper.ts`)** translates Omarchy roles into Orca's public CSS tokens, syntax scopes, and terminal ANSI palette while verifying contrast ratios (`>= 4.5:1` for UI text pairs, `>= 3:1` for Git & syntax colors) and keeping payloads well under Orca's 16 KiB limit.
3. **Live watcher (`src/index.ts`)** watches the parent state directory (so `rm -rf` + `mv` swaps in `omarchy-theme-set` never break the watcher), debounces writes, retries optimistic `conflict` / `rate_limited` responses from `appearance.apply`, and updates the status bar item with the active theme name.

---

## Development

Requirements: **Orca >= 1.4.251** with the `orca` CLI available.

```bash
# Generate Orca TypeScript typings (.orca/types/)
orca plugin types .

# Validate manifest and host API usage
orca plugin validate . --json

# Run unit tests (includes WCAG validation against every stock Omarchy theme on disk)
orca plugin test . --json

# Run full plugin checks
orca plugin check . --json

# Watch and live-reload during development
orca plugin dev watch .
```

> **Note on plugin ID:** The repository is named `orca-omarchy-theme`, while `orca-plugin.json` uses `"id": "omarchy-theme"` because Orca reserves `orca-*` plugin IDs for its official catalog. When installed from GitHub, Orca identifies the plugin as `bjarneo.omarchy-theme`.

---

## License

[MIT](LICENSE) © [Bjarne Oeverli](https://github.com/bjarneo)
