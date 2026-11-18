# Pull Sheet Wizard — Ecosystem Visual Stylization Guide (`stylize.md`)

> **Target Application:** `C:\Users\shanni\Documents\Pull Sheet Wizard\vite-version\` (Vite Single-File App)  
> **Target Audience:** Antigravity AI instances and engineers restyling **Pull Sheet Wizard** to match the visual aesthetic of the **MTO Wizard / Report Wizard** ecosystem.  
> **Strict Scope Rule:** **DO NOT CHANGE THE LAYOUT.** Every section, sidebar, header, grid, stack, modal, and print container must retain its exact structural placement, dimensions, and continuous-scroll behavior. This guide specifies **visual styling only** (colors, typography, icons, neumorphic surface physics, dual Light/M3-Dark theme support, buttons, inputs, toasts, and modal chrome).

---

## 1. Visual Audit: Current State vs. Target Ecosystem Aesthetic

Inspection of the live `PullSheetWizard.html` bundle via headless Puppeteer (`1440×900`) and `vite-version/src/style.css` identified the following visual gaps relative to the rest of the ecosystem:

| Visual Layer | Current Pull Sheet Wizard | Target Ecosystem Standard (MTO Wizard Style) |
| :--- | :--- | :--- |
| **Theme & Canvas** | Dark-only near-black navy (`hsl(225, 25%, 6%)` / `#0b0d13` body, `#08090d` sidebar) | **Dual-mode**: Soft Light Clay (`#e0e5ec`) + **Google Material 3 (M3) Dark Grey (`#202124`)**, never pitch black (`#000000`), with a 3-state `Auto / Dark / Light` switcher |
| **Surfaces & Depth** | Flat dark panels with sharp `1px solid` borders and black drop shadows | **Tactile Soft Neumorphism**: Dual light/dark shadows (`.neu-flat` extruded cards, `.neu-pressed` carved input wells, `.neu-well` recessed pill tracks) |
| **Color Accents** | Vivid violet/purple (`hsl(255, 85%, 65%)`), bright neon green CTAs (`hsl(145, 80%, 45%)`), solid red Reset button (`hsl(355, 85%, 55%)`) | **Flagship Blue Gradient** (`#1d7cf2` $\rightarrow$ `#1868d1`) for primary CTAs, `--neu-accent` (`#1a73e8` light / `#8ab4f8` dark) for active states, and soft Rose/Emerald/Amber semantic text & icon tints |
| **Typography** | `Outfit` + `Plus Jakarta Sans`, `JetBrains Mono` only on one modal badge | **Tri-Font Stack**: `Century Gothic` / `Questrial` (`font-geometric`) for headers, `Plus Jakarta Sans` (`font-sans`) for UI controls, `JetBrains Mono` (`font-mono`) for numbers, dimensions, job #s, and badges |
| **Icons** | Inline `<svg>` Feather-style stroke icons in `index.html` and `src/main.js` | **Google Material Symbols Rounded** variable font (`FILL 0` default $\rightarrow$ `FILL 1` on hover/active) |
| **Input Bugs Observed** | `input[type="number"]` (`THICKNESS (IN)` in Lay-Up Wizard cards) falls outside `style.css` selector `input[type="text"], input[type="date"], select`, rendering an unstyled bright white box in dark mode; native browser date picker icon shown | Unified carved `.neu-pressed` styling applied to **all** inputs (`text`, `number`, `date`, `select`), hiding native date indicator in favor of a clickable `calendar_month` Material icon |
| **Tabs & Toggles** | Underline `.tabs` (`project_metadata` / `material_summary`) and flat bordered `.toggle-group` | Recessed pill tracks (`.neu-well`, `border-radius: 9999px`) with inset active pills (`.neu-btn-active`) |
| **Toasts** | Dark card with a hard `4px` left color stripe and no status icon | Floating `.neu-flat` card with semantic translucent background/border tint, filled Material status icon, `font-geometric` title, and `slide-up` entrance |

---

## 2. Strict Layout Preservation Contract

**Do not modify Pull Sheet Wizard's layout structure.** Keep the following structural CSS rules and HTML hierarchy completely intact:

- **`.app-container`:** Flex row with sticky `280px` left `.sidebar` (`position: sticky; top: 0; height: 100vh`) and fluid `.main-content`.
- **`.sidebar`:** Corporate Interiors emblem header at top, vertical 5-item `.nav-menu` (`Dashboard`, `Project Details`, `Lay-Up Wizard`, `SQLite Export`, `Settings`), and `.sidebar-footer` (`Generate Demo Files`).
- **`.top-header`:** Sticky top bar (`padding: 24px 40px`) with `.header-title` (`h1` + `p`) on the left and `.header-status` action buttons on the right. *(Only add the compact 3-state theme toggle button inside `.header-status` alongside Save Job, Import Job, and Reset / New Project.)*
- **`.content-body`:** Continuous-scroll vertical stack (`max-width: 1200px; margin: 0 auto; padding: 40px 40px 100px 40px; gap: 32px`). Keep all continuous-scroll navigation behavior intact (`#section-scan`, `#section-metadata`, `#section-wizard`, `#section-export`, `#section-settings`).
- **Inner Grids:** Keep `.results-grid` (`1fr 2fr`), `.grid-2-col` (`repeat(2, 1fr)`), and `.form-row-grid` (`1fr 1fr 1fr auto` / `1fr 1fr`) unchanged.
- **Konva Modal (`#layup-wizard-modal`):** Keep the dialog structure (`max-width: 900px`, header, toolbar, `#layup-konva-container` canvas wrapper, footer).
- **Shop Print Output (`#pull-sheet-report-container` & `.ps-*`):** Keep 100% untouched. Its black-and-white + `#d32f2f` red section header `@media print` sheet already conforms to shop-floor printing standards.

