/**
 * Role "production" for Code.gs (view-only users of the Production team).
 *
 * 1. In the Users sheet, type  production  in the Role column for each production account.
 * 2. Paste normRole_() and guardRole_() anywhere in Code.gs.
 * 3. In your login action, return the normalised role to the app:
 *        user.role = normRole_(row.role);          // 'officer' | 'supervisor' | 'production'
 * 4. In doPost(e), right AFTER your email + PIN check and BEFORE the action router, add:
 *        var denied = guardRole_(user, body.action);  if (denied) return jsonOut(denied);
 *    (replace jsonOut(...) with whatever helper you use to return JSON.)
 *
 * Production may only READ: login, list/pull studies, reviews, chat. Everything that
 * writes (save/push study, delete, review, user admin) is refused on the server,
 * so the app cannot be bypassed by calling the web app directly.
 */
function normRole_(v) {
  v = String(v || '').trim().toLowerCase();
  if (v === 'supervisor' || v === 'production') return v;
  return 'officer';                               // anything else keeps today's behaviour
}

// Add the names of every read-only action your doPost() has. Anything NOT listed is blocked for production.
var PRODUCTION_ALLOWED_ = ['login', 'master', 'pull', 'team', 'list', 'get', 'studies', 'reviews', 'chat'];

function guardRole_(user, action) {
  if (!user || normRole_(user.role) !== 'production') return null;
  if (PRODUCTION_ALLOWED_.indexOf(String(action || '')) >= 0) return null;
  return { ok: false, error: 'Production accounts are view-only.' };
}
