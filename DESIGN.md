---
version: 1.0
name: ClipKura-design-system
inspired_by: VoltAgent/awesome-design-md (linear.app/DESIGN.md)
description: "A quietly luxurious, software-craft knowledge workspace inspired by Linear's dark-first design system from VoltAgent/awesome-design-md. Built around a near-black obsidian canvas (#08090a), a four-step charcoal surface ladder (#0f1011 -> #141516 -> #18191a -> #1f2023), 1px hairline borders (#23252a), light gray ink (#f7f8f8), and restrained Linear lavender-blue (#5e6ad2) as the single primary accent. Includes a harmonized light theme parity layer so users can switch seamlessly between Dark, Light, and System modes."

colors:
  dark:
    primary: "#5e6ad2"
    primary-hover: "#7480e8"
    primary-focus: "#5e69d1"
    on-primary: "#ffffff"
    accent-soft: "rgba(94, 106, 210, 0.14)"
    accent-border: "rgba(94, 106, 210, 0.35)"
    canvas: "#08090a"
    surface-1: "#0f1011"
    surface-2: "#141516"
    surface-3: "#18191a"
    surface-4: "#1f2023"
    hairline: "#23252a"
    hairline-strong: "#34343a"
    hairline-tertiary: "#3e3e44"
    ink: "#f7f8f8"
    ink-muted: "#d0d6e0"
    ink-subtle: "#8a8f98"
    ink-tertiary: "#8b919c"
    semantic-success: "#27a644"
    semantic-warn: "#e5a00d"
    semantic-danger: "#e5484d"
    kind-tweet-bg: "rgba(56, 189, 248, 0.12)"
    kind-tweet-fg: "#7dd3fc"
    kind-article-bg: "rgba(52, 211, 153, 0.12)"
    kind-article-fg: "#6ee7b7"
    kind-idea-bg: "rgba(251, 191, 36, 0.12)"
    kind-idea-fg: "#fcd34d"
  light:
    primary: "#5e6ad2"
    primary-hover: "#4e5ac0"
    primary-focus: "#5e69d1"
    on-primary: "#ffffff"
    accent-soft: "rgba(94, 106, 210, 0.10)"
    accent-border: "rgba(94, 106, 210, 0.28)"
    canvas: "#f7f8fa"
    surface-1: "#ffffff"
    surface-2: "#f1f3f6"
    surface-3: "#e8ebf0"
    surface-4: "#ffffff"
    hairline: "#e3e6ee"
    hairline-strong: "#ccd1dc"
    hairline-tertiary: "#b6bccb"
    ink: "#111318"
    ink-muted: "#3b4252"
    ink-subtle: "#646d7d"
    ink-tertiary: "#5c6473"
    semantic-success: "#1f883d"
    semantic-warn: "#b45309"
    semantic-danger: "#cf222e"
    kind-tweet-bg: "rgba(2, 132, 199, 0.10)"
    kind-tweet-fg: "#0369a1"
    kind-article-bg: "rgba(22, 163, 74, 0.10)"
    kind-article-fg: "#15803d"
    kind-idea-bg: "rgba(217, 119, 6, 0.11)"
    kind-idea-fg: "#b45309"

typography:
  sans: "'Inter', -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Hiragino Sans', 'Noto Sans JP', sans-serif"
  mono: "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
  headline:
    fontSize: 22px
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: -0.025em
  card-title:
    fontSize: 14.5px
    fontWeight: 600
    lineHeight: 1.42
    letterSpacing: -0.012em
  body-sm:
    fontSize: 13.5px
    fontWeight: 400
    lineHeight: 1.60
    letterSpacing: 0
  caption:
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.40
    letterSpacing: 0
  eyebrow:
    fontSize: 11px
    fontWeight: 600
    lineHeight: 1.30
    letterSpacing: 0.06em
  mono-sm:
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.50

rounded:
  xs: 4px
  sm: 6px
  md: 8px
  lg: 10px
  xl: 14px
  pill: 9999px

spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 32px
---

# ClipKura Design System (`DESIGN.md`)