---

## 3. Fonts & Google Material Symbols Setup (`vite-version/index.html`)

Pull Sheet Wizard uses vanilla Vite (no Tailwind required). Update `<head>` in `vite-version/index.html` to:
1. Replace the `Inter`/`Outfit` Google Fonts `<link>` with **Questrial**, **Plus Jakarta Sans**, **JetBrains Mono**, and **Material Symbols Rounded**.
2. Add the zero-FOUC inline theme initialization script so dark/light mode resolves before first paint (works on both `http://localhost` and `file://` origins).

### 3.1 Updated `<head>` Snippet for `vite-version/index.html`

```html
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Pull Sheet Wizard</title>
  <link rel="icon" type="image/png" href="data:image/png;base64,...">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&family=Questrial&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200" />
  <script>
    (function() {
      try {
        var mode = localStorage.getItem('psw_theme_mode') || 'system';
        var isDark = mode === 'dark' || (mode === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
        if (isDark) {
          document.documentElement.classList.add('dark');
          document.documentElement.setAttribute('data-theme', 'dark');
        } else {
          document.documentElement.classList.remove('dark');
          document.documentElement.setAttribute('data-theme', 'light');
        }
      } catch (e) {}
    })();
  </script>
  <link rel="stylesheet" href="./src/style.css">
  <script type="module" src="./src/main.js"></script>
</head>
```

### 3.2 Tri-Font Mapping for Pull Sheet Wizard Elements

| Font Token | Stack | Pull Sheet Wizard Elements |
| :--- | :--- | :--- |
| `--font-geometric` | `'Century Gothic', 'Questrial', 'Plus Jakarta Sans', sans-serif` | `.logo-container h2` (`Corporate Interiors`), `.header-title h1` (`PULL SHEET WIZARD`), `.card-header h3`, `.wizard-card-title h4`, `.results-summary h4`, `.file-payload-details h4`, `.layup-wizard-title-group h3`, `.toast-content h5` |
| `--font-sans` | `'Plus Jakarta Sans', system-ui, -apple-system, sans-serif` | Body text, `.nav-item`, `.btn`, `label`, text/select inputs, `.dropzone-title`, `.checkbox-label`, `.tab-btn`, `.toast-content p` |
| `--font-mono` | `'JetBrains Mono', monospace` | `#meta-job-number`, `.input-thickness`, `#settings-overcut`, `#settings-offcut`, `.sheet-dimension-item strong` (`Raw: 48.0" x 96.1" \| Final: 46.0" x 79.0"`), `.badge`, `.folder-path-badge`, `.badge-count`, `.material-tag`, `#tab-project-metadata` / `#tab-material-summary` numeric cells, `.layup-blueprint-badge`, `.ps-layup-run-badge` |

---

## 4. Color System & 3-State Theme Engine

### 4.1 Dual-Mode CSS Variable Tokens (`:root` Light + `html.dark` M3 Dark)

Replace the current `:root` block at the top of `vite-version/src/style.css` with these ecosystem tokens:

```css
:root {
  --font-geometric: 'Century Gothic', 'Questrial', 'Plus Jakarta Sans', sans-serif;
  --font-sans: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
  --font-mono: 'JetBrains Mono', monospace;

  /* Tactile Soft Neumorphism — Light Mode */
  --bg-neu: #e0e5ec;
  --shadow-dark: #bec3c9;
  --shadow-light: #ffffff;
  --surface-elevated: #e0e5ec;
  --surface-canvas: #d8dee8;
  --header-glass: rgba(224, 229, 236, 0.86);

  --text-primary: #2d3748;
  --text-secondary: #4a5568;
  --text-muted: #64748b;

  --neu-accent: #1a73e8;
  --neu-accent-glow: rgba(26, 115, 232, 0.35);
  --neu-accent-soft: rgba(26, 115, 232, 0.12);

  --border-subtle: rgba(148, 163, 184, 0.35);
  --border-dashed: #cbd5e1;

  --success: #059669;
  --success-soft: rgba(16, 185, 129, 0.12);
  --success-border: rgba(16, 185, 129, 0.35);
  --warning: #d97706;
  --warning-soft: rgba(245, 158, 11, 0.12);
  --warning-border: rgba(245, 158, 11, 0.35);
  --danger: #e11d48;
  --danger-soft: rgba(225, 29, 72, 0.10);
  --danger-border: rgba(225, 29, 72, 0.35);
  --indigo: #4f46e5;
  --indigo-soft: rgba(79, 70, 229, 0.12);

  --tooltip-bg: #f8fafc;
  --tooltip-text: #1e293b;
  --transition-smooth: all 0.16s cubic-bezier(0.4, 0, 0.2, 1);
}

/* Google Material 3 (M3) Dark Theme: Neutral Dark Grey (#202124), NEVER Pitch Black */
html.dark,
[data-theme="dark"] {
  --bg-neu: #202124;
  --shadow-dark: #17181a;
  --shadow-light: #2b2d31;
  --surface-elevated: #282a2d;
  --surface-canvas: #18191b;
  --header-glass: rgba(32, 33, 36, 0.88);

  --text-primary: #e8eaed;
  --text-secondary: #bdc1c6;
  --text-muted: #9aa0a6;

  --neu-accent: #8ab4f8;
  --neu-accent-glow: rgba(138, 180, 248, 0.35);
  --neu-accent-soft: rgba(138, 180, 248, 0.14);

  --border-subtle: #3c4043;
  --border-dashed: #3c4043;

  --success: #34d399;
  --success-soft: rgba(52, 211, 153, 0.14);
  --success-border: rgba(52, 211, 153, 0.35);
  --warning: #fbbf24;
  --warning-soft: rgba(251, 191, 36, 0.14);
  --warning-border: rgba(251, 191, 36, 0.35);
  --danger: #fb7185;
  --danger-soft: rgba(251, 113, 133, 0.14);
  --danger-border: rgba(251, 113, 133, 0.35);
  --indigo: #818cf8;
  --indigo-soft: rgba(129, 140, 248, 0.14);

  --tooltip-bg: #282a2d;
  --tooltip-text: #e8eaed;
}
```

