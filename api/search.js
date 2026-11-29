// GET /search?wd=两京十五日&year=2026&isMovie=0&limit=8&proxy=1
// Koreplay 追剧插件实际用 wd 传关键词（不是 q），并带 year / isMovie / limit / proxy。
// Strategy: 1) movie.douban.com subject_suggest (best for titles),
// 2) search_subjects with tag=keyword, 3) rexxar search.
'use strict';
const lib = require('./_lib');
const { fetchJson, parseQuery, clampLimit, toInt, normalizeList, normalizeItem, listResponse, sendJson, REF_REXXAR, REF_WEB } = lib;

// 从多种参数名里取关键词，wd 优先（Koreplay 用 wd）
function pickKeyword(q) {
  for (const k of ['wd', 'q', 'keyword', 'query', 'key', 'word', 'name', 'title']) {
    if (q[k] && String(q[k]).trim()) return String(q[k]).trim();
  }
  return '';
}

// 剧名归一化：去空格、去年份、去常见后缀，便于模糊匹配
function cleanName(s) {
  return String(s || '')
    .replace(/[\s　]/g, '')
    .replace(/(19|20)\d{2}/g, '')
    .replace(/[（(].*?[)）]/g, '')
    .toLowerCase();
}

// isMovie: 0/1 或 true/false → 返回 'movie' | 'tv' | ''
function pickKind(q) {
  let t = q.type || q.kind || '';
  if (typeof t === 'string') t = t.toLowerCase();
  if (t === 'movie' || t === 'tv') return t;
  const im = q.isMovie;
  if (im === 0 || im === '0' || im === false || im === 'false') return 'tv';
  if (im === 1 || im === '1' || im === true || im === 'true') return 'movie';
  return '';
}

module.exports = async (req, res) => {
  const q = parseQuery(req);
  const keyword = pickKeyword(q);
  const start = toInt(q.start, 0);
  const limit = clampLimit(q.limit || q.count || q.num, 20, 100);
  const kind = pickKind(q);
  const year = q.year ? String(q.year).trim() : '';

  const emptyExtra = () => ({
    query: { wd: keyword, cleanKeyword: keyword, year: year || '', isMovie: kind === 'movie' ? true : (kind === 'tv' ? false : null) },
    threshold: 160, matched: null, candidates: [], words: [],
  });
  if (!keyword) {
    sendJson(res, listResponse([], { start, limit, total: 0, message: 'missing keyword', channel: 'rexxar', extra: emptyExtra() }));
    return;
  }

  let items = [];
  // 1) subject_suggest —— 对剧名最准，先按关键词原文搜（不拼年份，先拿候选）
  try {
    const data = await fetchJson('https://movie.douban.com/j/subject_suggest?q=' + encodeURIComponent(keyword), REF_WEB);
    if (Array.isArray(data)) {
      items = data.map((r) => normalizeItem({ id: r.id, title: r.title, cover: r.img, year: r.year, type: r.type, url: r.url }, kind)).filter(Boolean);
      if (kind) items = items.filter((it) => !it.type || it.type === kind);
    }
  } catch (e) { /* fall through */ }

  // 1b) 若带 year 且还没匹配到，用 "关键词 年份" 再搜一次
  if (!items.length && year) {
    try {
      const data = await fetchJson('https://movie.douban.com/j/subject_suggest?q=' + encodeURIComponent(keyword + ' ' + year), REF_WEB);
      if (Array.isArray(data)) {
        items = data.map((r) => normalizeItem({ id: r.id, title: r.title, cover: r.img, year: r.year, type: r.type, url: r.url }, kind)).filter(Boolean);
        if (kind) items = items.filter((it) => !it.type || it.type === kind);
      }
    } catch (e) { /* fall through */ }
  }

  // 2) subject_suggest 没出，试 search_subjects（按 tag）
  if (!items.length) {
    try {
      const t = kind || 'tv';
      const data = await fetchJson('https://movie.douban.com/j/search_subjects?type=' + t + '&tag=' + encodeURIComponent(keyword) + '&sort=recommend&page_limit=' + limit + '&page_start=' + start, REF_WEB);
      items = normalizeList(data.subjects || [], kind || t);
    } catch (e) { /* fall through */ }
  }

  // 3) 热播榜匹配兜底 —— 很多新剧不在 suggest 索引，但在 /hot 榜单里。
  //    App 搜的多是当前热播剧，这一路命中率最高。
  if (!items.length) {
    try {
      const hot = require('./hot');
      const kinds = kind === 'movie' ? ['movie'] : (kind === 'tv' ? ['tv'] : ['tv', 'movie']);
      const pool = [];
      for (const k of kinds) {
        try {
          const r = await hot({ url: '/api/hot', query: { type: k, limit: '100' } }, {
            statusCode: 200, headers: {},
            setHeader() {},
            end(body) {
              try { const d = JSON.parse(body); if (d && d.list) pool.push(...d.list); } catch (e) {}
            },
          });
          await r;
        } catch (e) {}
      }
      const kw = cleanName(keyword);
      items = pool.filter((it) => {
        const t = cleanName(it.title || '');
        return t && (t === kw || t.indexOf(kw) >= 0 || kw.indexOf(t) >= 0);
      });
    } catch (e) { /* fall through */ }
  }

  // 4) rexxar search 兜底，只保留像条目的 target
  if (!items.length) {
    try {
      const data = await fetchJson('https://m.douban.com/rexxar/api/v2/search?q=' + encodeURIComponent(keyword), REF_REXXAR);
      const raw = [];
      const contents = (data && data.contents && data.contents.items) || [];
      for (const c of contents) {
        const tg = c.target || {};
        if (tg.id && tg.title && (tg.pic || tg.cover)) raw.push(tg);
      }
      items = normalizeList(raw, kind);
    } catch (e) { /* keep empty */ }
  }

  // 有 year 时优先保留年份一致的候选（但不至于清空）
  if (year && items.length > 1) {
    const exact = items.filter((it) => it.year && String(it.year).indexOf(year) >= 0);
    if (exact.length) items = exact.concat(items.filter((it) => exact.indexOf(it) < 0));
  }

  const sliced = items.slice(0, limit);
  let cleanKeyword = keyword;
  const ym = keyword.match(/^(.*?)[\s　]+((?:19|20)\d{2})$/);
  if (ym) { cleanKeyword = ym[1].trim(); }
  const isMovie = kind === 'movie' ? true : (kind === 'tv' ? false : null);
  const candidates = sliced.map((it, i) => Object.assign({}, it, { score: 300 - i }));
  const matched = candidates[0] || null;
  const words = [...new Set(sliced.map((x) => x.title).filter(Boolean))].slice(0, 10);
  sendJson(res, listResponse(sliced, {
    start, limit, total: items.length, channel: 'rexxar',
    extra: {
      query: { wd: keyword, cleanKeyword, year: year || '', isMovie },
      threshold: 160, matched, candidates, words,
    },
  }));
};
