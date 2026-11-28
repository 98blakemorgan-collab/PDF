// Folio PDF — true text removal for "Edit text".
//
// removeTextInRects() rewrites a page's content stream so that every glyph whose
// centre falls inside one of the given rectangles (PDF user space) is deleted from
// the file. Each removed glyph is replaced by an equal TJ spacing adjustment, so the
// remaining text on the line keeps its exact position. Text that can't be removed
// this way (inside Form XObjects, or invisible OCR text over a scanned image) is
// covered with a filled rectangle instead, so the page always looks right.
const { PDFName, PDFArray, PDFDict, PDFNumber, PDFRawStream, PDFContentStream, decodePDFRawStream, StandardFonts } = window.PDFLib;

const enc = new TextEncoder();
const num = n => { const s = (Math.round(n * 1000) / 1000).toString(); return s === '-0' ? '0' : s; };
const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const I = [1, 0, 0, 1, 0, 0];

// ---------- content stream lexer ----------
const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);

function lex(b) {
  let i = 0; const n = b.length;
  const ops = []; let args = []; let argStart = -1;
  const skipWs = () => { for (;;) { while (i < n && WS.has(b[i])) i++; if (b[i] === 37) { while (i < n && b[i] !== 10 && b[i] !== 13) i++; } else break; } };
  function literal() {
    i++; let depth = 1; const out = [];
    while (i < n) {
      const c = b[i++];
      if (c === 92) {
        const d = b[i++];
        if (d === 110) out.push(10); else if (d === 114) out.push(13); else if (d === 116) out.push(9); else if (d === 98) out.push(8); else if (d === 102) out.push(12);
        else if (d >= 48 && d <= 55) { let v = d - 48; for (let k = 0; k < 2 && b[i] >= 48 && b[i] <= 55; k++) v = v * 8 + b[i++] - 48; out.push(v & 255); }
        else if (d === 13) { if (b[i] === 10) i++; } else if (d === 10) { /* line continuation */ }
        else out.push(d);
      } else if (c === 40) { depth++; out.push(c); } else if (c === 41) { if (--depth === 0) break; out.push(c); } else out.push(c);
    }
    return { s: Uint8Array.from(out) };
  }
  function hexstr() {
    i++; let h = '';
    while (i < n && b[i] !== 62) { const c = b[i++]; if (!WS.has(c)) h += String.fromCharCode(c); }
    i++; if (h.length % 2) h += '0';
    const out = new Uint8Array(h.length / 2); for (let k = 0; k < out.length; k++) out[k] = parseInt(h.substr(k * 2, 2), 16) || 0;
    return { s: out };
  }
  function regular() { const s = i; while (i < n && !WS.has(b[i]) && !DELIM.has(b[i])) i++; return String.fromCharCode(...b.subarray(s, i)); }
  function value() {
    skipWs(); const c = b[i];
    if (c === 40) return literal();
    if (c === 60) { if (b[i + 1] === 60) { i += 2; const d = {}; for (;;) { skipWs(); if (i >= n) return d; if (b[i] === 62 && b[i + 1] === 62) { i += 2; return d; } const k = value(); const v = value(); if (k && k.name) d[k.name] = v; } } return hexstr(); }
    if (c === 91) { i++; const a = []; for (;;) { skipWs(); if (i >= n) return a; if (b[i] === 93) { i++; return a; } a.push(value()); } }
    if (c === 47) { i++; return { name: regular() }; }
    if (c === 41 || c === 62 || c === 93 || c === 123 || c === 125) { i++; return null; }
    const t = regular(); if (t === '') { i++; return null; }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return parseFloat(t);
    if (t === 'true' || t === 'false' || t === 'null') return t === 'true' ? true : t === 'false' ? false : null;
    return { op: t };
  }
  for (;;) {
    skipWs(); if (i >= n) break;
    const at = i; const v = value();
    if (v && v.op) {
      ops.push({ op: v.op, args, start: argStart < 0 ? at : argStart, end: i }); args = []; argStart = -1;
      if (v.op === 'ID') { // inline image data: skip to EI
        if (WS.has(b[i])) i++;
        while (i < n && !(b[i] === 69 && b[i + 1] === 73 && WS.has(b[i - 1]) && (i + 2 >= n || WS.has(b[i + 2]) || DELIM.has(b[i + 2])))) i++;
        i += 2;
      }
    } else { if (argStart < 0) argStart = at; args.push(v); }
  }
  return ops;
}