### 4.2 3-State Theme Toggle Button & JS Controller

Add a theme toggle button directly inside `.header-status` in `vite-version/index.html` (to the left of `#btn-save-job`), using the ecosystem's `Auto / Dark / Light` cycle:

```html
<button id="btn-theme-toggle" type="button" class="btn btn-secondary" title="Cycle theme: System Auto / Dark / Light">
  <span class="material-symbols-rounded" id="theme-toggle-icon">brightness_auto</span>
  <span id="theme-toggle-label">Auto</span>
</button>
```

Wire this controller inside `vite-version/src/main.js` on initialization:

```javascript
function initThemeController() {
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  let themeMode = 'system';
  try {
    themeMode = localStorage.getItem('psw_theme_mode') || 'system';
  } catch {}

  const applyTheme = () => {
    const systemIsDark = mq ? mq.matches : false;
    const effective = themeMode === 'system' ? (systemIsDark ? 'dark' : 'light') : themeMode;
    const root = document.documentElement;
    if (effective === 'dark') {
      root.classList.add('dark');
      root.setAttribute('data-theme', 'dark');
    } else {
      root.classList.remove('dark');
      root.setAttribute('data-theme', 'light');
    }

    const iconEl = document.getElementById('theme-toggle-icon');
    const labelEl = document.getElementById('theme-toggle-label');
    if (iconEl && labelEl) {
      if (themeMode === 'system') {
        iconEl.textContent = 'brightness_auto';
        iconEl.classList.remove('filled');
        iconEl.style.color = 'var(--neu-accent)';
        labelEl.textContent = `Auto (${effective === 'dark' ? 'Dark' : 'Light'})`;
      } else if (themeMode === 'dark') {
        iconEl.textContent = 'dark_mode';
        iconEl.classList.add('filled');
        iconEl.style.color = '#fbbf24';
        labelEl.textContent = 'Dark';
      } else {
        iconEl.textContent = 'light_mode';
        iconEl.classList.add('filled');
        iconEl.style.color = '#f59e0b';
        labelEl.textContent = 'Light';
      }
    }
  };

  applyTheme();
  if (mq?.addEventListener) {
    mq.addEventListener('change', () => {
      if (themeMode === 'system') applyTheme();
    });
  }

  document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
    themeMode = themeMode === 'system' ? 'dark' : themeMode === 'dark' ? 'light' : 'system';
    try { localStorage.setItem('psw_theme_mode', themeMode); } catch {}
    applyTheme();
  });
}
```

---

## 5. Iconography Migration (Google Material Symbols Rounded)

Replace every inline Feather `<svg>` UI icon across `vite-version/index.html` and `vite-version/src/main.js` with Google Material Symbols Rounded `<span class="material-symbols-rounded">...</span>`. *(Do NOT replace the Corporate Interiors `logo.png` image or the SVG nesting/layup diagrams inside the Konva canvas or `#pull-sheet-report-container`.)*

### 5.1 CSS Rule for `.material-symbols-rounded`

```css
.material-symbols-rounded {
  font-family: 'Material Symbols Rounded', sans-serif;
  font-weight: normal;
  font-style: normal;
  font-size: 19px;
  line-height: 1;
  letter-spacing: normal;
  text-transform: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  vertical-align: middle;
  white-space: nowrap;
  word-wrap: normal;
  direction: ltr;
  user-select: none;
  font-feature-settings: 'liga';
  -webkit-font-feature-settings: 'liga';
  -webkit-font-smoothing: antialiased;
  font-variation-settings: 'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24;
  transition: all 0.16s ease;
}

.material-symbols-rounded.filled {
  font-variation-settings: 'FILL' 1, 'wght' 500, 'GRAD' 0, 'opsz' 24;
}
```

### 5.2 Complete 1-to-1 Icon Replacement Map for Pull Sheet Wizard

