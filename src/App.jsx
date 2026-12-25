import { useState, useEffect, useCallback } from 'react';
import {
  Play,
  Heart,
  History as HistoryIcon,
  AlertCircle,
  Loader2,
  ListMusic,
  Link2,
  ExternalLink,
  RefreshCw,
  Gamepad2,
} from 'lucide-react';
import { CATEGORIES } from './data/categories';
import { readStorage, writeStorage } from './utils/cache';
import {
  buildYouTubeSearchUrl,
  fetchVideoMetadataOEmbed,
} from './utils/youtubeUrl';
import {
  initAuth,
  isFirebaseConfigured,
  subscribeFavorites,
  toggleFavoriteDoc,
  subscribeHistory,
  recordHistoryDoc,
  clearHistoryBatch,
  generateRoomCode,
  normalizeRoomCode,
  ensureRoomExists,
  subscribeRoom,
  updateRoomState,
  appendRoomQueueItem,
} from './services/firebase';
import { searchKaraokeVideos, getApiMode, resetExhaustedKeys } from './services/youtube';
import Header from './components/Header';
import CategoryBar from './components/CategoryBar';
import VideoCard from './components/VideoCard';
import PlayerView from './components/PlayerView';
import QueueDrawer from './components/QueueDrawer';
import DirectLinkModal from './components/DirectLinkModal';
import RoomModal from './components/RoomModal';
import GameView from './components/GameView';

function makeQueueId() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function getSourceLabel(source) {
  switch (source) {
    case 'local-cache':
      return 'Desde caché local (0 cuota)';
    case 'shared-cache':
      return 'Desde caché compartida (0 cuota)';
    case 'proxy':
      return 'Listo para cantar · proxy activo';
    case 'youtube-api':
      return 'Listo para cantar';
    default:
      return 'Listo para cantar';
  }
}

