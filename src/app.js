// Folio PDF — renderer. pdf.js renders pages, pdf-lib writes the output file.
import * as pdfjs from './vendor/pdf.min.mjs';
import { rewritePage, fontsInRects, textBlocks } from './textedit.js';

const V = new URL('./vendor/', import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = V + 'pdf.worker.min.mjs';
const PDF_OPTS = { cMapUrl: V + 'cmaps/', cMapPacked: true, standardFontDataUrl: V + 'standard_fonts/', wasmUrl: V + 'wasm/', iccUrl: V + 'iccs/' };
const { PDFDocument, rgb, degrees, StandardFonts, BlendMode, LineCapStyle } = window.PDFLib;

const api = window.api || null;
const isMac = api ? api.platform === 'darwin' : /Mac/.test(navigator.platform);
if (isMac && api) document.body.classList.add('mac');

// ---------- helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 10);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmtSize = n => (n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const baseName = p => String(p).split(/[\\/]/).pop();
const stem = n => n.replace(/\.pdf$/i, '');
const hex = h => { const n = parseInt(String(h).replace('#', ''), 16) || 0; return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
const isImg = f => /^image\//.test(f.type || '') || /\.(png|jpe?g|webp)$/i.test(f.name || '');
const mimeOf = f => f.type || (/\.jpe?g$/i.test(f.name) ? 'image/jpeg' : /\.webp$/i.test(f.name) ? 'image/webp' : /\.png$/i.test(f.name) ? 'image/png' : 'application/pdf');
const loadImg = url => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
const toBlob = (c, type, q) => new Promise(ok => c.toBlob(ok, type, q));
const dataUrlBytes = u => { const b = atob(u.split(',')[1]); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
const A4 = [595.28, 841.89];

const ICON = {
  open: 'M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.2h7.5A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z',
  save: 'M12 4v10m-4.5-4.5L12 14l4.5-4.5M5 19h14',
  select: 'M6 3.5l12.5 7-5.6 1.6-2.4 5.4z',
  text: 'M5 7V5h14v2M12 5v14m-3 0h6',
  tedit: 'M4 6V4h10v2M9 4v12m-2 0h4M13.5 19.5l1-3.5 5-5 2.5 2.5-5 5z',
  ink: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  hl: 'M8.5 13.5l7-7 3 3-7 7m-3-3l-1.5 4.5 4.5-1.5m-3-3l3 3M4 21h9',
  box: 'M4.5 5.5h15v13h-15z',
  wo: 'M8 19h11M5 15.5l9-9 5 5-7.5 7.5H8z',
  img: 'M4 5h16v14H4zM4 16l4.5-4.5 4 4 3-3L20 17M15.5 9.5h.01',
  sign: 'M3 17c2.5-3 4.5-9 7-9 2 0-1.5 9 1 9 1.8 0 3-4 4.5-4 1.2 0 1 3 2.6 3H21M3 21h18',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'M15 14l5-5-5-5m5 5H9.5a5.5 5.5 0 0 0 0 11H13',
  zin: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM20 20l-4.5-4.5M7.5 10.5h6m-3-3v6',
  zout: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM20 20l-4.5-4.5M7.5 10.5h6',
  grid: 'M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z',
  compress: 'M12 3v6m-3-3l3 3 3-3M12 21v-6m-3 3l3-3 3 3M4 12h16',
  rotl: 'M4 4v5h5M5 9a7.5 7.5 0 1 1 1.2 8',
  rotr: 'M20 4v5h-5m4 0a7.5 7.5 0 1 0-1.2 8',
  dup: 'M8 8h11v12H8zM5 16V4h11',
  blank: 'M6 3h8l4 4v14H6zm8 0v4h4m-6 4v6m-3-3h6',
  merge: 'M4 4h9v12H4zm7 4h9v12h-9',
  extract: 'M6 3h8l4 4v14H6zm8 0v4h4m-6 3v7m-3-3l3 3 3-3',
  check: 'M4 12.5l5 5L20 6.5',
  trash: 'M4 7h16m-10 4v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3',
  copy: 'M8 8h11v12H8zM5 16V4h11',
  pages: 'M7 3h10v14H7zM4 7v14h10',
  date: 'M4 6h16v14H4zm0 4h16M8 3v5m8-5v5',
};
const icon = n => `<svg class="i" viewBox="0 0 24 24"><path d="${ICON[n]}"/></svg>`;
$$('[data-i]').forEach(el => { const label = el.textContent.trim(); el.innerHTML = icon(el.dataset.i) + (label ? `<span class="lbl">${esc(label)}</span>` : ''); });

const STD = { Helvetica: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'], Times: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'], Courier: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'] };
const stdFont = a => STD[a.font][(a.bold ? 1 : 0) + (a.italic ? 2 : 0)];
const FONTS = { Helvetica: ['Helvetica', "Helvetica, Arial, sans-serif"], Times: ['TimesRoman', "'Times New Roman', Times, serif"], Courier: ['Courier', "'Courier New', Courier, monospace"] };
const TOOL_KEYS = { v: 'select', e: 'edit', t: 'text', d: 'ink', h: 'hl', r: 'box', w: 'wo', i: 'img', s: 'sign' };
const SIZES = [6, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 72];
$('#size').innerHTML = SIZES.map(s => `<option value="${s}">${s} pt</option>`).join('');
$('#size').value = '14';

// ---------- state ----------
const S = {
  sources: [], pages: [], images: {},
  zoom: 1, autoFit: true,
  tool: 'select', colors: { text: '#1a1a1a', ink: '#1d3fc4', hl: '#ffd400', box: '#d32f2f' }, size: 14, font: 'Helvetica', bold: false, italic: false,
  sel: null, editing: null, editBefore: null, editNew: false, pending: null,
  selPages: new Set(), anchor: null, current: 0,
  name: 'Untitled.pdf', savePath: null, dirty: false, organise: false,
};
const undoStack = [], redoStack = [];
const canvasCache = new Map(), thumbCache = new Map(), painting = new Map();

const byId = id => S.pages.find(p => p.id === id);
const tot = p => (((p.base + p.rot) % 360) + 360) % 360;
const dims = p => (tot(p) % 180 ? [p.h, p.w] : [p.w, p.h]);
const pageEl = id => $(`.page[data-id="${id}"]`);
// Edited text keeps the PDF's own font: it is written into the page itself (a.pf names the font
// resource) and pdf.js draws it, so the screen shows exactly what will be saved.
const usesPdfFont = (p, a) => a.type === 'text' && !!a.pf && a.pf.src === p.src && a.pf.idx === p.idx && !!a.text.trim();
const isBaked = (p, a) => usesPdfFont(p, a) && S.editing !== a.id && S.dragId !== a.id;
const cutsSig = p => (p.cuts && p.cuts.length ? p.cuts.map(c => c.r.map(v => v.toFixed(2)).join(',')).join(';') : '');
const bakedSig = p => p.annots.filter(a => isBaked(p, a)).map(a => [a.id, a.text, a.x.toFixed(2), a.y.toFixed(2), a.size, a.color, a.lh, a.pf.name, a.font, a.bold, a.italic].join('~')).join('|');
const cutSig = p => { const c = cutsSig(p), b = bakedSig(p); return c || b ? `${tot(p)}#${c}#${b}` : ''; };
function textLines(a) { const lh = a.lh || 1.2, bl = baseline(a.font) + (lh - 1.2) / 2; return a.text.split('\n').map((text, i) => ({ text, x: a.x, y: a.y + a.size * (bl + lh * i) })); }
const bakeItems = list => list.map(a => ({ id: a.id, name: a.pf.name, size: a.size, color: a.color, fallback: stdFont(a), lines: textLines(a) }));
const bakedWidths = new Map(), ghosts = new Map();
const thumbSig = p => cutSig(p) + '|' + p.annots.filter(a => a.type === 'text').map(a => [a.text, a.x, a.y, a.size, a.font, a.color, a.bold, a.italic].join('~')).join('|');
const findAnnot = id => { for (const p of S.pages) { const a = p.annots.find(x => x.id === id); if (a) return [p, a]; } return [null, null]; };

// ---------- UI feedback ----------
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3200); }
function hint(msg) { $('#hint').textContent = msg; document.body.classList.toggle('placing', !!S.pending); }
function busy(msg) { $('#busy').hidden = !msg; if (msg) $('#busyMsg').textContent = msg; }

function modal(html, cls = '') {
  const c = $('#modalCard'); c.className = 'card ' + cls; c.innerHTML = html; $('#modal').hidden = false;
  const f = c.querySelector('[autofocus]'); if (f) setTimeout(() => f.focus(), 30);
  return c;
}
function closeModal() { $('#modal').hidden = true; $('#modalCard').innerHTML = ''; if (S.modalClose) { const f = S.modalClose; S.modalClose = null; f(); } }
$('#modal').addEventListener('pointerdown', e => { if (e.target.id === 'modal') closeModal(); });
$('#modal').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeModal(); });
function confirmBox(title, msg, ok = 'OK') {
  return new Promise(res => {
    let done = false; const fin = v => { if (!done) { done = true; res(v); } };
    const c = modal(`<h2>${esc(title)}</h2><p>${esc(msg)}</p><div class="actions"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="cOk" autofocus>${esc(ok)}</button></div>`, 'small');
    S.modalClose = () => fin(false);
    $('#cOk', c).onclick = () => { S.modalClose = null; closeModal(); fin(true); };
  });
}

function setDirty(d) { S.dirty = d; api?.setDirty(d); updateStatus(); }
function updateTitle() { const t = S.pages.length ? `${S.dirty ? '• ' : ''}${S.name} — Folio PDF` : 'Folio PDF'; document.title = t; api?.setTitle(t); }

// ---------- undo ----------
const snapStr = () => JSON.stringify(S.pages);
function commit(before) { undoStack.push(before); if (undoStack.length > 150) undoStack.shift(); redoStack.length = 0; setDirty(true); updateUndo(); renderThumbs(); syncCanvases(); }
const snap = () => commit(snapStr());
function restore(str) { S.pages = JSON.parse(str); S.sel = S.editing = null; const ids = new Set(S.pages.map(p => p.id)); for (const id of [...S.selPages]) if (!ids.has(id)) S.selPages.delete(id); renderAll(); setDirty(true); }
function undo() { if (!undoStack.length) return; redoStack.push(snapStr()); restore(undoStack.pop()); }
function redo() { if (!redoStack.length) return; undoStack.push(snapStr()); restore(redoStack.pop()); }
function updateUndo() { $('#bUndo').disabled = !undoStack.length; $('#bRedo').disabled = !redoStack.length; }