| Location / Element | Current Inline SVG | Material Symbol Name | Notes / Accent |
| :--- | :--- | :--- | :--- |
| `#nav-dashboard` | 4-square grid SVG | `dashboard` | Filled when `.nav-item.active` |
| `#nav-metadata` | Document lines SVG | `description` | Filled when `.nav-item.active` |
| `#nav-wizard` | Stacked layers SVG | `layers` | Filled when `.nav-item.active` |
| `#nav-database` | Cylinder DB SVG | `database` | Filled when `.nav-item.active` |
| `#nav-settings` | Gear SVG | `settings` | Filled when `.nav-item.active` |
| `#btn-generate-demo` | Plus `+` SVG | `science` (or `add_circle`) | Match MTO Wizard Demo button (`science`, indigo tint) |
| `#btn-save-job` | Floppy disk SVG | `save` | Blue accent (`var(--neu-accent)`) |
| `#btn-import-job` | Tray arrow down SVG | `upload_file` | Standard secondary text |
| `#btn-reset-project` | Undo/refresh arrow SVG | `restart_alt` | Rose text/icon (`var(--danger)`) |
| `#folder-dropzone` icon | Folder plus SVG | `create_new_folder` | `font-size: 24px`, `var(--neu-accent)` |
| `#btn-select-folder` | Folder plus SVG | `folder_open` | Standard secondary |
| `#btn-scan` | Magnifying glass SVG | `search` | White icon on blue gradient |
| `#btn-toggle-all-materials` | Double chevrons SVG | `unfold_more` / `unfold_less` | `font-size: 16px` |
| `#meta-date-processed` wrapper | Native browser calendar | `calendar_month` | Clickable prefix/suffix icon; hide native indicator |
| `#btn-print-pull-sheet` | Printer SVG | `print` | White icon on blue gradient |
| `#btn-export-sqlite` | Save floppy SVG | `save` | White icon on blue gradient |
| `#btn-settings-back` | Left arrow SVG | `arrow_back` | `font-size: 17px` |
| `.btn-rename-material` | Pencil edit SVG | `edit` | `font-size: 16px` |
| `.btn-delete-material` | Trash can SVG | `delete` | Rose tint (`var(--danger)`) |
| `.btn-edit-sheet-size` | Small pencil SVG | `edit` | `font-size: 15px` |
| `.btn-custom-layup` | Split rectangle SVG | `splitscreen` (or `tune`) | `font-size: 15px`, accent when `.has-custom` |
| `#btn-close-layup-modal` | `X` SVG | `close` | `font-size: 19px` |
| Toast icon (new) | *(none currently)* | `check_circle` / `error` / `warning` / `info` | Always `filled` (`FILL 1`) |

---

## 6. Component-by-Component CSS Skinning (`vite-version/src/style.css`)

Keep every selector name, ID, and layout property (`width`, `grid-template-columns`, `max-width`, `display`, `flex`, `gap`, `padding`) aligned with Pull Sheet Wizard's existing DOM. Replace the visual properties (background, shadows, borders, colors, border-radius, fonts) as specified below.

### 6.1 Base, Sidebar & Sticky Top Header

```css
body {
  background-color: var(--bg-neu);
  color: var(--text-primary);
  font-family: var(--font-sans);
  -webkit-font-smoothing: antialiased;
  min-height: 100vh;
  overflow-x: hidden;
  transition: background-color 0.2s ease, color 0.2s ease;
}

/* Sidebar: Keep 280px sticky layout; switch surface to Neumorphic canvas */
.sidebar {
  width: 280px;
  background-color: var(--bg-neu);
  border-right: none;
  box-shadow: 6px 0 18px var(--shadow-dark);
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 32px;
  flex-shrink: 0;
  z-index: 10;
  position: sticky;
  top: 0;
  height: 100vh;
  overflow-y: auto;
  transition: background-color 0.2s ease, box-shadow 0.2s ease;
}

/* Corporate Interiors Emblem Pill:
   Preserve clean white background in index.html so the dark emblem logo stays crisp,
   or upgrade inline wrapper to soft neumorphic card framing */
.sidebar-header {
  background: #ffffff !important;
  border-radius: 14px !important;
  padding: 12px 16px !important;
  margin-bottom: 24px !important;
  box-shadow: 5px 5px 12px var(--shadow-dark), -5px -5px 12px var(--shadow-light) !important;
}
.sidebar-header h2 {
  font-family: var(--font-geometric) !important;
  font-size: 16px !important;
  font-weight: 700 !important;
  color: #1e293b !important;
}

/* Sidebar Navigation Items: Tactile Hover & Carved Active State */
.nav-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  color: var(--text-secondary);
  text-decoration: none;
  font-weight: 600;
  font-size: 14px;
  border-radius: 12px;
  transition: var(--transition-smooth);
  cursor: pointer;
  user-select: none;
}

.nav-item:hover:not(.active) {
  background: var(--bg-neu);
  color: var(--neu-accent);
  box-shadow: 4px 4px 8px var(--shadow-dark), -4px -4px 8px var(--shadow-light);
  transform: translateY(-1px);
}

.nav-item:hover:not(.active) .material-symbols-rounded {
  font-variation-settings: 'FILL' 1, 'wght' 500, 'GRAD' 0, 'opsz' 24;
}

.nav-item.active {
  background: var(--bg-neu);
  color: var(--neu-accent);
  font-weight: 700;
  border-left: none;
  border-radius: 12px;
  padding-left: 16px;
  box-shadow: inset 4px 4px 8px var(--shadow-dark), inset -4px -4px 8px var(--shadow-light);
}

.nav-item.active .material-symbols-rounded {
  color: var(--neu-accent);
  font-variation-settings: 'FILL' 1, 'wght' 600, 'GRAD' 0, 'opsz' 24;
}

/* Top Header: Keep sticky position & flex layout; apply Neumorphic glass surface */
.top-header {
  padding: 20px 40px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--header-glass);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  display: flex;
  justify-content: space-between;
  align-items: center;
  position: sticky;
  top: 0;
  z-index: 5;
  transition: background 0.2s ease, border-color 0.2s ease;
}

.header-title h1 {
  font-family: var(--font-geometric);
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.3px;
  color: var(--text-primary);
}

.header-title p {
  font-size: 13px;
  color: var(--text-muted);
  margin-top: 3px;
}
```