export default function App() {
  const [user, setUser] = useState(null);
  const [videos, setVideos] = useState([]);
  const [loading, setLoading] = useState(false);
  const [isFetchingMore, setIsFetchingMore] = useState(false);
  const [nextPageToken, setNextPageToken] = useState(null);
  const [resultSource, setResultSource] = useState('');
  const [currentVideo, setCurrentVideo] = useState(null);

  const [searchInput, setSearchInput] = useState('');
  const [activeSearchQuery, setActiveSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState(CATEGORIES[0]);

  const [favorites, setFavorites] = useState(() =>
    isFirebaseConfigured ? [] : readStorage('favorites', [])
  );
  const [history, setHistory] = useState(() =>
    isFirebaseConfigured ? [] : readStorage('history', [])
  );
  const [localQueue, setLocalQueue] = useState(() => readStorage('queue', []));
  const [roomQueue, setRoomQueue] = useState([]);
  const [roomCode, setRoomCode] = useState('');
  const [roomError, setRoomError] = useState('');
  const [defaultSinger, setDefaultSinger] = useState(() => readStorage('defaultSinger', ''));

  const [darkMode, setDarkMode] = useState(() => readStorage('darkMode', true));
  const [autoPlayNext, setAutoPlayNext] = useState(() => readStorage('autoPlayNext', true));
  const [view, setView] = useState('home');
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);

  const [queueOpen, setQueueOpen] = useState(false);
  const [directLinkOpen, setDirectLinkOpen] = useState(false);
  const [roomOpen, setRoomOpen] = useState(false);

  const queue = roomCode ? roomQueue : localQueue;

  const showToast = useCallback((message, action = null) => {
    setToast({ message, action, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  // Sincronizar clase .dark en <html> y theme-color
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    writeStorage('darkMode', darkMode);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', darkMode ? '#09090b' : '#f8fafc');
  }, [darkMode]);

  useEffect(() => {
    writeStorage('autoPlayNext', autoPlayNext);
  }, [autoPlayNext]);

  useEffect(() => {
    writeStorage('queue', localQueue);
  }, [localQueue]);

  useEffect(() => {
    writeStorage('defaultSinger', defaultSinger);
  }, [defaultSinger]);

  // Persistir favs/history localmente si Firebase no está configurado
  useEffect(() => {
    if (!isFirebaseConfigured) writeStorage('favorites', favorites);
  }, [favorites]);

  useEffect(() => {
    if (!isFirebaseConfigured) writeStorage('history', history);
  }, [history]);

  // Auth de Firebase
  useEffect(() => {
    const unsubscribe = initAuth(setUser);
    return () => unsubscribe();
  }, []);

  // Suscripción a favoritos e historial en Firestore
  useEffect(() => {
    if (!isFirebaseConfigured || !user) return undefined;
    const unsubFavs = subscribeFavorites(user.uid, setFavorites, (err) =>
      console.error('Error en tiempo real favoritos:', err)
    );
    const unsubHist = subscribeHistory(user.uid, setHistory, (err) =>
      console.error('Error en tiempo real historial:', err)
    );
    return () => {
      unsubFavs();
      unsubHist();
    };
  }, [user]);

  // Suscripción a la sala compartida en vivo
  useEffect(() => {
    if (!isFirebaseConfigured || !roomCode) {
      setRoomQueue([]);
      return undefined;
    }
    setRoomError('');
    const unsub = subscribeRoom(
      roomCode,
      (data) => {
        if (!data) {
          setRoomError('La sala no existe o fue eliminada.');
          setRoomQueue([]);
          return;
        }
        setRoomQueue(Array.isArray(data.queue) ? data.queue : []);
      },
      (err) => {
        console.error('Error sala en vivo:', err);
        setRoomError('No se pudo sincronizar la sala. Revisá tus reglas de Firestore.');
      }
    );
    return () => unsub();
  }, [roomCode]);

  // Leer ?room= y ?v= al abrir la app + manejar botón Atrás del navegador
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialRoom = normalizeRoomCode(params.get('room'));
    const initialVideoId = params.get('v');

    if (initialRoom && initialRoom.length >= 3 && isFirebaseConfigured) {
      setRoomCode(initialRoom);
      showToast(`Conectado a sala ${initialRoom}`);
    }

    if (initialVideoId && /^[a-zA-Z0-9_-]{11}$/.test(initialVideoId)) {
      fetchVideoMetadataOEmbed(initialVideoId).then((video) => {
        setCurrentVideo(video);
        setView('player');
      });
    }

    const handlePopState = () => {
      const nextParams = new URLSearchParams(window.location.search);
      const vid = nextParams.get('v');
      if (!vid) {
        setView((prev) => (prev === 'player' ? 'home' : prev));
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [showToast]);

  const updateUrlVideoParam = useCallback((videoId) => {
    const url = new URL(window.location.href);
    if (videoId) {
      url.searchParams.set('v', videoId);
      window.history.pushState({ view: 'player', v: videoId }, '', url.toString());
    } else if (url.searchParams.has('v')) {
      url.searchParams.delete('v');
      window.history.pushState({ view: 'home' }, '', url.toString());
    }
  }, []);

  const updateUrlRoomParam = useCallback((code) => {
    const url = new URL(window.location.href);
    if (code) {
      url.searchParams.set('room', code);
    } else {
      url.searchParams.delete('room');
    }
    window.history.replaceState(window.history.state, '', url.toString());
  }, []);

  const loadVideos = useCallback(
    async ({ query, isLoadMore = false, genreLabel = '', isCategory = false }) => {
      if (isLoadMore) {
        if (!nextPageToken || isFetchingMore) return;
        setIsFetchingMore(true);
      } else {
        setLoading(true);
        setError(null);
        setNextPageToken(null);
      }

      try {
        const result = await searchKaraokeVideos({
          query,
          pageToken: isLoadMore ? nextPageToken : null,
          genreLabel,
          isCategory,
          useSharedCache: isFirebaseConfigured,
        });

        setVideos((prev) => {
          if (!isLoadMore) return result.videos;
          const existing = new Set(prev.map((v) => v.videoId));
          const uniqueNew = result.videos.filter((v) => !existing.has(v.videoId));
          return [...prev, ...uniqueNew];
        });
        setNextPageToken(result.nextPageToken || null);
        setResultSource(result.source);
      } catch (err) {
        if (!isLoadMore) {
          setError(err.message || 'Error en la búsqueda');
          setVideos([]);
        } else {
          showToast(err.message || 'No se pudieron cargar más resultados');
        }
      } finally {
        if (isLoadMore) setIsFetchingMore(false);
        else setLoading(false);
      }
    },
    [nextPageToken, isFetchingMore, showToast]
  );

  // Cargar categoría inicial y al cambiar categoría
  useEffect(() => {
    if (!activeSearchQuery) {
      loadVideos({
        query: activeCategory.query,
        genreLabel: activeCategory.name,
        isCategory: true,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory, activeSearchQuery]);

  const handleGoHome = () => {
    setView('home');
    setSearchInput('');
    setActiveSearchQuery('');
    setActiveCategory(CATEGORIES[0]);
    updateUrlVideoParam(null);
  };

  const handleSelectCategory = (cat) => {
    setActiveSearchQuery('');
    setSearchInput('');
    setActiveCategory(cat);
    setView('home');
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    const cleaned = searchInput.trim();
    if (!cleaned) {
      setActiveSearchQuery('');
      return;
    }
    setActiveSearchQuery(cleaned);
    setView('home');
    updateUrlVideoParam(null);
    loadVideos({ query: cleaned, genreLabel: 'Búsqueda', isCategory: false });
  };

  const handleRetrySearch = () => {
    resetExhaustedKeys();
    if (activeSearchQuery) {
      loadVideos({ query: activeSearchQuery, genreLabel: 'Búsqueda', isCategory: false });
    } else {
      loadVideos({
        query: activeCategory.query,
        genreLabel: activeCategory.name,
        isCategory: true,
      });
    }
  };

  const handleLoadMore = () => {
    loadVideos({
      query: activeSearchQuery || activeCategory.query,
      isLoadMore: true,
      genreLabel: activeSearchQuery ? 'Búsqueda' : activeCategory.name,
      isCategory: !activeSearchQuery,
    });
  };

  const playVideo = useCallback(
    async (video) => {
      if (!video?.videoId) return;
      setCurrentVideo(video);
      setView('player');
      updateUrlVideoParam(video.videoId);

      if (roomCode && isFirebaseConfigured) {
        updateRoomState(roomCode, { nowPlaying: video }).catch(() => {});
      }

      if (isFirebaseConfigured && user) {
        try {
          await recordHistoryDoc(user.uid, video);
        } catch (err) {
          console.error('Error guardando historial:', err);
        }
      } else {
        setHistory((prev) => {
          const filtered = prev.filter((item) => item.videoId !== video.videoId);
          return [{ ...video, id: video.videoId, playedAt: Date.now() }, ...filtered].slice(0, 50);
        });
      }
    },
    [roomCode, user, updateUrlVideoParam]
  );

  const persistQueue = useCallback(
    async (nextQueue) => {
      if (roomCode && isFirebaseConfigured) {
        setRoomQueue(nextQueue);
        await updateRoomState(roomCode, { queue: nextQueue });
      } else {
        setLocalQueue(nextQueue);
      }
    },
    [roomCode]
  );

  const handleAddToQueue = useCallback(
    async (video, singerOverride = null) => {
      const singer = (singerOverride ?? video.singer ?? defaultSinger ?? '').trim();
      const item = {
        queueId: makeQueueId(),
        videoId: video.videoId,
        title: video.title,
        channelTitle: video.channelTitle || 'YouTube',
        thumbnail: video.thumbnail || '',
        genre: video.genre || '',
        singer,
      };

      if (roomCode && isFirebaseConfigured) {
        try {
          await appendRoomQueueItem(roomCode, item);
        } catch (err) {
          console.error('Error agregando a sala:', err);
          showToast('No se pudo agregar a la sala');
          return;
        }
      } else {
        setLocalQueue((prev) => [...prev, item]);
      }

      showToast('Agregado a la cola', {
        label: 'Ver cola',
        onClick: () => setQueueOpen(true),
      });
    },
    [defaultSinger, roomCode, showToast]
  );

  const handlePlayFromQueue = useCallback(
    async (item) => {
      const nextQueue = queue.filter((q) => q.queueId !== item.queueId);
      await persistQueue(nextQueue).catch(() => {});
      await playVideo(item);
      setQueueOpen(false);
    },
    [queue, persistQueue, playVideo]
  );

  const handlePlayNextInQueue = useCallback(async () => {
    if (queue.length === 0) return;
    const [nextItem, ...rest] = queue;
    await persistQueue(rest).catch(() => {});
    await playVideo(nextItem);
  }, [queue, persistQueue, playVideo]);

  const handleMoveQueueItem = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= queue.length) return;
    const copy = [...queue];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    persistQueue(copy).catch(() => showToast('No se pudo reordenar la cola'));
  };

  const handleRemoveQueueItem = (queueId) => {
    const next = queue.filter((item) => item.queueId !== queueId);
    persistQueue(next).catch(() => showToast('No se pudo quitar de la cola'));
  };

  const handleUpdateQueueSinger = (queueId, singer) => {
    if (singer.trim()) setDefaultSinger(singer.trim());
    const next = queue.map((item) => (item.queueId === queueId ? { ...item, singer } : item));
    persistQueue(next).catch(() => {});
  };

  const handleClearQueue = () => {
    if (!window.confirm('¿Vaciar toda la cola de reproducción?')) return;
    persistQueue([]).catch(() => showToast('No se pudo vaciar la cola'));
  };

  const handleToggleFavorite = async (video) => {
    const videoId = video.videoId;
    const exists = favorites.some((f) => f.videoId === videoId || f.id === videoId);

    if (isFirebaseConfigured && user) {
      try {
        await toggleFavoriteDoc(user.uid, video, exists);
      } catch (err) {
        console.error('Error al modificar favoritos:', err);
        showToast('No se pudo actualizar favoritos');
      }
    } else {
      setFavorites((prev) =>
        exists
          ? prev.filter((f) => f.videoId !== videoId)
          : [{ ...video, id: videoId }, ...prev]
      );
    }
  };

  const handleClearHistory = async () => {
    if (history.length === 0) return;
    if (!window.confirm('¿Limpiar todo el historial?')) return;

    if (isFirebaseConfigured && user) {
      try {
        await clearHistoryBatch(user.uid, history);
        showToast('Historial limpio');
      } catch (err) {
        console.error('Error limpiando historial:', err);
        showToast('No se pudo limpiar el historial');
      }
    } else {
      setHistory([]);
    }
  };

  const handleCreateRoom = async () => {
    setRoomError('');
    try {
      const code = generateRoomCode();
      await ensureRoomExists(code, user?.uid || null, localQueue, currentVideo);
      setRoomCode(code);
      updateUrlRoomParam(code);
      showToast(`Sala ${code} creada`);
    } catch (err) {
      setRoomError(err.message || 'No se pudo crear la sala');
    }
  };

  const handleJoinRoom = async (code) => {
    setRoomError('');
    try {
      await ensureRoomExists(code, null, [], null);
      setRoomCode(code);
      updateUrlRoomParam(code);
      showToast(`Te uniste a la sala ${code}`);
    } catch (err) {
      setRoomError(err.message || 'No se pudo entrar a la sala');
    }
  };

  const handleLeaveRoom = () => {
    setRoomCode('');
    setRoomError('');
    updateUrlRoomParam('');
    showToast('Saliste de la sala en vivo');
  };

  const isFav = (videoId) => favorites.some((f) => f.videoId === videoId || f.id === videoId);
  const apiStatus = getApiMode();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-black dark:text-zinc-100 transition-colors duration-200">
      <Header
        searchInput={searchInput}
        onSearchInputChange={setSearchInput}
        onSearchSubmit={handleSearchSubmit}
        onGoHome={handleGoHome}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((prev) => !prev)}
        view={view}
        onSelectView={(nextView) => {
          setView(nextView);
          if (nextView !== 'player') updateUrlVideoParam(null);
        }}
        favoritesCount={favorites.length}
        queueCount={queue.length}
        onOpenQueue={() => setQueueOpen(true)}
        onOpenDirectLink={() => setDirectLinkOpen(true)}
        onOpenRoom={() => setRoomOpen(true)}
        roomCode={roomCode}
      />

      {view === 'home' && (
        <CategoryBar
          categories={CATEGORIES}
          activeCategoryId={activeCategory.id}
          isSearchActive={Boolean(activeSearchQuery)}
          onSelectCategory={handleSelectCategory}
        />
      )}

      <main className="max-w-7xl mx-auto px-4 py-6 mb-24 sm:mb-10">
        {view === 'game' && (
          <GameView
            videos={videos}
            favorites={favorites}
            history={history}
            queue={queue}
            onBack={() => {
              setView('home');
              updateUrlVideoParam(null);
            }}
          />
        )}

        {view === 'player' && currentVideo && (
          <PlayerView
            currentVideo={currentVideo}
            suggestions={videos.filter((v) => v.videoId !== currentVideo.videoId)}
            queue={queue}
            isFavorite={isFav(currentVideo.videoId)}
            autoPlayNext={autoPlayNext}
            onToggleAutoPlayNext={() => setAutoPlayNext((prev) => !prev)}
            onBack={() => {
              setView('home');
              updateUrlVideoParam(null);
            }}
            onPlayVideo={playVideo}
            onPlayNext={handlePlayNextInQueue}
            onToggleFavorite={handleToggleFavorite}
            onAddToQueue={(video) => handleAddToQueue(video)}
            onOpenQueue={() => setQueueOpen(true)}
          />
        )}

        {view === 'home' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
              <div>
                <h1 className="text-2xl font-black tracking-tight uppercase">
                  {activeSearchQuery ? `Resultados: ${activeSearchQuery}` : activeCategory.name}
                </h1>
                <p className="text-xs text-slate-500 dark:text-zinc-500 font-medium mt-1">
                  {loading
                    ? 'Buscando karaokes en YouTube...'
                    : error
                    ? 'Podés pegar cualquier link de YouTube sin gastar cuota'
                    : getSourceLabel(resultSource)}
                  {apiStatus.mode === 'direct' && apiStatus.totalKeys > 1 && !loading && (
                    <span className="ml-2 text-[11px] opacity-80">
                      ({apiStatus.healthyKeys}/{apiStatus.totalKeys} keys activas)
                    </span>
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {loading && <Loader2 className="w-5 h-5 text-rose-500 animate-spin" />}
                <button
                  type="button"
                  onClick={() => setDirectLinkOpen(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border bg-white border-slate-200 text-slate-700 hover:border-rose-400 hover:text-rose-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300 dark:hover:border-rose-500/50 dark:hover:text-rose-400 transition-colors"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Pegar link (0 cuota)
                </button>
              </div>
            </div>

            {error && (
              <div className="mb-8 p-6 bg-rose-500/10 border border-rose-500/20 rounded-2xl flex flex-col items-center gap-3 text-rose-600 dark:text-rose-400 text-center">
                <AlertCircle className="w-8 h-8" />
                <div>
                  <p className="font-black uppercase tracking-tight">No se pudo cargar la búsqueda</p>
                  <p className="opacity-85 text-xs mt-1 max-w-lg">{error}</p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
                  <button
                    type="button"
                    onClick={handleRetrySearch}
                    className="flex items-center gap-1.5 px-5 py-2.5 bg-rose-600 text-white rounded-xl text-xs font-bold hover:bg-rose-500"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Reintentar
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirectLinkOpen(true)}
                    className="flex items-center gap-1.5 px-5 py-2.5 bg-slate-900 text-white dark:bg-zinc-100 dark:text-black rounded-xl text-xs font-bold"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    Pegar link directo
                  </button>
                  <a
                    href={buildYouTubeSearchUrl(activeSearchQuery || activeCategory.query)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 px-5 py-2.5 border border-rose-500/30 rounded-xl text-xs font-bold hover:bg-rose-500/10"
                  >
                    Buscar en YouTube
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
              {loading && videos.length === 0
                ? [...Array(8)].map((_, i) => (
                    <div key={i} className="animate-pulse space-y-3">
                      <div className="aspect-video bg-slate-200 dark:bg-zinc-800/70 rounded-2xl" />
                      <div className="h-4 bg-slate-200 dark:bg-zinc-800/70 rounded-lg w-3/4" />
                      <div className="h-3 bg-slate-200 dark:bg-zinc-800/70 rounded-lg w-1/2" />
                    </div>
                  ))
                : videos.map((video) => (
                    <VideoCard
                      key={video.videoId}
                      video={video}
                      isFavorite={isFav(video.videoId)}
                      onPlay={playVideo}
                      onToggleFavorite={handleToggleFavorite}
                      onAddToQueue={(v) => handleAddToQueue(v)}
                    />
                  ))}
            </div>

            {!loading && nextPageToken && (
              <div className="flex justify-center mt-10 mb-6">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={isFetchingMore}
                  className="flex items-center gap-3 px-8 py-3.5 rounded-2xl font-bold text-sm transition-all active:scale-95 border bg-white border-slate-200 text-slate-800 hover:bg-slate-100 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-800 shadow-sm disabled:opacity-50"
                >
                  {isFetchingMore ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      CARGANDO...
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 rotate-90" />
                      VER MÁS RESULTADOS
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}

        {(view === 'favorites' || view === 'history') && (
          <div className="animate-[fade-in_0.3s_ease-out]">
            <div className="flex items-center justify-between mb-8">
              <h1 className="text-2xl font-black flex items-center gap-3 uppercase">
                {view === 'favorites' ? (
                  <Heart className="w-6 h-6 text-rose-500" />
                ) : (
                  <HistoryIcon className="w-6 h-6 text-rose-500" />
                )}
                {view === 'favorites' ? 'Tus favoritos' : 'Historial'}
              </h1>
              {view === 'history' && history.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearHistory}
                  className="text-xs font-bold text-slate-500 hover:text-rose-500 dark:text-zinc-400 uppercase"
                >
                  Limpiar
                </button>
              )}
            </div>

            {(view === 'favorites' ? favorites : history).length === 0 ? (
              <div className="text-center py-20 rounded-3xl border-2 border-dashed bg-white/50 border-slate-200 dark:bg-zinc-900/20 dark:border-zinc-800">
                <p className="text-slate-500 dark:text-zinc-400 font-medium">
                  No hay canciones acá todavía
                </p>
                <button
                  type="button"
                  onClick={() => setView('home')}
                  className="mt-4 text-rose-500 text-xs font-black uppercase hover:underline"
                >
                  Explorar
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
                {(view === 'favorites' ? favorites : history).map((video) => (
                  <VideoCard
                    key={video.videoId || video.id}
                    video={video}
                    isFavorite={isFav(video.videoId)}
                    onPlay={playVideo}
                    onToggleFavorite={handleToggleFavorite}
                    onAddToQueue={(v) => handleAddToQueue(v)}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Navegación inferior móvil */}
      <footer className="fixed bottom-0 left-0 right-0 z-40 sm:hidden border-t px-4 py-2.5 flex justify-around items-center bg-white/95 border-slate-200 dark:bg-black/95 dark:border-zinc-800 backdrop-blur-lg">
        <button
          type="button"
          onClick={() => {
            setView('home');
            updateUrlVideoParam(null);
          }}
          className={`flex flex-col items-center gap-1 ${
            view === 'home' ? 'text-rose-500' : 'text-slate-500 dark:text-zinc-500'
          }`}
        >
          <Play className="w-5 h-5" />
          <span className="text-[10px] font-bold">Inicio</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setView('game');
            updateUrlVideoParam(null);
          }}
          className={`flex flex-col items-center gap-1 ${
            view === 'game' ? 'text-rose-500' : 'text-slate-500 dark:text-zinc-500'
          }`}
        >
          <Gamepad2 className="w-5 h-5" />
          <span className="text-[10px] font-bold">Juego</span>
        </button>

        <button
          type="button"
          onClick={() => setQueueOpen(true)}
          className="relative flex flex-col items-center gap-1 text-slate-500 dark:text-zinc-500"
        >
          <ListMusic className="w-5 h-5" />
          {queue.length > 0 && (
            <span className="absolute -top-1 right-0 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-black flex items-center justify-center">
              {queue.length}
            </span>
          )}
          <span className="text-[10px] font-bold">Cola</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setView('favorites');
            updateUrlVideoParam(null);
          }}
          className={`flex flex-col items-center gap-1 ${
            view === 'favorites' ? 'text-rose-500' : 'text-slate-500 dark:text-zinc-500'
          }`}
        >
          <Heart className="w-5 h-5" />
          <span className="text-[10px] font-bold">Favs</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setView('history');
            updateUrlVideoParam(null);
          }}
          className={`flex flex-col items-center gap-1 ${
            view === 'history' ? 'text-rose-500' : 'text-slate-500 dark:text-zinc-500'
          }`}
        >
          <HistoryIcon className="w-5 h-5" />
          <span className="text-[10px] font-bold">Historial</span>
        </button>
      </footer>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-2xl shadow-xl border bg-slate-900 text-white border-slate-700 dark:bg-zinc-100 dark:text-black dark:border-zinc-300 flex items-center gap-3 text-xs font-bold animate-[slide-up_0.25s_ease-out]">
          <span>{toast.message}</span>
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                toast.action.onClick();
                setToast(null);
              }}
              className="text-rose-400 dark:text-rose-600 underline underline-offset-2"
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}

      <QueueDrawer
        isOpen={queueOpen}
        onClose={() => setQueueOpen(false)}
        queue={queue}
        roomCode={roomCode}
        onPlayNow={handlePlayFromQueue}
        onMoveItem={handleMoveQueueItem}
        onRemoveItem={handleRemoveQueueItem}
        onUpdateSinger={handleUpdateQueueSinger}
        onClearQueue={handleClearQueue}
        onOpenRoom={() => setRoomOpen(true)}
      />

      <DirectLinkModal
        isOpen={directLinkOpen}
        onClose={() => setDirectLinkOpen(false)}
        defaultSearchQuery={activeSearchQuery || activeCategory.query}
        defaultSinger={defaultSinger}
        onPlayVideo={playVideo}
        onAddToQueue={handleAddToQueue}
      />

      <RoomModal
        isOpen={roomOpen}
        onClose={() => setRoomOpen(false)}
        roomCode={roomCode}
        isFirebaseConfigured={isFirebaseConfigured}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        onLeaveRoom={handleLeaveRoom}
        roomError={roomError}
      />
    </div>
  );
}