// ---------- source documents ----------
// pdf-lib copies of each source (read-only), and pdf.js renders of pages whose original text was edited.
const libDocs = {};
const libDoc = si => (libDocs[si] ||= PDFDocument.load(S.sources[si].bytes, { ignoreEncryption: true, updateMetadata: false }));
const cutDocs = new Map();
const pageMatrix = async p => (await S.sources[p.src].doc.getPage(p.idx + 1)).getViewport({ scale: 1, rotation: tot(p) }).transform;
async function cutPageDoc(p, sig, withText) {
  const key = `${p.src}:${p.idx}:${sig}`;
  if (cutDocs.has(key)) { const v = cutDocs.get(key); cutDocs.delete(key); cutDocs.set(key, v); return v; }
  const cuts = clone(p.cuts || []);
  const texts = withText ? bakeItems(p.annots.filter(a => isBaked(p, a))) : [];
  const make = (async () => {
    const tmp = await PDFDocument.create();
    const [tp] = await tmp.copyPages(await libDoc(p.src), [p.idx]); tmp.addPage(tp);
    const res = await rewritePage(tmp, tp, { cuts, texts, m: texts.length ? await pageMatrix(p) : null });
    for (const [id, w] of Object.entries(res.widths)) bakedWidths.set(id, w);
    const task = pdfjs.getDocument({ data: await tmp.save(), ...PDF_OPTS });
    return { task, doc: await task.promise };
  })();
  cutDocs.set(key, make);
  while (cutDocs.size > 30) { const [k, v] = cutDocs.entries().next().value; cutDocs.delete(k); v.then(x => x.task.destroy()).catch(() => {}); }
  return make;
}
// the pdf.js page to draw for p: the original, or a copy with the edited text removed (and the new text written in)
async function renderSource(p) {
  const sig = cutSig(p);
  if (!sig) return S.sources[p.src].doc.getPage(p.idx + 1);
  return (await cutPageDoc(p, sig, true)).doc.getPage(1);
}
// the same, but without text added in Folio: used to find the PDF's own paragraphs
async function blockSource(p) {
  const sig = cutsSig(p);
  if (!sig) return S.sources[p.src].doc.getPage(p.idx + 1);
  return (await cutPageDoc(p, 'cuts#' + sig, false)).doc.getPage(1);
}
// redraw pages whose canvas no longer matches their edits
function syncCanvases() {
  for (const el of $$('.page')) { const p = byId(el.dataset.id); const c = p && canvasCache.get(p.id); if (c && c.sig !== cutSig(p)) paintPage(el); }
}
// while a page is redrawn, hide where PDF-font text used to be
function addGhost(p, a) {
  if (!usesPdfFont(p, a)) return;
  const el = $(`.an.text[data-id="${a.id}"]`);
  const w = bakedWidths.get(a.id) || (el ? el.offsetWidth / S.zoom : a.size * a.text.length * 0.5);
  const n = a.text.split('\n').length, lh = a.lh || 1.2;
  (ghosts.get(p.id) || ghosts.set(p.id, []).get(p.id)).push({ x: a.x - 1, y: a.y, w: w + 2, h: a.size * lh * n, bg: a.bg || '#ffffff' });
}
function resetSources() {
  S.sources.forEach(s => s.task.destroy()); S.sources = [];
  for (const k of Object.keys(libDocs)) delete libDocs[k];
  for (const v of cutDocs.values()) v.then(x => x.task.destroy()).catch(() => {});
  cutDocs.clear(); blockCache.clear();
}

// ---------- loading ----------
async function loadPdf(bytes, name) {
  const task = pdfjs.getDocument({ data: bytes.slice(), ...PDF_OPTS });
  const doc = await task.promise;
  const pages = [];
  for (let i = 0; i < doc.numPages; i++) {
    const pg = await doc.getPage(i + 1);
    const vp = pg.getViewport({ scale: 1, rotation: 0 });
    pages.push({ id: uid(), src: null, idx: i, base: pg.rotate || 0, rot: 0, w: vp.width, h: vp.height, annots: [] });
  }
  return { source: { name, bytes, doc, task }, pages };
}

async function addImageBytes(bytes, mime) {
  let blob = new Blob([bytes], { type: mime });
  let url = URL.createObjectURL(blob);
  const img = await loadImg(url);
  let kind = mime === 'image/jpeg' ? 'jpg' : 'png';
  const big = Math.max(img.naturalWidth, img.naturalHeight) > 3200;
  if (big || (mime !== 'image/jpeg' && mime !== 'image/png')) {
    const k = Math.min(1, 3200 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    blob = await toBlob(c, kind === 'jpg' ? 'image/jpeg' : 'image/png', 0.9);
    bytes = new Uint8Array(await blob.arrayBuffer()); URL.revokeObjectURL(url); url = URL.createObjectURL(blob);
  }
  const id = uid();
  S.images[id] = { bytes, kind, url, w: img.naturalWidth, h: img.naturalHeight };
  return id;
}

async function imagePage(f) {
  const id = await addImageBytes(f.data, mimeOf(f));
  const im = S.images[id];
  const portrait = im.h >= im.w;
  let w = portrait ? A4[0] : A4[1];
  let h = w * im.h / im.w;
  return { id: uid(), src: -1, idx: 0, base: 0, rot: 0, w, h, annots: [{ id: uid(), type: 'img', img: id, x: 0, y: 0, w, h }] };
}

// files: [{name, type, data:Uint8Array}] ; mode: replace | insert
async function openFiles(files, mode = 'replace') {
  if (!files.length) return;
  busy(`Opening ${files.length > 1 ? files.length + ' files' : files[0].name}…`);
  const loaded = [];
  try {
    for (const f of files) {
      try {
        if (isImg(f)) loaded.push({ pages: [await imagePage(f)] });
        else loaded.push(await loadPdf(f.data, f.name));
      } catch (err) {
        console.error(err);
        toast(err && err.name === 'PasswordException' ? `${f.name} is password-protected — remove the password first.` : `Couldn't open ${f.name}.`);
      }
    }
    if (!loaded.length) return;
    if (mode === 'replace') {
      resetSources(); canvasCache.clear(); thumbCache.clear();
      undoStack.length = redoStack.length = 0; S.selPages.clear(); S.current = 0; S.sel = S.editing = null; S.autoFit = true; S.organise = false;
      const pdfFiles = files.filter(f => !isImg(f));
      S.name = files.length === 1 && pdfFiles.length === 1 ? files[0].name : (files.length > 1 ? 'Combined.pdf' : stem(files[0].name).replace(/\.\w+$/, '') + '.pdf');
      S.savePath = null;
    } else snap();
    const newPages = [];
    for (const l of loaded) {
      if (l.source) { const si = S.sources.push(l.source) - 1; l.pages.forEach(p => { p.src = si; }); }
      newPages.push(...l.pages);
    }
    if (mode === 'replace') S.pages = newPages;
    else { const at = S.pages.length ? insertAt() : 0; S.pages.splice(at, 0, ...newPages); toast(`Added ${newPages.length} page${newPages.length > 1 ? 's' : ''}`); }
    renderAll();
    setDirty(mode !== 'replace' || files.length > 1 || isImg(files[0]));
    if (mode === 'replace') $('#viewer').scrollTop = 0;
  } finally { busy(false); }
}

function newBlank() {
  resetSources(); canvasCache.clear(); thumbCache.clear();
  undoStack.length = redoStack.length = 0; S.selPages.clear(); S.current = 0; S.autoFit = true; S.organise = false;
  S.pages = [{ id: uid(), src: -1, idx: 0, base: 0, rot: 0, w: A4[0], h: A4[1], annots: [] }];
  S.name = 'Untitled.pdf'; S.savePath = null; renderAll(); setDirty(true); setTool('text');
}

const fileIn = $('#fileIn');
function pickFiles(kind, multi = true) {
  if (api) return api.open(kind, multi);
  return new Promise(res => {
    fileIn.accept = kind === 'image' ? 'image/png,image/jpeg,image/webp' : kind === 'any' ? 'application/pdf,image/png,image/jpeg,image/webp' : 'application/pdf';
    fileIn.multiple = multi; fileIn.value = '';
    fileIn.onchange = async () => res(await Promise.all([...fileIn.files].map(async f => ({ name: f.name, type: f.type, data: new Uint8Array(await f.arrayBuffer()) }))));
    fileIn.click();
  });
}
async function guardDiscard() { return !S.dirty || !S.pages.length || confirmBox('Discard unsaved changes?', 'Your edits to the current PDF haven\'t been saved.', 'Discard'); }
async function openDialog() { if (!(await guardDiscard())) return; const f = await pickFiles('pdf'); if (f.length) openFiles(f, 'replace'); }

// ---------- rendering ----------
function fitZoom() {
  const v = $('#viewer'); const vw = v.clientWidth - 56;
  if (vw <= 0 || !S.pages.length) return S.zoom;
  const maxW = Math.max(...S.pages.map(p => dims(p)[0]));
  return clamp(vw / maxW, 0.25, 2);
}

function renderAll() {
  document.body.classList.toggle('nodoc', !S.pages.length);
  document.body.classList.toggle('organise', S.organise);
  $('#bOrganise').classList.toggle('on', S.organise);
  if (S.current >= S.pages.length) S.current = Math.max(0, S.pages.length - 1);
  if (S.autoFit && !S.organise) S.zoom = fitZoom();
  renderPages(); renderThumbs(); updateStatus(); updateUndo(); updateToolUI();
}

const pageIO = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) paintPage(e.target); }, { root: $('#viewer'), rootMargin: '800px 0px' });
function renderPages() {
  pageIO.disconnect();
  const box = $('#pages');
  box.innerHTML = S.pages.map((p, i) => { const [w, h] = dims(p); return `<div class="page${i === S.current ? ' cur' : ''}" data-id="${p.id}" style="width:${w * S.zoom}px;height:${h * S.zoom}px"><div class="layer"></div></div>`; }).join('');
  for (const el of $$('.page', box)) {
    const p = byId(el.dataset.id); const c = canvasCache.get(p.id);
    if (c && c.rot === tot(p) && c.sig === cutSig(p)) el.prepend(c.canvas);
    renderLayer(p, el); pageIO.observe(el);
  }
}

function cacheSet(id, entry) {
  canvasCache.delete(id); canvasCache.set(id, entry);
  while (canvasCache.size > 36) { const [k, v] = canvasCache.entries().next().value; canvasCache.delete(k); v.canvas.remove(); v.canvas.width = 0; }
}