### 6.2 Cards & Nested Surfaces (`.card`, `.wizard-card`, `.layup-fields`)

```css
/* Main Section Cards (.card) -> Ecosystem .neu-flat */
.card {
  background-color: var(--bg-neu);
  border: none;
  border-radius: 18px;
  box-shadow: 8px 8px 16px var(--shadow-dark), -8px -8px 16px var(--shadow-light);
  overflow: hidden;
  transition: background-color 0.2s ease, box-shadow 0.2s ease;
  scroll-margin-top: 100px;
}

.card:hover {
  border-color: transparent;
}

.card-header {
  padding: 24px 32px;
  border-bottom: 1px solid var(--border-subtle);
  background: transparent;
}

.card-header h3 {
  font-family: var(--font-geometric);
  font-size: 18px;
  font-weight: 700;
  color: var(--text-primary);
}

.card-header p {
  font-size: 13px;
  color: var(--text-muted);
  margin-top: 4px;
}

/* Nested Material Cards (.wizard-card) -> Ecosystem .neu-card-sm */
.wizard-card {
  background-color: var(--bg-neu);
  border: none;
  border-radius: 14px;
  padding: 24px;
  box-shadow: 5px 5px 12px var(--shadow-dark), -5px -5px 12px var(--shadow-light);
  transition: background-color 0.2s ease, box-shadow 0.2s ease;
}

.wizard-card:hover {
  border-color: transparent;
}

.wizard-card-title h4 {
  font-family: var(--font-geometric);
  font-size: 16px;
  font-weight: 700;
  color: var(--text-primary);
}

.wizard-card-title p {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 4px;
}

/* Inner Fields Container (.layup-fields) */
.layup-fields {
  display: flex;
  flex-direction: column;
  gap: 16px;
  background-color: transparent;
  padding: 18px 0 0 0;
  border: none;
  border-top: 1px solid var(--border-subtle);
  border-radius: 0;
  animation: slideDown 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}

/* Sheet Dimensions Summary Bar -> Carved .neu-pressed well */
.layup-dimensions-badge {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 14px 16px;
  background-color: var(--bg-neu);
  border-radius: 12px;
  border: none;
  box-shadow: inset 4px 4px 8px var(--shadow-dark), inset -4px -4px 8px var(--shadow-light);
  font-size: 13px;
  margin-top: 8px;
}

.sheet-dimension-item strong {
  font-family: var(--font-mono);
  color: var(--text-primary);
}
```

### 6.3 Carved Inputs, Selects, Dropzone & Fixes for `input[type="number"]`

> **Important Bug Fix:** `vite-version/src/style.css` previously omitted `input[type="number"]`, causing the `THICKNESS (IN)` field (`<input type="number" class="input-thickness">`) to render as an unstyled white browser box in dark mode. Include `input[type="number"]` in the carved `.neu-pressed` selector below.

```css
label {
  font-family: var(--font-geometric);
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
}

/* All Form Controls -> Carved .neu-pressed Wells */
input[type="text"],
input[type="number"],
input[type="date"],
select {
  background-color: var(--bg-neu);
  border: none;
  border-radius: 12px;
  box-shadow: inset 5px 5px 10px var(--shadow-dark), inset -5px -5px 10px var(--shadow-light);
  color: var(--text-primary);
  font-family: var(--font-sans);
  font-size: 14px;
  font-weight: 600;
  padding: 12px 16px;
  transition: var(--transition-smooth);
  width: 100%;
  color-scheme: light;
}

html.dark input[type="text"],
html.dark input[type="number"],
html.dark input[type="date"],
html.dark select {
  color-scheme: dark;
}

/* Monospace styling for technical numeric fields */
#meta-job-number,
.input-thickness,
#settings-overcut,
#settings-offcut {
  font-family: var(--font-mono);
}

input[type="text"]:focus,
input[type="number"]:focus,
input[type="date"]:focus,
select:focus {
  outline: 2px solid var(--neu-accent-glow);
  box-shadow: inset 5px 5px 10px var(--shadow-dark), inset -5px -5px 10px var(--shadow-light);
}

input::placeholder {
  color: var(--text-muted);
  font-weight: 400;
}

/* Hide default calendar icon when paired with Material calendar_month icon */
input[type="date"]::-webkit-calendar-picker-indicator {
  cursor: pointer;
  opacity: 0.65;
  transition: opacity 0.2s ease;
}
/* Note: If wrapping #meta-date-processed with a clickable Material calendar_month icon,
   add display: none !important on ::-webkit-calendar-picker-indicator just like MTO Wizard */

/* Folder Path Input Rows -> Carved .neu-pressed Well */
.folder-path-input-wrapper {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  background-color: var(--bg-neu);
  border: none;
  border-radius: 12px;
  box-shadow: inset 5px 5px 10px var(--shadow-dark), inset -5px -5px 10px var(--shadow-light);
  padding: 4px 14px;
  min-height: 44px;
  transition: var(--transition-smooth);
}

.folder-path-input-wrapper:focus-within {
  outline: 2px solid var(--neu-accent-glow);
}

/* Folder Dropzone -> Carved Well with Subtle Dashed Border */
.folder-dropzone {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 18px 20px;
  margin-bottom: 12px;
  background-color: var(--bg-neu);
  border: 1.5px dashed var(--border-dashed);
  border-radius: 14px;
  box-shadow: inset 4px 4px 9px var(--shadow-dark), inset -4px -4px 9px var(--shadow-light);
  cursor: pointer;
  transition: var(--transition-smooth);
}

.folder-dropzone:hover,
.folder-dropzone:focus-visible,
.folder-dropzone.drag-over {
  border-color: var(--neu-accent);
  outline: none;
}

.dropzone-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--bg-neu);
  box-shadow: 4px 4px 8px var(--shadow-dark), -4px -4px 8px var(--shadow-light);
  color: var(--neu-accent);
  flex-shrink: 0;
  transition: transform 0.2s ease;
}

.checkbox-label input[type="checkbox"] {
  width: 17px;
  height: 17px;
  accent-color: var(--neu-accent);
  cursor: pointer;
}
```

