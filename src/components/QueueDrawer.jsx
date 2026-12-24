import { X, Play, ArrowUp, ArrowDown, Trash2, User, ListMusic, QrCode } from 'lucide-react';
import { FALLBACK_THUMBNAIL } from '../utils/youtubeUrl';

export default function QueueDrawer({
  isOpen,
  onClose,
  queue,
  roomCode,
  onPlayNow,
  onMoveItem,
  onRemoveItem,
  onUpdateSinger,
  onClearQueue,
  onOpenRoom,
}) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="relative w-full max-w-md h-full bg-white dark:bg-zinc-950 border-l border-slate-200 dark:border-zinc-800 shadow-2xl flex flex-col">
        <div className="p-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black tracking-tight flex items-center gap-2 text-slate-900 dark:text-zinc-100">
              <ListMusic className="w-5 h-5 text-rose-500" />
              Cola ({queue.length})
            </h2>
            {roomCode ? (
              <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                Sincronizada con sala {roomCode}
              </p>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenRoom();
                }}
                className="text-xs font-semibold text-slate-500 hover:text-rose-500 dark:text-zinc-400 flex items-center gap-1 mt-0.5"
              >
                <QrCode className="w-3.5 h-3.5" />
                Compartir cola con QR
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            aria-label="Cerrar cola"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {queue.length === 0 ? (
            <div className="text-center py-16 px-4 rounded-2xl border-2 border-dashed border-slate-200 dark:border-zinc-800">
              <ListMusic className="w-10 h-10 mx-auto text-slate-300 dark:text-zinc-700 mb-3" />
              <p className="font-bold text-slate-700 dark:text-zinc-300">No hay canciones en la cola</p>
              <p className="text-xs text-slate-500 dark:text-zinc-500 mt-1">
                Tocá el botón + en cualquier video para anotar a quién le toca cantar.
              </p>
            </div>
          ) : (
            queue.map((item, idx) => (
              <div
                key={item.queueId}
                className="p-3 rounded-2xl border bg-slate-50 border-slate-200 dark:bg-zinc-900 dark:border-zinc-800 space-y-2.5"
              >
                <div className="flex gap-3">
                  <div className="relative w-24 aspect-video rounded-lg overflow-hidden bg-slate-200 dark:bg-zinc-800 shrink-0">
                    <img
                      src={item.thumbnail || FALLBACK_THUMBNAIL}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-1 left-1 w-5 h-5 rounded-md bg-black/75 text-white text-[10px] font-black flex items-center justify-center">
                      {idx + 1}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <h3 className="text-xs font-bold line-clamp-2 leading-snug text-slate-900 dark:text-zinc-100">
                      {item.title}
                    </h3>
                    <p className="text-[10px] text-slate-500 dark:text-zinc-400 uppercase truncate mt-1">
                      {item.channelTitle}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <User className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={item.singer || ''}
                      onChange={(e) => onUpdateSinger(item.queueId, e.target.value)}
                      placeholder="Nombre del cantante..."
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg text-xs border bg-white border-slate-200 text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-rose-500 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-200 dark:placeholder:text-zinc-500"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => onPlayNow(item)}
                    title="Reproducir ahora"
                    className="p-2 rounded-lg bg-rose-600 text-white hover:bg-rose-500 transition-colors"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onMoveItem(idx, -1)}
                    disabled={idx === 0}
                    title="Subir"
                    className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onMoveItem(idx, 1)}
                    disabled={idx === queue.length - 1}
                    title="Bajar"
                    className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveItem(item.queueId)}
                    title="Quitar"
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {queue.length > 0 && (
          <div className="p-4 border-t border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClearQueue}
              className="text-xs font-bold text-slate-500 hover:text-rose-500 dark:text-zinc-400 uppercase"
            >
              Vaciar cola
            </button>
            <button
              type="button"
              onClick={() => onPlayNow(queue[0])}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold bg-rose-600 text-white hover:bg-rose-500 transition-colors"
            >
              <Play className="w-4 h-4 fill-current" />
              Cantar siguiente
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
