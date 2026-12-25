import { getCachedData, setCachedData } from '../utils/cache';
import { buildThumbnailUrl, decodeHtmlEntities } from '../utils/youtubeUrl';
import { getSharedSearchCache, setSharedSearchCache } from './firebase';

const YT_PROXY_URL = (import.meta.env.VITE_YT_PROXY_URL || '').trim().replace(/\/+$/, '');
const KEY_POOL = (import.meta.env.VITE_YT_API_KEYS || import.meta.env.VITE_YT_API_KEY || '')
  .split(',')
  .map((k) => k.trim())
  .filter((k) => k && k !== 'ADD_YT_API_KEY_HERE');

const CACHE_VERSION = 'v5_';
const LOCAL_TTL_MS = 1000 * 60 * 60 * 2; // 2 horas local
const SHARED_CATEGORY_TTL_MS = 1000 * 60 * 60 * 24; // 24 horas Firestore categorías
const SHARED_SEARCH_TTL_MS = 1000 * 60 * 60 * 6; // 6 horas Firestore búsquedas

const MIN_SONG_SECONDS = 80; // 1:20 (filtra Shorts y clips)
const MAX_SONG_SECONDS = 480; // 8:00 (filtra compilados y mixes)

const ROTATABLE_REASONS = new Set([
  'quotaExceeded',
  'dailyLimitExceeded',
  'keyInvalid',
  'accessNotConfigured',
  'userRateLimitExceeded',
]);

// Filtra compilados, tops, mixes largos, tutoriales y reacciones
const JUNK_TITLE_RE =
  /\b(top\s*\d+|mejores\s*\d+|\d+\s*canciones|canciones\s+(actuales|f[aá]ciles|para|de)\s+karaoke|enganchad[oa]s?|megamix|non[\s-]?stop|recopilaci[oó]n|marat[oó]n|\d+\s*horas?|sin\s*parar|playlist|tutorial|c[oó]mo\s*cantar|tips\s+para|consejos|reacci[oó]n|compilation|mix\s+de|mix\s+\d{4})\b/i;

// Debe decir explícitamente karaoke / letra / lyrics en el título o canal
const KARAOKE_OR_LYRICS_RE =
  /\b(karaoke|karaokê|con\s*letra|letra|lyrics?|sing[\s-]?along|pista\s*musical)\b/i;

const STRICT_KARAOKE_RE = /\b(karaoke|karaokê|sing[\s-]?along)\b/i;

// Videoclips oficiales o shows en vivo SIN karaoke ni letra
const OFFICIAL_VIDEO_RE =
  /\b(video\s*oficial|official\s*(music\s*)?video|videoclip\s*oficial|audio\s*oficial|official\s*audio)\b/i;

// Estado en memoria para no re-golpear llaves agotadas/inválidas en la misma sesión
const deadKeyIndexes = new Set();
let nextKeyPointer = 0;

export function isLikelyJunkKaraokeTitle(title) {
  return JUNK_TITLE_RE.test(title || '');
}

export function isVerifiedKaraokeVideo(video) {
  if (!video) return false;
  const title = video.title || '';
  const channel = video.channelTitle || '';
  const combined = `${title} ${channel}`;

  if (JUNK_TITLE_RE.test(title)) return false;

  const hasKaraokeOrLyrics = KARAOKE_OR_LYRICS_RE.test(combined);
  if (!hasKaraokeOrLyrics) return false;

  // Si es "Video Oficial" y no dice "karaoke" ni "letra/lyric", afuera
  if (OFFICIAL_VIDEO_RE.test(title) && !STRICT_KARAOKE_RE.test(combined) && !/\b(letra|lyrics?)\b/i.test(title)) {
    return false;
  }

  return true;
}

function parseIsoDurationToSeconds(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return null;
  const h = Number.parseInt(match[1] || '0', 10);
  const m = Number.parseInt(match[2] || '0', 10);
  const s = Number.parseInt(match[3] || '0', 10);
  return h * 3600 + m * 60 + s;
}

