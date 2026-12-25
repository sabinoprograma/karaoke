import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  RotateCcw,
  CheckCircle2,
  Maximize2,
  Flag,
  Volume2,
  VolumeX,
  Cpu,
  Flame,
  Award,
} from 'lucide-react';
import { readStorage, writeStorage } from '../utils/cache';
import {
  generateFictitiousScore,
  getScoreVerdict,
  startWasmMicSession,
} from '../utils/micScorer';
import { isLikelyJunkKaraokeTitle } from '../services/youtube';
import { loadKaraokeWasmEngine } from '../wasm/engine';
import {
  playComboUp,
  playDrumroll,
  playPodiumFanfare,
  playScoreReveal,
} from '../utils/sfx';
import ConfettiCanvas from './ConfettiCanvas';
import GameRoulette from './GameRoulette';
import GameStageCanvas from './GameStageCanvas';

const AVATAR_COLORS = [
  'from-rose-500 to-orange-500',
  'from-cyan-500 to-blue-600',
  'from-violet-500 to-fuchsia-600',
  'from-emerald-500 to-teal-600',
  'from-amber-400 to-orange-600',
  'from-pink-500 to-rose-600',
];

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
  const [engine, setEngine] = useState(null);
  const [sfxMuted, setSfxMuted] = useState(() => readStorage('gameSfxMuted', false));

  const [phase, setPhase] = useState('setup'); // setup | roulette | singing | scoring | podium
  const [players, setPlayers] = useState(() => readStorage('gamePlayers', ['Jugador 1', 'Jugador 2']));
  const [newPlayer, setNewPlayer] = useState('');
  const [rounds, setRounds] = useState(2);
  const [poolSource, setPoolSource] = useState(() => (queue.length >= 2 ? 'queue' : 'mix'));
  const [useMic, setUseMic] = useState(true);

  const [turnIndex, setTurnIndex] = useState(0);
  const [scores, setScores] = useState({});
  const [usedVideoIds, setUsedVideoIds] = useState([]);

  const [spinId, setSpinId] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [selectedSong, setSelectedSong] = useState(null);

  const [micStatus, setMicStatus] = useState('idle'); // idle | active | denied | off
  const [liveMetrics, setLiveMetrics] = useState(null);
  const [lastResult, setLastResult] = useState(null);
  const [displayScore, setDisplayScore] = useState(0);
  const [scoreRevealed, setScoreRevealed] = useState(false);
  const [burstEvent, setBurstEvent] = useState(null);

  const micSessionRef = useRef(null);
  const playerContainerRef = useRef(null);
  const playerBoxRef = useRef(null);
  const ytPlayerRef = useRef(null);
  const finishTurnRef = useRef(null);
  const lastUiMetricAtRef = useRef(0);

  // Cargar motor Rust WebAssembly al entrar al Modo Juego
  useEffect(() => {
    let active = true;
    loadKaraokeWasmEngine().then((eng) => {
      if (active) setEngine(eng);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    writeStorage('gamePlayers', players);
  }, [players]);

  useEffect(() => {
    writeStorage('gameSfxMuted', sfxMuted);
  }, [sfxMuted]);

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
      .map((name, originalIdx) => {
        const entry = scores[name] || { total: 0, turns: [] };
        return {
          name,
          color: AVATAR_COLORS[originalIdx % AVATAR_COLORS.length],
          total: entry.total,
          turns: entry.turns,
          avg: entry.turns.length ? Math.round(entry.total / entry.turns.length) : 0,
        };
      })
      .sort((a, b) => b.total - a.total);
  }, [players, scores]);

  const bestPerformance = useMemo(() => {
    let best = null;
    Object.entries(scores).forEach(([playerName, data]) => {
      (data.turns || []).forEach((turn) => {
        if (!best || turn.score > best.score) {
          best = { player: playerName, song: turn.song, score: turn.score };
        }
      });
    });
    return best;
  }, [scores]);

  const pickRandomSong = useCallback(
    (excludeIds) => {
      if (songPool.length === 0) return null;
      const unused = songPool.filter((v) => !excludeIds.includes(v.videoId));
      const candidates = unused.length > 0 ? unused : songPool;
      return candidates[Math.floor(Math.random() * candidates.length)];
    },
    [songPool]
  );

  const triggerSpin = useCallback(
    (excludeIds) => {
      const winner = pickRandomSong(excludeIds);
      if (!winner) return;
      setSelectedSong(winner);
      setSpinning(true);
      setSpinId((prev) => prev + 1);
    },
    [pickRandomSong]
  );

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
    engine?.clearParticles?.();
    const initScores = {};
    players.forEach((p) => {
      initScores[p] = { total: 0, turns: [] };
    });
    setScores(initScores);
    setTurnIndex(0);
    setUsedVideoIds([]);
    setLastResult(null);
    setPhase('roulette');
    triggerSpin([]);
  };

  const stopMicAndPlayer = useCallback(() => {
    let result = null;
    if (micSessionRef.current) {
      result = micSessionRef.current.stop();
      micSessionRef.current = null;
    }
    if (ytPlayerRef.current && typeof ytPlayerRef.current.destroy === 'function') {
      ytPlayerRef.current.destroy();
      ytPlayerRef.current = null;
    }
    return result;
  }, []);

  const finishCurrentTurn = useCallback(() => {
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
    setScoreRevealed(false);
    setPhase('scoring');
    playDrumroll(850, sfxMuted);
  }, [currentPlayer, selectedSong, sfxMuted, stopMicAndPlayer]);

  useEffect(() => {
    finishTurnRef.current = finishCurrentTurn;
  }, [finishCurrentTurn]);

  // Revelación dramática del puntaje (redoblante -> número -> fanfarria + confeti WASM)
  useEffect(() => {
    if (phase !== 'scoring' || !lastResult) return undefined;
    const target = lastResult.total;
    let current = 0;
    const step = Math.max(1, Math.ceil(target / 24));
    const timer = window.setInterval(() => {
      current += step;
      if (current >= target) {
        setDisplayScore(target);
        setScoreRevealed(true);
        playScoreReveal(target, sfxMuted);
        if (target >= 75) {
          setBurstEvent({ id: Date.now(), kind: target >= 88 ? 'cannons' : 'center' });
        }
        window.clearInterval(timer);
      } else {
        setDisplayScore(current);
      }
    }, 36);
    return () => window.clearInterval(timer);
  }, [phase, lastResult, sfxMuted]);

  // Montar YouTube player + Micrófono WASM durante 'singing'
  useEffect(() => {
    if (phase !== 'singing' || !selectedSong) return undefined;
    let cancelled = false;

    const setup = async () => {
      if (useMic) {
        try {
          const session = await startWasmMicSession(engine, (metrics) => {
            const now = performance.now();
            if (now - lastUiMetricAtRef.current >= 75 && !cancelled) {
              lastUiMetricAtRef.current = now;
              setLiveMetrics(metrics);
            }
          });
          if (cancelled) {
            session.stop();
          } else {
            micSessionRef.current = session;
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
        // Fallback silencioso
      }
    };

    setup();

    return () => {
      cancelled = true;
      stopMicAndPlayer();
    };
  }, [phase, selectedSong, useMic, engine, stopMicAndPlayer]);

  const handleRouletteEnd = useCallback(() => {
    setSpinning(false);
    setBurstEvent({ id: Date.now(), kind: 'starburst' });
  }, []);

  const handleStartSinging = () => {
    if (!selectedSong) return;
    setLiveMetrics(null);
    setMicStatus('idle');
    setUsedVideoIds((prev) => [...prev, selectedSong.videoId]);
    setPhase('singing');
  };

  const handleComboUp = useCallback(
    (tier) => {
      playComboUp(tier, sfxMuted);
    },
    [sfxMuted]
  );

  const handleAdjustScore = (delta) => {
    if (!lastResult) return;
    const clamped = Math.min(100, Math.max(0, lastResult.total + delta));
    const realDelta = clamped - lastResult.total;
    if (realDelta === 0) return;

    setLastResult((prev) => (prev ? { ...prev, total: clamped } : prev));
    setDisplayScore(clamped);
    if (delta > 0) {
      setBurstEvent({ id: Date.now(), kind: 'starburst' });
    }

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
      playPodiumFanfare(sfxMuted);
      setBurstEvent({ id: Date.now(), kind: 'cannons' });
      return;
    }
    setTurnIndex(nextIdx);
    setPhase('roulette');
    triggerSpin(usedVideoIds);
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
    engine?.clearParticles?.();
    onBack();
  };

  const verdict = lastResult ? getScoreVerdict(lastResult.total) : null;
  const maxLeaderboardScore = Math.max(1, ...ranking.map((r) => r.total));

  // Orden visual del podio: 2.º izquierda, 1.º centro, 3.º derecha
  const podiumOrder = [
    ranking[1] ? { ...ranking[1], place: 2, height: 'h-28', medal: '🥈' } : null,
    ranking[0] ? { ...ranking[0], place: 1, height: 'h-40', medal: '🥇' } : null,
    ranking[2] ? { ...ranking[2], place: 3, height: 'h-20', medal: '🥉' } : null,
  ].filter(Boolean);

  return (
    <div className="animate-[fade-in_0.3s_ease-out] max-w-4xl mx-auto">
      <ConfettiCanvas
        engine={engine}
        burstEvent={burstEvent}
        continuousCelebration={phase === 'podium'}
      />

      {/* Barra superior del Modo Juego */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <button
          type="button"
          onClick={handleExitGame}
          className="flex items-center gap-2 text-slate-500 hover:text-rose-500 dark:text-zinc-400 dark:hover:text-rose-400 text-sm font-bold transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          SALIR DEL JUEGO
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSfxMuted((prev) => !prev)}
            title={sfxMuted ? 'Activar sonidos arcade' : 'Silenciar sonidos arcade'}
            className="p-2 rounded-xl border bg-white border-slate-200 text-slate-600 hover:text-rose-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300"
          >
            {sfxMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <span
            title="Motor de DSP, espectro, ruleta y partículas en Rust WebAssembly"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-black uppercase tracking-wider border ${
              engine?.isWasm
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                : 'bg-slate-100 border-slate-200 text-slate-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-400'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            {engine?.isWasm ? 'WASM 60fps' : 'Cargando...'}
          </span>

          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gradient-to-r from-rose-500/15 to-orange-500/15 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs font-black uppercase tracking-wider">
            <Gamepad2 className="w-4 h-4" />
            Show Mode
          </div>
        </div>
      </div>

      {/* FASE 1: SETUP */}
      {phase === 'setup' && (
        <div className="rounded-3xl border bg-white border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 p-6 sm:p-8 shadow-xl space-y-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
              ¡Show de Karaoke Arcade!
            </h1>
            <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">
              Ruleta con física en WebAssembly, detector real de notas musicales, combos en llamas, SFX y podio con confeti. 0 cuota extra.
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
                placeholder="Agregar nombre (ej: Cati)..."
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
              {players.map((name, i) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-2 pl-2 pr-3 py-1.5 rounded-full text-xs font-bold bg-slate-100 text-slate-800 dark:bg-zinc-900 dark:text-zinc-100 border border-slate-200 dark:border-zinc-800"
                >
                  <span
                    className={`w-5 h-5 rounded-full bg-gradient-to-br ${
                      AVATAR_COLORS[i % AVATAR_COLORS.length]
                    } text-white text-[10px] font-black flex items-center justify-center uppercase`}
                  >
                    {name.slice(0, 1)}
                  </span>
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
                        ? 'bg-rose-600 text-white shadow-sm'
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
                <option value="mix">
                  Mix (todos · {dedupeVideos([...queue, ...videos, ...favorites, ...history]).length})
                </option>
                <option value="queue">Cola actual ({dedupeVideos(queue).length})</option>
                <option value="current">En pantalla ({dedupeVideos(videos).length})</option>
                <option value="favorites">Favoritos ({dedupeVideos(favorites).length})</option>
                <option value="history">Historial ({dedupeVideos(history).length})</option>
              </select>
            </div>

            <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 dark:bg-zinc-900/60 dark:border-zinc-800 space-y-2">
              <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Detección de voz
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
                {useMic ? 'Micrófono WASM DSP' : 'Solo Jurado'}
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
            disabled={players.length === 0 || songPool.length === 0 || !engine}
            onClick={startNewGame}
            className="w-full py-4 rounded-2xl font-black text-base tracking-wide bg-gradient-to-r from-rose-600 via-orange-500 to-amber-500 text-white shadow-lg shadow-rose-500/30 hover:opacity-95 disabled:opacity-40 transition-all cursor-pointer"
          >
            ¡QUE ARRANQUE EL SHOW! ({players.length * rounds} turnos)
          </button>
        </div>
      )}

      {/* FASE 2: RULETA ARCADE WASM */}
      {phase === 'roulette' && (
        <div className="rounded-3xl border bg-white border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 p-6 sm:p-8 shadow-xl text-center space-y-6">
          <div className="space-y-1">
            <span className="text-xs font-black uppercase tracking-widest text-rose-500">
              Ronda {currentRound} de {rounds} · Turno {turnIndex + 1}/{totalTurns}
            </span>
            <h2 className="text-3xl sm:text-4xl font-black tracking-tight">
              ¡Al escenario, {currentPlayer}!
            </h2>
          </div>

          <GameRoulette
            engine={engine}
            songPool={songPool}
            winnerSong={selectedSong}
            spinId={spinId}
            muted={sfxMuted}
            onSpinEnd={handleRouletteEnd}
          />

          {selectedSong && !spinning && (
            <div className="animate-[slide-up_0.3s_ease-out] space-y-1">
              <p className="text-xs font-black uppercase tracking-widest text-emerald-500">
                Tema sorteado
              </p>
              <p className="text-lg font-black line-clamp-2 max-w-xl mx-auto">
                {selectedSong.title}
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              disabled={spinning}
              onClick={() => triggerSpin(usedVideoIds)}
              className="flex items-center gap-2 px-5 py-3 rounded-xl font-bold text-sm border border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
            >
              <Shuffle className="w-4 h-4" />
              Sortear otro tema
            </button>

            <button
              type="button"
              disabled={spinning || !selectedSong}
              onClick={handleStartSinging}
              className={`flex items-center gap-2 px-8 py-3 rounded-xl font-black text-sm bg-gradient-to-r from-rose-600 to-orange-500 text-white shadow-lg shadow-rose-500/30 hover:opacity-95 disabled:opacity-40 transition-transform ${
                !spinning ? 'scale-105' : ''
              }`}
            >
              <Play className="w-4 h-4 fill-current" />
              ¡CANTAR AHORA!
            </button>
          </div>
        </div>
      )}

      {/* FASE 3: CANTANDO CON ESCENARIO CANVAS + WASM DSP */}
      {phase === 'singing' && selectedSong && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border bg-white border-slate-200 dark:bg-zinc-900 dark:border-zinc-800">
            <div>
              <span className="text-[11px] font-black uppercase tracking-widest text-rose-500">
                Ronda {currentRound}/{rounds} · Al micrófono
              </span>
              <h2 className="text-xl font-black">{currentPlayer}</h2>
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
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black bg-rose-600 text-white hover:bg-rose-500 shadow-md shadow-rose-500/20"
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

          {/* Visualizador 60 FPS impulsado por Rust WASM */}
          <GameStageCanvas
            engine={engine}
            micSessionRef={micSessionRef}
            micStatus={micStatus}
            liveMetrics={liveMetrics}
            onComboUp={handleComboUp}
          />
        </div>
      )}

      {/* FASE 4: REVELACIÓN DE PUNTAJE */}
      {phase === 'scoring' && lastResult && verdict && (
        <div className="rounded-3xl border bg-white border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 p-6 sm:p-8 shadow-xl space-y-6 text-center">
          <div>
            <span className="text-xs font-black uppercase tracking-widest text-rose-500">
              {lastResult.usedMic
                ? 'Análisis vocal en vivo (WASM YIN DSP)'
                : 'Puntaje del jurado'}
            </span>
            <h2 className="text-2xl font-black mt-1">{lastResult.player}</h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 line-clamp-1">
              {lastResult.song?.title}
            </p>
          </div>

          <div className="py-2">
            <div
              className={`text-7xl sm:text-8xl font-black tracking-tighter bg-clip-text text-transparent bg-gradient-to-r from-rose-500 via-orange-500 to-amber-400 tabular-nums transition-transform duration-300 ${
                scoreRevealed ? 'scale-110' : 'scale-100'
              }`}
            >
              {displayScore}
            </div>
            {scoreRevealed && (
              <div className="animate-[slide-up_0.3s_ease-out]">
                <p className="text-lg sm:text-xl font-black uppercase tracking-tight mt-2">
                  {verdict.title}
                </p>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                  {verdict.subtitle}
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-xl mx-auto">
            {[
              { label: 'Energía', value: lastResult.energy },
              { label: 'Constancia', value: lastResult.consistency },
              { label: 'Afinación', value: lastResult.pitchStability },
              { label: 'Combo máx', value: `x${lastResult.maxCombo || 1}` },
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
          <div className="flex flex-wrap items-center justify-center gap-2">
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
            <button
              type="button"
              onClick={() => handleAdjustScore(10)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-black border border-amber-500/30 bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25"
            >
              <Flame className="w-3.5 h-3.5" />
              +10 Ovación
            </button>
          </div>

          {/* Ranking parcial con barras animadas */}
          <div className="max-w-md mx-auto text-left space-y-2.5 pt-3 border-t border-slate-200 dark:border-zinc-800">
            <p className="text-[11px] font-black uppercase tracking-widest text-slate-500 dark:text-zinc-400">
              Tabla parcial
            </p>
            {ranking.map((row, idx) => (
              <div key={row.name} className="space-y-1">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span>
                    <span className="text-rose-500 mr-1.5">#{idx + 1}</span>
                    {row.name}
                  </span>
                  <span className="font-black tabular-nums">{row.total} pts</span>
                </div>
                <div className="h-2 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full bg-gradient-to-r ${row.color} transition-all duration-500`}
                    style={{ width: `${Math.max(6, (row.total / maxLeaderboardScore) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={handleNextTurn}
            className="inline-flex items-center gap-2 px-8 py-3.5 rounded-2xl font-black text-sm bg-gradient-to-r from-rose-600 to-orange-500 text-white shadow-lg shadow-rose-500/30 hover:opacity-95"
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

      {/* FASE 5: PODIO 3 ESCALONES + CONFETI CONTINUO WASM */}
      {phase === 'podium' && (
        <div className="rounded-3xl border bg-white border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 p-6 sm:p-8 shadow-xl space-y-6 text-center">
          <div>
            <Trophy className="w-12 h-12 mx-auto text-amber-400 mb-2 animate-bounce" />
            <span className="text-xs font-black uppercase tracking-widest text-amber-500">
              ¡Campeón de la noche!
            </span>
            <h2 className="text-3xl sm:text-4xl font-black mt-1 bg-clip-text text-transparent bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500">
              {ranking[0]?.name}
            </h2>
          </div>

          {/* Podio escalonado visual */}
          <div className="flex items-end justify-center gap-3 sm:gap-5 pt-6 max-w-md mx-auto">
            {podiumOrder.map((p) => (
              <div key={p.name} className="flex-1 flex flex-col items-center">
                <span className="text-2xl mb-1">{p.medal}</span>
                <p className="text-xs sm:text-sm font-black truncate max-w-full px-1">
                  {p.name}
                </p>
                <p className="text-[11px] font-bold text-slate-500 dark:text-zinc-400 mb-2 tabular-nums">
                  {p.total} pts
                </p>
                <div
                  className={`w-full ${p.height} rounded-t-2xl bg-gradient-to-b ${p.color} flex items-center justify-center text-white font-black text-2xl shadow-lg`}
                >
                  {p.place}
                </div>
              </div>
            ))}
          </div>

          {bestPerformance && (
            <div className="max-w-md mx-auto p-3.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 flex items-center gap-3 text-left">
              <Award className="w-7 h-7 text-amber-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-widest text-amber-600 dark:text-amber-400">
                  Mejor interpretación ({bestPerformance.score} pts)
                </p>
                <p className="text-xs font-black truncate">
                  {bestPerformance.player} · {bestPerformance.song?.title}
                </p>
              </div>
            </div>
          )}

          {/* Tabla completa si hay más de 3 */}
          {ranking.length > 3 && (
            <div className="max-w-md mx-auto space-y-2 text-left">
              {ranking.slice(3).map((row, idx) => (
                <div
                  key={row.name}
                  className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 dark:bg-zinc-900 dark:border-zinc-800 text-sm"
                >
                  <span className="font-bold">
                    <span className="text-slate-400 mr-2">#{idx + 4}</span>
                    {row.name}
                  </span>
                  <span className="font-black text-rose-500">{row.total} pts</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={startNewGame}
              className="flex items-center gap-2 px-6 py-3 rounded-xl font-black text-sm bg-gradient-to-r from-rose-600 to-orange-500 text-white shadow-lg shadow-rose-500/30"
            >
              <RotateCcw className="w-4 h-4" />
              Revancha
            </button>
            <button
              type="button"
              onClick={() => {
                engine?.clearParticles?.();
                setPhase('setup');
              }}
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
