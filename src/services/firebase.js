import { initializeApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  deleteDoc,
  getDoc,
  onSnapshot,
  writeBatch,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import {
  getAuth,
  signInAnonymously,
  signInWithCustomToken,
  onAuthStateChanged,
} from 'firebase/auth';

const firebaseConfig =
  typeof globalThis.__firebase_config !== 'undefined'
    ? JSON.parse(globalThis.__firebase_config)
    : {
        apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
        authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
        projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
        storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
        messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
        appId: import.meta.env.VITE_FIREBASE_APP_ID,
      };

export const appId =
  typeof globalThis.__app_id !== 'undefined' ? globalThis.__app_id : 'yt-karaoke-app';

export const isFirebaseConfigured = Boolean(
  firebaseConfig?.apiKey && firebaseConfig?.projectId
);

const app = isFirebaseConfigured ? initializeApp(firebaseConfig) : null;
export const auth = app ? getAuth(app) : null;
export const db = app ? getFirestore(app) : null;

export function initAuth(onUser) {
  if (!auth) {
    onUser(null);
    return () => {};
  }

  const authenticate = async () => {
    try {
      if (typeof globalThis.__initial_auth_token !== 'undefined' && globalThis.__initial_auth_token) {
        await signInWithCustomToken(auth, globalThis.__initial_auth_token);
      } else {
        await signInAnonymously(auth);
      }
    } catch (err) {
      console.error('Error de autenticación inicial:', err);
    }
  };

  authenticate();
  return onAuthStateChanged(auth, onUser);
}

// ---------- Favoritos ----------
function favoritesCol(uid) {
  return collection(db, 'artifacts', appId, 'users', uid, 'favorites');
}

export function subscribeFavorites(uid, onUpdate, onError) {
  if (!db || !uid) return () => {};
  return onSnapshot(
    favoritesCol(uid),
    (snapshot) => {
      const items = snapshot.docs.map((d) => ({
        ...d.data(),
        id: d.id,
        videoId: d.data().videoId || d.id,
      }));
      items.sort((a, b) => (b.addedAt?.seconds || 0) - (a.addedAt?.seconds || 0));
      onUpdate(items);
    },
    (err) => onError?.(err)
  );
}

export async function toggleFavoriteDoc(uid, video, currentlyFavorite) {
  if (!db || !uid || !video?.videoId) return;
  const ref = doc(db, 'artifacts', appId, 'users', uid, 'favorites', video.videoId);
  if (currentlyFavorite) {
    await deleteDoc(ref);
  } else {
    await setDoc(ref, {
      videoId: video.videoId,
      title: video.title,
      channelTitle: video.channelTitle || 'YouTube',
      thumbnail: video.thumbnail || '',
      genre: video.genre || '',
      addedAt: serverTimestamp(),
    });
  }
}

// ---------- Historial (sin duplicados por videoId) ----------
function historyCol(uid) {
  return collection(db, 'artifacts', appId, 'users', uid, 'history');
}

export function subscribeHistory(uid, onUpdate, onError) {
  if (!db || !uid) return () => {};
  return onSnapshot(
    historyCol(uid),
    (snapshot) => {
      const items = snapshot.docs.map((d) => ({
        ...d.data(),
        id: d.id,
        videoId: d.data().videoId || d.id,
      }));
      items.sort((a, b) => (b.timestamp?.seconds || 0) - (a.timestamp?.seconds || 0));
      onUpdate(items);
    },
    (err) => onError?.(err)
  );
}

export async function recordHistoryDoc(uid, video) {
  if (!db || !uid || !video?.videoId) return;
  const ref = doc(db, 'artifacts', appId, 'users', uid, 'history', video.videoId);
  await setDoc(
    ref,
    {
      videoId: video.videoId,
      title: video.title,
      channelTitle: video.channelTitle || 'YouTube',
      thumbnail: video.thumbnail || '',
      genre: video.genre || '',
      singer: video.singer || '',
      timestamp: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function clearHistoryBatch(uid, historyItems) {
  if (!db || !uid || !historyItems?.length) return;
  const batch = writeBatch(db);
  historyItems.forEach((item) => {
    const id = item.id || item.videoId;
    if (id) {
      batch.delete(doc(db, 'artifacts', appId, 'users', uid, 'history', id));
    }
  });
  await batch.commit();
}

// ---------- Caché compartida en Firestore (ahorra cuota entre todos) ----------
function cacheKeyToDocId(rawKey) {
  const normalized = rawKey.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return normalized.slice(0, 120) || 'default';
}

export async function getSharedSearchCache(cacheKey) {
  if (!db) return null;
  try {
    const ref = doc(db, 'artifacts', appId, 'public', 'data', 'searchCache', cacheKeyToDocId(cacheKey));
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data();
    if (!data?.expiresAt || Date.now() > data.expiresAt) return null;
    if (!Array.isArray(data.videos) || data.videos.length === 0) return null;
    return {
      videos: data.videos,
      nextPageToken: data.nextPageToken || null,
    };
  } catch {
    // Si las reglas de Firestore no habilitan caché pública, ignoramos silenciosamente
    return null;
  }
}

export async function setSharedSearchCache(cacheKey, payload, ttlMs) {
  if (!db || !payload?.videos?.length) return;
  try {
    const ref = doc(db, 'artifacts', appId, 'public', 'data', 'searchCache', cacheKeyToDocId(cacheKey));
    await setDoc(ref, {
      videos: payload.videos.slice(0, 40),
      nextPageToken: payload.nextPageToken || null,
      expiresAt: Date.now() + ttlMs,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Si las reglas de Firestore no lo permiten, no rompemos la búsqueda
  }
}

// ---------- Salas en vivo (cola compartida con QR) ----------
export function generateRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i += 1) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

export function normalizeRoomCode(raw) {
  return (raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function roomRef(code) {
  return doc(db, 'artifacts', appId, 'rooms', normalizeRoomCode(code));
}

export async function ensureRoomExists(code, hostUid, initialQueue = [], initialNowPlaying = null) {
  if (!db) throw new Error('Firebase no está configurado');
  const cleanCode = normalizeRoomCode(code);
  if (cleanCode.length < 3) throw new Error('Código de sala inválido');
  const ref = roomRef(cleanCode);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      code: cleanCode,
      hostUid: hostUid || null,
      queue: initialQueue,
      nowPlaying: initialNowPlaying,
      updatedAt: serverTimestamp(),
    });
  }
  return cleanCode;
}

export function subscribeRoom(code, onUpdate, onError) {
  if (!db || !code) return () => {};
  return onSnapshot(
    roomRef(code),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(snap.data());
    },
    (err) => onError?.(err)
  );
}

export async function updateRoomState(code, patch) {
  if (!db || !code) return;
  await setDoc(
    roomRef(code),
    {
      ...patch,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function appendRoomQueueItem(code, queueItem) {
  if (!db || !code) return;
  const ref = roomRef(code);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists() && Array.isArray(snap.data().queue) ? snap.data().queue : [];
    const next = [...current, queueItem];
    if (snap.exists()) {
      tx.update(ref, { queue: next, updatedAt: serverTimestamp() });
    } else {
      tx.set(ref, {
        code: normalizeRoomCode(code),
        queue: next,
        nowPlaying: null,
        updatedAt: serverTimestamp(),
      });
    }
  });
}