function formatDuration(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '';
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function getApiMode() {
  if (YT_PROXY_URL) {
    return { mode: 'proxy', totalKeys: null, healthyKeys: null };
  }
  if (KEY_POOL.length > 0) {
    return {
      mode: 'direct',
      totalKeys: KEY_POOL.length,
      healthyKeys: Math.max(KEY_POOL.length - deadKeyIndexes.size, 0),
    };
  }
  return { mode: 'none', totalKeys: 0, healthyKeys: 0 };
}

export function resetExhaustedKeys() {
  deadKeyIndexes.clear();
  nextKeyPointer = 0;
}

function mapItems(items, genreLabel) {
  return items
    .filter((item) => item?.id?.videoId)
    .map((item) => {
      const videoId = item.id.videoId;
      return {
        videoId,
        title: decodeHtmlEntities(item.snippet?.title || 'Sin título'),
        channelTitle: decodeHtmlEntities(item.snippet?.channelTitle || 'YouTube'),
        thumbnail:
          item.snippet?.thumbnails?.high?.url ||
          item.snippet?.thumbnails?.medium?.url ||
          buildThumbnailUrl(videoId),
        genre: genreLabel || '',
      };
    });
}

function filterCleanTitles(videos) {
  // 1. Preferimos estrictamente videos que sean karaoke / con letra y no compilados
  const verified = videos.filter(isVerifiedKaraokeVideo);
  if (verified.length > 0) {
    // Ordenamos primero los que explícitamente dicen "karaoke" en título/canal
    return [...verified].sort((a, b) => {
      const aKara = STRICT_KARAOKE_RE.test(`${a.title} ${a.channelTitle}`) ? 1 : 0;
      const bKara = STRICT_KARAOKE_RE.test(`${b.title} ${b.channelTitle}`) ? 1 : 0;
      return bKara - aKara;
    });
  }

  // 2. Fallback mínimo si la búsqueda devolvió algo muy específico
  const nonJunk = videos.filter((v) => !isLikelyJunkKaraokeTitle(v.title));
  return nonJunk.length > 0 ? nonJunk : videos;
}

/**
 * Enriquecimiento de duración en 1 sola unidad de cuota (videos.list).
 * Filtra Shorts (< 1:20) y compilados/mixes (> 8:00).
 */
async function enrichAndFilterByDuration(videos, apiKey) {
  if (!apiKey || videos.length === 0) return videos;
  try {
    const ids = videos.map((v) => v.videoId).join(',');
    const url = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${encodeURIComponent(ids)}&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url);
    if (!res.ok) return videos;
    const data = await res.json().catch(() => ({}));
    const durationMap = new Map();
    (data.items || []).forEach((item) => {
      const secs = parseIsoDurationToSeconds(item?.contentDetails?.duration);
      if (secs !== null) durationMap.set(item.id, secs);
    });

    const enriched = videos.map((v) => {
      const secs = durationMap.get(v.videoId);
      return secs !== undefined
        ? { ...v, durationSeconds: secs, durationLabel: formatDuration(secs) }
        : v;
    });

    const inRange = enriched.filter(
      (v) =>
        v.durationSeconds === undefined ||
        (v.durationSeconds >= MIN_SONG_SECONDS && v.durationSeconds <= MAX_SONG_SECONDS)
    );
    return inRange.length > 0 ? inRange : enriched;
  } catch {
    return videos;
  }
}

function buildFullQuery(rawQuery) {
  const clean = rawQuery.trim();
  return /\bkaraoke\b/i.test(clean) ? clean : `${clean} "karaoke"`;
}

/**
 * Busca videos en YouTube con 3 capas + filtro de títulos y duración:
 * 1) Caché local (localStorage, 2 h)
 * 2) Caché compartida en Firestore (24 h categorías / 6 h búsquedas)
 * 3) Proxy serverless (VITE_YT_PROXY_URL) o pool rotativo de API keys (VITE_YT_API_KEYS)
 */
