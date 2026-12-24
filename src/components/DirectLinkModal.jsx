import { useState } from 'react';
import { X, Link2, Loader2, Play, ListPlus, ExternalLink, User } from 'lucide-react';
import {
  extractYouTubeVideoId,
  fetchVideoMetadataOEmbed,
  buildYouTubeSearchUrl,
} from '../utils/youtubeUrl';

export default function DirectLinkModal({
  isOpen,
  onClose,
  defaultSearchQuery,
  defaultSinger,
  onPlayVideo,
  onAddToQueue,
}) {
  const [urlInput, setUrlInput] = useState('');
  const [singer, setSinger] = useState(defaultSinger || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleSubmit = async (mode) => {
    setError('');
    const videoId = extractYouTubeVideoId(urlInput);
    if (!videoId) {
      setError('Pegá un link válido de YouTube (watch, youtu.be, shorts, music) o un ID de 11 caracteres.');
      return;
    }

    setLoading(true);
    try {
      const video = await fetchVideoMetadataOEmbed(videoId);
      const withSinger = { ...video, singer: singer.trim() };
      if (mode === 'queue') {
        await onAddToQueue(withSinger, singer.trim());
      } else {
        await onPlayVideo(withSinger);
      }
      setUrlInput('');
      onClose();
    } catch {
      setError('No pudimos cargar ese video. Revisá el link e intentá de nuevo.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative w-full max-w-md rounded-2xl border bg-white border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 shadow-2xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-black flex items-center gap-2 text-slate-900 dark:text-zinc-100">
              <Link2 className="w-5 h-5 text-rose-500" />
              Pegar link de YouTube
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
              No gasta cuota de API. Ideal si se terminó el límite diario o ya encontraste el video.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-1.5">
              Link o ID de YouTube
            </label>
            <input
              type="text"
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                setError('');
              }}
              placeholder="https://youtu.be/... o https://youtube.com/watch?v=..."
              className="w-full px-3.5 py-2.5 rounded-xl text-sm border bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-rose-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
              autoFocus
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-1.5">
              ¿Quién canta? (opcional)
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={singer}
                onChange={(e) => setSinger(e.target.value)}
                placeholder="Ej: Martina"
                className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-sm border bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-rose-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
            </div>
          </div>

          {error && (
            <p className="text-xs font-semibold text-rose-500 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2">
              {error}
            </p>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => handleSubmit('queue')}
            className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm border border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ListPlus className="w-4 h-4" />}
            A la cola
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => handleSubmit('play')}
            className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
            Reproducir ya
          </button>
        </div>

        <a
          href={buildYouTubeSearchUrl(defaultSearchQuery || 'karaoke argentina')}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-1.5 text-xs font-bold text-slate-500 hover:text-rose-500 dark:text-zinc-400 pt-1"
        >
          Buscar directo en YouTube y copiar el link
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
  );
}