// ---------- fonts ----------
const STD = [[/courier/i, ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique']], [/times|serif/i, ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic']], [/symbol/i, ['Symbol']], [/zapf|dingbat/i, ['ZapfDingbats']], [/./, ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique']]];
let stdDoc = null; const stdWidths = {};
async function standardWidths(baseName) {
  const fam = STD.find(([re]) => re.test(baseName))[1];
  const bold = /bold|black|heavy/i.test(baseName), it = /italic|oblique/i.test(baseName);
  const name = fam[Math.min(fam.length - 1, (bold ? 1 : 0) + (it ? 2 : 0))];
  if (stdWidths[name]) return stdWidths[name];
  stdDoc ||= await window.PDFLib.PDFDocument.create();
  const f = await stdDoc.embedFont(StandardFonts[name]);
  const w = new Array(256).fill(0);
  for (let c = 32; c < 256; c++) { try { w[c] = f.widthOfTextAtSize(String.fromCharCode(c), 1000); } catch { w[c] = 0; } }
  return (stdWidths[name] = w);
}

async function fontInfo(ctx, ref) {
  const L = o => (o ? ctx.lookup(o) : undefined);
  const font = L(ref);
  const info = { twoByte: false, widths: {}, dflt: 500, fm: 0.001, std: null };
  if (!(font instanceof PDFDict)) return info;
  const g = (d, k) => L(d.get(PDFName.of(k)));
  const nv = o => (o instanceof PDFNumber ? o.asNumber() : typeof o?.asNumber === 'function' ? o.asNumber() : 0);
  const sub = String(g(font, 'Subtype') || '');
  const base = String(g(font, 'BaseFont') || '');
  if (sub === '/Type0') {
    info.twoByte = true;
    const dfs = g(font, 'DescendantFonts'); const df = dfs instanceof PDFArray ? L(dfs.get(0)) : null;
    if (df instanceof PDFDict) {
      const dw = g(df, 'DW'); info.dflt = dw ? nv(dw) : 1000;
      const W = g(df, 'W');
      if (W instanceof PDFArray) {
        const a = W.asArray().map(L);
        for (let k = 0; k < a.length;) {
          const c0 = nv(a[k]);
          if (a[k + 1] instanceof PDFArray) { a[k + 1].asArray().map(L).forEach((w, j) => { info.widths[c0 + j] = nv(w); }); k += 2; }
          else { const c1 = nv(a[k + 1]), w = nv(a[k + 2]); for (let c = c0; c <= c1 && c - c0 < 65536; c++) info.widths[c] = w; k += 3; }
        }
      }
    }
    return info;
  }
  if (sub === '/Type3') { const fm = g(font, 'FontMatrix'); if (fm instanceof PDFArray) info.fm = nv(L(fm.get(0))) || 0.001; }
  const first = nv(g(font, 'FirstChar')); const W = g(font, 'Widths');
  const fd = g(font, 'FontDescriptor');
  if (fd instanceof PDFDict) { const mw = g(fd, 'MissingWidth'); if (mw) info.dflt = nv(mw); }
  if (W instanceof PDFArray) W.asArray().forEach((w, j) => { info.widths[first + j] = nv(L(w)); });
  else if (sub !== '/Type3') { info.std = await standardWidths(base); info.dflt = 0; }
  if (sub === '/Type3') { for (const k in info.widths) info.widths[k] *= info.fm * 1000; info.dflt *= info.fm * 1000; }
  return info;
}

// ---------- page content ----------
function readContent(ctx, page) {
  const c = page.node.Contents(); if (!c) return new Uint8Array(0);
  const list = c instanceof PDFArray ? c.asArray().map(r => ctx.lookup(r)) : [c];
  const parts = list.map(s => (s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s instanceof PDFContentStream || typeof s?.getContents === 'function' ? s.getContents() : new Uint8Array(0)));
  const total = parts.reduce((t, p) => t + p.length + 1, 0); const out = new Uint8Array(total); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; out[o++] = 10; }
  return out;
}

