const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('c:/Users/shanni/Documents/MTO Wizard/node_modules/puppeteer');

(async () => {
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu', '--allow-file-access-from-files'],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const pageErrors = [];
  const otherConsoleErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.toString()));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('ERR_CONNECTION_REFUSED')) {
      otherConsoleErrors.push(msg.text());
    }
  });

  const fileUrl = 'file:///' + path.resolve('vite-version/dist/PullSheetWizard.html').replace(/\\/g, '/');
  await page.goto(fileUrl, { waitUntil: 'load' });

  const movedTrainingRoot = path.resolve('vite-version/Training Data/MPR Training Data');
  const trainingRoot = fs.existsSync(movedTrainingRoot) ? movedTrainingRoot : path.resolve('vite-version/MPR Training Data');
  const roundContent = fs.readFileSync(
    path.join(trainingRoot, '182283-1 Lowenstein Replacment round Top/1 1-8 Grigio Aragona - Backer ON MDF/R641201N.mpr'),
    'utf8'
  );
  const chopContent = fs.readFileSync(
    path.join(trainingRoot, '180922-1 Morristown CBD/1-2 Cameo White SS/R9I0401N.mpr'),
    'utf8'
  );
  const noTrimContent = fs.readFileSync(
    path.join(trainingRoot, 'KPMG WS-07/1 1-8 1S Wilsonart Fawn Cypress 1S Backer/REL0101N.mpr'),
    'utf8'
  );

  const movedBeamsawRoot = path.resolve('vite-version/Training Data/Beamsaw');
  const cpMultiContent = fs.readFileSync(
    path.join(movedBeamsawRoot, '176011-1 Empire The College Board/1-4 Black-White/Run943/cpout.159'),
    'utf8'
  );
  const cpZeroTrimContent = fs.readFileSync(
    path.join(movedBeamsawRoot, '176011-1 Empire The College Board/174193-1 Manicure Desk/1-4 Prefinished Plywood/Run123/cpout.146'),
    'utf8'
  );
  const shelfRunContent = fs.readFileSync(
    path.resolve('demo-project/1-1-8 2S PB Core/shelf_run.cpout'),
    'utf8'
  );

  // Inject mixed .mpr, .hop, real PAT1/CUT1 CPOUT, and ORD1-only CPOUT files into app state and render wizard
  await page.evaluate(({ roundContent, chopContent, noTrimContent, cpMultiContent, cpZeroTrimContent, shelfRunContent }) => {
    window.state.files = [
      {
        name: 'R641201N.mpr',
        relativePath: '1 1-8 Round Top/R641201N.mpr',
        scannedPath: 'C:/TestJob',
        content: roundContent,
      },
      {
        name: 'R9I0401N.mpr',
        relativePath: '1-2 Cameo White SS/R9I0401N.mpr',
        scannedPath: 'C:/TestJob',
        content: chopContent,
      },
      {
        name: 'REL0101N.mpr',
        relativePath: '1 1-8 Fawn Cypress NoTrim/REL0101N.mpr',
        scannedPath: 'C:/TestJob',
        content: noTrimContent,
      },
      {
        name: 'closet_shelves.hop',
        relativePath: '3-4 Non MPR Material/closet_shelves.hop',
        scannedPath: 'C:/TestJob',
        content: 'VARS\nDX := 96.0\nDY := 48.0\nSTART\nSP(10.0, 10.0)\nG01(86.0, 38.0)',
      },
      {
        name: 'cpout.159',
        relativePath: '1-4 WHT BLK MCP/Run943/cpout.159',
        scannedPath: 'C:/TestJob',
        content: cpMultiContent,
      },
      {
        name: 'cpout.146',
        relativePath: '1-4 Prefin Plywood NoTrim/Run123/cpout.146',
        scannedPath: 'C:/TestJob',
        content: cpZeroTrimContent,
      },
      {
        name: 'shelf_run.cpout',
        relativePath: 'ORD1 Only Beamsaw/shelf_run.cpout',
        scannedPath: 'C:/TestJob',
        content: shelfRunContent,
      },
    ];
    window.state.metadata.jobNumber = 'TEST-VIS-01';
    document.getElementById('btn-generate-demo').click();
  }, { roundContent, chopContent, noTrimContent, cpMultiContent, cpZeroTrimContent, shelfRunContent });

  await new Promise((r) => setTimeout(r, 300));

  // Replace state.files cleanly after demo init and re-process via settings input trigger
  await page.evaluate(({ roundContent, chopContent, noTrimContent, cpMultiContent, cpZeroTrimContent, shelfRunContent }) => {
    window.state.files = [
      {
        name: 'R641201N.mpr',
        relativePath: '1 1-8 Round Top/R641201N.mpr',
        scannedPath: 'C:/TestJob',
        content: roundContent,
      },
      {
        name: 'R9I0401N.mpr',
        relativePath: '1-2 Cameo White SS/R9I0401N.mpr',
        scannedPath: 'C:/TestJob',
        content: chopContent,
      },
      {
        name: 'REL0101N.mpr',
        relativePath: '1 1-8 Fawn Cypress NoTrim/REL0101N.mpr',
        scannedPath: 'C:/TestJob',
        content: noTrimContent,
      },
      {
        name: 'closet_shelves.hop',
        relativePath: '3-4 Non MPR Material/closet_shelves.hop',
        scannedPath: 'C:/TestJob',
        content: 'VARS\nDX := 96.0\nDY := 48.0\nSTART\nSP(10.0, 10.0)\nG01(86.0, 38.0)',
      },
      {
        name: 'cpout.159',
        relativePath: '1-4 WHT BLK MCP/Run943/cpout.159',
        scannedPath: 'C:/TestJob',
        content: cpMultiContent,
      },
      {
        name: 'cpout.146',
        relativePath: '1-4 Prefin Plywood NoTrim/Run123/cpout.146',
        scannedPath: 'C:/TestJob',
        content: cpZeroTrimContent,
      },
      {
        name: 'shelf_run.cpout',
        relativePath: 'ORD1 Only Beamsaw/shelf_run.cpout',
        scannedPath: 'C:/TestJob',
        content: shelfRunContent,
      },
    ];
    const overcutInput = document.getElementById('settings-overcut');
    overcutInput.value = '2.0';
    overcutInput.dispatchEvent(new Event('input', { bubbles: true }));
  }, { roundContent, chopContent, noTrimContent, cpMultiContent, cpZeroTrimContent, shelfRunContent });

  await new Promise((r) => setTimeout(r, 300));

  console.log('--- TEST 1: Preview button appears on .mpr + PAT1/CUT1 cpout rows ONLY ---');
  const rowChecks = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.wizard-card'));
    return cards.map((card) => ({
      title: card.querySelector('.btn-custom-layup')?.getAttribute('data-mat-key') || '',
      previewCount: card.querySelectorAll('.btn-preview-sheet').length,
      layupCount: card.querySelectorAll('.btn-custom-layup').length,
    }));
  });
  console.log('Wizard cards:', rowChecks);
  assert.equal(rowChecks.length, 7);
  for (const c of rowChecks) {
    if (c.title.includes('Non MPR') || c.title.includes('ORD1 Only')) {
      assert.equal(c.previewCount, 0, `${c.title} must NOT render .btn-preview-sheet`);
    } else if (c.title.includes('WHT - BLK MCP')) {
      assert.equal(c.previewCount, 2, '2-sheet CPOUT card must render 2 .btn-preview-sheet buttons');
    } else {
      assert.equal(c.previewCount, 1, `Card ${c.title} must render .btn-preview-sheet`);
    }
  }

  console.log('--- TEST 2: Open Sheet Preview Modal on Round Top & Verify Non-Empty Konva Canvas ---');
  await page.evaluate(() => {
    const btn = document.querySelector('.btn-preview-sheet[data-mat-key*="Round Top"]');
    if (!btn) throw new Error('Round Top preview button missing');
    btn.click();
  });
  await new Promise((r) => setTimeout(r, 250));

  const previewInfo = await page.evaluate(() => {
    const modal = document.getElementById('mpr-preview-modal');
    const canvas = document.querySelector('#mpr-preview-konva-container canvas');
    const metrics = document.getElementById('mpr-preview-metrics')?.innerText || '';
    const ctx = canvas ? canvas.getContext('2d') : null;
    let nonZeroAlpha = 0;
    if (ctx && canvas.width > 0 && canvas.height > 0) {
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < data.length; i += 16) {
        if (data[i] > 0) nonZeroAlpha++;
      }
    }
    return {
      open: modal.open,
      title: document.getElementById('mpr-preview-title')?.textContent,
      subtitle: document.getElementById('mpr-preview-subtitle')?.textContent,
      canvasW: canvas ? canvas.width : 0,
      canvasH: canvas ? canvas.height : 0,
      nonZeroAlpha,
      metrics,
      chopDisabled: document.getElementById('check-preview-chop').disabled,
    };
  });
  console.log('Round Top Preview Info:', previewInfo);
  assert.equal(previewInfo.open, true);
  assert.ok(previewInfo.canvasW >= 600 && previewInfo.canvasH >= 380);
  assert.ok(previewInfo.nonZeroAlpha > 500, 'Preview Konva canvas must have rendered pixels');
  assert.ok(previewInfo.metrics.includes('Left (X=0): 0.25" ✓'));
  assert.equal(previewInfo.chopDisabled, true, 'Round top has no chop cuts so chop toggle is disabled');

  // Toggle pull box & bevels without errors
  await page.evaluate(() => {
    const crop = document.getElementById('check-preview-crop');
    const sec = document.getElementById('check-preview-secondary');
    crop.checked = false;
    crop.dispatchEvent(new Event('change'));
    sec.checked = false;
    sec.dispatchEvent(new Event('change'));
  });
  await new Promise((r) => setTimeout(r, 150));

  console.log('--- TEST 3: Transition from Preview -> Lay-Up Wizard Ghost Overlay ---');
  await page.evaluate(() => {
    document.getElementById('btn-preview-open-layup').click();
  });
  await new Promise((r) => setTimeout(r, 250));

  const layupOverlayInfo = await page.evaluate(() => {
    const previewModal = document.getElementById('mpr-preview-modal');
    const layupModal = document.getElementById('layup-wizard-modal');
    const overlayGroup = document.getElementById('layup-parts-overlay-group');
    const checkShow = document.getElementById('check-layup-show-parts');
    const canvas = document.querySelector('#layup-konva-container canvas');
    return {
      previewOpen: previewModal.open,
      layupOpen: layupModal.open,
      overlayVisible: overlayGroup && overlayGroup.style.display !== 'none',
      overlayChecked: checkShow && checkShow.checked,
      canvasW: canvas ? canvas.width : 0,
    };
  });
  console.log('Lay-Up Overlay Info:', layupOverlayInfo);
  assert.equal(layupOverlayInfo.previewOpen, false);
  assert.equal(layupOverlayInfo.layupOpen, true);
  assert.equal(layupOverlayInfo.overlayVisible, true);
  assert.equal(layupOverlayInfo.overlayChecked, true);
  assert.ok(layupOverlayInfo.canvasW > 0);

  // Toggle ghost overlay off and back on, then Confirm Lay-Up and verify no mprDrawing leaked into custom_layup
  await page.evaluate(() => {
    const checkShow = document.getElementById('check-layup-show-parts');
    checkShow.checked = false;
    checkShow.dispatchEvent(new Event('change'));
    checkShow.checked = true;
    checkShow.dispatchEvent(new Event('change'));
    document.getElementById('btn-confirm-layup').click();
  });
  await new Promise((r) => setTimeout(r, 250));

  const savedCustomLayup = await page.evaluate(() => {
    const matKey = Object.keys(window.state.materials).find((k) => k.includes('Round Top'));
    return window.state.materials[matKey].sheets[0].custom_layup;
  });
  console.log('Saved custom_layup keys:', Object.keys(savedCustomLayup));
  assert.ok(!('mprDrawing' in savedCustomLayup), 'mprDrawing must NOT be persisted in custom_layup');
  assert.ok(!('contours' in savedCustomLayup), 'contours must NOT be persisted in custom_layup');

  console.log('--- TEST 4: Non-MPR Lay-Up Wizard Hides Show Nested Parts Toggle ---');
  await page.evaluate(() => {
    const btn = document.querySelector('.btn-custom-layup[data-mat-key*="Non MPR"]');
    btn.click();
  });
  await new Promise((r) => setTimeout(r, 200));
  const hopOverlayHidden = await page.evaluate(() => {
    const g = document.getElementById('layup-parts-overlay-group');
    document.getElementById('btn-cancel-layup').click();
    return g.style.display === 'none';
  });
  assert.equal(hopOverlayHidden, true, 'Show Nested Parts toggle must stay hidden for .hop sheets');

  console.log('--- TEST 5: No-Trim Sheet Highlights Zero-Trim Edges & Chop Cuts Toggle Works ---');
  await page.evaluate(() => {
    document.querySelector('.btn-preview-sheet[data-mat-key*="NoTrim"]').click();
  });
  await new Promise((r) => setTimeout(r, 200));
  const noTrimInfo = await page.evaluate(() => {
    const warnPills = Array.from(document.querySelectorAll('#mpr-preview-metrics .mpr-trim-pill.warn')).map((el) => el.textContent);
    document.getElementById('btn-close-mpr-preview-footer').click();
    return { warnPills };
  });
  console.log('No-trim warn pills:', noTrimInfo.warnPills);
  assert.ok(noTrimInfo.warnPills.length >= 2, 'REL0101N should show Left and Bottom zero-trim warnings');

  await page.evaluate(() => {
    document.querySelector('.btn-preview-sheet[data-mat-key*="Cameo"]').click();
  });
  await new Promise((r) => setTimeout(r, 200));
  const chopToggleWorks = await page.evaluate(() => {
    const cb = document.getElementById('check-preview-chop');
    const wasDisabled = cb.disabled;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    document.getElementById('btn-close-mpr-preview').click();
    return !wasDisabled && document.getElementById('mpr-preview-modal').open === false;
  });
  assert.equal(chopToggleWorks, true, 'Chop-cut toggle should be enabled on R9I0401N and close cleanly');

  console.log('--- TEST 6: Beam Saw (cpout.159 Sheet 2) Unified Preview, Kerf Toggle & Lay-Up Ghost Overlay ---');
  await page.evaluate(() => {
    document.querySelector('.btn-preview-sheet[data-mat-key*="WHT - BLK MCP"][data-sheet-idx="1"]').click();
  });
  await new Promise((r) => setTimeout(r, 250));
  const sawPreviewInfo = await page.evaluate(() => {
    const canvas = document.querySelector('#mpr-preview-konva-container canvas');
    let nonZeroAlpha = 0;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 0) nonZeroAlpha++;
      }
    }
    const cbChop = document.getElementById('check-preview-chop');
    const chopWasDisabled = cbChop.disabled;
    cbChop.checked = true;
    cbChop.dispatchEvent(new Event('change'));
    return {
      open: document.getElementById('mpr-preview-modal').open,
      badge: document.getElementById('mpr-preview-badge')?.textContent,
      secondaryLabel: document.getElementById('label-preview-secondary')?.textContent,
      chopLabel: document.getElementById('label-preview-chop')?.textContent,
      drillsHidden: document.getElementById('wrap-preview-drills')?.style.display === 'none',
      chopEnabled: !chopWasDisabled,
      nonZeroAlpha,
      metrics: document.getElementById('mpr-preview-metrics')?.innerText || '',
    };
  });
  console.log('Beam Saw Sheet 2 Preview Info:', sawPreviewInfo);
  assert.equal(sawPreviewInfo.open, true);
  assert.equal(sawPreviewInfo.badge, 'Holzher Beam Saw Sheet Preview');
  assert.equal(sawPreviewInfo.secondaryLabel, 'Offcuts / Drops');
  assert.equal(sawPreviewInfo.chopLabel, 'Saw Kerf Cuts');
  assert.equal(sawPreviewInfo.drillsHidden, true);
  assert.equal(sawPreviewInfo.chopEnabled, true);
  assert.ok(sawPreviewInfo.nonZeroAlpha > 5000);
  assert.ok(sawPreviewInfo.metrics.includes('Parts: 4'));
  assert.ok(sawPreviewInfo.metrics.includes('Offcuts: 1'));

  await page.evaluate(() => {
    document.getElementById('btn-preview-open-layup').click();
  });
  await new Promise((r) => setTimeout(r, 250));
  const sawLayupInfo = await page.evaluate(() => {
    const overlayGroup = document.getElementById('layup-parts-overlay-group');
    const checkShow = document.getElementById('check-layup-show-parts');
    const visible = overlayGroup && overlayGroup.style.display !== 'none';
    const checked = !!(checkShow && checkShow.checked);
    document.getElementById('btn-confirm-layup').click();
    return { visible, checked };
  });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(sawLayupInfo.visible, true, 'Beam Saw Lay-Up Wizard shows overlay toggle');
  assert.equal(sawLayupInfo.checked, true, 'Beam Saw Show Nested Parts checked by default');

  const sawCustomLayup = await page.evaluate(() => {
    const matKey = Object.keys(window.state.materials).find((k) => k.includes('WHT - BLK MCP'));
    return window.state.materials[matKey].sheets[1].custom_layup;
  });
  assert.ok(!('sheetDrawing' in sawCustomLayup), 'sheetDrawing must NOT be persisted in custom_layup');
  assert.ok(!('contours' in sawCustomLayup), 'contours must NOT be persisted in custom_layup');

  console.log('--- TEST 7: Zero-Trim Beam Saw Sheet (cpout.146) Highlights Zero-Trim Edges ---');
  await page.evaluate(() => {
    document.querySelector('.btn-preview-sheet[data-mat-key*="1/4" ][data-mat-key*="Prefinished"], .btn-preview-sheet[data-mat-key*="Holzher Beam Saw"]:not([data-mat-key*="WHT - BLK MCP"])').click();
  });
  await new Promise((r) => setTimeout(r, 250));
  const sawNoTrim = await page.evaluate(() => {
    const warnPills = Array.from(document.querySelectorAll('#mpr-preview-metrics .mpr-trim-pill.warn')).map((el) => el.textContent);
    document.getElementById('btn-close-mpr-preview-footer').click();
    return warnPills;
  });
  console.log('Beam Saw Zero-Trim warn pills:', sawNoTrim);
  assert.ok(sawNoTrim.some((p) => p.includes('Left (X=0): 0.00"')), 'cpout.146 must warn on Left=0.00"');
  assert.ok(sawNoTrim.some((p) => p.includes('Bottom (Y=0): 0.00"')), 'cpout.146 must warn on Bottom=0.00"');

  if (pageErrors.length > 0 || otherConsoleErrors.length > 0) {
    throw new Error('Browser errors detected: ' + JSON.stringify({ pageErrors, otherConsoleErrors }));
  }

  await browser.close();
  console.log('\n>>> ALL UNIFIED SHEET KONVA VISUALIZER TESTS PASSED FLAWLESSLY! <<<');
})().catch((err) => {
  console.error('\nFAILED WITH ERROR:', err);
  process.exit(1);
});
