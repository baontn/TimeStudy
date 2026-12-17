/**
 * Drop-in Gemini Free-Tier Chat handler for your Google Sheet's Apps Script (Code.gs).
 *
 * SETUP STEPS:
 * 1. Get a free API key at https://aistudio.google.com/apikey
 * 2. In Apps Script: Project Settings (gear icon) -> Script Properties -> Add script property:
 *      Property: GEMINI_API_KEY
 *      Value:    <your AIza... key>
 * 3. Paste handleChat_(body, user) below into Code.gs, and inside your doPost(e) action router
 *    (AFTER your existing email + PIN check) add:
 *      if (body.action === 'chat') return jsonOut(handleChat_(body, user));
 *    (replace jsonOut(...) with whatever helper your Code.gs uses to return JSON).
 * 4. Deploy -> Manage deployments -> Edit -> Version: New version -> Deploy.
 */

var CHAT_ALLOWED_MODELS = {
  'gemini-3.5-flash-lite': true,
  'gemini-3.8-flash': true,
  'gemini-4-hydrogen': true
};
var CHAT_DEFAULT_MODEL = 'gemini-3.5-flash-lite';
var CHAT_DAILY_LIMIT_PER_USER = 50;

function handleChat_(body, user) {
  var apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    return { ok: false, error: 'GEMINI_API_KEY is not set in Script Properties.' };
  }

  // Simple per-user daily quota guard (uses Apps Script CacheService, 24h window)
  var who = (user && user.email) || body.email || 'anon';
  var dayKey = 'chat_cnt_' + who + '_' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd');
  var cache = CacheService.getScriptCache();
  var used = Number(cache.get(dayKey) || 0);
  if (used >= CHAT_DAILY_LIMIT_PER_USER) {
    return { ok: false, error: 'Daily chat limit (' + CHAT_DAILY_LIMIT_PER_USER + ') reached. Try again tomorrow.' };
  }

  var model = CHAT_ALLOWED_MODELS[body.model] ? body.model : CHAT_DEFAULT_MODEL;
  var lang = body.lang === 'vi' ? 'Vietnamese' : 'English';
  var sysText = 'You are an Industrial Engineering (IE) and Garment Manufacturing Time Study assistant inside the TimeStudy app. '
    + 'Reply concisely, practically, and clearly in ' + lang + ' (match the user\'s language if they write in another language). '
    + 'Focus on actionable line-balancing advice, bottleneck removal, SAM/efficiency analysis, and time study quality. '
    + 'Use bullet points and concrete numbers when data is provided.';
  if (body.context) {
    sysText += '\n\nCurrent app screen context (JSON, operator names anonymized):\n' + JSON.stringify(body.context);
  }

  var rawMsgs = Array.isArray(body.messages) ? body.messages.slice(-10) : [];
  if (!rawMsgs.length) {
    return { ok: false, error: 'No message provided.' };
  }

  var payload = {
    systemInstruction: { parts: [{ text: sysText }] },
    contents: rawMsgs.map(function (m) {
      return {
        role: m.role === 'user' ? 'user' : 'model',
        parts: [{ text: String(m.text || '').slice(0, 4000) }]
      };
    }),
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 1024
    }
  };

  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': apiKey },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  var code = res.getResponseCode();
  var data = {};
  try { data = JSON.parse(res.getContentText() || '{}'); } catch (e) {}

  if (code === 429) {
    return { ok: false, error: '429 Free-tier rate limit reached. Please wait a few seconds and retry.' };
  }
  if (code < 200 || code >= 300) {
    var errMsg = (data.error && data.error.message) ? data.error.message : ('Gemini HTTP ' + code);
    return { ok: false, error: errMsg };
  }

  var parts = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
  var reply = parts ? parts.map(function (p) { return p.text || ''; }).join('') : '';
  if (!reply) {
    return { ok: false, error: 'Empty response from Gemini.' };
  }

  cache.put(dayKey, String(used + 1), 21600); // 6h TTL (max for CacheService)
  return { ok: true, reply: reply, model: model };
}