### 6.4 Tactile Buttons & Segmented Pill Tabs

Unify all buttons into the ecosystem's tactile neumorphic physics:
- **`.btn-primary` & `.btn-success`** ("Scan Folders", "Print / Save Pull Sheet", "Write project_data.db", "Confirm Lay-Up") $\rightarrow$ **Flagship Blue Gradient** (`linear-gradient(145deg, #1d7cf2, #1868d1)`).
- **`.btn-secondary`** ("Save Job", "Import Job", "Generate Demo Files", "Select / Add Local Folder", "Expand All", "Return to Project View", "Cancel") $\rightarrow$ **Extruded `.neu-btn`** with hover lift and inset depression on press.
- **`.btn-danger`** ("Reset / New Project") $\rightarrow$ **Soft Rose `.neu-icon-btn`** style (`color: var(--danger)`) instead of a heavy neon-red block, keeping the exact same label and placement.
- **`.tabs`** (SQLite Export `project_metadata` / `material_summary`) $\rightarrow$ **Recessed `.neu-well` pill track** with inset `.neu-btn-active` pill buttons.

```css
/* Base Tactile Button (.btn) */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 10px 20px;
  border-radius: 12px;
  font-weight: 600;
  font-size: 13px;
  border: none;
  cursor: pointer;
  user-select: none;
  font-family: var(--font-sans);
  transition: all 0.14s cubic-bezier(0.4, 0, 0.2, 1);
}

/* Primary & Export/Print CTAs -> Ecosystem Flagship Blue Gradient */
.btn-primary,
.btn-success {
  background: linear-gradient(145deg, #1d7cf2, #1868d1);
  color: #ffffff;
  box-shadow: 5px 5px 12px var(--shadow-dark), -5px -5px 12px var(--shadow-light);
  font-weight: 700;
}

.btn-primary:hover:not(:disabled),
.btn-success:hover:not(:disabled) {
  filter: brightness(1.08);
  transform: translateY(-1px);
}

.btn-primary:active:not(:disabled),
.btn-success:active:not(:disabled) {
  box-shadow: inset 3px 3px 6px #0f458c, inset -3px -3px 6px #2790ff;
  transform: translateY(0);
}

/* Secondary Buttons -> Ecosystem .neu-btn / .neu-icon-btn */
.btn-secondary {
  background: var(--bg-neu);
  color: var(--text-secondary);
  box-shadow: 4px 4px 8px var(--shadow-dark), -4px -4px 8px var(--shadow-light);
}

.btn-secondary:hover:not(:disabled) {
  box-shadow: 2px 2px 5px var(--shadow-dark), -2px -2px 5px var(--shadow-light);
  color: var(--neu-accent);
  transform: translateY(-1px);
}

.btn-secondary:hover:not(:disabled) .material-symbols-rounded {
  font-variation-settings: 'FILL' 1, 'wght' 500, 'GRAD' 0, 'opsz' 24;
}

.btn-secondary:active:not(:disabled) {
  box-shadow: inset 3px 3px 6px var(--shadow-dark), inset -3px -3px 6px var(--shadow-light);
  color: var(--neu-accent);
  transform: translateY(0);
}

/* Destructive / Reset Button -> Ecosystem Soft Rose Tactile Button */
.btn-danger {
  background: var(--bg-neu);
  color: var(--danger);
  box-shadow: 4px 4px 8px var(--shadow-dark), -4px -4px 8px var(--shadow-light);
}

.btn-danger:hover:not(:disabled) {
  box-shadow: 2px 2px 5px var(--shadow-dark), -2px -2px 5px var(--shadow-light);
  background: var(--danger-soft);
  transform: translateY(-1px);
}

.btn-danger:active:not(:disabled) {
  box-shadow: inset 3px 3px 6px var(--shadow-dark), inset -3px -3px 6px var(--shadow-light);
  transform: translateY(0);
}

/* Action Icon Pills Inside Cards */
.btn-rename-material,
.btn-delete-material,
.btn-edit-sheet-size,
.btn-reset-sheet-size,
.btn-custom-layup {
  background: var(--bg-neu) !important;
  border: none !important;
  border-radius: 10px !important;
  box-shadow: 3px 3px 6px var(--shadow-dark), -3px -3px 6px var(--shadow-light);
  padding: 5px 8px !important;
  opacity: 0.9;
  transition: all 0.14s ease;
}

.btn-custom-layup.has-custom {
  color: var(--neu-accent) !important;
  font-weight: 700;
  box-shadow: inset 2px 2px 5px var(--shadow-dark), inset -2px -2px 5px var(--shadow-light);
}

/* SQLite Export Tabs -> Ecosystem Recessed Pill Track (.neu-well) */
.tabs {
  display: inline-flex;
  border-bottom: none;
  background: var(--bg-neu);
  border-radius: 9999px;
  box-shadow: inset 4px 4px 8px var(--shadow-dark), inset -4px -4px 8px var(--shadow-light);
  padding: 5px;
  margin-bottom: 24px;
  gap: 6px;
}

.tab-btn {
  background: transparent;
  border: none;
  border-radius: 9999px;
  padding: 8px 18px;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-weight: 600;
  font-size: 12px;
  cursor: pointer;
  border-bottom: none;
  transition: var(--transition-smooth);
}

.tab-btn:hover:not(.active) {
  color: var(--text-primary);
}

.tab-btn.active {
  background: var(--bg-neu);
  color: var(--neu-accent);
  font-weight: 700;
  border-bottom-color: transparent;
  box-shadow: 3px 3px 6px var(--shadow-dark), -3px -3px 6px var(--shadow-light);
}
```