const hexOf = bytes => '<' + [...bytes].map(x => x.toString(16).padStart(2, '0')).join('') + '>';
const inside = (r, x, y) => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];

// Remove the text inside `cuts` ({r:[x0,y0,x1,y1], bg:'#rrggbb'}) from `page` of `doc`.
export async function removeTextInRects(doc, page, cuts) {
  if (!cuts || !cuts.length) return;
  const ctx = doc.context;
  const content = readContent(ctx, page);
  const ops = lex(content);
  const res = page.node.Resources();
  const fontDict = res ? ctx.lookup(res.get(PDFName.of('Font'))) : null;
  const fonts = {};
  const getFont = async name => {
    if (fonts[name]) return fonts[name];
    const ref = fontDict instanceof PDFDict ? fontDict.get(PDFName.of(name)) : null;
    return (fonts[name] = await fontInfo(ctx, ref));
  };

  const rects = cuts.map(c => c.r); const visibleHits = rects.map(() => 0);
  let ctm = I.slice(); const stack = [];
  let ts = { Tc: 0, Tw: 0, Th: 1, TL: 0, Ts: 0, Tr: 0, font: null, Tfs: 0 };
  let Tm = I.slice(), Tlm = I.slice();
  const edits = [];

  const show = (str, out) => {
    const f = ts.font; let removedAny = false;
    const step = f && f.twoByte ? 2 : 1;
    let run = [];
    for (let k = 0; k < str.length; k += step) {
      const code = step === 2 ? (str[k] << 8) | (str[k + 1] ?? 0) : str[k];
      const w0 = f ? (f.widths[code] ?? (f.std ? f.std[code] || 0 : f.dflt)) : 500;
      const tx = ((w0 / 1000) * ts.Tfs + ts.Tc + (step === 1 && code === 32 ? ts.Tw : 0)) * ts.Th;
      const cx = (w0 / 2000) * ts.Tfs * ts.Th, cy = ts.Tfs * 0.3 + ts.Ts;
      const [ux, uy] = apply(mul(Tm, ctm), cx, cy);
      const hit = rects.findIndex(r => inside(r, ux, uy));
      if (hit >= 0) {
        removedAny = true; if (ts.Tr !== 3 && ts.Tr !== 7) visibleHits[hit]++;
        if (run.length) { out.push({ s: run }); run = []; }
        const scale = ts.Tfs * ts.Th;
        if (scale) out.push(-(tx / scale) * 1000);
      } else run.push(...str.subarray(k, k + step));
      Tm = mul([1, 0, 0, 1, tx, 0], Tm);
    }
    if (run.length) out.push({ s: run });
    return removedAny;
  };
  const showOp = (items) => { // items: array of strings ({s}) and numbers
    const out = []; let removed = false;
    for (const it of items) {
      if (typeof it === 'number') { out.push(it); Tm = mul([1, 0, 0, 1, (-it / 1000) * ts.Tfs * ts.Th, 0], Tm); }
      else if (it && it.s) { if (show(it.s, out)) removed = true; }
    }
    return removed ? out : null;
  };
  const tjBytes = out => {
    const parts = []; let pend = 0, hasPend = false;
    for (const it of out) {
      if (typeof it === 'number') { pend += it; hasPend = true; }
      else { if (hasPend && Math.abs(pend) > 1e-6) parts.push(num(pend)); pend = 0; hasPend = false; parts.push(hexOf(it.s)); }
    }
    if (hasPend && Math.abs(pend) > 1e-6) parts.push(num(pend));
    return `[${parts.join(' ')}] TJ`;
  };
  const nextLine = () => { Tlm = mul([1, 0, 0, 1, 0, -ts.TL], Tlm); Tm = Tlm.slice(); };

  for (const o of ops) {
    const a = o.args;
    switch (o.op) {
      case 'q': stack.push({ ctm: ctm.slice(), ts: { ...ts } }); break;
      case 'Q': { const s = stack.pop(); if (s) { ctm = s.ctm; ts = s.ts; } break; }
      case 'cm': if (a.length === 6 && a.every(x => typeof x === 'number')) ctm = mul(a, ctm); break;
      case 'BT': Tm = I.slice(); Tlm = I.slice(); break;
      case 'Tc': ts.Tc = +a[0] || 0; break;
      case 'Tw': ts.Tw = +a[0] || 0; break;
      case 'Tz': ts.Th = (+a[0] || 0) / 100; break;
      case 'TL': ts.TL = +a[0] || 0; break;
      case 'Ts': ts.Ts = +a[0] || 0; break;
      case 'Tr': ts.Tr = +a[0] || 0; break;
      case 'Tf': ts.font = a[0] && a[0].name ? await getFont(a[0].name) : null; ts.Tfs = +a[1] || 0; break;
      case 'Td': Tlm = mul([1, 0, 0, 1, +a[0] || 0, +a[1] || 0], Tlm); Tm = Tlm.slice(); break;
      case 'TD': ts.TL = -(+a[1] || 0); Tlm = mul([1, 0, 0, 1, +a[0] || 0, +a[1] || 0], Tlm); Tm = Tlm.slice(); break;
      case 'Tm': if (a.length === 6) { Tlm = a.map(x => +x || 0); Tm = Tlm.slice(); } break;
      case 'T*': nextLine(); break;
      case 'Tj': { const out = showOp([a[0]]); if (out) edits.push([o, tjBytes(out)]); break; }
      case 'TJ': { const out = showOp(Array.isArray(a[0]) ? a[0] : []); if (out) edits.push([o, tjBytes(out)]); break; }
      case "'": { nextLine(); const out = showOp([a[0]]); if (out) edits.push([o, 'T* ' + tjBytes(out)]); break; }
      case '"': { ts.Tw = +a[0] || 0; ts.Tc = +a[1] || 0; nextLine(); const out = showOp([a[2]]); if (out) edits.push([o, `${num(ts.Tw)} Tw ${num(ts.Tc)} Tc T* ` + tjBytes(out)]); break; }
      default: break;
    }
  }

  // splice edits into the original bytes
  const chunks = [enc.encode('q\n')]; let at = 0;
  for (const [o, rep] of edits) { chunks.push(content.subarray(at, o.start), enc.encode(rep)); at = o.end; }
  chunks.push(content.subarray(at), enc.encode('\nQ\n'));
  // cover anything we couldn't delete (Form XObjects, scanned/OCR pages)
  cuts.forEach((c, k) => {
    if (visibleHits[k]) return;
    const n = parseInt(String(c.bg || '#ffffff').slice(1), 16) || 0xffffff;
    const [x0, y0, x1, y1] = c.r;
    chunks.push(enc.encode(`q ${num(((n >> 16) & 255) / 255)} ${num(((n >> 8) & 255) / 255)} ${num((n & 255) / 255)} rg ${num(x0)} ${num(y0)} ${num(x1 - x0)} ${num(y1 - y0)} re f Q\n`));
  });
  const total = chunks.reduce((t, c) => t + c.length, 0); const bytes = new Uint8Array(total); let o2 = 0;
  for (const c of chunks) { bytes.set(c, o2); o2 += c.length; }
  page.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(bytes)));
}