async function renderCanvas(p, scale) {
  const [w, h] = dims(p);
  const maxPx = 5e7; if (w * h * scale * scale > maxPx) scale = Math.sqrt(maxPx / (w * h));
  const canvas = document.createElement('canvas');
  if (p.src < 0) { canvas.width = Math.ceil(w * scale); canvas.height = Math.ceil(h * scale); const x = canvas.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, canvas.width, canvas.height); return canvas; }
  const pg = await renderSource(p);
  const vp = pg.getViewport({ scale, rotation: tot(p) });
  canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await pg.render({ canvasContext: ctx, canvas, viewport: vp, annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS }).promise;
  return canvas;
}

async function paintPage(el) {
  const p = byId(el.dataset.id); if (!p) return;
  const scale = S.zoom * (window.devicePixelRatio || 1);
  const sig = cutSig(p);
  const key = `${tot(p)}:${scale.toFixed(3)}:${sig}`;
  const c = canvasCache.get(p.id);
  if (c && c.key === key) { if (!c.canvas.isConnected) el.prepend(c.canvas); cacheSet(p.id, c); return; }
  if (painting.get(p.id) === key) return;
  painting.set(p.id, key);
  try {
    const canvas = await renderCanvas(p, scale);
    if (painting.get(p.id) !== key) return;
    canvas.className = 'pc';
    const old = canvasCache.get(p.id); if (old) old.canvas.remove();
    cacheSet(p.id, { key, rot: tot(p), sig, scale, canvas });
    const cur = pageEl(p.id); if (cur && byId(p.id) && tot(byId(p.id)) === tot(p)) {
      cur.prepend(canvas);
      if (cutSig(byId(p.id)) === sig) {
        $$('.cutmask, .ghostmask', cur).forEach(m => m.remove()); ghosts.delete(p.id);
        $$('.an.text.pdffont', cur).forEach(t => { t.classList.add('baked'); const bw = bakedWidths.get(t.dataset.id); if (bw) t.style.width = bw * S.zoom + 'px'; });
      }
    }
  } catch (err) { console.error(err); }
  finally { if (painting.get(p.id) === key) painting.delete(p.id); }
}

const inkPath = pts => {
  if (pts.length < 3) return 'M' + pts.map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join(' L');
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) { const m = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2]; d += ` Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}`; }
  const l = pts[pts.length - 1]; return d + ` L${l[0].toFixed(1)} ${l[1].toFixed(1)}`;
};
function inkBox(a) { const xs = a.pts.map(q => q[0]), ys = a.pts.map(q => q[1]); const pad = a.width / 2 + 2; const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad; return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y }; }
const pos = (b, z) => `left:${b.x * z}px;top:${b.y * z}px;width:${b.w * z}px;height:${b.h * z}px`;

function floatBar(a, b, z) {
  const canAll = (a.type === 'img' || a.type === 'text') && S.pages.length > 1;
  return `<div class="fl" style="left:${b.x * z}px;top:${b.y * z}px">`
    + `<button data-fa="dup">${icon('copy')}Duplicate</button>`
    + (canAll ? `<button data-fa="all">${icon('pages')}All pages</button>` : '')
    + `<button data-fa="del">${icon('trash')}Delete</button></div>`;
}

function syncEditing() {
  if (!S.editing) return;
  const t = $(`.an.text.editing[data-id="${S.editing}"]`); const [, a] = findAnnot(S.editing);
  if (t && a) a.text = t.innerText.replace(/\n$/, '');
}

function renderLayer(p, el = pageEl(p.id)) {
  if (!el) return;
  syncEditing();
  const L = $('.layer', el), z = S.zoom, [w, h] = dims(p);
  let svg = '', html = '', fl = '';
  for (const a of p.annots) {
    const sel = S.sel === a.id;
    if (a.type === 'ink') {
      const d = inkPath(a.pts);
      svg += `<path d="${d}" stroke="${esc(a.color)}" stroke-width="${a.width}" data-ink="${a.id}"/><path class="hit" d="${d}" stroke-width="${a.width + 10}" data-id="${a.id}"/>`;
      if (sel) { const b = inkBox(a); html += `<div class="selbox" style="${pos(b, z)}"></div>`; fl = floatBar(a, b, z); }
    } else if (a.type === 'text') {
      const ed = S.editing === a.id;
      const pf = isBaked(p, a), fresh = pf && canvasCache.get(p.id)?.sig === cutSig(p), bw = pf && bakedWidths.get(a.id);
      html += `<div class="an text${sel ? ' sel' : ''}${ed ? ' editing' : ''}${pf ? ' pdffont' : ''}${fresh ? ' baked' : ''}" data-id="${a.id}"${ed ? ' contenteditable="plaintext-only" spellcheck="true"' : ''} style="${fresh && bw ? `width:${bw * z}px;` : ''}left:${a.x * z}px;top:${a.y * z}px;font-size:${a.size * z}px;color:${esc(a.color)};font-family:${FONTS[a.font][1]};line-height:${a.lh || 1.2}${a.bold ? ';font-weight:700' : ''}${a.italic ? ';font-style:italic' : ''}">${esc(a.text)}</div>`;
      if (sel && !ed) fl = floatBar(a, { x: a.x, y: a.y }, z);
    } else {
      const inner = a.type === 'img' ? `<img src="${esc(S.images[a.img]?.url || '')}" alt="">` : '';
      const style = a.type === 'hl' ? `;background:${esc(a.color)}` : a.type === 'box' ? `;border:${a.bw * z}px solid ${esc(a.color)}` : '';
      html += `<div class="an ${a.type}${sel ? ' sel' : ''}" data-id="${a.id}" style="${pos(a, z)}${style}">${inner}${sel ? '<i class="h"></i>' : ''}</div>`;
      if (sel) fl = floatBar(a, a, z);
    }
  }
  // while the page is being redrawn without the edited text, hide the old words
  let masks = '';
  const shown = canvasCache.get(p.id);
  if (p.cuts && p.cuts.length && (!shown || shown.sig !== cutSig(p))) for (const c of p.cuts) if (c.d && c.rot === tot(p)) masks += `<div class="cutmask" style="${pos(c.d, z)};background:${esc(c.bg || '#fff')}"></div>`;
  for (const g of ghosts.get(p.id) || []) masks += `<div class="ghostmask cutmask" style="${pos(g, z)};background:${esc(g.bg)}"></div>`;
  L.innerHTML = `${masks}<div class="tblocks"></div><svg class="inks" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${svg}</svg>${html}${fl}`;
  if (S.tool === 'edit') fillBlocks(p, el);
  if (S.editing) {
    const t = $(`.an.text.editing[data-id="${S.editing}"]`, L);
    if (t && document.activeElement !== t) { t.focus(); const r = document.createRange(); r.selectNodeContents(t); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  }
}

// thumbnails
let thumbQ = Promise.resolve();
const thumbIO = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) queueThumb(e.target.dataset.id); }, { root: $('#thumbs'), rootMargin: '500px' });
function queueThumb(id) {
  thumbQ = thumbQ.then(async () => {
    const p = byId(id); if (!p) return;
    const sig = thumbSig(p);
    const c = thumbCache.get(id); if (c && c.rot === tot(p) && c.sig === sig) return;
    const [w, h] = dims(p); const scale = 300 / Math.max(w, h);
    try {
      const canvas = await renderCanvas(p, scale);
      const x = canvas.getContext('2d');
      if (p.src < 0) for (const a of p.annots) if (a.type === 'img' && S.images[a.img]) { const im = await loadImg(S.images[a.img].url); x.drawImage(im, a.x * scale, a.y * scale, a.w * scale, a.h * scale); }
      for (const a of p.annots) if (a.type === 'text' && !isBaked(p, a)) { // so added text shows in the thumbnail
        const lh = a.lh || 1.2; x.fillStyle = a.color; x.textBaseline = 'alphabetic';
        x.font = `${a.italic ? 'italic ' : ''}${a.bold ? '700 ' : ''}${a.size * scale}px ${FONTS[a.font][1]}`;
        a.text.split('\n').forEach((ln, i) => x.fillText(ln, a.x * scale, (a.y + a.size * (baseline(a.font) + (lh - 1.2) / 2 + lh * i)) * scale));
      }
      thumbCache.set(id, { rot: tot(p), sig, canvas });
      const el = $(`.th[data-id="${id}"] .tc`); if (el) { el.innerHTML = ''; el.append(canvas); }
    } catch (e) { console.error(e); }
  });
}
function renderThumbs() {
  thumbIO.disconnect();
  const T = $('#thumbs');
  T.innerHTML = S.pages.map((p, i) => { const [w, h] = dims(p); return `<div class="th${S.selPages.has(p.id) ? ' on' : ''}${i === S.current ? ' cur' : ''}" draggable="true" data-id="${p.id}"><div class="tc" style="aspect-ratio:${w}/${h}"></div><span>${i + 1}${p.annots.length ? '<b title="Has edits"></b>' : ''}</span></div>`; }).join('');
  for (const el of $$('.th', T)) { const p = byId(el.dataset.id); const c = thumbCache.get(p.id); if (c && c.rot === tot(p) && c.sig === thumbSig(p)) $('.tc', el).append(c.canvas); thumbIO.observe(el); }
}
function refreshThumbSel() { for (const el of $$('.th')) { const i = S.pages.findIndex(p => p.id === el.dataset.id); el.classList.toggle('on', S.selPages.has(el.dataset.id)); el.classList.toggle('cur', i === S.current); } }

function updateStatus() {
  const has = S.pages.length > 0;
  $('#stName').textContent = has ? S.name + (S.dirty ? '  ·  edited' : '') : '';
  $('#stInfo').textContent = has ? `Page ${S.current + 1} of ${S.pages.length}${S.selPages.size > 1 ? ` · ${S.selPages.size} selected` : ''} · ${Math.round(S.zoom * 100)}%` : '';
  $('#zoomLbl').textContent = Math.round(S.zoom * 100) + '%';
  updateTitle();
}

function setCurrent(i, scrollThumb = true) {
  if (i === S.current || i < 0 || i >= S.pages.length) return;
  S.current = i;
  $$('.page').forEach((el, k) => el.classList.toggle('cur', k === i));
  refreshThumbSel(); updateStatus();
  if (scrollThumb && !S.organise) $$('.th')[i]?.scrollIntoView({ block: 'nearest' });
}
function goTo(i) { const p = S.pages[i]; if (!p) return; setCurrent(i); const el = pageEl(p.id); if (el) $('#viewer').scrollTo({ top: el.offsetTop - 20 }); }

let scrollRaf = 0;
$('#viewer').addEventListener('scroll', () => {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0; const v = $('#viewer'); const mid = v.scrollTop + v.clientHeight * 0.35; let i = 0;
    for (const el of $$('.page')) { if (el.offsetTop <= mid) i++; else break; }
    setCurrent(Math.max(0, i - 1));
  });
});

