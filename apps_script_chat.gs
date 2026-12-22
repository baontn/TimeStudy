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
 * NOTE: The target bot must have its "API" publish channel enabled in Crystal Brain,
 * and https://crystalbrain.crystalgroup.com.hk must be reachable from Google Apps Script.
 */

var CB_DEFAULT_BASE_URL = 'https://crystalbrain.crystalgroup.com.hk';
var CB_DEFAULT_BOT_ID = '7649747067320926208';
var CHAT_DAILY_LIMIT_PER_USER = 50;
var CB_POLL_MAX_ATTEMPTS = 30;
var CB_POLL_INTERVAL_MS = 1500;

function cbFetchJson_(url, pat, method, payloadObj) {
  var opts = {
    method: method || 'get',
    headers: {
      'Authorization': 'Bearer ' + pat
    },
    muteHttpExceptions: true
  };
  if (payloadObj !== undefined && payloadObj !== null) {
    opts.contentType = 'application/json';
    opts.payload = JSON.stringify(payloadObj);
  }
  var res = UrlFetchApp.fetch(url, opts);
  var httpCode = res.getResponseCode();
  var text = res.getContentText() || '{}';
  var json = {};
  try { json = JSON.parse(text); } catch (e) {}
  return { httpCode: httpCode, json: json, rawText: text };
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

  // Step 1: Start non-streaming chat via Coze OpenAPI v3
  var startRes;
  try {
    startRes = cbFetchJson_(baseUrl + '/v3/chat', pat, 'post', {
      bot_id: botId,
      user_id: String(who).slice(0, 128),
      stream: false,
      auto_save_history: true,
      additional_messages: additionalMessages
    });
  } catch (err) {
    return { ok: false, error: 'Could not reach Crystal Brain server: ' + err.message };
  }

  if (startRes.httpCode === 401) {
    return { ok: false, error: 'Crystal Brain authentication failed (HTTP 401). Check CRYSTAL_BRAIN_PAT in Script Properties.' };
  }
  if (startRes.httpCode === 429) {
    return { ok: false, error: '429 Crystal Brain rate limit reached. Please wait a few seconds and retry.' };
  }
  if (startRes.httpCode < 200 || startRes.httpCode >= 300) {
    var httpErr = (startRes.json && startRes.json.msg) ? startRes.json.msg : ('Crystal Brain HTTP ' + startRes.httpCode);
    return { ok: false, error: httpErr };
  }
  if (startRes.json.code !== 0 || !startRes.json.data) {
    var apiErr = (startRes.json && startRes.json.msg)
      ? (startRes.json.msg + ' (code ' + startRes.json.code + ')')
      : 'Crystal Brain rejected the chat request.';
    return { ok: false, error: apiErr };
  }

  var chatId = startRes.json.data.id;
  var convId = startRes.json.data.conversation_id;
  var status = startRes.json.data.status;
  var lastError = startRes.json.data.last_error;

  // Step 2: Poll until the chat completes
  var attempts = 0;
  while ((status === 'created' || status === 'in_progress') && attempts < CB_POLL_MAX_ATTEMPTS) {
    Utilities.sleep(CB_POLL_INTERVAL_MS);
    attempts++;
    var pollUrl = baseUrl + '/v3/chat/retrieve?conversation_id=' + encodeURIComponent(convId)
      + '&chat_id=' + encodeURIComponent(chatId);
    var pollRes = cbFetchJson_(pollUrl, pat, 'get');
    if (pollRes.httpCode >= 200 && pollRes.httpCode < 300 && pollRes.json.code === 0 && pollRes.json.data) {
      status = pollRes.json.data.status;
      lastError = pollRes.json.data.last_error;
    } else {
      var pollErr = (pollRes.json && pollRes.json.msg) ? pollRes.json.msg : ('Retrieve HTTP ' + pollRes.httpCode);
      return { ok: false, error: 'Crystal Brain status check failed: ' + pollErr };
    }
  }

  if (status === 'failed') {
    var failMsg = (lastError && lastError.msg) ? lastError.msg : 'Crystal Brain failed to generate a reply.';
    return { ok: false, error: failMsg };
  }
  if (status !== 'completed') {
    return { ok: false, error: 'Crystal Brain timed out or ended with status: ' + status };
  }

  // Step 3: Fetch generated answer messages
  var listUrl = baseUrl + '/v3/chat/message/list?conversation_id=' + encodeURIComponent(convId)
    + '&chat_id=' + encodeURIComponent(chatId);
  var listRes = cbFetchJson_(listUrl, pat, 'get');
  if (listRes.httpCode < 200 || listRes.httpCode >= 300 || listRes.json.code !== 0 || !Array.isArray(listRes.json.data)) {
    var listErr = (listRes.json && listRes.json.msg) ? listRes.json.msg : ('Message list HTTP ' + listRes.httpCode);
    return { ok: false, error: 'Failed to retrieve Crystal Brain reply: ' + listErr };
  }

  var answers = [];
  for (var k = 0; k < listRes.json.data.length; k++) {
    var item = listRes.json.data[k];
    if (item && item.role === 'assistant' && item.type === 'answer' && item.content) {
      answers.push(String(item.content));
    }
  }
  var reply = answers.join('\n\n').trim();
  if (!reply) {
    return { ok: false, error: 'Empty response from Crystal Brain.' };
  }

  cache.put(dayKey, String(used + 1), 21600); // 6h TTL (max for CacheService)
  return { ok: true, reply: reply, model: 'crystal-brain-2.0', botId: botId };
}
