// GET /detail?id=123  — subject detail.
// Upstream: m.douban.com rexxar subject/{id}
// Response adds the reference (douban-review) shape on top of the existing
// multi-key shape: ok, channel, camelCase keys (cardSubtitle, originalTitle,
// episodesInfo, ...), a reference-format rating object, and the detail-only
// fields the reference returns (nullRatingReason, releaseDate, episodesCount,
// shortCommentCount/reviewCount with *Text, trailer(s), honors, vendors).
'use strict';
const lib = require('./_lib');
const { fetchJson, parseQuery, normalizeItem, sendJson, mergeRating, formatCount, REF_REXXAR } = lib;

function names(list) {
  return (Array.isArray(list) ? list : []).map((d) => (typeof d === 'string' ? d : (d && d.name) || '')).filter(Boolean);
}

async function getDetail(id) {
  const data = await fetchJson('https://m.douban.com/rexxar/api/v2/subject/' + encodeURIComponent(id), REF_REXXAR);
  const base = normalizeItem(data, data.type || '') || {
    id: String(id), douban_id: String(id), subject_id: String(id),
    title: '', name: '', originalTitle: '', poster: '', cover: '', pic: '',
    rate: '', rating: mergeRating(undefined), score: 0,
    year: '', url: 'https://movie.douban.com/subject/' + id + '/',
    episodes_info: '', episodesInfo: '', card_subtitle: '', cardSubtitle: '',
    comment: '', directors: [], actors: [], aka: [], type: '',
  };
  const rating = mergeRating(data.rating);
  const trailers = (data.trailers || []).map((t) => ({
    id: String(t.id || ''), title: t.title || '', cover: t.cover_url || '',
    videoUrl: t.video_url || '', runtime: t.runtime || '', typeName: t.type_name || '',
  }));
  const pubdates = Array.isArray(data.pubdate) ? data.pubdate : (data.pubdate ? [String(data.pubdate)] : []);
  const releaseDate = data.release_date || (pubdates[0] ? String(pubdates[0]).replace(/\s*\(.*\)\s*$/, '') : '');
  const reviewCount = data.review_count || 0;
  const shortCommentCount = data.comment_count || 0;
  const poster = (data.pic && (data.pic.normal || data.pic.large))
    || (data.cover && (data.cover.large || data.cover.normal)) || base.poster;
  const d = Object.assign(base, {
    title: data.title || base.title,
    name: data.title || base.title,
    originalTitle: data.original_title || '',
    poster, cover: poster, pic: poster,
    intro: data.intro || '',
    genres: data.genres || [],
    countries: data.countries || [],
    languages: data.languages || [],
    durations: data.durations || [],
    releaseDate,
    pubdate: pubdates,
    isReleased: data.is_released === undefined ? undefined : !!data.is_released,
    episodesCount: typeof data.episodes_count === 'number' ? data.episodes_count : undefined,
    episodesInfo: data.episodes_info || base.episodes_info || '',
    episodes_info: data.episodes_info || base.episodes_info || '',
    lastEpisodeNumber: data.last_episode_number == null ? 0 : data.last_episode_number,
    shortCommentCount, shortCommentCountText: formatCount(shortCommentCount),
    reviewCount, reviewCountText: formatCount(reviewCount),
    review_count: reviewCount, comment_count: shortCommentCount,
    directors: names(data.directors),
    actors: names(data.actors),
    rating, score: rating.value,
    rate: rating.text,
    nullRatingReason: data.null_rating_reason || (rating.value ? '' : '暂无评分'),
    trailer: trailers[0] || null,
    trailers,
    honors: (data.honor_infos || []).map((h) => ({ title: h.title || '', rank: h.rank })),
    collections: [],
    vendors: (data.vendors || []).map((v) => ({ name: v.name || v.id || '', icon: v.icon || '', episodesInfo: v.episodes_info || '', url: v.url || '' })),
    tags: (data.tags || []).map((t) => (typeof t === 'string' ? t : (t && t.name) || '')).filter(Boolean),
    doubanUrl: data.url || ('https://movie.douban.com/subject/' + id + '/'),
    cardSubtitle: data.card_subtitle || base.card_subtitle || '',
    card_subtitle: data.card_subtitle || base.card_subtitle || '',
    type: data.type || base.type || '',
  });
  return d;
}

module.exports = async (req, res) => {
  const q = parseQuery(req);
  const id = q.id || q.subject_id || q.douban_id;
  if (!id) { sendJson(res, { ok: false, error: 'missing id', code: 400, success: false, message: 'missing id', list: [], items: [], subjects: [], data: { list: [], items: [], total: 0 }, total: 0 }); return; }
  try {
    const d = await getDetail(id);
    d.cover = d.poster; d.pic = d.poster;
    sendJson(res, Object.assign({ ok: true, channel: 'rexxar', code: 200, success: true, message: 'ok', total: 1, subject: d, data: d }, d));
  } catch (e) {
    sendJson(res, { ok: false, error: 'upstream failed: ' + (e && e.message ? e.message : 'unknown'), code: 200, success: true, message: 'upstream failed: ' + (e && e.message ? e.message : 'unknown'), total: 0, id: String(id), title: '', list: [], items: [], subjects: [], data: { list: [], items: [], total: 0 } });
  }
};
module.exports.getDetail = getDetail;