export async function searchKaraokeVideos({
  query,
  pageToken = null,
  maxResults = 35,
  genreLabel = '',
  isCategory = false,
  useSharedCache = true,
  strictKaraoke = true,
}) {
  const fullQuery = strictKaraoke ? buildFullQuery(query) : query.trim();
  const modeTag = strictKaraoke ? '' : 'free_';
  const cacheKey = `${CACHE_VERSION}${modeTag}${fullQuery.toLowerCase()}_${pageToken || 'first'}`;

  // 1) Caché local (solo primera página)
  if (!pageToken) {
    const localHit = getCachedData(cacheKey);
    if (localHit?.videos?.length) {
      return { ...localHit, source: 'local-cache' };
    }

    // 2) Caché compartida en Firestore (ahorra cuota entre todos los invitados)
    if (useSharedCache) {
      const sharedHit = await getSharedSearchCache(cacheKey);
      if (sharedHit?.videos?.length) {
        setCachedData(cacheKey, sharedHit, LOCAL_TTL_MS);
        return { ...sharedHit, source: 'shared-cache' };
      }
    }
  }

  const encodedQuery = encodeURIComponent(fullQuery);
  const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';

  // 3A) Modo proxy serverless (keys ocultas)
  if (YT_PROXY_URL) {
    const url = `${YT_PROXY_URL}/search?maxResults=${maxResults}&q=${encodedQuery}${tokenParam}`;
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data?.error?.message || 'Error en el proxy de YouTube');
      err.code = data?.error?.reason || 'PROXY_ERROR';
      throw err;
    }

    const mapped = mapItems(data.items || [], genreLabel);
    const videos = strictKaraoke ? filterCleanTitles(mapped) : mapped;
    if (!pageToken && videos.length === 0) {
      throw new Error('No se encontraron resultados');
    }

    const result = { videos, nextPageToken: data.nextPageToken || null };
    if (!pageToken) {
      setCachedData(cacheKey, result, LOCAL_TTL_MS);
      if (useSharedCache) {
        setSharedSearchCache(cacheKey, result, isCategory ? SHARED_CATEGORY_TTL_MS : SHARED_SEARCH_TTL_MS);
      }
    }
    return { ...result, source: 'proxy' };
  }

  // 3B) Modo pool rotativo de API keys en cliente
  if (KEY_POOL.length === 0) {
    const err = new Error(
      'No hay API key configurada. Usá el botón "Pegar link" para reproducir sin cuota o configurá VITE_YT_API_KEYS en tu .env.'
    );
    err.code = 'MISSING_KEY';
    throw err;
  }

  let attempts = 0;
  let lastError = new Error('Todas las API keys agotaron su cuota por hoy.');
  lastError.code = 'ALL_KEYS_EXHAUSTED';

  while (attempts < KEY_POOL.length) {
    const idx = (nextKeyPointer + attempts) % KEY_POOL.length;
    if (deadKeyIndexes.has(idx)) {
      attempts += 1;
      continue;
    }

    const apiKey = KEY_POOL[idx];
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&maxResults=${maxResults}&q=${encodedQuery}&type=video&videoEmbeddable=true&key=${encodeURIComponent(apiKey)}${tokenParam}`;

    try {
      const res = await fetch(url);
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        nextKeyPointer = (idx + 1) % KEY_POOL.length;
        const mapped = mapItems(data.items || [], genreLabel);
        const titleFiltered = strictKaraoke ? filterCleanTitles(mapped) : mapped;
        const videos = await enrichAndFilterByDuration(titleFiltered, apiKey);

        if (!pageToken && videos.length === 0) {
          throw new Error('No se encontraron resultados');
        }

        const result = { videos, nextPageToken: data.nextPageToken || null };
        if (!pageToken) {
          setCachedData(cacheKey, result, LOCAL_TTL_MS);
          if (useSharedCache) {
            setSharedSearchCache(
              cacheKey,
              result,
              isCategory ? SHARED_CATEGORY_TTL_MS : SHARED_SEARCH_TTL_MS
            );
          }
        }
        return { ...result, source: 'youtube-api' };
      }

      const reason = data?.error?.errors?.[0]?.reason || '';
      const message = data?.error?.message || 'Error en la API de YouTube';

      if (ROTATABLE_REASONS.has(reason)) {
        deadKeyIndexes.add(idx);
        console.warn(`API key #${idx + 1} descartada temporalmente (${reason}). Rotando...`);
        lastError = new Error(`Límite alcanzado o key inválida (${reason}). Probá pegar un link directo de YouTube.`);
        lastError.code = reason;
        attempts += 1;
        continue;
      }

      const fatal = new Error(message);
      fatal.code = reason || 'API_ERROR';
      throw fatal;
    } catch (err) {
      if (err?.name === 'TypeError') {
        throw new Error('Sin conexión o request bloqueada. Revisá tu red.');
      }
      throw err;
    }
  }

  throw lastError;
}
