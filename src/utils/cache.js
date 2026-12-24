const CACHE_PREFIX = 'yt_karaoke_v2_';
export const DEFAULT_CACHE_TTL_MS = 1000 * 60 * 60 * 2; // 2 horas

export function clearAppCache() {
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // localStorage no disponible (ej. modo incógnito restringido)
  }
}

export function getCachedData(key) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.expiry !== 'number' || Date.now() > parsed.expiry) {
      localStorage.removeItem(CACHE_PREFIX + key);
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

export function setCachedData(key, data, ttlMs = DEFAULT_CACHE_TTL_MS) {
  const payload = JSON.stringify({
    data,
    expiry: Date.now() + ttlMs,
  });

  try {
    localStorage.setItem(CACHE_PREFIX + key, payload);
  } catch {
    // Si se llenó el almacenamiento, limpiamos SOLO el caché de esta app
    clearAppCache();
    try {
      localStorage.setItem(CACHE_PREFIX + key, payload);
    } catch {
      // Si sigue fallando, omitimos cachear sin romper la UI
    }
  }
}

export function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function writeStorage(key, value) {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value));
  } catch {
    // Ignorar errores de almacenamiento
  }
}
