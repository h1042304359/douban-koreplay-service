// GET /top250 — best effort: parse movie.douban.com/top250 HTML.
// Low priority; on any failure return 200 with an empty list, never 500.
'use strict';
const lib = require('./_lib');
const { fetchText, parseQuery, toInt, normalizeList, listResponse, sendJson, REF_WEB } = lib;

module.exports = async (req, res) => {
  const q = parseQuery(req);
  const start = toInt(q.start, 0);
  const limit = Math.min(toInt(q.limit, 25) || 25, 100);
  try {
    const html = await fetchText('https://movie.douban.com/top250?start=' + start + '&filter=', REF_WEB);
    const raw = [];
    // Each entry: <div class="item"> ... <a href=".../subject/1292052/"> <img ... alt="肖申克的救赎" src="..."> ... <span class="rating_num">9.7</span>
    const blocks = html.split('<div class="item">').slice(1);
    for (const b of blocks) {
      const idm = b.match(/\/subject\/(\d+)\//);
      const titlem = b.match(/alt="([^"]+)"/);
      const imgm = b.match(/src="(https:[^"]+doubanio[^"]+)"/);
      const ratem = b.match(/rating_num[^>]*>([\d.]+)</);
      if (!idm || !titlem) continue;
      raw.push({ id: idm[1], title: titlem[1], cover: imgm ? imgm[1] : '', rate: ratem ? ratem[1] : '', url: 'https://movie.douban.com/subject/' + idm[1] + '/', type: 'movie' });
    }
    const items = normalizeList(raw, 'movie').slice(0, limit);
    sendJson(res, listResponse(items, { start, limit, total: 250 }));
  } catch (e) {
    sendJson(res, listResponse([], { start, limit, total: 0, message: 'top250 unavailable: ' + (e && e.message ? e.message : 'unknown') }));
  }
};