### 6.5 Tables, Material Chips, Badges & Tooltips

```css
/* Identified Material Subfolder Chips */
.material-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  background-color: var(--bg-neu);
  border: none;
  border-radius: 12px;
  box-shadow: 4px 4px 8px var(--shadow-dark), -4px -4px 8px var(--shadow-light);
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.material-tag,
.badge-count {
  background-color: var(--neu-accent-soft) !important;
  color: var(--neu-accent) !important;
  border: 1px solid var(--neu-accent-glow) !important;
  font-family: var(--font-mono);
  padding: 2px 8px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 700;
}

/* Tables & Containers */
.file-table-container,
.table-preview-container {
  background-color: var(--bg-neu);
  border: 1px solid var(--border-subtle);
  border-radius: 14px;
  box-shadow: inset 4px 4px 8px var(--shadow-dark), inset -4px -4px 8px var(--shadow-light);
  overflow: auto;
}

th {
  background-color: var(--surface-elevated);
  color: var(--text-muted);
  font-family: var(--font-geometric);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  font-weight: 700;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-subtle);
}

td {
  padding: 11px 16px;
  border-bottom: 1px solid var(--border-subtle);
  color: var(--text-primary);
}

tr:hover td {
  background-color: var(--neu-accent-soft);
}

/* Settings Tooltip Bubble (Light & Dark aware) */
.settings-tooltip-label::after {
  background: var(--tooltip-bg);
  color: var(--tooltip-text);
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.25);
}
.settings-tooltip-label::before {
  border-color: var(--tooltip-bg) transparent transparent transparent;
}
```

---

## 7. Toast Notifications & Interactive Lay-Up Modal Skinning

### 7.1 Floating Toast Upgrade (`src/main.js` + `src/style.css`)

Update `showToast(title, message, type)` in `vite-version/src/main.js` to inject the filled Material Symbol icon matching `Toast.jsx` in MTO Wizard:

```javascript
function showToast(title, message, type = 'success') {
  const container = document.getElementById('toast-container');
  const iconMap = {
    success: 'check_circle',
    error: 'error',
    warning: 'warning',
    info: 'info',
  };
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <span class="material-symbols-rounded filled toast-icon">${iconMap[type] || 'info'}</span>
    <div class="toast-content">
      <h5>${title}</h5>
      <p>${message}</p>
    </div>
  `;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    toast.style.transition = 'all 0.2s ease';
    setTimeout(() => toast.remove(), 220);
  }, 3800);
}
```

Replace the `.toast` CSS rules in `vite-version/src/style.css`:

```css
.toast {
  border-radius: 14px;
  padding: 14px 16px;
  box-shadow: 8px 8px 20px var(--shadow-dark), -6px -6px 16px var(--shadow-light);
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 300px;
  max-width: 420px;
  border: 1px solid var(--border-subtle);
  animation: slide-up 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.toast.toast-success {
  background: #ecfdf5;
  border-color: rgba(16, 185, 129, 0.4);
  color: #064e3b;
}
html.dark .toast.toast-success {
  background: #1a2b20;
  color: #d1fae5;
}
.toast.toast-success .toast-icon { color: var(--success); }

.toast.toast-error {
  background: #fff1f2;
  border-color: rgba(244, 63, 94, 0.4);
  color: #881337;
}
html.dark .toast.toast-error {
  background: #2e1d1f;
  color: #ffe4e6;
}
.toast.toast-error .toast-icon { color: var(--danger); }

.toast.toast-warning {
  background: #fffbeb;
  border-color: rgba(245, 158, 11, 0.4);
  color: #78350f;
}
html.dark .toast.toast-warning {
  background: #2d251a;
  color: #fef3c7;
}
.toast.toast-warning .toast-icon { color: var(--warning); }

.toast.toast-info {
  background: #eff6ff;
  border-color: rgba(59, 130, 246, 0.4);
  color: #1e3a8a;
}
html.dark .toast.toast-info {
  background: #1b232e;
  color: #dbeafe;
}
.toast.toast-info .toast-icon { color: var(--neu-accent); }

.toast-content h5 {
  font-family: var(--font-geometric);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
}
.toast-content p {
  font-size: 11px;
  opacity: 0.9;
  margin-top: 3px;
  line-height: 1.4;
}
```

### 7.2 Interactive Lay-Up Wizard Modal (`#layup-wizard-modal`)

Harmonize the modal dialog shell with the ecosystem's `.neu-flat` modal pattern (matching `SvgNestModal.jsx` in MTO Wizard) while keeping the Konva blueprint canvas inside `#layup-konva-container` sharp and legible:

```css
.modal-overlay {
  background-color: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
}

.layup-wizard-dialog {
  background: var(--bg-neu);
  border: 1px solid var(--border-subtle);
  border-radius: 18px;
  box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.45);
  color: var(--text-primary);
  font-family: var(--font-sans);
}

.layup-wizard-header,
.layup-wizard-toolbar,
.layup-wizard-footer {
  background: transparent;
  border-color: var(--border-subtle);
}

.layup-wizard-title-group h3 {
  font-family: var(--font-geometric);
  color: var(--text-primary);
}
.layup-wizard-title-group p {
  color: var(--text-muted);
}

.layup-blueprint-badge {
  font-family: var(--font-mono);
  color: var(--neu-accent);
  background: var(--neu-accent-soft);
  border: 1px solid var(--neu-accent-glow);
}

.btn-modal-close {
  background: var(--bg-neu);
  border: none;
  border-radius: 10px;
  box-shadow: 3px 3px 6px var(--shadow-dark), -3px -3px 6px var(--shadow-light);
  color: var(--text-secondary);
}

.layup-radio-label,
.layup-checkbox-label {
  background: var(--bg-neu);
  border: none;
  border-radius: 9999px;
  box-shadow: 3px 3px 6px var(--shadow-dark), -3px -3px 6px var(--shadow-light);
  color: var(--text-secondary);
  padding: 5px 12px;
}

.layup-select {
  width: auto !important;
  padding: 6px 12px !important;
  font-family: var(--font-mono) !important;
  color: var(--neu-accent) !important;
}

/* Inset Canvas Well around Konva Blueprint Stage */
.layup-canvas-wrapper {
  background-color: var(--surface-canvas);
  background-image:
    linear-gradient(rgba(100, 116, 139, 0.10) 1px, transparent 1px),
    linear-gradient(90deg, rgba(100, 116, 139, 0.10) 1px, transparent 1px);
  background-size: 24px 24px;
  box-shadow: inset 5px 5px 12px var(--shadow-dark), inset -5px -5px 12px var(--shadow-light);
}

.layup-canvas-hint {
  color: var(--text-muted);
}

.btn-blueprint-confirm {
  background: linear-gradient(145deg, #1d7cf2, #1868d1) !important;
  border: none !important;
  color: #ffffff !important;
  box-shadow: 5px 5px 12px var(--shadow-dark), -5px -5px 12px var(--shadow-light) !important;
}
```

---

## 8. Vite Single-File Build & Verification Checklist

Pull Sheet Wizard already builds into a single HTML file via `vite-version/vite.config.js` (`viteSingleFile()`, `inlineDynamicImports: true`, `assetsInlineLimit: 100000000`, `cssCodeSplit: false`). When applying this style guide:

- [ ] **Step 1:** Update `vite-version/index.html` `<head>` with Questrial, Plus Jakarta Sans, JetBrains Mono, Material Symbols Rounded, and the inline FOUC-prevention theme script.
- [ ] **Step 2:** Add `#btn-theme-toggle` into `.header-status` in `vite-version/index.html` and initialize `initThemeController()` in `vite-version/src/main.js`.
- [ ] **Step 3:** Replace all inline `<svg>` UI icons in `vite-version/index.html` and `vite-version/src/main.js` with `<span class="material-symbols-rounded">` using Section 5.2's exact symbol map.
- [ ] **Step 4:** Replace `vite-version/src/style.css` color tokens, surfaces, inputs (including `input[type="number"]`), buttons, `.tabs`, `.material-item`, `.toast`, and `#layup-wizard-modal` chrome with the dual-theme neumorphic rules in Sections 4, 6, and 7 — **keeping all layout geometry, `.sidebar`, `.top-header`, `.content-body`, and `@media print` `#pull-sheet-report-container` unchanged**.
- [ ] **Step 5:** Run `npm run build` inside `vite-version/` and confirm `dist/index.html` / `dist/PullSheetWizard.html` builds cleanly with zero external CSS/JS chunk references.
- [ ] **Step 6:** Verify in headless Puppeteer across **both Light Mode (`#e0e5ec`) and M3 Dark Mode (`#202124`)** on `file:///.../dist/PullSheetWizard.html`:
  - Click `Generate Demo Files` and check `THICKNESS (IN)` (`input[type="number"]`) blends smoothly into the carved `.neu-pressed` well.
  - Verify `SQLite Export` pill tabs, `Custom Lay-Up` modal, and floating toasts render cleanly in both themes.
  - Verify `@media print` still renders the exact black-and-white + `#d32f2f` shop Pull Sheet document.
