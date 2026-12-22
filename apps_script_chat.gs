/**
 * Drop-in Crystal Brain 2.0 (Coze OpenAPI v3) Chat handler for your Google Sheet's Apps Script (Code.gs).
 *
 * SETUP STEPS:
 * 1. In Crystal Brain (https://crystalbrain.crystalgroup.com.hk/explore/store):
 *    Click your profile (bottom-left) -> API Authorization -> Personal Access Tokens -> Add token.
 * 2. In Apps Script: Project Settings (gear icon) -> Script Properties -> Add script properties:
 *      Property: CRYSTAL_BRAIN_PAT
 *      Value:    <your Personal Access Token>
 *
 *      (Optional) Property: CRYSTAL_BRAIN_BOT_ID
 *      Value:    7649747067320926208   (defaults to Crystal Brain 2.0 if omitted)
 *
 *      (Optional) Property: CRYSTAL_BRAIN_BASE_URL
 *      Value:    https://crystalbrain.crystalgroup.com.hk
 *
 * 3. Paste handleChat_(body, user) and its helpers below into Code.gs, and inside your doPost(e)
 *    action router (AFTER your existing email + PIN check) add:
 *      if (body.action === 'chat') return jsonOut(handleChat_(body, user));
 *    (replace jsonOut(...) with whatever helper your Code.gs uses to return JSON).
 * 4. Deploy -> Manage deployments -> Edit -> Version: New version -> Deploy.
 *
 * NOTE: Uses Coze OpenAPI v3 single-request SSE streaming (stream: true) so no separate
 * /v3/chat/retrieve polling call is needed.
 */

var CB_DEFAULT_BASE_URL = 'https://crystalbrain.crystalgroup.com.hk';
var CB_DEFAULT_BOT_ID = '7649747067320926208';
var CHAT_DAILY_LIMIT_PER_USER = 50;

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

function handleChat_(body, user) {
  var props = PropertiesService.getScriptProperties();
  var pat = String(props.getProperty('CRYSTAL_BRAIN_PAT') || '').trim();
  if (!pat) {
    return { ok: false, error: 'CRYSTAL_BRAIN_PAT is not set in Script Properties.' };
  }

  var baseUrl = String(props.getProperty('CRYSTAL_BRAIN_BASE_URL') || CB_DEFAULT_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  var defaultBotId = String(props.getProperty('CRYSTAL_BRAIN_BOT_ID') || CB_DEFAULT_BOT_ID).trim();
  var reqBotId = body && body.botId ? String(body.botId).trim() : '';
  var botId = /^\d+$/.test(reqBotId) ? reqBotId : defaultBotId;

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
    + 'Use bullet points and concrete numbers when data is provided.';
  if (body && body.context) {
    sysText += '\n\nCurrent app screen context (JSON, operator names anonymized):\n' + JSON.stringify(body.context);
  }

  // Coze OpenAPI v3 additional_messages accepts role "user" (question) and "assistant" (answer).
  // Attach IE instructions + current anonymized screen context to the latest user message.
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

  // Call Coze OpenAPI v3 with stream: true so the full SSE answer returns in a single HTTP response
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
    return { ok: false, error: 'Could not reach Crystal Brain server: ' + err.message };
  }

  var httpCode = res.getResponseCode();
  var rawText = res.getContentText() || '';

  if (httpCode === 401) {
    return { ok: false, error: 'Crystal Brain authentication failed (HTTP 401). Check CRYSTAL_BRAIN_PAT in Script Properties.' };
  }
  if (httpCode === 429) {
    return { ok: false, error: '429 Crystal Brain rate limit reached. Please wait a few seconds and retry.' };
  }
  if (httpCode < 200 || httpCode >= 300) {
    var errJson = {};
    try { errJson = JSON.parse(rawText); } catch (e) {}
    var httpErr = errJson.msg || ('Crystal Brain HTTP ' + httpCode);
    return { ok: false, error: httpErr };
  }

  // If the server returned a plain JSON object instead of SSE (e.g. Coze error payload)
  var trimmed = rawText.trim();
  if (trimmed.charAt(0) === '{') {
    var jsonResp = {};
    try { jsonResp = JSON.parse(trimmed); } catch (e) {}
    if (jsonResp.code && jsonResp.code !== 0) {
      return { ok: false, error: (jsonResp.msg || 'Crystal Brain error') + ' (code ' + jsonResp.code + ')' };
    }
  }

  var parsed = cbParseSse_(rawText);
  if (parsed.error && !parsed.reply) {
    return { ok: false, error: parsed.error };
  }
  if (!parsed.reply) {
    return { ok: false, error: 'Empty response from Crystal Brain. Raw snippet: ' + trimmed.slice(0, 200) };
  }

  cache.put(dayKey, String(used + 1), 21600); // 6h TTL (max for CacheService)
  return { ok: true, reply: parsed.reply, model: 'crystal-brain-2.0', botId: botId };
}
