/**
 * Drop-in Delete Study handler & cross-device sync (activeIds) for Code.gs.
 *
 * SETUP STEPS:
 * 1. In doPost(e) switch (req.action), add:
 *      case 'delete': return out(deleteStudy(auth(req), req));
 * 2. Replace list(user, req) with the version below (adds activeIds so all devices
 *    automatically purge deleted studies from their local cache on next sync).
 * 3. Add deleteStudy(user, req) below (deletes matching rows from both Studies & Reviews).
 * 4. Deploy -> Manage deployments -> Edit -> Version: New version -> Deploy.
 */

/** Permanently deletes one study from both Studies and Reviews sheets (owner or supervisor only). */
function deleteStudy(user, req) {
  if (user.role === 'production') throw new Error('Production view is read only');
  const id = String(req.studyId || '').trim();
  if (!id) throw new Error('Missing study');
  return withLock(function () {
    const sh = sheet('Studies');
    const n = sh.getLastRow() - 1;
    let deletedStudies = 0;
    if (n > 0) {
      const vals = sh.getRange(2, 1, n, COL.ieEmail + 1).getValues();
      for (let i = vals.length - 1; i >= 0; i--) {
        if (String(vals[i][COL.id]).trim() !== id) continue;
        const owner = String(vals[i][COL.ieEmail] || '').trim().toLowerCase();
        if (owner !== user.email && user.role !== 'supervisor') {
          throw new Error('This study belongs to another user');
        }
        sh.deleteRow(i + 2);
        deletedStudies++;
      }
    }
    const rsh = sheet('Reviews');
    const rn = rsh.getLastRow() - 1;
    let deletedReviews = 0;
    if (rn > 0) {
      const rids = rsh.getRange(2, 1, rn, 1).getValues();
      for (let j = rids.length - 1; j >= 0; j--) {
        if (String(rids[j][0]).trim() === id) {
          rsh.deleteRow(j + 2);
          deletedReviews++;
        }
      }
    }
    return { ok: true, id: id, deletedStudies: deletedStudies, deletedReviews: deletedReviews };
  });
}

/** Studies saved after req.since (milliseconds), all reviews, plus activeIds for cross-device delete sync. */
function list(user, req) {
  const since = Number(req.since) || 0, studies = [], activeIds = [], reviews = {}; let maxReceived = since;
  rowsOf('Studies').forEach(function (r) {
    const sid = String(r[COL.id] || '').trim();
    if (sid) activeIds.push(sid);
    const recv = Number(r[COL.receivedAt]) || 0;
    if (recv > maxReceived) maxReceived = recv;
    if (recv <= since) return;
    const owner = String(r[COL.ieEmail]).toLowerCase();
    if (!(OFFICERS_SEE_ALL || user.role === 'supervisor' || user.role === 'production' || owner === user.email)) return;
    try { const st = JSON.parse(r[COL.json]); st.ieEmail = owner; st.sent = true; studies.push(st); } catch (e) { /* skip a damaged row */ }
  });
  rowsOf('Reviews').forEach(function (r) { reviews[String(r[0])] = { status: String(r[1]), comment: String(r[2]), by: String(r[3]), at: String(r[4]) }; });
  return { ok: true, studies: studies, activeIds: activeIds, reviews: reviews, maxReceived: maxReceived };
}
