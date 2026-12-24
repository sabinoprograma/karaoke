export const FALLBACK_THUMBNAIL =
  'https://images.unsplash.com/photo-1516280440614-37939bbacd81?auto=format&fit=crop&w=640&q=60';

export function buildThumbnailUrl(videoId) {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
}

export function decodeHtmlEntities(input) {
  if (!input || typeof input !== 'string') return '';
  try {
    const doc = new DOMParser().parseFromString(input, 'text/html');
    return doc.documentElement.textContent || '';
  } catch {
    return input
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  }
}

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

export function extractYouTubeVideoId(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (VIDEO_ID_RE.test(trimmed)) {
    return trimmed;
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const url = new URL(candidate);
    const host = url.hostname.replace(/^(www\.|m\.|music\.)/i, '').toLowerCase();

    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      return id && VIDEO_ID_RE.test(id) ? id : null;
    }

    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const vParam = url.searchParams.get('v');
      if (vParam && VIDEO_ID_RE.test(vParam)) return vParam;

      const segments = url.pathname.split('/').filter(Boolean);
      const markerIdx = segments.findIndex((seg) =>
        ['embed', 'shorts', 'live', 'v'].includes(seg.toLowerCase())
      );
      if (markerIdx !== -1 && segments[markerIdx + 1] && VIDEO_ID_RE.test(segments[markerIdx + 1])) {
        return segments[markerIdx + 1];
      }
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Obtiene título, canal y miniatura usando el endpoint público oEmbed de YouTube.
 * No requiere API key ni consume cuota.
 */
export async function fetchVideoMetadataOEmbed(videoId) {
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;

  try {
    const res = await fetch(endpoint);
    if (!res.ok) throw new Error('oEmbed unavailable');
    const data = await res.json();
    return {
      videoId,
      title: decodeHtmlEntities(data.title || `Video ${videoId}`),
      channelTitle: decodeHtmlEntities(data.author_name || 'YouTube'),
      thumbnail: data.thumbnail_url || buildThumbnailUrl(videoId),
      genre: 'Link directo',
    };
  } catch {
    return {
      videoId,
      title: `Karaoke (${videoId})`,
      channelTitle: 'YouTube',
      thumbnail: buildThumbnailUrl(videoId),
      genre: 'Link directo',
    };
  }
}

export function buildYouTubeSearchUrl(query) {
  const full = /\bkaraoke\b/i.test(query) ? query : `${query} karaoke`;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(full)}`;
}