function setZoom(z) {
  const v = $('#viewer'); const r = v.scrollTop / Math.max(1, v.scrollHeight);
  S.autoFit = false; S.zoom = clamp(z, 0.25, 4); renderPages(); v.scrollTop = r * v.scrollHeight; updateStatus();
}
$('#viewer').addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); setZoom(S.zoom * Math.exp(-e.deltaY * 0.004)); }, { passive: false });
let rsT; window.addEventListener('resize', () => { clearTimeout(rsT); rsT = setTimeout(() => { if (S.autoFit && S.pages.length && !S.organise) { S.zoom = fitZoom(); renderPages(); updateStatus(); } }, 120); });

// ---------- tools ----------
function setTool(t) {
  if (t === 'sign') { openSign(); return; }
  if (t === 'img') { pickImageToPlace(); return; }
  if (S.editing) finishEdit();
  S.tool = t; S.pending = null; hint(t === 'edit' ? 'Click any text in the PDF to edit it' : '');
  if (t !== 'select') select(null);
  document.body.className = document.body.className.replace(/\btool-\w+/g, '').trim() + ' tool-' + t;
  updateToolUI();
  if (t === 'edit') for (const el of $$('.page')) { const p = byId(el.dataset.id); if (p) fillBlocks(p, el); }
}
function colorKey() {
  if (S.sel) { const [, a] = findAnnot(S.sel); if (a && S.colors[a.type] !== undefined) return a.type; if (a) return null; }
  return S.colors[S.tool] !== undefined ? S.tool : null;
}
function updateToolUI() {
  $$('#tools [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === S.tool));
  const [, a] = S.sel ? findAnnot(S.sel) : [];
  const k = colorKey();
  $('#style').classList.toggle('dim', !k);
  if (k) $('#color').value = a && a.color ? a.color : S.colors[k];
  const showFont = (a && a.type === 'text') || (!a && S.tool === 'text');
  $('#font').style.display = $('#bBold').style.display = $('#bItalic').style.display = showFont ? '' : 'none';
  const fa = a && a.type === 'text' ? a : S;
  $('#bBold').classList.toggle('on', !!fa.bold); $('#bItalic').classList.toggle('on', !!fa.italic);
  const pdfOpt = $('#font option[value="pdf"]'); pdfOpt.hidden = !(a && a.type === 'text' && (a.pf || a.pfOff));
  if (a && a.type === 'text') { setSizeValue(a.size); $('#font').value = a.pf ? 'pdf' : a.font; }
  else if (a && a.type === 'ink') $('#size').value = String(nearest(a.width * 6));
  else $('#size').value = String(S.size);
}
function setSizeValue(v) {
  const sel = $('#size'); $$('option.custom', sel).forEach(o => o.remove());
  if (!SIZES.includes(v)) { const o = document.createElement('option'); o.className = 'custom'; o.value = String(v); o.textContent = `${v} pt`; const after = [...sel.options].find(x => +x.value > v); sel.insertBefore(o, after || null); }
  sel.value = String(v);
}
const nearest = v => SIZES.reduce((b, s) => (Math.abs(s - v) < Math.abs(b - v) ? s : b), SIZES[0]);
$('#tools').addEventListener('click', e => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });

function select(id) {
  if (S.sel === id) return;
  const prev = S.sel; S.sel = id;
  for (const pid of new Set([prev, id].filter(Boolean).map(x => findAnnot(x)[0]?.id))) { const p = byId(pid); if (p) renderLayer(p); }
  updateToolUI();
}
function changeSelected(fn) {
  const [p, a] = S.sel ? findAnnot(S.sel) : [];
  if (!a) return false;
  const before = snapStr(); syncEditing(); if (isBaked(p, a)) addGhost(p, a); fn(a); renderLayer(p); commit(before); return true;
}
$('#color').addEventListener('input', e => {
  const v = e.target.value; const k = colorKey(); if (!k) return;
  if (!S.sel) { S.colors[k] = v; return; }
  const [p, a] = findAnnot(S.sel); if (!a) return;
  a.color = v; renderLayer(p);
});
$('#color').addEventListener('change', e => { if (S.sel) { const [p, a] = findAnnot(S.sel); if (a) { S.colors[a.type] = e.target.value; setDirty(true); undoStack.push(snapStr()); renderLayer(p); syncCanvases(); } } });
$('#size').addEventListener('change', e => {
  const v = +e.target.value; S.size = v;
  changeSelected(a => { if (a.type === 'text') a.size = v; else if (a.type === 'ink') a.width = Math.max(0.5, v / 6); else if (a.type === 'box') a.bw = Math.max(0.5, v / 7); });
});
$('#font').addEventListener('change', e => {
  const v = e.target.value;
  if (v !== 'pdf') S.font = v;
  changeSelected(a => {
    if (a.type !== 'text') return;
    if (v === 'pdf') { if (a.pfOff) { const { font, bold, italic, ...pf } = a.pfOff; Object.assign(a, { pf, font, bold, italic }); delete a.pfOff; } }
    else { if (a.pf) { a.pfOff = { ...a.pf, font: a.font, bold: a.bold, italic: a.italic }; delete a.pf; } a.font = v; }
  });
  updateToolUI();
});
for (const k of ['bold', 'italic']) {
  $(k === 'bold' ? '#bBold' : '#bItalic').addEventListener('click', () => {
    const [, a] = S.sel ? findAnnot(S.sel) : [];
    if (a && a.type === 'text') changeSelected(x => { if (x.pf) { x.pfOff = { ...x.pf, font: x.font, bold: x.bold, italic: x.italic }; delete x.pf; } x[k] = !x[k]; }); else S[k] = !S[k];
    updateToolUI();
  });
}

function deleteSelected() {
  const [p, a] = S.sel ? findAnnot(S.sel) : []; if (!a) return;
  const before = snapStr(); p.annots = p.annots.filter(x => x !== a); S.sel = null; commit(before); renderLayer(p); updateToolUI();
}

function startEdit(id) {
  const [p, a] = findAnnot(id); if (!p) return;
  if (isBaked(p, a)) addGhost(p, a);
  S.editBefore = snapStr(); S.editNew = false; S.editing = id; S.sel = id; renderLayer(p); updateToolUI(); syncCanvases();
}
function finishEdit() {
  const id = S.editing; if (!id) return;
  syncEditing(); S.editing = null;
  const [p, a] = findAnnot(id); if (!a) return;
  if (a.orig !== undefined && S.editNew) {
    const unchanged = a.text === a.orig; const cutIds = new Set(a.cutIds || []);
    delete a.orig; delete a.cutIds;
    if (unchanged) { // nothing changed: put the original text back untouched
      p.annots = p.annots.filter(x => x !== a); p.cuts = (p.cuts || []).filter(c => !cutIds.has(c.id)); if (S.sel === id) S.sel = null;
      renderLayer(p); repaint(p); updateToolUI(); return;
    }
    if (!a.text.trim()) { p.annots = p.annots.filter(x => x !== a); if (S.sel === id) S.sel = null; }
    renderLayer(p); commit(S.editBefore); updateToolUI(); return;
  }
  if (!a.text.trim()) { p.annots = p.annots.filter(x => x !== a); if (S.sel === id) S.sel = null; if (!S.editNew) commit(S.editBefore); }
  else if (S.editNew || S.editBefore !== snapStr()) commit(S.editBefore);
  renderLayer(p); updateToolUI(); syncCanvases();
}
$('#pages').addEventListener('focusout', e => { const t = e.target.closest?.('.an.text.editing'); if (t && t.dataset.id === S.editing) setTimeout(() => { if (S.editing === t.dataset.id && !t.contains(document.activeElement)) finishEdit(); }, 0); });
$('#pages').addEventListener('dblclick', e => { const t = e.target.closest('.an.text'); if (t && S.tool === 'select') startEdit(t.dataset.id); });

