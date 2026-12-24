import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  Heart,
  ListMusic,
  ListPlus,
  SkipForward,
  Maximize2,
  Mic2,
  User,
} from 'lucide-react';
import { FALLBACK_THUMBNAIL } from '../utils/youtubeUrl';

let ytApiPromise = null;

function loadYouTubeIframeApi() {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previousReady === 'function') previousReady();
      resolve(window.YT);
    };

    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(tag);
    }
  });

  return ytApiPromise;
}

export default function PlayerView({
  currentVideo,
  suggestions,
  queue,
  isFavorite,
  autoPlayNext,
  onToggleAutoPlayNext,
  onBack,
  onPlayVideo,
  onPlayNext,
  onToggleFavorite,
  onAddToQueue,
  onOpenQueue,
}) {
  const playerContainerRef = useRef(null);
  const playerBoxRef = useRef(null);
  const playerRef = useRef(null);
  const onEndedRef = useRef(null);
  const [apiFailed, setApiFailed] = useState(false);

  // Mantenemos siempre fresca la acción de "terminó el video" sin recrear el player
  useEffect(() => {
    onEndedRef.current = () => {
      if (autoPlayNext && queue.length > 0) {
        onPlayNext();
      }
    };
  }, [autoPlayNext, queue.length, onPlayNext]);

  useEffect(() => {
    let cancelled = false;

    const mountPlayer = async () => {
      try {
        const YT = await loadYouTubeIframeApi();
        if (cancelled || !playerContainerRef.current) return;
        setApiFailed(false);

        if (playerRef.current && typeof playerRef.current.loadVideoById === 'function') {
          playerRef.current.loadVideoById(currentVideo.videoId);
          return;
        }

        playerRef.current = new YT.Player(playerContainerRef.current, {
          videoId: currentVideo.videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
          },
          events: {
            onStateChange: (event) => {
              if (event.data === YT.PlayerState.ENDED) {
                onEndedRef.current?.();
              }
            },
          },
        });
      } catch {
        if (!cancelled) setApiFailed(true);
      }
    };

    mountPlayer();

    return () => {
      cancelled = true;
    };
  }, [currentVideo.videoId]);

  useEffect(() => {
    return () => {
      if (playerRef.current && typeof playerRef.current.destroy === 'function') {
        playerRef.current.destroy();
        playerRef.current = null;
      }
    };
  }, []);

  const handleFullscreen = () => {
    const el = playerBoxRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  };

  const nextInQueue = queue[0] || null;

  return (
    <div className="animate-[fade-in_0.35s_ease-out]">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-2 text-slate-500 hover:text-rose-500 dark:text-zinc-400 dark:hover:text-rose-400 text-sm font-bold transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          VOLVER
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleAutoPlayNext}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
              autoPlayNext
                ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-400'
                : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-zinc-900 dark:text-zinc-400 dark:border-zinc-800'
            }`}
          >
            Auto-siguiente: {autoPlayNext ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={handleFullscreen}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border bg-white text-slate-700 border-slate-200 hover:bg-slate-50 dark:bg-zinc-900 dark:text-zinc-200 dark:border-zinc-800 dark:hover:bg-zinc-800 transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            Modo TV
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 space-y-4">
          <div
            ref={playerBoxRef}
            className="aspect-video w-full rounded-2xl overflow-hidden shadow-2xl bg-black ring-1 ring-slate-200 dark:ring-white/10"
          >
            {apiFailed ? (
              <iframe
                src={`https://www.youtube.com/embed/${encodeURIComponent(currentVideo.videoId)}?autoplay=1&rel=0`}
                title={currentVideo.title}
                className="w-full h-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : (
              <div ref={playerContainerRef} className="w-full h-full" />
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="min-w-0">
              {currentVideo.singer && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 mb-2 rounded-full text-xs font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400">
                  <Mic2 className="w-3.5 h-3.5" />
                  Canta: {currentVideo.singer}
                </div>
              )}
              <h2 className="text-xl font-black leading-tight mb-1 text-slate-900 dark:text-zinc-100">
                {currentVideo.title}
              </h2>
              <p className="text-slate-500 dark:text-zinc-400 text-xs font-semibold uppercase tracking-wider">
                {currentVideo.channelTitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {nextInQueue && (
                <button
                  type="button"
                  onClick={onPlayNext}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm bg-slate-900 text-white hover:bg-slate-800 dark:bg-zinc-100 dark:text-black dark:hover:bg-white transition-colors"
                >
                  <SkipForward className="w-4 h-4" />
                  Siguiente
                </button>
              )}

              <button
                type="button"
                onClick={() => onToggleFavorite(currentVideo)}
                className={`flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm transition-all ${
                  isFavorite
                    ? 'bg-rose-600 text-white shadow-lg shadow-rose-600/25'
                    : 'bg-slate-200 text-slate-700 hover:bg-slate-300 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700'
                }`}
              >
                <Heart className={`w-4 h-4 ${isFavorite ? 'fill-current' : ''}`} />
                {isFavorite ? 'GUARDADO' : 'FAVORITOS'}
              </button>
            </div>
          </div>
        </div>

        <aside className="space-y-6">
          {/* Próximos en la cola */}
          <div className="rounded-2xl p-4 border bg-white border-slate-200 dark:bg-zinc-900/60 dark:border-zinc-800">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-black uppercase tracking-widest text-slate-500 dark:text-zinc-400 flex items-center gap-2">
                <ListMusic className="w-4 h-4 text-rose-500" />
                En cola ({queue.length})
              </h3>
              <button
                type="button"
                onClick={onOpenQueue}
                className="text-xs font-bold text-rose-500 hover:underline"
              >
                Gestionar
              </button>
            </div>

            {queue.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-zinc-500 py-3">
                La cola está vacía. Agregá temas para que sigan solos.
              </p>
            ) : (
              <div className="space-y-2.5">
                {queue.slice(0, 4).map((item, idx) => (
                  <div
                    key={item.queueId}
                    className="flex gap-2.5 items-center p-2 rounded-xl bg-slate-50 dark:bg-zinc-900"
                  >
                    <span className="text-xs font-black text-rose-500 w-4 text-center shrink-0">
                      {idx + 1}
                    </span>
                    <img
                      src={item.thumbnail || FALLBACK_THUMBNAIL}
                      alt=""
                      className="w-16 aspect-video rounded-lg object-cover bg-zinc-800 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold line-clamp-1 text-slate-800 dark:text-zinc-100">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1 truncate">
                        <User className="w-3 h-3 shrink-0" />
                        {item.singer || 'Sin nombre'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Sugerencias */}
          <div>
            <h3 className="text-xs font-black uppercase tracking-widest text-slate-500 dark:text-zinc-500 mb-3">
              Sugerencias
            </h3>
            <div className="space-y-2.5">
              {suggestions.slice(0, 5).map((video) => (
                <div
                  key={video.videoId}
                  className="flex gap-2.5 p-2 rounded-xl transition-colors hover:bg-slate-100 dark:hover:bg-zinc-900"
                >
                  <button
                    type="button"
                    onClick={() => onPlayVideo(video)}
                    className="flex gap-2.5 flex-1 min-w-0 text-left"
                  >
                    <div className="w-24 aspect-video rounded-lg overflow-hidden bg-slate-200 dark:bg-zinc-800 shrink-0">
                      <img
                        src={video.thumbnail || FALLBACK_THUMBNAIL}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex-1 min-w-0 flex flex-col justify-center">
                      <h4 className="text-xs font-bold line-clamp-2 leading-tight mb-1 text-slate-800 dark:text-zinc-200">
                        {video.title}
                      </h4>
                      <p className="text-[10px] text-slate-500 dark:text-zinc-500 uppercase truncate">
                        {video.channelTitle}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onAddToQueue(video)}
                    title="Agregar a la cola"
                    className="self-center p-2 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors shrink-0"
                  >
                    <ListPlus className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
