/**
 * Drop-in Multi-Provider Free AI Chat handler for your Google Sheet's Apps Script (Code.gs).
 * Supports Groq (primary) -> Cerebras -> OpenRouter automatic fallback, plus optional Crystal Brain 2.0.
 *
 * SETUP STEPS (No credit card required):
 * 1. Get a free API key from at least ONE provider:
 *      - Groq (Recommended, fastest):   https://console.groq.com/keys
 *      - Cerebras (High daily volume):  https://cloud.cerebras.ai
 *      - OpenRouter (Many :free models): https://openrouter.ai/keys
 * 2. In Apps Script: Project Settings (gear icon) -> Script Properties -> Add one or more:
 *      Property: GROQ_API_KEY        Value: gsk_...
 *      Property: CEREBRAS_API_KEY    Value: csk-...       (optional backup)
 *      Property: OPENROUTER_API_KEY  Value: sk-or-v1-...  (optional backup)
 *
 *    Optional overrides:
 *      GROQ_MODEL            (default: llama-3.3-70b-versatile)
 *      CEREBRAS_MODEL        (default: llama-3.3-70b)
 *      OPENROUTER_MODEL      (default: meta-llama/llama-3.3-70b-instruct:free)
 *      AI_PROVIDER           (default: auto -> tries groq, cerebras, openrouter)
 *
 *    Optional Crystal Brain 2.0 (once IT authorizes a Bot ID):
 *      CRYSTAL_BRAIN_PAT, CRYSTAL_BRAIN_BOT_ID, CRYSTAL_BRAIN_BASE_URL
 *
 * 3. Paste all functions below into Code.gs, and inside your doPost(e) action router
 *    (AFTER your existing email + PIN check) add:
 *      case 'chat': return out(handleChat_(req, auth(req)));
 * 4. Deploy -> Manage deployments -> Edit -> Version: New version -> Deploy.
 */

var CHAT_DAILY_LIMIT_PER_USER = 50;
var CB_DEFAULT_BASE_URL = 'https://crystalbrain.crystalgroup.com.hk';
var CB_DEFAULT_BOT_ID = '7649747067320926208';

function getOpenAiProviderConfigs_(props) {
  return {
    groq: {
      id: 'groq',
      label: 'Groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      apiKey: String(props.getProperty('GROQ_API_KEY') || '').trim(),
      model: String(props.getProperty('GROQ_MODEL') || 'llama-3.3-70b-versatile').trim(),
      extraHeaders: {}
    },
    cerebras: {
      id: 'cerebras',
      label: 'Cerebras',
      url: 'https://api.cerebras.ai/v1/chat/completions',
      apiKey: String(props.getProperty('CEREBRAS_API_KEY') || '').trim(),
      model: String(props.getProperty('CEREBRAS_MODEL') || 'llama-3.3-70b').trim(),
      extraHeaders: {}
    },
    openrouter: {
      id: 'openrouter',
      label: 'OpenRouter',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: String(props.getProperty('OPENROUTER_API_KEY') || '').trim(),
      model: String(props.getProperty('OPENROUTER_MODEL') || 'meta-llama/llama-3.3-70b-instruct:free').trim(),
      extraHeaders: {
        'HTTP-Referer': 'https://baontn.github.io/TimeStudy/',
        'X-Title': 'TimeStudy IE Assistant'
      }
    }
  };
}

function callOpenAiCompat_(cfg, sysText, rawMsgs) {
  var messages = [{ role: 'system', content: sysText }];
  for (var i = 0; i < rawMsgs.length; i++) {
    var m = rawMsgs[i] || {};
    messages.push({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: String(m.text || '').slice(0, 4000)
    });
  }

  var headers = { 'Authorization': 'Bearer ' + cfg.apiKey };
  for (var h in cfg.extraHeaders) {
    if (cfg.extraHeaders.hasOwnProperty(h)) headers[h] = cfg.extraHeaders[h];
  }

  var res;
  try {
    res = UrlFetchApp.fetch(cfg.url, {
      method: 'post',
      contentType: 'application/json',
      headers: headers,
      payload: JSON.stringify({
        model: cfg.model,
        messages: messages,
        temperature: 0.4,
        max_tokens: 1024
      }),
      muteHttpExceptions: true
    });
  } catch (err) {
    return { ok: false, retryable: true, error: cfg.label + ' network error: ' + err.message };
  }

  var code = res.getResponseCode();
  var text = res.getContentText() || '{}';
  var data = {};
  try { data = JSON.parse(text); } catch (e) {}

  if (code === 429) {
    return { ok: false, retryable: true, error: '429 ' + cfg.label + ' rate limit reached.' };
  }
  if (code >= 500) {
    return { ok: false, retryable: true, error: cfg.label + ' server error (HTTP ' + code + ').' };
  }
  if (code < 200 || code >= 300) {
    var errMsg = (data.error && data.error.message) ? data.error.message : (cfg.label + ' HTTP ' + code);
    return { ok: false, retryable: false, error: errMsg };
  }

  var choice = data.choices && data.choices[0];
  var reply = choice && choice.message && choice.message.content ? String(choice.message.content).trim() : '';
  if (!reply) {
    return { ok: false, retryable: true, error: 'Empty response from ' + cfg.label + '.' };
  }

  return { ok: true, reply: reply, provider: cfg.label, model: cfg.model };
}