function drag(pel, e, move, end) {
  try { pel.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  const mv = ev => move(ev);
  const up = ev => { pel.removeEventListener('pointermove', mv); pel.removeEventListener('pointerup', up); pel.removeEventListener('pointercancel', up); end && end(ev); };
  pel.addEventListener('pointermove', mv); pel.addEventListener('pointerup', up); pel.addEventListener('pointercancel', up);
}

function rotatePoint(x, y, dw, dh, dir) { return dir > 0 ? [dh - y, x] : [y, dw - x]; }
function rotatePage(p, dir) {
  const [dw, dh] = dims(p);
  for (const a of p.annots) {
    if (a.type === 'ink') a.pts = a.pts.map(([x, y]) => rotatePoint(x, y, dw, dh, dir));
    else if (a.type === 'text') { [a.x, a.y] = rotatePoint(a.x, a.y, dw, dh, dir); if (dir > 0) a.x -= a.size; else a.y -= a.size; }
    else if (a.type === 'img') { const [cx, cy] = rotatePoint(a.x + a.w / 2, a.y + a.h / 2, dw, dh, dir); a.x = cx - a.w / 2; a.y = cy - a.h / 2; }
    else { const [x1, y1] = rotatePoint(a.x, a.y, dw, dh, dir), [x2, y2] = rotatePoint(a.x + a.w, a.y + a.h, dw, dh, dir); a.x = Math.min(x1, x2); a.y = Math.min(y1, y2); a.w = Math.abs(x2 - x1); a.h = Math.abs(y2 - y1); }
  }
  p.rot = (((p.rot + dir * 90) % 360) + 360) % 360;
}

function floatAction(act) {
  const [p, a] = S.sel ? findAnnot(S.sel) : []; if (!a) return;
  if (act === 'del') return deleteSelected();
  const before = snapStr();
  if (act === 'dup') {
    const c = { ...clone(a), id: uid() };
    if (c.type === 'ink') c.pts = c.pts.map(([x, y]) => [x + 12, y + 12]); else { c.x += 12; c.y += 12; }
    p.annots.push(c); S.sel = c.id; commit(before); renderLayer(p);
  } else if (act === 'all') {
    let n = 0;
    for (const q of S.pages) {
      if (q === p) continue; const [w, h] = dims(q); const c = { ...clone(a), id: uid() };
      c.x = clamp(c.x, 0, Math.max(0, w - (c.w || 20))); c.y = clamp(c.y, 0, Math.max(0, h - (c.h || c.size || 10)));
      q.annots.push(c); n++; renderLayer(q);
    }
    commit(before); toast(`Added to ${n} other page${n === 1 ? '' : 's'}`);
  }
}

// main pointer handler for pages
$('#pages').addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  const pel = e.target.closest('.page'); if (!pel) return;
  const fa = e.target.closest('[data-fa]'); if (fa) { e.preventDefault(); e.stopPropagation(); floatAction(fa.dataset.fa); return; }
  const p = byId(pel.dataset.id); const z = S.zoom;
  const r = pel.getBoundingClientRect();
  const pt = ev => [(ev.clientX - r.left) / z, (ev.clientY - r.top) / z];
  const [x, y] = pt(e);
  setCurrent(S.pages.indexOf(p));
  if (e.target.closest('.an.text.editing')) return;
  if (S.editing) finishEdit();
  if (S.pending) { e.preventDefault(); place(p, x, y); return; }
  const t = S.tool;

  if (t === 'select') {
    const hit = e.target.closest('[data-id]');
    if (!hit) { select(null); return; }
    e.preventDefault();
    const [, a] = findAnnot(hit.dataset.id); if (!a) return;
    select(a.id);
    const resize = e.target.classList.contains('h');
    const before = snapStr(); const orig = clone(a); let moved = false;
    drag(pel, e, ev => {
      const [nx, ny] = pt(ev); const dx = nx - x, dy = ny - y;
      if (!moved && Math.hypot(dx, dy) * z < 3) return;
      if (!moved && isBaked(p, a)) { addGhost(p, a); S.dragId = a.id; }
      moved = true;
      if (resize) {
        if (a.type === 'img') { const s = Math.max(10 / orig.w, (orig.w + dx) / orig.w); a.w = orig.w * s; a.h = orig.h * s; }
        else { a.w = Math.max(4, orig.w + dx); a.h = Math.max(4, orig.h + dy); }
      } else if (a.type === 'ink') a.pts = orig.pts.map(([px, py]) => [px + dx, py + dy]);
      else { a.x = orig.x + dx; a.y = orig.y + dy; }
      renderLayer(p, pel);
    }, () => { if (S.dragId) { S.dragId = null; renderLayer(p, pel); } if (moved) commit(before); });
    return;
  }

  if (t === 'edit') {
    const hit = e.target.closest('.an.text'); if (hit) { e.preventDefault(); startEdit(hit.dataset.id); return; }
    const tb = e.target.closest('.tblock'); if (!tb) return;
    e.preventDefault(); editBlock(p, +tb.dataset.tb, e.clientX, e.clientY);
    return;
  }

  if (t === 'text') {
    e.preventDefault();
    const hit = e.target.closest('.an.text'); if (hit) { startEdit(hit.dataset.id); return; }
    S.editBefore = snapStr(); S.editNew = true;
    const a = { id: uid(), type: 'text', x, y: y - S.size * 0.6, text: '', size: S.size, color: S.colors.text, font: S.font, bold: S.bold, italic: S.italic };
    p.annots.push(a); S.editing = a.id; S.sel = a.id; renderLayer(p, pel); updateToolUI();
    return;
  }

  if (t === 'ink') {
    e.preventDefault();
    const before = snapStr();
    const a = { id: uid(), type: 'ink', pts: [[x, y]], color: S.colors.ink, width: Math.max(0.5, S.size / 6) };
    p.annots.push(a); renderLayer(p, pel);
    const path = $(`[data-ink="${a.id}"]`, pel);
    drag(pel, e, ev => {
      const q = pt(ev); const l = a.pts[a.pts.length - 1];
      if (Math.hypot(q[0] - l[0], q[1] - l[1]) < 0.8) return;
      a.pts.push(q); path.setAttribute('d', inkPath(a.pts));
    }, () => { if (a.pts.length < 2) a.pts.push([x + 0.4, y + 0.4]); commit(before); renderLayer(p, pel); });
    return;
  }

  if (t === 'hl' || t === 'box' || t === 'wo') {
    e.preventDefault();
    const before = snapStr();
    const a = { id: uid(), type: t, x, y, w: 0, h: 0, color: t === 'wo' ? '#ffffff' : S.colors[t] };
    if (t === 'box') a.bw = Math.max(0.5, S.size / 7);
    p.annots.push(a);
    drag(pel, e, ev => {
      const [nx, ny] = pt(ev); a.x = Math.min(x, nx); a.y = Math.min(y, ny); a.w = Math.abs(nx - x); a.h = Math.abs(ny - y); renderLayer(p, pel);
    }, () => {
      if (a.w < 3 || a.h < 3) { p.annots = p.annots.filter(q => q !== a); renderLayer(p, pel); return; }
      commit(before); renderLayer(p, pel);
    });
  }
});

// ---------- editing text that is already in the PDF ----------
const blockCache = new Map();
function getBlocks(p) {
  if (p.src < 0) return Promise.resolve({ blocks: [] });
  const key = `${p.id}:${tot(p)}:${cutsSig(p)}`;
  if (!blockCache.has(key)) {
    blockCache.set(key, (async () => {
      const pg = await blockSource(p); const vp = pg.getViewport({ scale: 1, rotation: tot(p) });
      return { vp, blocks: await textBlocks(pg, vp, pdfjs.Util) };
    })().catch(err => { console.error(err); return { blocks: [] }; }));
    if (blockCache.size > 60) blockCache.delete(blockCache.keys().next().value);
  }
  return blockCache.get(key);
}
function fillBlocks(p, el) {
  const key = `${tot(p)}:${cutsSig(p)}`;
  getBlocks(p).then(({ blocks }) => {
    const box = el && el.isConnected && $('.tblocks', el); if (!box || byId(p.id) !== p || `${tot(p)}:${cutsSig(p)}` !== key) return;
    const z = S.zoom;
    box.innerHTML = blocks.map((b, i) => `<div class="tblock" data-tb="${i}" title="Click to edit" style="${pos({ x: b.x - 2, y: b.y - 1, w: b.w + 4, h: b.h + 2 }, z)}"></div>`).join('');
  });
}
// anti-aliasing makes pure black read as #080808 and white as #fafafa; snap those
const toHex = c => { const near = c.every(v => v < 28) ? 0 : c.every(v => v > 250) ? 255 : null; return '#' + c.map(v => Math.round(near ?? v).toString(16).padStart(2, '0')).join(''); };
// text and background colour of a block, read from the rendered page
function sampleColors(p, b) {
  const c = canvasCache.get(p.id); const out = { color: '#1a1a1a', bg: '#ffffff' };
  if (!c || !c.scale) return out;
  const k = c.scale; const x0 = Math.max(0, Math.floor(b.x * k)), y0 = Math.max(0, Math.floor(b.y * k));
  const w = Math.min(c.canvas.width - x0, Math.ceil(b.w * k)), h = Math.min(c.canvas.height - y0, Math.ceil(b.h * k));
  if (w < 1 || h < 1) return out;
  const d = c.canvas.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, w, h).data;
  const hist = new Map();
  for (let i = 0; i < d.length; i += 4) { const q = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4); hist.set(q, (hist.get(q) || 0) + 1); }
  let bq = 0, bn = -1; for (const [q, n] of hist) if (n > bn) { bn = n; bq = q; }
  let br = 0, bgc = 0, bb = 0, bc = 0;
  for (let i = 0; i < d.length; i += 4) if ((((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4)) === bq) { br += d[i]; bgc += d[i + 1]; bb += d[i + 2]; bc++; }
  const bg = [br / bc, bgc / bc, bb / bc];
  let max = 0; const dist = i => Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]);
  for (let i = 0; i < d.length; i += 4) max = Math.max(max, dist(i));
  if (max > 60) {
    let r = 0, g = 0, bl = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) if (dist(i) >= max * 0.85) { r += d[i]; g += d[i + 1]; bl += d[i + 2]; n++; }
    out.color = toHex([r / n, g / n, bl / n]);
  }
  out.bg = toHex(bg);
  return out;
}
function repaint(p) { const el = pageEl(p.id); if (el) paintPage(el); queueThumb(p.id); }

async function editBlock(p, i, cx, cy) {
  const { vp, blocks } = await getBlocks(p); const b = blocks[i]; if (!b || S.editing) return;
  const before = snapStr();
  const { color, bg } = sampleColors(p, b);
  const cutIds = [];
  p.cuts ||= [];
  for (const box of b.boxes) {
    const [ax, ay] = vp.convertToPdfPoint(box[0], box[1]), [bx, by] = vp.convertToPdfPoint(box[2], box[3]);
    const id = uid(); cutIds.push(id);
    p.cuts.push({ id, r: [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)], bg, rot: tot(p), d: { x: box[0], y: box[1], w: box[2] - box[0], h: box[3] - box[1] } });
  }
  let pf = null;
  try {
    const ld = await libDoc(p.src);
    const names = (await fontsInRects(ld, ld.getPage(p.idx), p.cuts.filter(c => cutIds.includes(c.id)).map(c => c.r))).filter(Boolean);
    const count = {}; names.forEach(n => { count[n] = (count[n] || 0) + 1; });
    const best = Object.keys(count).sort((x, y) => count[y] - count[x])[0];
    if (best) pf = { src: p.src, idx: p.idx, name: best };
  } catch (err) { console.error(err); }
  if (S.editing) { p.cuts = p.cuts.filter(c => !cutIds.includes(c.id)); return; }
  const size = Math.round(b.size * 10) / 10;
  const a = { id: uid(), type: 'text', text: b.text, orig: b.text, cutIds, x: b.x, y: 0, size, color, bg, font: b.font, bold: b.bold, italic: b.italic, lh: Math.round(b.lh * 1000) / 1000 };
  if (pf) a.pf = pf;
  a.y = b.first - size * (baseline(a.font) + (a.lh - 1.2) / 2);
  p.annots.push(a);
  S.editBefore = before; S.editNew = true; S.editing = a.id; S.sel = a.id;
  renderLayer(p); updateToolUI(); repaint(p);
  // put the caret where the user clicked
  requestAnimationFrame(() => {
    const t = $(`.an.text.editing[data-id="${a.id}"]`); if (!t) return;
    const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(cx, cy) : null;
    if (r && t.contains(r.startContainer)) { const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  });
}

function place(p, x, y) {
  const pd = S.pending; S.pending = null; hint('');
  const before = snapStr(); let a;
  if (pd.kind === 'img') a = { id: uid(), type: 'img', img: pd.img, w: pd.w, h: pd.h, x: x - pd.w / 2, y: y - pd.h / 2 };
  else a = { id: uid(), type: 'text', text: pd.text, x, y: y - S.size * 0.6, size: S.size, color: S.colors.text, font: S.font, bold: S.bold, italic: S.italic };
  p.annots.push(a); commit(before);
  S.tool = 'select'; document.body.className = document.body.className.replace(/\btool-\w+/g, '').trim() + ' tool-select';
  S.sel = a.id; renderLayer(p); updateToolUI();
}
function startPlacing(pd, msg) {
  if (!S.pages.length) return;
  S.pending = pd; select(null); hint(msg + '  ·  Esc to cancel');
}

