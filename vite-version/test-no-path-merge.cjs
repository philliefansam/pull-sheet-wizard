const puppeteer = require('c:/Users/shanni/Documents/MTO Wizard/node_modules/puppeteer');
const path = require('path');

(async () => {
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu', '--allow-file-access-from-files']
  });
  const page = await browser.newPage();
  const filePath = 'file:///' + path.resolve('vite-version/dist/PullSheetWizard.html').replace(/\\/g, '/');

  // Seed legacy poisoned localStorage before page scripts run (simulating user's browser)
  await page.evaluateOnNewDocument(() => {
    try {
      localStorage.setItem('ps_wizard_recent_root', 'Z:\\Holzher Cut 6120 (BEAM SAW)\\Empire Office\\182178-1 UBS Water Cooler');
    } catch (_) {}
  });

  await page.goto(filePath, { waitUntil: 'load' });
  await new Promise(r => setTimeout(r, 400));

  // Verify poisoned key was cleaned and local folder row does NOT merge stale paths
  const result = await page.evaluate(() => {
    const remainingKey = localStorage.getItem('ps_wizard_recent_root');

    // Simulate adding a local folder "182080-1 BCC"
    const dirEntry1 = {
      id: 'dir_test_1',
      name: '182080-1 BCC',
      machineHint: 'Homag CNC',
      handle: {
        name: '182080-1 BCC',
        values: async function* () {}
      }
    };
    window.state.selectedDirectories.push(dirEntry1);
    window.addLocalFolderRow(dirEntry1);

    // Edit another row to look like an unrelated directory, then add a 2nd local folder
    const dirEntry2 = {
      id: 'dir_test_2',
      name: '182080-1 BCC',
      machineHint: 'Beam Saw',
      handle: {
        name: '182080-1 BCC',
        values: async function* () {}
      }
    };

    // Even if row 1 had a pasted path typed into it manually, row 2 must NOT inherit row 1's path!
    const row1Input = document.querySelector('#paths-list-container .pasted-path-field');
    row1Input.value = 'Z:\\Homag CNC\\Empire Office\\182178-1 UBS Water Cooler';
    row1Input.dispatchEvent(new Event('input', { bubbles: true }));

    window.state.selectedDirectories.push(dirEntry2);
    window.addLocalFolderRow(dirEntry2);

    const inputs = Array.from(document.querySelectorAll('#paths-list-container .pasted-path-field')).map(i => i.value);
    const badges = Array.from(document.querySelectorAll('#paths-list-container .folder-path-badge')).map(b => b.textContent.trim());

    return {
      remainingKey,
      dir1InitialFullPath: dirEntry1.fullPath, // updated via input event above
      dir2FullPath: dirEntry2.fullPath,
      inputs,
      badges,
      recentRootAfterEdit: localStorage.getItem('ps_wizard_recent_root')
    };
  });

  console.log('No-Path-Merge Verification:', JSON.stringify(result, null, 2));

  if (result.remainingKey !== null) {
    throw new Error('Expected ps_wizard_recent_root to be cleared on init, got: ' + result.remainingKey);
  }
  if (result.recentRootAfterEdit !== null) {
    throw new Error('Expected ps_wizard_recent_root NOT to be set on input edit');
  }
  if (result.dir2FullPath !== '182080-1 BCC') {
    throw new Error('Expected dir2FullPath to be "182080-1 BCC" without merged prefix, got: ' + result.dir2FullPath);
  }
  if (result.inputs[1] !== '182080-1 BCC') {
    throw new Error('Expected 2nd row input to be "182080-1 BCC", got: ' + result.inputs[1]);
  }
  if (result.badges[0] !== 'Homag CNC' || result.badges[1] !== 'Beam Saw') {
    throw new Error('Expected distinct machine badges, got: ' + JSON.stringify(result.badges));
  }

  console.log('\n>>> NO-PATH-MERGE TEST PASSED SUCCESSFULLY! <<<');
  await browser.close();
})().catch(err => {
  console.error('Test Failed:', err);
  process.exit(1);
});
