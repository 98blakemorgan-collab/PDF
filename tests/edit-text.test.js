// "Edit text" test: edits text that is already in a PDF, saves, reopens the saved
// file and checks that the old words are really gone (not just covered) and the
// new words are there, with everything else left in place.
//
//   npm install --no-save playwright && npx playwright install chromium
//   node tests/edit-text.test.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('playwright');
const { PDFDocument, StandardFonts } = require('../src/vendor/pdf-lib.min.js');

const SRC = path.join(__dirname, '..', 'src');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const tmp = name => path.join(os.tmpdir(), 'folio-edit-' + name);

function serve() {
  const server = http.createServer((req, res) => {
    const file = path.normalize(path.join(SRC, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!file.startsWith(SRC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

// A PDF printed by Chromium: embedded subset fonts (Type0 / Identity-H), like Word or Google Docs output.
async function chromePdf(browser) {
  const p = await browser.newPage();
  await p.setContent(`<body style="font-family:Arial,sans-serif;margin:60px">
    <h1 style="font-size:28px">Quarterly Report</h1>
    <p style="font-size:14px;line-height:1.5;width:420px">The quick brown fox jumps over the lazy dog. Revenue grew by 12 percent compared with last year, driven by strong demand.</p>
    <p style="font-family:'Times New Roman',serif;font-size:16px;color:#c0392b">Invoice total: $1,250.00</p>
    <p style="font-size:12px">Contact: Jane Smith, Sales Manager</p></body>`);
  const file = tmp('chrome.pdf'); await p.pdf({ path: file, format: 'A4' }); await p.close();
  return file;
}
// A PDF using the standard (non-embedded) fonts, with two pieces of text on one line.
async function stdPdf() {
  const doc = await PDFDocument.create(); const page = doc.addPage([595, 842]);
  const f = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Name: John Citizen', { x: 72, y: 600, size: 11, font: f });
  page.drawText('Date: 1 March 2026', { x: 330, y: 600, size: 11, font: f });
  page.drawText('Signed in Sydney', { x: 72, y: 560, size: 11, font: f });
  const file = tmp('std.pdf'); fs.writeFileSync(file, await doc.save()); return file;
}

(async () => {
  const server = await serve();
  const browser = await chromium.launch();
  const files = { chrome: await chromePdf(browser), std: await stdPdf() };
  const page = await browser.newPage({ viewport: { width: 1320, height: 1000 }, acceptDownloads: true });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);

  let failed = 0;
  const check = (label, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? ` — ${detail}` : ''}`); };

  const open = async file => {
    const prev = await page.evaluate(() => { const S = window.__folio.S; S.dirty = false; return S.pages[0]?.id || null; });
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#bOpen')]);
    await fc.setFiles(file);
    await page.waitForFunction(prev => { const p = window.__folio.S.pages[0]; return p && p.id !== prev && document.querySelector(`.page[data-id="${p.id}"] canvas.pc`); }, prev);
  };
  const blocks = (i = 0) => page.evaluate(i => window.__folio.getBlocks(window.__folio.S.pages[i]).then(r => r.blocks.map(b => ({ text: b.text, x: b.x, y: b.first }))), i);
  const editTool = async () => { await page.keyboard.press('Escape'); await page.keyboard.press('e'); await page.locator('.tblock').first().waitFor(); };
  const clickBlock = async match => {
    const i = (await blocks()).findIndex(b => b.text.includes(match));
    await page.locator(`.tblock[data-tb="${i}"]`).click();
    await page.locator('.an.text.editing').waitFor();
  };
  const replaceWith = async text => { await page.keyboard.press('Control+a'); await page.keyboard.type(text); await page.keyboard.press('Escape'); };
  const saveAndReopen = async name => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bSave')]);
    const out = tmp(name); await dl.saveAs(out); await open(out); return blocks();
  };
  const texts = bs => bs.map(b => b.text).join(' | ');

  // 1. Paragraph in an embedded-font PDF
  await open(files.chrome); await editTool();
  const before = await blocks();
  check('finds the paragraphs', before.length === 4 && before[1].text.includes('\n'), texts(before));
  await clickBlock('quick brown');
  check('editor opens with the original text', (await page.locator('.an.text.editing').innerText()).startsWith('The quick brown fox'));
  await replaceWith('The slow red fox walks past the sleepy cat.\nRevenue grew by 15 percent.');
  await page.waitForSelector('.an.text.baked');
  check('edited text is drawn by the page itself (PDF font on screen)', await page.locator('.an.text.baked').count() === 1);
  check('font menu shows "PDF font"', await page.$eval('#font', el => el.value) === 'pdf');
  let after = await saveAndReopen('1.pdf');
  const fonts1 = await page.evaluate(() => window.__folio.pageFonts(0));
  const fontOf = (fonts, str) => fonts.filter(([t]) => t.includes(str)).map(([, f]) => f).join(',');
  check('saved text uses the PDF\'s own font', /LiberationSans(?!-Bold)/.test(fontOf(fonts1, 'slow red fox')), JSON.stringify(fonts1));
  check('a character missing from the embedded font falls back to a standard font', /Helvetica/.test(fontOf(fonts1, '5')), JSON.stringify(fonts1));
  check('old words removed from the saved file', !texts(after).includes('quick brown') && !texts(after).includes('12 percent'), texts(after));
  check('new words in the saved file', texts(after).includes('slow red fox') && texts(after).includes('15 percent'), texts(after));
  check('other text untouched', ['Quarterly Report', 'Invoice total: $1,250.00', 'Contact: Jane Smith'].every(t => texts(after).includes(t)), texts(after));
  const para = after.find(b => b.text.includes('slow red fox'));
  check('new text sits where the old text was', Math.abs(para.x - before[1].x) < 1 && Math.abs(para.y - before[1].y) < 1.5, JSON.stringify([para, before[1]]));

  // 1b. Switching to another font, and back to the PDF font
  await editTool(); await clickBlock('Contact'); await replaceWith('Contact: Sam Lee, Sales Manager');
  await page.keyboard.press('v'); await page.locator('.an.text', { hasText: 'Sam Lee' }).click();
  await page.selectOption('#font', 'Times');
  const st1 = await page.evaluate(() => window.__folio.S.pages[0].annots.find(a => a.text.includes('Sam Lee')));
  check('choosing Serif switches away from the PDF font', !st1.pf && st1.font === 'Times' && await page.locator('.an.text.baked', { hasText: 'Sam Lee' }).count() === 0, JSON.stringify(st1));
  await page.selectOption('#font', 'pdf');
  await page.waitForSelector('.an.text.baked');
  const fonts = await page.evaluate(() => window.__folio.pageFonts(0));
  check('choosing "PDF font" switches back', /LiberationSans/.test(fontOf(fonts, 'Sam')) && !/Times/.test(fontOf(fonts, 'L')), JSON.stringify(fonts));
  await open(files.chrome);

  // 2. Clicking without changing anything leaves the file alone
  await editTool(); await clickBlock('Invoice total'); await page.keyboard.press('Escape');
  const st = await page.evaluate(() => ({ cuts: (window.__folio.S.pages[0].cuts || []).length, annots: window.__folio.S.pages[0].annots.length, dirty: window.__folio.S.dirty }));
  check('unchanged edit is discarded', st.cuts === 0 && st.annots === 0 && !st.dirty, JSON.stringify(st));

  // 3. Deleting all the text, then undo
  await clickBlock('Contact'); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await page.keyboard.press('Escape');
  await page.keyboard.press('e');
  check('deleted text is gone', !texts(await blocks()).includes('Contact'));
  await page.click('#bUndo');
  check('undo brings it back', texts(await blocks()).includes('Contact: Jane Smith'));

  // 4. Standard fonts: two pieces of text on one line — edit one, the other must not move
  await open(files.std); await editTool();
  const s0 = await blocks(); const date0 = s0.find(b => b.text.startsWith('Date'));
  await clickBlock('Name:'); await replaceWith('Name: Alexandra Citizen-Smith');
  after = await saveAndReopen('4.pdf');
  const date1 = after.find(b => b.text.startsWith('Date'));
  check('standard-font text replaced', texts(after).includes('Alexandra Citizen-Smith') && !texts(after).includes('John Citizen'), texts(after));
  check('neighbouring text keeps its position', date1 && Math.abs(date1.x - date0.x) < 0.5 && Math.abs(date1.y - date0.y) < 0.5, JSON.stringify([date0, date1]));

  // 5. Edit, then rotate the page (saved through a different code path)
  await open(files.std); await editTool();
  await clickBlock('Signed in'); await replaceWith('Signed in Melbourne');
  await page.click('[data-act="rotr"]');
  await saveAndReopen('5.pdf');
  const t5 = await page.evaluate(() => window.__folio.pageText(0));
  check('edit survives rotating the page', t5.includes('Signed in Melbourne') && !t5.includes('Sydney') && t5.includes('John Citizen'), t5);

  if (errors.length) { failed++; console.log('Page errors:', errors); }
  await browser.close(); server.close();
  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
