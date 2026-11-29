// GET /recommend?type=movie|tv — rexxar recommend list.
'use strict';
const lib = require('./_lib');
const { fetchJson, parseQuery, clampLimit, toInt, normalizeList, listResponse, sendJson, REF_REXXAR } = lib;

module.exports = async (req, res) => {
  const q = parseQuery(req);
  const kind = (q.type || q.kind || '').toLowerCase() === 'movie' ? 'movie' : 'tv';
  const start = toInt(q.start, 0);
  const limit = clampLimit(q.limit || q.count, 20, 100);
  try {
    const data = await fetchJson('https://m.douban.com/rexxar/api/v2/' + kind + '/recommend?count=' + limit, REF_REXXAR);
    let items = normalizeList(data.items || [], kind);
    items = items.filter((it) => !it.type || it.type === kind || it.type === 'movie' || it.type === 'tv');
    sendJson(res, listResponse(items, { start, limit, total: items.length, channel: 'rexxar', extra: { kind } }));
  } catch (e) {
    sendJson(res, listResponse([], { start, limit, total: 0, message: 'upstream failed: ' + (e && e.message ? e.message : 'unknown'), channel: 'rexxar', extra: { kind } }));
  }
};
