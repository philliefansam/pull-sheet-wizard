import initSqlJs from './sql-wasm.js';
import logoUrl from './assets/logo.png';
import './konva.min.js';
import { getSqlWasmBinary } from './sqlWasmBinary.js';
import { parseMPRGeometry, parseMPRDrawing } from './mprParser.js';
import { parseCPOUTGeometry, parseCPOUTDrawing, isBeamsawFilename, isBinaryBuffer } from './cpoutParser.js';
import { createSheetGeometryGroup, renderSheetPreviewStage, getSheetKonvaPalette } from './sheetKonvaRenderer.js';

const utf8Decoder = new TextDecoder('utf-8');

function createFileParseCache(parseFn, fallbackFn) {
  const cache = new WeakMap();
  return (file) => {
    if (!file || typeof file.content !== 'string') {
      return fallbackFn();
    }
    const cached = cache.get(file);
    if (cached && cached.content === file.content) {
      return cached.value;
    }
    const value = parseFn(file.content);
    cache.set(file, { content: file.content, value });
    return value;
  };
}

const getCachedMPRGeometry = createFileParseCache(parseMPRGeometry, () => parseMPRGeometry(''));
const getCachedCPOUTGeometry = createFileParseCache(parseCPOUTGeometry, () => parseCPOUTGeometry(''));
const getCachedMPRDrawingForFile = createFileParseCache(parseMPRDrawing, () => null);
const getCachedCPOUTDrawingForFile = createFileParseCache(parseCPOUTDrawing, () => null);

function classifyProjectFile(fileName) {
  const base = String(fileName || '').split(/[\\/]/).pop().trim().toLowerCase();
  if (!base) return 'ignore';
  if (isBeamsawFilename(base)) return 'cpout';
  const ext = base.includes('.') ? base.split('.').pop() : '';
  if (ext === 'mpr') return 'mpr';
  if (ext === 'hop') return 'hop';
  if (ext === 'txt' || ext === 'pull') return 'pull';
  return 'ignore';
}

function isReintroCNCFile(fileName) {
  const kind = classifyProjectFile(fileName);
  if (kind !== 'mpr' && kind !== 'hop') return false;
  const base = String(fileName || '').split(/[\\/]/).pop().trim();
  return base.charAt(0) === 'r';
}

function getFileTypeBadgeLabel(fileName) {
  const base = String(fileName || '').split(/[\\/]/).pop().trim().toLowerCase();
  const ext = base.includes('.') ? base.split('.').pop() : '';
  const kind = classifyProjectFile(base);
  if (kind === 'cpout') return 'CPOUT';
  if (kind === 'mpr') return 'MPR';
  if (kind === 'hop') return 'HOP';
  if (kind === 'pull') return (ext || 'TXT').toUpperCase();
  return (ext || 'FILE').toUpperCase();
}

function findSheetSourceFile(mat, sheet) {
  if (!sheet) return null;
  const pools = [];
  if (mat && Array.isArray(mat.files)) pools.push(mat.files);
  if (Array.isArray(state.files)) pools.push(state.files);

  const relTarget = sheet.sourceRelativePath;
  const rawName = String(sheet.fileName || '');
  const sheetSuffixMatch = rawName.match(/^(.*?)\s*\(Sheet\s+(\d+)\/\d+\)$/i);
  const baseFileName = sheetSuffixMatch ? sheetSuffixMatch[1].trim() : rawName;
  const parsedSheetIdx = sheetSuffixMatch ? Math.max(0, parseInt(sheetSuffixMatch[2], 10) - 1) : 0;
  const sheetIndex = Number.isInteger(sheet.sourceSheetIndex) ? sheet.sourceSheetIndex : parsedSheetIdx;

  const isPreviewableCandidate = (f) => {
    if (!f || !f.name) return null;
    const kind = classifyProjectFile(f.name);
    if (kind === 'mpr' && !isReintroCNCFile(f.name)) return kind;
    if (kind === 'cpout' && !f.isInvalid) return kind;
    return null;
  };

  for (let p = 0; p < pools.length; p++) {
    const list = pools[p];
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      const kind = isPreviewableCandidate(f);
      if (!kind) continue;
      if (relTarget && f.relativePath === relTarget) return { file: f, kind, sheetIndex };
      if (!relTarget && baseFileName && f.name === baseFileName) return { file: f, kind, sheetIndex };
    }
  }
  if (relTarget && baseFileName) {
    for (let p = 0; p < pools.length; p++) {
      const list = pools[p];
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        const kind = isPreviewableCandidate(f);
        if (!kind) continue;
        if (f.name === baseFileName) return { file: f, kind, sheetIndex };
      }
    }
  }
  return null;
}

function hasSheetPreviewGeometry(mat, sheet) {
  const src = findSheetSourceFile(mat, sheet);
  if (!src) return false;
  if (src.kind === 'mpr') return true;
  if (src.kind === 'cpout') {
    const geo = getCachedCPOUTGeometry(src.file);
    return !!(geo && geo.valid && geo.sheets && geo.sheets[src.sheetIndex] && geo.sheets[src.sheetIndex].patternId);
  }
  return false;
}

function getCachedSheetDrawing(mat, sheet) {
  const src = findSheetSourceFile(mat, sheet);
  if (!src) return null;
  if (src.kind === 'mpr') return getCachedMPRDrawingForFile(src.file);
  if (src.kind === 'cpout') {
    const drawn = getCachedCPOUTDrawingForFile(src.file);
    return (drawn && drawn.sheetDrawings && drawn.sheetDrawings[src.sheetIndex]) || null;
  }
  return null;
}

async function yieldToMain() {
  if (typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function') {
    return await scheduler.yield();
  }
  return new Promise(resolve => setTimeout(resolve, 0));
}

async function prewarmParserCaches(files) {
  if (!Array.isArray(files) || files.length === 0) return;
  let deadline = performance.now() + 50;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const name = file && file.name ? file.name : '';
    const kind = classifyProjectFile(name);
    if (kind === 'mpr' && !isReintroCNCFile(name)) {
      getCachedMPRGeometry(file);
    } else if (kind === 'cpout') {
      getCachedCPOUTGeometry(file);
    }
    if (performance.now() >= deadline) {
      await yieldToMain();
      deadline = performance.now() + 50;
    }
  }
}

const state = {
  pastedPath: '',
  selectedDirectories: [], // Array of { id, name, handle }
  files: [],
  materials: {}, // Keyed by material name (subfolder)
  metadata: {
    jobNumber: '',
    client: '',
    projectName: '',
    operatorName: '',
    dateProcessed: ''
  },
  settings: {
    overcutOverage: 2.0,
    minOffcutDim: 6.0
  },
  SQL: null,
  activeTab: 'tab-project-metadata',
  directoryHandle: null // Native file system handle
};
if (typeof window !== 'undefined') {
  window.state = state;
}

// Escape dynamic text before inserting into HTML/SVG templates
function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PSW_PREFS_KEYS = {
  overcut: 'psw_pref_overcut',
  minOffcut: 'psw_pref_offcut',
  operator: 'psw_pref_operator'
};

// Persist user-level preferences independently from active project data
function saveUserPreferences() {
  try {
    localStorage.setItem(PSW_PREFS_KEYS.overcut, String(state.settings.overcutOverage));
    localStorage.setItem(PSW_PREFS_KEYS.minOffcut, String(state.settings.minOffcutDim));
    if (state.metadata && state.metadata.operatorName !== undefined) {
      localStorage.setItem(PSW_PREFS_KEYS.operator, String(state.metadata.operatorName));
    }
  } catch (e) {
    console.warn('Could not persist user preferences:', e);
  }
}

function loadUserPreferences() {
  try {
    const savedOvercut = localStorage.getItem(PSW_PREFS_KEYS.overcut);
    if (savedOvercut !== null) {
      const parsed = parseFloat(savedOvercut);
      if (!isNaN(parsed) && parsed >= 0) {
        state.settings.overcutOverage = parsed;
        const el = document.getElementById('settings-overcut');
        if (el) el.value = parsed;
      }
    }

    const savedOffcut = localStorage.getItem(PSW_PREFS_KEYS.minOffcut);
    if (savedOffcut !== null) {
      const parsed = parseFloat(savedOffcut);
      if (!isNaN(parsed) && parsed >= 0) {
        state.settings.minOffcutDim = parsed;
        const el = document.getElementById('settings-offcut');
        if (el) el.value = parsed;
      }
    }

    const savedOperator = localStorage.getItem(PSW_PREFS_KEYS.operator);
    if (savedOperator !== null && savedOperator.trim() !== '') {
      state.metadata.operatorName = savedOperator;
      const opEl = document.getElementById('meta-operator-name');
      if (opEl) opEl.value = savedOperator;
    }
  } catch (e) {
    console.warn('Could not load user preferences:', e);
  }
}

function hasActiveProjectWork() {
  return Boolean(
    (state.files && state.files.length > 0) ||
    (state.materials && Object.keys(state.materials).length > 0) ||
    (state.metadata && ((state.metadata.jobNumber && state.metadata.jobNumber.trim()) || (state.metadata.projectName && state.metadata.projectName.trim())))
  );
}

// Reusable Native <dialog> Confirmation Prompt (replaces blocking window.confirm)
function showConfirmDialog({
  title = 'Confirm Action',
  message = 'Are you sure you want to continue?',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger'
} = {}) {
  const dialog = document.getElementById('confirm-dialog');
  if (!dialog || typeof dialog.showModal !== 'function') {
    return Promise.resolve(window.confirm(message));
  }

  const titleEl = document.getElementById('confirm-dialog-title');
  const msgEl = document.getElementById('confirm-dialog-message');
  const iconEl = document.getElementById('confirm-dialog-icon');
  const cancelBtn = document.getElementById('btn-confirm-cancel');
  const proceedBtn = document.getElementById('btn-confirm-proceed');

  if (titleEl) titleEl.textContent = title;
  if (msgEl) msgEl.textContent = message;
  if (cancelBtn) cancelBtn.textContent = cancelLabel;
  if (proceedBtn) {
    proceedBtn.textContent = confirmLabel;
    proceedBtn.className = `btn ${variant === 'primary' ? 'btn-primary' : 'btn-danger'}`;
  }
  if (iconEl) {
    iconEl.className = `confirm-dialog-icon ${variant === 'primary' ? 'variant-primary' : 'variant-danger'}`;
    iconEl.innerHTML = variant === 'primary'
      ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>'
      : '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>';
  }

  return new Promise((resolve) => {
    const handleCancel = (e) => {
      if (e.target !== dialog) return;
    };
    const handleClose = () => {
      dialog.removeEventListener('cancel', handleCancel);
      const confirmed = dialog.returnValue === 'confirm';
      dialog.returnValue = '';
      resolve(confirmed);
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleClose, { once: true });

    dialog.returnValue = '';
    if (!dialog.open) {
      dialog.showModal();
    }
    if (cancelBtn) cancelBtn.focus();
  });
}

// Format OS username into professional engineer display name (e.g. "shanni" -> "Shanni")
function formatUsernameAsEngineer(rawName) {
  if (!rawName) return '';
  const clean = String(rawName).trim();
  if (clean.includes('.')) {
    return clean
      .split('.')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

// Local YYYY-MM-DD date formatter for native date input
function getLocalDateString(d = new Date()) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Convert any date format to YYYY-MM-DD for date input
function toIsoDate(dateStr) {
  if (!dateStr) return getLocalDateString();
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const parsed = new Date(dateStr);
  if (!isNaN(parsed.getTime())) {
    return getLocalDateString(parsed);
  }
  return getLocalDateString();
}

// Convert YYYY-MM-DD to display format (M/D/YYYY)
function formatDisplayDate(dateStr) {
  if (!dateStr) return new Date().toLocaleDateString('en-US');
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-');
    return `${parseInt(m, 10)}/${parseInt(d, 10)}/${y}`;
  }
  return dateStr;
}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', async () => {
  initApp();
});

// 3-State Theme Controller (System Auto / M3 Dark / Light)
function initThemeController() {
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  let themeMode = 'system';
  try {
    themeMode = localStorage.getItem('psw_theme_mode') || 'system';
  } catch (_) {}

  const svgIcons = {
    system: '<circle cx="12" cy="12" r="9"></circle><path d="M12 3v18"></path><path d="M12 3a9 9 0 0 1 0 18" fill="currentColor" opacity="0.25"></path>',
    dark: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" fill="currentColor"></path>',
    light: '<circle cx="12" cy="12" r="4" fill="currentColor"></circle><line x1="12" y1="2" x2="12" y2="5"></line><line x1="12" y1="19" x2="12" y2="22"></line><line x1="4.93" y1="4.93" x2="7.05" y2="7.05"></line><line x1="16.95" y1="16.95" x2="19.07" y2="19.07"></line><line x1="2" y1="12" x2="5" y2="12"></line><line x1="19" y1="12" x2="22" y2="12"></line><line x1="4.93" y1="19.07" x2="7.05" y2="16.95"></line><line x1="16.95" y1="7.05" x2="19.07" y2="4.93"></line>'
  };

  const applyTheme = () => {
    const systemIsDark = mq ? mq.matches : false;
    const effective = themeMode === 'system' ? (systemIsDark ? 'dark' : 'light') : themeMode;
    const root = document.documentElement;
    root.style.colorScheme = effective;
    const metaColorScheme = document.querySelector('meta[name="color-scheme"]');
    if (metaColorScheme) {
      metaColorScheme.setAttribute('content', themeMode === 'system' ? 'light dark' : effective);
    }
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
        iconEl.innerHTML = svgIcons.system;
        iconEl.style.color = 'var(--neu-accent)';
        labelEl.textContent = `Auto (${effective === 'dark' ? 'Dark' : 'Light'})`;
      } else if (themeMode === 'dark') {
        iconEl.innerHTML = svgIcons.dark;
        iconEl.style.color = '#fbbf24';
        labelEl.textContent = 'Dark';
      } else {
        iconEl.innerHTML = svgIcons.light;
        iconEl.style.color = '#f59e0b';
        labelEl.textContent = 'Light';
      }
    }

    // Re-render Konva blueprint stage if Lay-Up Wizard modal is currently open
    const layupModal = document.getElementById('layup-wizard-modal');
    if (layupModal && !layupModal.classList.contains('hidden') && currentLayupState) {
      renderLayupKonvaCanvas();
    }
  };

  let isPrinting = false;
  window.addEventListener('beforeprint', () => {
    isPrinting = true;
  });

  applyTheme();
  if (mq && mq.addEventListener) {
    mq.addEventListener('change', () => {
      if (!isPrinting && themeMode === 'system') applyTheme();
    });
  }
  window.addEventListener('afterprint', () => {
    isPrinting = false;
    applyTheme();
  });

  document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
    themeMode = themeMode === 'system' ? 'dark' : themeMode === 'dark' ? 'light' : 'system';
    try { localStorage.setItem('psw_theme_mode', themeMode); } catch (_) {}
    applyTheme();
  });
}

// App Entry Point
async function initApp() {
  // Initialize 3-state theme switcher
  initThemeController();

  // Clean up legacy cached path prefix to prevent cross-job folder path merging
  try { localStorage.removeItem('ps_wizard_recent_root'); } catch (_) {}

  // Set default date to today in local time
  state.metadata.dateProcessed = getLocalDateString();
  const metaDate = document.getElementById('meta-date-processed');
  if (metaDate) metaDate.value = state.metadata.dateProcessed;

  // Prefill build-time PC username if available
  if (typeof __PC_USERNAME__ !== 'undefined' && __PC_USERNAME__) {
    const defaultUser = formatUsernameAsEngineer(__PC_USERNAME__);
    state.metadata.operatorName = defaultUser;
    const opInput = document.getElementById('meta-operator-name');
    if (opInput) opInput.value = defaultUser;
  }

  // Load persisted user preferences (overcut, offcut, preferred operator)
  loadUserPreferences();
  
  // Set up event listeners
  setupEventListeners();

  // Warn before accidentally closing tab with unsaved project data
  window.addEventListener('beforeunload', (e) => {
    if (hasActiveProjectWork()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Restore session cache if present
  restoreSessionCache();
  
  // Load SQLite WASM immediately without waiting on companion server timeout
  const wasmPromise = loadSqlWasm();

  // Check backend server connection in background if running companion server
  checkServerConnection(true).then(() => {
    if (isServerConnected) {
      setInterval(() => {
        checkServerConnection(true);
      }, 5000);
    }
  });

  await wasmPromise;
}

let isServerConnected = false;
let companionApiBase = '';

// Check if backend server is responsive with cache-busting
async function checkServerConnection(silent = false) {
  const endpoints = (typeof window !== 'undefined' && window.location.protocol === 'file:')
    ? ['http://localhost:9994/api/status']
    : ['http://localhost:9994/api/status', '/api/status'];
  let connected = false;
  let activeBase = '';
  let serverData = null;

  for (const ep of endpoints) {
    let fallbackController = null;
    let fallbackTimer = null;
    try {
      const hasTimeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
      let signal;
      if (hasTimeout) {
        signal = AbortSignal.timeout(1200);
      } else {
        fallbackController = new AbortController();
        fallbackTimer = setTimeout(() => fallbackController.abort(), 1200);
        signal = fallbackController.signal;
      }
      const res = await fetch(ep + '?_t=' + Date.now(), {
        cache: 'no-store',
        signal
      });
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);

      if (res.ok) {
        serverData = await res.json();
        connected = true;
        activeBase = ep.startsWith('http') ? 'http://localhost:9994' : '';
        break;
      }
    } catch (e) {
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      // Continue to next endpoint
    }
  }

  if (connected) {
    companionApiBase = activeBase;
    if (!isServerConnected) {
      isServerConnected = true;
      if (!silent) {
        showToast('Server Connected', 'Backend companion server connection established.', 'success');
      }
    }
    if (serverData && serverData.username && !state.metadata.operatorName) {
      state.metadata.operatorName = formatUsernameAsEngineer(serverData.username);
      const opInput = document.getElementById('meta-operator-name');
      if (opInput) opInput.value = state.metadata.operatorName;
      updateDatabasePreview();
    }
  } else {
    isServerConnected = false;
    companionApiBase = '';
  }
}

// Load SQL.js WebAssembly completely offline
async function loadSqlWasm() {
  try {
    const fn = (typeof initSqlJs === 'function') 
      ? initSqlJs 
      : ((typeof window !== 'undefined' && typeof window.initSqlJs === 'function') ? window.initSqlJs : null);

    if (fn) {
      const wasmBinary = getSqlWasmBinary();
      state.SQL = await fn({
        wasmBinary: wasmBinary
      });
      if (typeof window !== 'undefined') {
        window.SQL = state.SQL;
      }
      console.log('SQL.js initialized successfully (offline inlined WASM).');
    } else {
      showToast('WASM Error', 'SQL.js library failed to load.', 'error');
    }
  } catch (e) {
    console.error('Failed to init SQL.js:', e);
    showToast('WASM Error', 'Could not initialize SQLite WebAssembly compiler.', 'error');
  }
}

// Setup Event Listeners
function setupEventListeners() {
  // Sidebar navigation and smooth-scroll jumping
  const navSectionMap = {
    'nav-dashboard': 'section-scan',
    'nav-metadata': 'section-metadata',
    'nav-wizard': 'section-wizard',
    'nav-database': 'section-export',
    'nav-settings': 'section-settings'
  };

  let isProgrammaticScroll = false;
  let scrollNavRaf = null;

  function updateActiveNavOnScroll() {
    if (isProgrammaticScroll) return;
    const settingsSec = document.getElementById('section-settings');
    if (settingsSec && !settingsSec.classList.contains('hidden')) return;

    const sections = [
      { navId: 'nav-dashboard', el: document.getElementById('section-scan') },
      { navId: 'nav-metadata', el: document.getElementById('section-metadata') },
      { navId: 'nav-wizard', el: document.getElementById('section-wizard') },
      { navId: 'nav-database', el: document.getElementById('section-export') }
    ];

    const isAtBottom = (window.innerHeight + window.scrollY) >= (document.documentElement.scrollHeight - 60);
    let activeNavId = 'nav-dashboard';

    if (isAtBottom) {
      // If user has scrolled to the bottom of the page, activate the last visible section
      for (let i = sections.length - 1; i >= 0; i--) {
        if (sections[i].el && !sections[i].el.classList.contains('hidden')) {
          activeNavId = sections[i].navId;
          break;
        }
      }
    } else {
      const scrollPosition = window.scrollY + 160;
      for (const s of sections) {
        if (s.el && !s.el.classList.contains('hidden')) {
          const top = s.el.getBoundingClientRect().top + window.scrollY;
          if (scrollPosition >= top) {
            activeNavId = s.navId;
          }
        }
      }
    }

    document.querySelectorAll('.nav-menu .nav-item').forEach(item => {
      if (item.id === activeNavId) {
        item.classList.add('active');
        item.setAttribute('aria-current', 'page');
      } else if (item.id !== 'nav-settings') {
        item.classList.remove('active');
        item.removeAttribute('aria-current');
      }
    });
  }

  window.addEventListener('scroll', () => {
    if (scrollNavRaf) cancelAnimationFrame(scrollNavRaf);
    scrollNavRaf = requestAnimationFrame(updateActiveNavOnScroll);
  }, { passive: true });

  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();

      if (item.id === 'nav-settings') {
        // EXCEPTION: Settings is shown on its own
        document.querySelectorAll('main > .content-body > section').forEach(sec => {
          if (sec.id === 'section-settings') {
            sec.classList.remove('hidden');
          } else {
            sec.classList.add('hidden');
          }
        });

        document.querySelectorAll('.nav-item').forEach(i => {
          i.classList.remove('active');
          i.removeAttribute('aria-current');
        });
        item.classList.add('active');
        item.setAttribute('aria-current', 'page');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      // Any main navigation item: hide settings view
      const settingsSec = document.getElementById('section-settings');
      if (settingsSec) {
        settingsSec.classList.add('hidden');
      }

      // Always ensure directory scan section is visible
      const scanSec = document.getElementById('section-scan');
      if (scanSec) scanSec.classList.remove('hidden');

      // If a project is loaded, ensure all main modules stay visible together
      const hasProject = (state.files && state.files.length > 0) || (state.materials && Object.keys(state.materials).length > 0);
      if (hasProject) {
        ['section-metadata', 'section-wizard', 'section-export'].forEach(id => {
          const el = document.getElementById(id);
          if (el) el.classList.remove('hidden');
        });
      }

      const targetId = navSectionMap[item.id] || 'section-scan';
      const targetEl = document.getElementById(targetId);

      if (targetEl && !targetEl.classList.contains('hidden')) {
        isProgrammaticScroll = true;
        document.querySelectorAll('.nav-item').forEach(i => {
          i.classList.remove('active');
          i.removeAttribute('aria-current');
        });
        item.classList.add('active');
        item.setAttribute('aria-current', 'page');

        if (targetId === 'section-scan' || item.id === 'nav-dashboard') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }

        setTimeout(() => {
          isProgrammaticScroll = false;
        }, 1000);
      } else {
        // Target section is not yet available because no project is loaded
        document.querySelectorAll('.nav-item').forEach(i => {
          i.classList.remove('active');
          i.removeAttribute('aria-current');
        });
        const navDashboard = document.getElementById('nav-dashboard');
        if (navDashboard) {
          navDashboard.classList.add('active');
          navDashboard.setAttribute('aria-current', 'page');
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
        showToast('Scan Required', 'Please select a folder or load demo files first to view ' + item.textContent.trim() + '.', 'info');
      }
    });
  });

  const btnSettingsBack = document.getElementById('btn-settings-back');
  if (btnSettingsBack) {
    btnSettingsBack.addEventListener('click', () => {
      const navDashboard = document.getElementById('nav-dashboard');
      if (navDashboard) navDashboard.click();
    });
  }

  // Buttons
  document.getElementById('btn-scan').addEventListener('click', handleScan);
  document.getElementById('btn-select-folder').addEventListener('click', handleSelectFolder);
  document.getElementById('btn-generate-demo').addEventListener('click', handleGenerateDemo);
  document.getElementById('btn-export-sqlite').addEventListener('click', handleExportSqlite);

  // Interactive Dropzone & Drag-and-Drop Folder Queue
  setupFolderDropzone();

  // Pressing Enter in folder label field triggers scan button click
  const pathsContainer = document.getElementById('paths-list-container');
  if (pathsContainer) {
    pathsContainer.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target && e.target.classList.contains('pasted-path-field')) {
        e.preventDefault();
        const btnScan = document.getElementById('btn-scan');
        if (btnScan) btnScan.click();
      }
    });
  }
  
  const btnReset = document.getElementById('btn-reset-project');
  if (btnReset) {
    btnReset.addEventListener('click', handleResetProject);
  }
  
  const btnSaveJob = document.getElementById('btn-save-job');
  if (btnSaveJob) {
    btnSaveJob.addEventListener('click', handleSaveJob);
  }

  const btnImportJob = document.getElementById('btn-import-job');
  const fileImportInput = document.getElementById('file-import-job');
  if (btnImportJob && fileImportInput) {
    btnImportJob.addEventListener('click', handleImportJobClick);
    fileImportInput.addEventListener('click', (e) => e.stopPropagation());
    fileImportInput.addEventListener('cancel', (e) => e.stopPropagation());
    fileImportInput.addEventListener('change', handleImportJobFile);
  }
  
  const btnPrint = document.getElementById('btn-print-pull-sheet');
  if (btnPrint) {
    btnPrint.addEventListener('click', handlePrintPullSheet);
  }

  const btnToggleAllMaterials = document.getElementById('btn-toggle-all-materials');
  if (btnToggleAllMaterials) {
    btnToggleAllMaterials.addEventListener('click', toggleAllMaterialGroups);
  }
  
  // Settings inputs
  document.getElementById('settings-overcut').addEventListener('input', e => {
    const val = parseFloat(e.target.value);
    if (!isNaN(val) && val >= 0) {
      state.settings.overcutOverage = val;
      if (state.files.length > 0) {
        processScannedFiles();
        buildWizard();
        updateDatabasePreview();
      }
      saveUserPreferences();
      saveSessionCache();
    }
  });
  document.getElementById('settings-offcut').addEventListener('input', e => {
    const val = parseFloat(e.target.value);
    if (!isNaN(val) && val >= 0) {
      state.settings.minOffcutDim = val;
      if (state.files.length > 0) {
        processScannedFiles();
        buildWizard();
        updateDatabasePreview();
      }
      saveUserPreferences();
      saveSessionCache();
    }
  });
  
  // Metadata inputs
  document.getElementById('meta-job-number').addEventListener('input', e => {
    state.metadata.jobNumber = e.target.value;
    updateDatabasePreview();
    saveSessionCache();
  });
  document.getElementById('meta-client').addEventListener('input', e => {
    state.metadata.client = e.target.value;
    updateDatabasePreview();
    saveSessionCache();
  });
  document.getElementById('meta-project-name').addEventListener('input', e => {
    state.metadata.projectName = e.target.value;
    updateDatabasePreview();
    saveSessionCache();
  });
  document.getElementById('meta-operator-name').addEventListener('input', e => {
    state.metadata.operatorName = e.target.value;
    updateDatabasePreview();
    saveUserPreferences();
    saveSessionCache();
  });
  const metaDateInput = document.getElementById('meta-date-processed');
  if (metaDateInput) {
    const handleDateChange = (e) => {
      state.metadata.dateProcessed = e.target.value;
      updateDatabasePreview();
      saveSessionCache();
    };
    metaDateInput.addEventListener('change', handleDateChange);
    metaDateInput.addEventListener('input', handleDateChange);
    // Open picker when clicking anywhere on the input field or calendar icon button
    const openDatePicker = () => {
      if (typeof metaDateInput.showPicker === 'function') {
        try {
          metaDateInput.showPicker();
        } catch (err) {
          // Ignore if already open or user gesture blocked
        }
      } else {
        metaDateInput.focus();
      }
    };
    metaDateInput.addEventListener('click', openDatePicker);
    const dateTriggerBtn = metaDateInput.parentElement?.querySelector('.date-picker-trigger');
    if (dateTriggerBtn) {
      dateTriggerBtn.addEventListener('click', openDatePicker);
    }
  }
  
  // Database Preview Tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      
      const tabId = btn.getAttribute('data-tab');
      document.querySelectorAll('.tab-content').forEach(c => c.classList.add('hidden'));
      document.getElementById(tabId).classList.remove('hidden');
    });
  });

  // Initialize Lay-Up Wizard & MPR Preview Modal event listeners
  initLayupWizardModalEvents();
  initMPRPreviewModalEvents();
}

