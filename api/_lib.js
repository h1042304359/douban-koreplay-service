// Shared helpers for the Douban service (Vercel Serverless, no dependencies).
// Upstream is Douban's public mobile API (rexxar) + movie.douban.com
// search_subjects / subject_suggest. No fake data is ever returned:
// on upstream failure endpoints answer 200 with empty lists.
'use strict';

const UA_REXXAR = 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 Version/14.0 Mobile/15E148 Safari/604.1';
const UA_WEB = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const REF_REXXAR = 'https://m.douban.com/';
const REF_WEB = 'https://movie.douban.com/';

const CACHE_TTL = 30 * 60 * 1000;
const CACHE_MAX = 200;
const cache = new Map();

function cacheGet(key) {
  const e = cache.get(key);
  if (!e) return null;
  if (Date.now() - e.t > CACHE_TTL) { cache.delete(key); return null; }
  return e.v;
}
function cacheSet(key, v) {
  if (cache.size >= CACHE_MAX) { const k = cache.keys().next().value; cache.delete(k); }
  cache.set(key, { t: Date.now(), v });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fetch with 5s timeout; retry once after 0.5s on 403 / 5xx / network error.
// Kept short on purpose: serverless functions (Netlify/Vercel free tier)
// are killed around 30s, so two slow upstreams must never add up past that.
async function fetchText(url, referer) {
  const headers = {
    'User-Agent': referer === REF_WEB ? UA_WEB : UA_REXXAR,
    Referer: referer || REF_REXXAR,
    Accept: 'application/json, text/html, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(url, { headers, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.status === 403 || res.status >= 500) {
        if (attempt === 0) { await sleep(500); continue; }
        throw new Error('upstream HTTP ' + res.status);
      }
      if (!res.ok) throw new Error('upstream HTTP ' + res.status);
      return await res.text();
    } catch (e) {
      clearTimeout(timer);
      if (attempt === 0) { await sleep(500); continue; }
      throw e;
    }
  }
  throw new Error('fetch failed');
}

async function fetchJson(url, referer) {
  const cached = cacheGet(url);
  if (cached !== null) return cached;
  const text = await fetchText(url, referer);
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error('upstream JSON parse failed'); }
  cacheSet(url, data);
  return data;
}

function parseQuery(req) {
  // Vercel gives req.query; also parse the raw URL as a fallback.
  const q = {};
  if (req && req.query && typeof req.query === 'object') {
    for (const [k, v] of Object.entries(req.query)) q[k] = Array.isArray(v) ? v[0] : v;
  }
  try {
    const u = new URL(req && req.url ? req.url : '/', 'http://localhost');
    for (const [k, v] of u.searchParams.entries()) if (!(k in q)) q[k] = v;
    // /api/subject/123 or /subject/123 style id in path
    const m = u.pathname.match(/\/subject\/(\d+)/);
    if (m && !q.id) q.id = m[1];
    const m2 = u.pathname.match(/\/detail\/(\d+)/);
    if (m2 && !q.id) q.id = m2[1];
  } catch (e) { /* ignore */ }
  return q;
}

function toInt(v, dflt) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : dflt;
}
function clampLimit(v, dflt, max) {
  const n = toInt(v, dflt);
  if (n <= 0) return dflt;
  return Math.min(n, max);
}
function yearFrom(s) {
  if (!s) return '';
  const m = String(s).match(/(19|20)\d{2}/);
  return m ? m[0] : '';
}
function ratingNum(raw) {
  if (!raw) return 0;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string') { const n = parseFloat(raw); return Number.isFinite(n) ? n : 0; }
  if (typeof raw.value === 'number') return raw.value;
  if (typeof raw.average === 'number') return raw.average;
  return 0;
}

// Reference (douban-review) count text: 110458 -> "11.0万", 2255 -> "2255".
function formatCount(n) {
  n = Math.round(Number(n) || 0);
  if (n <= 0) return '';
  if (n >= 10000) return (n / 10000).toFixed(1) + '万';
  return String(n);
}

// Reference-format rating object {value, text, count, countText, starCount, max}.
// Accepts a rexxar rating {count, max, star_count, value}, a number, or a
// rate string ("8.9"). Unrated items get value 0 and empty text/countText,
// exactly like the reference service.
function refRating(raw) {
  let value = 0, count = 0, max = 10, starCount = 0;
  if (raw && typeof raw === 'object') {
    value = typeof raw.value === 'number' ? raw.value : ratingNum(raw);
    count = typeof raw.count === 'number' ? raw.count : 0;
    max = typeof raw.max === 'number' ? raw.max : 10;
    if (typeof raw.star_count === 'number') starCount = Math.round(raw.star_count);
  } else if (raw !== undefined && raw !== null && raw !== '') {
    value = ratingNum(raw);
  }
  if (!starCount && value) starCount = max === 5 ? Math.round(value) : Math.round(value / 2);
  return { value, text: value ? value.toFixed(1) : '', count, countText: count ? formatCount(count) : '', starCount, max };
}

