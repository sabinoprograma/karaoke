import {
  Search,
  Heart,
  History as HistoryIcon,
  Moon,
  Sun,
  Mic2,
  ListMusic,
  Link2,
  QrCode,
  Gamepad2,
} from 'lucide-react';

export default function Header({
  searchInput,
  onSearchInputChange,
  onSearchSubmit,
  onGoHome,
  darkMode,
  onToggleDarkMode,
  view,
  onSelectView,
  favoritesCount,
  queueCount,
  onOpenQueue,
  onOpenDirectLink,
  onOpenRoom,
  roomCode,
}) {
  return (
    <header className="sticky top-0 z-50 px-4 py-3 border-b backdrop-blur-xl bg-white/85 border-slate-200 dark:bg-black/85 dark:border-zinc-800 transition-colors">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 sm:gap-4">
        <button
          type="button"
          onClick={onGoHome}
          className="flex items-center gap-2.5 cursor-pointer group shrink-0"
          aria-label="Ir al inicio"
        >
          <div className="w-10 h-10 bg-gradient-to-br from-rose-500 to-orange-500 rounded-xl flex items-center justify-center text-white shadow-lg shadow-rose-500/20 group-hover:scale-105 transition-transform">
            <Mic2 className="w-5 h-5" />
          </div>
          <span className="text-xl font-black tracking-tighter hidden md:block italic bg-clip-text text-transparent bg-gradient-to-r from-rose-500 to-orange-500">
            YT-KARAOKE
          </span>
        </button>

        <form onSubmit={onSearchSubmit} className="flex-1 max-w-lg relative group">
          <input
            type="text"
            placeholder="Buscar canción o artista..."
            value={searchInput}
            onChange={(e) => onSearchInputChange(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 rounded-xl outline-none transition-all border text-sm bg-slate-100/80 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-rose-500 focus:shadow-sm dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-rose-500 dark:focus:bg-zinc-800"
          />
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-zinc-500 group-focus-within:text-rose-500 transition-colors pointer-events-none" />
        </form>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onSelectView(view === 'game' ? 'home' : 'game')}
            title="Modo Juego"
            className={`flex items-center gap-1.5 px-2.5 py-2.5 rounded-xl transition-colors font-bold text-xs ${
              view === 'game'
                ? 'bg-gradient-to-r from-rose-600 to-orange-500 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 hover:text-rose-500 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-rose-400'
            }`}
          >
            <Gamepad2 className="w-5 h-5" />
            <span className="hidden lg:inline">Juego</span>
          </button>

          <button
            type="button"
            onClick={onOpenDirectLink}
            title="Pegar link de YouTube (sin gastar cuota)"
            className="p-2.5 rounded-xl transition-colors text-slate-600 hover:bg-slate-100 hover:text-rose-500 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-rose-400"
          >
            <Link2 className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={onOpenRoom}
            title={roomCode ? `Sala activa: ${roomCode}` : 'Sala en vivo con QR'}
            className={`relative flex items-center gap-1.5 px-2.5 py-2.5 rounded-xl transition-colors font-bold text-xs ${
              roomCode
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                : 'text-slate-600 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <QrCode className="w-5 h-5" />
            {roomCode && <span className="hidden lg:inline tracking-widest">{roomCode}</span>}
          </button>

          <button
            type="button"
            onClick={onOpenQueue}
            title="Cola de reproducción"
            className="relative p-2.5 rounded-xl transition-colors text-slate-600 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ListMusic className="w-5 h-5" />
            {queueCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 bg-rose-600 text-white text-[10px] font-black rounded-full flex items-center justify-center shadow-sm">
                {queueCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleDarkMode}
            title={darkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            className="p-2.5 rounded-xl transition-colors text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>

          <div className="hidden sm:flex gap-1 pl-1.5 ml-1 border-l border-slate-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => onSelectView('favorites')}
              title="Favoritos"
              className={`relative p-2.5 rounded-xl transition-colors ${
                view === 'favorites'
                  ? 'text-rose-500 bg-rose-500/10'
                  : 'text-slate-500 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800/70'
              }`}
            >
              <Heart className="w-5 h-5" />
              {favoritesCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-rose-500 rounded-full ring-2 ring-white dark:ring-black" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onSelectView('history')}
              title="Historial"
              className={`p-2.5 rounded-xl transition-colors ${
                view === 'history'
                  ? 'text-rose-500 bg-rose-500/10'
                  : 'text-slate-500 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800/70'
              }`}
            >
              <HistoryIcon className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
