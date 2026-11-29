// GET /reviews?id=123 — long reviews (长评).
// Upstream: m.douban.com rexxar subject/{id}/reviews?count=&start=
// Response adds the reference (douban-review) shape: ok, channel, id,
// type, totalText, hasMore on top; items carry the reference rating
// object {value, text, count, countText, starCount, max:5} and camelCase
// keys (createTime, usefulCount, ...) alongside the existing keys.
'use strict';
const lib = require('./_lib');
const { fetchJson, parseQuery, clampLimit, toInt, listResponse, sendJson, refRating, REF_REXXAR } = lib;

function normalizeReview(r) {
  if (!r || typeof r !== 'object') return null;
  const author = r.author || r.user || {};
  const rating = refRating(r.rating);
  const content = r.content || r.abstract || '';
  const createTime = r.create_time || '';
  const loc = (author.loc && author.loc.name) || '';
  return {
    id: String(r.id || ''),
    title: r.title || '',
    content, comment: content,
    abstract: r.abstract || '',
    author: { name: author.name || '', avatar: author.avatar || '', url: author.url || '', location: loc },
    user: { name: author.name || '', avatar: author.avatar || '', id: String(author.id || ''), url: author.url || '', location: loc },
    rating, score: rating.value,
    create_time: createTime, createTime,
    date: createTime ? createTime.slice(0, 10) : '',
    usefulCount: r.useful_count || 0,
    commentsCount: r.comments_count || 0,
    resharesCount: r.reshares_count || 0,
    readCount: 0,
    photos: Array.isArray(r.photos) ? r.photos : [],
    subject: r.subject ? { id: String(r.subject.id || ''), title: r.subject.title || '' } : null,
    url: r.url || '',
  };
}

module.exports = async (req, res) => {
  const q = parseQuery(req);
  const id = q.id || q.subject_id || q.douban_id;
  const start = toInt(q.start, 0);
  const limit = clampLimit(q.count || q.limit, 20, 100);
  if (!id) { sendJson(res, { ok: false, error: 'missing id', code: 400, success: false, message: 'missing id', list: [], items: [], subjects: [], data: { list: [], items: [], total: 0 }, total: 0 }); return; }
  try {
    const data = await fetchJson('https://m.douban.com/rexxar/api/v2/subject/' + encodeURIComponent(id) + '/reviews?count=' + limit + '&start=' + start, REF_REXXAR);
    const items = (data.reviews || []).map(normalizeReview).filter(Boolean);
    const type = (data.reviews && data.reviews[0] && data.reviews[0].subject && data.reviews[0].subject.type) || '';
    const extra = { reviews: items, interests: items, id };
    if (type) extra.type = type;
    sendJson(res, listResponse(items, { start, limit, total: data.total !== undefined ? data.total : items.length, channel: 'rexxar', extra }));
  } catch (e) {
    sendJson(res, listResponse([], { start, limit, total: 0, message: 'upstream failed: ' + (e && e.message ? e.message : 'unknown'), channel: 'rexxar', extra: { reviews: [], interests: [], id } }));
  }
};
