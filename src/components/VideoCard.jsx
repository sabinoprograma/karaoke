import { Play, Heart, ListPlus } from 'lucide-react';
import { FALLBACK_THUMBNAIL } from '../utils/youtubeUrl';

export default function VideoCard({
  video,
  isFavorite,
  onPlay,
  onToggleFavorite,
  onAddToQueue,
}) {
  return (
    <article className="group relative rounded-2xl overflow-hidden transition-all duration-300 hover:-translate-y-1 hover:shadow-xl bg-white shadow-sm border border-slate-200 dark:bg-zinc-900 dark:border-zinc-800">
      <button
        type="button"
        onClick={() => onPlay(video)}
        className="block w-full relative aspect-video cursor-pointer bg-slate-200 dark:bg-zinc-800 overflow-hidden"
        aria-label={`Reproducir ${video.title}`}
      >
        <img
          src={video.thumbnail || FALLBACK_THUMBNAIL}
          alt={video.title}
          className="w-full h-full object-cover opacity-95 group-hover:opacity-100 group-hover:scale-105 transition-all duration-300"
          loading="lazy"
          onError={(e) => {
            e.currentTarget.src = FALLBACK_THUMBNAIL;
          }}
        />
        <div className="absolute inset-0 bg-black/30 group-hover:bg-black/15 transition-colors flex items-center justify-center">
          <div className="w-12 h-12 bg-rose-600 rounded-full flex items-center justify-center shadow-lg scale-90 group-hover:scale-110 transition-transform">
            <Play className="w-6 h-6 text-white fill-current ml-0.5" />
          </div>
        </div>
        {video.durationLabel && (
          <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded-md bg-black/80 text-white text-[10px] font-bold tracking-wide">
            {video.durationLabel}
          </span>
        )}
      </button>

      <div className="p-4 flex flex-col gap-3">
        <h3 className="text-sm font-bold line-clamp-2 leading-tight min-h-[2.4rem] text-slate-800 dark:text-zinc-100">
          {video.title}
        </h3>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-slate-100 dark:text-zinc-400 dark:bg-zinc-800 px-2 py-1 rounded truncate max-w-[130px]">
            {video.channelTitle}
          </span>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onAddToQueue(video)}
              title="Agregar a la cola"
              className="p-2 rounded-full transition-all text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
            >
              <ListPlus className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => onToggleFavorite(video)}
              title={isFavorite ? 'Quitar de favoritos' : 'Guardar en favoritos'}
              className={`p-2 rounded-full transition-all transform hover:scale-110 active:scale-95 ${
                isFavorite
                  ? 'text-rose-500 bg-rose-500/10'
                  : 'text-slate-400 hover:bg-slate-100 hover:text-rose-500 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-rose-400'
              }`}
            >
              <Heart className={`w-4 h-4 ${isFavorite ? 'fill-current' : ''}`} />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
