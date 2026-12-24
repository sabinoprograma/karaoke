import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { X, QrCode, Copy, Check, LogOut, Loader2, Sparkles } from 'lucide-react';
import { normalizeRoomCode } from '../services/firebase';

export default function RoomModal({
  isOpen,
  onClose,
  roomCode,
  isFirebaseConfigured,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  roomError,
}) {
  const [joinInput, setJoinInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const shareUrl = roomCode
    ? `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(roomCode)}`
    : '';

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignorar si clipboard no está disponible
    }
  };

  const handleCreate = async () => {
    setBusy(true);
    try {
      await onCreateRoom();
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (e) => {
    e.preventDefault();
    const code = normalizeRoomCode(joinInput);
    if (code.length < 3) return;
    setBusy(true);
    try {
      await onJoinRoom(code);
      setJoinInput('');
    } finally {
      setBusy(false);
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
              <QrCode className="w-5 h-5 text-rose-500" />
              Sala en vivo (QR)
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
              Escaneando el QR desde el celu, todos pueden agregar canciones a la misma cola en tiempo real.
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

        {!isFirebaseConfigured ? (
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-medium">
            Para usar salas compartidas en tiempo real necesitás configurar las variables{' '}
            <code className="font-mono">VITE_FIREBASE_*</code> en tu archivo <code className="font-mono">.env</code>.
          </div>
        ) : roomCode ? (
          <div className="space-y-4 text-center">
            <div className="inline-flex flex-col items-center p-4 rounded-2xl bg-white border border-slate-200 shadow-sm">
              <QRCodeSVG value={shareUrl} size={180} includeMargin />
              <span className="mt-2 text-2xl font-black tracking-[0.25em] text-slate-900">
                {roomCode}
              </span>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm bg-slate-900 text-white hover:bg-slate-800 dark:bg-zinc-100 dark:text-black dark:hover:bg-white transition-colors"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Link copiado' : 'Copiar link'}
              </button>
              <button
                type="button"
                onClick={onLeaveRoom}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                Salir
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <button
              type="button"
              disabled={busy}
              onClick={handleCreate}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-bold text-sm bg-gradient-to-r from-rose-600 to-orange-500 text-white shadow-lg shadow-rose-500/20 hover:opacity-95 disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              Crear sala nueva
            </button>

            <div className="relative flex items-center">
              <div className="flex-1 border-t border-slate-200 dark:border-zinc-800" />
              <span className="px-3 text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500">
                o unirse a una
              </span>
              <div className="flex-1 border-t border-slate-200 dark:border-zinc-800" />
            </div>

            <form onSubmit={handleJoin} className="flex gap-2">
              <input
                type="text"
                value={joinInput}
                onChange={(e) => setJoinInput(normalizeRoomCode(e.target.value))}
                placeholder="CÓDIGO (EJ: AB12)"
                className="flex-1 px-3.5 py-2.5 rounded-xl text-sm font-bold tracking-widest uppercase border bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-rose-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
              <button
                type="submit"
                disabled={busy || joinInput.length < 3}
                className="px-5 py-2.5 rounded-xl font-bold text-sm bg-slate-900 text-white hover:bg-slate-800 dark:bg-zinc-100 dark:text-black dark:hover:bg-white disabled:opacity-40"
              >
                Unirme
              </button>
            </form>
          </div>
        )}

        {roomError && (
          <p className="text-xs font-semibold text-rose-500 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2">
            {roomError}
          </p>
        )}
      </div>
    </div>
  );
}
