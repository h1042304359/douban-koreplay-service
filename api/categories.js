// GET /categories — tags available for /hot (from rexxar recent_hot).
'use strict';
const lib = require('./_lib');
const { fetchJson, parseQuery, sendJson, REF_REXXAR } = lib;

module.exports = async (req, res) => {
  const q = parseQuery(req);
  const kind = (q.type || q.kind || '').toLowerCase() === 'movie' ? 'movie' : 'tv';
  try {
    const data = await fetchJson('https://m.douban.com/rexxar/api/v2/subject/recent_hot/' + kind + '?start=0&limit=1', REF_REXXAR);
    const cats = [];
    const seen = new Set();
    const push = (name, type) => { if (name && !seen.has(name)) { seen.add(name); cats.push({ name, type: type || kind, category: name }); } };
    push('热门', kind); push('最新', kind); push('豆瓣高分', kind); push('冷门佳片', kind);
    if (kind === 'tv') { push('国产剧', 'tv'); push('欧美剧', 'tv'); push('日剧', 'tv'); push('韩剧', 'tv'); push('动画', 'tv'); push('纪录片', 'tv'); push('综艺', 'tv'); }
    if (data && data.category && data.category !== 'tv' && data.category !== 'movie') push(data.category, kind);
    sendJson(res, { code: 200, success: true, message: 'ok', total: cats.length, list: cats, items: cats, categories: cats, data: { list: cats, items: cats, total: cats.length } });
  } catch (e) {
    const cats = [{ name: '热门', type: kind, category: '热门' }, { name: '国产剧', type: 'tv', category: '国产剧' }];
    sendJson(res, { code: 200, success: true, message: 'upstream failed, static list', total: cats.length, list: cats, items: cats, categories: cats, data: { list: cats, items: cats, total: cats.length } });
  }
};
