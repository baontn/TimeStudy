// pdfview.js - A4 "Line capacity study" page(s) for a saved study, drawn like the Excel report (form P-IED-001-F008),
// shown inside the app and saved/shared as a real PDF. No libraries: pages are drawn on a canvas and wrapped in a small PDF writer.
// Browser only. Public: PDFV.pages(study, {logo}) -> canvases | PDFV.toPdf(canvases) -> Uint8Array | PDFV.name(study)
(function (root) {
  const W = 1240, H = 1754, M = 50, FONT = 'Arial, "Segoe UI", "Noto Sans", Roboto, sans-serif';          // A4 at 150 dpi
  const INK = '#111', LINE = '#222', GRID = '#9aa5b1', RED = '#c8161e', BLUE = '#0058a0', GREEN = '#157a3a', HEAD = '#e4eef8';
  const num = v => (isFinite(v) ? Number(v) : 0), pad = x => String(x).padStart(2, '0');
  const dmy = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  const COLS = [['Op. No.', 'Số công đoạn', 90], ['SAM', 'Thời gian chuẩn', 80], ['Emp. No', 'MSCN', 105], ['Name', 'Tên', 190],
    ['Sec/pcs', 'Thời gian/cái (giây)', 100], ['Min/pcs', 'Thời gian/cái (phút)', 100], ['Output/hour', 'Sản lượng/giờ (cái)', 118],
    ['Efficiency', 'Hiệu suất năng lực', 108], ['Previous', 'Hiệu suất trước', 95], ['Remark', 'Thực tế', 154]];       // widths add up to W - 2M

  function fit(g, text, w) {                    // shorten with … so it fits the cell
    text = String(text == null ? '' : text); if (g.measureText(text).width <= w) return text;
    while (text.length > 1 && g.measureText(text + '…').width > w) text = text.slice(0, -1); return text + '…';
  }
  function wrap(g, text, w, maxLines) {         // word wrap, last line gets … when the text is longer
    const out = []; let cur = '';
    String(text || '').split(/\s+/).filter(Boolean).forEach(word => {
      const t = cur ? cur + ' ' + word : word;
      if (g.measureText(t).width <= w || !cur) cur = t; else { out.push(cur); cur = word; }
    });
    if (cur) out.push(cur);
    if (out.length > maxLines) { out.length = maxLines; out[maxLines - 1] = fit(g, out[maxLines - 1] + '…', w); }
    return out.map(l => fit(g, l, w));
  }
  function wrapAll(g, text, w, byPlus) {       // wrap without ever cutting text: break at spaces (or after '+'), split a single long word by characters
    const toks = byPlus ? String(text == null ? '' : text).match(/[^+]+\+?|\+/g) || [] : String(text == null ? '' : text).split(/\s+/).filter(Boolean), sep = byPlus ? '' : ' ';
    const out = []; let cur = '';
    toks.forEach(tok => {
      while (g.measureText(tok).width > w && tok.length > 1) {          // token alone is too wide: fill the line with its first characters
        let k = tok.length - 1; while (k > 1 && g.measureText(tok.slice(0, k)).width > w) k--;
        if (cur) { out.push(cur); cur = ''; }
        out.push(tok.slice(0, k)); tok = tok.slice(k);
      }
      const t = cur ? cur + sep + tok : tok;
      if (g.measureText(t).width <= w || !cur) cur = t; else { out.push(cur); cur = tok; }
    });
    if (cur) out.push(cur);
    return out.length ? out : [''];
  }
  const newPage = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.textBaseline = 'middle'; return { c, g }; };
  function text(g, s, x, y, o) { o = o || {}; g.font = `${o.b ? 'bold ' : ''}${o.size || 22}px ${FONT}`; g.fillStyle = o.color || INK; g.textAlign = o.align || 'left'; g.fillText(s, x, y); }
  function box(g, x, y, w, h, fill) { if (fill) { g.fillStyle = fill; g.fillRect(x, y, w, h); } g.strokeStyle = LINE; g.lineWidth = 2; g.strokeRect(x, y, w, h); }

  function header(g, h, R, logo) {              // title block + info row; returns the y where the table starts
    box(g, M, M, W - 2 * M, 150);
    if (logo) { const k = Math.min(150 / logo.height, 220 / logo.width); g.drawImage(logo, M + 14, M + 75 - logo.height * k / 2, logo.width * k, logo.height * k); }
    text(g, 'LINE CAPACITY STUDY', W / 2, M + 40, { b: 1, size: 40, align: 'center' });
    text(g, 'Bảng nghiên cứu năng lực chuyền', W / 2, M + 85, { size: 28, align: 'center' });
    text(g, 'Mã hàng/ Style: ' + (h.style || ''), W / 2, M + 125, { b: 1, size: 28, align: 'center' });
    const y = M + 150, w = W - 2 * M, hh = 130, cell = [0.20, 0.16, 0.19, 0.25, 0.20].map(k => k * w);
    let x = M; const eff = (num(R.lineEfficiency) * 100).toFixed(1), cap = Math.round(num(R.lineCapacity)), tgt = num(h.target);
    const info = [['Line / Chuyền', `${h.line || ''}${h.pu ? ' (' + h.pu + ')' : ''}`, ''], ['Date / Ngày', dmy(new Date(h.date)), ''],
      ['Efficiency / Hiệu suất', eff + '%', ''], ['Capacity / Năng lực', cap + ' pcs/h', tgt ? `Target / Mục tiêu: ${tgt} pcs/h` : ''],
      ['Studied by / Người làm', h.ie || '', '']];
    info.forEach((it, i) => { box(g, x, y, cell[i], hh); g.font = `bold 32px ${FONT}`;
      text(g, it[0], x + 14, y + 26, { size: 19, color: '#444' }); g.font = `bold 32px ${FONT}`; let vl = wrapAll(g, it[1], cell[i] - 28), vs = 32;
      if (vl.length > 1) { vs = 24; g.font = `bold 24px ${FONT}`; vl = wrapAll(g, it[1], cell[i] - 28); }
      vl.slice(0, 3).forEach((l, n) => text(g, l, x + 14, y + (vl.length > 1 ? 54 : 72) + n * 26, { b: 1, size: vs }));
      if (it[2]) { g.font = `20px ${FONT}`; text(g, fit(g, it[2], cell[i] - 28), x + 14, y + 118, { size: 20, color: GREEN }); } x += cell[i]; });
    return y + hh + 18;
  }
  function tableHead(g, y) {
    const h = 96; let x = M;
    COLS.forEach(c => { box(g, x, y, c[2], h, HEAD); g.save(); g.beginPath(); g.rect(x + 3, y, c[2] - 6, h); g.clip();
      text(g, c[0], x + c[2] / 2, y + 30, { b: 1, size: 15, align: 'center' });
      g.font = `15px ${FONT}`; wrap(g, c[1], c[2] - 8, 3).forEach((l, i) => text(g, l, x + c[2] / 2, y + 52 + i * 19, { size: 15, align: 'center', color: '#333' })); g.restore(); x += c[2]; });
    return y + h;
  }
  function chart(g, y, h, R) {                  // balance chart: capacity per operation, bottleneck red, line + target lines
    const ops = Object.keys(R.opCap || {}).map(Number).sort((a, b) => a - b); if (!ops.length) return;
    const x0 = M + 70, x1 = W - M - 130, top = y + 70, bot = y + 380, tgt = num(h.target), cap = num(R.lineCapacity);
    box(g, M, y, W - 2 * M, 440);
    text(g, 'Line balance / Cân bằng chuyền (pcs/h)', M + 16, y + 28, { b: 1, size: 24 });
    const max = Math.max(...ops.map(o => num(R.opCap[o])), tgt, cap) * 1.15 || 1, py = v => bot - (bot - top) * v / max;
    [0, 0.5, 1].forEach(k => { const v = max / 1.15 * k; g.strokeStyle = '#d6dce3'; g.lineWidth = 1; g.beginPath(); g.moveTo(x0, py(v)); g.lineTo(x1, py(v)); g.stroke(); text(g, String(Math.round(v)), x0 - 8, py(v), { size: 16, align: 'right', color: '#555' }); });
    const slot = (x1 - x0) / ops.length, bw = Math.min(46, slot * 0.7);
    ops.forEach((o, i) => { const v = num(R.opCap[o]), bn = (R.bottleneckOps || []).includes(o), cx = x0 + slot * (i + 0.5);
      g.fillStyle = bn ? RED : BLUE; g.fillRect(cx - bw / 2, py(v), bw, bot - py(v));
      text(g, String(Math.round(v)), cx, py(v) - 10, { size: ops.length > 16 ? 12 : 15, align: 'center' });
      text(g, String(o), cx, bot + 16, { size: ops.length > 16 ? 12 : 16, align: 'center', b: bn }); });
    const hline = (v, col, label) => { if (!(v > 0)) return; g.strokeStyle = col; g.lineWidth = 2.5; g.setLineDash([12, 8]); g.beginPath(); g.moveTo(x0, py(v)); g.lineTo(x1, py(v)); g.stroke(); g.setLineDash([]); text(g, label, x1 + 8, py(v), { size: 17, align: 'left', color: col, b: 1 }); };
    hline(cap, RED, 'Line ' + Math.round(cap)); hline(tgt, GREEN, 'Target ' + Math.round(tgt));
    text(g, 'Operation No.', (x0 + x1) / 2, bot + 44, { size: 16, align: 'center', color: '#555' });
  }

  function pages(h, o) {
    const R = h.result || {}, logo = o && o.logo, W0 = R.workers || [], raw0 = h.raw || [];
    const seq = w => { const q = (w.ops || []).map(Number).filter(isFinite); return q.length ? [Math.max(...q), q.length, Math.min(...q)] : [Infinity, 0, 0]; };   // same order as the Excel report
    const order = W0.map((w, i) => i).sort((a, b) => { const x = seq(W0[a]), y = seq(W0[b]); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || a - b; });
    const list = [];
    let cur = newPage(), y = header(cur.g, h, R, logo); y = tableHead(cur.g, y); list.push(cur);
    const rowH = 46, limit = H - M - 60, probe = newPage().g;
    let sumB = 0, sumF = 0;
    order.forEach((i, idx) => {
      const w = W0[i], rw = raw0[i] || {};
      const sec = num(w.sec), mins = sec / 60 * (1 + num(w.allow)), eff = mins ? num(w.sam) / mins : 0;
      const pb = w.partSec && w.partSec.length > 1 ? w.partSec.map((v, k) => `${(w.pnames || [])[k] || 'CT' + (k + 1)} ${num(v).toFixed(1)}s`).join(' + ') : '';
      const vals = [String(w.opText), num(w.sam).toFixed(4), String(w.emp || ''), String(w.name || ''), sec.toFixed(2), mins.toFixed(3), mins ? (60 / mins).toFixed(1) : '', mins ? (eff * 100).toFixed(1) + '%' : '', '', [pb, rw.remark || w.remark || ''].filter(Boolean).join('; ')];
      // every cell wraps (nothing is cut with ...): the row grows to the cell with most lines
      const cells = COLS.map((c, k) => { const small = k === 9, lh = small ? 19 : 25; probe.font = `${k === 0 ? 'bold ' : ''}${small ? 15 : 21}px ${FONT}`;
        return { lines: wrapAll(probe, vals[k], c[2] - 14, k === 0), lh }; });
      const hRow = Math.max(rowH, Math.max(...cells.map(c => c.lines.length * c.lh)) + 16);
      if (y + hRow + (idx === order.length - 1 ? rowH : 0) > limit) { cur = newPage(); list.push(cur); y = M; y = tableHead(cur.g, y); }
      const g = cur.g; let x = M;
      COLS.forEach((c, k) => { box(g, x, y, c[2], hRow);
        const left = k === 3 || k === 9, small = k === 9, cl = cells[k], top = y + hRow / 2 - (cl.lines.length - 1) * cl.lh / 2;
        cl.lines.forEach((l, n) => text(g, l, left ? x + 7 : x + c[2] / 2, top + n * cl.lh, { size: small ? 15 : 21, align: left ? 'left' : 'center', b: k === 0, color: k === 7 && mins && eff < 0.5 ? RED : INK }));
        x += c[2]; });
      sumB += num(w.sam); sumF += mins; y += hRow;
    });
    if (y + rowH > limit) { cur = newPage(); list.push(cur); y = M; }
    const g = cur.g; let x = M;                  // Total row
    COLS.forEach((c, k) => { box(g, x, y, c[2], rowH, '#f1f4f8');
      const v = k === 0 ? 'Total' : k === 1 ? sumB.toFixed(4) : k === 5 ? sumF.toFixed(3) : k === 7 ? (sumF ? (sumB / sumF * 100).toFixed(1) + '%' : '') : '';
      if (v) text(g, v, x + c[2] / 2, y + rowH / 2, { b: 1, size: 21, align: 'center' }); x += c[2]; });
    y += rowH + 30;
    if (y + 440 > limit + 40) { cur = newPage(); list.push(cur); y = M; }
    chart(cur.g, y, h, R);
    list.forEach((p, i) => { text(p.g, `${i + 1}/${list.length}`, M, H - 30, { size: 18, color: '#555' }); text(p.g, 'P-IED-001-F008', W - M, H - 30, { b: 1, size: 20, align: 'right' }); });
    return list.map(p => p.c);
  }

  function toPdf(canvases) {                    // one JPEG image per A4 page
    const enc = new TextEncoder(), chunks = [], offs = []; let len = 0;
    const put = b => { b = typeof b === 'string' ? enc.encode(b) : b; chunks.push(b); len += b.length; };
    const obj = (n, head, stream) => { offs[n] = len; put(`${n} 0 obj\n${head}\n`); if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); } put('endobj\n'); };
    const jpgs = canvases.map(c => { const s = atob(c.toDataURL('image/jpeg', 0.88).split(',')[1]), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return { b, w: c.width, h: c.height }; });
    put('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Kids [${jpgs.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] /Count ${jpgs.length} >>`);
    jpgs.forEach((j, i) => {
      const p = 3 + 3 * i, content = 'q 595.28 0 0 841.89 0 0 cm /Im0 Do Q';
      obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`);
      obj(p + 1, `<< /Length ${content.length} >>`, content);
      obj(p + 2, `<< /Type /XObject /Subtype /Image /Width ${j.w} /Height ${j.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${j.b.length} >>`, j.b);
    });
    const n = 3 + 3 * jpgs.length, xref = len;
    put(`xref\n0 ${n}\n0000000000 65535 f \n` + offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
    put(`trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(len); let k = 0; chunks.forEach(c => { out.set(c, k); k += c.length; }); return out;
  }
  const name = h => { const d = new Date(h.date), c = x => String(x).replace(/[^A-Za-z0-9._-]/g, '_'); return `Capacity_${c(h.line)}_${c(h.style)}_${pad(d.getDate())}_${pad(d.getMonth() + 1)}.pdf`; };
  root.PDFV = { pages, toPdf, name };
})(typeof window !== 'undefined' ? window : globalThis);
