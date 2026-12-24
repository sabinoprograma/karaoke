import { getCachedData, setCachedData } from '../utils/cache';
import { buildThumbnailUrl, decodeHtmlEntities } from '../utils/youtubeUrl';
import { getSharedSearchCache, setSharedSearchCache } from './firebase';

const YT_PROXY_URL = (import.meta.env.VITE_YT_PROXY_URL || '').trim().replace(/\/+$/, '');
const KEY_POOL = (import.meta.env.VITE_YT_API_KEYS || import.meta.env.VITE_YT_API_KEY || '')
  .split(',')
  .map((k) => k.trim())
  .filter((k) => k && k !== 'ADD_YT_API_KEY_HERE');

const LOCAL_TTL_MS = 1000 * 60 * 60 * 2; // 2 horas local
const SHARED_CATEGORY_TTL_MS = 1000 * 60 * 60 * 24; // 24 horas Firestore categorías
const SHARED_SEARCH_TTL_MS = 1000 * 60 * 60 * 6; // 6 horas Firestore búsquedas

const ROTATABLE_REASONS = new Set([
  'quotaExceeded',
  'dailyLimitExceeded',
  'keyInvalid',
  'accessNotConfigured',
  'userRateLimitExceeded',
]);

// Estado en memoria para no re-golpear llaves agotadas/inválidas en la misma sesión
const deadKeyIndexes = new Set();
let nextKeyPointer = 0;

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

function buildFullQuery(rawQuery) {
  const clean = rawQuery.trim();
  return /\bkaraoke\b/i.test(clean) ? clean : `${clean} karaoke`;
}

/**
 * Busca videos en YouTube con 3 capas:
 * 1) Caché local (localStorage, 2 h)
 * 2) Caché compartida en Firestore (24 h categorías / 6 h búsquedas)
 * 3) Proxy serverless (VITE_YT_PROXY_URL) o pool rotativo de API keys (VITE_YT_API_KEYS)
 */
export async function searchKaraokeVideos({
  query,
  pageToken = null,
  maxResults = 12,
  genreLabel = '',
  isCategory = false,
  useSharedCache = true,
}) {
  const fullQuery = buildFullQuery(query);
  const cacheKey = `${fullQuery.toLowerCase()}_${pageToken || 'first'}`;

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

    const videos = mapItems(data.items || [], genreLabel);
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
        // Avanzamos el puntero para balancear la carga (round-robin)
        nextKeyPointer = (idx + 1) % KEY_POOL.length;
        const videos = mapItems(data.items || [], genreLabel);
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

      // Error no rotable (ej. bad request)
      const fatal = new Error(message);
      fatal.code = reason || 'API_ERROR';
      throw fatal;
    } catch (err) {
      if (err?.name === 'TypeError') {
        // Fallo de red; no marcamos la llave como muerta
        throw new Error('Sin conexión o request bloqueada. Revisá tu red.');
      }
      throw err;
    }
  }

  throw lastError;
}