// Reset all project fields, state, and session cache to start a new project
async function handleResetProject() {
  const confirmed = await showConfirmDialog({
    title: 'Reset Project Workspace?',
    message: 'This will clear all scanned folders, job details, material cards, and cached project data to start a new project.',
    confirmLabel: 'Reset Project',
    variant: 'danger'
  });
  if (!confirmed) return;

  // 1. Clear project session cache (user preferences in PSW_PREFS_KEYS are preserved)
  sessionStorage.removeItem('ps_wizard_session_cache');
  localStorage.removeItem('pull_sheet_wizard_session');
  localStorage.removeItem('ps_wizard_recent_root');

  // 2. Reset global state object
  const savedOperator = state.metadata ? state.metadata.operatorName : '';
  state.selectedDirectories = [];
  state.directoryHandle = null;
  state.files = [];
  state.scannedFiles = [];
  state.materials = {};
  state.pastedPath = '';
  state.metadata = {
    jobNumber: '',
    client: '',
    projectName: '',
    operatorName: savedOperator || '',
    dateProcessed: getLocalDateString()
  };

  // 3. Reset target folder queue back to empty dropzone
  const pathsContainer = document.getElementById('paths-list-container');
  if (pathsContainer) {
    pathsContainer.replaceChildren();
  }
  updateFolderListSummary();

  // 4. Reset Project Details metadata input fields
  const metaJob = document.getElementById('meta-job-number');
  if (metaJob) metaJob.value = '';
  const metaClient = document.getElementById('meta-client');
  if (metaClient) metaClient.value = '';
  const metaPrj = document.getElementById('meta-project-name');
  if (metaPrj) metaPrj.value = '';
  const metaOp = document.getElementById('meta-operator-name');
  if (metaOp) metaOp.value = savedOperator || '';
  const metaDate = document.getElementById('meta-date-processed');
  if (metaDate) metaDate.value = state.metadata.dateProcessed;

  // 5. Clear scan results & file tables
  const detectedMaterials = document.getElementById('detected-materials');
  if (detectedMaterials) detectedMaterials.replaceChildren();
  const discoveredFilesBody = document.getElementById('discovered-files-body');
  if (discoveredFilesBody) discoveredFilesBody.replaceChildren();
  const scanResults = document.getElementById('scan-results');
  if (scanResults) scanResults.classList.add('hidden');

  // 6. Clear Lay-Up Wizard & Pull Sheet Report
  const wizardSteps = document.getElementById('wizard-steps');
  if (wizardSteps) wizardSteps.replaceChildren();
  const reportContainer = document.getElementById('pull-sheet-report-container');
  if (reportContainer) reportContainer.replaceChildren();

  // 7. Clear SQLite Preview Tables
  const dbMetadataRows = document.getElementById('db-metadata-rows');
  if (dbMetadataRows) dbMetadataRows.replaceChildren();
  const dbSummaryRows = document.getElementById('db-summary-rows');
  if (dbSummaryRows) dbSummaryRows.replaceChildren();

  // 8. Reset active navigation tab and section visibility
  document.querySelectorAll('main > .content-body > section').forEach(sec => {
    if (sec.id === 'section-scan') {
      sec.classList.remove('hidden');
    } else {
      sec.classList.add('hidden');
    }
  });

  document.querySelectorAll('.nav-item').forEach(i => {
    i.classList.remove('active');
    i.removeAttribute('aria-current');
  });
  const navDashboard = document.getElementById('nav-dashboard');
  if (navDashboard) {
    navDashboard.classList.add('active');
    navDashboard.setAttribute('aria-current', 'page');
  }

  showToast('Project Reset', 'All cached data, paths, and material fields have been cleared.', 'info');
}

// Offline demo dataset loader
function loadOfflineDemoFiles() {
  state.pastedPath = "180577-1 Criteo Corp - Reception Desk";
  const pathsContainer = document.getElementById('paths-list-container');
  if (pathsContainer) {
    pathsContainer.replaceChildren();
    addRestoredFolderRow(state.pastedPath, 'Demo');
  }
  state.files = [
    {
      name: "pull_sheet.txt",
      relativePath: "3-4 2S Natural Recon/pull_sheet.txt",
      scannedPath: state.pastedPath,
      content: `Spray Booth --> then Homag\n(2) WA NATURAL RECON/7996-38\n    PB                             3/4" (46"x79")\n    BKR\n\nHomag\n(4) 3/4" Plywood (5x10)`
    },
    {
      name: "nested_cabinet_parts.mpr",
      relativePath: "3-4 2S Natural Recon/nested_cabinet_parts.mpr",
      scannedPath: state.pastedPath,
      content: `[001\nl="2440.0"\nw="1220.0"\nh="19.0"\n]2\nKL X="100.0" Y="100.0"\nKL X="2340.0" Y="1120.0"`
    },
    {
      name: "layup_instructions.txt",
      relativePath: "1-1-8 2S PB Core/layup_instructions.txt",
      scannedPath: state.pastedPath,
      content: `Spray Booth --> then Beam Saw\n(1) OAK VENEER PREMIUM\n    PB                             1-1/8" (5x10)\n    BKR`
    },
    {
      name: "closet_shelves.hop",
      relativePath: "1-1-8 2S PB Core/closet_shelves.hop",
      scannedPath: state.pastedPath,
      content: `VARS\nDX := 120.0\nDY := 60.0\nSTART\nSP(10.0, 10.0)\nG01(110.0, 50.0)`
    },
    {
      name: "shelf_run.cpout",
      relativePath: "1-1-8 2S PB Core/shelf_run.cpout",
      scannedPath: state.pastedPath,
      content: `INV1,1,2,3,60.0,120.0\nORD1,1,2,96.0,24.0\nORD1,1,2,80.0,18.0`
    }
  ];

  processScannedFiles();
  displayScanResults();
  buildWizard();
  updateDatabasePreview();
  prefillMetadata();

  document.getElementById('section-metadata').classList.remove('hidden');
  document.getElementById('section-wizard').classList.remove('hidden');
  document.getElementById('section-export').classList.remove('hidden');

  showToast('Demo Loaded', 'Sample project loaded into memory for offline preview.', 'success');
}

// Generate Demo Files
async function handleGenerateDemo() {
  const btn = document.getElementById('btn-generate-demo');
  btn.disabled = true;
  btn.textContent = 'Generating...';
  
  if (isServerConnected) {
    try {
      const res = await fetch(`${companionApiBase}/api/generate-demo`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        const pathsContainer = document.getElementById('paths-list-container');
        if (pathsContainer) {
          pathsContainer.replaceChildren();
          addRestoredFolderRow(data.demoPath, 'Demo');
        }
        showToast('Demo Generated', `Demo project created at: ${data.demoPath}`, 'success');
        handleScan();
        return;
      }
    } catch (e) {
      console.warn('Server demo generation failed, using offline fallback:', e);
    } finally {
      btn.disabled = false;
      btn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
        Generate Demo Files
      `;
    }
  }

  // Standalone offline demo generation
  loadOfflineDemoFiles();
  btn.disabled = false;
  btn.innerHTML = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
    Generate Demo Files
  `;
}

// Helper to update the folder count badge, dropzone visibility, and Scan button text
function updateFolderListSummary() {
  const container = document.getElementById('paths-list-container');
  const dropzone = document.getElementById('folder-dropzone');
  const localRows = container ? container.querySelectorAll('.local-folder-row') : [];
  const restoredRows = container ? container.querySelectorAll('.path-input-row:not(.local-folder-row)') : [];
  let restoredCount = 0;
  restoredRows.forEach(r => {
    const f = r.querySelector('.pasted-path-field');
    if (f && f.value.trim()) restoredCount++;
  });
  const total = localRows.length + restoredCount;

  if (container) {
    container.classList.toggle('hidden', total === 0);
  }
  if (dropzone) {
    dropzone.classList.toggle('hidden', total > 0);
  }

  const badge = document.getElementById('folder-count-badge');
  if (badge) {
    if (total > 0) {
      badge.style.display = 'inline-block';
      badge.textContent = `${total} ${total === 1 ? 'folder' : 'folders'}`;
    } else {
      badge.style.display = 'none';
    }
  }

  const scanLabel = document.getElementById('btn-scan-label');
  if (scanLabel) {
    scanLabel.textContent = total > 0 ? `Scan Folders (${total})` : 'Scan Folders';
  }
}

// Generate machine badge HTML
function getMachineBadgeHtml(machineHint) {
  if (machineHint === 'Homag CNC' || machineHint === 'Homag') {
    return `<span class="folder-path-badge badge-homag">Homag CNC</span>`;
  } else if (machineHint === 'Beam Saw' || (machineHint && machineHint.includes('Beam Saw'))) {
    return `<span class="folder-path-badge badge-beamsaw">Beam Saw</span>`;
  } else if (machineHint === 'Holzher CNC' || (machineHint && machineHint.includes('Holzher'))) {
    return `<span class="folder-path-badge badge-holzher">Holzher CNC</span>`;
  }
  return `<span class="folder-path-badge badge-default">Local Folder</span>`;
}

// Dynamically update the machine badge in a path row
function updateRowMachineBadge(row, machineHint) {
  const wrapper = row.querySelector('.folder-path-input-wrapper');
  if (!wrapper) return;
  const existingBadge = wrapper.querySelector('.folder-path-badge');
  if (existingBadge) existingBadge.remove();

  const badgeMarkup = getMachineBadgeHtml(machineHint);
  if (badgeMarkup) {
    const temp = document.createElement('div');
    temp.innerHTML = badgeMarkup;
    const newBadge = temp.firstElementChild;
    const icon = wrapper.querySelector('.folder-path-icon');
    if (icon && icon.nextSibling) {
      wrapper.insertBefore(newBadge, icon.nextSibling);
    } else {
      wrapper.insertBefore(newBadge, wrapper.firstChild);
    }
  }
}

// Add a local folder row to UI
function addLocalFolderRow(dirEntry) {
  const container = document.getElementById('paths-list-container');
  if (!container) return;

  // Use the selected directory's own name unless an explicit full path was provided
  if (!dirEntry.fullPath) {
    dirEntry.fullPath = dirEntry.name;
  }

  const row = document.createElement('div');
  row.className = 'path-input-row local-folder-row';
  row.dataset.dirId = dirEntry.id;

  const safeFullPath = escapeHtml(dirEntry.fullPath);
  const badgeHtml = getMachineBadgeHtml(dirEntry.machineHint);
  const countChip = (typeof dirEntry.fileCount === 'number' && dirEntry.fileCount > 0)
    ? `<span class="folder-meta-chip">${dirEntry.fileCount}${dirEntry.fileCount >= 80 ? '+' : ''} files</span>`
    : `<span class="folder-meta-chip">Ready</span>`;

  row.innerHTML = `
    <div class="folder-path-input-wrapper">
      <div class="folder-path-icon" title="Selected Local Folder" aria-hidden="true">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
      </div>
      ${badgeHtml}
      <input type="text" class="pasted-path-field folder-path-field" aria-label="Folder display name" title="Folder display name (click to edit label)" value="${safeFullPath}">
      ${countChip}
    </div>
    <button type="button" class="btn btn-secondary btn-remove-path-field" style="padding: 10px 14px; font-weight: bold; height: 44px;" title="Remove this folder" aria-label="Remove folder ${safeFullPath}">
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
    </button>
  `;

  container.appendChild(row);

  // Bind input editing (updates label and optional machine hint)
  const inputEl = row.querySelector('.pasted-path-field');
  inputEl.addEventListener('input', (e) => {
    const val = e.target.value.trim();
    dirEntry.fullPath = val;

    const lower = val.toLowerCase();
    let detectedFromPath = null;
    if (lower.includes('homag')) {
      detectedFromPath = 'Homag CNC';
    } else if (lower.includes('beam saw') || lower.includes('beamsaw') || lower.includes('cut 6120')) {
      detectedFromPath = 'Beam Saw';
    } else if (lower.includes('holzher') || lower.includes('dynestic')) {
      detectedFromPath = 'Holzher CNC';
    }

    if (detectedFromPath && detectedFromPath !== dirEntry.machineHint) {
      dirEntry.machineHint = detectedFromPath;
      updateRowMachineBadge(row, detectedFromPath);
    }

    updateFolderListSummary();
    saveSessionCache();
  });

  // Bind remove button
  row.querySelector('.btn-remove-path-field').addEventListener('click', () => {
    state.selectedDirectories = state.selectedDirectories.filter(d => d.id !== dirEntry.id);
    row.remove();
    if (state.selectedDirectories.length > 0) {
      state.directoryHandle = state.selectedDirectories[0].handle;
      state.pastedPath = state.selectedDirectories[0].fullPath || state.selectedDirectories[0].name;
    } else {
      state.directoryHandle = null;
      state.pastedPath = '';
    }
    updateFolderListSummary();
    saveSessionCache();
  });

  updateFolderListSummary();
  saveSessionCache();
}
if (typeof window !== 'undefined') {
  window.addLocalFolderRow = addLocalFolderRow;
}

// Add a non-handle display row for Demo, Session Restore, or Imported JSON Jobs
function addRestoredFolderRow(label = '', badgeLabel = 'Saved') {
  const container = document.getElementById('paths-list-container');
  if (!container || !label) return;

  const row = document.createElement('div');
  row.className = 'path-input-row';

  const safeLabel = escapeHtml(label);
  const safeBadge = escapeHtml(badgeLabel);

  row.innerHTML = `
    <div class="folder-path-input-wrapper">
      <div class="folder-path-icon" title="${safeBadge} Folder" aria-hidden="true">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
      </div>
      <span class="folder-path-badge badge-default">${safeBadge}</span>
      <input type="text" class="pasted-path-field folder-path-field" aria-label="Folder display name" value="${safeLabel}">
    </div>
    <button type="button" class="btn btn-secondary btn-remove-path-field" style="padding: 10px 14px; font-weight: bold; height: 44px;" title="Remove this folder" aria-label="Remove folder ${safeLabel}">
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
    </button>
  `;

  container.appendChild(row);

  row.querySelector('.pasted-path-field').addEventListener('input', () => {
    updateFolderListSummary();
    saveSessionCache();
  });

  row.querySelector('.btn-remove-path-field').addEventListener('click', () => {
    row.remove();
    updateFolderListSummary();
    saveSessionCache();
  });

  updateFolderListSummary();
}

// Wire interactive dropzone click & Explorer drag-and-drop
function setupFolderDropzone() {
  const dropzone = document.getElementById('folder-dropzone');
  const queueArea = document.getElementById('folder-queue-area');

  if (dropzone) {
    dropzone.addEventListener('click', handleSelectFolder);
    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleSelectFolder();
      }
    });
  }

  if (!queueArea) return;

  let dragDepth = 0;

  queueArea.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    if (dropzone) dropzone.classList.add('drag-over');
    queueArea.classList.add('drag-over');
  });

  queueArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });

  queueArea.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      if (dropzone) dropzone.classList.remove('drag-over');
      queueArea.classList.remove('drag-over');
    }
  });

  queueArea.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    if (dropzone) dropzone.classList.remove('drag-over');
    queueArea.classList.remove('drag-over');

    const items = e.dataTransfer && e.dataTransfer.items ? Array.from(e.dataTransfer.items) : [];
    const dirHandles = [];
    let skippedFiles = 0;

    for (const item of items) {
      if (item.kind === 'file' && typeof item.getAsFileSystemHandle === 'function') {
        try {
          const handle = await item.getAsFileSystemHandle();
          if (handle && handle.kind === 'directory') {
            dirHandles.push(handle);
          } else if (handle) {
            skippedFiles++;
          }
        } catch (err) {
          console.warn('Could not read dropped handle:', err);
        }
      }
    }

    if (dirHandles.length === 0) {
      showToast(
        'Drop Folders Only',
        skippedFiles > 0
          ? 'Please drop project folders (not individual files), or click "Select / Add Local Folder".'
          : 'Drag & drop is not supported for this item. Please click "Select / Add Local Folder".',
        'warning'
      );
      return;
    }

    let addedCount = 0;
    let dupCount = 0;
    for (const handle of dirHandles) {
      const res = await addDirectoryHandle(handle, { silentToast: dirHandles.length > 1 });
      if (res.added) addedCount++;
      else if (res.duplicate) dupCount++;
    }

    if (dirHandles.length > 1 && addedCount > 0) {
      showToast(
        'Folders Added',
        `Added ${addedCount} ${addedCount === 1 ? 'folder' : 'folders'}${dupCount > 0 ? ` (${dupCount} already queued)` : ''}. Click "Scan Folders" to process.`,
        'success'
      );
    } else if (addedCount === 0 && dupCount > 0) {
      showToast('Already Added', 'Dropped folders are already in your selected folders list.', 'info');
    }
  });
}

