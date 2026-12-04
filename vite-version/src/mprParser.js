// ==========================================
// Homag / Weeke WoodWOP (*.mpr) Geometry Parser
// ==========================================

const ROUND_FACTOR = 10000;
const round4 = (val) => Math.round(val * ROUND_FACTOR) / ROUND_FACTOR;

const EMPTY_RESULT = Object.freeze({
  raw_max_x: 0,
  raw_max_y: 0,
  thickness: 0,
  net_length: 0,
  net_width: 0,
  hasTrim: false,
  bounds: null,
  units: 'mm',
});

/**
 * Strip surrounding double quotes and outer whitespace from an MPR field value.
 */
function unquote(value) {
  const s = value.trim();
  if (s.length >= 2 && s.charCodeAt(0) === 34 && s.charCodeAt(s.length - 1) === 34) {
    return s.slice(1, -1);
  }
  return s;
}

/**
 * Lookup a variable in either a Map or plain object, case-insensitively.
 */
function lookupVar(vars, name) {
  if (!vars) return undefined;
  if (vars instanceof Map) {
    if (vars.has(name)) return vars.get(name);
    return vars.get(name.toLowerCase());
  }
  if (Object.hasOwn(vars, name)) return vars[name];
  const lower = name.toLowerCase();
  return Object.hasOwn(vars, lower) ? vars[lower] : undefined;
}

/**
 * Safely evaluate a numeric or parametric WoodWOP arithmetic expression
 * (+, -, *, /, unary +/-, parentheses, and [001 variable references).
 * Never uses eval or Function.
 */
