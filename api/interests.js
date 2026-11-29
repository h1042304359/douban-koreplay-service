// GET /interests?id=123 — short reviews (短评).
// Upstream: m.douban.com rexxar subject/{id}/interests?count=&start=
// Response adds the reference (douban-review) shape: ok, channel, id,
// order:"hot", totalText, hasMore on top; items carry the reference
// rating object {value, text, count, countText, starCount, max:5} and
// camelCase keys (createTime, voteCount, ipLocation, ...) alongside the
// existing keys. (Upstream interests carry no subject type, so unlike
// the reference we cannot include a top-level type here.)
'use strict';
const lib = require('./_lib');
const { fetchJson, parseQuery, clampLimit, toInt, listResponse, sendJson, refRating, REF_REXXAR } = lib;

function normalizeInterest(r) {
  if (!r || typeof r !== 'object') return null;
  const user = r.user || {};
  const rating = refRating(r.rating);
  const content = r.comment || r.content || '';
  const createTime = r.create_time || '';
  const loc = (user.loc && user.loc.name) || '';
  return {
    id: String(r.id || ''),
    content, comment: content,
    author: { name: user.name || '', avatar: user.avatar || '', url: user.url || '', location: loc },
    user: { name: user.name || '', avatar: user.avatar || '', id: String(user.id || ''), url: user.url || '', location: loc },
    rating, score: rating.value,
    create_time: createTime, createTime,
    date: createTime ? createTime.slice(0, 10) : '',
    title: r.title || '',
    voteCount: r.vote_count || 0,
    status: r.status || '',
    ipLocation: r.ip_location || '',
    url: r.sharing_url || '',
  };
}

module.exports = async (req, res) => {
  const q = parseQuery(req);
  const id = q.id || q.subject_id || q.douban_id;
  const start = toInt(q.start, 0);
  const limit = clampLimit(q.count || q.limit, 20, 100);
  if (!id) { sendJson(res, { ok: false, error: 'missing id', code: 400, success: false, message: 'missing id', list: [], items: [], subjects: [], data: { list: [], items: [], total: 0 }, total: 0 }); return; }
  try {
    const data = await fetchJson('https://m.douban.com/rexxar/api/v2/subject/' + encodeURIComponent(id) + '/interests?count=' + limit + '&start=' + start, REF_REXXAR);
    const items = (data.interests || []).map(normalizeInterest).filter(Boolean);
    sendJson(res, listResponse(items, { start, limit, total: data.total !== undefined ? data.total : items.length, channel: 'rexxar', extra: { reviews: items, interests: items, id, order: 'hot' } }));
  } catch (e) {
    sendJson(res, listResponse([], { start, limit, total: 0, message: 'upstream failed: ' + (e && e.message ? e.message : 'unknown'), channel: 'rexxar', extra: { reviews: [], interests: [], id, order: 'hot' } }));
  }
};
