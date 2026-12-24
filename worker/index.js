/**
 * Proxy serverless para YouTube Data API v3 (Cloudflare Worker).
 *
 * Secretos requeridos (configurar con `wrangler secret put` o en el Dashboard):
 *   - YT_API_KEYS: una o varias API keys de YouTube separadas por coma.
 *
 * Variables públicas (en wrangler.toml -> [vars]):
 *   - ALLOWED_ORIGINS: orígenes permitidos separados por coma
 *     (ej. "https://sabinoprograma.github.io,http://localhost:5173").
 */

const ROTATABLE_REASONS = new Set([
  'quotaExceeded',
  'dailyLimitExceeded',
  'keyInvalid',
  'accessNotConfigured',
]);

const CACHE_TTL_SECONDS = 60 * 60 * 2; // 2 horas de caché compartida en el edge

function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const allowOrigin =
    allowed.length === 0 ? '*' : allowed.includes(origin) ? origin : '';

  const headers = {
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };

  if (allowOrigin) {
    headers['Access-Control-Allow-Origin'] = allowOrigin;
  }

  return { headers, allowedOrigin: allowed.length === 0 || allowed.includes(origin) };
}

function jsonResponse(body, status, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { headers: corsHeaders, allowedOrigin } = getCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: allowedOrigin ? 204 : 403, headers: corsHeaders });
    }

    if (request.method !== 'GET' || url.pathname !== '/search') {
      return jsonResponse({ error: 'Not found' }, 404, corsHeaders);
    }

    if (!allowedOrigin) {
      return jsonResponse({ error: 'Origin not allowed' }, 403, corsHeaders);
    }

    const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
    if (!q) {
      return jsonResponse({ error: 'Missing query parameter q' }, 400, corsHeaders);
    }

    const rawMax = Number.parseInt(url.searchParams.get('maxResults') || '12', 10);
    const maxResults = Number.isFinite(rawMax) ? Math.min(Math.max(rawMax, 1), 25) : 12;
    const pageToken = (url.searchParams.get('pageToken') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

    // Caché compartida en el edge de Cloudflare para ahorrar cuota
    const cacheKeyUrl = new URL('https://yt-karaoke-cache.internal/search');
    cacheKeyUrl.searchParams.set('q', q.toLowerCase());
    cacheKeyUrl.searchParams.set('maxResults', String(maxResults));
    if (pageToken) cacheKeyUrl.searchParams.set('pageToken', pageToken);
    const cacheKey = new Request(cacheKeyUrl.toString());

    const cache = caches.default;
    const cached = await cache.match(cacheKey);
    if (cached) {
      const cachedHeaders = new Headers(cached.headers);
      Object.entries(corsHeaders).forEach(([k, v]) => cachedHeaders.set(k, v));
      cachedHeaders.set('X-Cache', 'HIT');
      return new Response(cached.body, { status: cached.status, headers: cachedHeaders });
    }

    const keys = (env.YT_API_KEYS || '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);

    if (keys.length === 0) {
      return jsonResponse({ error: 'Server missing YT_API_KEYS secret' }, 500, corsHeaders);
    }

    let lastError = { status: 502, message: 'YouTube API error' };

    for (const apiKey of keys) {
      const ytUrl = new URL('https://www.googleapis.com/youtube/v3/search');
      ytUrl.searchParams.set('part', 'snippet');
      ytUrl.searchParams.set('type', 'video');
      ytUrl.searchParams.set('videoEmbeddable', 'true');
      ytUrl.searchParams.set('maxResults', String(maxResults));
      ytUrl.searchParams.set('q', q);
      ytUrl.searchParams.set('key', apiKey);
      if (pageToken) ytUrl.searchParams.set('pageToken', pageToken);

      const ytRes = await fetch(ytUrl.toString());
      const bodyText = await ytRes.text();

      if (ytRes.ok) {
        const cacheable = new Response(bodyText, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
          },
        });
        ctx.waitUntil(cache.put(cacheKey, cacheable.clone()));

        return new Response(bodyText, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
            'X-Cache': 'MISS',
            ...corsHeaders,
          },
        });
      }

      let reason = '';
      let message = 'YouTube API error';
      try {
        const parsed = JSON.parse(bodyText);
        reason = parsed?.error?.errors?.[0]?.reason || '';
        message = parsed?.error?.message || message;
      } catch {
        // Ignorar si no es JSON
      }

      lastError = { status: ytRes.status, message, reason };
      if (!ROTATABLE_REASONS.has(reason)) {
        break;
      }
    }

    return jsonResponse(
      { error: { message: lastError.message, reason: lastError.reason } },
      lastError.status === 403 ? 429 : lastError.status,
      corsHeaders
    );
  },
};
