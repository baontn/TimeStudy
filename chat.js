// =====================================================================
// GEMINI CHAT ASSISTANT (Free-tier ready: Apps Script proxy or BYOK)
// =====================================================================
(() => {
  const MODELS = [
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Fastest / Free)' },
    { id: 'gemini-3.8-flash',      label: 'Gemini 3.8 Flash (Balanced / Free)' },
    { id: 'gemini-4-hydrogen',     label: 'Gemini 4 Hydrogen (Smartest / Free)' }
  ];
  const KEY_LS = 'ts_gemini_key';
  const MOD_LS = 'ts_gemini_model';
  const CTX_LS = 'ts_gemini_ctx';
  const MAX_TURNS = 10;

  const CT = {
    en: {
      btn: 'AI Chat',
      title: 'TimeStudy AI Assistant',
      subProxy: 'Free tier via server',
      subDirect: 'Free tier (personal key)',
      ctxLbl: 'Include current screen data (anonymized)',
      ph: 'Ask about bottlenecks, balancing, efficiency...',
      send: 'Send',
      clear: 'Clear',
      settings: 'Settings',
      close: 'Close',
      thinking: 'Thinking...',
      empty: 'Ask me anything about this time study, line balancing, bottlenecks, or IE concepts.',
      offline: 'You are offline. Connect to the internet to use AI Chat.',
      rateLimit: 'Free-tier rate limit reached. Please wait a few seconds and try again.',
      notSetup: 'Server chat is not enabled yet. Either paste apps_script_chat.gs into your Google Apps Script (with GEMINI_API_KEY in Script Properties), or open ⚙ Settings above to enter your own free Gemini API key.',
      keyLbl: 'Personal Gemini API Key (optional)',
      keyHelp: 'Leave blank to use your shared Google Apps Script server. Or get a free key at aistudio.google.com/apikey to test directly from this device (saved locally in this browser only).',
      keyPh: 'AIza... (optional)',
      modelLbl: 'Model (Free-tier eligible)',
      saveSet: 'Save settings',
      savedSet: 'Chat settings saved.',
      clearKey: 'Use server instead',
      privacyNote: 'Tip: Worker names/codes are omitted automatically when sending study data.',
      q1: 'Analyze the bottleneck & suggest balancing',
      q2: 'How can this line reach the target?',
      q3: 'Check study quality issues & next steps',
      q4: 'Summarize recent studies & trends'
    },
    vi: {
      btn: 'Chat AI',
      title: 'Trợ lý AI TimeStudy',
      subProxy: 'Bản miễn phí qua máy chủ',
      subDirect: 'Bản miễn phí (khóa cá nhân)',
      ctxLbl: 'Kèm dữ liệu màn hình hiện tại (ẩn tên công nhân)',
      ph: 'Hỏi về nút cổ chai, cân bằng chuyền, hiệu suất...',
      send: 'Gửi',
      clear: 'Xóa',
      settings: 'Cài đặt',
      close: 'Đóng',
      thinking: 'Đang suy nghĩ...',
      empty: 'Hỏi bất cứ điều gì về nghiên cứu thời gian này, cân bằng chuyền, nút cổ chai hoặc kiến thức IE.',
      offline: 'Không có mạng. Hãy kết nối internet để dùng Chat AI.',
      rateLimit: 'Đã chạm giới hạn lượt/phút của bản miễn phí. Vui lòng đợi vài giây rồi thử lại.',
      notSetup: 'Máy chủ chưa bật tính năng Chat. Hãy dán mã apps_script_chat.gs vào Google Apps Script (và thêm GEMINI_API_KEY trong Script Properties), hoặc mở ⚙ Cài đặt ở trên để nhập khóa Gemini miễn phí của bạn.',
      keyLbl: 'Khóa Gemini API cá nhân (tùy chọn)',
      keyHelp: 'Để trống để dùng máy chủ Google Apps Script chung. Hoặc lấy khóa miễn phí tại aistudio.google.com/apikey để dùng thử trực tiếp trên máy này (chỉ lưu trong trình duyệt).',
      keyPh: 'AIza... (tùy chọn)',
      modelLbl: 'Mô hình (hỗ trợ miễn phí)',
      saveSet: 'Lưu cài đặt',
      savedSet: 'Đã lưu cài đặt chat.',
      clearKey: 'Dùng máy chủ chung',
      privacyNote: 'Lưu ý: Tên và mã công nhân được tự động ẩn trước khi gửi dữ liệu.',
      q1: 'Phân tích nút cổ chai & gợi ý cân bằng chuyền',
      q2: 'Làm sao để chuyền đạt mục tiêu?',
      q3: 'Kiểm tra chất lượng nghiên cứu & việc cần làm',
      q4: 'Tóm tắt các nghiên cứu gần đây'
    }
  };

  let open = false;
  let showSettings = false;
  let busy = false;
  let msgs = []; // [{ role: 'user'|'model', text: string, err?: boolean }]

  const lang = () => (typeof S !== 'undefined' && S.lang === 'vi') ? 'vi' : 'en';
  const ct = k => CT[lang()][k] || CT.en[k] || k;
  const getKey = () => { try { return (localStorage.getItem(KEY_LS) || '').trim(); } catch (e) { return ''; } };
  const setKey = v => { try { if (v) localStorage.setItem(KEY_LS, v.trim()); else localStorage.removeItem(KEY_LS); } catch (e) {} };
  const getModel = () => { try { return localStorage.getItem(MOD_LS) || MODELS[0].id; } catch (e) { return MODELS[0].id; } };
  const setModel = v => { try { localStorage.setItem(MOD_LS, v); } catch (e) {} };
  const getUseCtx = () => { try { return localStorage.getItem(CTX_LS) !== '0'; } catch (e) { return true; } };
  const setUseCtx = b => { try { localStorage.setItem(CTX_LS, b ? '1' : '0'); } catch (e) {} };

  const escHtml = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Lightweight safe Markdown renderer for assistant replies
  function renderMd(raw) {
    let s = escHtml(raw || '');
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    const lines = s.split('\n');
    let out = '', inList = false;
    for (const line of lines) {
      const m = line.match(/^\s*[-*•]\s+(.*)$/);
      if (m) {
        if (!inList) { out += '<ul>'; inList = true; }
        out += '<li>' + m[1] + '</li>';
      } else {
        if (inList) { out += '</ul>'; inList = false; }
        if (line.trim() === '') out += '<br>';
        else out += '<div>' + line + '</div>';
      }
    }
    if (inList) out += '</ul>';
    return out;
  }

  // Build compact, anonymized context from the current TimeStudy screen
  function summarizeResult(res, target, meta) {
    if (!res) return null;
    const ops = (res.ops || []).slice(0, 30).map(o => ({
      op: o.no,
      sam: Number(o.sam || 0).toFixed(4),
      machine: o.machine || '',
      capacityPcsHr: Math.round(o.capacity || 0),
      operators: Number(o.operators || 0).toFixed(2)
    }));
    const workers = (res.workers || []).slice(0, 40).map((w, idx) => ({
      operator: 'Op#' + (idx + 1),
      ops: w.ops,
      avgSec: Number(w.sec || 0).toFixed(1),
      pcsHr: Math.round(w.capacity || 0),
      effPct: Math.round((w.eff || 0) * 100),
      pcs: w.pieces ? w.pieces.length : (w.n || 0),
      remark: w.remark || ''
    }));
    return {
      ...meta,
      targetPcsHr: Number(target) || null,
      lineCapacityPcsHr: Number((res.lineCapacity || 0).toFixed(1)),
      lineEfficiencyPct: Number(((res.lineEfficiency || 0) * 100).toFixed(1)),
      balanceRatePct: Number(((res.balanceRate || 0) * 100).toFixed(1)),
      bottleneckOps: res.bottleneckOps || [],
      missingOps: res.missingOps || [],
      operations: ops,
      operators: workers,
      suggestedMoves: (res.moves || []).slice(0, 5).map(m => ({
        op: m.op, from: m.from, to: m.to, newCap: Math.round(m.newCap || 0)
      }))
    };
  }

  function buildContext() {
    if (!getUseCtx()) return null;
    try {
      const scr = typeof screen !== 'undefined' ? screen : 'home';
      if (scr === 'detail' && typeof findStudy === 'function' && typeof detailId !== 'undefined') {
        const h = findStudy(detailId);
        if (h) {
          const q = h.quality || (typeof AN !== 'undefined' ? AN.quality(h) : null);
          return {
            screen: 'study_detail',
            study: summarizeResult(h.result, h.target, {
              line: h.line, style: h.style, type: h.type || 'new',
              date: h.date, manpower: h.manpower || null, note: h.note || '',
              qualityStatus: q ? q.status : null,
              qualityIssues: q ? (q.issues || []).map(i => i.code) : []
            })
          };
        }
      }
      if (scr === 'new' && typeof S !== 'undefined') {
        return {
          screen: 'live_study',
          study: (typeof live !== 'undefined' && live)
            ? summarizeResult(live, S.target, { line: S.line, style: S.style, type: S.type || 'new', manpower: S.manpower || null })
            : { line: S.line, style: S.style, targetPcsHr: Number(S.target) || null, timedRows: (S.rows || []).length }
        };
      }
      if (scr === 'sup' && typeof allStudies === 'function') {
        const all = allStudies();
        const recent = all.slice(0, 25).map(h => ({
          line: h.line, style: h.style, date: (h.date || '').slice(0, 10),
          cap: Math.round((h.result && h.result.lineCapacity) || 0),
          target: Number(h.target) || null,
          effPct: Math.round(((h.result && h.result.lineEfficiency) || 0) * 100),
          balPct: Math.round(((h.result && h.result.balanceRate) || 0) * 100),
          bn: (h.result && h.result.bottleneckOps) || []
        }));
        return { screen: 'supervisor_dashboard', totalStudies: all.length, recentStudies: recent };
      }
      if (typeof H !== 'undefined') {
        return {
          screen: scr,
          savedStudiesCount: H.length,
          recentStudies: H.slice(0, 10).map(h => ({
            line: h.line, style: h.style, date: (h.date || '').slice(0, 10),
            cap: Math.round((h.result && h.result.lineCapacity) || 0),
            effPct: Math.round(((h.result && h.result.lineEfficiency) || 0) * 100),
            bn: (h.result && h.result.bottleneckOps) || []
          }))
        };
      }
    } catch (e) {}
    return null;
  }

  function systemInstruction(ctx) {
    const l = lang() === 'vi' ? 'Vietnamese' : 'English';
    let sys = 'You are an Industrial Engineering (IE) and Garment Manufacturing Time Study assistant inside the TimeStudy app. '
      + 'Reply concisely, practically, and clearly in ' + l + ' (match the user\'s language if they write in another language). '
      + 'Focus on actionable line-balancing advice, bottleneck removal, SAM/efficiency analysis, and time study quality. '
      + 'Use bullet points and concrete numbers when data is provided.';
    if (ctx) {
      sys += '\n\nCurrent app screen context (JSON, operator names anonymized):\n' + JSON.stringify(ctx);
    }
    return sys;
  }

  async function callDirectGemini(key, model, history, ctx) {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
    const body = {
      systemInstruction: { parts: [{ text: systemInstruction(ctx) }] },
      contents: history.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] })),
      generationConfig: { temperature: 0.4, maxOutputTokens: 1024 }
    };
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 429) throw new Error('RATE_LIMIT');
      const msg = (j && j.error && j.error.message) || ('HTTP ' + r.status);
      throw new Error(msg);
    }
    const text = j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts
      ? j.candidates[0].content.parts.map(p => p.text || '').join('')
      : '';
    if (!text) throw new Error('Empty response from Gemini');
    return text;
  }

  async function callProxyGemini(model, history, ctx) {
    if (typeof api !== 'function') throw new Error('NOT_SETUP');
    const r = await api('chat', {
      model,
      lang: lang(),
      context: ctx,
      messages: history.map(m => ({ role: m.role, text: m.text }))
    }, 60000);
    if (!r.reply) throw new Error('Empty response from server');
    return r.reply;
  }

  async function sendText(text) {
    const q = String(text || '').trim();
    if (!q || busy) return;
    if (!navigator.onLine) {
      msgs.push({ role: 'model', text: ct('offline'), err: true });
      renderChat();
      return;
    }
    msgs.push({ role: 'user', text: q });
    busy = true;
    renderChat();

    const history = msgs.filter(m => !m.err).slice(-MAX_TURNS);
    const ctx = buildContext();
    const key = getKey();
    const model = getModel();

    try {
      const reply = key
        ? await callDirectGemini(key, model, history, ctx)
        : await callProxyGemini(model, history, ctx);
      msgs.push({ role: 'model', text: reply });
    } catch (e) {
      let msg = e.message || 'Error';
      if (msg === 'RATE_LIMIT' || /429|quota|rate limit/i.test(msg)) msg = ct('rateLimit');
      else if (msg === 'NOT_SETUP' || /unknown action|invalid action|GEMINI_API_KEY|not configured/i.test(msg)) msg = ct('notSetup');
      msgs.push({ role: 'model', text: msg, err: true });
    } finally {
      busy = false;
      renderChat();
    }
  }

  function ensureDrawer() {
    let el = document.getElementById('aiChatModal');
    if (!el) {
      el = document.createElement('div');
      el.id = 'aiChatModal';
      el.className = 'ai-modal';
      el.addEventListener('click', e => { if (e.target === el) closeChat(); });
      document.body.appendChild(el);
    }
    return el;
  }

  function renderChat() {
    const el = document.getElementById('aiChatModal');
    if (!open) { if (el) el.remove(); return; }
    const box = ensureDrawer();
    const hasKey = !!getKey();
    const model = getModel();
    const useCtx = getUseCtx();

    const bodyHtml = showSettings ? `
      <div class="ai-set">
        <label>${ct('modelLbl')}</label>
        <select id="aiModelSel">${MODELS.map(m => `<option value="${m.id}" ${m.id === model ? 'selected' : ''}>${escHtml(m.label)}</option>`).join('')}</select>
        <label>${ct('keyLbl')}</label>
        <input id="aiKeyInp" type="password" placeholder="${ct('keyPh')}" value="${escHtml(getKey())}" autocomplete="off">
        <div class="muted" style="font-size:12px;margin-bottom:8px">${ct('keyHelp')}</div>
        <div class="row">
          <button onclick="TSChat.saveSettings()">${ct('saveSet')}</button>
          ${hasKey ? `<button class="sec" onclick="TSChat.clearKey()">${ct('clearKey')}</button>` : ''}
        </div>
        <div class="muted" style="font-size:12px;margin-top:8px">${ct('privacyNote')}</div>
      </div>` : `
      <label class="ai-ctx">
        <input type="checkbox" ${useCtx ? 'checked' : ''} onchange="TSChat.toggleCtx(this.checked)">
        <span>${ct('ctxLbl')}</span>
      </label>
      <div class="ai-msgs" id="aiMsgs">
        ${!msgs.length ? `
          <div class="muted" style="text-align:center;padding:12px 6px">${ct('empty')}</div>
          <div class="ai-quick">
            <button class="sec" onclick="TSChat.quick(1)">${ct('q1')}</button>
            <button class="sec" onclick="TSChat.quick(2)">${ct('q2')}</button>
            <button class="sec" onclick="TSChat.quick(3)">${ct('q3')}</button>
            <button class="sec" onclick="TSChat.quick(4)">${ct('q4')}</button>
          </div>` : msgs.map(m => `
          <div class="ai-msg ${m.role}${m.err ? ' err' : ''}">
            ${m.role === 'user' ? escHtml(m.text) : renderMd(m.text)}
          </div>`).join('')}
        ${busy ? `<div class="ai-msg model muted">${ct('thinking')}</div>` : ''}
      </div>
      <form class="ai-form" onsubmit="event.preventDefault();TSChat.submit()">
        <input id="aiInput" type="text" placeholder="${ct('ph')}" ${busy ? 'disabled' : ''} autocomplete="off">
        <button type="submit" ${busy ? 'disabled' : ''}>${ct('send')}</button>
      </form>`;

    box.innerHTML = `
      <div class="ai-sheet">
        <div class="ai-head">
          <div>
            <b>✨ ${ct('title')}</b>
            <small class="muted">${hasKey ? ct('subDirect') : ct('subProxy')}</small>
          </div>
          <div class="ai-acts">
            <button class="sec small" title="${ct('settings')}" onclick="TSChat.toggleSettings()">⚙</button>
            ${msgs.length && !showSettings ? `<button class="sec small" title="${ct('clear')}" onclick="TSChat.clear()">🗑</button>` : ''}
            <button class="sec small" title="${ct('close')}" onclick="TSChat.close()">✕</button>
          </div>
        </div>
        ${bodyHtml}
      </div>`;

    const list = document.getElementById('aiMsgs');
    if (list) list.scrollTop = list.scrollHeight;
    const inp = document.getElementById('aiInput');
    if (inp && !busy && !showSettings) inp.focus();
  }

  function openChat() { open = true; renderChat(); }
  function closeChat() { open = false; showSettings = false; renderChat(); }

  window.TSChat = {
    open: openChat,
    close: closeChat,
    toggle: () => (open ? closeChat() : openChat()),
    toggleSettings: () => { showSettings = !showSettings; renderChat(); },
    toggleCtx: b => { setUseCtx(b); },
    clear: () => { msgs = []; renderChat(); },
    quick: n => sendText(ct('q' + n)),
    submit: () => {
      const inp = document.getElementById('aiInput');
      if (!inp) return;
      const v = inp.value;
      inp.value = '';
      sendText(v);
    },
    saveSettings: () => {
      const m = document.getElementById('aiModelSel');
      const k = document.getElementById('aiKeyInp');
      if (m) setModel(m.value);
      if (k) setKey(k.value);
      showSettings = false;
      if (typeof toast === 'function') toast(ct('savedSet'));
      renderChat();
    },
    clearKey: () => {
      setKey('');
      showSettings = false;
      if (typeof toast === 'function') toast(ct('savedSet'));
      renderChat();
    },
    refreshLang: () => {
      const btn = document.getElementById('aiChatBtn');
      if (btn) btn.title = ct('title');
      if (open) renderChat();
    }
  };
})();
