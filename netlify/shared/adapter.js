// Shared Netlify -> Vercel handler adapter.
// Netlify Functions call `exports.handler = async (event) => ({statusCode, headers, body})`.
// The existing handlers in api/*.js are Vercel-style `async (req, res)` where
// req = { url, query } and res = { statusCode, setHeader, end(body) }.
// This adapter builds that req/res pair from a Netlify event and converts
// the captured response back. No Douban logic lives here — it all stays in api/.
'use strict';

function buildQuery(event) {
  const q = {};
  const src = (event && event.queryStringParameters) || {};
  for (const [k, v] of Object.entries(src)) {
    if (v !== undefined && v !== null) q[k] = v;
  }
  return q;
}

// Path-derived params, as a fallback in case a Netlify redirect's query
// string did not merge with the original request's query string.
// event.path is the original request path when invoked via a 200 rewrite;
// event.rawUrl (if present) is the full original URL.
function pathFromEvent(event) {
  if (event && event.rawUrl) {
    try { return new URL(event.rawUrl).pathname; } catch (e) { /* fall through */ }
  }
  return (event && event.path) || '/';
}

function applyPathFallbacks(path, q) {
  const p = decodeURIComponent(path || '');
  // /hot/movie , /hot/tv
  if (/\/hot\/movie\/?$/.test(p) && !q.kind && !q.type) q.kind = 'movie';
  if (/\/hot\/tv\/?$/.test(p) && !q.kind && !q.type) q.kind = 'tv';
  // /subject/123 , /api/subject/123 , /detail/123
  let m = p.match(/\/subject\/(\d+)/);
  if (m && !q.id) q.id = m[1];
  m = p.match(/\/detail\/(\d+)/);
  if (m && !q.id) q.id = m[1];
  // /api/douban/movie/hot/:type  and  /api/douban/tv/drama/:type
  m = p.match(/\/api\/douban\/movie\/hot\/([^/]+)/);
  if (m && !q.category) { q.kind = 'movie'; q.category = decodeURIComponent(m[1]); }
  m = p.match(/\/api\/douban\/tv\/drama\/([^/]+)/);
  if (m && !q.category) { q.kind = 'tv'; q.category = decodeURIComponent(m[1]); }
  if (/\/api\/douban\/movie\/hot\/?$/.test(p) && !q.kind) q.kind = 'movie';
  if (/\/api\/douban\/movie\/recent_hot\/?$/.test(p) && !q.kind) q.kind = 'movie';
  if (/\/api\/douban\/tv\/drama\/?$/.test(p) && !q.kind) q.kind = 'tv';
  if (/\/api\/douban\/tv\/recent_hot\/?$/.test(p) && !q.kind) q.kind = 'tv';
  return q;
}

function wrapVercelHandler(vercelHandler) {
  return async (event) => {
    const q = applyPathFallbacks(pathFromEvent(event), buildQuery(event));
    // Rebuild a URL the existing parseQuery() can read: path + query.
    // Prefer the original path (not the /.netlify/functions/* path) so
    // /subject/:id and /hot/movie style parsing keeps working.
    const path = pathFromEvent(event);
    const qs = new URLSearchParams(q).toString();
    const url = qs ? path + '?' + qs : path;
    const req = { url, query: q, headers: (event && event.headers) || {}, method: (event && event.httpMethod) || 'GET' };

    const captured = { statusCode: 200, headers: {}, body: '' };
    const res = {
      get statusCode() { return captured.statusCode; },
      set statusCode(v) { captured.statusCode = v; },
      setHeader(k, v) { captured.headers[k] = v; },
      end(b) { captured.body = b === undefined || b === null ? '' : String(b); },
    };

    try {
      await vercelHandler(req, res);
    } catch (e) {
      // Never crash the function with a 500: return an empty-list JSON
      // (same policy as the Vercel handlers' sendError).
      captured.statusCode = 200;
      captured.headers['Content-Type'] = 'application/json; charset=utf-8';
      captured.headers['Access-Control-Allow-Origin'] = '*';
      captured.body = JSON.stringify({
        ok: false, error: 'adapter error: ' + (e && e.message ? e.message : 'unknown'),
        code: 200, success: true, message: 'adapter error: ' + (e && e.message ? e.message : 'unknown'),
        total: 0, totalText: '0', start: 0, limit: 0, count: 0, hasMore: false,
        list: [], items: [], subjects: [],
        data: { list: [], items: [], total: 0 },
      });
    }

    const headers = { ...captured.headers };
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json; charset=utf-8';
    if (!headers['Access-Control-Allow-Origin']) headers['Access-Control-Allow-Origin'] = '*';
    return { statusCode: captured.statusCode || 200, headers, body: captured.body };
  };
}

module.exports = { wrapVercelHandler };