// Handle Directory Scanning across ALL selected local folders
async function handleScan() {
  const container = document.getElementById('paths-list-container');
  const localRows = container ? container.querySelectorAll('.local-folder-row') : [];
  const textFields = container ? container.querySelectorAll('.path-input-row:not(.local-folder-row) .pasted-path-field') : [];

  // 1. Gather all local directory handles in the order displayed
  const handlesToScan = [];
  localRows.forEach(row => {
    const dirId = row.dataset.dirId;
    const entry = state.selectedDirectories.find(d => d.id === dirId);
    if (entry && entry.handle) {
      handlesToScan.push(entry);
    }
  });

  // 2. Gather any restored/server paths if companion server is running
  const pastedPaths = [];
  textFields.forEach(el => {
    const val = el.value.trim();
    if (val && !val.startsWith('Local Folder:')) {
      val.split(/[;,]/).map(p => p.trim()).filter(Boolean).forEach(p => {
        if (!pastedPaths.includes(p)) pastedPaths.push(p);
      });
    }
  });

  const totalSources = handlesToScan.length + (isServerConnected ? pastedPaths.length : 0);
  if (totalSources === 0) {
    if (pastedPaths.length > 0 && !isServerConnected) {
      showToast('Folder Re-selection Needed', 'Saved/demo folders cannot be re-scanned without re-selecting them. Click "Select / Add Local Folder" to grant folder access.', 'info');
    } else {
      showToast('No Folders Selected', 'Please select or drop at least one project folder first.', 'warning');
    }
    return;
  }

  const btn = document.getElementById('btn-scan');
  const progress = document.getElementById('scan-progress');
  const progressFill = progress.querySelector('.progress-bar-fill');
  const progressText = progress.querySelector('.progress-text');

  btn.disabled = true;
  progress.classList.remove('hidden');
  progressFill.style.width = '15%';
  progressText.textContent = `Scanning ${totalSources} target ${totalSources === 1 ? 'folder' : 'folders'}...`;

  try {
    state.files = [];
    const seenFileKeys = new Set();

    // A. Read each selected local directory handle
    for (let i = 0; i < handlesToScan.length; i++) {
      const dirEntry = handlesToScan[i];
      const assignedPath = dirEntry.fullPath || dirEntry.name;
      progressFill.style.width = `${Math.round(20 + ((i + 1) / totalSources) * 40)}%`;
      progressText.textContent = `Reading local folder (${i + 1}/${handlesToScan.length}): ${assignedPath}...`;

      const localFiles = await readDirectoryRecursive(dirEntry.handle, '');
      localFiles.forEach(f => {
        if (!f.scannedPath) f.scannedPath = assignedPath;
        f.sourceDirId = dirEntry.id;
        f.sourceDirName = dirEntry.name;
        if (dirEntry.machineHint && !f.machineHint) {
          f.machineHint = dirEntry.machineHint;
        }
        // Unique per source directory handle + relativePath
        const uniqueKey = `${dirEntry.id}/${f.relativePath}`;
        if (!seenFileKeys.has(uniqueKey)) {
          seenFileKeys.add(uniqueKey);
          f._sourceKey = uniqueKey;
          state.files.push(f);
        }
      });
    }

    // Set primary directory handle for saving outputs
    if (handlesToScan.length > 0) {
      state.directoryHandle = handlesToScan[0].handle;
      state.pastedPath = handlesToScan[0].fullPath || handlesToScan[0].name;
    }

    // B. Scan pasted paths via companion server if present
    if (pastedPaths.length > 0 && isServerConnected) {
      progressText.textContent = 'Scanning server paths...';
      const scanPromises = pastedPaths.map(async (p) => {
        const res = await fetch(`${companionApiBase}/api/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: p })
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(`Scanning path "${p}" failed: ${err.message || 'Error'}`);
        }
        return res.json();
      });

      const results = await Promise.all(scanPromises);
      results.forEach((data, index) => {
        if (data.files && Array.isArray(data.files)) {
          const currentScannedPath = pastedPaths[index] || state.pastedPath;
          data.files.forEach(f => {
            if (!f.scannedPath) f.scannedPath = currentScannedPath;
            const uniqueKey = `${f.scannedPath}/${f.relativePath}`;
            if (!seenFileKeys.has(uniqueKey)) {
              seenFileKeys.add(uniqueKey);
              state.files.push(f);
            }
          });
        }
        if (data.username && !state.metadata.operatorName) {
          state.metadata.operatorName = formatUsernameAsEngineer(data.username);
          const opInput = document.getElementById('meta-operator-name');
          if (opInput) opInput.value = state.metadata.operatorName;
        }
      });

      if (!state.pastedPath && pastedPaths.length > 0) {
        state.pastedPath = pastedPaths[0];
      }
    }

    progressFill.style.width = '75%';
    progressText.textContent = 'Grouping materials by machine and layup types...';

    // Pre-warm MPR and CPOUT geometry caches without blocking user interactions
    await prewarmParserCaches(state.files);

    // Group files by material subfolder
    processScannedFiles();

    progressFill.style.width = '100%';
    progressText.textContent = 'Scan complete!';

    setTimeout(() => {
      progress.classList.add('hidden');
      btn.disabled = false;

      const matCount = Object.keys(state.materials || {}).length;
      if (state.files.length === 0 || matCount === 0) {
        displayScanResults();
        document.getElementById('section-metadata').classList.add('hidden');
        document.getElementById('section-wizard').classList.add('hidden');
        document.getElementById('section-export').classList.add('hidden');
        showToast('No Valid Files Found', 'Scanned the selected folders, but no supported CNC/Saw nest files (.mpr, .hop, .cpout, .txt) or materials were detected.', 'warning');
        return;
      }

      displayScanResults();
      buildWizard();
      updateDatabasePreview();

      // Auto prefill metadata from primary folder name if empty
      prefillMetadata();

      // Reveal sections
      document.getElementById('section-metadata').classList.remove('hidden');
      document.getElementById('section-wizard').classList.remove('hidden');
      document.getElementById('section-export').classList.remove('hidden');

      showToast('Scan Successful', `Loaded ${matCount} materials across ${totalSources} target ${totalSources === 1 ? 'folder' : 'folders'}.`, 'success');
      saveSessionCache();
    }, 400);

  } catch (e) {
    console.error(e);
    progress.classList.add('hidden');
    btn.disabled = false;
    showToast('Scan Failed', e.message || 'Could not complete directory scan.', 'error');
  }
}
if (typeof window !== 'undefined') {
  window.handleScan = handleScan;
}

// Quick inspection helper for newly selected directory
async function detectDirectoryType(dirHandle) {
  let homagScore = 0;
  let beamSawScore = 0;
  let holzherScore = 0;
  let fileCount = 0;
  const maxInspectFiles = 80;

  const dirNameLower = (dirHandle.name || '').toLowerCase();
  if (dirNameLower.includes('homag')) homagScore += 50;
  if (dirNameLower.includes('beam saw') || dirNameLower.includes('beamsaw') || dirNameLower.includes('cut 6120')) beamSawScore += 50;
  if (dirNameLower.includes('holzher') || dirNameLower.includes('dynestic')) holzherScore += 50;

  async function inspectDirRecursive(handle, depth = 0) {
    if (depth > 3 || fileCount >= maxInspectFiles) return;
    try {
      for await (const entry of handle.values()) {
        if (fileCount >= maxInspectFiles) break;
        const nameLower = (entry.name || '').toLowerCase();

        if (entry.kind === 'directory') {
          if (nameLower.includes('homag')) homagScore += 30;
          if (nameLower.includes('beam saw') || nameLower.includes('beamsaw') || nameLower.includes('cut 6120')) beamSawScore += 30;
          if (nameLower.includes('holzher') || nameLower.includes('dynestic')) holzherScore += 30;
          await inspectDirRecursive(entry, depth + 1);
        } else if (entry.kind === 'file') {
          fileCount++;
          const ext = nameLower.includes('.') ? nameLower.split('.').pop() : '';
          const kind = classifyProjectFile(entry.name);

          // 1. Primary definitive machine classifications
          if (kind === 'mpr') {
            homagScore += 100;
          } else if (kind === 'cpout') {
            beamSawScore += 100;
          } else if (kind === 'hop') {
            holzherScore += 100;
          } else if (ext === 'saw' || ext === 'cut') {
            beamSawScore += 50;
          }

          // 2. Machine keywords in filenames (e.g. MSET - Homag QR.tld vs MSET - Beamsaw.tld)
          if (nameLower.includes('homag')) homagScore += 25;
          if (nameLower.includes('beam saw') || nameLower.includes('beamsaw') || nameLower.includes('cut 6120')) beamSawScore += 25;
          if (nameLower.includes('cpout') && kind !== 'cpout') beamSawScore += 25;
          if (nameLower.includes('holzher') || nameLower.includes('dynestic')) holzherScore += 25;

          // 3. Program prefix conventions (RH = Homag, RY = Beam Saw, RF = Holzher)
          if (/^rh[a-z0-9]/i.test(entry.name) && ext !== 'gif') homagScore += 20;
          if (/^ry[a-z0-9]/i.test(entry.name)) beamSawScore += 20;
          if (/^rf[a-z0-9]/i.test(entry.name)) holzherScore += 20;

          // 4. Sample text content for ambiguous txt or pull files
          if (kind === 'pull' && fileCount < 15) {
            try {
              const f = await entry.getFile();
              const sample = await f.slice(0, 1024).text();
              const upper = sample.toUpperCase();
              if (upper.includes('[001') || upper.includes('[002')) homagScore += 100;
              if (upper.includes('INV1,') || upper.includes('INV2,') || upper.includes('ORD1,')) beamSawScore += 100;
              if (upper.includes('SPRAY BOOTH --> THEN HOMAG')) homagScore += 30;
              if (upper.includes('SPRAY BOOTH --> THEN BEAM SAW')) beamSawScore += 30;
            } catch (_) {}
          }
        }
      }
    } catch (err) {
      console.warn('Directory inspection read error:', err);
    }
  }

  await inspectDirRecursive(dirHandle, 0);

  let detectedType = null;
  if (homagScore > beamSawScore && homagScore > holzherScore) {
    detectedType = 'Homag CNC';
  } else if (beamSawScore > homagScore && beamSawScore > holzherScore) {
    detectedType = 'Beam Saw';
  } else if (holzherScore > homagScore && holzherScore > beamSawScore) {
    detectedType = 'Holzher CNC';
  }

  return { detectedType, fileCount, homagScore, beamSawScore, holzherScore };
}
if (typeof window !== 'undefined') {
  window.detectDirectoryType = detectDirectoryType;
}

// Shared helper to validate, inspect, and enqueue a FileSystemDirectoryHandle
async function addDirectoryHandle(dirHandle, { silentToast = false } = {}) {
  let alreadyExists = false;
  for (const d of state.selectedDirectories) {
    if (d.handle) {
      if (typeof dirHandle.isSameEntry === 'function' && typeof d.handle.isSameEntry === 'function') {
        try {
          if (await dirHandle.isSameEntry(d.handle)) {
            alreadyExists = true;
            break;
          }
        } catch (e) {
          // isSameEntry error fallback
        }
      } else if (d.handle === dirHandle) {
        alreadyExists = true;
        break;
      }
    }
  }

  if (alreadyExists) {
    if (!silentToast) {
      showToast('Already Added', 'This specific folder is already in your selected folders list.', 'info');
    }
    return { added: false, duplicate: true };
  }

  const inspection = await detectDirectoryType(dirHandle);
  const fullPath = dirHandle.name;

  const dirEntry = {
    id: 'dir_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
    name: dirHandle.name,
    fullPath: fullPath,
    machineHint: inspection.detectedType || null,
    fileCount: inspection.fileCount || 0,
    handle: dirHandle
  };

  state.selectedDirectories.push(dirEntry);
  state.directoryHandle = state.selectedDirectories[0].handle;
  state.pastedPath = fullPath;

  addLocalFolderRow(dirEntry);

  if (!state.metadata.jobNumber) {
    prefillMetadata();
  }

  if (!silentToast) {
    const typeLabel = dirEntry.machineHint ? ` (${dirEntry.machineHint})` : '';
    showToast(
      'Folder Added',
      `"${dirHandle.name}"${typeLabel} added to list. You can add another folder or click "Scan Folders" to process.`,
      'success'
    );
  }
  saveSessionCache();
  return { added: true, dirEntry };
}

// Handle Native Folder Selection: adds a folder to list WITHOUT instantly scanning
async function handleSelectFolder() {
  if (typeof window.showDirectoryPicker === 'undefined') {
    showToast('Not Supported', 'Your browser does not support native folder selection. Please use Chrome or Edge.', 'warning');
    return;
  }

  try {
    const dirHandle = await window.showDirectoryPicker({
      mode: 'readwrite'
    });
    await addDirectoryHandle(dirHandle);
  } catch (e) {
    if (e.name !== 'AbortError') {
      console.error('Folder selection error:', e);
      showToast('Selection Error', e.message || 'Could not select folder.', 'error');
    }
  }
}


// Recursive directory reader helper for File System Access API
async function readDirectoryRecursive(dirHandle, pathAccumulator = '') {
  let fileList = [];
  let deadline = typeof performance !== 'undefined' ? performance.now() + 50 : Infinity;
  for await (const entry of dirHandle.values()) {
    const relativePath = pathAccumulator ? `${pathAccumulator}/${entry.name}` : entry.name;
    if (entry.kind === 'file') {
      const kind = classifyProjectFile(entry.name);
      if (kind !== 'ignore') {
        try {
          const file = await entry.getFile();
          let content;
          if (kind === 'cpout' || kind === 'pull') {
            const buf = await file.arrayBuffer();
            const bytes = new Uint8Array(buf);
            if (isBinaryBuffer(bytes)) {
              console.warn('Skipping binary file:', relativePath);
              continue;
            }
            content = utf8Decoder.decode(bytes);
          } else {
            content = await file.text();
          }
          fileList.push({
            name: entry.name,
            relativePath: relativePath,
            content: content
          });
        } catch (err) {
          console.warn('Skipping file due to read error:', relativePath, err);
        }
        if (typeof performance !== 'undefined' && performance.now() >= deadline) {
          await yieldToMain();
          deadline = performance.now() + 50;
        }
      }
    } else if (entry.kind === 'directory') {
      const subFiles = await readDirectoryRecursive(entry, relativePath);
      fileList = fileList.concat(subFiles);
    }
  }
  return fileList;
}

// Prefill Metadata
function prefillMetadata() {
  const parts = state.pastedPath.split(/[\\/]/);
  const folderName = parts[parts.length - 1] || parts[parts.length - 2] || '';
  
  // Try to match something like "180577-1 Criteo Corp - Reception Desk"
  const match = folderName.match(/^(\d+-\d+)\s+(.+)$/);
  if (match) {
    if (!state.metadata.jobNumber) {
      state.metadata.jobNumber = match[1];
      document.getElementById('meta-job-number').value = match[1];
    }
    
    const rest = match[2];
    if (rest.includes(' - ')) {
      const restParts = rest.split(' - ');
      const clientName = restParts[0].trim();
      const prjName = restParts.slice(1).join(' - ').trim();
      
      if (!state.metadata.client) {
        state.metadata.client = clientName;
        document.getElementById('meta-client').value = clientName;
      }
      if (!state.metadata.projectName) {
        state.metadata.projectName = prjName;
        document.getElementById('meta-project-name').value = prjName;
      }
    } else {
      if (!state.metadata.projectName) {
        state.metadata.projectName = rest;
        document.getElementById('meta-project-name').value = rest;
      }
    }
  } else if (!state.metadata.projectName) {
    state.metadata.projectName = folderName;
    document.getElementById('meta-project-name').value = folderName;
  }
}

// Helper to parse thickness in inches from material folder name (returns null when no thickness token matches)
function tryParseThicknessFromName(name) {
  if (!name) return null;
  const cleanName = name.trim();

  const matchWholeFrac = cleanName.match(/^(\d+)[\s-]+(\d+)[-/](\d+)(?![a-zA-Z])/);
  if (matchWholeFrac) {
    const whole = parseFloat(matchWholeFrac[1]);
    const num = parseFloat(matchWholeFrac[2]);
    const den = parseFloat(matchWholeFrac[3]);
    if (den !== 0) return parseFloat((whole + (num / den)).toFixed(4));
  }

  const matchFrac = cleanName.match(/^(\d+)[-/](\d+)(?![a-zA-Z])/);
  if (matchFrac) {
    const num = parseFloat(matchFrac[1]);
    const den = parseFloat(matchFrac[2]);
    if (den !== 0) return parseFloat((num / den).toFixed(4));
  }

  const matchDec = cleanName.match(/^(\d+\.\d+)/);
  if (matchDec) {
    return parseFloat(matchDec[1]);
  }

  return null;
}

// Backward-compatible thickness parser defaulting to 0.75"
function parseThicknessFromName(name) {
  return tryParseThicknessFromName(name) ?? 0.75;
}

// Helper to extract clean material subfolder name from relative path or cached CPOUT header
function extractMaterialName(relativePath, scannedPath, fileContent, fileName, fileObj = null) {
  if (classifyProjectFile(fileName) === 'cpout') {
    let rawInvMat = fileObj ? getCachedCPOUTGeometry(fileObj).material : '';
    if (!rawInvMat && fileContent) {
      const matchInv2 = fileContent.match(/INV2\s*,\s*([^,\r\n]+)/i);
      rawInvMat = matchInv2 ? matchInv2[1] : '';
    }
    if (rawInvMat && rawInvMat.trim()) {
      const matStr = rawInvMat.replace(/\(.*?\)/, '').trim();
      if (matStr) return matStr;
    }
  }

  if (!relativePath) return 'Unclassified';
  const parts = relativePath.split('/');
  // Filter out file name (last element) and intermediate subfolders like "Run59" or "Run62"
  const folderParts = parts.slice(0, -1).filter(p => !/^Run\d+$/i.test(p));
  if (folderParts.length === 0) {
    const targetP = scannedPath || state.pastedPath || '';
    const rootParts = targetP.split(/[\\/]/).filter(Boolean);
    const rootName = rootParts[rootParts.length - 1] || 'Unclassified';
    return rootName;
  }
  
  return folderParts[folderParts.length - 1];
}

// Helper to detect target machine of a file
function detectFileMachine(file) {
  const kind = classifyProjectFile(file && file.name);

  // Explicit file classification MUST NOT be overridden by folder keywords
  if (kind === 'mpr') return 'Homag';
  if (kind === 'hop') return 'Holzher CNC';
  if (kind === 'cpout') return 'Holzher Beam Saw';

  if (file.machineHint) {
    if (file.machineHint.includes('Beam Saw')) return 'Holzher Beam Saw';
    if (file.machineHint.includes('Holzher')) return 'Holzher CNC';
    if (file.machineHint.includes('Homag')) return 'Homag';
  }

  const relPathLower = (file.relativePath || '').toLowerCase();
  const scannedPathLower = (file.scannedPath || '').toLowerCase();
  const fullPathLower = (relPathLower + ' ' + scannedPathLower).toLowerCase();
  
  if (fullPathLower.includes('beam saw') || fullPathLower.includes('beamsaw') || fullPathLower.includes('cut 6120')) {
    return 'Holzher Beam Saw';
  }
  if (fullPathLower.includes('holzher') || fullPathLower.includes('dynestic')) {
    return 'Holzher CNC';
  }
  if (fullPathLower.includes('homag')) {
    return 'Homag';
  }
  
  if (kind === 'pull') {
    const upperContent = (file.content || '').toUpperCase();
    if (upperContent.includes('THEN BEAM SAW') || upperContent.includes('BEAM SAW')) {
      return 'Holzher Beam Saw';
    }
    if (upperContent.includes('THEN HOLZHER') || upperContent.includes('HOLZHER CNC') || upperContent.includes('HOLZHER')) {
      return 'Holzher CNC';
    }
  }
  return 'Homag';
}

// Group and parse files by material subfolder
function processScannedFiles() {
  const previousMetadata = {};
  if (state.materials) {
    Object.keys(state.materials).forEach(key => {
      const m = state.materials[key];
      previousMetadata[key] = {
        layup_required: m.layup_required,
        face_material: m.face_material,
        core_substrate: m.core_substrate,
        backer_material: m.backer_material,
        machine_type: m.machine_type,
        thickness: m.thickness,
        grain_direction: m.grain_direction,
        use_whole_sheets: m.use_whole_sheets,
        sheets: m.sheets
      };
    });
  }

  function getPrevSheetData(key, fileName, idx) {
    const prev = previousMetadata[key];
    if (!prev || !prev.sheets) return {};
    const match = prev.sheets.find(s => s.fileName === fileName) || prev.sheets[idx];
    if (match) {
      const res = {};
      if (match.is_modified) {
        res.is_modified = true;
        res.manual_final_length = match.manual_final_length;
        res.manual_final_width = match.manual_final_width;
      }
      if (match.custom_layup) {
        res.custom_layup = match.custom_layup;
      }
      return res;
    }
    return {};
  }

  state.materials = {};
  
  state.files.forEach(file => {
    const fileName = file.name || '';
    const kind = classifyProjectFile(fileName);
    file.isInvalid = false;
    file.isReintro = false;
    if (kind === 'ignore') return;

    const materialName = extractMaterialName(file.relativePath, file.scannedPath, file.content, fileName, file);
    const machineType = detectFileMachine(file);
    
    // Create unique key based on material and machine to avoid grouping router and beam saw jobs together
    const key = `${materialName} (${machineType})`;
    
    if (!state.materials[key]) {
      const prev = previousMetadata[key];
      const explicitNameThick = tryParseThicknessFromName(materialName);
      state.materials[key] = {
        key: key,
        name: materialName,
        files: [],
        sheets: [], // Store individual sheet dimensions
        raw_max_x: 0,
        raw_max_y: 0,
        final_length: 0,
        final_width: 0,
        machine_type: machineType,
        layup_required: prev ? prev.layup_required : 0, // 0 = False, 1 = True
        face_material: prev ? prev.face_material : '',
        core_substrate: prev ? prev.core_substrate : '',
        backer_material: prev ? prev.backer_material : '',
        thickness: prev ? prev.thickness : (explicitNameThick ?? 0.75),
        _hasExplicitNameThickness: prev ? true : (explicitNameThick !== null),
        _thicknessFromGeometry: false,
        grain_direction: prev ? prev.grain_direction : 'Horizontal',
        use_whole_sheets: prev ? (prev.use_whole_sheets || 0) : 0,
        pullSheetData: null
      };
    }
    
    const mat = state.materials[key];
    mat.files.push(file);
    
    if (isReintroCNCFile(fileName)) {
      file.isReintro = true;
      return;
    }
    
    // Parse individual files
    if (kind === 'mpr') {
      const geo = getCachedMPRGeometry(file);
      const parsed = finalizeMPRResult(geo);
      mat.raw_max_x = Math.max(mat.raw_max_x, parsed.raw_max_x);
      mat.raw_max_y = Math.max(mat.raw_max_y, parsed.raw_max_y);
      mat.final_length = Math.max(mat.final_length, parsed.recommended_length);
      mat.final_width = Math.max(mat.final_width, parsed.recommended_width);
      if (!mat._hasExplicitNameThickness && !mat._thicknessFromGeometry && geo.thickness > 0) {
        mat.thickness = geo.thickness;
        mat._thicknessFromGeometry = true;
      }
      
      mat.sheets.push({
        fileName: file.name,
        sourceRelativePath: file.relativePath || '',
        raw_max_x: parsed.raw_max_x,
        raw_max_y: parsed.raw_max_y,
        net_length: parsed.net_length,
        net_width: parsed.net_width,
        final_length: parsed.recommended_length,
        final_width: parsed.recommended_width,
        hasTrim: parsed.hasTrim,
        ...getPrevSheetData(key, file.name, mat.sheets.length)
      });
    } else if (kind === 'hop') {
      const parsed = parseHOP(file.content);
      mat.raw_max_x = Math.max(mat.raw_max_x, parsed.raw_max_x);
      mat.raw_max_y = Math.max(mat.raw_max_y, parsed.raw_max_y);
      mat.final_length = Math.max(mat.final_length, parsed.recommended_length);
      mat.final_width = Math.max(mat.final_width, parsed.recommended_width);
      
      mat.sheets.push({
        fileName: file.name,
        sourceRelativePath: file.relativePath || '',
        raw_max_x: parsed.raw_max_x,
        raw_max_y: parsed.raw_max_y,
        net_length: parsed.net_length,
        net_width: parsed.net_width,
        final_length: parsed.recommended_length,
        final_width: parsed.recommended_width,
        hasTrim: parsed.hasTrim,
        ...getPrevSheetData(key, file.name, mat.sheets.length)
      });
    } else if (kind === 'cpout') {
      const geo = getCachedCPOUTGeometry(file);
      const parsed = finalizeCPOUTResult(geo);
      if (!parsed.valid || !parsed.sheets || parsed.sheets.length === 0) {
        file.isInvalid = true;
        console.warn('Skipping invalid/empty CPOUT file:', fileName);
        return;
      }
      mat.raw_max_x = Math.max(mat.raw_max_x, parsed.raw_max_x);
      mat.raw_max_y = Math.max(mat.raw_max_y, parsed.raw_max_y);
      mat.final_length = Math.max(mat.final_length, parsed.recommended_length);
      mat.final_width = Math.max(mat.final_width, parsed.recommended_width);
      if (!mat._hasExplicitNameThickness && !mat._thicknessFromGeometry && geo.thickness > 0) {
        mat.thickness = geo.thickness;
        mat._thicknessFromGeometry = true;
      }

      parsed.sheets.forEach((ps, s) => {
        const sName = parsed.sheets.length > 1 ? `${file.name} (Sheet ${s + 1}/${parsed.sheets.length})` : file.name;
        mat.sheets.push({
          fileName: sName,
          sourceRelativePath: file.relativePath || '',
          sourceSheetIndex: s,
          raw_max_x: ps.raw_max_x,
          raw_max_y: ps.raw_max_y,
          net_length: ps.net_length,
          net_width: ps.net_width,
          final_length: ps.recommended_length,
          final_width: ps.recommended_width,
          hasTrim: ps.hasTrim,
          ...getPrevSheetData(key, sName, mat.sheets.length)
        });
      });
    } else if (kind === 'pull') {
      const parsed = parsePullSheet(file.content);
      if (parsed && parsed.length > 0) {
        // Find matching spray booth item for layup details
        const sprayBoothItem = parsed.find(item => item.layup_required);
        if (sprayBoothItem) {
          mat.layup_required = 1;
          mat.face_material = sprayBoothItem.stack_composition.face;
          mat.core_substrate = sprayBoothItem.stack_composition.core;
          mat.backer_material = sprayBoothItem.stack_composition.backer;
          
          // Normalize pull sheet dims if no toolpath overrides them
          if (mat.final_length === 0) {
            mat.final_length = sprayBoothItem.dimensions.length_in;
          }
          if (mat.final_width === 0) {
            mat.final_width = sprayBoothItem.dimensions.width_in;
          }
        }
        mat.pullSheetData = parsed;
      }
    }
  });
  
  // Post-process sheets array and prune phantom empty materials
  Object.keys(state.materials).forEach(key => {
    const mat = state.materials[key];
    delete mat._hasExplicitNameThickness;
    delete mat._thicknessFromGeometry;
    const hasCncFiles = mat.files.some(f => {
      if (f.isReintro || f.isInvalid) return false;
      const k = classifyProjectFile(f.name);
      return k === 'mpr' || k === 'hop' || k === 'cpout';
    });
    const hasPullData = mat.pullSheetData && mat.pullSheetData.length > 0;
    
    if (hasPullData) {
      // Primary source of truth for raw nest stock bounds is the CncRun / Pull Sheet manifest
      const sprayBoothItem = mat.pullSheetData.find(item => item.layup_required) || mat.pullSheetData[0];
      if (sprayBoothItem && sprayBoothItem.dimensions) {
        const bWidth = sprayBoothItem.dimensions.width_in || 85.0;
        const bLength = sprayBoothItem.dimensions.length_in || 74.0;
        
        mat.raw_max_x = bWidth;
        mat.raw_max_y = bLength;
        mat.final_length = bWidth;
        mat.final_width = bLength;
        
        // Ensure each sheet references raw stock bounds if unpopulated
        mat.sheets.forEach(sheet => {
          if (!sheet.raw_max_x || sheet.raw_max_x === 0) sheet.raw_max_x = bWidth;
          if (!sheet.raw_max_y || sheet.raw_max_y === 0) sheet.raw_max_y = bLength;
          if (!sheet.final_length || sheet.final_length === 0) sheet.final_length = bWidth;
          if (!sheet.final_width || sheet.final_width === 0) sheet.final_width = bLength;
        });
      }
    }

    if (mat.sheets.length === 0 && !hasCncFiles && !hasPullData) {
      delete state.materials[key];
    } else if (mat.sheets.length === 0 && (hasCncFiles || hasPullData)) {
      if (hasPullData) {
        mat.pullSheetData.forEach((item, index) => {
          mat.sheets.push({
            fileName: item.material_name || `Pull Sheet Nest ${index + 1}`,
            raw_max_x: item.dimensions.width_in || 96.0,
            raw_max_y: item.dimensions.length_in || 48.0,
            net_length: item.dimensions.width_in || 0,
            net_width: item.dimensions.length_in || 0,
            final_length: item.dimensions.width_in || 0,
            final_width: item.dimensions.length_in || 0
          });
        });
      }
    }
  });
}

// Display Scan Results with Collapsible Material Groups
function displayScanResults() {
  const resultsDiv = document.getElementById('scan-results');
  const matList = document.getElementById('detected-materials');
  const fileBody = document.getElementById('discovered-files-body');
  
  if (!resultsDiv || !matList || !fileBody) return;

  resultsDiv.classList.remove('hidden');
  matList.replaceChildren();
  fileBody.replaceChildren();

  const materialNames = Object.keys(state.materials);

  materialNames.forEach((name) => {
    const mat = state.materials[name];
    const safeKey = name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeName = escapeHtml(name);

    // 1. Left List Item (Material Subfolders Identified)
    const li = document.createElement('li');
    li.className = 'material-item clickable-mat-item';
    li.setAttribute('data-material-key', safeKey);
    li.title = 'Click to expand/collapse payload files for this material';
    li.innerHTML = `
      <button type="button" class="material-item-btn" aria-expanded="false">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span class="left-mat-chevron" aria-hidden="true" style="display: inline-flex; transition: transform 0.2s ease; color: var(--text-muted);">
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"></polyline></svg>
          </span>
          <span style="font-weight: 600;">${safeName}</span>
        </div>
        <span class="material-tag">${mat.files.length} file${mat.files.length === 1 ? '' : 's'}</span>
      </button>
    `;

    // Click event for left panel item
    li.addEventListener('click', () => {
      toggleMaterialGroup(safeKey);
    });

    matList.appendChild(li);

    // 2. Right Table Group Header Row
    const headerTr = document.createElement('tr');
    headerTr.className = 'material-group-header-row collapsed';
    headerTr.setAttribute('id', `mat-header-${safeKey}`);
    headerTr.setAttribute('data-material-key', safeKey);
    headerTr.style.cursor = 'pointer';
    headerTr.style.userSelect = 'none';

    headerTr.innerHTML = `
      <td colspan="4" style="padding: 0;">
        <button type="button" class="mat-group-toggle-btn" aria-expanded="false" style="background: none; border: none; color: inherit; font: inherit; width: 100%; min-height: 38px; display: flex; align-items: center; justify-content: space-between; cursor: pointer; text-align: left; padding: 10px 14px;">
          <span style="display: flex; align-items: center; gap: 10px;">
            <span class="chevron-icon" aria-hidden="true" style="display: inline-flex; transition: transform 0.2s ease; color: var(--neu-accent);">
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="9 18 15 12 9 6"></polyline>
              </svg>
            </span>
            <strong style="color: var(--text-primary); font-size: 13px;">${safeName}</strong>
          </span>
          <span style="display: flex; align-items: center; gap: 12px;">
            <span class="badge badge-secondary">${mat.files.length} file${mat.files.length === 1 ? '' : 's'}</span>
            <span class="mat-toggle-hint" style="font-size: 11px; color: var(--text-muted);">Click to expand</span>
          </span>
        </button>
      </td>
    `;

    // Click event for table header row
    headerTr.addEventListener('click', () => {
      toggleMaterialGroup(safeKey);
    });

    fileBody.appendChild(headerTr);

    // 3. Right Table File Rows (Hidden when collapsed by default)
    mat.files.forEach(f => {
      const badgeLabel = getFileTypeBadgeLabel(f.name);
      const safeExt = escapeHtml(badgeLabel);
      const safeFileName = escapeHtml(f.name);
      const tr = document.createElement('tr');
      tr.className = `material-file-row group-files-${safeKey} hidden`;

      const statusBadge = f.isReintro 
        ? `<span class="badge badge-warning">Re-Intro (Excluded)</span>`
        : f.isInvalid
          ? `<span class="badge badge-warning">Skipped (Invalid)</span>`
          : `<span class="status-check"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg> Parsed</span>`;

      tr.innerHTML = `
        <td style="padding-left: 32px; color: var(--text-muted); font-size: 12px;">${safeName}</td>
        <td style="font-weight: 500; font-family: var(--font-mono); font-size: 12px;">${safeFileName}</td>
        <td><span class="badge badge-${safeExt.toLowerCase().replace(/[^a-z0-9_-]/g, '')}">${safeExt}</span></td>
        <td>${statusBadge}</td>
      `;
      fileBody.appendChild(tr);
    });
  });

  updateExpandAllButtonState();
}

// Toggle expansion of a specific material group
function toggleMaterialGroup(safeKey, forceState) {
  const headerTr = document.getElementById(`mat-header-${safeKey}`);
  const fileRows = document.querySelectorAll(`.group-files-${safeKey}`);
  const leftItem = document.querySelector(`.clickable-mat-item[data-material-key="${safeKey}"]`);

  if (!headerTr) return;

  const isCurrentlyCollapsed = headerTr.classList.contains('collapsed');
  const shouldExpand = forceState !== undefined ? forceState : isCurrentlyCollapsed;

  const chevron = headerTr.querySelector('.chevron-icon');
  const headerToggleBtn = headerTr.querySelector('.mat-group-toggle-btn');
  const leftToggleBtn = leftItem ? leftItem.querySelector('.material-item-btn') : null;
  const leftChevron = leftItem ? leftItem.querySelector('.left-mat-chevron') : null;
  const hintText = headerTr.querySelector('.mat-toggle-hint');

  if (shouldExpand) {
    headerTr.classList.remove('collapsed');
    headerTr.classList.add('expanded');
    if (headerToggleBtn) headerToggleBtn.setAttribute('aria-expanded', 'true');
    if (leftToggleBtn) leftToggleBtn.setAttribute('aria-expanded', 'true');
    if (chevron) chevron.style.transform = 'rotate(90deg)';
    if (leftChevron) leftChevron.style.transform = 'rotate(90deg)';
    if (leftItem) {
      leftItem.classList.add('is-expanded');
    }
    if (hintText) hintText.textContent = 'Click to collapse';

    fileRows.forEach(row => row.classList.remove('hidden'));

    // Scroll group into view inside container if triggered from left panel
    if (forceState === undefined) {
      headerTr.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  } else {
    headerTr.classList.remove('expanded');
    headerTr.classList.add('collapsed');
    if (headerToggleBtn) headerToggleBtn.setAttribute('aria-expanded', 'false');
    if (leftToggleBtn) leftToggleBtn.setAttribute('aria-expanded', 'false');
    if (chevron) chevron.style.transform = 'rotate(0deg)';
    if (leftChevron) leftChevron.style.transform = 'rotate(0deg)';
    if (leftItem) {
      leftItem.classList.remove('is-expanded');
    }
    if (hintText) hintText.textContent = 'Click to expand';

    fileRows.forEach(row => row.classList.add('hidden'));
  }

  updateExpandAllButtonState();
}

// Toggle Expand All / Collapse All
function toggleAllMaterialGroups() {
  const allHeaders = document.querySelectorAll('.material-group-header-row');
  if (allHeaders.length === 0) return;

  const anyCollapsed = Array.from(allHeaders).some(h => h.classList.contains('collapsed'));
  const targetState = anyCollapsed;

  allHeaders.forEach(h => {
    const key = h.getAttribute('data-material-key');
    if (key) toggleMaterialGroup(key, targetState);
  });
}

// Update Expand All button label and icon
function updateExpandAllButtonState() {
  const btn = document.getElementById('btn-toggle-all-materials');
  if (!btn) return;

  const allHeaders = document.querySelectorAll('.material-group-header-row');
  if (allHeaders.length === 0) return;

  const anyCollapsed = Array.from(allHeaders).some(h => h.classList.contains('collapsed'));
  btn.setAttribute('aria-expanded', anyCollapsed ? 'false' : 'true');
  if (anyCollapsed) {
    btn.innerHTML = `
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="7 13 12 18 17 13"></polyline><polyline points="7 6 12 11 17 6"></polyline></svg>
      <span>Expand All</span>
    `;
  } else {
    btn.innerHTML = `
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="17 11 12 6 7 11"></polyline><polyline points="17 18 12 13 7 18"></polyline></svg>
      <span>Collapse All</span>
    `;
  }
}

// Strip trailing "(Machine Type)" disambiguator suffix when displaying or editing a material's clean name
function stripMachineSuffix(rawName, machineType) {
  if (!rawName) return '';
  const trimmed = String(rawName).trim();
  if (!machineType) return trimmed;
  const escapedMachine = String(machineType).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return trimmed.replace(new RegExp(`\\s*\\(${escapedMachine}\\)\\s*$`, 'i'), '').trim();
}

// Build Layout / Laminate Routing Wizard Steps
function buildWizard() {
  const stepsContainer = document.getElementById('wizard-steps');
  stepsContainer.replaceChildren();
  
  Object.keys(state.materials).forEach((key, cardIdx) => {
    const mat = state.materials[key];
    if (!mat.key) mat.key = key;

    const cleanMatName = stripMachineSuffix(mat.name || key, mat.machine_type) || (mat.name || key);
    mat.name = cleanMatName;
    
    const card = document.createElement('div');
    card.className = 'wizard-card';
    card.setAttribute('data-material', key);
    
    // Normalize core substrate state
    if (!mat.core_substrate) {
      const uName = cleanMatName.toUpperCase();
      if (uName.includes('BMCP')) mat.core_substrate = 'BMCP';
      else if (uName.includes('WMCP')) mat.core_substrate = 'WMCP';
      else if (uName.includes('SOLID SURFACE') || /\bSS\b/i.test(cleanMatName) || uName.endsWith(' SS') || uName.includes(' SS')) mat.core_substrate = 'Solid Surface';
      else if (uName.includes('PB')) mat.core_substrate = 'PB';
      else if (uName.includes('MDF')) mat.core_substrate = 'MDF';
      else if (uName.includes('PLY') || uName.includes('WOOD')) mat.core_substrate = 'Ply';
      else mat.core_substrate = 'PB';
    }

    // Auto-default Solid Surface to Raw Material (No Layup)
    const isSolidSurface = mat.core_substrate === 'Solid Surface' || mat.core_substrate === 'SS';
    if (isSolidSurface) {
      mat.layup_required = 0;
    }
    
    const isRaw = mat.layup_required === 0;
    const safeName = escapeHtml(cleanMatName);
    const safeMachine = escapeHtml(mat.machine_type);
    const safeFace = escapeHtml(mat.face_material || '');
    const safeBacker = escapeHtml(mat.backer_material || '');
    
    card.innerHTML = `
      <div class="wizard-card-header" style="display: flex; justify-content: space-between; align-items: flex-start;">
        <div class="wizard-card-title">
          <div style="display: flex; align-items: center; gap: 8px;">
            <h4 class="material-card-name">${safeName}</h4>
            <button type="button" class="btn-rename-material" title="Rename material card" aria-label="Rename ${safeName}">
              <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
              </svg>
            </button>
          </div>
          <p>Target Machine: <strong style="color: var(--neu-accent);">${safeMachine}</strong></p>
        </div>
        <button type="button" class="btn-delete-material" title="Delete material card from memory" aria-label="Delete ${safeName}">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            <line x1="10" y1="11" x2="10" y2="17"></line>
            <line x1="14" y1="11" x2="14" y2="17"></line>
          </svg>
        </button>
      </div>
      
      <div class="layup-fields">
        <div class="form-row-grid wizard-card-top-grid">
          <div class="form-group">
            <label for="wiz-${cardIdx}-core">Core Substrate</label>
            <select id="wiz-${cardIdx}-core" class="input-core">
              <option value="PB" ${mat.core_substrate === 'PB' ? 'selected' : ''}>Particle Board (PB)</option>
              <option value="MDF" ${mat.core_substrate === 'MDF' ? 'selected' : ''}>MDF</option>
              <option value="Ply" ${mat.core_substrate === 'Ply' || mat.core_substrate === 'Plywood' ? 'selected' : ''}>Plywood (Ply)</option>
              <option value="BMCP" ${mat.core_substrate === 'BMCP' ? 'selected' : ''}>BMCP (Black MCP)</option>
              <option value="WMCP" ${mat.core_substrate === 'WMCP' ? 'selected' : ''}>WMCP (White MCP)</option>
              <option value="Solid Surface" ${mat.core_substrate === 'Solid Surface' || mat.core_substrate === 'SS' ? 'selected' : ''}>Solid Surface (SS)</option>
            </select>
          </div>
          <div class="form-group">
            <label for="wiz-${cardIdx}-thickness">Thickness (in)</label>
            <input id="wiz-${cardIdx}-thickness" type="number" step="0.001" min="0" class="input-thickness" value="${mat.thickness}">
          </div>
          <div class="form-group">
            <label for="wiz-${cardIdx}-grain">Grain Direction</label>
            <select id="wiz-${cardIdx}-grain" class="input-grain">
              <option value="Horizontal" ${mat.grain_direction === 'Horizontal' ? 'selected' : ''}>Horizontal</option>
              <option value="Vertical" ${mat.grain_direction === 'Vertical' ? 'selected' : ''}>Vertical</option>
              <option value="No Grain" ${mat.grain_direction === 'No Grain' ? 'selected' : ''}>No Grain</option>
            </select>
          </div>
          <div class="form-group checkbox-group" style="padding-bottom: 8px; flex-direction: column; gap: 8px; align-items: flex-start;">
            <label class="checkbox-label" ${isSolidSurface ? 'style="opacity: 0.75; cursor: not-allowed;" title="Solid Surface materials do not require layup"' : ''}>
              <input type="checkbox" class="input-raw-material" ${isRaw ? 'checked' : ''} ${isSolidSurface ? 'disabled' : ''}>
              <span>Raw Material (No Lay-Up)</span>
            </label>
            <label class="checkbox-label">
              <input type="checkbox" class="input-use-whole-sheets" ${mat.use_whole_sheets ? 'checked' : ''}>
              <span>Use Whole Sheets</span>
            </label>
          </div>
        </div>
        
        <div class="form-row-grid">
          <div class="form-group">
            <label for="wiz-${cardIdx}-face">Face Up Veneer/Laminate</label>
            <input id="wiz-${cardIdx}-face" type="text" class="input-face" placeholder="Face Up Veneer/Laminate" value="${safeFace}" ${isRaw || isSolidSurface ? 'disabled' : ''}>
          </div>
          <div class="form-group">
            <label for="wiz-${cardIdx}-backer">Face Down Veneer/Laminate</label>
            <input id="wiz-${cardIdx}-backer" type="text" class="input-backer" placeholder="Face Down Veneer/Laminate" value="${safeBacker}" ${isRaw || isSolidSurface ? 'disabled' : ''}>
          </div>
        </div>
        
        <div class="layup-dimensions-badge" style="flex-direction: column; align-items: stretch; gap: 8px;">
          ${renderCardDimensionsBadge(mat)}
        </div>
      </div>
    `;
    
    // Select elements
    const rawCheckbox = card.querySelector('.input-raw-material');
    const wholeSheetsCheckbox = card.querySelector('.input-use-whole-sheets');
    const faceInput = card.querySelector('.input-face');
    const backerInput = card.querySelector('.input-backer');
    const coreSelect = card.querySelector('.input-core');
    const thicknessInput = card.querySelector('.input-thickness');
    const grainSelect = card.querySelector('.input-grain');
    
    // Add raw checkbox event
    rawCheckbox.addEventListener('change', (e) => {
      if (mat.core_substrate === 'Solid Surface' || mat.core_substrate === 'SS') {
        e.target.checked = true;
        return;
      }
      const isChecked = e.target.checked;
      mat.layup_required = isChecked ? 0 : 1;
      
      if (isChecked) {
        faceInput.disabled = true;
        backerInput.disabled = true;
      } else {
        faceInput.disabled = false;
        backerInput.disabled = false;
      }
      updateDatabasePreview();
      saveSessionCache();
    });

    wholeSheetsCheckbox.addEventListener('change', (e) => {
      mat.use_whole_sheets = e.target.checked ? 1 : 0;
      const badge = card.querySelector('.layup-dimensions-badge');
      if (badge) badge.innerHTML = renderCardDimensionsBadge(mat);
      updateDatabasePreview();
      saveSessionCache();
    });
    
    // Input syncs
    faceInput.addEventListener('input', e => {
      mat.face_material = e.target.value;
      updateDatabasePreview();
      saveSessionCache();
    });
    
    backerInput.addEventListener('input', e => {
      mat.backer_material = e.target.value;
      updateDatabasePreview();
      saveSessionCache();
    });
    
    coreSelect.addEventListener('change', e => {
      mat.core_substrate = e.target.value;
      const isSS = mat.core_substrate === 'Solid Surface' || mat.core_substrate === 'SS';
      if (isSS) {
        mat.layup_required = 0;
        rawCheckbox.checked = true;
        rawCheckbox.disabled = true;
        rawCheckbox.parentElement.style.opacity = '0.75';
        rawCheckbox.parentElement.style.cursor = 'not-allowed';
        rawCheckbox.parentElement.title = 'Solid Surface materials do not require layup';
        faceInput.disabled = true;
        backerInput.disabled = true;
      } else {
        rawCheckbox.disabled = false;
        rawCheckbox.parentElement.style.opacity = '1';
        rawCheckbox.parentElement.style.cursor = 'pointer';
        rawCheckbox.parentElement.title = '';
        if (rawCheckbox.checked) {
          faceInput.disabled = true;
          backerInput.disabled = true;
        } else {
          faceInput.disabled = false;
          backerInput.disabled = false;
        }
      }
      updateDatabasePreview();
      saveSessionCache();
      renderPullSheetReport();
    });

    thicknessInput.addEventListener('input', e => {
      const val = parseFloat(e.target.value);
      mat.thickness = isNaN(val) ? 0 : val;
      updateDatabasePreview();
      saveSessionCache();
    });
    
    grainSelect.addEventListener('change', e => {
      mat.grain_direction = e.target.value;
      updateDatabasePreview();
      saveSessionCache();
    });

    const renameBtn = card.querySelector('.btn-rename-material');
    if (renameBtn) {
      renameBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const newName = prompt(`Rename material "${cleanMatName}":`, cleanMatName);
        if (newName !== null && newName.trim() !== '') {
          const matData = state.materials[key];
          if (!matData) return;

          const trimmedName = stripMachineSuffix(newName.trim(), matData.machine_type) || newName.trim();
          if (trimmedName === cleanMatName) return;

          const newKey = matData.machine_type ? `${trimmedName} (${matData.machine_type})` : trimmedName;
          if (newKey !== key && state.materials[newKey]) {
            showToast('Name Already Exists', `A "${trimmedName}" card for ${matData.machine_type || 'this machine'} already exists.`, 'warning');
            return;
          }

          matData.name = trimmedName;
          matData.key = newKey;
          
          const newThickness = parseThicknessFromName(trimmedName);
          if (newThickness !== 0.75 || matData.thickness === 0.75) {
            matData.thickness = newThickness;
          }

          if (newKey !== key) {
            const orderedMaterials = {};
            Object.keys(state.materials).forEach(k => {
              if (k === key) {
                orderedMaterials[newKey] = matData;
              } else {
                orderedMaterials[k] = state.materials[k];
              }
            });
            state.materials = orderedMaterials;
          }

          displayScanResults();
          buildWizard();
          updateDatabasePreview();
          renderPullSheetReport();
          saveSessionCache();

          showToast('Material Renamed', `Renamed "${cleanMatName}" to "${trimmedName}".`, 'success');
        }
      });
    }

    const deleteBtn = card.querySelector('.btn-delete-material');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const confirmed = await showConfirmDialog({
          title: 'Delete Material Card?',
          message: `Remove "${cleanMatName}" from memory and pull sheet listings?`,
          confirmLabel: 'Delete Material',
          variant: 'danger'
        });
        if (confirmed) {
          delete state.materials[key];
          displayScanResults();
          buildWizard();
          updateDatabasePreview();
          renderPullSheetReport();
          saveSessionCache();
          showToast('Material Deleted', `"${cleanMatName}" removed from project memory.`, 'info');
        }
      });
    }

    card.addEventListener('click', (e) => {
      const editBtn = e.target.closest('.btn-edit-sheet-size');
      if (editBtn) {
        e.stopPropagation();
        const sheetIdx = parseInt(editBtn.dataset.sheetIdx, 10);
        const sheet = mat.sheets[sheetIdx];
        if (!sheet) return;

        const { finX: currentFinX, finY: currentFinY } = resolveSheetDimensions(sheet, mat);

        const promptVal = prompt(`Enter manual sheet dimensions for Sheet ${sheetIdx + 1} in inches (Width x Length, e.g. 61.0 x 121.0):`, `${currentFinX.toFixed(1)} x ${currentFinY.toFixed(1)}`);
        if (promptVal !== null) {
          const matches = promptVal.match(/[-+]?[0-9]*\.?[0-9]+/g);
          if (matches && matches.length >= 2) {
            const newX = parseFloat(matches[0]);
            const newY = parseFloat(matches[1]);
            if (!isNaN(newX) && !isNaN(newY) && newX > 0 && newY > 0) {
              sheet.is_modified = true;
              sheet.manual_final_length = newX;
              sheet.manual_final_width = newY;

              const badge = card.querySelector('.layup-dimensions-badge');
              if (badge) badge.innerHTML = renderCardDimensionsBadge(mat);

              updateDatabasePreview();
              renderPullSheetReport();
              saveSessionCache();
              showToast('Sheet Size Updated', `Sheet ${sheetIdx + 1} size set to ${newX.toFixed(1)}" x ${newY.toFixed(1)}".`, 'success');
            } else {
              showToast('Invalid Dimensions', 'Dimensions must be positive numbers.', 'warning');
            }
          } else {
            showToast('Invalid Format', 'Please enter dimensions as Width x Length (e.g. 61.0 x 121.0).', 'warning');
          }
        }
        return;
      }

      const resetBtn = e.target.closest('.btn-reset-sheet-size');
      if (resetBtn) {
        e.stopPropagation();
        const sheetIdx = parseInt(resetBtn.dataset.sheetIdx, 10);
        const sheet = mat.sheets[sheetIdx];
        if (!sheet) return;

        delete sheet.is_modified;
        delete sheet.manual_final_length;
        delete sheet.manual_final_width;

        const badge = card.querySelector('.layup-dimensions-badge');
        if (badge) badge.innerHTML = renderCardDimensionsBadge(mat);

        updateDatabasePreview();
        renderPullSheetReport();
        saveSessionCache();
        showToast('Sheet Size Reverted', `Sheet ${sheetIdx + 1} reverted to automated sizing.`, 'info');
        return;
      }

      const previewBtn = e.target.closest('.btn-preview-sheet');
      if (previewBtn) {
        e.stopPropagation();
        const sheetIdx = parseInt(previewBtn.dataset.sheetIdx, 10);
        openSheetPreviewModal(mat.key, sheetIdx);
        return;
      }

      const layupBtn = e.target.closest('.btn-custom-layup');
      if (layupBtn) {
        e.stopPropagation();
        const sheetIdx = parseInt(layupBtn.dataset.sheetIdx, 10);
        openLayupWizard(mat.key, sheetIdx);
        return;
      }
    });
    
    stepsContainer.appendChild(card);
  });
}

// Helper to resolve effective dimensions for a sheet, taking into account manual overrides, whole sheet mode, toolpath bounding, and raw stock ceilings
function resolveSheetDimensions(sheet, mat) {
  const isWhole = mat ? (mat.use_whole_sheets === 1 || mat.use_whole_sheets === true) : false;
  const rawX = (sheet && sheet.raw_max_x) || (mat && mat.raw_max_x) || 96.0;
  const rawY = (sheet && sheet.raw_max_y) || (mat && mat.raw_max_y) || 48.0;

  const calcFinX = (sheet && sheet.net_length !== undefined) ? calculateFinalDimension(sheet.net_length, rawX) : 0;
  const calcFinY = (sheet && sheet.net_width !== undefined) ? calculateFinalDimension(sheet.net_width, rawY) : 0;

  let finX = rawX;
  let finY = rawY;
  let tagText = '';

  if (sheet && sheet.is_modified) {
    finX = sheet.manual_final_length !== undefined ? sheet.manual_final_length : (sheet.final_length || rawX);
    finY = sheet.manual_final_width !== undefined ? sheet.manual_final_width : (sheet.final_width || rawY);
    tagText = '(Modified)';
  } else if (isWhole) {
    finX = rawX;
    finY = rawY;
    tagText = '(Whole Sheet)';
  } else if (sheet) {
    finX = (sheet.final_length && sheet.final_length < rawX) ? sheet.final_length : (calcFinX > 0 ? calcFinX : rawX);
    finY = (sheet.final_width && sheet.final_width < rawY) ? sheet.final_width : (calcFinY > 0 ? calcFinY : rawY);
    tagText = '';
  }

  return {
    rawX,
    rawY,
    calcFinX,
    calcFinY,
    finX,
    finY,
    finalLength: finX,
    finalWidth: finY,
    fLen: finX,
    fWid: finY,
    tagText,
    isWhole
  };
}
if (typeof window !== 'undefined') {
  window.resolveSheetDimensions = resolveSheetDimensions;
}

// Helper to render wizard card dimensions badge
function renderCardDimensionsBadge(mat) {
  return `
    <div style="display: flex; justify-content: space-between; border-bottom: 1px dashed var(--border-color); padding-bottom: 8px; margin-bottom: 4px;">
      <span>Sheet Quantity:</span>
      <strong>${mat.sheets.length} sheet${mat.sheets.length > 1 ? 's' : ''}</strong>
    </div>
    ${mat.sheets.map((sheet, idx) => {
      const { rawX, rawY, finX, finY, tagText } = resolveSheetDimensions(sheet, mat);

      const trimStatusHtml = (sheet.hasTrim !== false)
        ? `<span style="margin-left: 8px; font-size: 11px; opacity: 0.9;">Trim? <span style="color: var(--success); font-weight: bold; font-size: 13px;">✓</span></span>`
        : `<span style="margin-left: 8px; font-size: 11px; opacity: 0.9;">Trim? <span style="color: var(--danger); font-weight: bold; font-size: 13px;">✕</span></span>`;

      const safeMatKey = escapeHtml(mat.key);
      const safeFileName = escapeHtml(sheet.fileName || 'Nest');
      const safeTagText = tagText ? escapeHtml(tagText) : '';

      const actionBtnHtml = sheet.is_modified
        ? `<button type="button" class="btn-reset-sheet-size" data-mat-key="${safeMatKey}" data-sheet-idx="${idx}" title="Revert to automated sizing" aria-label="Revert sheet ${idx + 1} to automated sizing">✕</button>`
        : `<button type="button" class="btn-edit-sheet-size" data-mat-key="${safeMatKey}" data-sheet-idx="${idx}" title="Manually edit sheet size" aria-label="Edit sheet ${idx + 1} size">
             <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
               <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
               <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
             </svg>
           </button>`;

      const hasPreviewSource = hasSheetPreviewGeometry(mat, sheet);
      const previewBtnHtml = hasPreviewSource
        ? `<button type="button" class="btn-preview-sheet" data-mat-key="${safeMatKey}" data-sheet-idx="${idx}" title="Preview nested sheet layout" aria-label="Preview sheet ${idx + 1} layout">
             <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
               <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
               <circle cx="12" cy="12" r="3"></circle>
             </svg>
           </button>`
        : '';

      const hasCustom = !!sheet.custom_layup;
      const customLayupBtnHtml = `
        <button type="button" class="btn-custom-layup ${hasCustom ? 'has-custom' : ''}" data-mat-key="${safeMatKey}" data-sheet-idx="${idx}" title="${hasCustom ? 'Edit Custom Lay-Up Diagram' : 'Open Custom Lay-Up Wizard'}" aria-label="${hasCustom ? 'Edit custom lay-up diagram' : 'Open custom lay-up wizard'} for sheet ${idx + 1}">
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
            <line x1="12" y1="3" x2="12" y2="21" stroke-dasharray="3 3"></line>
          </svg>
          <span>${hasCustom ? 'Custom Lay-Up ✓' : 'Custom Lay-Up'}</span>
        </button>
      `;

      return `
        <div class="sheet-dimension-item" style="display: flex; justify-content: space-between; font-size: 12px; color: var(--text-secondary); align-items: center;">
          <span>Sheet ${idx + 1} (${safeFileName}): ${trimStatusHtml}</span>
          <span>Raw: <strong>${rawX.toFixed(1)}" x ${rawY.toFixed(1)}"</strong> | Final: <strong>${finX.toFixed(1)}" x ${finY.toFixed(1)}"${safeTagText ? ' ' + safeTagText : ''}</strong>${actionBtnHtml}${previewBtnHtml}${customLayupBtnHtml}</span>
        </div>
      `;
    }).join('')}
  `;
}

// Helper to get consolidated material summary rows (consolidates identical sheet parameters and calculates quantity)
function getConsolidatedMaterialRows() {
  const rows = [];
  if (!state.materials) return rows;
  
  Object.keys(state.materials).forEach(key => {
    const mat = state.materials[key];
    const isLayUp = mat.layup_required === 1;
    const isWholeSheets = mat.use_whole_sheets === 1 || mat.use_whole_sheets === true;
    const groupMap = {};
    
    const sheetsList = (mat.sheets && mat.sheets.length > 0) ? mat.sheets : [{
      fileName: 'Default Sheet',
      raw_max_x: mat.raw_max_x || 96.0,
      raw_max_y: mat.raw_max_y || 48.0,
      net_length: mat.final_length || 0,
      net_width: mat.final_width || 0,
      final_length: mat.final_length || 0,
      final_width: mat.final_width || 0
    }];
    
    sheetsList.forEach(s => {
      const { rawX: rx, rawY: ry, fLen, fWid } = resolveSheetDimensions(s, mat);

      const thick = mat.thickness !== undefined ? mat.thickness : 0.75;
      const grain = mat.grain_direction || 'Horizontal';
      const faceMat = isLayUp ? (mat.face_material || '') : '';
      const backerMat = isLayUp ? (mat.backer_material || '') : '';
      const coreMat = mat.core_substrate || '';
      const customSig = s.custom_layup ? JSON.stringify(s.custom_layup) : '';
      
      const sig = `${mat.name}|${mat.machine_type}|${mat.layup_required}|${faceMat}|${coreMat}|${backerMat}|${thick}|${grain}|${fLen}|${fWid}|${rx}|${ry}|${isWholeSheets ? 1 : 0}|${customSig}`;
      
      if (!groupMap[sig]) {
        groupMap[sig] = {
          material_name: mat.name,
          machine_type: mat.machine_type,
          quantity: 0,
          layup_required: mat.layup_required,
          faceUp_matl: faceMat,
          core_substrate: coreMat,
          faceDown_matl: backerMat,
          thickness: thick,
          grain_direction: grain,
          final_length: fLen,
          final_width: fWid,
          raw_max_x: rx,
          raw_max_y: ry,
          use_whole_sheets: isWholeSheets ? 1 : 0,
          custom_layup: s.custom_layup || null,
          fileName: s.fileName || ''
        };
      }
      groupMap[sig].quantity += 1;
    });
    
    Object.values(groupMap).forEach(r => rows.push(r));
  });
  
  return rows;
}

// Update Database Preview Tables
function updateDatabasePreview() {
  const metaRows = document.getElementById('db-metadata-rows');
  const summaryRows = document.getElementById('db-summary-rows');
  if (!metaRows || !summaryRows) return;
  
  metaRows.innerHTML = `
    <tr>
      <td class="mono-cell">${state.metadata.jobNumber ? escapeHtml(state.metadata.jobNumber) : '<span class="text-muted">None</span>'}</td>
      <td>${state.metadata.client ? escapeHtml(state.metadata.client) : '<span class="text-muted">None</span>'}</td>
      <td>${state.metadata.projectName ? escapeHtml(state.metadata.projectName) : '<span class="text-muted">None</span>'}</td>
      <td class="mono-cell">${state.metadata.dateProcessed ? escapeHtml(state.metadata.dateProcessed) : '<span class="text-muted">None</span>'}</td>
      <td>${state.metadata.operatorName ? escapeHtml(state.metadata.operatorName) : '<span class="text-muted">None</span>'}</td>
    </tr>
  `;
  
  summaryRows.replaceChildren();
  const rows = getConsolidatedMaterialRows();
  rows.forEach(row => {
    const tr = document.createElement('tr');
    const isLayUp = row.layup_required === 1;
    const isWhole = row.use_whole_sheets === 1 || row.use_whole_sheets === true;
    const hasCustomLayup = !!row.custom_layup;
    const customLayupTooltip = hasCustomLayup ? (typeof row.custom_layup === 'string' ? row.custom_layup : JSON.stringify(row.custom_layup)) : '';
    
    tr.innerHTML = `
      <td><strong>${escapeHtml(row.material_name)}</strong></td>
      <td>${escapeHtml(row.machine_type)}</td>
      <td class="mono-cell"><span class="badge badge-qty">${row.quantity}</span></td>
      <td><span class="badge ${isLayUp ? 'badge-true' : 'badge-false'}">${isLayUp ? 'TRUE' : 'FALSE'}</span></td>
      <td>${isLayUp ? (row.faceUp_matl ? escapeHtml(row.faceUp_matl) : '<em>empty</em>') : '<span class="text-muted">NULL</span>'}</td>
      <td>${row.core_substrate ? escapeHtml(row.core_substrate) : '<em>empty</em>'}</td>
      <td>${isLayUp ? (row.faceDown_matl ? escapeHtml(row.faceDown_matl) : '<em>empty</em>') : '<span class="text-muted">NULL</span>'}</td>
      <td class="mono-cell">${row.thickness.toFixed(3)}"</td>
      <td>${escapeHtml(row.grain_direction)}</td>
      <td class="mono-cell">${row.final_length.toFixed(2)}</td>
      <td class="mono-cell">${row.final_width.toFixed(2)}</td>
      <td class="mono-cell">${row.raw_max_x.toFixed(2)}</td>
      <td class="mono-cell">${row.raw_max_y.toFixed(2)}</td>
      <td><span class="badge ${isWhole ? 'badge-info-pill' : 'badge-false'}">${isWhole ? 'TRUE' : 'FALSE'}</span></td>
      <td>${hasCustomLayup ? `<span class="badge badge-custom-pill" title="${escapeHtml(customLayupTooltip)}">Custom ✓</span>` : '<span class="text-muted">NULL</span>'}</td>
      <td>${row.fileName ? `<span class="mono-cell" style="font-size: 11px;">${escapeHtml(row.fileName)}</span>` : '<span class="text-muted">NULL</span>'}</td>
    `;
    summaryRows.appendChild(tr);
  });
}

// Compile SQLite DB file using SQL.js WASM and push to server
async function handleExportSqlite() {
  if (!state.SQL) {
    showToast('SQLite Compile Error', 'SQL.js engine is not ready.', 'error');
    return;
  }
  
  if (!state.metadata.jobNumber) {
    showToast('Validation Error', 'Job Number is required.', 'warning');
    return;
  }
  
  const exportBtn = document.getElementById('btn-export-sqlite');
  if (exportBtn) {
    exportBtn.disabled = true;
    exportBtn.textContent = 'Writing Database file...';
  }

  try {
    const db = new state.SQL.Database();
    
    // Create Table 1
    db.run(`
      CREATE TABLE project_metadata (
        job_number TEXT PRIMARY KEY,
        client TEXT,
        project_name TEXT,
        date_processed TEXT,
        operator_name TEXT
      );
    `);
    
    // Create Table 2
    db.run(`
      CREATE TABLE material_summary (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        material_name TEXT,
        machine_type TEXT,
        quantity INTEGER,
        layup_required INTEGER,
        faceUp_matl TEXT,
        core_substrate TEXT,
        faceDown_matl TEXT,
        thickness REAL,
        grain_direction TEXT,
        final_length REAL,
        final_width REAL,
        raw_max_x REAL,
        raw_max_y REAL,
        use_whole_sheets INTEGER,
        custom_layup TEXT,
        file_name TEXT
      );
    `);
    
    // Insert Table 1 Row
    const insertMeta = db.prepare(`
      INSERT INTO project_metadata (job_number, client, project_name, date_processed, operator_name)
      VALUES (?, ?, ?, ?, ?);
    `);
    insertMeta.run([
      state.metadata.jobNumber,
      state.metadata.client || '',
      state.metadata.projectName || '',
      state.metadata.dateProcessed || '',
      state.metadata.operatorName || ''
    ]);
    insertMeta.free();
    
    // Insert Table 2 Rows
    const insertMat = db.prepare(`
      INSERT INTO material_summary (
        material_name, machine_type, quantity, layup_required, faceUp_matl, core_substrate, faceDown_matl,
        thickness, grain_direction, final_length, final_width, raw_max_x, raw_max_y,
        use_whole_sheets, custom_layup, file_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);
    
    const summaryRows = getConsolidatedMaterialRows();
    summaryRows.forEach(r => {
      insertMat.run([
        r.material_name,
        r.machine_type,
        r.quantity,
        r.layup_required,
        r.faceUp_matl || null,
        r.core_substrate || null,
        r.faceDown_matl || null,
        r.thickness,
        r.grain_direction,
        r.final_length,
        r.final_width,
        r.raw_max_x,
        r.raw_max_y,
        r.use_whole_sheets ? 1 : 0,
        r.custom_layup ? (typeof r.custom_layup === 'string' ? r.custom_layup : JSON.stringify(r.custom_layup)) : null,
        r.fileName || null
      ]);
    });
    insertMat.free();
    
    // Export database binary array
    const binaryArray = db.export();
    
    if (state.directoryHandle) {
      // Ensure write permission (important if folder was dragged & dropped)
      if (typeof state.directoryHandle.requestPermission === 'function') {
        const perm = await state.directoryHandle.requestPermission({ mode: 'readwrite' });
        if (perm !== 'granted') {
          throw new Error('Write permission denied for selected directory.');
        }
      }
      // Write database directly to local folder via File System Access API
      const fileHandle = await state.directoryHandle.getFileHandle('project_data.db', { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(binaryArray);
      await writable.close();
      
      showToast('Database Written', 'project_data.db successfully written directly to directory.', 'success');
    } else if (isServerConnected) {
      // Convert Uint8Array to base64 to send via companion server JSON
      const base64Data = uint8ArrayToBase64(binaryArray);
      
      const res = await fetch(`${companionApiBase}/api/save-database`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPath: state.pastedPath,
          dbBase64: base64Data
        })
      });
      
      if (res.ok) {
        showToast('Database Written', 'project_data.db successfully written to directory.', 'success');
      } else {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'Write failed');
      }
    } else {
      // Standalone browser download fallback
      const blob = new Blob([binaryArray], { type: 'application/x-sqlite3' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'project_data.db';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 200);
      showToast('Database Downloaded', 'project_data.db downloaded to your computer.', 'success');
    }
    
    return { success: true, binaryArray, rowCount: summaryRows.length, db };
  } catch (e) {
    showToast('Database Write Failed', e.message || 'Check permissions or directory path.', 'error');
    throw e;
  } finally {
    if (exportBtn) {
      exportBtn.disabled = false;
      exportBtn.innerHTML = `
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>
        Write project_data.db to target directory
      `;
    }
  }
}
if (typeof window !== 'undefined') {
  window.handleExportSqlite = handleExportSqlite;
  window.updateDatabasePreview = updateDatabasePreview;
  window.getConsolidatedMaterialRows = getConsolidatedMaterialRows;
}

// Convert Uint8Array to base64 string
function uint8ArrayToBase64(arr) {
  let binary = '';
  const len = arr.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return window.btoa(binary);
}

// Helper to calculate final part dimension with shop clearance, rounding, and offcut rules
function calculateFinalDimension(netDim, rawMaxDim) {
  if (netDim <= 0) return 0;
  
  const overcutVal = state.settings ? state.settings.overcutOverage : 2.0;
  const offcutVal = state.settings ? state.settings.minOffcutDim : 6.0;
  
  // Calculate size with shop clearance added
  let recommended = netDim + overcutVal;
  
  // Always round up to nearest inch if not exactly .00
  const decimal = recommended % 1;
  if (decimal > 0.001) {
    recommended = Math.ceil(recommended);
  } else {
    recommended = Math.round(recommended);
  }
  
  // If within minOffcutDim of overall sheet dims, use full sheet size (no offcut)
  if (rawMaxDim - recommended <= offcutVal) {
    recommended = rawMaxDim;
  }
  
  // Enforce raw material limits as absolute ceilings
  if (recommended > rawMaxDim) {
    recommended = rawMaxDim;
  }
  
  return recommended;
}

// ==========================================
// Parsing Logic Implementation
// ==========================================

// Homag / Weeke Router (*.mpr) Parser
function finalizeMPRResult(geo) {
  return {
    raw_max_x: geo.raw_max_x, // Board Width (Dimension 1)
    raw_max_y: geo.raw_max_y, // Board Length (Dimension 2)
    net_length: geo.net_length, // UI maps this to calcFinX (Width)
    net_width: geo.net_width,  // UI maps this to calcFinY (Length)
    recommended_length: calculateFinalDimension(geo.net_length, geo.raw_max_x), // UI maps this to finX (Width)
    recommended_width: calculateFinalDimension(geo.net_width, geo.raw_max_y),  // UI maps this to finY (Length)
    hasTrim: geo.hasTrim
  };
}

function parseMPR(content) {
  return finalizeMPRResult(parseMPRGeometry(content));
}
if (typeof window !== 'undefined') {
  window.parseMPR = parseMPR;
  window.parseMPRGeometry = parseMPRGeometry;
}

// Holzher Dynestic Router (*.hop) Parser
function parseHOP(content) {
  let raw_max_y = 0; // Length (DX)
  let raw_max_x = 0; // Width (DY)
  const xCoords = []; // Length axis
  const yCoords = []; // Width axis
  
  const lines = content.split(/\r?\n/);
  
  let isAfterStart = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    
    // Extract sheet dimensions (DX = Length, DY = Width) inside VARS
    const matchDX = line.match(/\bDX\s*:=\s*([\d.-]+)/i);
    const matchDY = line.match(/\bDY\s*:=\s*([\d.-]+)/i);
    if (matchDX) raw_max_y = parseFloat(matchDX[1]); // Board Length
    if (matchDY) raw_max_x = parseFloat(matchDY[1]); // Board Width
    
    if (line === 'START') {
      isAfterStart = true;
      continue;
    }
    
    // Scan geometry coordinates after START
    if (isAfterStart) {
      const matchGeo = line.match(/^(DRILLING|SP|G01|G02R)\s*\(\s*([\d.-]+)\s*,\s*([\d.-]+)/i);
      if (matchGeo) {
        xCoords.push(parseFloat(matchGeo[2]));
        yCoords.push(parseFloat(matchGeo[3]));
      }
    }
  }
  
  // Filter out off-board lead-in / lead-out / trimming pass coordinates (< 0 or > raw_max)
  const validX = xCoords.filter(x => x >= -0.001 && (raw_max_y === 0 || x <= raw_max_y + 0.001));
  const validY = yCoords.filter(y => y >= -0.001 && (raw_max_x === 0 || y <= raw_max_x + 0.001));
  
  const net_x = validX.length > 0 ? Math.max(...validX) - Math.min(...validX) : 0; // Along Length
  const net_y = validY.length > 0 ? Math.max(...validY) - Math.min(...validY) : 0; // Along Width
  
  const minX = validX.length > 0 ? Math.min(...validX) : 0;
  const maxX = validX.length > 0 ? Math.max(...validX) : 0;
  const minY = validY.length > 0 ? Math.min(...validY) : 0;
  const maxY = validY.length > 0 ? Math.max(...validY) : 0;
  
  const recWidth = calculateFinalDimension(net_y, raw_max_x); // Final cropped Width
  const recLength = calculateFinalDimension(net_x, raw_max_y); // Final cropped Length
  
  // Ensure space from cut parts to all 4 edges of raw board is > 0"
  const hasTrim = validX.length > 0 && validY.length > 0 &&
                  minX > 0.01 && minY > 0.01 &&
                  (raw_max_y - maxX) > 0.01 && (raw_max_x - maxY) > 0.01;
  
  return {
    raw_max_x, // Board Width (Dimension 1)
    raw_max_y, // Board Length (Dimension 2)
    net_length: net_y, // UI maps this to calcFinX (Width)
    net_width: net_x,  // UI maps this to calcFinY (Length)
    recommended_length: recWidth, // UI maps this to finX (Width)
    recommended_width: recLength,  // UI maps this to finY (Length)
    hasTrim
  };
}

// Holzher Beam Saw (*.cpout / cpout.NNN / *.cpl) Parser
function finalizeCPOUTResult(geo) {
  if (!geo || !geo.valid) {
    return {
      valid: false,
      raw_max_x: 0,
      raw_max_y: 0,
      net_length: 0,
      net_width: 0,
      recommended_length: 0,
      recommended_width: 0,
      sheet_count: 0,
      hasTrim: false,
      sheets: []
    };
  }

  const finalizedSheets = (geo.sheets || []).map((s) => ({
    raw_max_x: s.raw_max_x,
    raw_max_y: s.raw_max_y,
    net_length: s.net_length, // maps to raw_max_x (Board Width)
    net_width: s.net_width,   // maps to raw_max_y (Board Length)
    recommended_length: calculateFinalDimension(s.net_length, s.raw_max_x),
    recommended_width: calculateFinalDimension(s.net_width, s.raw_max_y),
    hasTrim: s.hasTrim
  }));

  const maxRecWidth = finalizedSheets.length > 0
    ? Math.max(...finalizedSheets.map((s) => s.recommended_length))
    : geo.raw_max_x;
  const maxRecLength = finalizedSheets.length > 0
    ? Math.max(...finalizedSheets.map((s) => s.recommended_width))
    : geo.raw_max_y;

  return {
    valid: finalizedSheets.length > 0 && geo.raw_max_x > 0 && geo.raw_max_y > 0,
    raw_max_x: geo.raw_max_x,
    raw_max_y: geo.raw_max_y,
    net_length: geo.net_length,
    net_width: geo.net_width,
    recommended_length: maxRecWidth,
    recommended_width: maxRecLength,
    sheet_count: finalizedSheets.length,
    hasTrim: geo.hasTrim,
    sheets: finalizedSheets
  };
}

function parseCPOUT(content) {
  return finalizeCPOUTResult(parseCPOUTGeometry(content));
}
if (typeof window !== 'undefined') {
  window.parseCPOUT = parseCPOUT;
  window.parseCPOUTGeometry = parseCPOUTGeometry;
  window.isBeamsawFilename = isBeamsawFilename;
}

// Pull Sheet Parser (handles both specification stack block format and CNC Run CSV format)
function parsePullSheet(content) {
  const items = [];
  const lines = content.split(/\r?\n/);
  
  // 1. Check if it's a CNC Run CSV file
  const isCncRun = lines.some(l => l.trim().startsWith('^Job'));
  
  if (isCncRun) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith('^')) continue;
      
      const parts = line.split(',');
      if (parts.length >= 6) {
        const fileName = parts[0].trim();
        
        // Ignore re-introduced individual parts starting with lowercase 'r' (e.g. rF6f0010)
        const isReintroPart = fileName.length > 0 && fileName.charAt(0) === 'r';
        if (isReintroPart) continue;

        const sheetTitle = parts[1].trim();
        const rawVal1 = parseFloat(parts[2]);
        const rawVal2 = parseFloat(parts[3]);
        const rawThick = parseFloat(parts[4]);
        
        // parts[2] is Board Width, parts[3] is Board Length
        const boardWidth = rawVal1 > 150 ? rawVal1 / 25.4 : rawVal1;
        const boardLength = rawVal2 > 150 ? rawVal2 / 25.4 : rawVal2;
        const thickness = rawThick > 10 ? rawThick / 25.4 : rawThick;
        const materialName = parts[5].trim();
        const layupRequired = parts[10] ? parseInt(parts[10].trim()) : 0;
        
        let face = materialName;
        let core = '';
        let backer = '';
        
        if (layupRequired === 1) {
          core = 'PB'; // Default substrate core
          if (materialName.includes('-')) {
            const matParts = materialName.split('-');
            // CNC Face Up (first part) is Back Veneer/Laminate
            backer = matParts[0].replace(/^[\d/.-]+\s+/, '').trim(); // Remove leading thickness
            // CNC Face Down (second part) is Face Veneer/Laminate
            face = matParts[1].replace(/\(.*?\)/, '').trim(); // Remove trailing parens
          } else if (materialName.toUpperCase().includes('2S')) {
            // E.g. "3/4 2S HPL (0.81250)" -> face and backer are the same (HPL)
            const cleanedMat = materialName.replace(/^[\d/.-]+\s+2S\s+/i, '').replace(/\(.*?\)/, '').trim();
            face = cleanedMat;
            backer = cleanedMat;
          } else {
            const cleanedMat = materialName.replace(/^[\d/.-]+\s+/, '').replace(/\(.*?\)/, '').trim();
            face = cleanedMat;
            backer = cleanedMat;
          }
        }
        
        const isBeamSaw = fileName.toUpperCase().startsWith('RY');
        const isHolzherCnc = fileName.toUpperCase().startsWith('RF');
        const dest = isBeamSaw ? 'Holzher Beam Saw' : (isHolzherCnc ? 'Holzher CNC' : 'Homag');
        
        items.push({
          routing_destination: dest,
          layup_required: layupRequired === 1,
          quantity: 1,
          dimensions: {
            nominal: `${Math.round(boardWidth)}x${Math.round(boardLength)}`,
            width_in: boardWidth,
            length_in: boardLength
          },
          stack_composition: {
            face: face,
            core: core,
            backer: backer
          },
          material_name: materialName
        });
      }
    }
    return items;
  }
  
  // 2. Otherwise, fall back to theoretical Spray Booth stack block format
  let currentDestination = 'Homag';
  let currentLayup = false;
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    
    // Check routing category header
    if (line.includes('Spray Booth --> then Homag')) {
      currentDestination = 'Homag';
      currentLayup = true;
      continue;
    } else if (line.includes('Spray Booth --> then Beam Saw')) {
      currentDestination = 'Holzher Beam Saw';
      currentLayup = true;
      continue;
    } else if (line.includes('Homag') && !line.includes('Spray Booth')) {
      currentDestination = 'Homag';
      currentLayup = false;
      continue;
    } else if (line.includes('Beam Saw') && !line.includes('Spray Booth')) {
      currentDestination = 'Holzher Beam Saw';
      currentLayup = false;
      continue;
    }
    
    // Match Spray Booth stack configuration (3 lines contiguous)
    // Line 1: Quantity and Face Material
    const matchLine1 = line.match(/^\s*(?:\((\d+)\)|(\d+))\s+(.+)$/);
    if (currentLayup && matchLine1) {
      const qty = parseInt(matchLine1[1] || matchLine1[2]);
      const face = matchLine1[3].trim();
      
      // Look at next lines
      const line2 = lines[i + 1] ? lines[i + 1].trim() : '';
      const line3 = lines[i + 2] ? lines[i + 2].trim() : '';
      
      // Line 2: Core substrate and thickness/dimensions
      const matchLine2 = line2.match(/^([a-zA-Z0-9-/]+)\s+([\d/.-]+"?)\s*\(([^)]+)\)/);
      if (matchLine2) {
        const core = matchLine2[1].trim();
        const thickness = matchLine2[2].trim();
        const rawDims = matchLine2[3].trim();
        const backer = line3.trim();
        
        // Convert dimensions
        const dims = normalizeDimensions(rawDims);
        
        items.push({
          routing_destination: currentDestination,
          layup_required: true,
          quantity: qty,
          dimensions: {
            nominal: rawDims,
            length_in: dims.length,
            width_in: dims.width
          },
          stack_composition: {
            face: face,
            core: core,
            backer: backer
          }
        });
        
        i += 2; // Jump forward
        continue;
      }
    }
    
    // Match Category A Direct-to-Machine standard items
    // (Qty) Thickness Material Type (Dimensions)
    // E.g. (4) 3/4" Plywood (5x10)
    const matchDirect = line.match(/^\s*(?:\((\d+)\)|(\d+))\s+([\d/.-]+"?)\s+(.*?)\s+\(([^)]+)\)$/);
    if (!currentLayup && matchDirect) {
      const qty = parseInt(matchDirect[1] || matchDirect[2]);
      const thickness = matchDirect[3].trim();
      const materialType = matchDirect[4].trim();
      const rawDims = matchDirect[5].trim();
      
      const dims = normalizeDimensions(rawDims);
      
      items.push({
        routing_destination: currentDestination,
        layup_required: false,
        quantity: qty,
        dimensions: {
          nominal: rawDims,
          length_in: dims.length,
          width_in: dims.width
        },
        stack_composition: {
          face: materialType,
          core: '',
          backer: ''
        }
      });
    }
  }
  
  return items;
}

// Convert pull sheet sizes (nominal feet or explicit inches)
function normalizeDimensions(dimStr) {
  let length = 0;
  let width = 0;
  
  // Clean quotes/spaces
  const cleanStr = dimStr.replace(/"/g, '').trim();
  const parts = cleanStr.split(/[xX]/);
  
  if (parts.length === 2) {
    const val1 = parseFloat(parts[0]);
    const val2 = parseFloat(parts[1]);
    
    // Check if foot dimensions (e.g. 5x10, 4x8)
    if (val1 <= 12 && val2 <= 12) {
      if (val1 === 5 && val2 === 10) {
        length = 121.0;
        width = 61.0;
      } else if (val1 === 4 && val2 === 8) {
        length = 96.0;
        width = 48.0;
      } else {
        // General foot-to-inch multiplier
        length = Math.max(val1, val2) * 12.0;
        width = Math.min(val1, val2) * 12.0;
      }
    } else {
      // Custom inch boundaries (e.g. 46x79 or 50x37)
      length = Math.max(val1, val2);
      width = Math.min(val1, val2);
    }
  }
  
  return { length, width };
}

// Toast Notification System (Ecosystem Floating Card + SVG Status Icon)
function showToast(title, message, type = 'success') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const iconMap = {
    success: '<svg aria-hidden="true" class="toast-icon" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>',
    error: '<svg aria-hidden="true" class="toast-icon" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>',
    warning: '<svg aria-hidden="true" class="toast-icon" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>',
    info: '<svg aria-hidden="true" class="toast-icon" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>',
  };
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.innerHTML = `
    ${iconMap[type] || iconMap.info}
    <div class="toast-content">
      <h5>${escapeHtml(title)}</h5>
      <p>${escapeHtml(message)}</p>
    </div>
    <button type="button" class="toast-close" aria-label="Dismiss notification">&times;</button>
  `;
  container.appendChild(toast);

  let dismissTimer = null;
  let fadeTimer = null;
  let isPaused = false;

  const dismissToast = () => {
    clearTimeout(dismissTimer);
    clearTimeout(fadeTimer);
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    toast.style.transition = 'all 0.2s ease';
    fadeTimer = setTimeout(() => toast.remove(), 220);
  };

  const scheduleDismiss = (delay = 4200) => {
    clearTimeout(dismissTimer);
    if (!isPaused) {
      dismissTimer = setTimeout(dismissToast, delay);
    }
  };

  const closeBtn = toast.querySelector('.toast-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', dismissToast);
  }

  toast.addEventListener('mouseenter', () => {
    isPaused = true;
    clearTimeout(dismissTimer);
  });
  toast.addEventListener('mouseleave', () => {
    isPaused = false;
    scheduleDismiss(2500);
  });
  toast.addEventListener('focusin', () => {
    isPaused = true;
    clearTimeout(dismissTimer);
  });
  toast.addEventListener('focusout', () => {
    isPaused = false;
    scheduleDismiss(2500);
  });

  scheduleDismiss(4200);
}

// Render Printable Pull Sheet Report matching pull sheet example.pdf
function renderPullSheetReport() {
  const container = document.getElementById('pull-sheet-report-container');
  if (!container) return;

  const operatorName = state.metadata.operatorName || 'Sam H';
  const dateProcessed = formatDisplayDate(state.metadata.dateProcessed);
  const clientName = state.metadata.client ? state.metadata.client.trim() : '';
  const projectName = state.metadata.projectName || 'Untitled Project';
  const jobNumber = state.metadata.jobNumber || 'N/A';

  const projectSubheader = clientName ? `${clientName} - ${projectName}` : projectName;

  // Group materials by machine_type
  const machineGroups = {};
  if (state.materials) {
    Object.keys(state.materials).forEach(key => {
      const mat = state.materials[key];
      const mType = mat.machine_type || 'Homag';
      if (!machineGroups[mType]) {
        machineGroups[mType] = { direct: [], layup: [] };
      }
      if (mat.layup_required === 0) {
        machineGroups[mType].direct.push(mat);
      } else {
        machineGroups[mType].layup.push(mat);
      }
    });
  }

  // Helper to clean leading thickness fraction prefixes and trailing machine/nest parenthetical notes from material titles
  function cleanMaterialTitle(name) {
    if (!name) return '';
    let cleaned = name.replace(/\s*\([^)]*(beam\s*saw|cnc|nest|homag|holzher)[^)]*\)/i, '');
    // Remove leading thickness fraction/decimal prefixes while preserving 2S, 1S, S2S designations
    cleaned = cleaned.replace(/^(\d+[\s-]+\d+[-/]\d+(?![a-zA-Z])|\d+[-/]\d+(?![a-zA-Z])|\d+\.\d+|\d+["”']?)\s*/i, '').trim();
    cleaned = cleaned.replace(/^["”']\s*/, '').trim();
    return cleaned || name;
  }

  // Format thickness string helper (e.g. 0.25 -> 1/4", 0.75 -> 3/4", 1.125 -> 1-1/8", 0.5 -> 1/2")
  function formatThicknessStr(val) {
    if (!val || isNaN(val) || val <= 0) return '0"';
    
    let whole = Math.floor(val);
    let frac = val - whole;
    
    // Check nearest 16th
    let sixteenths = Math.round(frac * 16);
    if (sixteenths === 16) {
      whole += 1;
      sixteenths = 0;
    }
    
    if (sixteenths === 0) {
      return `${whole}"`;
    }
    
    // Reduce fraction
    let num = sixteenths;
    let den = 16;
    while (num % 2 === 0 && den % 2 === 0) {
      num /= 2;
      den /= 2;
    }
    
    const fracStr = `${num}/${den}`;
    if (whole > 0) {
      return `${whole}-${fracStr}"`;
    }
    return `${fracStr}"`;
  }

  // Format dimension bounds string (exact footage: (5x10), (5x9), (4x8); non-exact footage: explicit inches preserving parsed Width x Length orientation (e.g. 85"x74"))
  function formatBoundsStr(fWid, fLen) {
    const w = fWid || 0;
    const l = fLen || 0;
    const maxDim = Math.max(w, l);
    const minDim = Math.min(w, l);
    
    // Check if the calculated offcut size in material_summary is an exact full stock sheet (5x10, 5x9, or 4x8)
    const isFull5x10 = (Math.abs(maxDim - 121) <= 1.5 || Math.abs(maxDim - 120) <= 1.5) && 
                       (Math.abs(minDim - 61) <= 1.5 || Math.abs(minDim - 60) <= 1.5);
    const isFull5x9  = (Math.abs(maxDim - 109) <= 1.5 || Math.abs(maxDim - 108) <= 1.5) && 
                       (Math.abs(minDim - 61) <= 1.5 || Math.abs(minDim - 60) <= 1.5);
    const isFull4x8  = (Math.abs(maxDim - 96) <= 1.5 || Math.abs(maxDim - 97) <= 1.5) && 
                       (Math.abs(minDim - 48) <= 1.5 || Math.abs(minDim - 49) <= 1.5);

    if (isFull5x10) return '(5x10)';
    if (isFull5x9)  return '(5x9)';
    if (isFull4x8)  return '(4x8)';
    
    // Custom / non-stock offcut sizes: ALWAYS display Board Width x Board Length in exact parsed order as passed!
    const renderWid = w ? Math.round(w) : 48;
    const renderLen = l ? Math.round(l) : 96;
    return `(${renderWid}"x${renderLen}")`;
  }

  let html = `
    <div class="ps-report-header">
      <div class="ps-header-top">
        <div style="display: flex; align-items: center; gap: 10px;">
          <img src="${logoUrl}" alt="Corporate Interiors Logo" style="height: 32px; width: auto; object-fit: contain;">
          <span>Drawn by: ${escapeHtml(operatorName)}</span>
        </div>
        <h2 class="ps-header-title">Pull Sheet</h2>
        <span>${escapeHtml(dateProcessed)}</span>
      </div>
      <div class="ps-header-sub">
        <span>${escapeHtml(projectSubheader)}</span>
        <span>Job #: ${escapeHtml(jobNumber)}</span>
      </div>
    </div>
  `;

  // Render Machine Groups
  const machineKeys = Object.keys(machineGroups);
  if (machineKeys.length === 0) {
    html += `<p style="padding: 20px; text-align: center;">No materials configured in wizard.</p>`;
  } else {
    machineKeys.forEach(mType => {
      const group = machineGroups[mType];
      const safeMachineType = escapeHtml(mType);

      // Category A: Direct-to-Machine Items
      if (group.direct.length > 0) {
        html += `
          <div class="ps-section">
            <h3 class="ps-section-title">${safeMachineType}</h3>
        `;
        group.direct.forEach(mat => {
          const consolidatedRows = getConsolidatedMaterialRows().filter(r => r.material_name === mat.name && r.machine_type === mat.machine_type);
          const rowsToRender = consolidatedRows.length > 0 ? consolidatedRows : [{
            quantity: mat.sheets ? mat.sheets.length : 1,
            thickness: mat.thickness || 0.75,
            final_length: mat.final_length,
            final_width: mat.final_width,
            raw_max_x: mat.raw_max_x,
            raw_max_y: mat.raw_max_y
          }];

          const cleanTitle = cleanMaterialTitle(mat.name);

          rowsToRender.forEach(r => {
            const thickStr = formatThicknessStr(r.thickness || 0.75);
            const boundsStr = formatBoundsStr(r.final_length, r.final_width, r.raw_max_x, r.raw_max_y);
            const isWholeSheets = !!(mat.use_whole_sheets || r.use_whole_sheets);
            const isCustomSize = !isWholeSheets && !boundsStr.includes('(5x10)') && !boundsStr.includes('(5x9)') && !boundsStr.includes('(4x8)');
            const offcutNote = isCustomSize ? ' - If offcut is available' : '';

            html += `
              <div class="ps-direct-item">(${r.quantity}) ${escapeHtml(thickStr)} ${escapeHtml(cleanTitle)} ${escapeHtml(boundsStr)}${offcutNote}</div>
            `;
          });
        });
        html += `</div>`;
      }

      // Category B: Spray Booth Lay-Up Stacks
      if (group.layup.length > 0) {
        html += `
          <div class="ps-section">
            <h3 class="ps-section-title">Spray Booth --> then ${safeMachineType}</h3>
        `;
        group.layup.forEach(mat => {
          const consolidatedRows = getConsolidatedMaterialRows().filter(r => r.material_name === mat.name && r.machine_type === mat.machine_type);
          const rowsToRender = consolidatedRows.length > 0 ? consolidatedRows : [{
            quantity: mat.sheets ? mat.sheets.length : 1,
            faceUp_matl: mat.face_material || 'VENEER',
            core_substrate: mat.core_substrate || 'PB',
            faceDown_matl: mat.backer_material || 'BKR',
            thickness: mat.thickness || 0.75,
            grain_direction: mat.grain_direction || 'Horizontal',
            final_length: mat.final_length,
            final_width: mat.final_width,
            raw_max_x: mat.raw_max_x,
            raw_max_y: mat.raw_max_y,
            use_whole_sheets: mat.use_whole_sheets || 0
          }];

          rowsToRender.forEach(r => {
            const thickStr = formatThicknessStr(r.thickness || 0.75);
            const boundsStr = formatBoundsStr(r.final_length, r.final_width, r.raw_max_x, r.raw_max_y);
            const faceUp = r.faceUp_matl;
            const core = r.core_substrate || 'PB';
            const faceDown = r.faceDown_matl;
            const isMcpCore = (core === 'BMCP' || core === 'WMCP');
            
            let stackHtml = '';
            let runBadgeHtml = '';
            if (r.custom_layup) {
              const runName = r.custom_layup.runFileName || r.fileName || '';
              if (runName) {
                runBadgeHtml = `<div class="ps-layup-run-badge">${escapeHtml(runName)}</div>`;
              }
              stackHtml = `
                <div class="ps-layup-diagram-container">
                  ${generateCustomLayupSvg(r.custom_layup)}
                </div>
              `;
            } else if (isMcpCore) {
              // 2-tier stack card for pre-bought 2-sided Black/White MCP core substrates
              let topLayer = '';
              let bottomLayer = '';
              
              if (faceUp && faceUp.trim() && faceUp.toUpperCase() !== core.toUpperCase()) {
                topLayer = faceUp;
                bottomLayer = (faceDown && faceDown.trim() && faceDown.toUpperCase() !== core.toUpperCase()) ? faceDown : core;
              } else if (faceDown && faceDown.trim() && faceDown.toUpperCase() !== core.toUpperCase()) {
                topLayer = core;
                bottomLayer = faceDown;
              } else {
                topLayer = faceUp || 'LAMINATE';
                bottomLayer = core;
              }
              
              stackHtml = `
                <div class="ps-layup-stack">
                  <div class="ps-stack-tier">${escapeHtml(topLayer)}</div>
                  <div class="ps-stack-divider"></div>
                  <div class="ps-stack-tier">${escapeHtml(bottomLayer)}</div>
                </div>
              `;
            } else {
              // Standard 3-tier stack card (Face Up / Core Substrate / Face Down)
              const displayFaceUp = faceUp || 'VENEER';
              const displayFaceDown = faceDown || 'BKR';
              stackHtml = `
                <div class="ps-layup-stack">
                  <div class="ps-stack-tier">${escapeHtml(displayFaceUp)}</div>
                  <div class="ps-stack-divider"></div>
                  <div class="ps-stack-tier">${escapeHtml(core)}</div>
                  <div class="ps-stack-divider"></div>
                  <div class="ps-stack-tier">${escapeHtml(displayFaceDown)}</div>
                </div>
              `;
            }

            const grainDisplay = r.grain_direction === 'No Grain' ? 'No Grain' : `${r.grain_direction || 'Horizontal'} Grain`;
            const isWholeSheets = !!(mat.use_whole_sheets || r.use_whole_sheets);
            const isCustomSize = !isWholeSheets && !boundsStr.includes('(5x10)') && !boundsStr.includes('(5x9)') && !boundsStr.includes('(4x8)');
            const offcutNoteHtml = isCustomSize ? `<div style="font-size: 11px; font-weight: normal; margin-top: 2px; color: #d32f2f; font-style: italic;">If offcut is available</div>` : '';

            html += `
              <div class="ps-layup-card">
                <div class="ps-layup-qty">(${r.quantity})</div>
                ${stackHtml}
                <div class="ps-layup-dims">
                  ${runBadgeHtml}
                  <div>${escapeHtml(thickStr)} ${escapeHtml(boundsStr)}</div>
                  ${offcutNoteHtml}
                  <div style="font-size: 12px; font-weight: normal; margin-top: 4px; color: #444;">${escapeHtml(grainDisplay)}</div>
                </div>
              </div>
            `;
          });
        });
        html += `</div>`;
      }
    });
  }

  container.innerHTML = html;
}

function handlePrintPullSheet() {
  renderPullSheetReport();
  
  const rawJobName = (state.metadata.projectName && state.metadata.projectName.trim())
    ? state.metadata.projectName.trim()
    : ((state.metadata.jobNumber && state.metadata.jobNumber.trim()) 
        ? state.metadata.jobNumber.trim() 
        : 'Project');
        
  // Clean any invalid filename characters so operating system save dialog handles it smoothly
  const cleanJobName = rawJobName.replace(/[/\\?%*:|"<>]/g, '-').trim();
  const targetTitle = `Pull Sheet - ${cleanJobName}`;
  const originalTitle = document.title;
  
  // Set document title dynamically so browser PDF export defaults to "Pull Sheet - $jobname.pdf"
  document.title = targetTitle;
  
  window.print();
  
  // Restore document title after print dialog
  setTimeout(() => {
    document.title = originalTitle;
  }, 1000);
}

// Cache session state so user input is preserved across navigation tabs and setting changes
function saveSessionCache() {
  try {
    const textPaths = Array.from(document.querySelectorAll('.pasted-path-field')).map(el => el.value).filter(Boolean);
    const localNames = state.selectedDirectories ? state.selectedDirectories.map(d => d.name) : [];
    const cacheData = {
      pastedPath: state.pastedPath,
      pastedPathsList: textPaths,
      localFolderNames: localNames,
      metadata: state.metadata,
      settings: state.settings,
      materials: state.materials,
      files: state.files
    };
    sessionStorage.setItem('ps_wizard_session_cache', JSON.stringify(cacheData));
  } catch (e) {
    console.warn('Could not save session cache:', e);
  }
}

function restoreSessionCache() {
  try {
    const raw = sessionStorage.getItem('ps_wizard_session_cache');
    if (!raw) return false;
    const cacheData = JSON.parse(raw);
    if (!cacheData) return false;

    if (cacheData.metadata) {
      state.metadata = Object.assign(state.metadata, cacheData.metadata);
      if (document.getElementById('meta-job-number')) document.getElementById('meta-job-number').value = state.metadata.jobNumber || '';
      if (document.getElementById('meta-client')) document.getElementById('meta-client').value = state.metadata.client || '';
      if (document.getElementById('meta-project-name')) document.getElementById('meta-project-name').value = state.metadata.projectName || '';
      if (document.getElementById('meta-operator-name')) document.getElementById('meta-operator-name').value = state.metadata.operatorName || '';
      if (document.getElementById('meta-date-processed')) {
        state.metadata.dateProcessed = toIsoDate(state.metadata.dateProcessed);
        document.getElementById('meta-date-processed').value = state.metadata.dateProcessed;
      }
    }

    if (cacheData.settings) {
      state.settings = Object.assign(state.settings, cacheData.settings);
      if (document.getElementById('settings-overcut')) document.getElementById('settings-overcut').value = state.settings.overcutOverage;
      if (document.getElementById('settings-offcut')) document.getElementById('settings-offcut').value = state.settings.minOffcutDim;
    }

    if (cacheData.pastedPathsList && Array.isArray(cacheData.pastedPathsList) && cacheData.pastedPathsList.length > 0) {
      const container = document.getElementById('paths-list-container');
      if (container) {
        container.replaceChildren();
        cacheData.pastedPathsList.forEach(pathVal => {
          addRestoredFolderRow(pathVal, 'Saved');
        });
      }
    }
    updateFolderListSummary();

    if (cacheData.files && Array.isArray(cacheData.files) && cacheData.files.length > 0) {
      state.files = cacheData.files;
    }

    if (cacheData.materials && Object.keys(cacheData.materials).length > 0) {
      state.materials = cacheData.materials;
      displayScanResults();
      buildWizard();
      updateDatabasePreview();

      if (document.getElementById('section-metadata')) document.getElementById('section-metadata').classList.remove('hidden');
      if (document.getElementById('section-wizard')) document.getElementById('section-wizard').classList.remove('hidden');
      if (document.getElementById('section-export')) document.getElementById('section-export').classList.remove('hidden');
    }
    return true;
  } catch (e) {
    console.warn('Could not restore session cache:', e);
    return false;
  }
}

// Download helper for JSON data
function downloadJsonFile(fileName, dataObj) {
  const jsonStr = typeof dataObj === 'string' ? dataObj : JSON.stringify(dataObj, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 200);
}

// Save / Export job state directly to the inputted project directory without save dialogue
async function handleSaveJob() {
  const hasData = (state.materials && Object.keys(state.materials).length > 0) || 
                  (state.files && state.files.length > 0) || 
                  (state.metadata && (state.metadata.jobNumber || state.metadata.projectName));

  if (!hasData) {
    showToast('No Data', 'No active job or materials to save. Scan a directory or enter project details first.', 'warning');
    return;
  }

  // Determine target paths from input fields (supporting multi-row and delimited paths)
  const pathFields = [];
  document.querySelectorAll('.pasted-path-field').forEach(el => {
    const val = (el.value || '').trim().replace(/^["']|["']$/g, '');
    if (val) {
      val.split(/[;,]/).map(p => p.trim().replace(/^["']|["']$/g, '')).filter(Boolean).forEach(p => {
        if (!pathFields.includes(p)) pathFields.push(p);
      });
    }
  });

  let targetPaths = pathFields.length > 0 ? pathFields : (state.pastedPath ? [state.pastedPath.trim().replace(/^["']|["']$/g, '')] : []);
  if (targetPaths.length === 0 && state.files && state.files.length > 0 && state.files[0].scannedPath) {
    targetPaths.push(state.files[0].scannedPath.trim().replace(/^["']|["']$/g, ''));
  }

  if (targetPaths.length === 0) {
    showToast('Directory Required', 'Please enter or scan a target project folder path to save the job file.', 'warning');
    return;
  }

  // Build full job payload preserving all user modifications
  const jobPayload = {
    version: '1.0',
    appName: 'Pull Sheet Wizard',
    savedAt: new Date().toISOString(),
    savedBy: state.metadata.operatorName || '',
    pastedPath: state.pastedPath || targetPaths[0],
    pastedPathsList: targetPaths,
    metadata: Object.assign({}, state.metadata),
    settings: Object.assign({}, state.settings),
    materials: JSON.parse(JSON.stringify(state.materials)),
    files: (state.files || []).map(f => ({
      name: f.name,
      relativePath: f.relativePath,
      scannedPath: f.scannedPath,
      content: f.content,
      isReintro: f.isReintro || false
    }))
  };

  const rawJobNumber = (state.metadata && state.metadata.jobNumber ? state.metadata.jobNumber.trim() : '');
  const cleanJobNumber = rawJobNumber.replace(/[/\\?%*:|"<>]/g, '-').trim();
  
  let fileName = 'pull_sheet.json';
  if (cleanJobNumber) {
    fileName = `${cleanJobNumber}_pull_sheet.json`;
  } else {
    // Check if target folder name starts with a job number (e.g. 180577-1)
    const folderParts = (targetPaths[0] || '').split(/[\\/]/).filter(Boolean);
    const lastFolder = folderParts[folderParts.length - 1] || '';
    const match = lastFolder.match(/^(\d+-\d+)/);
    if (match) {
      fileName = `${match[1]}_pull_sheet.json`;
    }
  }

  // 1. If browser File System Access API directory handle is active, save directly to project folder
  if (state.directoryHandle && state.directoryHandle.getFileHandle) {
    try {
      if (typeof state.directoryHandle.requestPermission === 'function') {
        await state.directoryHandle.requestPermission({ mode: 'readwrite' });
      }
      const fileHandle = await state.directoryHandle.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(jobPayload, null, 2));
      await writable.close();
      showToast('Job Saved', `Saved "${fileName}" directly to project directory.`, 'success');
      saveSessionCache();
      return;
    } catch (err) {
      console.warn('Could not write to native directory handle:', err);
    }
  }

  // 2. Direct save to inputted project folder via companion server if online
  if (isServerConnected) {
    try {
      const res = await fetch(`${companionApiBase}/api/save-job`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPath: targetPaths[0],
          jobJson: JSON.stringify(jobPayload, null, 2),
          fileName: fileName
        })
      });

      if (res.ok) {
        const resData = await res.json();
        showToast('Job Saved', `Saved ${fileName} directly to project directory:\n${resData.savedPath || targetPaths[0]}`, 'success');
        saveSessionCache();
        return;
      } else {
        const errData = await res.json().catch(() => ({}));
        showToast('Save Failed', errData.message || `Directory does not exist or cannot be written: ${targetPaths[0]}`, 'error');
        return;
      }
    } catch (e) {
      console.error('Backend /api/save-job request error:', e);
      showToast('Save Error', 'Connection error while saving job to server.', 'error');
      return;
    }
  }

  // 3. Fallback: Browser file download trigger
  try {
    downloadJsonFile(fileName, jobPayload);
    showToast('Job Downloaded', `Downloaded "${fileName}".`, 'success');
    saveSessionCache();
    return;
  } catch (err) {
    console.error('Browser download failed:', err);
    showToast('Save Failed', 'Could not save or download job configuration.', 'error');
  }
}

// Handle Import Job button click: opens file picker dialog for .json job files
function handleImportJobClick() {
  const fileImportInput = document.getElementById('file-import-job');
  if (fileImportInput) {
    fileImportInput.value = ''; // Reset input to allow re-selecting same file
    fileImportInput.click();
  }
}

// Handle Import Job file selection
function handleImportJobFile(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const content = e.target.result;
      const jobData = JSON.parse(content);
      if (hasActiveProjectWork()) {
        const confirmed = await showConfirmDialog({
          title: 'Replace Current Project?',
          message: `Importing "${file.name}" will replace the currently loaded folders, materials, and manual edits.`,
          confirmLabel: 'Replace Project',
          variant: 'primary'
        });
        if (!confirmed) {
          showToast('Import Cancelled', 'Kept the active project workspace unchanged.', 'info');
          return;
        }
      }
      applyImportedJobData(jobData, file.name);
    } catch (err) {
      console.error('Failed to parse imported job file:', err);
      showToast('Import Failed', 'The selected file is not a valid JSON job file.', 'error');
    }
  };
  reader.onerror = () => {
    showToast('Import Error', 'Could not read selected file from disk.', 'error');
  };
  reader.readAsText(file);

  // Reset file input so user can pick the same file again if desired
  event.target.value = '';
}

// Apply imported job data and restore complete UI state
function applyImportedJobData(jobData, fileName = '') {
  if (!jobData || typeof jobData !== 'object') {
    showToast('Import Failed', 'Invalid job file structure.', 'error');
    return;
  }

  // 1. Restore metadata
  if (jobData.metadata) {
    state.metadata = Object.assign(state.metadata, jobData.metadata);
    if (document.getElementById('meta-job-number')) document.getElementById('meta-job-number').value = state.metadata.jobNumber || '';
    if (document.getElementById('meta-client')) document.getElementById('meta-client').value = state.metadata.client || '';
    if (document.getElementById('meta-project-name')) document.getElementById('meta-project-name').value = state.metadata.projectName || '';
    if (document.getElementById('meta-operator-name')) document.getElementById('meta-operator-name').value = state.metadata.operatorName || '';
    if (document.getElementById('meta-date-processed')) {
      state.metadata.dateProcessed = toIsoDate(state.metadata.dateProcessed);
      document.getElementById('meta-date-processed').value = state.metadata.dateProcessed;
    }
  }

  // 2. Restore settings
  if (jobData.settings) {
    state.settings = Object.assign(state.settings, jobData.settings);
    if (document.getElementById('settings-overcut')) document.getElementById('settings-overcut').value = state.settings.overcutOverage;
    if (document.getElementById('settings-offcut')) document.getElementById('settings-offcut').value = state.settings.minOffcutDim;
  }

  // 3. Clear any stale handles and restore queued folder labels cleanly
  state.selectedDirectories = [];
  state.directoryHandle = null;
  state.pastedPath = '';
  const container = document.getElementById('paths-list-container');
  if (container) {
    container.replaceChildren();
  }

  const pathsList = (jobData.pastedPathsList && Array.isArray(jobData.pastedPathsList) && jobData.pastedPathsList.length > 0)
    ? jobData.pastedPathsList
    : (jobData.pastedPath ? [jobData.pastedPath] : []);

  if (pathsList.length > 0) {
    state.pastedPath = pathsList[0];
    if (container) {
      pathsList.forEach(pathVal => {
        addRestoredFolderRow(pathVal, 'Imported');
      });
    }
  }
  updateFolderListSummary();

  // 4. Restore & normalize files & materials (clearing any prior workspace leftovers)
  state.files = Array.isArray(jobData.files) ? jobData.files : [];
  state.materials = (jobData.materials && typeof jobData.materials === 'object' && !Array.isArray(jobData.materials))
    ? jobData.materials
    : {};

  // 5. Re-render UI components
  displayScanResults();
  buildWizard();
  updateDatabasePreview();
  renderPullSheetReport();
  saveSessionCache();

  // 6. Show active sections
  if (document.getElementById('section-metadata')) document.getElementById('section-metadata').classList.remove('hidden');
  if (document.getElementById('section-wizard')) document.getElementById('section-wizard').classList.remove('hidden');
  if (document.getElementById('section-export')) document.getElementById('section-export').classList.remove('hidden');
  const scanResults = document.getElementById('scan-results');
  if (scanResults && state.files && state.files.length > 0) {
    scanResults.classList.remove('hidden');
  }

  const matCount = Object.keys(state.materials || {}).length;
  const projectLabel = state.metadata.projectName || state.metadata.jobNumber || fileName || 'Project';
  showToast('Job Imported', `Loaded "${projectLabel}" with ${matCount} material${matCount === 1 ? '' : 's'}.`, 'success');
}

/* ==========================================================================
   INTERACTIVE LAY-UP WIZARD & KONVA.JS DRAFTING ENGINE (v12)
   ========================================================================== */

let currentLayupState = null;
let layupKonvaStage = null;

function parseDimensionInput(str) {
  if (!str) return NaN;
  const s = str.trim().replace(/"/g, '');
  if (!s) return NaN;
  if (/^-?\d+(\.\d+)?$/.test(s)) return parseFloat(s);
  const wf = s.match(/^(\d+)[\s-]+(\d+)\/(\d+)$/);
  if (wf) {
    const w = parseFloat(wf[1]);
    const n = parseFloat(wf[2]);
    const d = parseFloat(wf[3]);
    return d !== 0 ? w + (n / d) : NaN;
  }
  const pf = s.match(/^(\d+)\/(\d+)$/);
  if (pf) {
    const n = parseFloat(pf[1]);
    const d = parseFloat(pf[2]);
    return d !== 0 ? n / d : NaN;
  }
  return parseFloat(s);
}

// Format dimension helper supporting fractional precision (1, 1/8, 1/16, 1/32, 1/64, decimal) and feet-inches
function formatLayupDimension(inches, useFeetInches, precisionSetting) {
  const val = parseFloat(inches) || 0;
  const prec = precisionSetting || (currentLayupState ? currentLayupState.precision : '16') || '16';

  if (prec === 'decimal' || prec === 'dec') {
    if (!useFeetInches) {
      return `${val.toFixed(3)}"`;
    }
    const feet = Math.floor(val / 12);
    const inchesRem = val % 12;
    if (feet > 0) {
      return `${feet}'-${inchesRem.toFixed(3)}"`;
    }
    return `${val.toFixed(3)}"`;
  }

  let denom = 16;
  if (prec === '1') denom = 1;
  else if (prec === '1/8' || prec === '8') denom = 8;
  else if (prec === '1/16' || prec === '16') denom = 16;
  else if (prec === '1/32' || prec === '32') denom = 32;
  else if (prec === '1/64' || prec === '64') denom = 64;

  let totalInches;
  if (denom === 1) {
    totalInches = Math.round(val);
  } else {
    totalInches = Math.round(val * denom) / denom;
  }

  const feet = useFeetInches ? Math.floor(totalInches / 12) : 0;
  const remInches = useFeetInches ? (totalInches % 12) : totalInches;
  let remWhole = Math.floor(remInches);
  const frac = remInches - remWhole;

  let fracNum = Math.round(frac * denom);
  if (fracNum === denom) {
    remWhole += 1;
    fracNum = 0;
  }

  let inchStr = '';
  if (denom === 1 || fracNum === 0) {
    inchStr = `${remWhole}"`;
  } else {
    let n = fracNum, d = denom;
    while (n % 2 === 0 && d % 2 === 0) {
      n /= 2;
      d /= 2;
    }
    inchStr = remWhole > 0 ? `${remWhole}-${n}/${d}"` : `${n}/${d}"`;
  }

  if (useFeetInches && feet > 0) {
    return `${feet}'-${inchStr}`;
  }
  return inchStr;
}

// Generate high-contrast vector drafting SVG matching resource diagram for pull sheet print
function generateCustomLayupSvg(layupData) {
  if (!layupData) return '';
  const totalL = layupData.sheetLength || 96;
  const totalW = layupData.sheetWidth || 48;
  const isVert = (layupData.splitOrientation || 'vertical') === 'vertical';
  const splitPos = layupData.splitPos !== undefined ? layupData.splitPos : (isVert ? totalL / 2 : totalW / 2);
  const labelA = layupData.labelA || 'Laminate A';
  const labelB = layupData.labelB || 'Laminate B';
  const grain = layupData.grainDirection || 'Horizontal';
  const useFeetInches = !!layupData.useFeetInches;
  const precision = layupData.precision || '16';

  const svgW = 460;
  const svgH = 210;
  const marginL = 34;
  const marginT = 24;
  const maxRectW = 390;
  const maxRectH = 152;

  const scale = Math.min(maxRectW / totalL, maxRectH / totalW);
  const rectW = totalL * scale;
  const rectH = totalW * scale;
  
  const rectX = marginL + (maxRectW - rectW) / 2;
  const rectY = marginT + (maxRectH - rectH) / 2;
  
  const strTotalL = formatLayupDimension(totalL, useFeetInches, precision);
  const strTotalW = formatLayupDimension(totalW, useFeetInches, precision);

  let cutX1, cutY1, cutX2, cutY2;
  let half1W, half1H, half2W, half2H;
  let half1X, half1Y, half2X, half2Y;
  let strDim1, strDim2;

  if (isVert) {
    const cutPosPx = splitPos * scale;
    cutX1 = rectX + cutPosPx;
    cutY1 = rectY;
    cutX2 = rectX + cutPosPx;
    cutY2 = rectY + rectH;
    
    half1X = rectX;
    half1Y = rectY;
    half1W = cutPosPx;
    half1H = rectH;

    half2X = rectX + cutPosPx;
    half2Y = rectY;
    half2W = rectW - cutPosPx;
    half2H = rectH;

    strDim1 = formatLayupDimension(splitPos, useFeetInches, precision);
    strDim2 = formatLayupDimension(totalL - splitPos, useFeetInches, precision);
  } else {
    const cutPosPx = splitPos * scale;
    cutX1 = rectX;
    cutY1 = rectY + cutPosPx;
    cutX2 = rectX + rectW;
    cutY2 = rectY + cutPosPx;

    half1X = rectX;
    half1Y = rectY;
    half1W = rectW;
    half1H = cutPosPx;

    half2X = rectX;
    half2Y = rectY + cutPosPx;
    half2W = rectW;
    half2H = rectH - cutPosPx;

    strDim1 = formatLayupDimension(splitPos, useFeetInches, precision);
    strDim2 = formatLayupDimension(totalW - splitPos, useFeetInches, precision);
  }

  function makeGrainSymbol(cx, cy, dir) {
    if (dir === 'No Grain') return '';
    if (dir === 'Vertical') {
      return `
        <g transform="translate(${cx}, ${cy})">
          <line x1="0" y1="-14" x2="0" y2="14" stroke="#444444" stroke-width="1.2"/>
          <polyline points="-4,-9 0,-14 4,-9" fill="none" stroke="#444444" stroke-width="1.2"/>
          <polyline points="-4,9 0,14 4,9" fill="none" stroke="#444444" stroke-width="1.2"/>
          <text x="12" y="0" font-family="'Inter', sans-serif" font-size="8" fill="#444444" text-anchor="middle" dominant-baseline="central" transform="rotate(-90 12, 0)">Grain</text>
        </g>
      `;
    } else {
      // Horizontal
      return `
        <g transform="translate(${cx}, ${cy})">
          <line x1="-14" y1="0" x2="14" y2="0" stroke="#444444" stroke-width="1.2"/>
          <polyline points="-9,-4 -14,0 -9,4" fill="none" stroke="#444444" stroke-width="1.2"/>
          <polyline points="9,-4 14,0 9,4" fill="none" stroke="#444444" stroke-width="1.2"/>
          <text x="0" y="-5" font-family="'Inter', sans-serif" font-size="8" fill="#444444" text-anchor="middle">Grain</text>
        </g>
      `;
    }
  }

  function getReqPillWidth(text) {
    const cleanText = text || 'Laminate';
    return Math.max(50, cleanText.length * 7 + 16);
  }

  function getPillWidth(text, maxW) {
    const cleanText = text || 'Laminate';
    const textLen = getReqPillWidth(cleanText);
    return Math.min(maxW - 8, textLen);
  }

  function makePill(cx, cy, text, maxW) {
    const cleanText = text || 'Laminate';
    const pillW = getPillWidth(cleanText, maxW);
    return `
      <g transform="translate(${cx}, ${cy})">
        <rect x="${-pillW / 2}" y="-11" width="${pillW}" height="22" rx="11" ry="11" fill="#ffffff" stroke="#000000" stroke-width="1.2"/>
        <text x="0" y="3.5" font-family="'Outfit', 'Inter', sans-serif" font-size="10" font-weight="700" fill="#d32f2f" text-anchor="middle">${escapeHtml(cleanText)}</text>
      </g>
    `;
  }

  function makeLeaderLine(tx, ty, dirX, dirY, text) {
    const cleanText = text || 'Laminate';
    const ex = tx + (dirX >= 0 ? 22 : -22);
    const ey = ty + (dirY >= 0 ? 20 : -20);
    const sx = ex + (dirX >= 0 ? 28 : -28);
    const textAnchor = dirX >= 0 ? 'start' : 'end';
    const textX = dirX >= 0 ? sx + 4 : sx - 4;
    return `
      <g>
        <circle cx="${tx}" cy="${ty}" r="2.5" fill="#d32f2f"/>
        <polyline points="${tx},${ty} ${ex},${ey} ${sx},${ey}" fill="none" stroke="#d32f2f" stroke-width="1.2"/>
        <text x="${textX}" y="${ey + 3.5}" font-family="'Outfit', 'Inter', sans-serif" font-size="10" font-weight="700" fill="#d32f2f" text-anchor="${textAnchor}">${escapeHtml(cleanText)}</text>
      </g>
    `;
  }

  const reqW1 = getReqPillWidth(labelA);
  const reqW2 = getReqPillWidth(labelB);

  const isSmall1 = isVert ? (half1W < reqW1 + 8) : (half1H < 22);
  const isSmall2 = isVert ? (half2W < reqW2 + 8) : (half2H < 22);

  let pill1Svg, pill2Svg, grain1Svg, grain2Svg;
  if (isVert) {
    grain1Svg = makeGrainSymbol(half1X + half1W / 2, half1Y + half1H / 2 + 20, grain);
    grain2Svg = makeGrainSymbol(half2X + half2W / 2, half2Y + half2H / 2 + 20, grain);

    pill1Svg = isSmall1 
      ? makeLeaderLine(half1X + half1W / 2, half1Y + half1H / 2, -1, -1, labelA)
      : makePill(half1X + half1W / 2, half1Y + half1H / 2 - (grain !== 'No Grain' ? 12 : 0), labelA, half1W);

    pill2Svg = isSmall2
      ? makeLeaderLine(half2X + half2W / 2, half2Y + half2H / 2, 1, -1, labelB)
      : makePill(half2X + half2W / 2, half2Y + half2H / 2 - (grain !== 'No Grain' ? 12 : 0), labelB, half2W);
  } else {
    const pill1W = getPillWidth(labelA, half1W);
    const pill2W = getPillWidth(labelB, half2W);

    pill1Svg = isSmall1
      ? makeLeaderLine(half1X + half1W / 2, half1Y + half1H / 2, 1, 1, labelA)
      : makePill(half1X + half1W / 2, half1Y + half1H / 2, labelA, half1W);

    pill2Svg = isSmall2
      ? makeLeaderLine(half2X + half2W / 2, half2Y + half2H / 2, 1, -1, labelB)
      : makePill(half2X + half2W / 2, half2Y + half2H / 2, labelB, half2W);

    grain1Svg = makeGrainSymbol(half1X + half1W / 2 + pill1W / 2 + 24, half1Y + half1H / 2, grain);
    grain2Svg = makeGrainSymbol(half2X + half2W / 2 + pill2W / 2 + 24, half2Y + half2H / 2, grain);
  }

  // Split dimensions annotations on both halves
  let splitDimsSvg = '';
  if (isVert) {
    const bDimY = rectY + rectH + 15;
    splitDimsSvg = `
      <!-- Bottom Left Split Dimension -->
      <line x1="${rectX}" y1="${bDimY}" x2="${cutX1}" y2="${bDimY}" stroke="#000000" stroke-width="1"/>
      <line x1="${rectX}" y1="${rectY + rectH}" x2="${rectX}" y2="${bDimY + 4}" stroke="#000000" stroke-width="0.8"/>
      <line x1="${cutX1}" y1="${rectY + rectH}" x2="${cutX1}" y2="${bDimY + 4}" stroke="#000000" stroke-width="0.8"/>
      <polyline points="${rectX + 5},${bDimY - 3} ${rectX},${bDimY} ${rectX + 5},${bDimY + 3}" fill="none" stroke="#000000" stroke-width="1"/>
      <polyline points="${cutX1 - 5},${bDimY - 3} ${cutX1},${bDimY} ${cutX1 - 5},${bDimY + 3}" fill="none" stroke="#000000" stroke-width="1"/>
      <rect x="${rectX + half1W / 2 - 20}" y="${bDimY - 7}" width="40" height="14" fill="#ffffff"/>
      <text x="${rectX + half1W / 2}" y="${bDimY + 4}" font-family="'Outfit', 'Inter', sans-serif" font-size="11" font-weight="700" fill="#000000" text-anchor="middle">${strDim1}</text>

      <!-- Bottom Right Split Dimension -->
      <line x1="${cutX1}" y1="${bDimY}" x2="${rectX + rectW}" y2="${bDimY}" stroke="#000000" stroke-width="1"/>
      <line x1="${rectX + rectW}" y1="${rectY + rectH}" x2="${rectX + rectW}" y2="${bDimY + 4}" stroke="#000000" stroke-width="0.8"/>
      <polyline points="${cutX1 + 5},${bDimY - 3} ${cutX1},${bDimY} ${cutX1 + 5},${bDimY + 3}" fill="none" stroke="#000000" stroke-width="1"/>
      <polyline points="${rectX + rectW - 5},${bDimY - 3} ${rectX + rectW},${bDimY} ${rectX + rectW - 5},${bDimY + 3}" fill="none" stroke="#000000" stroke-width="1"/>
      <rect x="${cutX1 + half2W / 2 - 20}" y="${bDimY - 7}" width="40" height="14" fill="#ffffff"/>
      <text x="${cutX1 + half2W / 2}" y="${bDimY + 4}" font-family="'Outfit', 'Inter', sans-serif" font-size="11" font-weight="700" fill="#000000" text-anchor="middle">${strDim2}</text>
    `;
  } else {
    const rDimX = rectX + rectW + 15;
    splitDimsSvg = `
      <!-- Right Top Split Dimension -->
      <line x1="${rDimX}" y1="${rectY}" x2="${rDimX}" y2="${cutY1}" stroke="#000000" stroke-width="1"/>
      <line x1="${rectX + rectW}" y1="${rectY}" x2="${rDimX + 4}" y2="${rectY}" stroke="#000000" stroke-width="0.8"/>
      <line x1="${rectX + rectW}" y1="${cutY1}" x2="${rDimX + 4}" y2="${cutY1}" stroke="#000000" stroke-width="0.8"/>
      <polyline points="${rDimX - 3},${rectY + 5} ${rDimX},${rectY} ${rDimX + 3},${rectY + 5}" fill="none" stroke="#000000" stroke-width="1"/>
      <polyline points="${rDimX - 3},${cutY1 - 5} ${rDimX},${cutY1} ${rDimX + 3},${cutY1 - 5}" fill="none" stroke="#000000" stroke-width="1"/>
      <rect x="${rDimX - 7}" y="${rectY + half1H / 2 - 20}" width="14" height="40" fill="#ffffff"/>
      <text x="${rDimX + 4}" y="${rectY + half1H / 2}" font-family="'Outfit', 'Inter', sans-serif" font-size="11" font-weight="700" fill="#000000" text-anchor="middle" transform="rotate(-90 ${rDimX + 4}, ${rectY + half1H / 2})">${strDim1}</text>

      <!-- Right Bottom Split Dimension -->
      <line x1="${rDimX}" y1="${cutY1}" x2="${rDimX}" y2="${rectY + rectH}" stroke="#000000" stroke-width="1"/>
      <line x1="${rectX + rectW}" y1="${rectY + rectH}" x2="${rDimX + 4}" y2="${rectY + rectH}" stroke="#000000" stroke-width="0.8"/>
      <polyline points="${rDimX - 3},${cutY1 + 5} ${rDimX},${cutY1} ${rDimX + 3},${cutY1 + 5}" fill="none" stroke="#000000" stroke-width="1"/>
      <polyline points="${rDimX - 3},${rectY + rectH - 5} ${rDimX},${rectY + rectH} ${rDimX + 3},${rectY + rectH - 5}" fill="none" stroke="#000000" stroke-width="1"/>
      <rect x="${rDimX - 7}" y="${cutY1 + half2H / 2 - 20}" width="14" height="40" fill="#ffffff"/>
      <text x="${rDimX + 4}" y="${cutY1 + half2H / 2}" font-family="'Outfit', 'Inter', sans-serif" font-size="11" font-weight="700" fill="#000000" text-anchor="middle" transform="rotate(-90 ${rDimX + 4}, ${cutY1 + half2H / 2})">${strDim2}</text>
    `;
  }

  return `
    <svg class="ps-layup-diagram-svg" viewBox="0 0 ${svgW} ${svgH}" xmlns="http://www.w3.org/2000/svg">
      <!-- Top Dimension Line -->
      <line x1="${rectX}" y1="${rectY - 12}" x2="${rectX + rectW}" y2="${rectY - 12}" stroke="#000000" stroke-width="1"/>
      <line x1="${rectX}" y1="${rectY - 18}" x2="${rectX}" y2="${rectY}" stroke="#000000" stroke-width="0.8"/>
      <line x1="${rectX + rectW}" y1="${rectY - 18}" x2="${rectX + rectW}" y2="${rectY}" stroke="#000000" stroke-width="0.8"/>
      <polyline points="${rectX + 6},${rectY - 15} ${rectX},${rectY - 12} ${rectX + 6},${rectY - 9}" fill="none" stroke="#000000" stroke-width="1"/>
      <polyline points="${rectX + rectW - 6},${rectY - 15} ${rectX + rectW},${rectY - 12} ${rectX + rectW - 6},${rectY - 9}" fill="none" stroke="#000000" stroke-width="1"/>
      <rect x="${rectX + rectW / 2 - 24}" y="${rectY - 20}" width="48" height="16" fill="#ffffff"/>
      <text x="${rectX + rectW / 2}" y="${rectY - 8}" font-family="'Outfit', 'Inter', sans-serif" font-size="13" font-weight="700" fill="#000000" text-anchor="middle">${strTotalL}</text>

      <!-- Left Dimension Line -->
      <line x1="${rectX - 12}" y1="${rectY}" x2="${rectX - 12}" y2="${rectY + rectH}" stroke="#000000" stroke-width="1"/>
      <line x1="${rectX - 18}" y1="${rectY}" x2="${rectX}" y2="${rectY}" stroke="#000000" stroke-width="0.8"/>
      <line x1="${rectX - 18}" y1="${rectY + rectH}" x2="${rectX}" y2="${rectY + rectH}" stroke="#000000" stroke-width="0.8"/>
      <polyline points="${rectX - 15},${rectY + 6} ${rectX - 12},${rectY} ${rectX - 9},${rectY + 6}" fill="none" stroke="#000000" stroke-width="1"/>
      <polyline points="${rectX - 15},${rectY + rectH - 6} ${rectX - 12},${rectY + rectH} ${rectX - 9},${rectY + rectH - 6}" fill="none" stroke="#000000" stroke-width="1"/>
      <rect x="${rectX - 24}" y="${rectY + rectH / 2 - 14}" width="24" height="28" fill="#ffffff"/>
      <text x="${rectX - 12}" y="${rectY + rectH / 2}" font-family="'Outfit', 'Inter', sans-serif" font-size="13" font-weight="700" fill="#000000" text-anchor="middle" dominant-baseline="central" transform="rotate(-90 ${rectX - 12}, ${rectY + rectH / 2})">${strTotalW}</text>

      <!-- Sheet Outer Outline -->
      <rect x="${rectX}" y="${rectY}" width="${rectW}" height="${rectH}" fill="#ffffff" stroke="#000000" stroke-width="1.5"/>

      <!-- Dashed Cut Line -->
      <line x1="${cutX1}" y1="${cutY1}" x2="${cutX2}" y2="${cutY2}" stroke="#000000" stroke-width="1.5" stroke-dasharray="5 3"/>

      <!-- Pill Labels -->
      ${pill1Svg}
      ${pill2Svg}

      <!-- Grain Direction Symbols -->
      ${grain1Svg}
      ${grain2Svg}

      <!-- Split Halves Dimensions -->
      ${splitDimsSvg}
    </svg>
  `;
}

function cleanupLayupModalState() {
  const modal = document.getElementById('layup-wizard-modal');
  if (modal) modal.classList.add('hidden');
  if (layupKonvaStage) {
    layupKonvaStage.destroy();
    layupKonvaStage = null;
  }
  currentLayupState = null;
}

// Open Lay-Up Wizard for a specific material and sheet
function openLayupWizard(matKey, sheetIdx) {
  const mat = state.materials[matKey];
  if (!mat || !mat.sheets || !mat.sheets[sheetIdx]) return;
  const sheet = mat.sheets[sheetIdx];

  const { finalLength: currentLen, finalWidth: currentWid } = resolveSheetDimensions(sheet, mat);

  const sheetLength = Math.max(currentLen, currentWid);
  const sheetWidth = Math.min(currentLen, currentWid);

  const sheetDrawing = getCachedSheetDrawing(mat, sheet);
  const overlayRotated = currentLen > currentWid;
  let overlayOffsetX = 0;
  let overlayOffsetY = 0;
  if (sheetDrawing && sheetDrawing.bounds) {
    const rawL = sheetDrawing.raw_max_y || currentWid;
    const rawW = sheetDrawing.raw_max_x || currentLen;
    const b = sheetDrawing.bounds;
    if (currentWid < rawL - 0.01) {
      const extraX = Math.max(0, currentWid - (b.maxX - b.minX));
      overlayOffsetX = Math.max(0, Math.min(rawL - currentWid, b.minX - extraX * 0.5));
    }
    if (currentLen < rawW - 0.01) {
      const extraY = Math.max(0, currentLen - (b.maxY - b.minY));
      overlayOffsetY = Math.max(0, Math.min(rawW - currentLen, b.minY - extraY * 0.5));
    }
  }

  const existing = sheet.custom_layup || {};
  const splitOrientation = existing.splitOrientation || 'vertical';
  const defaultSplitPos = splitOrientation === 'vertical' ? sheetLength / 2 : sheetWidth / 2;
  const splitPos = existing.splitPos !== undefined ? existing.splitPos : defaultSplitPos;

  currentLayupState = {
    matKey: matKey,
    sheetIdx: sheetIdx,
    sheetLength: sheetLength,
    sheetWidth: sheetWidth,
    splitOrientation: splitOrientation,
    splitPos: splitPos,
    labelA: existing.labelA || (mat.face_material && mat.face_material.trim() ? mat.face_material.trim() : 'Laminate A'),
    labelB: existing.labelB || (mat.backer_material && mat.backer_material.trim() ? mat.backer_material.trim() : 'Laminate B'),
    grainDirection: mat.grain_direction || 'Horizontal',
    useFeetInches: existing.useFeetInches || false,
    precision: existing.precision || '16',
    hasExisting: !!sheet.custom_layup,
    sheetDrawing: sheetDrawing,
    overlayRotated: overlayRotated,
    overlayOffsetX: overlayOffsetX,
    overlayOffsetY: overlayOffsetY,
    showPartsOverlay: true
  };

  const modal = document.getElementById('layup-wizard-modal');
  const title = document.getElementById('layup-modal-title');
  const subtitle = document.getElementById('layup-modal-subtitle');
  const radioVert = document.getElementById('radio-split-vertical');
  const radioHorz = document.getElementById('radio-split-horizontal');
  const checkFeetInches = document.getElementById('check-feet-inches');
  const selectPrecision = document.getElementById('select-layup-precision');
  const revertBtn = document.getElementById('btn-revert-layup');
  const overlayDivider = document.getElementById('layup-parts-overlay-divider');
  const overlayGroup = document.getElementById('layup-parts-overlay-group');
  const checkShowParts = document.getElementById('check-layup-show-parts');

  if (title) title.textContent = `${mat.name} (Sheet ${sheetIdx + 1})`;
  if (subtitle) subtitle.textContent = `Current Sheet Size: ${sheetLength.toFixed(3)}" x ${sheetWidth.toFixed(3)}" | Core Substrate: ${mat.core_substrate || 'PB'} | Grain: ${currentLayupState.grainDirection}`;
  
  if (radioVert) radioVert.checked = currentLayupState.splitOrientation === 'vertical';
  if (radioHorz) radioHorz.checked = currentLayupState.splitOrientation === 'horizontal';
  if (checkFeetInches) checkFeetInches.checked = currentLayupState.useFeetInches;
  if (selectPrecision) selectPrecision.value = currentLayupState.precision;
  if (revertBtn) revertBtn.style.display = currentLayupState.hasExisting ? 'block' : 'none';
  if (overlayDivider) overlayDivider.style.display = sheetDrawing ? '' : 'none';
  if (overlayGroup) overlayGroup.style.display = sheetDrawing ? '' : 'none';
  if (checkShowParts) checkShowParts.checked = true;

  if (modal) {
    modal.classList.remove('hidden');
    if (typeof modal.showModal === 'function' && !modal.open) {
      modal.showModal();
    }
  }

  renderLayupKonvaCanvas();

  const closeFocusBtn = document.getElementById('btn-close-layup-modal');
  if (closeFocusBtn && typeof closeFocusBtn.focus === 'function') {
    closeFocusBtn.focus();
  }
}

function closeLayupModal() {
  const modal = document.getElementById('layup-wizard-modal');
  if (modal && modal.open && typeof modal.close === 'function') {
    modal.close();
  } else {
    cleanupLayupModalState();
  }
}

// Render Interactive Konva Canvas
function renderLayupKonvaCanvas() {
  if (!currentLayupState || typeof Konva === 'undefined') return;

  const container = document.getElementById('layup-konva-container');
  if (!container) return;

  if (layupKonvaStage) {
    layupKonvaStage.destroy();
    layupKonvaStage = null;
  }
  container.replaceChildren();

  const stageW = 640;
  const stageH = 390;

  layupKonvaStage = new Konva.Stage({
    container: 'layup-konva-container',
    width: stageW,
    height: stageH
  });

  const layer = new Konva.Layer();
  const stateObj = currentLayupState;
  const isDarkTheme = document.documentElement.classList.contains('dark');
  const palette = isDarkTheme ? {
    halfAFill: '#243447',
    halfBFill: '#2d3f54',
    halfStroke: 'rgba(138, 180, 248, 0.45)',
    accent: '#8ab4f8',
    extStroke: '#9aa0a6',
    dimText: '#e8eaed',
    grainColor: '#9aa0a6',
    pillBg: '#202124',
    pillStroke: '#8ab4f8',
    pillText: '#e8eaed',
    pillHoverBg: '#1d7cf2',
    pillHoverText: '#ffffff',
    handleBg: '#1d7cf2',
    handleStroke: '#ffffff',
    badgeBg: '#202124',
    badgeText: '#8ab4f8',
    badgeHoverBg: '#1d7cf2',
    badgeHoverText: '#ffffff',
    uiFont: 'Plus Jakarta Sans',
    monoFont: 'JetBrains Mono'
  } : {
    halfAFill: '#dbeafe',
    halfBFill: '#eff6ff',
    halfStroke: 'rgba(26, 115, 232, 0.45)',
    accent: '#1a73e8',
    extStroke: '#64748b',
    dimText: '#2d3748',
    grainColor: '#4a5568',
    pillBg: '#ffffff',
    pillStroke: '#1a73e8',
    pillText: '#1e293b',
    pillHoverBg: '#1d7cf2',
    pillHoverText: '#ffffff',
    handleBg: '#1d7cf2',
    handleStroke: '#ffffff',
    badgeBg: '#ffffff',
    badgeText: '#1a73e8',
    badgeHoverBg: '#1d7cf2',
    badgeHoverText: '#ffffff',
    uiFont: 'Plus Jakarta Sans',
    monoFont: 'JetBrains Mono'
  };

  const totalL = stateObj.sheetLength || 96;
  const totalW = stateObj.sheetWidth || 48;
  const isVert = stateObj.splitOrientation === 'vertical';
  const useFeetInches = stateObj.useFeetInches;

  const marginL = 60;
  const marginT = 45;
  const marginR = 105;
  const marginB = 55;

  const maxDrawW = stageW - marginL - marginR;
  const maxDrawH = stageH - marginT - marginB;

  const scale = Math.min(maxDrawW / totalL, maxDrawH / totalW);
  const sheetPxW = totalL * scale;
  const sheetPxH = totalW * scale;

  const originX = marginL + (maxDrawW - sheetPxW) / 2;
  const originY = marginT + (maxDrawH - sheetPxH) / 2;

  const maxSplit = isVert ? totalL : totalW;
  stateObj.splitPos = Math.max(1, Math.min(maxSplit - 1, stateObj.splitPos));

  // 1. Half A & Half B Rectangles
  const rectHalfA = new Konva.Rect({
    x: originX,
    y: originY,
    width: isVert ? stateObj.splitPos * scale : sheetPxW,
    height: isVert ? sheetPxH : stateObj.splitPos * scale,
    fill: palette.halfAFill,
    stroke: palette.halfStroke,
    strokeWidth: 1
  });

  const rectHalfB = new Konva.Rect({
    x: isVert ? originX + stateObj.splitPos * scale : originX,
    y: isVert ? originY : originY + stateObj.splitPos * scale,
    width: isVert ? sheetPxW - stateObj.splitPos * scale : sheetPxW,
    height: isVert ? sheetPxH : sheetPxH - stateObj.splitPos * scale,
    fill: palette.halfBFill,
    stroke: palette.halfStroke,
    strokeWidth: 1
  });

  layer.add(rectHalfA);
  layer.add(rectHalfB);

  // Outer Sheet Boundary
  const outerBorder = new Konva.Rect({
    x: originX,
    y: originY,
    width: sheetPxW,
    height: sheetPxH,
    stroke: palette.accent,
    strokeWidth: 1.5,
    cornerRadius: 2,
    listening: false
  });
  layer.add(outerBorder);

  // 1b. Ghost Nested Part / Saw Layout Overlay (Homag .mpr or Holzher Beam Saw cpout.*)
  if (stateObj.sheetDrawing && stateObj.showPartsOverlay) {
    const { group: overlayGroup } = createSheetGeometryGroup({
      Konva,
      drawing: stateObj.sheetDrawing,
      originX,
      originY,
      scale,
      viewWidth: totalL,
      viewHeight: totalW,
      rotated: !!stateObj.overlayRotated,
      offsetX: stateObj.overlayOffsetX || 0,
      offsetY: stateObj.overlayOffsetY || 0,
      mode: 'layup-overlay',
      visibility: { parts: true, secondary: true, drills: true, chop: false },
      clipToSheet: true,
      palette: getSheetKonvaPalette(isDarkTheme)
    });
    layer.add(overlayGroup);
  }

  // 2. Grain Direction Symbols (Horizontal or Vertical)
  let grain1Group = null;
  let grain2Group = null;

  function createKonvaGrain(dir) {
    if (dir === 'No Grain') return null;
    const gGroup = new Konva.Group({ listening: false });

    if (dir === 'Vertical') {
      // Vertical double-ended arrow
      const line = new Konva.Line({
        points: [0, -14, 0, 14],
        stroke: palette.grainColor,
        strokeWidth: 1.2
      });
      const tipTop = new Konva.Line({
        points: [-4, -9, 0, -14, 4, -9],
        stroke: palette.grainColor,
        strokeWidth: 1.2
      });
      const tipBottom = new Konva.Line({
        points: [-4, 9, 0, 14, 4, 9],
        stroke: palette.grainColor,
        strokeWidth: 1.2
      });
      const txt = new Konva.Text({
        x: 12,
        y: 12,
        text: 'Grain',
        fontSize: 9,
        fontFamily: palette.uiFont,
        fill: palette.grainColor,
        rotation: -90
      });
      gGroup.add(line, tipTop, tipBottom, txt);
    } else {
      // Horizontal double-ended arrow (default)
      const line = new Konva.Line({
        points: [-14, 0, 14, 0],
        stroke: palette.grainColor,
        strokeWidth: 1.2
      });
      const tipLeft = new Konva.Line({
        points: [-9, -4, -14, 0, -9, 4],
        stroke: palette.grainColor,
        strokeWidth: 1.2
      });
      const tipRight = new Konva.Line({
        points: [9, -4, 14, 0, 9, 4],
        stroke: palette.grainColor,
        strokeWidth: 1.2
      });
      const txt = new Konva.Text({
        x: -15,
        y: -14,
        width: 30,
        text: 'Grain',
        fontSize: 9,
        fontFamily: palette.uiFont,
        fill: palette.grainColor,
        align: 'center'
      });
      gGroup.add(line, tipLeft, tipRight, txt);
    }
    return gGroup;
  }

  if (stateObj.grainDirection !== 'No Grain') {
    grain1Group = createKonvaGrain(stateObj.grainDirection);
    grain2Group = createKonvaGrain(stateObj.grainDirection);
    if (grain1Group) layer.add(grain1Group);
    if (grain2Group) layer.add(grain2Group);
  }

  // 3. Clickable Pill Labels
  function createPill(labelText, isPillA) {
    const textStr = labelText || (isPillA ? 'Laminate A' : 'Laminate B');
    const pillGroup = new Konva.Group();

    const measurer = new Konva.Text({ text: textStr, fontSize: 12, fontFamily: palette.uiFont, fontStyle: 'bold' });
    const textW = Math.max(36, measurer.width());
    const pillW = textW + 24;
    const pillH = 26;

    const bg = new Konva.Rect({
      x: -pillW / 2,
      y: -pillH / 2,
      width: pillW,
      height: pillH,
      fill: palette.pillBg,
      stroke: palette.pillStroke,
      strokeWidth: 1.5,
      cornerRadius: 13,
      shadowColor: 'rgba(0,0,0,0.22)',
      shadowBlur: 6,
      shadowOffset: { x: 0, y: 2 }
    });

    const txt = new Konva.Text({
      x: -pillW / 2,
      y: -6,
      width: pillW,
      text: textStr,
      fontSize: 12,
      fontFamily: palette.uiFont,
      fontStyle: 'bold',
      fill: palette.pillText,
      align: 'center'
    });

    pillGroup.add(bg, txt);

    pillGroup.on('mouseover', () => {
      bg.fill(palette.pillHoverBg);
      txt.fill(palette.pillHoverText);
      layupKonvaStage.container().style.cursor = 'pointer';
      layer.batchDraw();
    });

    pillGroup.on('mouseout', () => {
      bg.fill(palette.pillBg);
      txt.fill(palette.pillText);
      layupKonvaStage.container().style.cursor = 'default';
      layer.batchDraw();
    });

    pillGroup.on('click tap', () => {
      const targetLabel = isPillA ? 'Laminate A' : 'Laminate B';
      const currentVal = isPillA ? stateObj.labelA : stateObj.labelB;
      const newVal = prompt(`Rename ${targetLabel}:`, currentVal);
      if (newVal !== null && newVal.trim()) {
        const cleanStr = newVal.trim();
        if (isPillA) stateObj.labelA = cleanStr;
        else stateObj.labelB = cleanStr;
        
        txt.text(cleanStr);
        const m = new Konva.Text({ text: cleanStr, fontSize: 12, fontFamily: palette.uiFont, fontStyle: 'bold' });
        const exactTextW = Math.max(36, m.width());
        const exactPillW = exactTextW + 24;

        bg.width(exactPillW);
        bg.x(-exactPillW / 2);
        txt.width(exactPillW);
        txt.x(-exactPillW / 2);
        updateDynamicVisuals(false);
      }
    });

    return { group: pillGroup, bg: bg, txt: txt };
  }

  const pill1Obj = createPill(stateObj.labelA, true);
  const pill2Obj = createPill(stateObj.labelB, false);
  layer.add(pill1Obj.group, pill2Obj.group);

  // 4. Fixed Dimension Lines (Top Length & Left Width)
  const topDimY = originY - 18;
  const topExt1 = new Konva.Line({ points: [originX, originY - 24, originX, originY], stroke: palette.extStroke, strokeWidth: 1 });
  const topExt2 = new Konva.Line({ points: [originX + sheetPxW, originY - 24, originX + sheetPxW, originY], stroke: palette.extStroke, strokeWidth: 1 });
  const topLine = new Konva.Line({ points: [originX, topDimY, originX + sheetPxW, topDimY], stroke: palette.accent, strokeWidth: 1 });
  const topTick1 = new Konva.Line({ points: [originX - 4, topDimY + 4, originX + 4, topDimY - 4], stroke: palette.accent, strokeWidth: 1.5 });
  const topTick2 = new Konva.Line({ points: [originX + sheetPxW - 4, topDimY + 4, originX + sheetPxW + 4, topDimY - 4], stroke: palette.accent, strokeWidth: 1.5 });
  
  const topText = new Konva.Text({
    x: originX,
    y: topDimY - 18,
    width: sheetPxW,
    text: formatLayupDimension(totalL, useFeetInches, stateObj.precision),
    fontSize: 13,
    fontFamily: palette.monoFont,
    fontStyle: 'bold',
    fill: palette.dimText,
    align: 'center'
  });
  layer.add(topExt1, topExt2, topLine, topTick1, topTick2, topText);

  const leftDimX = originX - 18;
  const leftExt1 = new Konva.Line({ points: [originX - 24, originY, originX, originY], stroke: palette.extStroke, strokeWidth: 1 });
  const leftExt2 = new Konva.Line({ points: [originX - 24, originY + sheetPxH, originX, originY + sheetPxH], stroke: palette.extStroke, strokeWidth: 1 });
  const leftLine = new Konva.Line({ points: [leftDimX, originY, leftDimX, originY + sheetPxH], stroke: palette.accent, strokeWidth: 1 });
  const leftTick1 = new Konva.Line({ points: [leftDimX - 4, originY + 4, leftDimX + 4, originY - 4], stroke: palette.accent, strokeWidth: 1.5 });
  const leftTick2 = new Konva.Line({ points: [leftDimX - 4, originY + sheetPxH + 4, leftDimX + 4, originY + sheetPxH - 4], stroke: palette.accent, strokeWidth: 1.5 });

  const leftText = new Konva.Text({
    x: leftDimX - 22,
    y: originY + sheetPxH / 2 + 12,
    text: formatLayupDimension(totalW, useFeetInches, stateObj.precision),
    fontSize: 13,
    fontFamily: palette.monoFont,
    fontStyle: 'bold',
    fill: palette.dimText,
    rotation: -90
  });
  layer.add(leftExt1, leftExt2, leftLine, leftTick1, leftTick2, leftText);

  // 5. Interactive Split Cut Line & Drag Handle
  const cutGroup = new Konva.Group({
    draggable: true,
    dragBoundFunc: function(pos) {
      if (isVert) {
        const minX = originX + 1 * scale;
        const maxX = originX + (totalL - 1) * scale;
        return {
          x: Math.max(minX, Math.min(maxX, pos.x)),
          y: originY
        };
      } else {
        const minY = originY + 1 * scale;
        const maxY = originY + (totalW - 1) * scale;
        return {
          x: originX,
          y: Math.max(minY, Math.min(maxY, pos.y))
        };
      }
    }
  });

  let cutLineShape, cutHandle;
  if (isVert) {
    cutLineShape = new Konva.Line({
      points: [0, 0, 0, sheetPxH],
      stroke: palette.accent,
      strokeWidth: 2,
      dash: [6, 4]
    });

    cutHandle = new Konva.Group({
      x: 0,
      y: sheetPxH / 2
    });
    const handleBg = new Konva.Rect({
      x: -12,
      y: -14,
      width: 24,
      height: 28,
      fill: palette.handleBg,
      stroke: palette.handleStroke,
      strokeWidth: 1.5,
      cornerRadius: 6,
      shadowColor: 'rgba(0,0,0,0.35)',
      shadowBlur: 5
    });
    const handleTxt = new Konva.Text({
      x: -12,
      y: -5,
      width: 24,
      text: '◀▶',
      fontSize: 9,
      fill: '#ffffff',
      align: 'center'
    });
    cutHandle.add(handleBg, handleTxt);
  } else {
    cutLineShape = new Konva.Line({
      points: [0, 0, sheetPxW, 0],
      stroke: palette.accent,
      strokeWidth: 2,
      dash: [6, 4]
    });

    cutHandle = new Konva.Group({
      x: sheetPxW / 2,
      y: 0
    });
    const handleBg = new Konva.Rect({
      x: -14,
      y: -12,
      width: 28,
      height: 24,
      fill: palette.handleBg,
      stroke: palette.handleStroke,
      strokeWidth: 1.5,
      cornerRadius: 6,
      shadowColor: 'rgba(0,0,0,0.35)',
      shadowBlur: 5
    });
    const handleTxt = new Konva.Text({
      x: -14,
      y: -5,
      width: 28,
      text: '▲▼',
      fontSize: 9,
      fill: '#ffffff',
      align: 'center'
    });
    cutHandle.add(handleBg, handleTxt);
  }

  cutGroup.add(cutLineShape, cutHandle);

  cutGroup.on('mouseover', () => {
    layupKonvaStage.container().style.cursor = isVert ? 'ew-resize' : 'ns-resize';
  });
  cutGroup.on('mouseout', () => {
    layupKonvaStage.container().style.cursor = 'default';
  });

  cutGroup.on('dragmove', () => {
    if (isVert) {
      const curX = cutGroup.x();
      stateObj.splitPos = Math.max(1, Math.min(totalL - 1, (curX - originX) / scale));
    } else {
      const curY = cutGroup.y();
      stateObj.splitPos = Math.max(1, Math.min(totalW - 1, (curY - originY) / scale));
    }
    updateDynamicVisuals(true);
  });

  cutGroup.on('dragend', () => {
    updateDynamicVisuals(false);
  });

  layer.add(cutGroup);

  // 6. Split Dimension Annotations & Badges
  let d1Line, d1Tick1, d1Tick2, d1Badge, d1Bg, d1Txt;
  let d2Line, d2Tick1, d2Tick2, d2Badge, d2Bg, d2Txt;

  const splitDimY = originY + sheetPxH + 18;
  const splitDimX = originX + sheetPxW + 18;

  if (isVert) {
    d1Line = new Konva.Line({ points: [0, 0, 0, 0], stroke: palette.accent, strokeWidth: 1 });
    d1Tick1 = new Konva.Line({ points: [originX - 4, splitDimY + 4, originX + 4, splitDimY - 4], stroke: palette.accent, strokeWidth: 1.5 });
    d1Tick2 = new Konva.Line({ points: [0, 0, 0, 0], stroke: palette.accent, strokeWidth: 1.5 });
    
    d1Badge = new Konva.Group();
    d1Bg = new Konva.Rect({ x: -40, y: -10, width: 80, height: 20, fill: palette.badgeBg, stroke: palette.accent, strokeWidth: 1, cornerRadius: 5 });
    d1Txt = new Konva.Text({ x: -40, y: -5, width: 80, text: '', fontSize: 11, fontFamily: palette.monoFont, fontStyle: 'bold', fill: palette.badgeText, align: 'center' });
    d1Badge.add(d1Bg, d1Txt);

    d1Badge.on('mouseover', () => { d1Bg.fill(palette.badgeHoverBg); d1Txt.fill(palette.badgeHoverText); layupKonvaStage.container().style.cursor = 'pointer'; layer.batchDraw(); });
    d1Badge.on('mouseout', () => { d1Bg.fill(palette.badgeBg); d1Txt.fill(palette.badgeText); layupKonvaStage.container().style.cursor = 'default'; layer.batchDraw(); });
    d1Badge.on('click tap', () => {
      const defaultStr = formatLayupDimension(stateObj.splitPos, false, stateObj.precision).replace(/"/g, '');
      const val = prompt(`Enter exact length for left laminate (e.g. 45-5/8 or 45.625):`, defaultStr);
      if (val !== null) {
        const num = parseDimensionInput(val);
        if (!isNaN(num) && num > 0 && num < totalL) {
          stateObj.splitPos = num;
          updateDynamicVisuals(false);
        } else {
          showToast('Invalid Input', `Value must be between 1 and ${formatLayupDimension(totalL - 1, false, stateObj.precision)}.`, 'warning');
        }
      }
    });

    d2Line = new Konva.Line({ points: [0, 0, 0, 0], stroke: palette.accent, strokeWidth: 1 });
    d2Tick1 = new Konva.Line({ points: [0, 0, 0, 0], stroke: palette.accent, strokeWidth: 1.5 });
    d2Tick2 = new Konva.Line({ points: [originX + sheetPxW - 4, splitDimY + 4, originX + sheetPxW + 4, splitDimY - 4], stroke: palette.accent, strokeWidth: 1.5 });

    d2Badge = new Konva.Group();
    d2Bg = new Konva.Rect({ x: -40, y: -10, width: 80, height: 20, fill: palette.badgeBg, stroke: palette.accent, strokeWidth: 1, cornerRadius: 5 });
    d2Txt = new Konva.Text({ x: -40, y: -5, width: 80, text: '', fontSize: 11, fontFamily: palette.monoFont, fontStyle: 'bold', fill: palette.badgeText, align: 'center' });
    d2Badge.add(d2Bg, d2Txt);

    d2Badge.on('mouseover', () => { d2Bg.fill(palette.badgeHoverBg); d2Txt.fill(palette.badgeHoverText); layupKonvaStage.container().style.cursor = 'pointer'; layer.batchDraw(); });
    d2Badge.on('mouseout', () => { d2Bg.fill(palette.badgeBg); d2Txt.fill(palette.badgeText); layupKonvaStage.container().style.cursor = 'default'; layer.batchDraw(); });
    d2Badge.on('click tap', () => {
      const curRight = totalL - stateObj.splitPos;
      const defaultStr = formatLayupDimension(curRight, false, stateObj.precision).replace(/"/g, '');
      const val = prompt(`Enter exact length for right laminate (e.g. 45-5/8 or 45.625):`, defaultStr);
      if (val !== null) {
        const num = parseDimensionInput(val);
        if (!isNaN(num) && num > 0 && num < totalL) {
          stateObj.splitPos = totalL - num;
          updateDynamicVisuals(false);
        } else {
          showToast('Invalid Input', `Value must be between 1 and ${formatLayupDimension(totalL - 1, false, stateObj.precision)}.`, 'warning');
        }
      }
    });

    layer.add(d1Line, d1Tick1, d1Tick2, d1Badge, d2Line, d2Tick1, d2Tick2, d2Badge);
  } else {
    d1Line = new Konva.Line({ points: [0, 0, 0, 0], stroke: palette.accent, strokeWidth: 1 });
    d1Tick1 = new Konva.Line({ points: [splitDimX - 4, originY + 4, splitDimX + 4, originY - 4], stroke: palette.accent, strokeWidth: 1.5 });
    d1Tick2 = new Konva.Line({ points: [0, 0, 0, 0], stroke: palette.accent, strokeWidth: 1.5 });

    d1Badge = new Konva.Group();
    d1Bg = new Konva.Rect({ x: 4, y: -10, width: 78, height: 20, fill: palette.badgeBg, stroke: palette.accent, strokeWidth: 1, cornerRadius: 5 });
    d1Txt = new Konva.Text({ x: 4, y: -5, width: 78, text: '', fontSize: 11, fontFamily: palette.monoFont, fontStyle: 'bold', fill: palette.badgeText, align: 'center' });
    d1Badge.add(d1Bg, d1Txt);

    d1Badge.on('mouseover', () => { d1Bg.fill(palette.badgeHoverBg); d1Txt.fill(palette.badgeHoverText); layupKonvaStage.container().style.cursor = 'pointer'; layer.batchDraw(); });
    d1Badge.on('mouseout', () => { d1Bg.fill(palette.badgeBg); d1Txt.fill(palette.badgeText); layupKonvaStage.container().style.cursor = 'default'; layer.batchDraw(); });
    d1Badge.on('click tap', () => {
      const defaultStr = formatLayupDimension(stateObj.splitPos, false, stateObj.precision).replace(/"/g, '');
      const val = prompt(`Enter exact width for top laminate (e.g. 24-1/2 or 24.5):`, defaultStr);
      if (val !== null) {
        const num = parseDimensionInput(val);
        if (!isNaN(num) && num > 0 && num < totalW) {
          stateObj.splitPos = num;
          updateDynamicVisuals(false);
        } else {
          showToast('Invalid Input', `Value must be between 1 and ${formatLayupDimension(totalW - 1, false, stateObj.precision)}.`, 'warning');
        }
      }
    });

    d2Line = new Konva.Line({ points: [0, 0, 0, 0], stroke: palette.accent, strokeWidth: 1 });
    d2Tick1 = new Konva.Line({ points: [0, 0, 0, 0], stroke: palette.accent, strokeWidth: 1.5 });
    d2Tick2 = new Konva.Line({ points: [splitDimX - 4, originY + sheetPxH + 4, splitDimX + 4, originY + sheetPxH - 4], stroke: palette.accent, strokeWidth: 1.5 });

    d2Badge = new Konva.Group();
    d2Bg = new Konva.Rect({ x: 4, y: -10, width: 78, height: 20, fill: palette.badgeBg, stroke: palette.accent, strokeWidth: 1, cornerRadius: 5 });
    d2Txt = new Konva.Text({ x: 4, y: -5, width: 78, text: '', fontSize: 11, fontFamily: palette.monoFont, fontStyle: 'bold', fill: palette.badgeText, align: 'center' });
    d2Badge.add(d2Bg, d2Txt);

    d2Badge.on('mouseover', () => { d2Bg.fill(palette.badgeHoverBg); d2Txt.fill(palette.badgeHoverText); layupKonvaStage.container().style.cursor = 'pointer'; layer.batchDraw(); });
    d2Badge.on('mouseout', () => { d2Bg.fill(palette.badgeBg); d2Txt.fill(palette.badgeText); layupKonvaStage.container().style.cursor = 'default'; layer.batchDraw(); });
    d2Badge.on('click tap', () => {
      const curBottom = totalW - stateObj.splitPos;
      const defaultStr = formatLayupDimension(curBottom, false, stateObj.precision).replace(/"/g, '');
      const val = prompt(`Enter exact width for bottom laminate (e.g. 24-1/2 or 24.5):`, defaultStr);
      if (val !== null) {
        const num = parseDimensionInput(val);
        if (!isNaN(num) && num > 0 && num < totalW) {
          stateObj.splitPos = totalW - num;
          updateDynamicVisuals(false);
        } else {
          showToast('Invalid Input', `Value must be between 1 and ${formatLayupDimension(totalW - 1, false, stateObj.precision)}.`, 'warning');
        }
      }
    });

    layer.add(d1Line, d1Tick1, d1Tick2, d1Badge, d2Line, d2Tick1, d2Tick2, d2Badge);
  }

  // 6b. Leader Line Shapes for Small Space Halves
  const leader1Dot = new Konva.Circle({ radius: 3, fill: palette.accent, listening: false, visible: false });
  const leader1Line = new Konva.Line({ points: [0,0,0,0,0,0], stroke: palette.accent, strokeWidth: 1.5, listening: false, visible: false });
  const leader2Dot = new Konva.Circle({ radius: 3, fill: palette.accent, listening: false, visible: false });
  const leader2Line = new Konva.Line({ points: [0,0,0,0,0,0], stroke: palette.accent, strokeWidth: 1.5, listening: false, visible: false });
  layer.add(leader1Line, leader1Dot, leader2Line, leader2Dot);

  // 7. Dynamic Updater (mutates shape properties smoothly without destroying stage)
  function updateDynamicVisuals(isDragging) {
    const curSplit = stateObj.splitPos;
    const curSplitPx = curSplit * scale;
    const p1W = pill1Obj.bg.width();
    const p2W = pill2Obj.bg.width();

    if (isVert) {
      if (!isDragging) {
        cutGroup.position({ x: originX + curSplitPx, y: originY });
      }

      rectHalfA.width(curSplitPx);
      rectHalfB.x(originX + curSplitPx);
      rectHalfB.width(sheetPxW - curSplitPx);

      const isSmall1 = curSplitPx < p1W + 10;
      const isSmall2 = (sheetPxW - curSplitPx) < p2W + 10;

      // Half 1 Leader Line vs Centered Pill
      if (isSmall1) {
        const tx1 = originX + curSplitPx / 2;
        const ty1 = originY + sheetPxH / 2;
        const ex1 = tx1 - 22;
        const ey1 = ty1 - 32;
        const sx1 = ex1 - 28;

        leader1Dot.position({ x: tx1, y: ty1 }).show();
        leader1Line.points([tx1, ty1, ex1, ey1, sx1, ey1]).show();
        pill1Obj.group.position({ x: sx1 - p1W / 2, y: ey1 });
      } else {
        leader1Dot.hide();
        leader1Line.hide();
        const pillOffset = (stateObj.grainDirection !== 'No Grain') ? -14 : 0;
        pill1Obj.group.position({ x: originX + curSplitPx / 2, y: originY + sheetPxH / 2 + pillOffset });
      }

      // Half 2 Leader Line vs Centered Pill
      if (isSmall2) {
        const tx2 = originX + curSplitPx + (sheetPxW - curSplitPx) / 2;
        const ty2 = originY + sheetPxH / 2;
        const ex2 = tx2 + 22;
        const ey2 = ty2 - 32;
        const sx2 = ex2 + 28;

        leader2Dot.position({ x: tx2, y: ty2 }).show();
        leader2Line.points([tx2, ty2, ex2, ey2, sx2, ey2]).show();
        pill2Obj.group.position({ x: sx2 + p2W / 2, y: ey2 });
      } else {
        leader2Dot.hide();
        leader2Line.hide();
        const pillOffset = (stateObj.grainDirection !== 'No Grain') ? -14 : 0;
        pill2Obj.group.position({ x: originX + curSplitPx + (sheetPxW - curSplitPx) / 2, y: originY + sheetPxH / 2 + pillOffset });
      }

      if (grain1Group && grain2Group) {
        grain1Group.position({ x: originX + curSplitPx / 2, y: originY + sheetPxH / 2 + 25 });
        grain2Group.position({ x: originX + curSplitPx + (sheetPxW - curSplitPx) / 2, y: originY + sheetPxH / 2 + 25 });
      }

      d1Line.points([originX, splitDimY, originX + curSplitPx, splitDimY]);
      d1Tick2.points([originX + curSplitPx - 4, splitDimY + 4, originX + curSplitPx + 4, splitDimY - 4]);
      d1Badge.position({ x: originX + curSplitPx / 2, y: splitDimY + 12 });
      d1Txt.text(formatLayupDimension(curSplit, useFeetInches, stateObj.precision));

      d2Line.points([originX + curSplitPx, splitDimY, originX + sheetPxW, splitDimY]);
      d2Tick1.points([originX + curSplitPx - 4, splitDimY + 4, originX + curSplitPx + 4, splitDimY - 4]);
      d2Badge.position({ x: originX + curSplitPx + (sheetPxW - curSplitPx) / 2, y: splitDimY + 12 });
      d2Txt.text(formatLayupDimension(totalL - curSplit, useFeetInches, stateObj.precision));
    } else {
      if (!isDragging) {
        cutGroup.position({ x: originX, y: originY + curSplitPx });
      }

      rectHalfA.height(curSplitPx);
      rectHalfB.y(originY + curSplitPx);
      rectHalfB.height(sheetPxH - curSplitPx);

      const isSmall1 = curSplitPx < 26;
      const isSmall2 = (sheetPxH - curSplitPx) < 26;

      // Half 1 Leader Line vs Centered Pill
      if (isSmall1) {
        const tx1 = originX + sheetPxW / 2;
        const ty1 = originY + curSplitPx / 2;
        const ex1 = tx1 + p1W / 2 + 20;
        const ey1 = ty1 - 25;
        const sx1 = ex1 + 25;

        leader1Dot.position({ x: tx1, y: ty1 }).show();
        leader1Line.points([tx1, ty1, ex1, ey1, sx1, ey1]).show();
        pill1Obj.group.position({ x: sx1 + p1W / 2, y: ey1 });
      } else {
        leader1Dot.hide();
        leader1Line.hide();
        pill1Obj.group.position({ x: originX + sheetPxW / 2, y: originY + curSplitPx / 2 });
      }

      // Half 2 Leader Line vs Centered Pill
      if (isSmall2) {
        const tx2 = originX + sheetPxW / 2;
        const ty2 = originY + curSplitPx + (sheetPxH - curSplitPx) / 2;
        const ex2 = tx2 + p2W / 2 + 20;
        const ey2 = ty2 + 25;
        const sx2 = ex2 + 25;

        leader2Dot.position({ x: tx2, y: ty2 }).show();
        leader2Line.points([tx2, ty2, ex2, ey2, sx2, ey2]).show();
        pill2Obj.group.position({ x: sx2 + p2W / 2, y: ey2 });
      } else {
        leader2Dot.hide();
        leader2Line.hide();
        pill2Obj.group.position({ x: originX + sheetPxW / 2, y: originY + curSplitPx + (sheetPxH - curSplitPx) / 2 });
      }

      if (grain1Group && grain2Group) {
        grain1Group.position({ x: originX + sheetPxW / 2 + p1W / 2 + 28, y: originY + curSplitPx / 2 });
        grain2Group.position({ x: originX + sheetPxW / 2 + p2W / 2 + 28, y: originY + curSplitPx + (sheetPxH - curSplitPx) / 2 });
      }

      d1Line.points([splitDimX, originY, splitDimX, originY + curSplitPx]);
      d1Tick2.points([splitDimX - 4, originY + curSplitPx + 4, splitDimX + 4, originY + curSplitPx - 4]);
      d1Badge.position({ x: splitDimX + 4, y: originY + curSplitPx / 2 });
      d1Txt.text(formatLayupDimension(curSplit, useFeetInches, stateObj.precision));

      d2Line.points([splitDimX, originY + curSplitPx, splitDimX, originY + sheetPxH]);
      d2Tick1.points([splitDimX - 4, originY + curSplitPx + 4, splitDimX + 4, originY + curSplitPx - 4]);
      d2Badge.position({ x: splitDimX + 4, y: originY + curSplitPx + (sheetPxH - curSplitPx) / 2 });
      d2Txt.text(formatLayupDimension(totalW - curSplit, useFeetInches, stateObj.precision));
    }

    layer.batchDraw();
  }

  // Initial draw
  updateDynamicVisuals(false);
  layupKonvaStage.add(layer);
}

function attachDialogLightDismiss(modal) {
  if (!modal || 'closedBy' in HTMLDialogElement.prototype) return;
  let pressedOutside = false;
  const isOutsideDialogSurface = (e) => {
    const surface = modal.querySelector('.layup-wizard-dialog') || modal;
    const r = surface.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  modal.addEventListener('pointerdown', (e) => {
    pressedOutside = isOutsideDialogSurface(e);
  });
  modal.addEventListener('pointerup', (e) => {
    if (pressedOutside && isOutsideDialogSurface(e) && modal.open) {
      modal.close();
    }
  });
}

// Initialize Lay-Up Wizard Modal event listeners
function initLayupWizardModalEvents() {
  const closeBtn = document.getElementById('btn-close-layup-modal');
  const cancelBtn = document.getElementById('btn-cancel-layup');
  const confirmBtn = document.getElementById('btn-confirm-layup');
  const revertBtn = document.getElementById('btn-revert-layup');
  const radioVert = document.getElementById('radio-split-vertical');
  const radioHorz = document.getElementById('radio-split-horizontal');
  const checkFeetInches = document.getElementById('check-feet-inches');
  const checkShowParts = document.getElementById('check-layup-show-parts');
  const selectPrecision = document.getElementById('select-layup-precision');
  const modal = document.getElementById('layup-wizard-modal');

  if (closeBtn) closeBtn.addEventListener('click', closeLayupModal);
  if (cancelBtn) cancelBtn.addEventListener('click', closeLayupModal);

  if (modal) {
    modal.addEventListener('close', cleanupLayupModalState);
    modal.addEventListener('cancel', (e) => {
      // Ignore cancel events bubbling up from nested file inputs
      if (e.target !== modal) return;
    });
    attachDialogLightDismiss(modal);
  }

  if (checkShowParts) {
    checkShowParts.addEventListener('change', () => {
      if (currentLayupState) {
        currentLayupState.showPartsOverlay = checkShowParts.checked;
        renderLayupKonvaCanvas();
      }
    });
  }

  if (radioVert) {
    radioVert.addEventListener('change', () => {
      if (radioVert.checked && currentLayupState) {
        currentLayupState.splitOrientation = 'vertical';
        currentLayupState.splitPos = currentLayupState.sheetLength / 2;
        renderLayupKonvaCanvas();
      }
    });
  }

  if (radioHorz) {
    radioHorz.addEventListener('change', () => {
      if (radioHorz.checked && currentLayupState) {
        currentLayupState.splitOrientation = 'horizontal';
        currentLayupState.splitPos = currentLayupState.sheetWidth / 2;
        renderLayupKonvaCanvas();
      }
    });
  }

  if (checkFeetInches) {
    checkFeetInches.addEventListener('change', () => {
      if (currentLayupState) {
        currentLayupState.useFeetInches = checkFeetInches.checked;
        renderLayupKonvaCanvas();
      }
    });
  }

  if (selectPrecision) {
    selectPrecision.addEventListener('change', () => {
      if (currentLayupState) {
        currentLayupState.precision = selectPrecision.value;
        renderLayupKonvaCanvas();
      }
    });
  }

  if (confirmBtn) {
    confirmBtn.addEventListener('click', () => {
      if (!currentLayupState) return;
      const mat = state.materials[currentLayupState.matKey];
      if (!mat || !mat.sheets || !mat.sheets[currentLayupState.sheetIdx]) return;
      const sheet = mat.sheets[currentLayupState.sheetIdx];
      const savedMatKey = currentLayupState.matKey;
      const savedSheetIdx = currentLayupState.sheetIdx;
      const savedSheetNum = savedSheetIdx + 1;

      sheet.custom_layup = {
        splitOrientation: currentLayupState.splitOrientation,
        splitPos: currentLayupState.splitPos,
        sheetLength: currentLayupState.sheetLength,
        sheetWidth: currentLayupState.sheetWidth,
        labelA: currentLayupState.labelA,
        labelB: currentLayupState.labelB,
        grainDirection: currentLayupState.grainDirection,
        useFeetInches: currentLayupState.useFeetInches,
        precision: currentLayupState.precision,
        runFileName: sheet.fileName || ''
      };

      closeLayupModal();
      buildWizard();
      updateDatabasePreview();
      renderPullSheetReport();
      saveSessionCache();
      showToast('Custom Lay-Up Saved', `Saved custom lay-up for ${mat.name} (Sheet ${savedSheetNum}).`, 'success');
      const rebuiltTrigger = Array.from(document.querySelectorAll('.btn-custom-layup')).find(
        btn => btn.getAttribute('data-mat-key') === savedMatKey && btn.getAttribute('data-sheet-idx') === String(savedSheetIdx)
      );
      if (rebuiltTrigger) rebuiltTrigger.focus();
    });
  }

  if (revertBtn) {
    revertBtn.addEventListener('click', () => {
      if (!currentLayupState) return;
      const mat = state.materials[currentLayupState.matKey];
      if (!mat || !mat.sheets || !mat.sheets[currentLayupState.sheetIdx]) return;
      const sheet = mat.sheets[currentLayupState.sheetIdx];
      const revertedMatKey = currentLayupState.matKey;
      const revertedSheetIdx = currentLayupState.sheetIdx;
      const revertedSheetNum = revertedSheetIdx + 1;

      delete sheet.custom_layup;

      closeLayupModal();
      buildWizard();
      updateDatabasePreview();
      renderPullSheetReport();
      saveSessionCache();
      showToast('Lay-Up Reverted', `Reverted ${mat.name} (Sheet ${revertedSheetNum}) to original lay-up.`, 'info');
      const rebuiltTrigger = Array.from(document.querySelectorAll('.btn-custom-layup')).find(
        btn => btn.getAttribute('data-mat-key') === revertedMatKey && btn.getAttribute('data-sheet-idx') === String(revertedSheetIdx)
      );
      if (rebuiltTrigger) rebuiltTrigger.focus();
    });
  }
}

// ==========================================
// Homag MPR 2D Sheet Preview Modal (Konva.js)
// ==========================================

let mprPreviewStage = null;
let currentMPRPreviewState = null;

function cleanupMPRPreviewState() {
  const modal = document.getElementById('mpr-preview-modal');
  if (modal) modal.classList.add('hidden');
  if (mprPreviewStage) {
    mprPreviewStage.destroy();
    mprPreviewStage = null;
  }
  currentMPRPreviewState = null;
}

function closeMPRPreviewModal() {
  const modal = document.getElementById('mpr-preview-modal');
  if (modal && modal.open && typeof modal.close === 'function') {
    modal.close();
  } else {
    cleanupMPRPreviewState();
  }
}

function renderSheetPreviewMetrics(drawing, resolvedDims) {
  const metricsEl = document.getElementById('mpr-preview-metrics');
  if (!metricsEl || !drawing) return;

  const isCpout = drawing.sourceType === 'cpout';
  const netStr = `${drawing.net_length.toFixed(2)}" × ${drawing.net_width.toFixed(2)}"`;
  const pullStr = `${resolvedDims.finX.toFixed(1)}" × ${resolvedDims.finY.toFixed(1)}"`;

  const pills = [];
  if (isCpout) {
    const meta = drawing.sawMeta || {};
    const partCount = meta.partCount !== undefined
      ? meta.partCount
      : drawing.contours.filter(c => c.category === 'part').length;
    const offcutCount = meta.offcutCount !== undefined
      ? meta.offcutCount
      : drawing.contours.filter(c => c.category === 'secondary').length;
    const ripLabel = meta.ripDir === 'S'
      ? 'Crosswise (S)'
      : meta.ripDir === 'L'
        ? 'Lengthwise (L)'
        : (meta.ripDir || 'L');
    const kerfVal = Number.isFinite(meta.kerfRip) ? meta.kerfRip.toFixed(2) : '0.00';

    pills.push(
      `<span class="mpr-trim-pill">Parts: ${partCount}${offcutCount > 0 ? ` · Offcuts: ${offcutCount}` : ''}</span>`,
      `<span class="mpr-trim-pill">Rip: ${escapeHtml(ripLabel)} · Kerf: ${escapeHtml(kerfVal)}"</span>`
    );
  } else {
    const partCount = drawing.contours.filter(c => c.category === 'part').length;
    const drillCount = drawing.drills ? drawing.drills.length : 0;
    const horizDrillCount = drawing.horizontalDrills ? drawing.horizontalDrills.length : 0;
    pills.push(
      `<span class="mpr-trim-pill">Parts: ${partCount}${drillCount > 0 ? ` · Drills: ${drillCount}` : ''}${horizDrillCount > 0 ? ` · Edge Bores: ${horizDrillCount}` : ''}</span>`
    );
  }

  pills.push(
    `<span class="mpr-trim-pill">Net Cut: ${escapeHtml(netStr)}</span>`,
    `<span class="mpr-trim-pill">Pull Size: ${escapeHtml(pullStr)}</span>`
  );

  if (drawing.trimEdges) {
    const edgeLabels = [
      ['left', 'Left (X=0)'],
      ['right', 'Right (X=L)'],
      ['bottom', 'Bottom (Y=0)'],
      ['top', 'Top (Y=W)'],
    ];
    for (let i = 0; i < edgeLabels.length; i++) {
      const [key, label] = edgeLabels[i];
      const val = drawing.trimEdges[key];
      const ok = val > 0.01;
      pills.push(
        `<span class="mpr-trim-pill ${ok ? 'ok' : 'warn'}">${escapeHtml(label)}: ${val.toFixed(2)}" ${ok ? '✓' : '✕'}</span>`
      );
    }
  }

  metricsEl.innerHTML = pills.join('');
}

function setPreviewToggleAvailability(checkboxId, wrapId, available, defaultChecked) {
  const cb = document.getElementById(checkboxId);
  const wrap = document.getElementById(wrapId);
  if (!cb) return false;
  cb.disabled = !available;
  cb.checked = available ? defaultChecked : false;
  if (wrap) wrap.classList.toggle('is-disabled', !available);
  return cb.checked;
}

function openSheetPreviewModal(matKey, sheetIdx) {
  const mat = state.materials[matKey];
  if (!mat || !mat.sheets || !mat.sheets[sheetIdx]) return;
  const sheet = mat.sheets[sheetIdx];
  const drawing = getCachedSheetDrawing(mat, sheet);
  if (!drawing) {
    showToast('Preview Unavailable', '2D sheet preview is available for Homag .mpr and Beam Saw CPOUT pattern files.', 'info');
    return;
  }

  const resolvedDims = resolveSheetDimensions(sheet, mat);
  const modal = document.getElementById('mpr-preview-modal');
  const badgeEl = document.getElementById('mpr-preview-badge');
  const title = document.getElementById('mpr-preview-title');
  const subtitle = document.getElementById('mpr-preview-subtitle');
  const container = document.getElementById('mpr-preview-konva-container');
  const secondaryLabelEl = document.getElementById('label-preview-secondary');
  const chopLabelEl = document.getElementById('label-preview-chop');
  const drillsWrapEl = document.getElementById('wrap-preview-drills');
  if (!modal || !container || typeof Konva === 'undefined') return;

  if (mprPreviewStage) {
    mprPreviewStage.destroy();
    mprPreviewStage = null;
  }
  container.replaceChildren();

  const isCpout = drawing.sourceType === 'cpout';
  if (badgeEl) badgeEl.textContent = isCpout ? 'Holzher Beam Saw Sheet Preview' : 'Homag MPR Sheet Preview';
  if (secondaryLabelEl) secondaryLabelEl.textContent = isCpout ? 'Offcuts / Drops' : 'Grooves & Bevels';
  if (chopLabelEl) chopLabelEl.textContent = isCpout ? 'Saw Kerf Cuts' : 'Chop Cuts';
  if (drillsWrapEl) drillsWrapEl.style.display = isCpout ? 'none' : '';

  const hasSecondary = drawing.contours.some(c => c.category === 'secondary');
  const hasDrills = !isCpout && ((drawing.drills && drawing.drills.length > 0) || (drawing.horizontalDrills && drawing.horizontalDrills.length > 0));
  const hasChop = drawing.contours.some(c => c.category === 'chop');

  const showCrop = setPreviewToggleAvailability('check-preview-crop', 'wrap-preview-crop', true, true);
  const showSecondary = setPreviewToggleAvailability('check-preview-secondary', 'wrap-preview-secondary', hasSecondary, hasSecondary);
  const showDrills = setPreviewToggleAvailability('check-preview-drills', 'wrap-preview-drills', hasDrills, hasDrills);
  const showChop = setPreviewToggleAvailability('check-preview-chop', 'wrap-preview-chop', hasChop, false);

  if (title) title.textContent = `${mat.name} — Sheet ${sheetIdx + 1} (${sheet.fileName || 'Nest'})`;
  if (subtitle) {
    subtitle.textContent = `Raw: ${resolvedDims.rawX.toFixed(1)}" × ${resolvedDims.rawY.toFixed(1)}" | Pull: ${resolvedDims.finX.toFixed(1)}" × ${resolvedDims.finY.toFixed(1)}" | Trim: ${drawing.hasTrim ? 'All 4 Edges ✓' : 'Edge Touching ✕'}`;
  }

  renderSheetPreviewMetrics(drawing, resolvedDims);

  modal.classList.remove('hidden');
  if (typeof modal.showModal === 'function' && !modal.open) {
    modal.showModal();
  }

  const isDarkTheme = document.documentElement.classList.contains('dark');
  const rendered = renderSheetPreviewStage({
    Konva,
    container: 'mpr-preview-konva-container',
    drawing,
    resolvedDims,
    visibility: {
      crop: showCrop,
      parts: true,
      secondary: showSecondary,
      drills: showDrills,
      chop: showChop,
    },
    isDark: isDarkTheme,
  });

  mprPreviewStage = rendered.stage;
  currentMPRPreviewState = {
    matKey,
    sheetIdx,
    layer: rendered.layer,
    geometryShapes: rendered.geometryShapes,
    cropBoxGroup: rendered.cropBoxGroup,
  };

  const closeFocusBtn = document.getElementById('btn-close-mpr-preview');
  if (closeFocusBtn && typeof closeFocusBtn.focus === 'function') {
    closeFocusBtn.focus();
  }
}

function initMPRPreviewModalEvents() {
  const modal = document.getElementById('mpr-preview-modal');
  const closeBtn = document.getElementById('btn-close-mpr-preview');
  const closeFooterBtn = document.getElementById('btn-close-mpr-preview-footer');
  const openLayupBtn = document.getElementById('btn-preview-open-layup');

  if (closeBtn) closeBtn.addEventListener('click', closeMPRPreviewModal);
  if (closeFooterBtn) closeFooterBtn.addEventListener('click', closeMPRPreviewModal);

  if (modal) {
    modal.addEventListener('close', cleanupMPRPreviewState);
    attachDialogLightDismiss(modal);
  }

  const layerToggles = [
    ['check-preview-crop', () => currentMPRPreviewState && currentMPRPreviewState.cropBoxGroup],
    ['check-preview-secondary', () => currentMPRPreviewState && currentMPRPreviewState.geometryShapes.secondary],
    ['check-preview-drills', () => currentMPRPreviewState && currentMPRPreviewState.geometryShapes.drills],
    ['check-preview-chop', () => currentMPRPreviewState && currentMPRPreviewState.geometryShapes.chop],
  ];

  for (let i = 0; i < layerToggles.length; i++) {
    const [id, getNode] = layerToggles[i];
    const el = document.getElementById(id);
    if (!el) continue;
    el.addEventListener('change', () => {
      const node = getNode();
      if (node && currentMPRPreviewState && currentMPRPreviewState.layer) {
        node.visible(el.checked);
        currentMPRPreviewState.layer.batchDraw();
      }
    });
  }

  if (openLayupBtn) {
    openLayupBtn.addEventListener('click', () => {
      if (!currentMPRPreviewState) return;
      const { matKey, sheetIdx } = currentMPRPreviewState;
      closeMPRPreviewModal();
      openLayupWizard(matKey, sheetIdx);
    });
  }
}

if (typeof window !== 'undefined') {
  window.openSheetPreviewModal = openSheetPreviewModal;
  window.openMPRPreviewModal = openSheetPreviewModal;
  window.parseMPRDrawing = parseMPRDrawing;
  window.parseCPOUTDrawing = parseCPOUTDrawing;
}


