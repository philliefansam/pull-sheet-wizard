import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseCPOUTGeometry,
  parseCPOUTDrawing,
  isBeamsawFilename,
  isBinaryBuffer,
  isCPOUTContent,
} from './src/cpoutParser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const trainingRoot = path.join(__dirname, 'Training Data', 'Beamsaw');
const demoFile1 = path.resolve(__dirname, '..', 'demo files', 'Run304', 'cpout.182');
const demoFile2 = path.resolve(__dirname, '..', 'demo-project', '1-1-8 2S PB Core', 'shelf_run.cpout');

function walkFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function assertClose(actual, expected, tol, label) {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual}`
  );
}

// ---------------------------------------------------------------------------
// 1. Filename Filter & Binary Buffer Sniffing (all 200 Beamsaw Training Files)
// ---------------------------------------------------------------------------
console.log('--- 1. Filename Filter & Binary Sniffing (200 Beamsaw Training Files) ---');
const allTrainingFiles = walkFiles(trainingRoot);
assert.strictEqual(allTrainingFiles.length, 200, 'Expected 200 files in Training Data/Beamsaw');

let cpoutRunCount = 0;
let tldCount = 0;
const textFiles = [];

for (const filePath of allTrainingFiles) {
  const base = path.basename(filePath);
  const bytes = fs.readFileSync(filePath);
  const rel = path.relative(trainingRoot, filePath).replace(/\\/g, '/');

  if (base.toLowerCase().endsWith('.tld')) {
    tldCount++;
    assert.strictEqual(isBeamsawFilename(base), false, `isBeamsawFilename must reject ${base}`);
    assert.strictEqual(isBinaryBuffer(bytes), true, `isBinaryBuffer must detect NUL bytes in ${rel}`);
    const decoded = bytes.toString('utf8');
    assert.strictEqual(isCPOUTContent(decoded), false, `isCPOUTContent must reject binary ${rel}`);
    const parsedTld = parseCPOUTGeometry(decoded);
    assert.strictEqual(parsedTld.valid, false, `parseCPOUTGeometry valid must be false for ${rel}`);
    assert.strictEqual(parsedTld.sheets.length, 0, `parseCPOUTGeometry sheets must be empty for ${rel}`);
  } else {
    cpoutRunCount++;
    assert.strictEqual(isBeamsawFilename(base), true, `isBeamsawFilename must accept ${base}`);
    assert.strictEqual(isBinaryBuffer(bytes), false, `isBinaryBuffer must allow text file ${rel}`);
    textFiles.push({ filePath, rel, content: bytes.toString('utf8') });
  }
}

assert.strictEqual(cpoutRunCount, 168, 'Expected 168 cpout.NNN text files');
assert.strictEqual(tldCount, 32, 'Expected 32 .tld binary Access databases');
assert.strictEqual(isBeamsawFilename('shelf_run.cpout'), true);
assert.strictEqual(isBeamsawFilename('job.cpl'), true);
assert.strictEqual(isBeamsawFilename('cpout_export.txt'), true);
assert.strictEqual(isBeamsawFilename('cpout123'), true);
assert.strictEqual(isBeamsawFilename('CPOUT 089.tld'), false);
assert.strictEqual(isBeamsawFilename('cpout.pdf'), false);
console.log(`Verified ${cpoutRunCount} cpout.NNN files accepted and ${tldCount} .tld Jet DB files rejected.`);

// ---------------------------------------------------------------------------
// 2. Full Corpus Validation (168 Training cpout.NNN + 2 Demo Files = 170 Files)
// ---------------------------------------------------------------------------
console.log('\n--- 2. Corpus Validation (168 Training cpout.NNN + 2 Demo Files) ---');
const byRel = new Map();
const corpusEntries = [
  ...textFiles,
  { filePath: demoFile1, rel: 'demo files/Run304/cpout.182', content: fs.readFileSync(demoFile1, 'utf8') },
  { filePath: demoFile2, rel: 'demo-project/1-1-8 2S PB Core/shelf_run.cpout', content: fs.readFileSync(demoFile2, 'utf8') },
];

const t0 = performance.now();
for (const entry of corpusEntries) {
  const geo = parseCPOUTGeometry(entry.content);
  byRel.set(entry.rel, geo);

  assert.strictEqual(geo.valid, true, `${entry.rel}: valid must be true`);
  assert.ok(geo.raw_max_x > 0, `${entry.rel}: raw_max_x > 0`);
  assert.ok(geo.raw_max_y > 0, `${entry.rel}: raw_max_y > 0`);
  assert.ok(geo.sheets.length > 0, `${entry.rel}: sheets.length > 0`);
  assert.ok(geo.net_length > 0 && geo.net_length <= geo.raw_max_x + 0.05, `${entry.rel}: bounded net_length (${geo.net_length} <= ${geo.raw_max_x})`);
  assert.ok(geo.net_width > 0 && geo.net_width <= geo.raw_max_y + 0.05, `${entry.rel}: bounded net_width (${geo.net_width} <= ${geo.raw_max_y})`);

  // Verify INV1 quantity matches sheets.length
  const cleanContent = entry.content.charCodeAt(0) === 0xFEFF ? entry.content.slice(1) : entry.content;
  const invMatch = cleanContent.match(/^INV1,\s*[^,]*,\s*(\d+)/m);
  assert.ok(invMatch, `${entry.rel}: missing INV1`);
  const expectedQty = parseInt(invMatch[1], 10);
  assert.strictEqual(geo.sheets.length, expectedQty, `${entry.rel}: sheet_count ${geo.sheets.length} !== INV1 qty ${expectedQty}`);
}
const dt = performance.now() - t0;
console.log(`Parsed ${corpusEntries.length} valid CPOUT files in ${dt.toFixed(1)} ms (${(dt / corpusEntries.length).toFixed(2)} ms/file)`);

// ---------------------------------------------------------------------------
// 3. Ground-Truth Assertions on Training & Demo Files
// ---------------------------------------------------------------------------
console.log('\n--- 3. Ground-Truth Assertions ---');

// A. S-rip, Level 03, 48x96
{
  const g = byRel.get('176011-1 Empire The College Board/1 INCH WMCP/Run952/cpout.162');
  assert.ok(g, 'cpout.162 missing');
  assertClose(g.raw_max_x, 48, 0.001, 'cpout.162 raw_max_x');
  assertClose(g.raw_max_y, 96, 0.001, 'cpout.162 raw_max_y');
  assertClose(g.net_length, 41.053, 0.002, 'cpout.162 net_length (Width span)');
  assertClose(g.net_width, 40.220, 0.002, 'cpout.162 net_width (Length span)');
  assert.strictEqual(g.hasTrim, true, 'cpout.162 hasTrim');
}

// B. 2 patterns, S-rip, Level 03, 61x96, Pattern 2 exact net_length=58.188, net_width=64.812
{
  const g = byRel.get('176011-1 Empire The College Board/1-4 Black-White/Run943/cpout.159');
  assert.ok(g, 'cpout.159 missing');
  assertClose(g.raw_max_x, 61, 0.001, 'cpout.159 raw_max_x');
  assertClose(g.raw_max_y, 96, 0.001, 'cpout.159 raw_max_y');
  assert.strictEqual(g.sheets.length, 2, 'cpout.159 2 sheets');
  assertClose(g.sheets[1].net_length, 58.188, 0.002, 'cpout.159 pat2 net_length');
  assertClose(g.sheets[1].net_width, 64.812, 0.002, 'cpout.159 pat2 net_width');
}

// C. Multiline PRT4 "(Two Pie" wrapped line, 49x97
{
  const g = byRel.get('176011-1 Empire The College Board/1-2 MDF/Run950/cpout.161');
  assert.ok(g, 'cpout.161 missing');
  assertClose(g.raw_max_x, 49, 0.001, 'cpout.161 raw_max_x');
  assertClose(g.raw_max_y, 97, 0.001, 'cpout.161 raw_max_y');
  assertClose(g.net_length, 26.000, 0.002, 'cpout.161 net_length');
  assertClose(g.net_width, 84.938, 0.002, 'cpout.161 net_width');
}

// D. +5.5" kerf fix: ZS Associates cpout.193
{
  const g = byRel.get('2017/2015/ZS Associates/CLEAR Oak -White/Run17/cpout.193');
  assert.ok(g, 'cpout.193 missing');
  assertClose(g.raw_max_x, 49, 0.001, 'cpout.193 raw_max_x');
  assertClose(g.raw_max_y, 97, 0.001, 'cpout.193 raw_max_y');
  assertClose(g.net_width, 74.500, 0.002, 'cpout.193 net_width (+5.5" kerf fix)');
}

// E. +6.5" kerf fix: Westminster cpout.771
{
  const g = byRel.get('2017/2016/Westminster 130214/3-4 Plywood/Run98/cpout.771');
  assert.ok(g, 'cpout.771 missing');
  assertClose(g.raw_max_x, 61, 0.001, 'cpout.771 raw_max_x');
  assertClose(g.raw_max_y, 121, 0.001, 'cpout.771 raw_max_y');
  assertClose(g.net_length, 60.500, 0.002, 'cpout.771 net_length (+6.5" kerf fix)');
}

// F. Zero-trim (0,0,0,0): Manicure Desk cpout.146 -> hasTrim === false
{
  const g = byRel.get('176011-1 Empire The College Board/174193-1 Manicure Desk/1-4 Prefinished Plywood/Run123/cpout.146');
  assert.ok(g, 'cpout.146 missing');
  assert.strictEqual(g.hasTrim, false, 'cpout.146 0,0,0,0 trims -> hasTrim false');
}

// G. Asymmetric zero-trim cases:
// - cpout.467 has INV1 widthTrailing=0, but parts stop at 45.313" on a 48.5" sheet (3.187" clearance) -> hasTrim true
// - cpout.278 & cpout.174 have zero leading edge trim where parts sit flush at X=0 or Y=0 -> hasTrim false
{
  const g467 = byRel.get('2017/2016/Alyn/5x3 Samples/Run21/cpout.467');
  assert.ok(g467, 'cpout.467 missing');
  assertClose(g467.trims.widthTrailing, 0, 0.001, 'cpout.467 programmed widthTrailing=0');
  assertClose(g467.sheets[0].trimEdges.widthTrailing, 3.187, 0.002, 'cpout.467 trailing width part clearance');
  assert.strictEqual(g467.hasTrim, true, 'cpout.467 all 4 edges have >0.01" part clearance -> hasTrim true');

  const g278 = byRel.get('2017/2016/WESTMINSTER RECEP DESK/Run6/cpout.278');
  assert.ok(g278, 'cpout.278 missing');
  assertClose(g278.trims.lengthLeading, 0, 0.001, 'cpout.278 lengthLeading=0');
  assert.strictEqual(g278.hasTrim, false, 'cpout.278 zero leading length trim -> hasTrim false');

  const g174 = byRel.get('2017/2016/Alyn/2nd Try/Run84/cpout.174');
  assert.ok(g174, 'cpout.174 missing');
  assertClose(g174.trims.widthLeading, 0, 0.001, 'cpout.174 widthLeading=0');
  assert.strictEqual(g174.hasTrim, false, 'cpout.174 zero leading width trim -> hasTrim false');
}

// H. Simplified ORD1-only fallback: shelf_run.cpout
{
  const g = byRel.get('demo-project/1-1-8 2S PB Core/shelf_run.cpout');
  assert.ok(g, 'shelf_run.cpout missing');
  assert.strictEqual(g.sheets.length, 2, 'shelf_run.cpout 2 sheets');
  assertClose(g.raw_max_x, 60, 0.001, 'shelf_run raw_max_x');
  assertClose(g.raw_max_y, 120, 0.001, 'shelf_run raw_max_y');
  assertClose(g.net_length, 42, 0.001, 'shelf_run net_length');
  assertClose(g.net_width, 96, 0.001, 'shelf_run net_width');
  assert.strictEqual(g.hasTrim, true, 'shelf_run hasTrim');
}

console.log('All 8 ground-truth corpus assertions passed.');

// ---------------------------------------------------------------------------
// 4. Synthetic Edge-Case Unit Tests
// ---------------------------------------------------------------------------
console.log('\n--- 4. Synthetic Edge-Case Unit Tests ---');

// A. Metric CTL1,M conversion
{
  const metricCPOUT = [
    'CTL1,M,D,N,1,0',
    'CTL2,6.35,6.35,3683,0,0,0',
    'THK1,19.05,76.2',
    'INV1,999,1,0,1244.6,2463.8,6.35,6.35,6.35,6.35',
    'PAT1,01,L,1,1',
    'BCUT',
    'CUT1,01,508.0,0,000',
    'CUT1,02,1016.0,1,001',
    'CUT1,02,1016.0,1,002',
    'END',
  ].join('\n');
  const m = parseCPOUTGeometry(metricCPOUT);
  assert.strictEqual(m.valid, true, 'Metric CPOUT valid');
  assert.strictEqual(m.units, 'mm', 'Metric units detected');
  assertClose(m.raw_max_x, 49.0, 0.001, 'Metric raw_max_x');
  assertClose(m.raw_max_y, 97.0, 0.001, 'Metric raw_max_y');
  assertClose(m.thickness, 0.75, 0.001, 'Metric thickness');
  assertClose(m.net_length, 20.0, 0.001, 'Metric net_length');
  assertClose(m.net_width, 80.25, 0.001, 'Metric net_width (40 + 0.25 kerf + 40)');
  assert.strictEqual(m.hasTrim, true, 'Metric 4-edge trim');
}

// B. Intervening offcut strip (type 2) between two part strips + 4-level guillotine cuts
{
  const offcutAndLevel4 = [
    'CTL1,D,D,N,1,0',
    'CTL2,0.250,0.250,145.0,0,0,0',
    'INV1,999,1,0,49.0,97.0,0.25,0.25,0.25,0.25',
    'PAT1,01,L,1,1',
    'BCUT',
    // Strip 1: width 10.0, 2 cross parts totaling 40.25 -> starts w=0.25..10.25, L=0.25..40.50
    'CUT1,01,10.000,0,000',
    'CUT1,02,20.000,1,001',
    'CUT1,02,20.000,1,002',
    // Intervening offcut strip (width 5.0 + 0.25 kerf on both sides)
    'CUT1,01,5.000,2,099',
    // Strip 2 (width 12.0): starts at 0.25 + 10.0 + 0.25 + 5.0 + 0.25 = 15.75..27.75
    'CUT1,01,12.000,0,000',
    // Level 2 sub-panel height 30.0 (L=0.25..30.25)
    'CUT1,02,30.000,0,000',
    // Level 3 (back along width from 15.75): left piece 6.0 (type 1), offcut 1.0 (type 2), Level 4 block 4.5 (type 0)
    'CUT1,03,6.000,1,003',
    'CUT1,03,1.000,2,098',
    'CUT1,03,4.500,0,000',
    // Level 4 (back along length inside 0.25..30.25): parts 10.0 and 15.0 (L=0.25..25.50)
    'CUT1,04,10.000,1,004',
    'CUT1,04,15.000,1,005',
    'END',
  ].join('\n');
  const deep = parseCPOUTGeometry(offcutAndLevel4);
  assert.strictEqual(deep.valid, true, 'Offcut + Level 4 valid');
  // Width span: minW = 0.25 (Strip 1). MaxW in Strip 2: Level 3 starts at 15.75 + 6.0 + 0.25 + 1.0 + 0.25 = 23.25 + 4.5 = 27.75
  // SpanW = 27.75 - 0.25 = 27.50!
  assertClose(deep.net_length, 27.50, 0.001, 'Offcut + Level 4 Width span');
  assertClose(deep.net_width, 40.25, 0.001, 'Offcut + Level 4 Length span');
  assert.strictEqual(deep.sheets[0].partCount, 5, 'Counted all 5 parts across levels 2, 3, 4');
}

// C. Malformed / Empty / NUL-containing inputs
{
  assert.strictEqual(parseCPOUTGeometry('').valid, false);
  assert.strictEqual(parseCPOUTGeometry(null).valid, false);
  assert.strictEqual(parseCPOUTGeometry('INV1,1,1\u0000GARBAGE').valid, false);
  assert.strictEqual(parseCPOUTGeometry('Random notes not a cpout file').valid, false);
  assert.strictEqual(parseCPOUTGeometry('INV1,999,1,0,0,0').valid, false);
  assert.strictEqual(isBinaryBuffer(new Uint8Array([0, 1, 0, 0, 83, 116])), true);
  assert.strictEqual(isBinaryBuffer(new Uint8Array([65, 66, 67]).buffer), false);
}

console.log('All synthetic edge-case unit tests passed.');

// ---------------------------------------------------------------------------
// 5. SheetDrawing Validation Across All 169 Real PAT1/CUT1 CPOUT Files + ORD1 Fallback
// ---------------------------------------------------------------------------
console.log('\n--- 5. Canonical SheetDrawing Validation (168 Training + 2 Demo Files) ---');
let totalDrawingsChecked = 0;
for (const entry of corpusEntries) {
  const draw = parseCPOUTDrawing(entry.content);
  if (entry.rel === 'demo-project/1-1-8 2S PB Core/shelf_run.cpout') {
    assert.strictEqual(draw.sheetDrawings.length, 0, 'ORD1-only manifest must return 0 fabricated sheetDrawings');
    continue;
  }
  assert.strictEqual(draw.sheetDrawings.length, draw.sheets.length, `${entry.rel}: sheetDrawings count matches sheets`);
  for (let s = 0; s < draw.sheetDrawings.length; s++) {
    const sd = draw.sheetDrawings[s];
    totalDrawingsChecked++;
    assert.strictEqual(sd.sourceType, 'cpout', `${entry.rel}[${s}]: sourceType`);
    assert.ok(sd.contours.some(c => c.category === 'part'), `${entry.rel}[${s}]: has part contours`);
    assert.strictEqual(sd.failedTrimEdges.length === 0, sd.hasTrim, `${entry.rel}[${s}]: failedTrimEdges matches hasTrim`);
    for (const c of sd.contours) {
      assert.ok(['part', 'secondary', 'chop'].includes(c.category), `${entry.rel}[${s}]: valid category`);
      for (const seg of c.segments) {
        assert.ok(seg.x1 >= -0.02 && seg.x1 <= sd.raw_max_y + 0.05, `${entry.rel}[${s}] x1 in bounds`);
        assert.ok(seg.x2 >= -0.02 && seg.x2 <= sd.raw_max_y + 0.05, `${entry.rel}[${s}] x2 in bounds`);
        assert.ok(seg.y1 >= -0.02 && seg.y1 <= sd.raw_max_x + 0.05, `${entry.rel}[${s}] y1 in bounds`);
        assert.ok(seg.y2 >= -0.02 && seg.y2 <= sd.raw_max_x + 0.05, `${entry.rel}[${s}] y2 in bounds`);
      }
    }
  }
}
console.log(`Verified ${totalDrawingsChecked} canonical CPOUT SheetDrawing objects across ${corpusEntries.length} files.`);
console.log('\n>>> ALL CPOUT PARSER UNIT & CORPUS TESTS PASSED! <<<');
