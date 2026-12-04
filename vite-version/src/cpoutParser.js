// Holzher / Cut-Rite Beam Saw (*.cpout / cpout.NNN / *.cpl) Parser
// Pure ES module with zero DOM or global state dependencies.

const EMPTY_RESULT = Object.freeze({
  valid: false,
  raw_max_x: 0,
  raw_max_y: 0,
  thickness: 0,
  material: '',
  units: 'in',
  kerf: Object.freeze({ rip: 0, cross: 0 }),
  trims: Object.freeze({
    lengthLeading: 0,
    widthLeading: 0,
    lengthTrailing: 0,
    widthTrailing: 0,
  }),
  net_length: 0,
  net_width: 0,
  sheet_count: 0,
  hasTrim: false,
  sheets: Object.freeze([]),
});

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function parseNum(raw) {
  if (raw === undefined || raw === null) return 0;
  const val = parseFloat(String(raw).trim());
  return Number.isFinite(val) ? val : 0;
}

function rectSegments(x1, y1, x2, y2) {
  return [
    { type: 'line', x1, y1, x2, y2: y1 },
    { type: 'line', x1: x2, y1, x2, y2 },
    { type: 'line', x1: x2, y1: y2, x2: x1, y2 },
    { type: 'line', x1, y1: y2, x2: x1, y2: y1 },
  ];
}

/**
 * Determine whether a filename represents a Holzher / Cut-Rite beam saw run file.
 * Accepts `.cpout`, `.cpl`, numbered `cpout.NNN` runs, and extensionless/`cpout*.txt` files,
 * while strictly rejecting binary Access label databases (`.tld`, `.mdb`, `.accdb`) and other formats.
 * @param {string} fileName
 * @returns {boolean}
 */
export function isBeamsawFilename(fileName) {
  const base = String(fileName || '').split(/[\\/]/).pop().trim().toLowerCase();
  if (!base) return false;
  if (/\.(cpout|cpl)$/i.test(base)) return true;
  if (/^cpout\.\d+$/i.test(base)) return true;
  if (base.includes('cpout') && (!base.includes('.') || base.endsWith('.txt'))) {
    return true;
  }
  return false;
}

/**
 * Sniff up to the first 512 bytes of a buffer for NUL (0x00) bytes
 * to reject binary files (e.g., Standard Jet DB `.tld` databases) before decoding as text.
 * @param {Uint8Array | ArrayBuffer | ArrayBufferView} bytes
 * @returns {boolean}
 */
export function isBinaryBuffer(bytes) {
  if (!bytes) return false;
  let view;
  if (bytes instanceof Uint8Array) {
    view = bytes;
  } else if (ArrayBuffer.isView(bytes)) {
    view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } else if (bytes instanceof ArrayBuffer) {
    view = new Uint8Array(bytes);
  } else {
    return false;
  }
  const limit = Math.min(view.length, 512);
  for (let i = 0; i < limit; i++) {
    if (view[i] === 0) return true;
  }
  return false;
}

/**
 * Check whether decoded text content has valid CPOUT record markers and no NUL bytes.
 * @param {string} content
 * @returns {boolean}
 */
export function isCPOUTContent(content) {
  if (typeof content !== 'string' || !content.trim()) return false;
  if (content.includes('\u0000')) return false;
  const normalized = content.charCodeAt(0) === 0xFEFF ? content.slice(1) : content;
  return /^[ \t]*(?:INV1|PAT1|ORD1|HDR1),/m.test(normalized);
}

/**
 * Build an arbitrary-depth guillotine cut tree from flat CUT1 records.
 * @param {Array<{level: number, dim: number, type: number, id: string}>} rawCuts
 * @returns {Array}
 */
function buildCutTree(rawCuts) {
  const roots = [];
  const stack = [];

  for (let i = 0; i < rawCuts.length; i++) {
    const c = rawCuts[i];
    const node = {
      level: c.level,
      dim: c.dim,
      type: c.type,
      id: c.id,
      children: [],
    };
    if (c.level === 1) {
      roots.push(node);
      stack[1] = node;
      stack.length = 2;
    } else {
      let parent = stack[c.level - 1];
      if (!parent) {
        for (let lvl = c.level - 1; lvl >= 1; lvl--) {
          if (stack[lvl]) {
            parent = stack[lvl];
            break;
          }
        }
      }
      if (parent) {
        parent.children.push(node);
      } else {
        roots.push(node);
      }
      stack[c.level] = node;
      stack.length = c.level + 1;
    }
  }
  return roots;
}