async function pickImageToPlace() {
  const f = (await pickFiles('image', false))[0]; if (!f) return;
  const id = await addImageBytes(f.data, mimeOf(f)); const im = S.images[id];
  const p = S.pages[S.current]; const pw = p ? dims(p)[0] : 595;
  const w = Math.min(pw * 0.5, im.w * 0.75); const h = w * im.h / im.w;
  startPlacing({ kind: 'img', img: id, w, h }, 'Click on a page to place the image');
}

// ---------- page organisation ----------
const targets = () => (S.selPages.size ? S.pages.filter(p => S.selPages.has(p.id)) : S.pages[S.current] ? [S.pages[S.current]] : []);
const insertAt = () => { const t = targets(); return t.length ? S.pages.indexOf(t[t.length - 1]) + 1 : S.pages.length; };

async function act(name) {
  if (name === 'addpdf') { const f = await pickFiles('any'); if (f.length) await openFiles(f, S.pages.length ? 'insert' : 'replace'); return; }
  if (!S.pages.length) return;
  const T = targets();
  if (name === 'selall') { S.pages.forEach(p => S.selPages.add(p.id)); refreshThumbSel(); updateStatus(); return; }
  if (name === 'extract') return extract(T);
  if (name === 'rotl' || name === 'rotr') { snap(); T.forEach(p => rotatePage(p, name === 'rotr' ? 1 : -1)); }
  else if (name === 'del') {
    if (T.length >= S.pages.length) { toast('A PDF needs at least one page.'); return; }
    snap(); const ids = new Set(T.map(p => p.id)); const first = S.pages.indexOf(T[0]);
    S.pages = S.pages.filter(p => !ids.has(p.id)); S.selPages.clear(); S.current = clamp(first, 0, S.pages.length - 1);
    toast(`Deleted ${T.length} page${T.length > 1 ? 's' : ''}`);
  } else if (name === 'dup') {
    snap(); const at = insertAt();
    S.pages.splice(at, 0, ...T.map(p => ({ ...clone(p), id: uid(), annots: p.annots.map(a => ({ ...clone(a), id: uid() })) })));
  } else if (name === 'blank') {
    snap(); const ref = T[T.length - 1]; const [w, h] = ref ? dims(ref) : A4; const at = insertAt();
    S.pages.splice(at, 0, { id: uid(), src: -1, idx: 0, base: 0, rot: 0, w, h, annots: [] }); S.current = at;
  }
  renderAll();
}
$('#pageActs').addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) act(b.dataset.act); });

// thumbnail selection and drag-reorder
$('#thumbs').addEventListener('click', e => {
  const th = e.target.closest('.th'); if (!th) return;
  const id = th.dataset.id; const i = S.pages.findIndex(p => p.id === id);
  if (e.metaKey || e.ctrlKey) { S.selPages.has(id) ? S.selPages.delete(id) : S.selPages.add(id); S.anchor = id; }
  else if (e.shiftKey && S.anchor) { const a = S.pages.findIndex(p => p.id === S.anchor); S.selPages.clear(); for (let k = Math.min(a, i); k <= Math.max(a, i); k++) S.selPages.add(S.pages[k].id); }
  else { S.selPages.clear(); if (S.organise) S.selPages.add(id); S.anchor = id; }
  if (S.organise) { S.current = i; refreshThumbSel(); updateStatus(); } else goTo(i);
  refreshThumbSel(); updateStatus();
});
$('#thumbs').addEventListener('dblclick', e => { const th = e.target.closest('.th'); if (!th || !S.organise) return; const i = S.pages.findIndex(p => p.id === th.dataset.id); S.organise = false; S.selPages.clear(); renderAll(); goTo(i); });

let dragIds = null;
$('#thumbs').addEventListener('dragstart', e => {
  const th = e.target.closest('.th'); if (!th) return;
  const id = th.dataset.id;
  dragIds = S.selPages.has(id) ? S.pages.filter(p => S.selPages.has(p.id)).map(p => p.id) : [id];
  e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-folio-page', id);
  requestAnimationFrame(() => dragIds && dragIds.forEach(d => $(`.th[data-id="${d}"]`)?.classList.add('dragging')));
});
const dropSide = (th, e) => { const r = th.getBoundingClientRect(); return S.organise ? (e.clientX < r.left + r.width / 2 ? 'B' : 'A') : (e.clientY < r.top + r.height / 2 ? 'B' : 'A'); };
$('#thumbs').addEventListener('dragover', e => {
  if (!dragIds) return; e.preventDefault();
  const th = e.target.closest('.th'); $$('.th.dropA,.th.dropB').forEach(x => x.classList.remove('dropA', 'dropB'));
  if (th && !dragIds.includes(th.dataset.id)) th.classList.add('drop' + dropSide(th, e));
});
$('#thumbs').addEventListener('drop', e => {
  if (!dragIds) return; e.preventDefault(); e.stopPropagation();
  const th = e.target.closest('.th'); const ids = dragIds; dragIds = null;
  $$('.th').forEach(x => x.classList.remove('dropA', 'dropB', 'dragging'));
  if (!th || ids.includes(th.dataset.id)) return;
  const side = dropSide(th, e); snap();
  const moving = S.pages.filter(p => ids.includes(p.id)); const rest = S.pages.filter(p => !ids.includes(p.id));
  let at = rest.findIndex(p => p.id === th.dataset.id) + (side === 'A' ? 1 : 0);
  rest.splice(at, 0, ...moving); S.pages = rest; S.current = S.pages.indexOf(moving[0]);
  renderAll();
});
$('#thumbs').addEventListener('dragend', () => { dragIds = null; $$('.th').forEach(x => x.classList.remove('dropA', 'dropB', 'dragging')); });

// external file drops
let dragDepth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; dragDepth++; $('#dropzone').hidden = false; });
window.addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; $('#dropzone').hidden = true; } });
window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('drop', async e => {
  if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; $('#dropzone').hidden = true;
  const files = await Promise.all([...e.dataTransfer.files].filter(f => /pdf|image/.test(f.type) || /\.(pdf|png|jpe?g|webp)$/i.test(f.name)).map(async f => ({ name: f.name, type: f.type, data: new Uint8Array(await f.arrayBuffer()) })));
  if (!files.length) return toast('Drop PDF, PNG, JPG or WebP files.');
  openFiles(files, S.pages.length ? 'insert' : 'replace');
});

// ---------- export ----------
const baselineCache = {};
function baseline(font) {
  if (baselineCache[font]) return baselineCache[font];
  if (!document.body) return 0.93;
  const d = document.createElement('div');
  d.style.cssText = `position:absolute;visibility:hidden;left:-9999px;top:0;font-size:100px;line-height:1.2;white-space:pre;font-family:${FONTS[font][1]}`;
  d.innerHTML = 'Hg<span style="display:inline-block;width:1px;height:0;vertical-align:baseline"></span>';
  document.body.append(d); const v = d.lastChild.offsetTop / 100; d.remove();
  return (baselineCache[font] = v > 0.5 && v < 1.2 ? v : 0.93);
}
function safeText(font, s) {
  s = s.replace(/\t/g, '    ');
  try { font.encodeText(s); return s; } catch { return [...s].map(ch => { try { font.encodeText(ch); return ch; } catch { return '?'; } }).join(''); }
}

async function drawAnnots(out, page, p, ox, oy, H, cache) {
  for (const a of p.annots) {
    if (usesPdfFont(p, a)) continue; // already written into the page with its own font
    if (a.type === 'text') {
      const fname = stdFont(a);
      const font = cache.fonts[fname] ||= await out.embedFont(StandardFonts[fname]);
      const lh = a.lh || 1.2; const bl = baseline(a.font) + (lh - 1.2) / 2;
      a.text.split('\n').forEach((ln, i) => { const s = safeText(font, ln); if (s.trim()) page.drawText(s, { x: ox + a.x, y: oy + H - (a.y + a.size * (bl + lh * i)), size: a.size, font, color: hex(a.color) }); });
    } else if (a.type === 'ink') {
      page.drawSvgPath(inkPath(a.pts), { x: ox, y: oy + H, borderColor: hex(a.color), borderWidth: a.width, borderLineCap: LineCapStyle.Round });
    } else if (a.type === 'hl') {
      page.drawRectangle({ x: ox + a.x, y: oy + H - a.y - a.h, width: a.w, height: a.h, color: hex(a.color), opacity: 0.42, blendMode: BlendMode.Multiply });
    } else if (a.type === 'wo') {
      page.drawRectangle({ x: ox + a.x, y: oy + H - a.y - a.h, width: a.w, height: a.h, color: rgb(1, 1, 1) });
    } else if (a.type === 'box') {
      const b = a.bw / 2;
      page.drawRectangle({ x: ox + a.x + b, y: oy + H - a.y - a.h + b, width: Math.max(0.1, a.w - a.bw), height: Math.max(0.1, a.h - a.bw), borderColor: hex(a.color), borderWidth: a.bw });
    } else if (a.type === 'img') {
      const im = S.images[a.img]; if (!im) continue;
      const emb = cache.imgs[a.img] ||= await (im.kind === 'jpg' ? out.embedJpg(im.bytes) : out.embedPng(im.bytes));
      page.drawImage(emb, { x: ox + a.x, y: oy + H - a.y - a.h, width: a.w, height: a.h });
    }
  }
}

