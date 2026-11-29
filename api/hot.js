// GET /hot  (also /hot/movie, /hot/tv, /api/douban/movie/hot, /api/douban/tv/drama)
// Params: type|kind=movie|tv (default tv), category (Chinese name or
// tv_domestic etc.), start, limit (default 20, max 100).
// Upstream: m.douban.com rexxar recent_hot/{movie|tv} — path form, NOT
// a ?type= query. Do NOT send category=全部&type=全部 (upstream returns
// empty); omit those two values entirely.
'use strict';
const lib = require('./_lib');
const { fetchJson, parseQuery, clampLimit, toInt, normalizeList, listResponse, sendJson, sendError, REF_REXXAR, REF_WEB } = lib;

const MOVIE_CATS = {
  '热门电影': { category: '热门', kind: 'movie' },
  '热门': null, // kind decided by type/kind param
  '最新电影': { category: '最新', kind: 'movie' },
  '最新': null,
  '豆瓣高分': { category: '豆瓣高分', kind: 'movie' },
  '冷门佳片': { category: '冷门佳片', kind: 'movie' },
};
const TV_CATS = {
  '国产剧': { category: '国产剧', type: 'tv_domestic', kind: 'tv' },
  '欧美剧': { category: '欧美剧', type: 'tv_american', kind: 'tv' },
  '美剧': { category: '欧美剧', type: 'tv_american', kind: 'tv' },
  '英剧': { category: '英剧', type: 'tv_british', kind: 'tv' },
  '日剧': { category: '日剧', type: 'tv_japanese', kind: 'tv' },
  '韩剧': { category: '韩剧', type: 'tv_korean', kind: 'tv' },
  '动画': { category: '动画', type: 'tv_animation', kind: 'tv' },
  '纪录片': { category: '纪录片', type: 'tv_documentary', kind: 'tv' },
  '综艺': { category: '综艺', type: 'tv_variety', kind: 'tv' },
  '综合': { category: '', type: '', kind: 'tv' },
};

function resolveParams(q) {
  let kind = (q.kind || q.type || '').toLowerCase();
  if (kind !== 'movie' && kind !== 'tv') kind = '';
  let category = (q.category || q.tag || '').trim();
  // type=tv_domestic style values
  if (!category && /^tv_/.test(q.type || '')) {
    const map = { tv_domestic: '国产剧', tv_american: '欧美剧', tv_british: '英剧', tv_japanese: '日剧', tv_korean: '韩剧', tv_animation: '动画', tv_documentary: '纪录片', tv_variety: '综艺' };
    category = map[q.type] || '';
    kind = 'tv';
  }
  let rexxarCategory = '';
  let rexxarType = '';
  if (category && TV_CATS[category]) {
    const m = TV_CATS[category];
    kind = m.kind; rexxarCategory = m.category; rexxarType = m.type;
  } else if (category && MOVIE_CATS[category]) {
    const m = MOVIE_CATS[category];
    if (m) { kind = m.kind; rexxarCategory = m.category; }
    else { rexxarCategory = category; if (!kind) kind = 'tv'; }
  } else if (category && ['华语', '欧美', '韩国', '日本'].includes(category)) {
    // Region for the /api/douban/movie/hot/:type alias: rexxar takes the
    // region as `type`, not `category` (category must be 热门/最新/豆瓣高分/
    // 冷门佳片). Leave category empty so upstream defaults to 热门.
    // (Previously this fell through to rexxarCategory='华语' and upstream
    // returned 0 items.)
    rexxarType = category;
    if (!kind) kind = 'movie';
  } else if (category && /^tv_/.test(category)) {
    // tv_domestic style value passed as category instead of type.
    const map = { tv_domestic: '国产剧', tv_american: '欧美剧', tv_british: '英剧', tv_japanese: '日剧', tv_korean: '韩剧', tv_animation: '动画', tv_documentary: '纪录片', tv_variety: '综艺' };
    const m = TV_CATS[map[category]];
    if (m) { kind = m.kind; rexxarCategory = m.category; rexxarType = m.type; }
  } else if (category && category !== '全部') {
    rexxarCategory = category;
  }
  if (!kind) kind = 'tv';
  return { kind, rexxarCategory, rexxarType, rawCategory: category };
}