// ---------- finding editable text blocks (uses pdf.js) ----------
const SERIF = /times|serif|roman|georgia|garamond|cambria|palatino|book|minion|baskerville|caslon|century|didot|bodoni|merriweather|playfair|lora/i;
const MONO = /courier|mono|consol|menlo|inconsolata|code/i;

// Group a pdf.js page's text into paragraphs, in viewport (display) coordinates.
export async function textBlocks(pg, viewport, Util) {
  await pg.getOperatorList(); // makes sure fonts are loaded so we can read their names
  const tc = await pg.getTextContent();
  const items = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const m = Util.transform(viewport.transform, it.transform);
    if (Math.abs(m[1]) > 0.01 * Math.abs(m[0]) || Math.abs(m[2]) > 0.01 * Math.abs(m[3]) || m[0] <= 0 || m[3] >= 0) continue; // horizontal, left-to-right only
    const size = Math.abs(m[3]); if (size < 2) continue;
    const width = it.width * viewport.scale * Math.sign(m[0]) || 0;
    let fname = '', bold = false, italic = false;
    try { const f = pg.commonObjs.has(it.fontName) ? pg.commonObjs.get(it.fontName) : null; if (f) { fname = f.name || ''; bold = !!(f.bold || f.black); italic = !!f.italic; } } catch { /* font not loaded */ }
    fname = fname.replace(/^[A-Z]{6}\+/, '');
    bold ||= /bold|black|heavy|semibold|demi/i.test(fname); italic ||= /italic|oblique/i.test(fname);
    const fam = (tc.styles[it.fontName] || {}).fontFamily || '';
    const font = MONO.test(fname) || /monospace/.test(fam) ? 'Courier' : SERIF.test(fname) && !/sans/i.test(fname) || (!fname && /^serif/.test(fam)) ? 'Times' : 'Helvetica';
    items.push({ str: it.str, x: m[4], y: m[5], w: width, size, font, bold, italic });
  }
  // lines
  items.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const it of items) {
    let ln = null;
    for (let k = lines.length - 1; k >= 0 && k >= lines.length - 12; k--) {
      const l = lines[k]; const s = Math.max(l.size, it.size);
      if (Math.abs(l.y - it.y) < 0.35 * s && it.size / l.size < 1.5 && l.size / it.size < 1.5) { const gap = it.x - l.x1; if (gap > -0.6 * s && gap < 1.6 * s) { ln = l; break; } }
    }
    if (!ln) { lines.push({ x0: it.x, x1: it.x + it.w, y: it.y, size: it.size, text: it.str, items: [it] }); continue; }
    const gap = it.x - ln.x1;
    if (gap > 0.15 * ln.size && !/\s$/.test(ln.text) && !/^\s/.test(it.str)) ln.text += ' ';
    ln.text += it.str; ln.x1 = Math.max(ln.x1, it.x + it.w); ln.items.push(it);
    if (it.str.trim().length > 2 && it.size > ln.size) ln.size = it.size;
  }
  for (const l of lines) {
    l.text = l.text.replace(/\s+$/, '');
    const main = l.items.reduce((a, b) => (b.str.length > a.str.length ? b : a));
    Object.assign(l, { font: main.font, bold: l.items.every(i => i.bold) || main.bold && l.items.filter(i => i.bold).length * 2 > l.items.length, italic: main.italic });
  }
  // paragraphs
  lines.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const paras = [];
  for (const l of lines) {
    let para = null;
    for (let k = paras.length - 1; k >= 0 && k >= paras.length - 8; k--) {
      const p = paras[k]; const last = p.lines[p.lines.length - 1];
      if (Math.abs(last.size - l.size) > 0.12 * l.size || last.font !== l.font || last.bold !== l.bold) continue;
      const dy = l.y - last.y; if (dy < 0.9 * l.size || dy > 1.75 * l.size) continue;
      if (p.lines.length > 1 && Math.abs(dy - p.lead) > 0.2 * l.size) continue;
      if (Math.abs(l.x0 - p.x0) > 1.2 * l.size) continue;
      para = p; break;
    }
    if (!para) { paras.push({ lines: [l], x0: l.x0, x1: l.x1, lead: 0 }); continue; }
    if (para.lines.length === 1) para.lead = l.y - para.lines[0].y;
    para.lines.push(l); para.x0 = Math.min(para.x0, l.x0); para.x1 = Math.max(para.x1, l.x1);
  }
  return paras.map(p => {
    const f = p.lines[0]; const size = p.lines.reduce((s, l) => s + l.size, 0) / p.lines.length;
    const top = Math.min(...p.lines.map(l => l.y - l.size * 0.92)), bot = Math.max(...p.lines.map(l => l.y + l.size * 0.3));
    return {
      x: p.x0, y: top, w: p.x1 - p.x0, h: bot - top, first: f.y, size, lh: p.lines.length > 1 ? p.lead / size : 1.2,
      text: p.lines.map(l => l.text).join('\n'), font: f.font, bold: f.bold, italic: f.italic,
      // per-line boxes, used to cut the original glyphs out of the file
      boxes: p.lines.map(l => [l.x0 - 0.15 * l.size, l.y - l.size * 0.85, l.x1 + 0.15 * l.size, l.y + l.size * 0.28]),
    };
  });
}