const needsRewrite = p => (p.cuts && p.cuts.length) || p.annots.some(a => usesPdfFont(p, a));
async function rewriteForExport(doc, page, p) {
  const texts = bakeItems(p.annots.filter(a => usesPdfFont(p, a)));
  await rewritePage(doc, page, { cuts: p.cuts || [], texts, m: texts.length ? await pageMatrix(p) : null });
}
async function buildPdf(list) {
  const out = await PDFDocument.create();
  const cache = { fonts: {}, imgs: {} };
  const lib = libDoc;
  const plan = list.map(p => ({ p, mode: p.src < 0 ? 'blank' : p.annots.length && tot(p) !== 0 ? 'embed' : 'copy' }));
  const copied = new Map(); const bySrc = {};
  plan.forEach((pl, i) => { if (pl.mode === 'copy') (bySrc[pl.p.src] ||= []).push(i); });
  for (const si of Object.keys(bySrc)) {
    const doc = await lib(si); const seen = new Set(), first = [], rest = [];
    for (const i of bySrc[si]) { const pi = plan[i].p.idx; (seen.has(pi) ? rest : first).push(i); seen.add(pi); }
    const pages = await out.copyPages(doc, first.map(i => plan[i].p.idx));
    first.forEach((i, k) => copied.set(i, pages[k]));
    for (const i of rest) { const [pg] = await out.copyPages(doc, [plan[i].p.idx]); copied.set(i, pg); }
  }
  for (let i = 0; i < plan.length; i++) {
    const { p, mode } = plan[i];
    if (mode === 'blank') {
      const [w, h] = dims(p); const page = out.addPage([w, h]);
      await drawAnnots(out, page, p, 0, 0, h, cache);
    } else if (mode === 'copy') {
      const page = out.addPage(copied.get(i)); page.setRotation(degrees(tot(p)));
      if (needsRewrite(p)) await rewriteForExport(out, page, p);
      if (p.annots.length) { const cb = page.getCropBox(); await drawAnnots(out, page, p, cb.x, cb.y, cb.height, cache); }
    } else {
      let sp = (await lib(p.src)).getPage(p.idx);
      if (needsRewrite(p)) { const tmp = await PDFDocument.create(); [sp] = await tmp.copyPages(await lib(p.src), [p.idx]); tmp.addPage(sp); await rewriteForExport(tmp, sp, p); }
      const cb = sp.getCropBox();
      const emb = await out.embedPage(sp, { left: cb.x, bottom: cb.y, right: cb.x + cb.width, top: cb.y + cb.height });
      const W = cb.width, H = cb.height, r = tot(p);
      const [dw, dh] = r % 180 ? [H, W] : [W, H];
      const page = out.addPage([dw, dh]);
      const o = { 90: [0, W], 180: [W, H], 270: [H, 0] }[r];
      page.drawPage(emb, { x: o[0], y: o[1], width: W, height: H, rotate: degrees(-r) });
      await drawAnnots(out, page, p, 0, 0, dh, cache);
    }
  }
  out.setProducer('Folio PDF'); out.setCreator('Folio PDF'); out.setModificationDate(new Date());
  return out.save({ useObjectStreams: true });
}

async function writeOut(bytes, name, ask = true) {
  if (api) {
    const path = ask || !S.savePath ? await api.saveDialog(name) : S.savePath;
    if (!path) return null;
    await api.write(path, bytes); return path;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return name;
}

async function save(as = false) {
  if (!S.pages.length) return;
  if (S.editing) finishEdit();
  busy('Saving…');
  try {
    const bytes = await buildPdf(S.pages);
    busy(false);
    const path = await writeOut(bytes, S.name, as || !S.savePath);
    if (path) { if (api) { S.savePath = path; S.name = baseName(path); } setDirty(false); toast(`Saved ${baseName(path)} (${fmtSize(bytes.length)})`); }
  } catch (err) { console.error(err); toast('Save failed: ' + (err.message || err)); }
  finally { busy(false); }
}

async function extract(list) {
  if (!list.length) return;
  busy('Preparing pages…');
  try {
    const bytes = await buildPdf(list); busy(false);
    const n = list.length === 1 ? `page ${S.pages.indexOf(list[0]) + 1}` : `${list.length} pages`;
    const path = await writeOut(bytes, `${stem(S.name)} (${n}).pdf`);
    if (path) toast(`Saved ${n} to ${baseName(path)}`);
  } catch (err) { console.error(err); toast('Extract failed: ' + err.message); }
  finally { busy(false); }
}

// ---------- compression ----------
const LEVELS = {
  lossless: { label: 'Optimise', note: 'Rebuilds the file and removes unused data. Text stays selectable — no quality loss.' },
  high: { label: 'High quality', note: '150 dpi images. Good for printing.', dpi: 150, q: 0.82 },
  medium: { label: 'Balanced', note: '110 dpi. Great for email and uploads.', dpi: 110, q: 0.68 },
  low: { label: 'Smallest file', note: '80 dpi. For tight upload limits; fine print may blur.', dpi: 80, q: 0.5 },
};
async function rasterise(bytes, { dpi, q }, gray, progress) {
  const task = pdfjs.getDocument({ data: bytes.slice(), ...PDF_OPTS });
  const doc = await task.promise;
  const out = await PDFDocument.create();
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      progress(i, doc.numPages);
      const pg = await doc.getPage(i); const v1 = pg.getViewport({ scale: 1 }); const vp = pg.getViewport({ scale: dpi / 72 });
      const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise;
      let src = c;
      if (gray) { const g = document.createElement('canvas'); g.width = c.width; g.height = c.height; const gx = g.getContext('2d'); gx.filter = 'grayscale(1)'; gx.drawImage(c, 0, 0); src = g; }
      const blob = await toBlob(src, 'image/jpeg', q);
      const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
      out.addPage([v1.width, v1.height]).drawImage(img, { x: 0, y: 0, width: v1.width, height: v1.height });
      c.width = 0; if (src !== c) src.width = 0;
    }
  } finally { task.destroy(); }
  out.setProducer('Folio PDF');
  return out.save({ useObjectStreams: true });
}

function openCompress() {
  if (!S.pages.length) return;
  if (S.editing) finishEdit();
  const orig = S.sources.length === 1 ? S.sources[0].bytes.length : null;
  const c = modal(`<h2>Compress PDF</h2>
    <p>${orig ? `Original file: <b>${fmtSize(orig)}</b>. ` : ''}Your edits are included. The original file is not changed.</p>
    <div class="opts">${Object.entries(LEVELS).map(([k, l]) => `<label class="opt"><input type="radio" name="lvl" value="${k}" ${k === 'medium' ? 'checked' : ''}><span><b>${l.label}</b><small>${l.note}</small></span><span class="tag">${l.dpi ? 'Image-based' : 'Lossless'}</span></label>`).join('')}</div>
    <div class="row"><label><input type="checkbox" id="cGray"> Convert to greyscale</label></div>
    <p style="margin-top:10px;font-size:12.5px">Image-based levels turn each page into a picture, so text can no longer be selected or searched.</p>
    <div class="result" id="cRes"><div id="cMsg">Working…</div><div class="meter"><i id="cBar"></i></div></div>
    <div class="actions"><button class="btn ghost" data-close>Close</button><button class="btn" id="cRun">Preview size</button><button class="btn primary" id="cSave" disabled>Save compressed copy…</button></div>`);
  let result = null;
  const run = async () => {
    const lvl = $('input[name=lvl]:checked', c).value; const gray = $('#cGray', c).checked;
    $('#cRes', c).classList.add('show'); $('#cSave', c).disabled = true; $('#cRun', c).disabled = true; result = null;
    const msg = $('#cMsg', c), bar = $('#cBar', c);
    try {
      msg.textContent = 'Building PDF…'; bar.style.width = '5%';
      const base = await buildPdf(S.pages);
      let bytes = base;
      if (LEVELS[lvl].dpi) bytes = await rasterise(base, LEVELS[lvl], gray, (i, n) => { msg.textContent = `Compressing page ${i} of ${n}…`; bar.style.width = (5 + 95 * i / n) + '%'; });
      bar.style.width = '100%';
      const ref = base.length;
      let note = '';
      if (LEVELS[lvl].dpi && bytes.length >= base.length) { bytes = base; note = ' This PDF is already compact, so the lossless version is used (it was smaller).'; }
      const pct = Math.round((1 - bytes.length / ref) * 100);
      msg.innerHTML = `<div class="big">${fmtSize(ref)} → ${fmtSize(bytes.length)}</div>${pct > 0 ? `${pct}% smaller than the uncompressed save.` : 'Already as small as it gets.'}${esc(note)}`;
      result = bytes; $('#cSave', c).disabled = false;
    } catch (err) { console.error(err); msg.textContent = 'Compression failed: ' + err.message; }
    finally { const b = $('#cRun', c); if (b) b.disabled = false; }
  };
  $('#cRun', c).onclick = run;
  c.addEventListener('change', e => { if (e.target.name === 'lvl' || e.target.id === 'cGray') { result = null; $('#cSave', c).disabled = true; $('#cRes', c).classList.remove('show'); } });
  $('#cSave', c).onclick = async () => { if (!result) return; const p = await writeOut(result, `${stem(S.name)} (compressed).pdf`); if (p) { closeModal(); toast(`Saved ${baseName(p)} (${fmtSize(result.length)})`); } };
}

// ---------- signatures ----------
const SIG_KEY = 'folio.signatures';
const loadSigs = () => { try { return JSON.parse(localStorage.getItem(SIG_KEY) || '[]'); } catch { return []; } };
const storeSigs = list => { try { localStorage.setItem(SIG_KEY, JSON.stringify(list.slice(0, 8))); } catch { /* storage full */ } };
const SIG_FONTS = ["'Segoe Script'", "'Snell Roundhand'", "'Brush Script MT'", "'Lucida Handwriting'", "'Apple Chancery'", "'Bradley Hand'", "'Ink Free'", "'Segoe Print'", "'Savoye LET'", "'Zapfino'"];
let availFonts = null;
function sigFonts() {
  if (availFonts) return availFonts;
  const x = document.createElement('canvas').getContext('2d'); const t = 'Signature Wg 123';
  const w = f => { x.font = `40px ${f}`; return x.measureText(t).width; };
  const mono = w('monospace'), serif = w('serif');
  availFonts = SIG_FONTS.filter(f => w(`${f}, monospace`) !== mono || w(`${f}, serif`) !== serif);
  availFonts.push("italic 1em 'Times New Roman', serif");
  return availFonts;
}
function trimCanvas(c) {
  const ctx = c.getContext('2d'); const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const pad = 6; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
  o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
  return o;
}
function fontCss(f, px) { return f.startsWith('italic') ? f.replace('1em', px + 'px') : `${px}px ${f}`; }