async function viaSearchSubjects(kind, tag, start, limit) {
  const t = kind === 'movie' ? 'movie' : 'tv';
  const url = 'https://movie.douban.com/j/search_subjects?type=' + t
    + '&tag=' + encodeURIComponent(tag || '热门')
    + '&sort=recommend&page_limit=' + limit + '&page_start=' + start;
  const data = await fetchJson(url, REF_WEB);
  const items = normalizeList(data.subjects || [], kind);
  return { items, total: items.length };
}

// rexxar {kind}/recommend as a fallback when recent_hot hangs.
// (recent_hot times out from some serverless egress IPs while the
// recommend endpoint on the same host answers in ~4s.)
async function viaRecommend(kind, limit) {
  const data = await fetchJson('https://m.douban.com/rexxar/api/v2/' + kind + '/recommend?count=' + limit, REF_REXXAR);
  let items = normalizeList(data.items || [], kind);
  items = items.filter((it) => !it.type || it.type === kind || it.type === 'movie' || it.type === 'tv');
  return items;
}

// The recommend list has no category parameter; filter it by the region /
// genre words in card_subtitle ("2026 / 中国大陆 / 剧情 爱情 / ...").
// If filtering empties the list, the caller falls back to unfiltered.
function filterByCategory(items, rawCategory) {
  const map = {
    '国产剧': ['中国大陆', '中国'],
    '欧美剧': ['美国', '英国', '欧美'],
    '美剧': ['美国'],
    '英剧': ['英国'],
    '日剧': ['日本'],
    '韩剧': ['韩国'],
    '动画': ['动画'],
    '纪录片': ['纪录片'],
    '综艺': ['综艺'],
  };
  const keys = map[rawCategory];
  if (!keys) return items;
  const kept = items.filter((it) => keys.some((k) => (it.card_subtitle || '').includes(k)));
  return kept.length ? kept : items;
}

module.exports = async (req, res) => {
  const q = parseQuery(req);
  const start = toInt(q.start, 0);
  const limit = clampLimit(q.limit || q.count, 20, 100);
  const { kind, rexxarCategory, rexxarType, rawCategory } = resolveParams(q);
  const t0 = Date.now();
  const elapsed = () => Date.now() - t0;
  // Reference (douban-review) /hot top-level keys. The reference service
  // itself ignores kind/category on /hot and always answers tv_hot; we
  // keep our kind handling and just label the collection accordingly.
  const collection = kind === 'movie' ? 'movie_hot' : 'tv_hot';
  const label = kind === 'movie' ? '近期热门电影' : '近期热门剧集';
  const extra = { kind, category: rawCategory || '', collection, label, tmdbMapped: false };
  const send = (items, total, message) =>
    sendJson(res, listResponse(items, { start, limit, total: total !== undefined ? total : items.length, message, channel: 'rexxar', extra }));

  // Attempt 1: rexxar recent_hot (primary).
  try {
    const params = new URLSearchParams();
    params.set('start', String(start));
    params.set('limit', String(limit));
    if (rexxarCategory) params.set('category', rexxarCategory);
    if (rexxarType) params.set('type', rexxarType);
    const url = 'https://m.douban.com/rexxar/api/v2/subject/recent_hot/' + kind + '?' + params.toString();
    const data = await fetchJson(url, REF_REXXAR);
    const items = normalizeList(data.items || [], kind);
    if (items.length) {
      send(items, data.total !== undefined ? data.total : items.length);
      return;
    }
  } catch (e) { /* fall through to fallbacks */ }

  // Attempt 2: rexxar recommend (same host, answers when recent_hot hangs).
  if (elapsed() < 12000) {
    try {
      let items = await viaRecommend(kind, limit);
      items = filterByCategory(items, rawCategory);
      if (items.length) {
        send(items, items.length, 'fallback recommend');
        return;
      }
    } catch (e) { /* fall through */ }
  }

  // Attempt 3: search_subjects (tag = category, or 热门).
  if (elapsed() < 12000) {
    try {
      const tag = rawCategory && rawCategory !== '全部' ? rawCategory : '热门';
      const fb = await viaSearchSubjects(kind, tag, start, limit);
      send(fb.items, fb.total, 'fallback search_subjects');
      return;
    } catch (e) { /* fall through */ }
  }

  sendError(res, 'upstream failed');
};