function cbParseSse_(rawText) {
  var lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  var curEvent = '';
  var curDataLines = [];
  var completedAnswers = [];
  var deltaParts = [];
  var streamError = '';

  function flushEvent_() {
    if (!curDataLines.length) {
      curEvent = '';
      return;
    }
    var dataStr = curDataLines.join('\n').trim();
    var ev = curEvent.trim();
    curEvent = '';
    curDataLines = [];

    if (!dataStr || dataStr === '[DONE]' || dataStr === '"[DONE]"') return;
    var obj = null;
    try { obj = JSON.parse(dataStr); } catch (e) { return; }
    if (!obj || typeof obj !== 'object') return;

    if (ev === 'error') {
      streamError = obj.msg || obj.message || ('Error code ' + obj.code);
      return;
    }
    if (ev === 'conversation.chat.failed') {
      streamError = (obj.last_error && obj.last_error.msg) || obj.msg || 'Crystal Brain failed to generate a reply.';
      return;
    }
    if (ev === 'conversation.message.completed') {
      if (obj.role === 'assistant' && obj.type === 'answer' && obj.content) {
        completedAnswers.push(String(obj.content));
      }
      return;
    }
    if (ev === 'conversation.message.delta') {
      if (obj.role === 'assistant' && obj.type === 'answer' && obj.content) {
        deltaParts.push(String(obj.content));
      }
      return;
    }
  }

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (line === '') {
      flushEvent_();
    } else if (line.indexOf('event:') === 0) {
      curEvent = line.slice(6).trim();
    } else if (line.indexOf('data:') === 0) {
      curDataLines.push(line.slice(5).trim());
    }
  }
  flushEvent_();

  var reply = completedAnswers.length
    ? completedAnswers.join('\n\n').trim()
    : deltaParts.join('').trim();

  return { reply: reply, error: streamError };
}

