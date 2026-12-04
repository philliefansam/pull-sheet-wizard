import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMPRGeometry, parseMPRDrawing, evaluateMPRExpression, computeArcBounds } from './src/mprParser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const movedTrainingRoot = path.join(__dirname, 'Training Data', 'MPR Training Data');
const trainingRoot = fs.existsSync(movedTrainingRoot) ? movedTrainingRoot : path.join(__dirname, 'MPR Training Data');
const demoRoot = path.resolve(__dirname, '..', 'demo-project');

function walkMprFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkMprFiles(fullPath));
    } else if (entry.name.toLowerCase().endsWith('.mpr')) {
      results.push(fullPath);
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

console.log('--- 1. Corpus Validation (213 Training Files + 10 Demo Files) ---');
const trainingFiles = walkMprFiles(trainingRoot);
const demoFiles = walkMprFiles(demoRoot);
const allFiles = [...trainingFiles, ...demoFiles];

assert.equal(trainingFiles.length, 213, 'Expected 213 training .mpr files');
assert.equal(demoFiles.length, 10, 'Expected 10 demo .mpr files');

const tStart = performance.now();
const byRel = new Map();

for (const filePath of allFiles) {
  const content = fs.readFileSync(filePath, 'utf8');
  const res = parseMPRGeometry(content);
  const rel = path.relative(__dirname, filePath).replace(/\\/g, '/').replace(/^Training Data\//, '');
  byRel.set(rel, res);

  assert.ok(Number.isFinite(res.raw_max_x) && res.raw_max_x > 0, `${rel}: raw_max_x > 0`);
  assert.ok(Number.isFinite(res.raw_max_y) && res.raw_max_y > 0, `${rel}: raw_max_y > 0`);
  assert.ok(Number.isFinite(res.net_length) && res.net_length >= 0, `${rel}: net_length >= 0`);
  assert.ok(Number.isFinite(res.net_width) && res.net_width >= 0, `${rel}: net_width >= 0`);
  assert.ok(
    res.net_length <= res.raw_max_x + 0.05,
    `${rel}: net_length (${res.net_length}) <= raw_max_x (${res.raw_max_x})`
  );
  assert.ok(
    res.net_width <= res.raw_max_y + 0.05,
    `${rel}: net_width (${res.net_width}) <= raw_max_y (${res.raw_max_y})`
  );
  assert.equal(typeof res.hasTrim, 'boolean', `${rel}: hasTrim is boolean`);

  const draw = parseMPRDrawing(content);
  assert.strictEqual(draw.raw_max_x, res.raw_max_x, `${rel}: drawing raw_max_x matches`);
  assert.strictEqual(draw.raw_max_y, res.raw_max_y, `${rel}: drawing raw_max_y matches`);
  assert.strictEqual(draw.net_length, res.net_length, `${rel}: drawing net_length matches`);
  assert.strictEqual(draw.net_width, res.net_width, `${rel}: drawing net_width matches`);
  assert.strictEqual(draw.hasTrim, res.hasTrim, `${rel}: drawing hasTrim matches`);
  assert.ok(Array.isArray(draw.contours) && Array.isArray(draw.drills), `${rel}: contours & drills arrays`);
  assert.ok(draw.contours.length > 0 || draw.drills.length > 0, `${rel}: has drawable geometry`);

  if (draw.trimEdges) {
    assert.strictEqual(
      draw.failedTrimEdges.length > 0,
      !draw.hasTrim,
      `${rel}: failedTrimEdges matches !hasTrim`
    );
  }

  for (const c of draw.contours) {
    assert.ok(['part', 'secondary', 'chop'].includes(c.category), `${rel}: valid contour category`);
    for (const seg of c.segments) {
      assert.ok(
        Number.isFinite(seg.x1) && Number.isFinite(seg.y1) && Number.isFinite(seg.x2) && Number.isFinite(seg.y2),
        `${rel}: finite segment endpoints`
      );
      if (seg.type === 'arc') {
        assert.ok(
          Number.isFinite(seg.cx) && Number.isFinite(seg.cy) && Number.isFinite(seg.r) && seg.r > 0,
          `${rel}: valid arc center and radius`
        );
        assert.equal(typeof seg.ccw, 'boolean', `${rel}: arc ccw boolean`);
      }
    }
  }

  for (const d of draw.drills) {
    assert.ok(
      Number.isFinite(d.x) && Number.isFinite(d.y) && Number.isFinite(d.diameter) && d.diameter > 0,
      `${rel}: valid drill geometry`
    );
  }
}

const corpusMs = performance.now() - tStart;
console.log(`Parsed ${allFiles.length} MPR files in ${corpusMs.toFixed(1)} ms (${(corpusMs / allFiles.length).toFixed(2)} ms/file)`);

console.log('--- 2. Ground-Truth Assertions on Training & Demo Files ---');
const groundTruth = [
  {
    match: 'MPR Training Data/182283-1 Lowenstein Replacment round Top/1 1-8 Grigio Aragona - Backer ON MDF/R641201N.mpr',
    rawX: 61, rawY: 121, netL: 51.88, netW: 51.88, trim: true,
  },
  {
    match: 'MPR Training Data/180961-1 Lowenstein/1 1-8 Backer-MDF-ARAGONA/RFR1301N.mpr',
    rawX: 61, rawY: 121, netL: 51.88, netW: 51.88, trim: true,
  },
  {
    match: 'MPR Training Data/182361-1 Lowenstein 905 Replacement Oval/1 1-8 Backer -MDF-Greigio Efeso/R582201N.mpr',
    rawX: 61, rawY: 121, netL: 50.75, netW: 95.75, trim: true,
  },
  {
    match: 'MPR Training Data/180961-1 Lowenstein/1 1-8 Backer-MDF- Grigio EFESO/RFQ2001N.mpr',
    rawX: 61, rawY: 121, netL: 50.75, netW: 95.75, trim: true,
  },
  {
    match: 'MPR Training Data/180922-1 Morristown CBD/1-2 Cameo White SS/R9I0401N.mpr',
    rawX: 30, rawY: 144, netL: 18.00, netW: 111.00, trim: true,
  },
  {
    match: 'MPR Training Data/Q221497 Brightview Mock-Up/1-2 Plywood/R5S0401N.mpr',
    rawX: 24, rawY: 24, netL: 6.00, netW: 12.00, trim: true,
  },
  {
    match: 'MPR Training Data/180961-1 Lowenstein/1-2 Chemetal 945 - Backer/R342401N.mpr',
    rawX: 49, rawY: 97, netL: 47.41, netW: 71.88, trim: true,
  },
  {
    match: 'MPR Training Data/181605-1 KPMG PHL Bullet Table/Toe Kick Renest/R440401N.mpr',
    rawX: 61, rawY: 50, netL: 46.13, netW: 28.85, trim: true,
  },
  {
    match: 'MPR Training Data/Panel Job/End Templates/R920201N.mpr',
    rawX: 49, rawY: 97, netL: 24.75, netW: 41.62, trim: true,
  },
  {
    match: 'MPR Training Data/KPMG PART 1/Access Panel Renest 6.25.26/R480501N.mpr',
    rawX: 13, rawY: 21, netL: 12.00, netW: 19.75, trim: true,
  },
  {
    match: 'MPR Training Data/KPMG WS-07/1 1-8 1S Wilsonart Fawn Cypress 1S Backer/REL0101N.mpr',
    rawX: 61, rawY: 121, netL: 59.99, netW: 108.40, trim: false,
  },
  {
    match: 'MPR Training Data/182503-1 PSE CONF/3-4 1S BLK MCP-IS ABSOLUTE ACAJOU/R490201N.mpr',
    rawX: 49, rawY: 97, netL: 48.08, netW: 83.06, trim: false,
  },
  {
    match: 'MPR Training Data/KPMG WS-07/1 1-8 BKR-WA FAWN CYPRESS/R5H0101N.mpr',
    rawX: 61, rawY: 121, netL: 59.99, netW: 83.99, trim: true,
  },
  {
    match: 'MPR Training Data/KPMG WS-07/1 1-8 Raw PB - Renest/RLK0301N.mpr',
    rawX: 49, rawY: 53, netL: 47.41, netW: 44.94, trim: true,
  },
  {
    match: 'MPR Training Data/181298-1 STONEPEAK/3-4 PLY/R290202N.mpr',
    rawX: 48, rawY: 96, exactRaw: true,
  },
  {
    match: 'MPR Training Data/180961-1 Lowenstein/Lectern/3-4 WMCP PL-2/614b0020.mpr',
    rawX: 29.5, rawY: 43.4374, netL: 0, netW: 37.44, trim: true,
  },
  {
    match: '../demo-project/3-4 2S Natural Recon/nested_cabinet_parts.mpr',
    rawX: 48.0315, rawY: 96.063, netL: 40.16, netW: 88.19, trim: true,
  },
];

for (const gt of groundTruth) {
  const res = byRel.get(gt.match);
  assert.ok(res, `Missing file in test corpus: ${gt.match}`);
  if (gt.exactRaw) {
    assert.strictEqual(res.raw_max_x, gt.rawX, `${gt.match}: exact raw_max_x`);
    assert.strictEqual(res.raw_max_y, gt.rawY, `${gt.match}: exact raw_max_y`);
  } else {
    assertClose(res.raw_max_x, gt.rawX, 0.01, `${gt.match} raw_max_x`);
    assertClose(res.raw_max_y, gt.rawY, 0.01, `${gt.match} raw_max_y`);
  }
  if (gt.netL !== undefined) assertClose(res.net_length, gt.netL, 0.02, `${gt.match} net_length`);
  if (gt.netW !== undefined) assertClose(res.net_width, gt.netW, 0.02, `${gt.match} net_width`);
  if (gt.trim !== undefined) assert.strictEqual(res.hasTrim, gt.trim, `${gt.match} hasTrim`);
}
console.log(`All ${groundTruth.length} ground-truth file assertions passed.`);

console.log('--- 3. Synthetic Edge-Case Unit Tests ---');

// 3a. Safe expression evaluator
assert.equal(evaluateMPRExpression('10 + 20 * 3'), 70);
assert.equal(evaluateMPRExpression('(l - 2 * margin) / 2', new Map([['l', '1000'], ['margin', '50']])), 450);
assert.ok(Number.isNaN(evaluateMPRExpression('a', new Map([['a', 'b'], ['b', 'a']]))), 'Cycle guard returns NaN');
assert.ok(Number.isNaN(evaluateMPRExpression('process.exit(1)')), 'Rejects arbitrary JS syntax');

// 3b. Imperial IN="1" / INCH="1"
{
  const imp = parseMPRGeometry(`
[H
VERSION="4.0 Alpha"
IN="1"
[001
l="96"
w="48"
t="0.75"
<100 \\WerkStck\\
LA="l"
BR="w"
DI="t"
]1
$E0
KP
X=1.0
Y=2.0
Z=0.8
$E1
KL
X=1.0
Y=2.0
Z=-0.01
$E2
KL
X=49.0
Y=26.0
Z=-0.01
<105 \\Konturfraesen\\
EA="1:0"
EE="1:2"
!
`);
  assert.strictEqual(imp.units, 'in');
  assert.strictEqual(imp.raw_max_x, 48);
  assert.strictEqual(imp.raw_max_y, 96);
  assert.strictEqual(imp.net_width, 48);
  assert.strictEqual(imp.net_length, 24);
  assert.strictEqual(imp.hasTrim, true);
}

// 3c. Parametric formulas & <100 LA/BR/DI
{
  const param = parseMPRGeometry(`
[H
IN="0"
[001
base="2400"
l="base+38"
w="1200+44.6"
t="19.05"
<100 \\WerkStck\\
LA="l"
BR="w"
DI="t"
]1
$E0
KP
X=100
Y=100
Z=0
$E1
KL
X="l-100"
Y="w-100"
Z=0
<105 \\Konturfraesen\\
EA="1:0"
EE="1:1"
!
`);
  assertClose(param.raw_max_y, 2438 / 25.4, 0.001, 'Parametric l');
  assertClose(param.raw_max_x, 1244.6 / 25.4, 0.001, 'Parametric w');
  assertClose(param.net_width, 2238 / 25.4, 0.01, 'Parametric X');
  assertClose(param.net_length, 1044.6 / 25.4, 0.01, 'Parametric Y');
}

// 3d. KA arcs without I/J (center derived from R + DS) and full circle
{
  // Semicircle from (10, 0) to (-10, 0) with R=10, DS=1 (CCW <=180 -> goes via (0, +10))
  const ccw = computeArcBounds(10, 0, -10, 0, NaN, NaN, 10, 1);
  assertClose(ccw.maxY, 10, 1e-6, 'DS=1 semicircle top');
  assertClose(ccw.minY, 0, 1e-6, 'DS=1 semicircle bottom');

  // Semicircle from (10, 0) to (-10, 0) with R=10, DS=0 (CW <=180 -> goes via (0, -10))
  const cw = computeArcBounds(10, 0, -10, 0, NaN, NaN, 10, 0);
  assertClose(cw.minY, -10, 1e-6, 'DS=0 semicircle bottom');
  assertClose(cw.maxY, 0, 1e-6, 'DS=0 semicircle top');

  // Full circle: start == end with center (5, 5), R=3
  const full = computeArcBounds(8, 5, 8, 5, 5, 5, 3, 1);
  assert.deepEqual(full, { minX: 2, maxX: 8, minY: 2, maxY: 8 });
}

// 3e. Disabled macros (??="0") and partial contour slices (EA="1:1", EE="1:2")
{
  const sliced = parseMPRGeometry(`
[H
IN="0"
[001
l="2540"
w="1270"
t="19"
]1
$E0
KP
X=0
Y=0
Z=-0.1
$E1
KL
X=254
Y=254
Z=-0.1
$E2
KL
X=1270
Y=762
Z=-0.1
$E3
KL
X=2540
Y=1270
Z=-0.1
]2
$E0
KP
X=0
Y=0
Z=-0.1
$E1
KL
X=2540
Y=1270
Z=-0.1
<105 \\Konturfraesen\\
EA="1:1"
EE="1:2"
??="1"
<105 \\Konturfraesen\\
EA="2:0"
EE="2:1"
??="0"
!
`);
  assert.strictEqual(sliced.net_width, 40, 'Slice 1:1..1:2 X span = (1270-254)/25.4');
  assert.strictEqual(sliced.net_length, 20, 'Slice 1:1..1:2 Y span = (762-254)/25.4');
  assert.strictEqual(sliced.hasTrim, true, 'Disabled contour ]2 ignored');
}

// 3f. Multi-hole <102> drills (AN=4, AB=254, WI=0, MI=1)
{
  const drills = parseMPRGeometry(`
[H
IN="0"
[001
l="2540"
w="1270"
t="19"
<102 \\BohrVert\\
XA="1270"
YA="635"
AN="4"
AB="254"
WI="0"
MI="1"
!
`);
  // Centered 4 holes spaced 10" around X=50": 35", 45", 55", 65" -> span 30"
  assert.strictEqual(drills.net_width, 30);
  assert.strictEqual(drills.net_length, 0);
  assert.strictEqual(drills.hasTrim, true);
}

// 3g. <109> groove & <112> pocket fallback macros
{
  const gp = parseMPRGeometry(`
[H
IN="0"
[001
l="2540"
w="1270"
t="19"
<109 \\Nuten\\
XA="254"
YA="254"
XE="1270"
YE="508"
<112 \\Tasche\\
XA="1524"
YA="635"
LA="508"
BR="254"
WI="0"
!
`);
  // Groove: X=[10..50], Y=[10..20]; Pocket: center (60,25) +- (10,5) -> X=[50..70], Y=[20..30]
  assert.strictEqual(gp.net_width, 60);
  assert.strictEqual(gp.net_length, 20);
  assert.strictEqual(gp.hasTrim, true);
}

// 3h. KO=01 / KO=02 / KO=03 when .X/.Y are absent
{
  const koTest = parseMPRGeometry(`
[H
IN="0"
[001
l="2540"
w="1270"
t="19"
]1
$E0
KP
X=254
Y=254
Z=-0.1
KO=02
$E1
KL
X=762
Y=508
Z=-0.1
<105 \\Konturfraesen\\
EA="1:0"
EE="1:1"
!
`);
  // KO=02 mirrors X around L=100" -> [70..90] and Y around W=50" -> [30..40]
  assert.strictEqual(koTest.bounds.minX, 70);
  assert.strictEqual(koTest.bounds.maxX, 90);
  assert.strictEqual(koTest.bounds.minY, 30);
  assert.strictEqual(koTest.bounds.maxY, 40);
}

// 3i. BOM, empty, null/undefined, malformed text
assert.strictEqual(parseMPRGeometry('').raw_max_x, 0);
assert.strictEqual(parseMPRGeometry(null).hasTrim, false);
assert.strictEqual(parseMPRGeometry(undefined).net_width, 0);
assert.strictEqual(parseMPRGeometry('random garbage\nnot an mpr').raw_max_y, 0);
assert.strictEqual(parseMPRGeometry('\uFEFF[001\nl="254"\nw="127"\n!').raw_max_y, 10);

// 3j. 100,000-element contour stress test (no call-stack overflow)
{
  const chunks = ['[H\nIN="0"\n[001\nl="2540"\nw="1270"\nt="19"\n]1\n'];
  for (let i = 0; i < 100000; i++) {
    const x = 254 + (i % 1000);
    const y = 254 + (i % 500);
    chunks.push(`$E${i}\n${i === 0 ? 'KP' : 'KL'}\nX=${x}\nY=${y}\nZ=-0.1\n`);
  }
  chunks.push('<105 \\Konturfraesen\\\nEA="1:0"\nEE="1:99999"\n!\n');
  const t0 = performance.now();
  const big = parseMPRGeometry(chunks.join(''));
  const dt = performance.now() - t0;
  assertClose(big.net_width, 999 / 25.4, 0.01, '100k element X span');
  assertClose(big.net_length, 499 / 25.4, 0.01, '100k element Y span');
  console.log(`100,000-element stress test passed in ${dt.toFixed(1)} ms`);
}

// ---------------------------------------------------------------------------
// S2M_Homag_MPR.txt post-processor exact output tests
// ---------------------------------------------------------------------------
console.log('\n=== S2M_Homag_MPR.txt Post-Processor Regression Tests ===');
{
  const s2mMpr = [
    '[H',
    'VERSION="4.0 Alpha"',
    'HP="1"',
    'IN="1"',
    'INCH="1"',
    '[001',
    'l="48"',
    'KM="LENGTH"',
    'w="24"',
    'KM="WIDTH"',
    't="0.75"',
    'KM="THICKNESS"',
    '<100 \\WerkStck\\',
    'LA="l"',
    'BR="w"',
    'DI="t"',
    'AX="0"',
    'AY="0"',
    // Primary part contour inset by 0.5" on all 4 edges so hasTrim === true
    ']1',
    '$E0',
    'KP',
    'X="0.5"',
    'Y="0.5"',
    'Z="-0.75"',
    'KO=00',
    '.KO=00',
    '$E1',
    'KL',
    'X="47.5"',
    'Y="0.5"',
    'Z="-0.75"',
    '$E2',
    'KL',
    'X="47.5"',
    'Y="23.5"',
    'Z="-0.75"',
    '$E3',
    'KL',
    'X="0.5"',
    'Y="23.5"',
    'Z="-0.75"',
    '$E4',
    'KL',
    'X="0.5"',
    'Y="0.5"',
    'Z="-0.75"',
    '<105 \\Konturfraesen\\',
    'EA="1:0"',
    'RK="NOWRK"',
    'EE="1:4"',
    'TNO="101"',
    // <102 \BohrVert\ with TNO (no DU, T >= 100) and peck BM="BMR"
    '<102 \\BohrVert\\',
    'XA="10"',
    'YA="12"',
    'BM="BMR"',
    'TI="0.5"',
    'TNO="150"',
    'AB="0"',
    'AN="1"',
    // <109 \Nuten\ matching S2M_Homag_MPR.txt $40 LL50 saw groove output
    '<109 \\Nuten\\',
    'XA="5"',
    'YA="4"',
    'XE="20"',
    'YE="4"',
    'RK="NOWRK"',
    'EM="MOD2"',
    'TI="0.25"',
    // <103 \BohrHoriz\ across all 4 cardinal edges matching S2M LL20..LL50
    '<103 \\BohrHoriz\\',
    'MI="0"',
    'S_="1"',
    'XA="12"',
    'YA="w"',
    'ZA="0.375"',
    'DU="0.315"',
    'TI="1.25"',
    'BM="YM"',
    'AN="1"',
    'AB="0"',
    '<103 \\BohrHoriz\\',
    'MI="0"',
    'S_="1"',
    'XA="0"',
    'YA="8"',
    'ZA="0.375"',
    'DU="0.315"',
    'TI="1.5"',
    'BM="XP"',
    'AN="1"',
    'AB="0"',
    '<103 \\BohrHoriz\\',
    'MI="0"',
    'S_="1"',
    'XA="18"',
    'YA="0"',
    'ZA="0.375"',
    'DU="0.315"',
    'TI="1.1"',
    'BM="YP"',
    'AN="1"',
    'AB="0"',
    '<103 \\BohrHoriz\\',
    'MI="0"',
    'S_="1"',
    'XA="l"',
    'YA="16"',
    'ZA="0.375"',
    'DU="0.315"',
    'TI="1.4"',
    'BM="XM"',
    'AN="1"',
    'AB="0"',
    '!',
  ].join('\n');

  const geom = parseMPRGeometry(s2mMpr);
  assertClose(geom.raw_max_y, 48, 0.0001, 'S2M LA=l');
  assertClose(geom.raw_max_x, 24, 0.0001, 'S2M BR=w');
  assertClose(geom.net_width, 47, 0.0001, 'S2M primary contour X span');
  assertClose(geom.net_length, 23, 0.0001, 'S2M primary contour Y span');
  assert.strictEqual(geom.hasTrim, true, 'S2M <103> cardinal edge bores must NOT invalidate 4-edge trim');

  const draw = parseMPRDrawing(s2mMpr);
  assert.strictEqual(draw.drills.length, 1, 'S2M <102> TNO + BM=BMR drill parsed');
  assertClose(draw.drills[0].x, 10, 0.0001, 'S2M <102> X');
  assertClose(draw.drills[0].y, 12, 0.0001, 'S2M <102> Y');
  assertClose(draw.drills[0].diameter, 0.25, 0.0001, 'S2M <102> TNO without DU defaults diameter to 0.25"');

  const secondaryGrooves = draw.contours.filter(c => c.category === 'secondary');
  assert.strictEqual(secondaryGrooves.length, 1, 'S2M <109> saw groove captured as secondary contour');
  assert.strictEqual(secondaryGrooves[0].segments.length, 1, 'S2M <109> has 1 line segment');
  assertClose(secondaryGrooves[0].segments[0].x1, 5, 0.0001, 'S2M <109> XA');
  assertClose(secondaryGrooves[0].segments[0].x2, 20, 0.0001, 'S2M <109> XE');

  assert.strictEqual(draw.horizontalDrills.length, 4, 'S2M <103> 4 cardinal horizontal bores parsed');
  const [ym, xp, yp, xm] = draw.horizontalDrills;
  assert.strictEqual(ym.side, 'YM');
  assertClose(ym.x1, 12, 0.0001, 'YM x1');
  assertClose(ym.y1, 24, 0.0001, 'YM y1=w');
  assertClose(ym.x2, 12, 0.0001, 'YM x2');
  assertClose(ym.y2, 22.75, 0.0001, 'YM y2=w-depth');
  assertClose(ym.diameter, 0.315, 0.0001, 'YM DU');
  assertClose(ym.depth, 1.25, 0.0001, 'YM TI');

  assert.strictEqual(xp.side, 'XP');
  assertClose(xp.x1, 0, 0.0001, 'XP x1=0');
  assertClose(xp.y1, 8, 0.0001, 'XP y1');
  assertClose(xp.x2, 1.5, 0.0001, 'XP x2=0+depth');
  assertClose(xp.y2, 8, 0.0001, 'XP y2');

  assert.strictEqual(yp.side, 'YP');
  assertClose(yp.x1, 18, 0.0001, 'YP x1');
  assertClose(yp.y1, 0, 0.0001, 'YP y1=0');
  assertClose(yp.x2, 18, 0.0001, 'YP x2');
  assertClose(yp.y2, 1.1, 0.0001, 'YP y2=0+depth');

  assert.strictEqual(xm.side, 'XM');
  assertClose(xm.x1, 48, 0.0001, 'XM x1=l');
  assertClose(xm.y1, 16, 0.0001, 'XM y1');
  assertClose(xm.x2, 46.6, 0.0001, 'XM x2=l-depth');
  assertClose(xm.y2, 16, 0.0001, 'XM y2');

  console.log('S2M_Homag_MPR.txt post-processor regression tests passed!');
}

console.log('\n>>> ALL MPR PARSER UNIT & CORPUS TESTS PASSED! <<<');