/**
 * Internal shared parser for Holzher / Cut-Rite CPOUT geometry and optional per-sheet Konva drawings.
 * Coordinate conventions:
 *   - raw_max_x = INV1 col 4 (Board Width), with widthLeading = INV1 col 7, widthTrailing = INV1 col 9
 *   - raw_max_y = INV1 col 5 (Board Length), with lengthLeading = INV1 col 6, lengthTrailing = INV1 col 8
 *   - net_length = net span along Board Width (raw_max_x), net_width = net span along Board Length (raw_max_y)
 *   - Canvas X axis = Length (0..raw_max_y), Canvas Y axis = Width (0..raw_max_x)
 * @param {string} content
 * @param {boolean} includeDrawing
 */
function parseCPOUTInternal(content, includeDrawing) {
  if (!isCPOUTContent(content)) {
    const base = {
      ...EMPTY_RESULT,
      kerf: { ...EMPTY_RESULT.kerf },
      trims: { ...EMPTY_RESULT.trims },
      sheets: [],
    };
    return includeDrawing ? { ...base, sheetDrawings: [] } : base;
  }

  // Split on CRLF, LF, or standalone CR (handles embedded CR wraps like PRT4 "(Two Pie")
  const lines = content.split(/\r?\n|\r/);

  let isMetric = false;
  let invQty = 0;
  let rawBoardW = 0;
  let rawBoardL = 0;
  let rawTrimL1 = 0;
  let rawTrimW1 = 0;
  let rawTrimL2 = 0;
  let rawTrimW2 = 0;
  let rawKerfRip = 0;
  let rawKerfCross = 0;
  let hasKerfCross = false;
  let rawThickness = 0;
  let material = '';
  let hasInv = false;

  const rawOrdItems = [];
  const rawPatterns = [];
  let currentPat = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const parts = line.split(',');
    const tag = parts[0].trim();

    if (tag === 'CTL1') {
      const unitFlag = (parts[1] || '').trim().toUpperCase();
      if (unitFlag === 'M') isMetric = true;
    } else if (tag === 'CTL2') {
      rawKerfRip = parseNum(parts[1]);
      if (parts[2] !== undefined && parts[2].trim() !== '') {
        rawKerfCross = parseNum(parts[2]);
        hasKerfCross = true;
      }
    } else if (tag === 'THK1') {
      rawThickness = parseNum(parts[1]);
    } else if (tag === 'INV1' && !hasInv) {
      hasInv = true;
      const q = parseInt((parts[2] || '').trim(), 10);
      invQty = Number.isFinite(q) && q > 0 ? q : 0;
      rawBoardW = parseNum(parts[4]);
      rawBoardL = parseNum(parts[5]);
      rawTrimL1 = parseNum(parts[6]);
      rawTrimW1 = parseNum(parts[7]);
      rawTrimL2 = parseNum(parts[8]);
      rawTrimW2 = parseNum(parts[9]);
    } else if (tag === 'INV2' && !material) {
      material = (parts[1] || '').trim();
    } else if (tag === 'ORD1') {
      const len = parseNum(parts[3]);
      const wid = parseNum(parts[4]);
      if (len > 0 && wid > 0) {
        rawOrdItems.push({ len, wid });
      }
    } else if (tag === 'PAT1') {
      if (currentPat) rawPatterns.push(currentPat);
      const q = parseInt((parts[3] || '1').trim(), 10);
      currentPat = {
        id: (parts[1] || '').trim(),
        dir: (parts[2] || 'L').trim().toUpperCase() || 'L',
        qty: Number.isFinite(q) && q > 0 ? q : 1,
        cuts: [],
      };
    } else if (tag === 'CUT1' && currentPat) {
      const lvl = parseInt((parts[1] || '').trim(), 10);
      if (!Number.isFinite(lvl) || lvl <= 0) continue;
      const type = parseInt((parts[3] || '0').trim(), 10);
      currentPat.cuts.push({
        level: lvl,
        dim: parseNum(parts[2]),
        type: Number.isFinite(type) ? type : 0,
        id: (parts[4] || '').trim(),
      });
    }
  }
  if (currentPat) rawPatterns.push(currentPat);

  const scale = isMetric ? 1 / 25.4 : 1;
  const toIn = (val) => (Number.isFinite(val) ? val * scale : 0);

  const raw_max_x = round4(toIn(rawBoardW));
  const raw_max_y = round4(toIn(rawBoardL));
  const trimL1 = toIn(rawTrimL1);
  const trimW1 = toIn(rawTrimW1);
  const trimL2 = toIn(rawTrimL2);
  const trimW2 = toIn(rawTrimW2);
  const kerfRip = toIn(rawKerfRip);
  const kerfCross = hasKerfCross ? toIn(rawKerfCross) : kerfRip;
  const thickness = round4(toIn(rawThickness));

  const sheets = [];
  const sheetDrawings = includeDrawing ? [] : null;

  for (let p = 0; p < rawPatterns.length; p++) {
    const pat = rawPatterns[p];
    const isRipL = pat.dir === 'L';
    const tree = buildCutTree(pat.cuts);

    const wStart = trimW1;
    const lStart = trimL1;
    const wUsable = Math.max(0, raw_max_x - trimW1 - trimW2);
    const lUsable = Math.max(0, raw_max_y - trimL1 - trimL2);

    const axis1Start = isRipL ? wStart : lStart;
    const axis2Start = isRipL ? lStart : wStart;
    const axis1Span = isRipL ? wUsable : lUsable;
    const axis2Span = isRipL ? lUsable : wUsable;

    let minA1 = Infinity;
    let maxA1 = -Infinity;
    let minA2 = Infinity;
    let maxA2 = -Infinity;
    let partCount = 0;
    let offcutCount = 0;
    const patternContours = includeDrawing ? [] : null;

    const toXY = (a1s, a1e, a2s, a2e) => (
      isRipL
        ? { x1: round4(a2s), x2: round4(a2e), y1: round4(a1s), y2: round4(a1e) }
        : { x1: round4(a1s), x2: round4(a1e), y1: round4(a2s), y2: round4(a2e) }
    );

    const walkNodes = (nodes, depth, pos1, pos2, span1, span2) => {
      const isOdd = depth % 2 === 1;
      const kerf = isOdd ? kerfRip : kerfCross;
      const axisEnd = isOdd ? pos1 + span1 : pos2 + span2;
      let cur = isOdd ? pos1 : pos2;

      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const dim = toIn(node.dim);
        let a1Start, a1End, a2Start, a2End;

        if (isOdd) {
          a1Start = cur;
          a1End = cur + dim;
          a2Start = pos2;
          a2End = pos2 + span2;
        } else {
          a1Start = pos1;
          a1End = pos1 + span1;
          a2Start = cur;
          a2End = cur + dim;
        }

        if (node.type === 1) {
          if (a1Start < minA1) minA1 = a1Start;
          if (a1End > maxA1) maxA1 = a1End;
          if (a2Start < minA2) minA2 = a2Start;
          if (a2End > maxA2) maxA2 = a2End;
          partCount++;
          if (includeDrawing) {
            const r = toXY(a1Start, a1End, a2Start, a2End);
            patternContours.push({
              category: 'part',
              segments: rectSegments(r.x1, r.y1, r.x2, r.y2),
            });
          }
        } else if (node.type === 2) {
          offcutCount++;
          if (includeDrawing) {
            const r = toXY(a1Start, a1End, a2Start, a2End);
            patternContours.push({
              category: 'secondary',
              segments: rectSegments(r.x1, r.y1, r.x2, r.y2),
            });
          }
        } else if (node.type === 0 && node.children.length > 0) {
          walkNodes(node.children, depth + 1, a1Start, a2Start, a1End - a1Start, a2End - a2Start);
        }

        if (includeDrawing && cur + dim < axisEnd - 0.01) {
          const cutPos = cur + dim + kerf * 0.5;
          const cutSeg = isOdd
            ? toXY(cutPos, cutPos, pos2, pos2 + span2)
            : toXY(pos1, pos1 + span1, cutPos, cutPos);
          patternContours.push({
            category: 'chop',
            segments: [{ type: 'line', x1: cutSeg.x1, y1: cutSeg.y1, x2: cutSeg.x2, y2: cutSeg.y2 }],
          });
        }

        // Advance cursor by cut dim + saw kerf for ALL nodes (parts, strips, AND intervening offcuts)
        cur += dim + kerf;
      }
    };

    walkNodes(tree, 1, axis1Start, axis2Start, axis1Span, axis2Span);

    const hasParts = partCount > 0 && Number.isFinite(minA1) && Number.isFinite(minA2);
    const minW = hasParts ? (isRipL ? minA1 : minA2) : 0;
    const maxW = hasParts ? (isRipL ? maxA1 : maxA2) : 0;
    const minL = hasParts ? (isRipL ? minA2 : minA1) : 0;
    const maxL = hasParts ? (isRipL ? maxA2 : maxA1) : 0;

    let netSpanW = hasParts ? round4(Math.max(0, maxW - minW)) : 0;
    let netSpanL = hasParts ? round4(Math.max(0, maxL - minL)) : 0;

    if (raw_max_x > 0 && netSpanW > raw_max_x && netSpanW - raw_max_x <= 0.02) {
      netSpanW = raw_max_x;
    }
    if (raw_max_y > 0 && netSpanL > raw_max_y && netSpanL - raw_max_y <= 0.02) {
      netSpanL = raw_max_y;
    }

    const widthLeading = hasParts ? round4(minW) : round4(trimW1);
    const widthTrailing = hasParts ? round4(raw_max_x - maxW) : round4(trimW2);
    const lengthLeading = hasParts ? round4(minL) : round4(trimL1);
    const lengthTrailing = hasParts ? round4(raw_max_y - maxL) : round4(trimL2);

    const sheetHasTrim =
      hasParts &&
      widthLeading > 0.01 &&
      widthTrailing > 0.01 &&
      lengthLeading > 0.01 &&
      lengthTrailing > 0.01;

    const sheetEntry = {
      raw_max_x,
      raw_max_y,
      net_length: netSpanW, // Width span (matches raw_max_x)
      net_width: netSpanL,  // Length span (matches raw_max_y)
      bounds: hasParts
        ? {
            minW: round4(minW),
            maxW: round4(maxW),
            minL: round4(minL),
            maxL: round4(maxL),
          }
        : null,
      trimEdges: {
        widthLeading,
        widthTrailing,
        lengthLeading,
        lengthTrailing,
      },
      hasTrim: sheetHasTrim,
      patternId: pat.id,
      ripDir: pat.dir,
      partCount,
    };

    let patternDrawing = null;
    if (includeDrawing) {
      if (trimL1 > 0.01) {
        const x = round4(trimL1);
        patternContours.push({ category: 'chop', segments: [{ type: 'line', x1: x, y1: 0, x2: x, y2: raw_max_x }] });
      }
      if (trimL2 > 0.01) {
        const x = round4(raw_max_y - trimL2);
        patternContours.push({ category: 'chop', segments: [{ type: 'line', x1: x, y1: 0, x2: x, y2: raw_max_x }] });
      }
      if (trimW1 > 0.01) {
        const y = round4(trimW1);
        patternContours.push({ category: 'chop', segments: [{ type: 'line', x1: 0, y1: y, x2: raw_max_y, y2: y }] });
      }
      if (trimW2 > 0.01) {
        const y = round4(raw_max_x - trimW2);
        patternContours.push({ category: 'chop', segments: [{ type: 'line', x1: 0, y1: y, x2: raw_max_y, y2: y }] });
      }

      const failedTrimEdges = [];
      if (lengthLeading <= 0.01) failedTrimEdges.push('left');
      if (lengthTrailing <= 0.01) failedTrimEdges.push('right');
      if (widthLeading <= 0.01) failedTrimEdges.push('bottom');
      if (widthTrailing <= 0.01) failedTrimEdges.push('top');

      patternDrawing = {
        sourceType: 'cpout',
        raw_max_x,
        raw_max_y,
        thickness,
        net_length: netSpanW,
        net_width: netSpanL,
        hasTrim: sheetHasTrim,
        bounds: hasParts
          ? {
              minX: round4(minL),
              maxX: round4(maxL),
              minY: round4(minW),
              maxY: round4(maxW),
            }
          : null,
        units: isMetric ? 'mm' : 'in',
        contours: patternContours,
        drills: [],
        horizontalDrills: [],
        trimEdges: {
          left: lengthLeading,
          right: lengthTrailing,
          bottom: widthLeading,
          top: widthTrailing,
        },
        failedTrimEdges,
        sawMeta: {
          patternId: pat.id,
          ripDir: pat.dir,
          kerfRip: round4(kerfRip),
          kerfCross: round4(kerfCross),
          partCount,
          offcutCount,
        },
      };
    }

    for (let s = 0; s < pat.qty; s++) {
      sheets.push({ ...sheetEntry });
      if (includeDrawing) {
        sheetDrawings.push(patternDrawing);
      }
    }
  }

  // Fallback for simplified ORD1-only manifests (no PAT1/CUT1 patterns; no fabricated drawing layouts)
  if (sheets.length === 0 && raw_max_x > 0 && raw_max_y > 0 && rawOrdItems.length > 0) {
    let maxOrdL = 0;
    let sumOrdW = 0;
    for (let i = 0; i < rawOrdItems.length; i++) {
      const lIn = toIn(rawOrdItems[i].len);
      const wIn = toIn(rawOrdItems[i].wid);
      if (lIn > maxOrdL) maxOrdL = lIn;
      sumOrdW += wIn;
    }
    const netSpanL = round4(Math.min(raw_max_y, maxOrdL));
    const totalKerfW = Math.max(0, rawOrdItems.length - 1) * kerfRip;
    const netSpanW = round4(Math.min(raw_max_x, sumOrdW + totalKerfW));

    const hasAllInvTrim = trimL1 > 0.01 && trimW1 > 0.01 && trimL2 > 0.01 && trimW2 > 0.01;
    const zeroInvTrims = trimL1 === 0 && trimW1 === 0 && trimL2 === 0 && trimW2 === 0;
    const hasTrim =
      hasAllInvTrim ||
      (zeroInvTrims &&
        netSpanW > 0 &&
        netSpanL > 0 &&
        (netSpanW < raw_max_x - 0.01 || netSpanL < raw_max_y - 0.01));

    const fallbackCount = Math.max(1, invQty || 1);
    for (let s = 0; s < fallbackCount; s++) {
      sheets.push({
        raw_max_x,
        raw_max_y,
        net_length: netSpanW,
        net_width: netSpanL,
        bounds: null,
        trimEdges: {
          widthLeading: round4(trimW1),
          widthTrailing: round4(trimW2),
          lengthLeading: round4(trimL1),
          lengthTrailing: round4(trimL2),
        },
        hasTrim,
        patternId: '',
        ripDir: 'L',
        partCount: rawOrdItems.length,
      });
    }
  }

  let maxNetW = 0;
  let maxNetL = 0;
  let anyTrim = false;
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].net_length > maxNetW) maxNetW = sheets[i].net_length;
    if (sheets[i].net_width > maxNetL) maxNetL = sheets[i].net_width;
    if (sheets[i].hasTrim) anyTrim = true;
  }

  const valid = raw_max_x > 0 && raw_max_y > 0 && sheets.length > 0;

  const baseResult = {
    valid,
    raw_max_x,
    raw_max_y,
    thickness,
    material,
    units: isMetric ? 'mm' : 'in',
    kerf: {
      rip: round4(kerfRip),
      cross: round4(kerfCross),
    },
    trims: {
      lengthLeading: round4(trimL1),
      widthLeading: round4(trimW1),
      lengthTrailing: round4(trimL2),
      widthTrailing: round4(trimW2),
    },
    net_length: maxNetW,
    net_width: maxNetL,
    sheet_count: sheets.length,
    hasTrim: anyTrim,
    sheets,
  };

  return includeDrawing ? { ...baseResult, sheetDrawings } : baseResult;
}

/**
 * Parse a Holzher / Cut-Rite beam saw CPOUT file into normalized board & net part geometry (inches).
 */
export function parseCPOUTGeometry(content) {
  return parseCPOUTInternal(content, false);
}

/**
 * Parse a Holzher / Cut-Rite beam saw CPOUT file including per-sheet canonical SheetDrawing
 * contours (finished parts, offcuts/drops, saw kerf cuts, and 4-edge trim margins) for Konva preview.
 */
export function parseCPOUTDrawing(content) {
  return parseCPOUTInternal(content, true);
}
