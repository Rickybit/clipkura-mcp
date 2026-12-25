---
version: 2.0
name: ClipKura-design-system
inspired_by: VoltAgent/awesome-design-md (linear.app/DESIGN.md)
description: "A quiet, software-craft knowledge workspace that grew out of Linear's dark-first design system from VoltAgent/awesome-design-md. Neutral gray surfaces (#181818 -> #212121 -> #2a2a2a -> #363636) separate things by fill instead of by line, light gray ink (#f5f5f5) carries the text, and a restrained lavender-blue (#5e6ad2) is the single accent. One soft violet light marks today's picks. Spacing moves in steps of 4px, and corners come in three radii, smaller inside than outside. A light theme uses the same ladder, so users can switch between Dark, Light, and System modes."

colors:
  dark:
    primary: "#5e6ad2"
    primary-hover: "#7480e8"
    primary-focus: "#5e69d1"
    on-primary: "#ffffff"
    accent-fg: "#9aa4f4"
    accent-soft: "rgba(94, 106, 210, 0.14)"
    focus-ring: "#9aa4f4"
    canvas: "#181818"
    surface-1: "#212121"
    surface-2: "#2a2a2a"
    surface-3: "#363636"
    surface-4: "#212121"
    thumb: "#4f4f4f"
    hairline-strong: "#4a4a4a"
    hairline-tertiary: "#585858"
    ink: "#f5f5f5"
    ink-muted: "#d0d0d0"
    ink-subtle: "#adadad"
    ink-tertiary: "#a3a3a3"
    semantic-success: "#27a644"
    semantic-warn: "#e5a00d"
    semantic-danger: "#e5484d"
    kind-tweet-dot: "#38bdf8"
    kind-article-dot: "#34d399"
    kind-idea-dot: "#fbbf24"
    picks-glow: ["#dde4f4", "#7c6eb8", "#2a436e"]
    project-marks: ["#b4552d", "#3f6fc4", "#2f7f58", "#7d5bbf", "#23797f", "#b04a72"]
  light:
    primary: "#5e6ad2"
    primary-hover: "#4e5ac0"
    primary-focus: "#5e69d1"
    on-primary: "#ffffff"
    accent-fg: "#4e5ac0"
    accent-soft: "rgba(94, 106, 210, 0.10)"
    focus-ring: "#4e5ac0"
    canvas: "#f0f0f0"
    surface-1: "#ffffff"
    surface-2: "#f5f5f5"
    surface-3: "#e7e7e7"
    surface-4: "#ffffff"
    thumb: "#ffffff"
    hairline-strong: "#cfcfcf"
    hairline-tertiary: "#b8b8b8"
    ink: "#141414"
    ink-muted: "#3d3d3d"
    ink-subtle: "#636363"
    ink-tertiary: "#666666"
    semantic-success: "#1f883d"
    semantic-warn: "#b45309"
    semantic-danger: "#cf222e"
    kind-tweet-dot: "#0284c7"
    kind-article-dot: "#16a34a"
    kind-idea-dot: "#d97706"
    picks-glow: ["#7c6eb8", "#6088cc"]
    project-marks: ["#b4552d", "#3f6fc4", "#2f7f58", "#7d5bbf", "#23797f", "#b04a72"]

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
  narrow-screen: # 880px and less
    title: 32px
    heading: 18px
    body: 17px
    note: 15px
    caption: 13px
    micro: 12px
    dock-label: 11px

rounded:
  sm: 6px
  md: 10px
  lg: 16px
  pill: 9999px

spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 20px
  xl: 24px
  xxl: 32px
---

# ClipKura Design System (`DESIGN.md`)

