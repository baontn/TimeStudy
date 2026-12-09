// ai.js - "Explain this study" with a language model that runs on a PC inside the factory (see ai-gateway/).
// pack(): turns a saved study into a small, plain JSON summary. The model only EXPLAINS these numbers; it never calculates them.
// ask(): sends the summary to the gateway on the factory network and returns the text. Nothing leaves the company network.
(function (root) {
  const r1 = v => Math.round(Number(v) * 10) / 10 || 0, r0 = v => Math.round(Number(v)) || 0;

  function pack(h, opName, qualityOf, staffingOf) {
    const R = h.result || {}, tgt = Number(h.target) || 0, snap = h.opsSnap || [];
    const nameOf = no => (opName && opName(no)) || '';
    const mach = no => (snap.find(o => o.no === no) || {}).machine || (R.opMachine || {})[no] || '';
    const q = qualityOf ? qualityOf(h) : null;
    const plan = staffingOf && tgt ? staffingOf(R, tgt, snap) : null;
    const ops = Object.keys(R.opCap || {}).map(Number).sort((a, b) => a - b).map(no => ({
      op: no, name: nameOf(no), machine: mach(no), pcsPerHour: r0(R.opCap[no]),
      bottleneck: (R.bottleneckOps || []).includes(no),
      people: r1((R.workers || []).filter(w => w.min > 0 && (w.ops || []).includes(no)).reduce((a, w) => a + (w.share == null ? 1 : w.share), 0)),
      needed: plan ? r1(((plan.rows || []).find(x => x.o === no) || {}).need) : undefined
    }));
    return {
      style: h.style || '', line: h.line || '', studyType: h.type || '', targetPcsPerHour: tgt || undefined, manpower: Number(h.manpower) || undefined,
      linePcsPerHour: r0(R.lineCapacity), efficiencyPct: r0((R.lineEfficiency || 0) * 100), balancePct: r0((R.balanceRate || 0) * 100),
      people: R.people, bottleneckOps: R.bottleneckOps || [], ops,
      workers: (R.workers || []).filter(w => w.min > 0).map(w => ({
        name: w.name || String(w.emp || ''), op: w.opText, secPerPiece: r1(w.sec), efficiencyPct: r0((w.eff || 0) * 100), garmentsTimed: w.n,
        variationPct: w.n >= 3 ? r0((w.cv || 0) * 100) : undefined, shareOfTime: w.share != null && w.share < 0.995 ? r1(w.share) : undefined
      })),
      suggestedMoves: ((R.suggestion || {}).moves || []).slice(0, 5).map(m => ({ type: m.kind || 'move', worker: m.name || m.emp, from: m.from, to: m.to || undefined, toWorker: m.toName || undefined, newLinePcsPerHour: r0(m.newCapacity) })),
      dataQuality: q ? { status: q.status, issues: (q.issues || []).map(i => ({ kind: i.k, count: i.n, who: i.who })) } : undefined,
      note: h.note || undefined
    };
  }

  // cfg: { url: 'https://ai-pc.example/', token: '...' }
  async function ask(cfg, data, lang, ms) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms || 120000);
    let res;
    try {
      res = await fetch(String(cfg.url).replace(/\/+$/, '') + '/explain', {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'X-Token': cfg.token || '' },
        body: JSON.stringify({ lang: lang === 'vi' ? 'vi' : 'en', data })
      });
    } catch (e) { clearTimeout(timer); const err = new Error(e && e.name === 'AbortError' ? 'timeout' : 'unreachable'); err.code = err.message; throw err; }
    clearTimeout(timer);
    let j = {}; try { j = await res.json(); } catch (e) { }
    if (!res.ok) { const err = new Error(j.error || 'http ' + res.status); err.code = res.status === 401 ? 'auth' : res.status === 429 ? 'busy' : res.status === 413 ? 'big' : 'server'; throw err; }
    return String(j.text || '').trim();
  }

  async function ping(cfg) {
    const res = await fetch(String(cfg.url).replace(/\/+$/, '') + '/health', { headers: { 'X-Token': cfg.token || '' } });
    if (res.status === 401) { const e = new Error('auth'); e.code = 'auth'; throw e; }
    const j = await res.json(); return j;
  }

  const API = { pack, ask, ping };
  root.AI = API;
  if (typeof module !== 'undefined') module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