function callCrystalBrain_(props, body, who, sysText, rawMsgs) {
  var pat = String(props.getProperty('CRYSTAL_BRAIN_PAT') || '').trim();
  if (!pat) {
    return { ok: false, retryable: false, error: 'CRYSTAL_BRAIN_PAT is not set in Script Properties.' };
  }
  var baseUrl = String(props.getProperty('CRYSTAL_BRAIN_BASE_URL') || CB_DEFAULT_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  var defaultBotId = String(props.getProperty('CRYSTAL_BRAIN_BOT_ID') || CB_DEFAULT_BOT_ID).trim();
  var reqBotId = body && body.botId ? String(body.botId).trim() : '';
  var botId = /^\d+$/.test(reqBotId) ? reqBotId : defaultBotId;

  var lastUserIdx = -1;
  for (var i = rawMsgs.length - 1; i >= 0; i--) {
    if (rawMsgs[i] && rawMsgs[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }

  var additionalMessages = [];
  for (var j = 0; j < rawMsgs.length; j++) {
    var m = rawMsgs[j] || {};
    var isUser = m.role === 'user';
    var content = String(m.text || '').slice(0, 4000);
    if (j === lastUserIdx) {
      content = '[TimeStudy Assistant Instructions & Context]\n' + sysText + '\n\n[User Question]\n' + content;
    }
    additionalMessages.push({
      role: isUser ? 'user' : 'assistant',
      type: isUser ? 'question' : 'answer',
      content: content,
      content_type: 'text'
    });
  }

  var res;
  try {
    res = UrlFetchApp.fetch(baseUrl + '/v3/chat', {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'Authorization': 'Bearer ' + pat,
        'Accept': 'text/event-stream'
      },
      payload: JSON.stringify({
        bot_id: botId,
        user_id: String(who).slice(0, 128),
        stream: true,
        auto_save_history: true,
        additional_messages: additionalMessages
      }),
      muteHttpExceptions: true
    });
  } catch (err) {
    return { ok: false, retryable: true, error: 'Could not reach Crystal Brain server: ' + err.message };
  }

  var httpCode = res.getResponseCode();
  var rawText = res.getContentText() || '';
  if (httpCode < 200 || httpCode >= 300) {
    var errJson = {};
    try { errJson = JSON.parse(rawText); } catch (e) {}
    return { ok: false, retryable: httpCode === 429 || httpCode >= 500, error: errJson.msg || ('Crystal Brain HTTP ' + httpCode) };
  }

  var trimmed = rawText.trim();
  if (trimmed.charAt(0) === '{') {
    var jsonResp = {};
    try { jsonResp = JSON.parse(trimmed); } catch (e) {}
    if (jsonResp.code && jsonResp.code !== 0) {
      return { ok: false, retryable: false, error: (jsonResp.msg || 'Crystal Brain error') + ' (code ' + jsonResp.code + ')' };
    }
  }

  var parsed = cbParseSse_(rawText);
  if (parsed.error && !parsed.reply) {
    return { ok: false, retryable: false, error: parsed.error };
  }
  if (!parsed.reply) {
    return { ok: false, retryable: true, error: 'Empty response from Crystal Brain.' };
  }
  return { ok: true, reply: parsed.reply, provider: 'Crystal Brain 2.0', model: 'bot:' + botId };
}

function handleChat_(body, user) {
  var props = PropertiesService.getScriptProperties();

  // Simple per-user daily quota guard (uses Apps Script CacheService)
  var who = (user && user.email) || (body && body.email) || 'anon';
  var dayKey = 'chat_cnt_' + who + '_' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd');
  var cache = CacheService.getScriptCache();
  var used = Number(cache.get(dayKey) || 0);
  if (used >= CHAT_DAILY_LIMIT_PER_USER) {
    return { ok: false, error: 'Daily chat limit (' + CHAT_DAILY_LIMIT_PER_USER + ') reached. Try again tomorrow.' };
  }

  var rawMsgs = (body && Array.isArray(body.messages)) ? body.messages.slice(-10) : [];
  if (!rawMsgs.length) {
    return { ok: false, error: 'No message provided.' };
  }

  var lang = (body && body.lang === 'vi') ? 'Vietnamese' : 'English';
  var sysText = 'You are an Industrial Engineering (IE) and Garment Manufacturing Time Study assistant inside the TimeStudy app. '
    + 'Reply concisely, practically, and clearly in ' + lang + ' (match the user\'s language if they write in another language). '
    + 'Focus on actionable line-balancing advice, bottleneck removal, SAM/efficiency analysis, and time study quality. '
    + 'Use bullet points, concrete numbers, and refer to operators by name when data is provided.';
  if (body && body.context) {
    sysText += '\n\nCurrent app screen context (JSON):\n' + JSON.stringify(body.context);
  }

  var requested = String((body && body.provider) || props.getProperty('AI_PROVIDER') || 'auto').trim().toLowerCase();
  var providers = getOpenAiProviderConfigs_(props);

  // Explicit Crystal Brain 2.0 mode
  if (requested === 'crystal_brain') {
    var cbRes = callCrystalBrain_(props, body, who, sysText, rawMsgs);
    if (!cbRes.ok) return { ok: false, error: cbRes.error };
    cache.put(dayKey, String(used + 1), 21600);
    return { ok: true, reply: cbRes.reply, provider: cbRes.provider, model: cbRes.model };
  }

  // Build ordered provider chain (Groq -> Cerebras -> OpenRouter)
  var order = (requested === 'groq' || requested === 'cerebras' || requested === 'openrouter')
    ? [requested]
    : ['groq', 'cerebras', 'openrouter'];

  var configured = [];
  for (var i = 0; i < order.length; i++) {
    var cfg = providers[order[i]];
    if (cfg && cfg.apiKey) configured.push(cfg);
  }

  if (!configured.length) {
    return {
      ok: false,
      error: 'No AI API key configured. Add GROQ_API_KEY (or CEREBRAS_API_KEY / OPENROUTER_API_KEY) in Apps Script Project Settings -> Script Properties.'
    };
  }

  var errors = [];
  for (var p = 0; p < configured.length; p++) {
    var attempt = callOpenAiCompat_(configured[p], sysText, rawMsgs);
    if (attempt.ok) {
      cache.put(dayKey, String(used + 1), 21600); // 6h TTL (max for CacheService)
      return { ok: true, reply: attempt.reply, provider: attempt.provider, model: attempt.model };
    }
    errors.push(attempt.error);
    // Continue to next provider in auto mode
    if (order.length === 1) break;
  }

  return { ok: false, error: errors.join(' | ') };
}