// Merged rating object: Douban-native {average, max, min, stars} fields
// plus the reference-format fields, so both client shapes keep working.
function mergeRating(raw) {
  const ref = refRating(raw);
  const stars = (raw && typeof raw === 'object' && raw.stars) ? String(raw.stars) : '';
  return { average: ref.value, max: ref.max, min: 0, stars, value: ref.value, text: ref.text, count: ref.count, countText: ref.countText, starCount: ref.starCount };
}

// Normalize one item (rexxar / search_subjects / subject_suggest shape)
// into the multi-key shape every client field-name variant can read.
// Includes the reference (douban-review) camelCase aliases (cardSubtitle,
// episodesInfo, originalTitle) and the reference-format rating object.
function normalizeItem(raw, kind) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || raw.douban_id || raw.subject_id || '');
  if (!id) return null;
  const title = raw.title || raw.name || raw.sub_title || '';
  const poster = (raw.pic && (raw.pic.normal || raw.pic.large))
    || raw.cover || raw.poster || raw.pic || raw.img || '';
  const rating = mergeRating(raw.rating !== undefined ? raw.rating : raw.rate);
  const num = rating.value;
  const rateStr = rating.text;
  const year = raw.year ? String(raw.year) : yearFrom(raw.card_subtitle || raw.pubdate || '');
  const type = raw.type || kind || '';
  const cardSubtitle = raw.card_subtitle || raw.cardSubtitle || '';
  const episodesInfo = raw.episodes_info || raw.episodesInfo || '';
  const names = (list) => (Array.isArray(list) ? list : []).map((d) => (typeof d === 'string' ? d : (d && d.name) || '')).filter(Boolean);
  const directors = names(raw.directors);
  const actors = names(raw.actors || raw.casts);
  return {
    id, douban_id: id, subject_id: id,
    title, name: title,
    originalTitle: raw.original_title || raw.originalTitle || '',
    poster, cover: poster, pic: poster,
    images: { small: poster, medium: poster, large: poster },
    rate: rateStr, rating, score: num,
    rating_obj: { average: num, max: rating.max, min: 0, stars: rating.stars },
    year, url: raw.url || ('https://movie.douban.com/subject/' + id + '/'),
    episodes_info: episodesInfo, episodesInfo,
    card_subtitle: cardSubtitle, cardSubtitle,
    comment: raw.comment || '',
    directors, actors,
    aka: Array.isArray(raw.aka) ? raw.aka : [],
    type,
    genres: Array.isArray(raw.genres) ? raw.genres : [],
    casts: Array.isArray(raw.casts) ? raw.casts : actors,
    pubdate: raw.pubdate || year,
    subtype: kind || '',
  };
}

function normalizeList(rawItems, kind) {
  const out = [];
  if (!Array.isArray(rawItems)) return out;
  for (const r of rawItems) {
    const it = normalizeItem(r, kind);
    if (it) out.push(it);
  }
  return out;
}

// Every list endpoint answers 200 with ALL key variants populated,
// plus the reference (douban-review) top-level keys: ok, totalText,
// hasMore, and channel when opts.channel is given.
function listResponse(items, opts) {
  const o = opts || {};
  const start = toInt(o.start, 0);
  const limit = items.length;
  const total = o.total !== undefined && o.total !== null ? o.total : items.length;
  const base = {
    ok: o.ok !== undefined ? o.ok : true,
    code: 200, success: true, message: o.message || 'ok',
    total, totalText: String(total), start, limit, count: items.length,
    hasMore: start + items.length < total,
    list: items, items, subjects: items,
    data: { list: items, items, total },
  };
  if (o.ok === false) base.error = o.message || 'upstream failed';
  if (o.channel) base.channel = o.channel;
  if (o.extra) Object.assign(base, o.extra);
  return base;
}

function emptyList(message) {
  return listResponse([], { message: message || 'upstream empty or failed', ok: false });
}

// Reference-format service info for GET / (the root address Koreplay's
// connection test reads). Field-for-field the same shape as the
// douban-review reference service; cacheEntries is our own cache size.
function serviceInfo() {
  return {
    ok: true,
    service: 'douban-review',
    version: '1.2.0',
    channelOrder: ['rexxar', 'frodo'],
    apiKeyRequired: false,
    matchThreshold: 160,
    imageProxyDefault: false,
    cacheEntries: cache.size,
    upstreamOk: null,
    upstreamChannel: '',
    upstreamError: '',
    now: new Date().toISOString(),
  };
}

function sendJson(res, obj, status) {
  res.statusCode = status || 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
  res.end(JSON.stringify(obj));
}

function sendError(res, message) {
  // Never 500 for a data endpoint: Koreplay shows an empty column, not a crash.
  sendJson(res, emptyList(message || 'upstream failed'));
}

module.exports = {
  UA_REXXAR, UA_WEB, REF_REXXAR, REF_WEB,
  fetchText, fetchJson, parseQuery, toInt, clampLimit, yearFrom, ratingNum,
  formatCount, refRating, mergeRating,
  normalizeItem, normalizeList, listResponse, emptyList, sendJson, sendError,
  serviceInfo,
};
