import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  Gamepad2,
  Mic,
  MicOff,
  Plus,
  Trash2,
  Shuffle,
  Play,
  Trophy,
  Sparkles,
  RotateCcw,
  CheckCircle2,
  Maximize2,
  Flag,
} from 'lucide-react';
import { readStorage, writeStorage } from '../utils/cache';
import { FALLBACK_THUMBNAIL } from '../utils/youtubeUrl';
import {
  generateFictitiousScore,
  getScoreVerdict,
  startMicMonitor,
} from '../utils/micScorer';
import { isLikelyJunkKaraokeTitle } from '../services/youtube';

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
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(tag);
    }
  });

  return ytApiPromise;
}

function dedupeVideos(list) {
  const seen = new Set();
  return list.filter((v) => {
    if (!v?.videoId || seen.has(v.videoId)) return false;
    seen.add(v.videoId);
    return true;
  });
}

export default function GameView({ videos, favorites, history, queue = [], onBack }) {
  const [phase, setPhase] = useState('setup'); // setup | roulette | singing | scoring | podium
  const [players, setPlayers] = useState(() => readStorage('gamePlayers', ['Jugador 1', 'Jugador 2']));
  const [newPlayer, setNewPlayer] = useState('');
  const [rounds, setRounds] = useState(2);
  const [poolSource, setPoolSource] = useState(() => (queue.length >= 2 ? 'queue' : 'mix')); // queue | mix | current | favorites | history
  const [useMic, setUseMic] = useState(true);

  const [turnIndex, setTurnIndex] = useState(0);
  const [scores, setScores] = useState({}); // { [playerName]: { total, turns: [{ song, score }] } }
  const [usedVideoIds, setUsedVideoIds] = useState([]);

  const [spinning, setSpinning] = useState(false);
  const [selectedSong, setSelectedSong] = useState(null);

  const [micLevel, setMicLevel] = useState(0);
  const [micStatus, setMicStatus] = useState('idle'); // idle | active | denied | off
  const [lastResult, setLastResult] = useState(null);
  const [displayScore, setDisplayScore] = useState(0);

  const micSessionRef = useRef(null);
  const playerContainerRef = useRef(null);
  const playerBoxRef = useRef(null);
  const ytPlayerRef = useRef(null);
  const finishTurnRef = useRef(null);

  useEffect(() => {
    writeStorage('gamePlayers', players);
  }, [players]);

  const songPool = useMemo(() => {
    const raw =
      poolSource === 'queue'
        ? dedupeVideos(queue)
        : poolSource === 'current'
        ? dedupeVideos(videos)
        : poolSource === 'favorites'
        ? dedupeVideos(favorites)
        : poolSource === 'history'
        ? dedupeVideos(history)
        : dedupeVideos([...queue, ...videos, ...favorites, ...history]);

    if (poolSource === 'queue') return raw;
    const clean = raw.filter((v) => !isLikelyJunkKaraokeTitle(v.title));
    return clean.length > 0 ? clean : raw;
  }, [poolSource, queue, videos, favorites, history]);

  const totalTurns = players.length * rounds;
  const currentPlayer = players[turnIndex % Math.max(players.length, 1)] || '';
  const currentRound = Math.floor(turnIndex / Math.max(players.length, 1)) + 1;

  const ranking = useMemo(() => {
    return players
      .map((name) => {
        const entry = scores[name] || { total: 0, turns: [] };
        return {
          name,
          total: entry.total,
          turns: entry.turns,
          avg: entry.turns.length ? Math.round(entry.total / entry.turns.length) : 0,
        };
      })
      .sort((a, b) => b.total - a.total);
  }, [players, scores]);

  const pickRandomSong = (excludeIds) => {
    if (songPool.length === 0) return null;
    const unused = songPool.filter((v) => !excludeIds.includes(v.videoId));
    const candidates = unused.length > 0 ? unused : songPool;
    return candidates[Math.floor(Math.random() * candidates.length)];
  };

  const spinRoulette = (excludeIds = usedVideoIds) => {
    if (songPool.length === 0) return;
    setSpinning(true);
    let ticks = 0;
    const maxTicks = 12;
    const interval = window.setInterval(() => {
      ticks += 1;
      const preview = songPool[Math.floor(Math.random() * songPool.length)];
      setSelectedSong(preview);
      if (ticks >= maxTicks) {
        window.clearInterval(interval);
        const finalSong = pickRandomSong(excludeIds);
        setSelectedSong(finalSong);
        setSpinning(false);
      }
    }, 95);
  };

  const handleAddPlayer = (e) => {
    e.preventDefault();
    const trimmed = newPlayer.trim();
    if (!trimmed) return;
    if (players.some((p) => p.toLowerCase() === trimmed.toLowerCase())) {
      setNewPlayer('');
      return;
    }
    setPlayers((prev) => [...prev, trimmed]);
    setNewPlayer('');
  };

  const handleRemovePlayer = (name) => {
    setPlayers((prev) => prev.filter((p) => p !== name));
  };

  const startNewGame = () => {
    if (players.length === 0 || songPool.length === 0) return;
    const initScores = {};
    players.forEach((p) => {
      initScores[p] = { total: 0, turns: [] };
    });
    setScores(initScores);
    setTurnIndex(0);
    setUsedVideoIds([]);
    setLastResult(null);
    setPhase('roulette');
    spinRoulette([]);
  };

  const stopMicAndPlayer = () => {
    let result = null;
    if (micSessionRef.current) {
      result = micSessionRef.current.stop();
      micSessionRef.current = null;
    }
    setMicLevel(0);
    if (ytPlayerRef.current && typeof ytPlayerRef.current.destroy === 'function') {
      ytPlayerRef.current.destroy();
      ytPlayerRef.current = null;
    }
    return result;
  };

  const finishCurrentTurn = () => {
    const micScore = stopMicAndPlayer();
    const finalScore = micScore || generateFictitiousScore();

    setLastResult({
      player: currentPlayer,
      song: selectedSong,
      ...finalScore,
    });

    setScores((prev) => {
      const current = prev[currentPlayer] || { total: 0, turns: [] };
      return {
        ...prev,
        [currentPlayer]: {
          total: current.total + finalScore.total,
          turns: [...current.turns, { song: selectedSong, score: finalScore.total }],
        },
      };
    });

    setDisplayScore(0);
    setPhase('scoring');
  };

  useEffect(() => {
    finishTurnRef.current = finishCurrentTurn;
  });

  // Animar el número de puntaje al entrar en 'scoring'
  useEffect(() => {
    if (phase !== 'scoring' || !lastResult) return undefined;
    const target = lastResult.total;
    let current = 0;
    const step = Math.max(1, Math.ceil(target / 22));
    const timer = window.setInterval(() => {
      current += step;
      if (current >= target) {
        setDisplayScore(target);
        window.clearInterval(timer);
      } else {
        setDisplayScore(current);
      }
    }, 35);
    return () => window.clearInterval(timer);
  }, [phase, lastResult]);

  // Montar YouTube player + Micrófono durante 'singing'
  useEffect(() => {
    if (phase !== 'singing' || !selectedSong) return undefined;
    let cancelled = false;

    const setup = async () => {
      if (useMic) {
        try {
          const monitor = await startMicMonitor((lvl) => {
            if (!cancelled) setMicLevel(lvl);
          });
          if (cancelled) {
            monitor.stop();
          } else {
            micSessionRef.current = monitor;
            setMicStatus('active');
          }
        } catch {
          if (!cancelled) setMicStatus('denied');
        }
      } else {
        setMicStatus('off');
      }

      try {
        const YT = await loadYouTubeIframeApi();
        if (cancelled || !playerContainerRef.current) return;
        ytPlayerRef.current = new YT.Player(playerContainerRef.current, {
          videoId: selectedSong.videoId,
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
                finishTurnRef.current?.();
              }
            },
          },
        });
      } catch {
        // Fallback silencioso si falla la API de iframe
      }
    };

    setup();

    return () => {
      cancelled = true;
      stopMicAndPlayer();
    };
  }, [phase, selectedSong, useMic]);

  const handleStartSinging = () => {
    if (!selectedSong) return;
    setUsedVideoIds((prev) => [...prev, selectedSong.videoId]);
    setPhase('singing');
  };

  const handleAdjustScore = (delta) => {
    if (!lastResult) return;
    const clamped = Math.min(100, Math.max(0, lastResult.total + delta));
    const realDelta = clamped - lastResult.total;
    if (realDelta === 0) return;

    setLastResult((prev) => (prev ? { ...prev, total: clamped } : prev));
    setDisplayScore(clamped);
    setScores((prev) => {
      const entry = prev[lastResult.player];
      if (!entry) return prev;
      const updatedTurns = [...entry.turns];
      if (updatedTurns.length > 0) {
        const lastIdx = updatedTurns.length - 1;
        updatedTurns[lastIdx] = { ...updatedTurns[lastIdx], score: clamped };
      }
      return {
        ...prev,
        [lastResult.player]: {
          total: entry.total + realDelta,
          turns: updatedTurns,
        },
      };
    });
  };

  const handleNextTurn = () => {
    const nextIdx = turnIndex + 1;
    if (nextIdx >= totalTurns) {
      setPhase('podium');
      return;
    }
    setTurnIndex(nextIdx);
    setPhase('roulette');
    spinRoulette(usedVideoIds);
  };

  const handleFullscreen = () => {
    const el = playerBoxRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  };

  const handleExitGame = () => {
    stopMicAndPlayer();
    onBack();
  };

  const verdict = lastResult ? getScoreVerdict(lastResult.total) : null;

  return (
    <div className="animate-[fade-in_0.3s_ease-out] max-w-4xl mx-auto">
      <div className="flex items-center justify-between gap-3 mb-6">
        <button
          type="button"
          onClick={handleExitGame}
          className="flex items-center gap-2 text-slate-500 hover:text-rose-500 dark:text-zinc-400 dark:hover:text-rose-400 text-sm font-bold transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          SALIR DEL JUEGO
        </button>

        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-gradient-to-r from-rose-500/15 to-orange-500/15 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs font-black uppercase tracking-wider">
          <Gamepad2 className="w-4 h-4" />
          Modo Juego
        </div>
      </div>

      {/* FASE 1: SETUP */}
      {phase === 'setup' && (
        <div className="rounded-3xl border bg-white border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 p-6 sm:p-8 shadow-xl space-y-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
              ¡Armá el torneo de karaoke!
            </h1>
            <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">
              Canciones aleatorias por turno, puntaje con micrófono en vivo o jurado, y podio final. 0 cuota extra.
            </p>
          </div>

          {/* Jugadores */}
          <div className="space-y-3">
            <label className="block text-xs font-black uppercase tracking-widest text-slate-500 dark:text-zinc-400">
              Jugadores ({players.length})
            </label>
            <form onSubmit={handleAddPlayer} className="flex gap-2">
              <input
                type="text"
                value={newPlayer}
                onChange={(e) => setNewPlayer(e.target.value)}
                placeholder="Agregar nombre (ej: Martina)..."
                className="flex-1 px-4 py-2.5 rounded-xl text-sm border bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-rose-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
              <button
                type="submit"
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold bg-slate-900 text-white hover:bg-slate-800 dark:bg-zinc-100 dark:text-black dark:hover:bg-white"
              >
                <Plus className="w-4 h-4" />
                Sumar
              </button>
            </form>

            <div className="flex flex-wrap gap-2">
              {players.map((name) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-bold bg-slate-100 text-slate-800 dark:bg-zinc-900 dark:text-zinc-100 border border-slate-200 dark:border-zinc-800"
                >
                  {name}
                  <button
                    type="button"
                    onClick={() => handleRemovePlayer(name)}
                    className="text-slate-400 hover:text-rose-500"
                    aria-label={`Quitar ${name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
          </div>

          {/* Opciones */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 dark:bg-zinc-900/60 dark:border-zinc-800 space-y-2">
              <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Rondas por persona
              </p>
              <div className="flex gap-2">
                {[1, 2, 3].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRounds(r)}
                    className={`flex-1 py-2 rounded-xl text-sm font-black transition-colors ${
                      rounds === r
                        ? 'bg-rose-600 text-white'
                        : 'bg-white text-slate-700 border border-slate-200 dark:bg-zinc-950 dark:text-zinc-300 dark:border-zinc-800'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 dark:bg-zinc-900/60 dark:border-zinc-800 space-y-2">
              <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                De dónde salen temas
              </p>
              <select
                value={poolSource}
                onChange={(e) => setPoolSource(e.target.value)}
                className="w-full px-3 py-2 rounded-xl text-xs font-bold border bg-white border-slate-200 text-slate-800 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-100"
              >
                <option value="mix">Mix (todos · {dedupeVideos([...queue, ...videos, ...favorites, ...history]).length})</option>
                <option value="queue">Cola actual ({dedupeVideos(queue).length})</option>
                <option value="current">En pantalla ({dedupeVideos(videos).length})</option>
                <option value="favorites">Favoritos ({dedupeVideos(favorites).length})</option>
                <option value="history">Historial ({dedupeVideos(history).length})</option>
              </select>
            </div>

            <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 dark:bg-zinc-900/60 dark:border-zinc-800 space-y-2">
              <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Cálculo de puntaje
              </p>
              <button
                type="button"
                onClick={() => setUseMic((prev) => !prev)}
                className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-bold border transition-colors ${
                  useMic
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
                    : 'bg-white border-slate-200 text-slate-600 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-400'
                }`}
              >
                {useMic ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                {useMic ? 'Micrófono en vivo' : 'Puntaje ficticio'}
              </button>
            </div>
          </div>

          {songPool.length === 0 && (
            <p className="text-xs font-semibold text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">
              No hay canciones cargadas en esa fuente todavía. Volvé al inicio para cargar una categoría o cambiá la fuente.
            </p>
          )}

          <button
            type="button"
            disabled={players.length === 0 || songPool.length === 0}
            onClick={startNewGame}
            className="w-full py-4 rounded-2xl font-black text-base tracking-wide bg-gradient-to-r from-rose-600 to-orange-500 text-white shadow-lg shadow-rose-500/25 hover:opacity-95 disabled:opacity-40 transition-all"
          >
            ¡EMPEZAR PARTIDA! ({players.length * rounds} turnos)
          </button>
        </div>
      )}

      {/* FASE 2: RULETA */}
      {phase === 'roulette' && (
        <div className="rounded-3xl border bg-white border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 p-6 sm:p-8 shadow-xl text-center space-y-6">
          <div className="space-y-1">
            <span className="text-xs font-black uppercase tracking-widest text-rose-500">
              Ronda {currentRound} de {rounds} · Turno {turnIndex + 1}/{totalTurns}
            </span>
            <h2 className="text-3xl sm:text-4xl font-black tracking-tight">
              ¡Le toca a {currentPlayer}!
            </h2>
          </div>

          {selectedSong && (
            <div
              className={`max-w-md mx-auto rounded-2xl overflow-hidden border bg-slate-50 border-slate-200 dark:bg-zinc-900 dark:border-zinc-800 transition-transform ${
                spinning ? 'scale-[0.98] opacity-85' : 'scale-100'
              }`}
            >
              <div className="aspect-video bg-zinc-800 relative">
                <img
                  src={selectedSong.thumbnail || FALLBACK_THUMBNAIL}
                  alt={selectedSong.title}
                  className="w-full h-full object-cover"
                />
                {spinning && (
                  <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                    <Sparkles className="w-10 h-10 text-amber-400 animate-spin" />
                  </div>
                )}
              </div>
              <div className="p-4 text-left">
                <p className="text-sm font-black line-clamp-2 text-slate-900 dark:text-zinc-100">
                  {selectedSong.title}
                </p>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 uppercase">
                  {selectedSong.channelTitle}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={spinning}
              onClick={() => spinRoulette(usedVideoIds)}
              className="flex items-center gap-2 px-5 py-3 rounded-xl font-bold text-sm border border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
            >
              <Shuffle className="w-4 h-4" />
              Sortear otro tema
            </button>

            <button
              type="button"
              disabled={spinning || !selectedSong}
              onClick={handleStartSinging}
              className="flex items-center gap-2 px-8 py-3 rounded-xl font-black text-sm bg-gradient-to-r from-rose-600 to-orange-500 text-white shadow-lg shadow-rose-500/25 hover:opacity-95 disabled:opacity-40"
            >
              <Play className="w-4 h-4 fill-current" />
              ¡CANTAR AHORA!
            </button>
          </div>
        </div>
      )}

      {/* FASE 3: CANTANDO */}
      {phase === 'singing' && selectedSong && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border bg-white border-slate-200 dark:bg-zinc-900 dark:border-zinc-800">
            <div>
              <span className="text-[11px] font-black uppercase tracking-widest text-rose-500">
                Ronda {currentRound}/{rounds} · Al micrófono
              </span>
              <h2 className="text-xl font-black">{currentPlayer}</h2>
            </div>

            <div className="flex items-center gap-3 flex-1 max-w-xs">
              {micStatus === 'active' ? (
                <div className="w-full space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                    <span className="flex items-center gap-1">
                      <Mic className="w-3.5 h-3.5 animate-pulse" />
                      Mic en vivo
                    </span>
                    <span>{micLevel}%</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-500 via-amber-400 to-rose-500 transition-all duration-75"
                      style={{ width: `${Math.max(4, micLevel)}%` }}
                    />
                  </div>
                </div>
              ) : (
                <span className="text-xs font-bold text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                  <MicOff className="w-4 h-4" />
                  {micStatus === 'denied' ? 'Sin mic (puntaje jurado)' : 'Modo jurado / ficticio'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleFullscreen}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:bg-zinc-950 dark:border-zinc-700 dark:text-zinc-200"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                TV
              </button>
              <button
                type="button"
                onClick={finishCurrentTurn}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black bg-rose-600 text-white hover:bg-rose-500"
              >
                <Flag className="w-3.5 h-3.5" />
                Terminar y puntuar
              </button>
            </div>
          </div>

          <div
            ref={playerBoxRef}
            className="aspect-video w-full rounded-2xl overflow-hidden shadow-2xl bg-black ring-1 ring-slate-200 dark:ring-white/10"
          >
            <div ref={playerContainerRef} className="w-full h-full" />
          </div>

          <p className="text-xs text-center text-slate-500 dark:text-zinc-500">
            Cuando termine el video (o cuando toques &ldquo;Terminar y puntuar&rdquo;) se calcula el puntaje automáticamente.
          </p>
        </div>
      )}

      {/* FASE 4: PUNTAJE */}
      {phase === 'scoring' && lastResult && verdict && (
        <div className="rounded-3xl border bg-white border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 p-6 sm:p-8 shadow-xl space-y-6 text-center">
          <div>
            <span className="text-xs font-black uppercase tracking-widest text-rose-500">
              {lastResult.usedMic ? 'Puntaje con micrófono en vivo' : 'Puntaje del jurado'}
            </span>
            <h2 className="text-2xl font-black mt-1">{lastResult.player}</h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 line-clamp-1">
              {lastResult.song?.title}
            </p>
          </div>

          <div className="py-2">
            <div className="text-7xl sm:text-8xl font-black tracking-tighter bg-clip-text text-transparent bg-gradient-to-r from-rose-500 to-orange-500">
              {displayScore}
            </div>
            <p className="text-lg font-black uppercase tracking-tight mt-2">{verdict.title}</p>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">{verdict.subtitle}</p>
          </div>

          <div className="grid grid-cols-3 gap-3 max-w-md mx-auto">
            {[
              { label: 'Energía', value: lastResult.energy },
              { label: 'Constancia', value: lastResult.consistency },
              { label: 'Onda', value: lastResult.expressiveness },
            ].map((stat) => (
              <div
                key={stat.label}
                className="p-3 rounded-2xl bg-slate-50 border border-slate-200 dark:bg-zinc-900 dark:border-zinc-800"
              >
                <p className="text-[10px] font-bold uppercase text-slate-500 dark:text-zinc-400">
                  {stat.label}
                </p>
                <p className="text-xl font-black mt-0.5">{stat.value}</p>
              </div>
            ))}
          </div>

          {/* Ajuste manual del jurado */}
          <div className="flex items-center justify-center gap-2">
            <span className="text-xs font-bold text-slate-500 dark:text-zinc-400 mr-1">
              Jurado:
            </span>
            <button
              type="button"
              onClick={() => handleAdjustScore(-5)}
              className="px-3 py-1.5 rounded-lg text-xs font-black border border-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-zinc-900 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              -5
            </button>
            <button
              type="button"
              onClick={() => handleAdjustScore(5)}
              className="px-3 py-1.5 rounded-lg text-xs font-black border border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25"
            >
              +5
            </button>
          </div>

          {/* Ranking parcial */}
          <div className="max-w-md mx-auto text-left space-y-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
            <p className="text-[11px] font-black uppercase tracking-widest text-slate-500 dark:text-zinc-400">
              Tabla parcial
            </p>
            {ranking.map((row, idx) => (
              <div
                key={row.name}
                className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-zinc-900 text-sm"
              >
                <span className="font-bold">
                  <span className="text-rose-500 mr-2">#{idx + 1}</span>
                  {row.name}
                </span>
                <span className="font-black">{row.total} pts</span>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={handleNextTurn}
            className="inline-flex items-center gap-2 px-8 py-3.5 rounded-2xl font-black text-sm bg-gradient-to-r from-rose-600 to-orange-500 text-white shadow-lg shadow-rose-500/25 hover:opacity-95"
          >
            {turnIndex + 1 >= totalTurns ? (
              <>
                <Trophy className="w-4 h-4" />
                Ver podio final
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                Siguiente turno
              </>
            )}
          </button>
        </div>
      )}

      {/* FASE 5: PODIO FINAL */}
      {phase === 'podium' && (
        <div className="rounded-3xl border bg-white border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 p-6 sm:p-8 shadow-xl space-y-6 text-center">
          <div>
            <Trophy className="w-12 h-12 mx-auto text-amber-400 mb-2" />
            <span className="text-xs font-black uppercase tracking-widest text-amber-500">
              Fin del torneo
            </span>
            <h2 className="text-3xl font-black mt-1">
              ¡Ganó {ranking[0]?.name}!
            </h2>
          </div>

          <div className="max-w-md mx-auto space-y-2.5 text-left">
            {ranking.map((row, idx) => (
              <div
                key={row.name}
                className={`flex items-center justify-between p-4 rounded-2xl border ${
                  idx === 0
                    ? 'bg-amber-500/10 border-amber-500/40'
                    : 'bg-slate-50 border-slate-200 dark:bg-zinc-900 dark:border-zinc-800'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="text-xl font-black w-8 text-center">
                    {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`}
                  </span>
                  <div>
                    <p className="font-black text-base">{row.name}</p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                      Promedio: {row.avg} pts ({row.turns.length} temas)
                    </p>
                  </div>
                </div>
                <span className="text-xl font-black text-rose-500">{row.total}</span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={startNewGame}
              className="flex items-center gap-2 px-6 py-3 rounded-xl font-black text-sm bg-gradient-to-r from-rose-600 to-orange-500 text-white shadow-lg shadow-rose-500/25"
            >
              <RotateCcw className="w-4 h-4" />
              Revancha
            </button>
            <button
              type="button"
              onClick={() => setPhase('setup')}
              className="px-6 py-3 rounded-xl font-bold text-sm border border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100"
            >
              Cambiar jugadores
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
