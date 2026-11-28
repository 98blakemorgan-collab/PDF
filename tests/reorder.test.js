// Page drag-reorder test, driven with Playwright's locator.dragTo().
// Runs the editor UI in Chromium (same engine as the app), reorders pages in the
// sidebar and the Organise grid, checks undo/redo, then saves and checks the
// page order in the exported PDF.
//
//   npm install --no-save playwright && npx playwright install chromium
//   node tests/reorder.test.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('playwright');
const { PDFDocument, StandardFonts } = require('../src/vendor/pdf-lib.min.js');

const SRC = path.join(__dirname, '..', 'src');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };

// Page N is (400 + N) pt wide, so the exported order can be read back from page widths.
async function makePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let n = 1; n <= 4; n++) doc.addPage([400 + n, 560]).drawText(String(n), { x: 140, y: 200, size: 200, font });
  const file = path.join(os.tmpdir(), 'folio-reorder-test.pdf');
  fs.writeFileSync(file, await doc.save());
  return file;
}

function serve() {
  const server = http.createServer((req, res) => {
    const file = path.normalize(path.join(SRC, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!file.startsWith(SRC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

(async () => {
  const pdf = await makePdf();
  const server = await serve();
  const browser = await chromium.launch();
  // Tall enough that the sidebar shows all four thumbnails without scrolling;
  // otherwise dragTo scrolls the list mid-drag and picks up the wrong thumbnail.
  const page = await browser.newPage({ viewport: { width: 1320, height: 1400 }, acceptDownloads: true });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);

  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#bOpen')]);
  await chooser.setFiles(pdf);
  const th = page.locator('#thumbs .th');
  await th.nth(3).waitFor();

  const orig = await th.evaluateAll(els => els.map(e => e.dataset.id));
  const order = async () => (await th.evaluateAll(els => els.map(e => e.dataset.id))).map(id => orig.indexOf(id) + 1).join('');
  const near = async (loc, where) => { const b = await loc.boundingBox(); return { x: where === 'right' ? b.width - 5 : where === 'left' ? 5 : 20, y: where === 'bottom' ? b.height - 5 : where === 'top' ? 5 : 20 }; };
  let failed = 0;
  const check = (label, got, want) => { const ok = got === want; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${got}${ok ? '' : ` (expected ${want})`}`); };

  // Sidebar: vertical list, drop on the lower half = after, upper half = before.
  await th.nth(0).dragTo(th.nth(2), { targetPosition: await near(th.nth(2), 'bottom') });
  check('sidebar: page 1 dropped after page 3', await order(), '2314');
  await th.nth(3).dragTo(th.nth(0), { targetPosition: await near(th.nth(0), 'top') });
  check('sidebar: last page dropped at the top', await order(), '4231');
  await page.click('#bUndo'); check('undo', await order(), '2314');
  await page.click('#bRedo'); check('redo', await order(), '4231');

  // Organise grid: horizontal, drop on the right half = after, left half = before.
  await page.click('#bOrganise');
  await th.nth(0).dragTo(th.nth(3), { targetPosition: await near(th.nth(3), 'right') });
  check('organise: first page dropped at the end', await order(), '2314');
  await th.nth(0).click(); await th.nth(1).click({ modifiers: ['Control'] });
  await th.nth(0).dragTo(th.nth(3), { targetPosition: await near(th.nth(3), 'left') });
  check('organise: two selected pages dragged together', await order(), '1234');
  await th.nth(3).dragTo(th.nth(0), { targetPosition: await near(th.nth(0), 'left') });
  check('organise: last page dropped at the front', await order(), '4123');
  await page.click('#bOrganise');

  // Save (the browser build downloads the file) and read the page order back.
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#bSave')]);
  const out = await PDFDocument.load(fs.readFileSync(await download.path()));
  check('saved PDF page order', out.getPages().map(p => Math.round(p.getWidth()) - 400).join(''), '4123');

  if (errors.length) { failed++; console.log('Page errors:', errors); }
  await browser.close(); server.close();
  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