> Based on the `DESIGN.md` methodology from [VoltAgent/awesome-design-md](https://github.com/VoltAgent/awesome-design-md) (specifically adapting the Linear dark-first design language for a Japanese/English personal knowledge vault and AI-agent workspace).

## 1. Visual Philosophy & Atmosphere

- **Fill, not line**: Depth is a four-step ladder of neutral grays (`canvas` → `surface-1` → `surface-2` → `surface-3`). A thing is separated from what is behind it by sitting on a different step, not by a border, a top highlight, a shadow or a gradient. The grays have no tint.
- **Lines that stay**: text fields (`1px hairline-strong`, so it is clear where to type), the swipe stamps, the left bar of a quote (`2px`), and the preview frame of a share page. Before adding another line, try a step on the ladder or more space.
- **Restrained chromatic accent**: Lavender-blue (`#5e6ad2`) fills primary CTAs and the undo countdown, nothing else. The one exception is saving an edit (`.btn-save`, `--save` `#15803d`, white text above 4.5:1): green, so that it stands apart from the lavender actions around it. Lavender text, icons and focus rings use `accent-fg`, which is lighter in the dark theme and darker in the light one so that text stays above 4.5:1. Never used decoratively across large backgrounds.
- **One light**: today's picks are the one place with a decorative gradient (`--picks-glow`): a silver, violet and navy light that comes up from the lower edge of the tile on the home tab, and of the opened strip in the vault. It points at what is new each day, so nothing else gets one. The light theme uses a pale version. Text that stands on the light, not on a card, is one step stronger (`ink-muted` instead of `ink-subtle`, `ink` instead of `ink-muted`) and stays above 4.5:1; check that at the brightest spot when changing the colors.
- **Say it once**: a fact or control appears in one place on a screen. The author is in the card header, so the title does not repeat it (`titleWithoutAuthor`), and the body does not repeat the title (`bodyAfterTitle`); stored data is not changed. The number of hits is shown only while a filter is on. Today's picks start folded in the vault when the app opens with the home tab, which already shows them.
- **High information density without clutter**: Knowledge items (tweets, articles, ideas) support both a comfortable **Card Grid** and a **Linear-style Compact List** so 100+ saved items can be scanned and filtered rapidly.
- **Seamless Dark / Light / System parity**: Every color token maps cleanly across `[data-theme="dark"]` (default) and `[data-theme="light"]`, with pre-paint initialization to eliminate flash of wrong theme.
- **App icon (brand mark)**: A white Japanese storehouse (*kura*) on a near-black tile with a faint top-lit gradient (`#1c1d21` → `#08090a`) and a `9%` white hairline so it stays visible on the dark canvas: ridge with upturned ends, curved eaves, plaster wall, a *namako-kabe* band drawn as white lattice joints over the dark tile, and a white paperclip crest in a black (`#0b0c0e`) circle. The source is `web/public/favicon.svg` (64-unit grid, `rx 14`); the PNGs next to it are rendered from it (`apple-touch-icon.png` and `icon-maskable-512.png` are full-bleed, without the hairline, with the mark scaled to 88% and 72%).

## 2. Surface, Spacing & Corner Rules

| Level | Dark Surface | Light Surface | Usage |
|---|---|---|---|
| 0 (Canvas) | `#181818` | `#f0f0f0` | App background, top bar (translucent) |
| 1 (Panel) | `#212121` | `#ffffff` | Cards, tiles, panels, the sidebar, search box |
| 2 (Inside a panel / Hover) | `#2a2a2a` | `#f5f5f5` | Cards inside a panel, text fields, hover of a card or row |
| 3 (Control) | `#363636` | `#e7e7e7` | Buttons, selects, chips, kbd hints, the active nav item, the track of a tab group |
| Thumb | `#4f4f4f` | `#ffffff` | The selected button of a tab group, on a level 3 track |
| 4 (Overlay) | `#212121` + scrim | `#ffffff` + scrim | Modals, slide-over detail drawer (the only surfaces with a shadow) |

- **Scrim**: it only dims, without a blur. A blurred page would be drawn again for every frame of what moves above it, which showed as stutter. Behind a photo it is darker (`--scrim-photo`) and the same in both themes.
- **Spacing** moves in steps of `4px`: `16px` between cards, `20px` inside a card, `24px` inside a panel, `32px` at the sides of the page.
- **Corners** have three radii, and the inner one is always smaller than the outer one: `16px` for panels and cards, `10px` for controls and cards inside a panel, `6px` for chips and thumbs. Dots, small count and source badges, and the swipe stamps are fully round.
- **Narrow screens**: nothing widens the page. A long URL or word breaks inside its card or the drawer (Safari does not break a URL at its slashes), a long memo in a list row ends with an ellipsis (its title may take two lines there), and a tab group with words (`.seg-fill`) fills the width on one line and scrolls sideways when it still cannot fit.
- **Sidebar**: a panel of its own, `12px` from the edge of the window. The button at its upper right closes it to a strip as wide as its icons (`72px` instead of `264px` with the margin) and opens it again. Open or closed, every icon stays on the same vertical line, and the strip still switches views and filters by project, with the names as tooltips. The brand and the button stay at the top and the settings at the bottom; only what is between them scrolls. Icons in it have a faint fill. Narrow windows (`880px` and less) have the dock instead.
- **Dock** (`MobileDock`, `880px` and less): a floating bar at the lower edge with the four tabs, each an icon with its name (`11px`), and a round lavender "+" (`62px`) at the right that opens the capture dialog. The tab on screen is `accent-fg`; tapping it again goes back to its top. Above the page there are only the name of the view with the theme button, which scroll away, and the search box, which stays.
- **Filters in the vault** (`FilterPanel`, `880px` and less): projects, tags, kind, status and メモあり fold behind one line 絞り込み at the top of the vault, closed at first. While closed, the line names the kind, status and メモあり that are on; how many items are left and クリア stay on it either way. Sorting and the switch between cards and list stay outside.
- **Glass only on what floats**: the dock is see-through with a blur (`--glass`, `--glass-edge`, `--shadow-dock`), as controls are in Apple's Human Interface Guidelines. Cards, the drawer and dialogs hold text to read and stay solid. With reduced transparency or increased contrast in the system settings, the dock and the bar with the search box are solid too, and increased contrast makes the quieter text, the lavender text and the lines of text fields stronger.

## 3. Typography & Micro-Semantics

- **Text steps**: sizes are tokens (`--text-micro` `11px` to `--text-display` `17.5px`), and nothing is smaller than `11px`. On narrow screens the same tokens are larger: `17px` for what is read, `15px` for notes and buttons, `13px` for metadata, `12px` for chips. Use a token, also in inline styles, so both widths follow.
- **Japanese + Latin clarity**: Headings use `-0.02em` tracking; Japanese body copy maintains `1.65` line-height for effortless reading of technical summaries.
- **Monospace metadata**: Item IDs (`#136`), dates (`2026-12-07`), project slugs (`keyboard`), keyboard shortcuts (`⌘K`, `N`), and AI Context Briefs render in monospace.
- **Kind indicators**: A colored dot before the plain word distinguishes `tweet` (sky), `article` (emerald), and `idea` (amber) without overpowering card titles.
- **Project marks**: a project in the sidebar has a `20px` square with its icon, white on one of six muted colors (`--project-1` to `--project-6`, above 4.5:1, the same in both themes). The icon comes from the list in `src/core/projectIcons.ts`: the embedding model picks the one closest to the project's name and avoids one another project has, or the user chooses one under 編集 on the project's page. Until there is one (AI search off, or the server not reached yet) the square shows the first letter. The color follows the project's ID, so it never changes. They tell projects apart in the closed sidebar; nothing else uses these colors. The picker shows the same icons in plain ink, the chosen one tinted like a selected tag.
- **What the AI made**: a Sparkles icon marks it, beside the plain words. The AI's projects sit apart from the user's: under their own heading in the sidebar, in their own tab of the projects page, and as a separate row of badges in the item drawer, each badge with the icon. On the project's page a soft lavender pill (`.ai-origin`, `accent-soft` with `accent-fg` text) says AIのプロジェクト. The description of the images has the icon and the lavender box of the AI summary; once the user rewrites it, it loses both and says so. The user's own things carry no mark.
- **Memo callouts**: Personal action memos (`自作キーボードの参考に`, `後でやる`) sit on a faint warm tint (`warn-bg`) instead of a bright solid yellow fill.

## 4. Interaction & Keyboard Ergonomics

- **Touch**: on narrow screens everything to tap is at least `44px` high and wide. Chips look smaller (`32px`) and have the rest of it around them, so rows of chips are `12px` apart. Links inside a text are the exception.
- `⌘K` / `Ctrl+K` or `/`: Focus global search bar immediately.
- `N`: Open Quick Capture modal (when not typing in an input).
- `Esc`: Close what is on top: the photo, the modal, or the detail drawer. A photo also closes with `Space`, and `←` / `→` show the one before or after.
- Theme toggle (`Dark` / `Light` / `System`) is always one click away: in the top bar, and on a phone beside the name of the view.
- While the detail drawer, a dialog or the photo viewer is open, the page behind holds still (`useScrollLock`): the wheel and a finger move only what is on top, also over its buttons and the scrim.
- Keyboard focus shows a solid `2px` ring (`focus-ring`). Around a primary button there is a `2px` gap, because the ring is close to the fill.
- **Unsaved edits**: a form on a page saves with one button, next to the page's other actions at the top (保存 beside キャンセル), not a second one at the end of the form; キャンセル goes back to what is saved. Leaving the page with edits not saved asks first, out of what was pressed: 保存して戻る (focused), 編集を続ける (also `Esc` and the scrim), or 保存せずに戻る; when another tab is the way out (the sidebar, its projects and tags, the dock, typing in the search box or `⌘K`), the answers say 移動 instead of 戻る. Staying puts back what the search box held. Closing or reloading the tab leaves it to the browser's own question.

## 5. Motion

Motion shows where something came from or went; it never delays an action. The tokens are in `:root` of `web/src/styles.css`.

| Token | Value | Usage |
|---|---|---|
| `--ease-out` | `cubic-bezier(0.23, 1, 0.32, 1)` | Default for anything that moves or enters |
| `--ease-sheet` | `cubic-bezier(0.32, 0.72, 0, 1)` | Detail drawer coming in |
| `--ease-spring` | `cubic-bezier(0.42, 1.67, 0.21, 0.9)` | Overshoots: only for a card that was let go too early |
| `--dur-press` / `--dur-fast` | `100ms` / `150ms` | Press feedback / hover, fades |
| `--dur-view` | `400ms` | Another view coming up |
| `--dur-move` / `--dur-leave` | `220ms` / `240ms` | Tab highlight, new rows / a swiped card or the drawer leaving, folding |
| `--dur-panel` / `--dur-spring` | `280ms` / `350ms` | Drawer, card coming up, opening / card springing back |

- **Press**: buttons scale to `0.97`, tiles and rows to `0.98`.
- **Enter**: from `scale(0.96)` and transparent, never from `scale(0)`.
- **Leave**: the way it came, a little faster. The detail drawer slides back out to the right, and what is behind it can be used at once.
- **Out of what was pressed** (`useGrowFrom`): a photo grows out of its thumbnail above the detail drawer, like Quick Look on a Mac, and the capture and share dialogs out of their buttons, as does the question about unsaved edits out of the button that would leave them. Closing takes them back there with the timing of the drawer, from wherever they are by then. While a photo is out, its place in the gallery is empty.
- **Photo viewer** (`usePhotoDrag`): the photo follows the finger. Pulled down past `90px` or flicked, it goes back to its thumbnail; sideways shows the one before or after. Every drag has a button or a key that does the same.
- **Open and fold** (`useFold`, `glideHeight`): what folds away glides its height with the timing of the drawer, so what is below follows instead of jumping: the text of a pick, the picks at the top of the vault, its filters on a narrow screen, the AI's projects still growing (育ち中) at the end of their tab. Toggled halfway, it turns around from where it is. The share dialog grows and folds the same way when its preview, a new link or an error comes or goes (`useGlidingHeight`), then scrolls what came into sight.
- **Videos**: a poster has a small dark pill at its lower left with ▶ and the length, on cards and in the gallery. A saved video plays in its place in the gallery, not in the photo viewer, whose drags and clicks would fight with the player's controls.
- **Sidebar**: its width glides with the timing of the drawer and the page follows. Labels fade, icons do not move, and the button travels with the edge it sits on.
- **Views** (`.view`): switching to another tab brings the new page up `16px` while it fades in (`--dur-view`, `400ms`). A project out of its list, the way back, and what a page loads after it came up only fade. The search box and the dock stay where they are.
- **Dock** (`useDockFold`): reading down folds it to the home icon and the "+", so the page has the room; it closes into its first icon with the timing of the drawer, and the names fade out. It folds after `16px` down and opens after `12px` up, so a resting finger does not move it, and it is always open near the top of the page, on another view, and when the keyboard focus gets into it. Switching between keyword and AI search keeps the focus in the search box.
- **Cards when the page gets wider or narrower** (`markCardGrids`): as the sidebar opens or closes, every card glides straight to its new place and size in the same time, also when the number of columns changes. Lines of text break as the card gets there. What stands above the cards (filters, page heading) glides too, so its wrapping does not push them, and when you have scrolled, the first card in sight stays at its height in the window. Resizing the window itself follows at once.
- **Come and go** (`useGlidingPlaces`): a dismissed card slides out, then the others glide to their new place. A pick chosen from the list comes up from there, and the one it covers waits right behind it.
- **Tab groups**: one highlight slides to the selected button (`SlidingThumb`) instead of each button having its own.
- **Swipe** (`useSwipe`, today's picks on the home tab): the card follows the finger without easing, and a stamp says what letting go will do. It goes through past `30%` of the width (at most `130px`) or on a flick, and springs back otherwise. Every swipe has a button that does the same, and can be undone for 5 seconds.
- **Reduced motion**: movement goes, short fades stay. Only the finger moves a card.