> Based on the `DESIGN.md` methodology from [VoltAgent/awesome-design-md](https://github.com/VoltAgent/awesome-design-md) (specifically adapting the Linear dark-first design language for a Japanese/English personal knowledge vault and AI-agent workspace).

## 1. Visual Philosophy & Atmosphere

- **Dark-first craft**: Depth is expressed through a four-step charcoal surface ladder (`canvas` → `surface-1` → `surface-2` → `surface-3`) and crisp `1px` hairline borders rather than heavy drop shadows or noisy gradients.
- **Subtle pixel-rendered edge**: Elevated cards and drawers on dark surfaces carry a faint `inset 0 1px 0 rgba(255, 255, 255, 0.04)` top edge highlight.
- **Restrained chromatic accent**: Lavender-blue (`#5e6ad2`) is reserved for active navigation, focus rings (`2px` at 45% opacity), and primary CTAs — never used decoratively across large backgrounds.
- **High information density without clutter**: Knowledge items (tweets, articles, ideas) support both a comfortable **Card Grid** and a **Linear-style Compact List** so 100+ saved items can be scanned and filtered rapidly.
- **Seamless Dark / Light / System parity**: Every color token maps cleanly across `[data-theme="dark"]` (default) and `[data-theme="light"]`, with pre-paint initialization to eliminate flash of wrong theme.
- **App icon (brand mark)**: A white Japanese storehouse (*kura*) on a near-black tile with a faint top-lit gradient (`#1c1d21` → `#08090a`) and a `9%` white hairline so it stays visible on the dark canvas: ridge with upturned ends, curved eaves, plaster wall, a *namako-kabe* band drawn as white lattice joints over the dark tile, and a white paperclip crest in a black (`#0b0c0e`) circle. The source is `web/public/favicon.svg` (64-unit grid, `rx 14`); the PNGs next to it are rendered from it (`apple-touch-icon.png` and `icon-maskable-512.png` are full-bleed, without the hairline, with the mark scaled to 88% and 72%).

## 2. Surface & Elevation Rules

| Level | Dark Surface | Light Surface | Border | Usage |
|---|---|---|---|---|
| 0 (Canvas) | `#08090a` | `#f7f8fa` | none | App background |
| 1 (Panel) | `#0f1011` | `#ffffff` | `1px hairline` | Sidebar, cards, info panels |
| 2 (Hover / Raised) | `#141516` | `#f1f3f6` | `1px hairline-strong` | Card hover, active tabs, search input |
| 3 (Control / Active) | `#18191a` | `#e8ebf0` | `1px hairline-strong` | Pressed states, nested badges, kbd hints |
| 4 (Overlay / Focus) | `#1f2023` + scrim | `#ffffff` + scrim | `1px hairline-strong` | Modals, slide-over detail drawer |

## 3. Typography & Micro-Semantics

- **Japanese + Latin clarity**: Headings use `-0.02em` tracking; Japanese body copy maintains `1.65` line-height for effortless reading of technical summaries.
- **Monospace metadata**: Item IDs (`#136`), dates (`2026-12-07`), project slugs (`keyboard`), keyboard shortcuts (`⌘K`, `N`), and AI Context Briefs render in monospace.
- **Kind indicators**: Low-saturation tinted badges distinguish `tweet` (sky), `article` (emerald), and `idea` (amber) without overpowering card titles.
- **Memo callouts**: Personal action memos (`自作キーボードの参考に`, `後でやる`) use a quiet subtle surface with a `2px` warm left accent bar instead of bright solid yellow fills.

## 4. Interaction & Keyboard Ergonomics

- `⌘K` / `Ctrl+K` or `/`: Focus global search bar immediately.
- `N`: Open Quick Capture modal (when not typing in an input).
- `Esc`: Close open detail drawer or modal.
- Theme toggle (`Dark` / `Light` / `System`) is always one click away in the sidebar footer and mobile/top bar.

## 5. Motion

Motion shows where something came from or went; it never delays an action. The tokens are in `:root` of `web/src/styles.css`.

| Token | Value | Usage |
|---|---|---|
| `--ease-out` | `cubic-bezier(0.23, 1, 0.32, 1)` | Default for anything that moves or enters |
| `--ease-sheet` | `cubic-bezier(0.32, 0.72, 0, 1)` | Detail drawer coming in |
| `--ease-spring` | `cubic-bezier(0.42, 1.67, 0.21, 0.9)` | Overshoots: only for a card that was let go too early |
| `--dur-press` / `--dur-fast` | `100ms` / `150ms` | Press feedback / hover, fades |
| `--dur-move` / `--dur-leave` | `220ms` / `240ms` | Tab highlight, new rows / a swiped card or the drawer leaving |
| `--dur-panel` / `--dur-spring` | `280ms` / `350ms` | Drawer, card coming up / card springing back |

- **Press**: buttons scale to `0.97`, tiles and rows to `0.98`.
- **Enter**: from `scale(0.96)` and transparent, never from `scale(0)`.
- **Leave**: the way it came, a little faster. The detail drawer slides back out to the right, and what is behind it can be used at once.
- **Tab groups**: one highlight slides to the selected button (`SlidingThumb`) instead of each button having its own.
- **Swipe** (`useSwipe`, today's picks on the home tab): the card follows the finger without easing, and a stamp says what letting go will do. It goes through past `30%` of the width (at most `130px`) or on a flick, and springs back otherwise. Every swipe has a button that does the same, and can be undone for 5 seconds.
- **Reduced motion**: movement goes, short fades stay. Only the finger moves a card.