function openSign() {
  if (!S.pages.length) return;
  const saved = loadSigs();
  const c = modal(`<h2>Add a signature</h2>
    <div class="tabs" id="sTabs"><button data-t="draw" class="on">Draw</button><button data-t="type">Type</button><button data-t="upload">Upload image</button></div>
    <div data-p="draw"><div class="padwrap"><canvas class="pad" id="sPad" width="1200" height="400"></canvas><div class="line"></div><div class="ph" id="sPh">Sign here with your mouse or trackpad</div></div>
      <div class="row"><label>Ink <select id="sInk"><option value="#111111">Black</option><option value="#1d3fc4">Blue</option></select></label><button class="btn ghost" id="sClear">Clear</button></div></div>
    <div data-p="type" hidden><input class="inp" id="sName" placeholder="Type your full name" autocomplete="name"><div class="fonts" id="sFonts"></div></div>
    <div data-p="upload" hidden><div class="row" style="margin-top:0"><button class="btn" id="sUp">Choose image…</button><label><input type="checkbox" id="sKnock" checked> Remove white background</label></div><div class="padwrap" style="margin-top:10px"><canvas class="pad" id="sUpC" width="1200" height="400" style="cursor:default"></canvas></div></div>
    ${saved.length ? `<h3>Saved signatures</h3><div class="saved">${saved.map((s, i) => `<button class="sv" data-sv="${i}" title="Use this signature"><img src="${esc(s)}" alt="Saved signature ${i + 1}"><span class="x" data-del="${i}" title="Remove">×</span></button>`).join('')}</div>` : ''}
    <div class="actions"><button class="link left" id="sDate">${icon('date')} Insert today’s date instead</button><label><input type="checkbox" id="sKeep" checked> Remember</label><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="sUse">Place signature</button></div>`);
  let tab = 'draw', font = sigFonts()[0], upImg = null;
  $('#sTabs', c).onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; tab = b.dataset.t; $$('#sTabs button', c).forEach(x => x.classList.toggle('on', x === b)); $$('[data-p]', c).forEach(p => { p.hidden = p.dataset.p !== tab; }); if (tab === 'type') $('#sName', c).focus(); };

  // draw pad
  const pad = $('#sPad', c), px = pad.getContext('2d'); let drawing = false, last = null, inked = false;
  const P = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height]; };
  pad.onpointerdown = e => { drawing = true; pad.setPointerCapture(e.pointerId); last = P(e); px.beginPath(); px.arc(last[0], last[1], 3.5, 0, 7); px.fillStyle = $('#sInk', c).value; px.fill(); inked = true; $('#sPh', c).hidden = true; };
  pad.onpointermove = e => {
    if (!drawing) return; const q = P(e);
    px.strokeStyle = $('#sInk', c).value; px.lineWidth = 7; px.lineCap = px.lineJoin = 'round';
    px.beginPath(); px.moveTo(last[0], last[1]); const m = [(last[0] + q[0]) / 2, (last[1] + q[1]) / 2]; px.quadraticCurveTo(last[0], last[1], m[0], m[1]); px.lineTo(q[0], q[1]); px.stroke(); last = q;
  };
  pad.onpointerup = pad.onpointercancel = () => { drawing = false; };
  $('#sClear', c).onclick = () => { px.clearRect(0, 0, pad.width, pad.height); inked = false; $('#sPh', c).hidden = false; };

  // typed
  const fontsEl = $('#sFonts', c);
  const drawFonts = () => { const n = $('#sName', c).value || 'Your Name'; fontsEl.innerHTML = sigFonts().map((f, i) => `<button data-f="${i}" class="${f === font ? 'on' : ''}" style="font:${esc(fontCss(f, 28))}">${esc(n)}</button>`).join(''); };
  drawFonts(); $('#sName', c).oninput = drawFonts;
  fontsEl.onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; font = sigFonts()[+b.dataset.f]; drawFonts(); };
  const typedCanvas = () => {
    const name = $('#sName', c).value.trim(); if (!name) return null;
    const cv = document.createElement('canvas'); cv.width = 1400; cv.height = 360; const x = cv.getContext('2d');
    let size = 170; do { x.font = fontCss(font, size); size -= 6; } while (x.measureText(name).width > 1340 && size > 30);
    x.fillStyle = $('#sInk', c).value; x.textBaseline = 'middle'; x.fillText(name, 30, 180); return cv;
  };

  // upload
  const upC = $('#sUpC', c);
  const drawUp = () => {
    const x = upC.getContext('2d'); x.clearRect(0, 0, upC.width, upC.height); if (!upImg) return;
    const k = Math.min(upC.width / upImg.naturalWidth, upC.height / upImg.naturalHeight); const w = upImg.naturalWidth * k, h = upImg.naturalHeight * k;
    x.drawImage(upImg, (upC.width - w) / 2, (upC.height - h) / 2, w, h);
    if ($('#sKnock', c).checked) { const d = x.getImageData(0, 0, upC.width, upC.height); const a = d.data; for (let i = 0; i < a.length; i += 4) { const l = Math.min(a[i], a[i + 1], a[i + 2]); if (l > 200) a[i + 3] = 0; else if (l > 150) a[i + 3] = Math.round(a[i + 3] * (200 - l) / 50); } x.putImageData(d, 0, 0); }
  };
  $('#sUp', c).onclick = async () => { const f = (await pickFiles('image', false))[0]; if (!f) return; const url = URL.createObjectURL(new Blob([f.data], { type: mimeOf(f) })); upImg = await loadImg(url); drawUp(); };
  $('#sKnock', c).onchange = drawUp;

  const useDataUrl = async (url, remember) => {
    if (remember) { const list = loadSigs().filter(s => s !== url); list.unshift(url); storeSigs(list); }
    const id = await addImageBytes(dataUrlBytes(url), 'image/png'); const im = S.images[id];
    let h = 42, w = h * im.w / im.h; if (w > 200) { w = 200; h = w * im.h / im.w; }
    closeModal(); startPlacing({ kind: 'img', img: id, w, h }, 'Click where the signature should go');
  };
  $('#sUse', c).onclick = () => {
    const src = tab === 'draw' ? (inked ? pad : null) : tab === 'type' ? typedCanvas() : (upImg ? upC : null);
    const t = src && trimCanvas(src);
    if (!t) { toast(tab === 'type' ? 'Type your name first.' : tab === 'draw' ? 'Draw your signature first.' : 'Choose an image first.'); return; }
    useDataUrl(t.toDataURL('image/png'), $('#sKeep', c).checked);
  };
  c.querySelector('.saved')?.addEventListener('click', e => {
    const del = e.target.closest('[data-del]');
    if (del) { e.stopPropagation(); const list = loadSigs(); list.splice(+del.dataset.del, 1); storeSigs(list); closeModal(); openSign(); return; }
    const b = e.target.closest('[data-sv]'); if (b) useDataUrl(loadSigs()[+b.dataset.sv], false);
  });
  $('#sDate', c).onclick = () => { closeModal(); startPlacing({ kind: 'text', text: new Date().toLocaleDateString() }, 'Click where the date should go'); };
}

// ---------- commands & keyboard ----------
async function menu(cmd) {
  const editable = document.activeElement?.closest?.('[contenteditable], input, textarea');
  switch (cmd) {
    case 'open': return openDialog();
    case 'new': if (await guardDiscard()) newBlank(); return;
    case 'addpdf': return act('addpdf');
    case 'save': return save(false);
    case 'saveas': return save(true);
    case 'compress': return openCompress();
    case 'extract': return act('extract');
    case 'undo': if (editable) return document.execCommand('undo'); return undo();
    case 'redo': if (editable) return document.execCommand('redo'); return redo();
    case 'selectall': if (editable) return document.execCommand('selectAll'); return act('selall');
    case 'zoomin': return setZoom(S.zoom * 1.2);
    case 'zoomout': return setZoom(S.zoom / 1.2);
    case 'fit': S.autoFit = true; return renderAll();
    case 'organise': if (!S.pages.length) return; if (S.editing) finishEdit(); S.organise = !S.organise; if (S.organise && !S.selPages.size && S.pages[S.current]) S.selPages.add(S.pages[S.current].id); renderAll(); if (!S.organise) goTo(S.current); return;
  }
}
api?.onMenu(menu);
api?.onFiles(async files => { if (S.pages.length && !(await guardDiscard())) return; openFiles(files, 'replace'); });

$('#bOpen').onclick = () => menu('open');
$('#bSave').onclick = () => menu('save');
$('#bUndo').onclick = undo; $('#bRedo').onclick = redo;
$('#bZoomIn').onclick = () => menu('zoomin'); $('#bZoomOut').onclick = () => menu('zoomout'); $('#zoomLbl').onclick = () => menu('fit');
$('#bOrganise').onclick = () => menu('organise');
$('#bCompress').onclick = () => menu('compress');
$('#eOpen').onclick = () => menu('open');
$('#eCombine').onclick = async () => { const f = await pickFiles('any'); if (f.length) openFiles(f, 'replace'); };
$('#eImages').onclick = async () => { const f = await pickFiles('image'); if (f.length) openFiles(f, 'replace'); };
$('#eBlank').onclick = newBlank;

document.addEventListener('keydown', e => {
  const typing = e.target.closest?.('input, select, textarea, [contenteditable]');
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (e.key === 'Escape') {
    if (!$('#modal').hidden) { closeModal(); return; }
    if (S.editing) { finishEdit(); return; }
    if (S.pending) { S.pending = null; hint(''); return; }
    select(null); return;
  }
  if (typing) return;
  if (mod && !api) {
    const k = e.key.toLowerCase();
    const map = { z: e.shiftKey ? 'redo' : 'undo', y: 'redo', o: 'open', s: e.shiftKey ? 'saveas' : 'save', '=': 'zoomin', '+': 'zoomin', '-': 'zoomout', 0: 'fit', g: 'organise', e: 'extract', a: 'selectall' };
    if (map[k]) { e.preventDefault(); menu(map[k]); }
    return;
  }
  if (mod || e.altKey || !S.pages.length || !$('#modal').hidden) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (S.sel) deleteSelected(); else if (S.organise || S.selPages.size) act('del'); return; }
  if (S.sel && e.key.startsWith('Arrow')) {
    e.preventDefault(); const d = e.shiftKey ? 10 : 1; const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0; const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
    changeSelected(a => { if (a.type === 'ink') a.pts = a.pts.map(([x, y]) => [x + dx, y + dy]); else { a.x += dx; a.y += dy; } }); return;
  }
  if (!S.sel && !S.organise && (e.key === 'PageDown' || e.key === 'PageUp')) { e.preventDefault(); goTo(S.current + (e.key === 'PageDown' ? 1 : -1)); return; }
  const tool = TOOL_KEYS[e.key.toLowerCase()]; if (tool && !S.organise) setTool(tool);
});

renderAll();
setTool('select');
const pageFonts = async i => { const pg = await renderSource(S.pages[i]); await pg.getOperatorList(); const tc = await pg.getTextContent(); return tc.items.filter(t => t.str.trim()).map(t => [t.str, pg.commonObjs.has(t.fontName) ? String(pg.commonObjs.get(t.fontName).name || '') : t.fontName]); };
const pageText = async i => (await (await renderSource(S.pages[i])).getTextContent()).items.map(t => t.str).join(' ');
window.__folio = { S, buildPdf, openFiles, getBlocks, pageText, pageFonts }; // handy for debugging and tests
