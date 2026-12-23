// =====================================================================
// TIMESTUDY AI CHAT ASSISTANT (Groq -> Cerebras -> OpenRouter via GAS)
// =====================================================================
(() => {
  const PROVIDERS = [
    { id: 'auto',          label: 'Auto (Groq → Cerebras → OpenRouter)' },
    { id: 'groq',          label: 'Groq (Fastest / Free)' },
    { id: 'cerebras',      label: 'Cerebras (High Volume / Free)' },
    { id: 'openrouter',    label: 'OpenRouter (:free models)' },
    { id: 'crystal_brain', label: 'Crystal Brain 2.0 (Company)' }
  ];
  const DEFAULT_BOT_ID = '7649747067320926208';
  const PROV_LS = 'ts_ai_provider';
  const BOT_LS = 'ts_cb_bot_id';
  const CTX_LS = 'ts_cb_ctx';
  const MAX_TURNS = 10;

  const CT = {
    en: {
      btn: 'AI Chat',
      title: 'TimeStudy AI Assistant',
      subDefault: 'Free AI via server (Groq / Fallback)',
      ctxLbl: 'Include current screen data',
      ph: 'Ask about bottlenecks, balancing, efficiency...',
      send: 'Send',
      clear: 'Clear',
      settings: 'Settings',
      close: 'Close',
      thinking: 'Thinking...',
      empty: 'Ask me anything about this time study, line balancing, bottlenecks, or IE concepts.',
      offline: 'You are offline. Connect to the internet to use AI Chat.',
      rateLimit: 'Rate limit reached. Please wait a few seconds and try again.',
      notSetup: 'AI Chat is not configured on the server yet. Paste apps_script_chat.gs into Google Apps Script and add GROQ_API_KEY (free at console.groq.com/keys) in Project Settings → Script Properties, then redeploy.',
      provLbl: 'AI Provider',
      provHelp: 'Auto uses Groq first and automatically falls back to Cerebras or OpenRouter if configured in Apps Script Script Properties.',
      botLbl: 'Crystal Brain Bot ID (only for Crystal Brain)',
      botPh: DEFAULT_BOT_ID + ' (optional)',
      saveSet: 'Save settings',
      savedSet: 'Chat settings saved.',
      resetSet: 'Reset defaults',
      q1: 'Analyze the bottleneck & suggest balancing',
      q2: 'How can this line reach the target?',
      q3: 'Check study quality issues & next steps',
      q4: 'Summarize recent studies & trends'
    },
    vi: {
      btn: 'Chat AI',
      title: 'Trợ lý AI TimeStudy',
      subDefault: 'AI miễn phí qua máy chủ (Groq / Dự phòng)',
      ctxLbl: 'Kèm dữ liệu màn hình hiện tại',
      ph: 'Hỏi về nút cổ chai, cân bằng chuyền, hiệu suất...',
      send: 'Gửi',
      clear: 'Xóa',
      settings: 'Cài đặt',
      close: 'Đóng',
      thinking: 'Đang suy nghĩ...',
      empty: 'Hỏi bất cứ điều gì về nghiên cứu thời gian này, cân bằng chuyền, nút cổ chai hoặc kiến thức IE.',
      offline: 'Không có mạng. Hãy kết nối internet để dùng Chat AI.',
      rateLimit: 'Đã chạm giới hạn tốc độ. Vui lòng đợi vài giây rồi thử lại.',
      notSetup: 'Máy chủ chưa cấu hình Chat AI. Hãy dán mã apps_script_chat.gs vào Google Apps Script và thêm GROQ_API_KEY (miễn phí tại console.groq.com/keys) trong Project Settings → Script Properties rồi triển khai lại.',
      provLbl: 'Nhà cung cấp AI',
      provHelp: 'Chế độ Auto dùng Groq trước và tự động chuyển sang Cerebras hoặc OpenRouter nếu đã cấu hình trong Script Properties.',
      botLbl: 'Crystal Brain Bot ID (chỉ dùng cho Crystal Brain)',
      botPh: DEFAULT_BOT_ID + ' (tùy chọn)',
      saveSet: 'Lưu cài đặt',
      savedSet: 'Đã lưu cài đặt chat.',
      resetSet: 'Khôi phục mặc định',
      q1: 'Phân tích nút cổ chai & gợi ý cân bằng chuyền',
      q2: 'Làm sao để chuyền đạt mục tiêu?',
      q3: 'Kiểm tra chất lượng nghiên cứu & việc cần làm',
      q4: 'Tóm tắt các nghiên cứu gần đây'
    }
  };

  let open = false;
  let showSettings = false;
  let busy = false;
  let lastMeta = '';
  let msgs = []; // [{ role: 'user'|'model', text: string, err?: boolean }]

  const lang = () => (typeof S !== 'undefined' && S.lang === 'vi') ? 'vi' : 'en';
  const ct = k => CT[lang()][k] || CT.en[k] || k;
  const getProvider = () => { try { return (localStorage.getItem(PROV_LS) || 'auto').trim(); } catch (e) { return 'auto'; } };
  const setProvider = v => { try { localStorage.setItem(PROV_LS, v || 'auto'); } catch (e) {} };
  const getBotId = () => { try { return (localStorage.getItem(BOT_LS) || '').trim(); } catch (e) { return ''; } };
  const setBotId = v => { try { const t = String(v || '').trim(); if (t) localStorage.setItem(BOT_LS, t); else localStorage.removeItem(BOT_LS); } catch (e) {} };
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

  // Build compact context from the current TimeStudy screen (includes operator names & study notes)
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
      name: w.name || ('Op#' + (idx + 1)),
      emp: w.emp || '',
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
        name: m.name || '', emp: m.emp || '', op: m.op, from: m.from, to: m.to, newCap: Math.round(m.newCap || 0)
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
            ? summarizeResult(live, S.target, {
                line: S.line, style: S.style, type: S.type || 'new',
                manpower: S.manpower || null, note: S.note || ''
              })
            : { line: S.line, style: S.style, targetPcsHr: Number(S.target) || null, note: S.note || '', timedRows: (S.rows || []).length }
        };
      }
      if (scr === 'sup' && typeof allStudies === 'function') {
        const all = allStudies();
        const recent = all.slice(0, 25).map(h => ({
          line: h.line, style: h.style, date: (h.date || '').slice(0, 10),
          note: h.note || '',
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
            note: h.note || '',
            cap: Math.round((h.result && h.result.lineCapacity) || 0),
            effPct: Math.round(((h.result && h.result.lineEfficiency) || 0) * 100),
            bn: (h.result && h.result.bottleneckOps) || []
          }))
        };
      }
    } catch (e) {}
    return null;
  }

  async function callAiServer(provider, botId, history, ctx) {
    if (typeof api !== 'function') throw new Error('NOT_SETUP');
    const payload = {
      provider: provider || 'auto',
      lang: lang(),
      context: ctx,
      messages: history.map(m => ({ role: m.role, text: m.text }))
    };
    if (provider === 'crystal_brain' && botId) payload.botId = botId;
    const r = await api('chat', payload, 75000);
    if (!r.reply) throw new Error('Empty response from server');
    if (r.provider) lastMeta = r.provider + (r.model ? (' · ' + r.model) : '');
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
    const provider = getProvider();
    const botId = getBotId();

    try {
      const reply = await callAiServer(provider, botId, history, ctx);
      msgs.push({ role: 'model', text: reply });
    } catch (e) {
      let msg = e.message || 'Error';
      if (msg === 'RATE_LIMIT' || /429|quota|rate limit/i.test(msg)) msg = ct('rateLimit');
      else if (msg === 'NOT_SETUP' || /unknown action|invalid action|No AI API key|GROQ_API_KEY|CRYSTAL_BRAIN_PAT|not configured/i.test(msg)) msg = ct('notSetup');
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
    const provider = getProvider();
    const customBot = getBotId();
    const useCtx = getUseCtx();
    const provObj = PROVIDERS.find(p => p.id === provider) || PROVIDERS[0];
    const subText = lastMeta || (provider === 'auto' ? ct('subDefault') : provObj.label);

    const bodyHtml = showSettings ? `
      <div class="ai-set">
        <label>${ct('provLbl')}</label>
        <select id="aiProvSel">${PROVIDERS.map(p => `<option value="${p.id}" ${p.id === provider ? 'selected' : ''}>${escHtml(p.label)}</option>`).join('')}</select>
        <div class="muted" style="font-size:12px;margin-bottom:8px">${ct('provHelp')}</div>
        <label>${ct('botLbl')}</label>
        <input id="aiBotInp" type="text" inputmode="numeric" placeholder="${ct('botPh')}" value="${escHtml(customBot)}" autocomplete="off">
        <div class="row" style="margin-top:8px">
          <button onclick="TSChat.saveSettings()">${ct('saveSet')}</button>
          <button class="sec" onclick="TSChat.resetSettings()">${ct('resetSet')}</button>
        </div>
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
            <small class="muted">${escHtml(subText)}</small>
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
      const p = document.getElementById('aiProvSel');
      const b = document.getElementById('aiBotInp');
      if (p) setProvider(p.value);
      if (b) setBotId(b.value);
      lastMeta = '';
      showSettings = false;
      if (typeof toast === 'function') toast(ct('savedSet'));
      renderChat();
    },
    resetSettings: () => {
      setProvider('auto');
      setBotId('');
      lastMeta = '';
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
