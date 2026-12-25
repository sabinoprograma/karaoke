import { useEffect, useMemo, useRef, useState } from 'react';
import { FALLBACK_THUMBNAIL } from '../utils/youtubeUrl';
import { playRouletteTick, playLockIn } from '../utils/sfx';

const CARD_WIDTH = 220;
const CARD_GAP = 14;
const ITEM_STRIDE = CARD_WIDTH + CARD_GAP;
const REEL_LENGTH = 56;

function buildReelItems(pool, winner, winIndex, seed) {
  const items = [];
  let state = (seed * 2654435761) >>> 0 || 1337;
  for (let i = 0; i < REEL_LENGTH; i += 1) {
    if (i === winIndex) {
      items.push(winner);
    } else {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      items.push(pool[Math.abs(state) % pool.length]);
    }
  }
  return items;
}

/**
 * Carrusel / ruleta arcade estilo CS:GO con cinemática en Rust WebAssembly.
 * Cada tirada tiene duración aleatoria (2.1s a 5.4s), recorrido variable y
 * frenada impredecible cerca de los bordes para máximo suspenso.
 */
export default function GameRoulette({
  engine,
  songPool,
  winnerSong,
  spinConfig,
  muted,
  onSpinEnd,
}) {
  const viewportRef = useRef(null);
  const trackRef = useRef(null);
  const onSpinEndRef = useRef(onSpinEnd);
  const [lockedSpinId, setLockedSpinId] = useState(null);

  const spinId = spinConfig?.id || 0;
  const winIndex = spinConfig?.winIndex ?? 28;
  const durationSec = spinConfig?.durationSec ?? 3.4;
  const jitterRatio = spinConfig?.jitterRatio ?? 0;

  useEffect(() => {
    onSpinEndRef.current = onSpinEnd;
  }, [onSpinEnd]);

  const reelItems = useMemo(() => {
    if (!winnerSong || songPool.length === 0) return [];
    return buildReelItems(songPool, winnerSong, winIndex, spinId + 1);
  }, [songPool, winnerSong, winIndex, spinId]);

  const locked = lockedSpinId === spinId;

  useEffect(() => {
    if (!engine || !winnerSong || reelItems.length === 0) return undefined;

    const viewportWidth = viewportRef.current?.clientWidth || 720;
    const centerOffset = viewportWidth / 2 - CARD_WIDTH / 2;
    // Puede frenar justo en el borde (suspenso CS:GO!) o centrado
    const jitterPx = jitterRatio * (CARD_WIDTH * 0.46);
    const targetScroll = winIndex * ITEM_STRIDE - centerOffset + jitterPx;

    engine.rouletteStart(0, targetScroll, ITEM_STRIDE, durationSec);

    let rafId = 0;
    let lastTime = performance.now();

    const loop = (now) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const status = engine.rouletteStep(dt);
      const pos = engine.roulettePosition();
      const vel = engine.rouletteVelocity();

      if (trackRef.current) {
        trackRef.current.style.transform = `translate3d(${-pos}px, 0, 0)`;
      }

      if (status === 1) {
        playRouletteTick(vel, muted);
      }

      if (status === 2) {
        setLockedSpinId(spinId);
        playLockIn(muted);
        onSpinEndRef.current?.(winnerSong);
        return;
      }

      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [engine, winnerSong, reelItems, spinId, winIndex, durationSec, jitterRatio, muted]);

  return (
    <div className="relative w-full overflow-hidden rounded-3xl border border-zinc-800 bg-slate-950 py-5 shadow-2xl">
      {/* Viñetas laterales */}
      <div className="pointer-events-none absolute inset-y-0 left-0 w-16 sm:w-28 z-20 bg-gradient-to-r from-slate-950 via-slate-950/85 to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-16 sm:w-28 z-20 bg-gradient-to-l from-slate-950 via-slate-950/85 to-transparent" />

      {/* Aguja central neón */}
      <div className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center justify-between">
        <div className="w-0 h-0 border-l-[10px] border-r-[10px] border-t-[14px] border-l-transparent border-r-transparent border-t-rose-500 drop-shadow-[0_0_10px_rgba(244,63,94,0.9)]" />
        <div className="w-[3px] flex-1 bg-gradient-to-b from-rose-500 via-amber-400 to-rose-500 shadow-[0_0_16px_rgba(244,63,94,0.9)]" />
        <div className="w-0 h-0 border-l-[10px] border-r-[10px] border-b-[14px] border-l-transparent border-r-transparent border-b-rose-500 drop-shadow-[0_0_10px_rgba(244,63,94,0.9)]" />
      </div>

      {/* Pista de cartas GPU */}
      <div ref={viewportRef} className="w-full overflow-hidden">
        <div
          ref={trackRef}
          className="flex items-stretch will-change-transform"
          style={{ gap: `${CARD_GAP}px` }}
        >
          {reelItems.map((song, idx) => {
            const isWinner = locked && idx === winIndex;
            return (
              <div
                key={`${song.videoId}-${idx}`}
                style={{ width: `${CARD_WIDTH}px` }}
                className={`shrink-0 rounded-2xl overflow-hidden border transition-all duration-300 bg-zinc-900 ${
                  isWinner
                    ? 'border-amber-400 ring-2 ring-rose-500 shadow-[0_0_32px_rgba(244,63,94,0.7)] scale-[1.03]'
                    : 'border-zinc-800/90 opacity-85'
                }`}
              >
                <div className="aspect-video bg-zinc-800 relative overflow-hidden">
                  <img
                    src={song.thumbnail || FALLBACK_THUMBNAIL}
                    alt=""
                    className="w-full h-full object-cover"
                    loading="eager"
                  />
                  {song.durationLabel && (
                    <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-white text-[10px] font-bold">
                      {song.durationLabel}
                    </span>
                  )}
                </div>
                <div className="p-2.5 text-left">
                  <p className="text-xs font-black text-zinc-100 line-clamp-2 leading-tight min-h-[2rem]">
                    {song.title}
                  </p>
                  <p className="text-[10px] font-semibold text-zinc-400 truncate uppercase mt-1">
                    {song.channelTitle}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