export function evaluateMPRExpression(expr, vars = null, depth = 0) {
  if (expr === undefined || expr === null) return NaN;
  if (typeof expr === 'number') return Number.isFinite(expr) ? expr : NaN;

  const s = unquote(String(expr));
  if (!s) return NaN;
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }
  if (depth > 12) return NaN;

  let pos = 0;
  const len = s.length;
  const skipWs = () => {
    while (pos < len && s.charCodeAt(pos) <= 32) pos++;
  };

  function parseAdd() {
    let left = parseMul();
    while (pos < len) {
      skipWs();
      const ch = s[pos];
      if (ch === '+') {
        pos++;
        left += parseMul();
      } else if (ch === '-') {
        pos++;
        left -= parseMul();
      } else {
        break;
      }
    }
    return left;
  }

  function parseMul() {
    let left = parseUnary();
    while (pos < len) {
      skipWs();
      const ch = s[pos];
      if (ch === '*') {
        pos++;
        left *= parseUnary();
      } else if (ch === '/') {
        pos++;
        const right = parseUnary();
        left = right === 0 ? NaN : left / right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseUnary() {
    skipWs();
    if (pos < len && s[pos] === '+') {
      pos++;
      return parseUnary();
    }
    if (pos < len && s[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary() {
    skipWs();
    if (pos >= len) return NaN;

    if (s[pos] === '(') {
      pos++;
      const inner = parseAdd();
      skipWs();
      if (s[pos] === ')') pos++;
      else return NaN;
      return inner;
    }

    const numMatch = s.slice(pos).match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
    if (numMatch) {
      pos += numMatch[0].length;
      return Number(numMatch[0]);
    }

    const idMatch = s.slice(pos).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (idMatch) {
      pos += idMatch[0].length;
      const val = lookupVar(vars, idMatch[0]);
      if (val === undefined) return NaN;
      return typeof val === 'number'
        ? (Number.isFinite(val) ? val : NaN)
        : evaluateMPRExpression(val, vars, depth + 1);
    }

    return NaN;
  }

  const result = parseAdd();
  skipWs();
  return pos === len && Number.isFinite(result) ? result : NaN;
}

/**
 * Resolve arc center (cx, cy), positive radius, and full-circle flag from
 * WoodWOP KA parameters. Returns null when the geometry is collinear/invalid.
 */
function resolveArcCenter(x1, y1, x2, y2, cx, cy, r, ds = 1) {
  const absR = Number.isFinite(r) ? Math.abs(r) : NaN;

  // Derive center from endpoints + radius + DS when I/J are not supplied
  if ((!Number.isFinite(cx) || !Number.isFinite(cy)) && Number.isFinite(absR) && absR > 0) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const chord = Math.hypot(dx, dy);
    if (chord > 1e-9 && chord <= 2 * absR + 1e-6) {
      const mx = (x1 + x2) * 0.5;
      const my = (y1 + y2) * 0.5;
      const h = Math.sqrt(Math.max(0, absR * absR - (chord * chord) * 0.25));
      const ux = -dy / chord;
      const uy = dx / chord;
      const sign = (ds === 1 || ds === 2) ? 1 : -1;
      cx = mx + sign * h * ux;
      cy = my + sign * h * uy;
    }
  }

  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;

  const radius = Number.isFinite(absR) && absR > 0 ? absR : Math.hypot(x1 - cx, y1 - cy);
  if (!(radius > 0)) return null;

  const fullCircle = Math.hypot(x2 - x1, y2 - y1) < 1e-5;
  return { cx, cy, radius, fullCircle };
}

/**
 * Compute exact axis-aligned bounding box of a WoodWOP KA circular arc from
 * (x1, y1) to (x2, y2) with optional center (cx, cy), radius r, and DS flag:
 *   DS=0: CW  <= 180 deg    DS=1: CCW <= 180 deg
 *   DS=2: CW  >  180 deg    DS=3: CCW >  180 deg
 */
export function computeArcBounds(x1, y1, x2, y2, cx, cy, r, ds = 1) {
  let minX = Math.min(x1, x2);
  let maxX = Math.max(x1, x2);
  let minY = Math.min(y1, y2);
  let maxY = Math.max(y1, y2);

  const arc = resolveArcCenter(x1, y1, x2, y2, cx, cy, r, ds);
  if (!arc) {
    return { minX, maxX, minY, maxY };
  }

  const { cx: acx, cy: acy, radius, fullCircle } = arc;

  // Coincident start & end with explicit center + radius indicates a full circle
  if (fullCircle) {
    return {
      minX: acx - radius,
      maxX: acx + radius,
      minY: acy - radius,
      maxY: acy + radius,
    };
  }

  const TWO_PI = Math.PI * 2;
  const norm = (a) => ((a % TWO_PI) + TWO_PI) % TWO_PI;
  const a1 = norm(Math.atan2(y1 - acy, x1 - acx));
  const a2 = norm(Math.atan2(y2 - acy, x2 - acx));
  const isCCW = ds === 1 || ds === 3;
  const eps = 1e-6;
  const sweep = isCCW ? norm(a2 - a1) : norm(a1 - a2);

  // Cardinal extrema: 0 (+X), PI/2 (+Y), PI (-X), 3*PI/2 (-Y)
  const cardinals = [
    [0, acx + radius, acy],
    [Math.PI * 0.5, acx, acy + radius],
    [Math.PI, acx - radius, acy],
    [Math.PI * 1.5, acx, acy - radius],
  ];

  for (let i = 0; i < 4; i++) {
    const [ang, px, py] = cardinals[i];
    const dist = isCCW ? norm(ang - a1) : norm(a1 - ang);
    if (dist > eps && dist < sweep - eps) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
  }

  return { minX, maxX, minY, maxY };
}

/**
 * Transform local X/Y using WoodWOP corner coordinate system KO when pre-evaluated
 * global .X/.Y coordinates are absent.
 */
function applyKO(x, y, ko, boardL, boardW) {
  if (!ko || ko === '00') return [x, y];
  let gx = x;
  let gy = y;
  if ((ko === '01' || ko === '02') && boardL > 0) gx = boardL - x;
  if ((ko === '02' || ko === '03') && boardW > 0) gy = boardW - y;
  return [gx, gy];
}

/**
 * Check whether a macro's conditional expression ("??") evaluates to disabled (0).
 */
function isMacroEnabled(macro, vars) {
  const cond = macro['??'];
  if (cond === undefined) return true;
  const val = evaluateMPRExpression(cond, vars);
  return !Number.isFinite(val) || val !== 0;
}

/**
 * Internal shared parser for WoodWOP .mpr geometry and optional drawable shapes.
 */
function parseMPRInternal(content, includeDrawing) {
  if (typeof content !== 'string' || !content.trim()) {
    return includeDrawing
      ? { ...EMPTY_RESULT, sourceType: 'mpr', contours: [], drills: [], horizontalDrills: [], trimEdges: null, failedTrimEdges: [] }
      : { ...EMPTY_RESULT };
  }

  const text = content.charCodeAt(0) === 0xFEFF ? content.slice(1) : content;
  const lines = text.split(/\r?\n/);

  const header = new Map();
  const rawVars = new Map();
  const workpiece = Object.create(null);
  const contours = new Map();
  const routingMacros = [];
  const drillMacros = [];
  const horizDrillMacros = [];
  const grooveMacros = [];
  const pocketMacros = [];

  let section = null;
  let currentContour = null;
  let currentElem = null;
  let currentMacro = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line === '!') break;

    if (line === '[H') {
      section = '[H';
      currentContour = null;
      currentElem = null;
      currentMacro = null;
      continue;
    }
    if (line.startsWith('[')) {
      section = line;
      currentContour = null;
      currentElem = null;
      currentMacro = null;
      continue;
    }
    if (line.startsWith(']')) {
      const id = line.slice(1).trim();
      section = 'CONTOUR';
      currentContour = { id, elements: [] };
      contours.set(id, currentContour);
      currentElem = null;
      currentMacro = null;
      continue;
    }
    if (line.startsWith('<')) {
      const spaceIdx = line.search(/\s/);
      const code = spaceIdx === -1 ? line : line.slice(0, spaceIdx);
      section = code;
      currentContour = null;
      currentElem = null;
      currentMacro = Object.create(null);
      if (code === '<105') routingMacros.push(currentMacro);
      else if (code === '<102') drillMacros.push(currentMacro);
      else if (code === '<103') horizDrillMacros.push(currentMacro);
      else if (code === '<109') grooveMacros.push(currentMacro);
      else if (code === '<112') pocketMacros.push(currentMacro);
      continue;
    }

    if (section === 'CONTOUR' && currentContour) {
      if (line.startsWith('$E')) {
        const idx = parseInt(line.slice(2), 10);
        currentElem = {
          index: Number.isFinite(idx) ? idx : currentContour.elements.length,
          cmd: null,
          p: Object.create(null),
        };
        currentContour.elements.push(currentElem);
        continue;
      }
      if (/^[A-Z]{2,3}$/.test(line)) {
        if (currentElem) currentElem.cmd = line;
        continue;
      }
      // Minimal inline element syntax (e.g. `KL X="100.0" Y="100.0"`)
      const inlineMatch = line.match(/^(KP|KL|KA)\s+(.+)$/i);
      if (inlineMatch) {
        const elem = {
          index: currentContour.elements.length,
          cmd: inlineMatch[1].toUpperCase(),
          p: Object.create(null),
        };
        for (const pm of inlineMatch[2].matchAll(/(\.?[A-Za-z0-9_]+)\s*=\s*"?([^"\s]+)"?/g)) {
          elem.p[pm[1].toUpperCase()] = pm[2];
        }
        currentElem = elem;
        currentContour.elements.push(elem);
        continue;
      }
      const eq = line.indexOf('=');
      if (eq > 0 && currentElem) {
        const k = line.slice(0, eq).trim().toUpperCase();
        const v = unquote(line.slice(eq + 1));
        currentElem.p[k] = v;
      }
      continue;
    }

    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const keyUpper = key.toUpperCase();
    const val = unquote(line.slice(eq + 1));

    if (section === '[H') {
      header.set(keyUpper, val);
    } else if (section === '[001') {
      if (keyUpper !== 'KM') {
        rawVars.set(key, val);
        const lower = key.toLowerCase();
        if (!rawVars.has(lower)) rawVars.set(lower, val);
      }
    } else if (section === '<100') {
      workpiece[keyUpper] = val;
    } else if (currentMacro) {
      currentMacro[keyUpper] = val;
    }
  }

  // Resolve [001 variable table
  const vars = new Map();
  for (const [k, rawVal] of rawVars) {
    const num = evaluateMPRExpression(rawVal, rawVars);
    if (Number.isFinite(num)) {
      vars.set(k, num);
      const lower = k.toLowerCase();
      if (!vars.has(lower)) vars.set(lower, num);
    }
  }

  const isImperial = header.get('IN') === '1' || header.get('INCH') === '1';
  const unitDiv = isImperial ? 1 : 25.4;
  const toInches = (v) => v / unitDiv;

  const wpL = evaluateMPRExpression(workpiece.LA, vars);
  const wpW = evaluateMPRExpression(workpiece.BR, vars);
  const wpT = evaluateMPRExpression(workpiece.DI, vars);

  const boardL_unit = Number.isFinite(wpL) ? wpL : (lookupVar(vars, 'l') ?? lookupVar(vars, '_bsx') ?? 0);
  const boardW_unit = Number.isFinite(wpW) ? wpW : (lookupVar(vars, 'w') ?? lookupVar(vars, '_bsy') ?? 0);
  const boardT_unit = Number.isFinite(wpT)
    ? wpT
    : (lookupVar(vars, 't') ?? lookupVar(vars, 'h') ?? lookupVar(vars, 'd') ?? lookupVar(vars, '_bsz') ?? 0);

  const raw_max_y = boardL_unit > 0 ? round4(toInches(boardL_unit)) : 0; // Board Length (MPR X)
  const raw_max_x = boardW_unit > 0 ? round4(toInches(boardW_unit)) : 0; // Board Width  (MPR Y)
  const thickness = boardT_unit > 0 ? round4(toInches(boardT_unit)) : 0;

  const throughZLimit = isImperial ? 0.04 : 1.0; // <= 1 mm (through-cut or 0.5 mm onion-skin)
  const engageZLimit = boardT_unit > 0 ? boardT_unit + (isImperial ? 0.002 : 0.05) : Infinity;

  // Build active contour slices from <105 macros, or all contours when no <105 exists
  const activeSlices = [];
  if (routingMacros.length > 0) {
    for (let i = 0; i < routingMacros.length; i++) {
      const m = routingMacros[i];
      if (!isMacroEnabled(m, vars) || !m.EA) continue;
      const [cid, startStr] = m.EA.split(':');
      const contour = contours.get(cid.trim());
      if (!contour) continue;
      const startIdx = parseInt(startStr, 10);
      const endIdx = m.EE ? parseInt(m.EE.split(':')[1], 10) : Infinity;
      activeSlices.push({
        contour,
        startIdx: Number.isFinite(startIdx) ? startIdx : 0,
        endIdx: Number.isFinite(endIdx) ? endIdx : Infinity,
      });
    }
  } else {
    for (const contour of contours.values()) {
      activeSlices.push({ contour, startIdx: 0, endIdx: Infinity });
    }
  }

  // Analyze each active contour slice with exact arc bounds and Z engagement tracking
  const analyzedBoxes = [];
  for (let sIdx = 0; sIdx < activeSlices.length; sIdx++) {
    const slice = activeSlices[sIdx];
    const elems = slice.contour.elements;

    let engMinX = Infinity;
    let engMaxX = -Infinity;
    let engMinY = Infinity;
    let engMaxY = -Infinity;

    let allMinX = Infinity;
    let allMaxX = -Infinity;
    let allMinY = Infinity;
    let allMaxY = -Infinity;

    let minZ = Infinity;
    let hasZ = false;
    let prevX = NaN;
    let prevY = NaN;
    let prevEngaged = false;
    let contourKO = '00';
    const engSegments = includeDrawing ? [] : null;
    const allSegments = includeDrawing ? [] : null;

    for (let eIdx = 0; eIdx < elems.length; eIdx++) {
      const el = elems[eIdx];
      if (el.index < slice.startIdx || el.index > slice.endIdx) continue;

      const p = el.p;
      if (p.KO !== undefined) contourKO = p.KO;

      const hasGlobalXY = p['.X'] !== undefined && p['.Y'] !== undefined;
      const xRaw = evaluateMPRExpression(hasGlobalXY ? p['.X'] : p.X, vars);
      const yRaw = evaluateMPRExpression(hasGlobalXY ? p['.Y'] : p.Y, vars);
      const zRaw = evaluateMPRExpression(p['.Z'] ?? p.Z, vars);

      if (!Number.isFinite(xRaw) || !Number.isFinite(yRaw)) continue;

      let x = toInches(xRaw);
      let y = toInches(yRaw);
      if (!hasGlobalXY) {
        [x, y] = applyKO(x, y, contourKO, raw_max_y, raw_max_x);
      }

      if (Number.isFinite(zRaw)) {
        hasZ = true;
        if (zRaw < minZ) minZ = zRaw;
      }
      const engaged = !Number.isFinite(zRaw) || zRaw <= engageZLimit;

      let segMinX = x;
      let segMaxX = x;
      let segMinY = y;
      let segMaxY = y;
      let segShape = null;

      if (el.cmd === 'KA' && Number.isFinite(prevX) && Number.isFinite(prevY)) {
        const hasGlobalIJ = p['.I'] !== undefined && p['.J'] !== undefined;
        const cxRaw = evaluateMPRExpression(hasGlobalIJ ? p['.I'] : p.I, vars);
        const cyRaw = evaluateMPRExpression(hasGlobalIJ ? p['.J'] : p.J, vars);
        const rRaw = evaluateMPRExpression(p['.R'] ?? p.R, vars);
        const dsRaw = evaluateMPRExpression(p['.DS'] ?? p.DS, vars);
        const dsVal = Number.isFinite(dsRaw) ? Math.trunc(dsRaw) : 1;

        let cx = Number.isFinite(cxRaw) ? toInches(cxRaw) : NaN;
        let cy = Number.isFinite(cyRaw) ? toInches(cyRaw) : NaN;
        if (!hasGlobalIJ && Number.isFinite(cx) && Number.isFinite(cy)) {
          [cx, cy] = applyKO(cx, cy, contourKO, raw_max_y, raw_max_x);
        }
        const r = Number.isFinite(rRaw) ? toInches(rRaw) : NaN;

        const arcBB = computeArcBounds(prevX, prevY, x, y, cx, cy, r, dsVal);
        segMinX = arcBB.minX;
        segMaxX = arcBB.maxX;
        segMinY = arcBB.minY;
        segMaxY = arcBB.maxY;

        if (includeDrawing) {
          const arcCenter = resolveArcCenter(prevX, prevY, x, y, cx, cy, r, dsVal);
          if (arcCenter) {
            segShape = {
              type: 'arc',
              x1: prevX,
              y1: prevY,
              x2: x,
              y2: y,
              cx: arcCenter.cx,
              cy: arcCenter.cy,
              r: arcCenter.radius,
              ccw: dsVal === 1 || dsVal === 3,
              fullCircle: arcCenter.fullCircle,
            };
          } else {
            segShape = { type: 'line', x1: prevX, y1: prevY, x2: x, y2: y };
          }
        }
      } else if (includeDrawing && Number.isFinite(prevX) && Number.isFinite(prevY)) {
        segShape = { type: 'line', x1: prevX, y1: prevY, x2: x, y2: y };
      }

      if (includeDrawing && segShape) {
        allSegments.push(segShape);
      }

      if (segMinX < allMinX) allMinX = segMinX;
      if (segMaxX > allMaxX) allMaxX = segMaxX;
      if (segMinY < allMinY) allMinY = segMinY;
      if (segMaxY > allMaxY) allMaxY = segMaxY;

      if (engaged) {
        if (prevEngaged) {
          if (segMinX < engMinX) engMinX = segMinX;
          if (segMaxX > engMaxX) engMaxX = segMaxX;
          if (segMinY < engMinY) engMinY = segMinY;
          if (segMaxY > engMaxY) engMaxY = segMaxY;
          if (includeDrawing && segShape) {
            engSegments.push(segShape);
          }
        } else {
          if (x < engMinX) engMinX = x;
          if (x > engMaxX) engMaxX = x;
          if (y < engMinY) engMinY = y;
          if (y > engMaxY) engMaxY = y;
        }
      }

      prevX = x;
      prevY = y;
      prevEngaged = engaged;
    }

    const useEngaged = Number.isFinite(engMinX);
    const minX = useEngaged ? engMinX : allMinX;
    const maxX = useEngaged ? engMaxX : allMaxX;
    const minY = useEngaged ? engMinY : allMinY;
    const maxY = useEngaged ? engMaxY : allMaxY;
    if (!Number.isFinite(minX)) continue;

    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const isOutOfBounds =
      minX < -0.01 ||
      minY < -0.01 ||
      (raw_max_y > 0 && maxX > raw_max_y + 0.01) ||
      (raw_max_x > 0 && maxY > raw_max_x + 0.01);
    const isChopLine = (spanX < 0.05 || spanY < 0.05) && isOutOfBounds;
    const isThroughCut = !hasZ || minZ <= throughZLimit;
    const isMajor = spanX > 1.0 && spanY > 1.0;

    analyzedBoxes.push({
      minX,
      maxX,
      minY,
      maxY,
      isOutOfBounds,
      isChopLine,
      isThroughCut,
      isMajor,
      segments: includeDrawing ? (useEngaged && engSegments.length > 0 ? engSegments : allSegments) : null,
    });
  }

  // Secondary non-contour machining macros: <109 grooves and <112 pockets
  const secondaryBoxes = [];
  for (let i = 0; i < grooveMacros.length; i++) {
    const m = grooveMacros[i];
    if (!isMacroEnabled(m, vars)) continue;
    const xa = evaluateMPRExpression(m.XA, vars);
    const ya = evaluateMPRExpression(m.YA, vars);
    if (!Number.isFinite(xa) || !Number.isFinite(ya)) continue;
    let xe = evaluateMPRExpression(m.XE, vars);
    let ye = evaluateMPRExpression(m.YE, vars);
    if (!Number.isFinite(xe) || !Number.isFinite(ye)) {
      const la = evaluateMPRExpression(m.LA, vars);
      if (!Number.isFinite(la)) continue;
      const wiRad = ((evaluateMPRExpression(m.WI, vars) || 0) * Math.PI) / 180;
      xe = xa + la * Math.cos(wiRad);
      ye = ya + la * Math.sin(wiRad);
    }
    const x0 = toInches(Math.min(xa, xe));
    const x1 = toInches(Math.max(xa, xe));
    const y0 = toInches(Math.min(ya, ye));
    const y1 = toInches(Math.max(ya, ye));
    const oob =
      x0 < -0.01 || y0 < -0.01 ||
      (raw_max_y > 0 && x1 > raw_max_y + 0.01) ||
      (raw_max_x > 0 && y1 > raw_max_x + 0.01);
    secondaryBoxes.push({
      minX: x0,
      maxX: x1,
      minY: y0,
      maxY: y1,
      isOutOfBounds: oob,
      isChopLine: false,
      segments: includeDrawing
        ? [{ type: 'line', x1: toInches(xa), y1: toInches(ya), x2: toInches(xe), y2: toInches(ye) }]
        : null,
    });
  }

  for (let i = 0; i < pocketMacros.length; i++) {
    const m = pocketMacros[i];
    if (!isMacroEnabled(m, vars)) continue;
    const xa = evaluateMPRExpression(m.XA, vars);
    const ya = evaluateMPRExpression(m.YA, vars);
    const la = evaluateMPRExpression(m.LA, vars);
    const br = evaluateMPRExpression(m.BR, vars);
    if (!Number.isFinite(xa) || !Number.isFinite(ya) || !Number.isFinite(la) || !Number.isFinite(br)) continue;
    const wiRad = ((evaluateMPRExpression(m.WI, vars) || 0) * Math.PI) / 180;
    const cosA = Math.cos(wiRad);
    const sinA = Math.sin(wiRad);
    const hx = toInches(la) * 0.5;
    const hy = toInches(br) * 0.5;
    const cx = toInches(xa);
    const cy = toInches(ya);
    const halfSpanX = Math.abs(hx * cosA) + Math.abs(hy * sinA);
    const halfSpanY = Math.abs(hx * sinA) + Math.abs(hy * cosA);
    const x0 = cx - halfSpanX;
    const x1 = cx + halfSpanX;
    const y0 = cy - halfSpanY;
    const y1 = cy + halfSpanY;
    const oob =
      x0 < -0.01 || y0 < -0.01 ||
      (raw_max_y > 0 && x1 > raw_max_y + 0.01) ||
      (raw_max_x > 0 && y1 > raw_max_x + 0.01);

    let pocketSegments = null;
    if (includeDrawing) {
      const dxX = hx * cosA;
      const dxY = hx * sinA;
      const dyX = -hy * sinA;
      const dyY = hy * cosA;
      const p0 = [cx - dxX - dyX, cy - dxY - dyY];
      const p1 = [cx + dxX - dyX, cy + dxY - dyY];
      const p2 = [cx + dxX + dyX, cy + dxY + dyY];
      const p3 = [cx - dxX + dyX, cy - dxY + dyY];
      pocketSegments = [
        { type: 'line', x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1] },
        { type: 'line', x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1] },
        { type: 'line', x1: p2[0], y1: p2[1], x2: p3[0], y2: p3[1] },
        { type: 'line', x1: p3[0], y1: p3[1], x2: p0[0], y2: p0[1] },
      ];
    }

    secondaryBoxes.push({
      minX: x0,
      maxX: x1,
      minY: y0,
      maxY: y1,
      isOutOfBounds: oob,
      isChopLine: false,
      segments: pocketSegments,
    });
  }

  // Extract <102 vertical drill coordinates (including AN > 1 multi-hole rows)
  let drlMinX = Infinity;
  let drlMaxX = -Infinity;
  let drlMinY = Infinity;
  let drlMaxY = -Infinity;
  const drills = includeDrawing ? [] : null;

  for (let i = 0; i < drillMacros.length; i++) {
    const m = drillMacros[i];
    if (!isMacroEnabled(m, vars)) continue;
    const xaRaw = evaluateMPRExpression(m.XA, vars);
    const yaRaw = evaluateMPRExpression(m.YA, vars);
    if (!Number.isFinite(xaRaw) || !Number.isFinite(yaRaw)) continue;

    const anVal = evaluateMPRExpression(m.AN, vars);
    const count = Number.isFinite(anVal) && anVal >= 1 ? Math.round(anVal) : 1;
    const abVal = evaluateMPRExpression(m.AB, vars);
    const step = Number.isFinite(abVal) ? abVal : 0;
    const wiVal = evaluateMPRExpression(m.WI, vars);
    const angleRad = ((Number.isFinite(wiVal) ? wiVal : 0) * Math.PI) / 180;
    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    const centered = m.MI === '1';
    const duVal = includeDrawing ? evaluateMPRExpression(m.DU, vars) : NaN;
    const diameterIn = Number.isFinite(duVal) && duVal > 0 ? round4(toInches(duVal)) : 0.25;

    for (let k = 0; k < count; k++) {
      const offset = centered ? (k - (count - 1) * 0.5) * step : k * step;
      const hx = toInches(xaRaw + offset * cosA);
      const hy = toInches(yaRaw + offset * sinA);
      if (
        hx >= -0.001 &&
        (raw_max_y === 0 || hx <= raw_max_y + 0.001) &&
        hy >= -0.001 &&
        (raw_max_x === 0 || hy <= raw_max_x + 0.001)
      ) {
        if (hx < drlMinX) drlMinX = hx;
        if (hx > drlMaxX) drlMaxX = hx;
        if (hy < drlMinY) drlMinY = hy;
        if (hy > drlMaxY) drlMaxY = hy;
        if (includeDrawing) {
          drills.push({ x: hx, y: hy, diameter: diameterIn });
        }
      }
    }
  }

  // Tiered bounds resolution (most authoritative -> fallback):
  //   Tier 1: Through-cut major part contours inside board bounds
  //   Tier 2: Any non-chop in-bounds contours + in-bounds <109/<112> macros
  //   Tier 3: Any non-chop contours + <109/<112> macros (clamped to board bounds)
  //   Tier 4: In-bounds <102> vertical drill coordinates
  const tier1 = analyzedBoxes.filter((c) => c.isThroughCut && c.isMajor && !c.isOutOfBounds);
  let selected = tier1;
  if (selected.length === 0) {
    selected = analyzedBoxes
      .filter((c) => !c.isChopLine && !c.isOutOfBounds)
      .concat(secondaryBoxes.filter((b) => !b.isOutOfBounds));
  }
  if (selected.length === 0) {
    selected = analyzedBoxes.filter((c) => !c.isChopLine).concat(secondaryBoxes);
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < selected.length; i++) {
    const b = selected[i];
    const x0 = raw_max_y > 0 ? Math.max(0, b.minX) : b.minX;
    const x1 = raw_max_y > 0 ? Math.min(raw_max_y, b.maxX) : b.maxX;
    const y0 = raw_max_x > 0 ? Math.max(0, b.minY) : b.minY;
    const y1 = raw_max_x > 0 ? Math.min(raw_max_x, b.maxY) : b.maxY;
    if (x0 < minX) minX = x0;
    if (x1 > maxX) maxX = x1;
    if (y0 < minY) minY = y0;
    if (y1 > maxY) maxY = y1;
  }

  const hasDrills = Number.isFinite(drlMinX);
  if (!Number.isFinite(minX) && hasDrills) {
    minX = drlMinX;
    maxX = drlMaxX;
    minY = drlMinY;
    maxY = drlMaxY;
  }

  const hasGeometry =
    Number.isFinite(minX) &&
    Number.isFinite(maxX) &&
    Number.isFinite(minY) &&
    Number.isFinite(maxY);

  const net_x = hasGeometry ? round4(Math.max(0, maxX - minX)) : 0;
  const net_y = hasGeometry ? round4(Math.max(0, maxY - minY)) : 0;

  let trimEdges = null;
  let failedTrimEdges = [];
  let hasTrim = false;

  if (hasGeometry) {
    const leftMargin = hasDrills ? Math.min(minX, drlMinX) : minX;
    const rightMargin = hasDrills ? Math.min(raw_max_y - maxX, raw_max_y - drlMaxX) : (raw_max_y - maxX);
    const bottomMargin = hasDrills ? Math.min(minY, drlMinY) : minY;
    const topMargin = hasDrills ? Math.min(raw_max_x - maxY, raw_max_x - drlMaxY) : (raw_max_x - maxY);

    hasTrim = leftMargin > 0.01 && rightMargin > 0.01 && bottomMargin > 0.01 && topMargin > 0.01;

    if (includeDrawing) {
      trimEdges = {
        left: round4(leftMargin),
        right: round4(rightMargin),
        bottom: round4(bottomMargin),
        top: round4(topMargin),
      };
      if (leftMargin <= 0.01) failedTrimEdges.push('left');
      if (rightMargin <= 0.01) failedTrimEdges.push('right');
      if (bottomMargin <= 0.01) failedTrimEdges.push('bottom');
      if (topMargin <= 0.01) failedTrimEdges.push('top');
    }
  }

  const baseResult = {
    raw_max_x,
    raw_max_y,
    thickness,
    net_length: net_y,
    net_width: net_x,
    hasTrim,
    bounds: hasGeometry
      ? {
          minX: round4(minX),
          maxX: round4(maxX),
          minY: round4(minY),
          maxY: round4(maxY),
        }
      : null,
    units: isImperial ? 'in' : 'mm',
  };

  if (!includeDrawing) {
    return baseResult;
  }

  // Extract <103 horizontal cardinal-edge boring (for visualization only; does not affect trim or net part size)
  const horizontalDrills = [];
  for (let i = 0; i < horizDrillMacros.length; i++) {
    const m = horizDrillMacros[i];
    if (!isMacroEnabled(m, vars)) continue;
    const xaRaw = evaluateMPRExpression(m.XA, vars);
    const yaRaw = evaluateMPRExpression(m.YA, vars);
    const tiRaw = evaluateMPRExpression(m.TI, vars);
    if (!Number.isFinite(xaRaw) || !Number.isFinite(yaRaw) || !Number.isFinite(tiRaw) || tiRaw <= 0) continue;

    const bm = String(m.BM || '').trim().toUpperCase();
    if (bm !== 'XP' && bm !== 'XM' && bm !== 'YP' && bm !== 'YM') continue;

    const depthIn = round4(toInches(tiRaw));
    if (depthIn <= 0) continue;

    const anVal = evaluateMPRExpression(m.AN, vars);
    const count = Number.isFinite(anVal) && anVal >= 1 ? Math.round(anVal) : 1;
    const abVal = evaluateMPRExpression(m.AB, vars);
    const step = Number.isFinite(abVal) ? abVal : 0;
    const wiVal = evaluateMPRExpression(m.WI, vars);
    const defaultRowAngle = (bm === 'XP' || bm === 'XM') ? 90 : 0;
    const angleRad = ((Number.isFinite(wiVal) ? wiVal : defaultRowAngle) * Math.PI) / 180;
    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    const centered = m.MI === '1';
    const duVal = evaluateMPRExpression(m.DU, vars);
    const diameterIn = Number.isFinite(duVal) && duVal > 0 ? round4(toInches(duVal)) : 0.25;

    for (let k = 0; k < count; k++) {
      const offset = centered ? (k - (count - 1) * 0.5) * step : k * step;
      const x1 = round4(toInches(xaRaw + offset * cosA));
      const y1 = round4(toInches(yaRaw + offset * sinA));
      let x2 = x1;
      let y2 = y1;
      if (bm === 'XP') x2 = round4(x1 + depthIn);
      else if (bm === 'XM') x2 = round4(x1 - depthIn);
      else if (bm === 'YP') y2 = round4(y1 + depthIn);
      else if (bm === 'YM') y2 = round4(y1 - depthIn);

      horizontalDrills.push({
        x1,
        y1,
        x2,
        y2,
        diameter: diameterIn,
        depth: depthIn,
        side: bm,
      });
    }
  }

  const primarySet = new Set(tier1.length > 0 ? tier1 : selected);
  const drawableContours = [];
  const allBoxes = analyzedBoxes.concat(secondaryBoxes);
  for (let i = 0; i < allBoxes.length; i++) {
    const box = allBoxes[i];
    if (!box.segments || box.segments.length === 0) continue;
    const category = box.isChopLine
      ? 'chop'
      : primarySet.has(box)
        ? 'part'
        : 'secondary';
    drawableContours.push({ category, segments: box.segments });
  }

  return {
    ...baseResult,
    sourceType: 'mpr',
    contours: drawableContours,
    drills,
    horizontalDrills,
    trimEdges,
    failedTrimEdges,
  };
}

/**
 * Parse a WoodWOP .mpr file into normalized board & net part geometry (in inches).
 */
export function parseMPRGeometry(content) {
  return parseMPRInternal(content, false);
}

/**
 * Parse a WoodWOP .mpr file including drawable contour segments, drills, and
 * per-edge trim margins for on-demand 2D Konva visualization.
 */
export function parseMPRDrawing(content) {
  return parseMPRInternal(content, true);
}
