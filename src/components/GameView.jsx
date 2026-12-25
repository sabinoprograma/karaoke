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
  Minimize2,
  Flag,
  Volume2,
  VolumeX,
  Cpu,
  Flame,
  Award,
  Users,
  User,
  Sparkles,
  Loader2,
  Search,
  Video,
  Dices,
  Download,
  SlidersHorizontal,
  FastForward,
} from 'lucide-react';
import { CATEGORIES, DUOS_QUERIES } from '../data/categories';
import { computePodiumAwards, pickRandomChallenge } from '../data/challenges';
import { readStorage, writeStorage } from '../utils/cache';
import {
  extractYouTubeVideoId,
  FALLBACK_THUMBNAIL,
  fetchVideoMetadataOEmbed,
} from '../utils/youtubeUrl';
import {
  calibrateAmbientNoise,
  DEFAULT_NOISE_FLOOR,
  generateFictitiousScore,
  getScoreVerdict,
  startApplauseMeter,
  startWasmMicSession,
} from '../utils/micScorer';
import { isVerifiedKaraokeVideo, searchKaraokeVideos } from '../services/youtube';
import { isFirebaseConfigured } from '../services/firebase';
import { loadKaraokeWasmEngine } from '../wasm/engine';
import {
  playComboUp,
  playCountdownBeep,
  playDrumroll,
  playPodiumFanfare,
  playScoreReveal,
} from '../utils/sfx';
import { downloadPodiumCard } from '../utils/podiumCard';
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

const DUOS_CATEGORY = CATEGORIES.find((c) => c.id === 'duos') || CATEGORIES[0];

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

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pickRandomPair(players, excludePairKey = '') {
  if (players.length < 2) return players.slice(0, 1);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const shuffled = shuffleArray(players);
    const pair = [shuffled[0], shuffled[1]];
    const key = [...pair].sort().join('||');
    if (key !== excludePairKey || players.length === 2) return pair;
  }
  return [players[0], players[1]];
}

function buildTurnSchedule(players, rounds, playMode) {
  const schedule = [];
  if (players.length === 0) return schedule;

  if (playMode === 'solo' || players.length < 2) {
    for (let r = 1; r <= rounds; r += 1) {
      const order = r === 1 ? players : shuffleArray(players);
      order.forEach((p) => schedule.push({ singers: [p], round: r, isDuo: false }));
    }
    return schedule;
  }

  if (playMode === 'duos') {
    const turnsPerRound = Math.max(1, Math.ceil(players.length / 2));
    let lastPairKey = '';
    for (let r = 1; r <= rounds; r += 1) {
      let bag = shuffleArray(players);
      for (let t = 0; t < turnsPerRound; t += 1) {
        if (bag.length < 2) {
          const leftover = bag[0];
          const others = shuffleArray(players.filter((p) => p !== leftover));
          const pair = leftover ? [leftover, others[0]] : [others[0], others[1]];
          bag = [];
          lastPairKey = [...pair].sort().join('||');
          schedule.push({ singers: pair, round: r, isDuo: true });
        } else {
          const first = bag.shift();
          let secondIdx = 0;
          if (bag.length > 1) {
            const altIdx = bag.findIndex(
              (cand) => [first, cand].sort().join('||') !== lastPairKey
            );
            if (altIdx !== -1) secondIdx = altIdx;
          }
          const [second] = bag.splice(secondIdx, 1);
          const pair = [first, second];
          lastPairKey = [...pair].sort().join('||');
          schedule.push({ singers: pair, round: r, isDuo: true });
        }
      }
    }
    return schedule;
  }

  for (let r = 1; r <= rounds; r += 1) {
    const order = shuffleArray(players);
    order.forEach((p) => {
      const makeDuo = Math.random() < 0.5;
      if (makeDuo) {
        const others = players.filter((other) => other !== p);
        const partner = others[Math.floor(Math.random() * others.length)];
        schedule.push({ singers: [p, partner], round: r, isDuo: true });
      } else {
        schedule.push({ singers: [p], round: r, isDuo: false });
      }
    });
  }
  return schedule;
}

function makeRandomSpinConfig(nextId) {
  const durationSec = Number((2.1 + Math.random() * 3.3).toFixed(2));
  const winIndex = 20 + Math.floor(Math.random() * 27);
  let jitterRatio;
  if (Math.random() < 0.6) {
    const sign = Math.random() < 0.5 ? -1 : 1;
    jitterRatio = sign * (0.58 + Math.random() * 0.36);
  } else {
    jitterRatio = (Math.random() - 0.5) * 1.1;
  }
  return { id: nextId, durationSec, winIndex, jitterRatio };
}

function formatSingersLabel(singers) {
  if (!singers || singers.length === 0) return '';
  if (singers.length === 1) return singers[0];
  return `${singers[0]} & ${singers[1]}`;
}

export default function GameView({ videos, favorites, history, queue = [], onBack }) {
  const [engine, setEngine] = useState(null);
  const [sfxMuted, setSfxMuted] = useState(() => readStorage('gameSfxMuted', false));

  // setup | roulette | countdown | singing | applause | scoring | podium
  const [phase, setPhase] = useState('setup');
  const [players, setPlayers] = useState(() => readStorage('gamePlayers', ['Jugador 1', 'Jugador 2']));
  const [newPlayer, setNewPlayer] = useState('');
  const [rounds, setRounds] = useState(2);
  const [playMode, setPlayMode] = useState('solo');
  const [poolSource, setPoolSource] = useState(() => (queue.length >= 2 ? 'queue' : 'mix'));
  const [useMic, setUseMic] = useState(true);
  const [challengesEnabled, setChallengesEnabled] = useState(() =>
    readStorage('gameChallengesEnabled', true)
  );
  const [applauseEnabled, setApplauseEnabled] = useState(() =>
    readStorage('gameApplauseEnabled', true)
  );

  // Calibración de ruido ambiente
  const [noiseFloor, setNoiseFloor] = useState(() =>
    readStorage('gameNoiseFloor', DEFAULT_NOISE_FLOOR)
  );
  const [calibrating, setCalibrating] = useState(false);
  const [calibrationPct, setCalibrationPct] = useState(0);
  const [calibrationDone, setCalibrationDone] = useState(false);

  const [duosVideos, setDuosVideos] = useState([]);
  const [loadingDuos, setLoadingDuos] = useState(false);
  const [duosError, setDuosError] = useState('');

  const [turnSchedule, setTurnSchedule] = useState([]);
  const [turnIndex, setTurnIndex] = useState(0);
  const [scores, setScores] = useState({});
  const [performances, setPerformances] = useState([]);
  const [usedVideoIds, setUsedVideoIds] = useState([]);

  const [spinConfig, setSpinConfig] = useState({ id: 0, durationSec: 3.2, winIndex: 28, jitterRatio: 0 });
  const [spinning, setSpinning] = useState(false);
  const [selectedSong, setSelectedSong] = useState(null);
  const [currentChallenge, setCurrentChallenge] = useState('');

  // Buscador manual dentro del juego
  const [customQuery, setCustomQuery] = useState('');
  const [customSearchMode, setCustomSearchMode] = useState('karaoke');
  const [customSearching, setCustomSearching] = useState(false);
  const [customResults, setCustomResults] = useState([]);
  const [customError, setCustomError] = useState('');
  const [pickedManually, setPickedManually] = useState(false);

  // Cuenta regresiva (3 -> 2 -> 1 -> 0)
  const [countdownNum, setCountdownNum] = useState(3);

  // Escenario en vivo + Fullscreen TV
  const [isTvFullscreen, setIsTvFullscreen] = useState(false);
  const [micStatus, setMicStatus] = useState('idle');
  const [liveMetrics, setLiveMetrics] = useState(null);

  // Aplausómetro
  const [applauseLevel, setApplauseLevel] = useState(0);
  const [applauseProgress, setApplauseProgress] = useState(0);
  const [applauseBonusLive, setApplauseBonusLive] = useState(0);

  // Puntaje final del turno
  const [lastResult, setLastResult] = useState(null);
  const [displayScore, setDisplayScore] = useState(0);
  const [scoreRevealed, setScoreRevealed] = useState(false);
  const [challengeAwarded, setChallengeAwarded] = useState(false);
  const [burstEvent, setBurstEvent] = useState(null);

  const micSessionRef = useRef(null);
  const applauseMeterRef = useRef(null);
  const pendingScoreRef = useRef(null);
  const playerContainerRef = useRef(null);
  const stageFullscreenRef = useRef(null);
  const ytPlayerRef = useRef(null);
  const finishTurnRef = useRef(null);
  const lastUiMetricAtRef = useRef(0);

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
    const onFsChange = () => {
      setIsTvFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    writeStorage('gamePlayers', players);
  }, [players]);

  useEffect(() => {
    writeStorage('gameSfxMuted', sfxMuted);
  }, [sfxMuted]);

  useEffect(() => {
    writeStorage('gameChallengesEnabled', challengesEnabled);
  }, [challengesEnabled]);

  useEffect(() => {
    writeStorage('gameApplauseEnabled', applauseEnabled);
  }, [applauseEnabled]);

  useEffect(() => {
    writeStorage('gameNoiseFloor', noiseFloor);
  }, [noiseFloor]);

  const loadDuosCatalog = useCallback(async () => {
    if (duosVideos.length > 0 || loadingDuos) return;
    setLoadingDuos(true);
    setDuosError('');
    try {
      const results = await Promise.allSettled(
        DUOS_QUERIES.map((q) =>
          searchKaraokeVideos({
            query: q,
            maxResults: 35,
            genreLabel: DUOS_CATEGORY.name,
            isCategory: true,
            useSharedCache: isFirebaseConfigured,
          })
        )
      );

      const merged = [];
      let firstErr = '';
      results.forEach((r) => {
        if (r.status === 'fulfilled' && Array.isArray(r.value?.videos)) {
          merged.push(...r.value.videos);
        } else if (r.status === 'rejected' && !firstErr) {
          firstErr = r.reason?.message || '';
        }
      });

      const unique = dedupeVideos(merged);
      if (unique.length === 0 && firstErr) {
        setDuosError(firstErr);
      } else {
        setDuosVideos(unique);
      }
    } catch (err) {
      setDuosError(err.message || 'No se pudieron cargar temas de dúos.');
    } finally {
      setLoadingDuos(false);
    }
  }, [duosVideos.length, loadingDuos]);

  const handlePoolSourceChange = (nextSource) => {
    setPoolSource(nextSource);
    if (nextSource === 'duos') {
      loadDuosCatalog();
    }
  };

  const handleCalibrateNoise = async () => {
    if (calibrating) return;
    setCalibrating(true);
    setCalibrationDone(false);
    setCalibrationPct(0);
    try {
      const measured = await calibrateAmbientNoise(2500, (prog) => {
        setCalibrationPct(Math.round(prog * 100));
      });
      setNoiseFloor(measured);
      setCalibrationDone(true);
    } catch {
      setCalibrationDone(false);
    } finally {
      setCalibrating(false);
    }
  };

  const songPool = useMemo(() => {
    const raw =
      poolSource === 'duos'
        ? dedupeVideos(duosVideos)
        : poolSource === 'queue'
        ? dedupeVideos(queue)
        : poolSource === 'current'
        ? dedupeVideos(videos)
        : poolSource === 'favorites'
        ? dedupeVideos(favorites)
        : poolSource === 'history'
        ? dedupeVideos(history)
        : dedupeVideos([...queue, ...duosVideos, ...videos, ...favorites, ...history]);

    if (poolSource === 'queue') return raw;
    const verified = raw.filter(isVerifiedKaraokeVideo);
    return verified.length > 0 ? verified : raw;
  }, [poolSource, duosVideos, queue, videos, favorites, history]);

  const currentTurn = useMemo(
    () =>
      turnSchedule[turnIndex] || {
        singers: players.slice(0, 1),
        round: 1,
        isDuo: false,
      },
    [turnSchedule, turnIndex, players]
  );

  const totalTurns = turnSchedule.length || players.length * rounds;
  const currentSingers = currentTurn.singers;
  const currentSingersLabel = formatSingersLabel(currentSingers);
  const currentRound = currentTurn.round;

  const playerColorMap = useMemo(() => {
    const map = {};
    players.forEach((p, idx) => {
      map[p] = AVATAR_COLORS[idx % AVATAR_COLORS.length];
    });
    return map;
  }, [players]);

  const ranking = useMemo(() => {
    return players
      .map((name, originalIdx) => {
        const entry = scores[name] || { total: 0, turns: 0 };
        return {
          name,
          color: AVATAR_COLORS[originalIdx % AVATAR_COLORS.length],
          total: entry.total,
          turns: entry.turns,
          avg: entry.turns ? Math.round(entry.total / entry.turns) : 0,
        };
      })
      .sort((a, b) => b.total - a.total);
  }, [players, scores]);

  const bestPerformance = useMemo(() => {
    let best = null;
    performances.forEach((perf) => {
      if (!best || perf.score > best.score) best = perf;
    });
    return best;
  }, [performances]);

  const podiumAwards = useMemo(() => computePodiumAwards(performances), [performances]);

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
    (excludeIds, isDuoTurn = false) => {
      const winner = pickRandomSong(excludeIds);
      if (!winner) return;
      setSelectedSong(winner);
      setPickedManually(false);
      setCustomResults([]);
      setCustomError('');
      setCurrentChallenge(challengesEnabled ? pickRandomChallenge(isDuoTurn) : '');
      setSpinning(true);
      setSpinConfig((prev) => makeRandomSpinConfig(prev.id + 1));
    },
    [pickRandomSong, challengesEnabled]
  );

  const handleCustomSearch = async (e) => {
    e.preventDefault();
    const trimmed = customQuery.trim();
    if (!trimmed) return;
    setCustomSearching(true);
    setCustomError('');
    setCustomResults([]);

    try {
      const directId = extractYouTubeVideoId(trimmed);
      if (directId) {
        const meta = await fetchVideoMetadataOEmbed(directId);
        setSelectedSong(meta);
        setPickedManually(true);
        setSpinning(false);
        setCustomQuery('');
        return;
      }

      const res = await searchKaraokeVideos({
        query: trimmed,
        maxResults: 12,
        genreLabel: customSearchMode === 'karaoke' ? 'Karaoke' : 'Video musical',
        isCategory: false,
        useSharedCache: isFirebaseConfigured,
        strictKaraoke: customSearchMode === 'karaoke',
      });
      setCustomResults((res.videos || []).slice(0, 6));
      if (!res.videos?.length) {
        setCustomError('No se encontraron resultados.');
      }
    } catch (err) {
      setCustomError(err.message || 'Error al buscar en YouTube.');
    } finally {
      setCustomSearching(false);
    }
  };

  const launchCountdownForSong = useCallback((song) => {
    if (!song) return;
    setSelectedSong(song);
    setLiveMetrics(null);
    setMicStatus('idle');
    setUsedVideoIds((prev) => [...prev, song.videoId]);
    setCountdownNum(3);
    setPhase('countdown');
  }, []);

  const handleSelectCustomSong = (song, startNow = false) => {
    setSelectedSong(song);
    setPickedManually(true);
    setSpinning(false);
    setCustomResults([]);
    setCustomError('');
    if (startNow) {
      launchCountdownForSong(song);
    }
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
    if (playMode === 'duos' && players.length < 2) return;

    engine?.clearParticles?.();
    const schedule = buildTurnSchedule(players, rounds, playMode);
    const initScores = {};
    players.forEach((p) => {
      initScores[p] = { total: 0, turns: 0 };
    });

    setTurnSchedule(schedule);
    setScores(initScores);
    setPerformances([]);
    setTurnIndex(0);
    setUsedVideoIds([]);
    setLastResult(null);
    setPhase('roulette');
    triggerSpin([], Boolean(schedule[0]?.isDuo));
  };

  const handleReshufflePair = () => {
    if (players.length < 2 || !currentTurn.isDuo) return;
    const prevKey = [...currentSingers].sort().join('||');
    const newPair = pickRandomPair(players, prevKey);
    setTurnSchedule((prev) =>
      prev.map((t, idx) => (idx === turnIndex ? { ...t, singers: newPair } : t))
    );
  };

  const stopMicOnly = useCallback(() => {
    let result = null;
    if (micSessionRef.current) {
      result = micSessionRef.current.stop();
      micSessionRef.current = null;
    }
    return result;
  }, []);

  const stopYtPlayerOnly = useCallback(() => {
    if (ytPlayerRef.current && typeof ytPlayerRef.current.destroy === 'function') {
      ytPlayerRef.current.destroy();
      ytPlayerRef.current = null;
    }
  }, []);

  const stopAllMedia = useCallback(() => {
    const result = stopMicOnly();
    stopYtPlayerOnly();
    if (applauseMeterRef.current) {
      applauseMeterRef.current.stopEarly();
      applauseMeterRef.current = null;
    }
    return result;
  }, [stopMicOnly, stopYtPlayerOnly]);

  const commitTurnScore = useCallback(
    (pending, applauseBonus = 0) => {
      if (!pending) return;
      const totalWithBonus = Math.min(100, pending.baseScore.total + applauseBonus);
      const perfId = Date.now();

      const fullResult = {
        id: perfId,
        singers: pending.singers,
        label: pending.label,
        isDuo: pending.isDuo,
        song: pending.song,
        challenge: pending.challenge,
        applauseBonus,
        ...pending.baseScore,
        total: totalWithBonus,
      };

      setLastResult(fullResult);
      setChallengeAwarded(false);

      setPerformances((prev) => [
        ...prev,
        {
          id: perfId,
          label: pending.label,
          song: pending.song,
          score: totalWithBonus,
          energy: pending.baseScore.energy,
          pitchStability: pending.baseScore.pitchStability,
          maxCombo: pending.baseScore.maxCombo || 1,
        },
      ]);

      setScores((prev) => {
        const next = { ...prev };
        pending.singers.forEach((name) => {
          const entry = next[name] || { total: 0, turns: 0 };
          next[name] = {
            total: entry.total + totalWithBonus,
            turns: entry.turns + 1,
          };
        });
        return next;
      });

      setDisplayScore(0);
      setScoreRevealed(false);
      setPhase('scoring');
      playDrumroll(850, sfxMuted);
    },
    [sfxMuted]
  );

  const finishCurrentTurn = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    const micScore = stopMicOnly();
    stopYtPlayerOnly();
    const baseScore = micScore || generateFictitiousScore();

    const pending = {
      baseScore,
      singers: currentTurn.singers,
      label: formatSingersLabel(currentTurn.singers),
      isDuo: currentTurn.isDuo,
      song: selectedSong,
      challenge: currentChallenge,
    };

    if (applauseEnabled && useMic) {
      pendingScoreRef.current = pending;
      setApplauseLevel(0);
      setApplauseProgress(0);
      setApplauseBonusLive(0);
      setPhase('applause');
    } else {
      commitTurnScore(pending, 0);
    }
  }, [
    stopMicOnly,
    stopYtPlayerOnly,
    currentTurn,
    selectedSong,
    currentChallenge,
    applauseEnabled,
    useMic,
    commitTurnScore,
  ]);

  useEffect(() => {
    finishTurnRef.current = finishCurrentTurn;
  }, [finishCurrentTurn]);

  // Fase COUNTDOWN: 3 -> 2 -> 1 -> ¡A CANTAR!
  useEffect(() => {
    if (phase !== 'countdown') return undefined;

    let step = 3;
    playCountdownBeep(3, sfxMuted);

    const timer = window.setInterval(() => {
      step -= 1;
      if (step >= 0) {
        setCountdownNum(step);
        playCountdownBeep(step, sfxMuted);
      }
      if (step < 0) {
        window.clearInterval(timer);
        setPhase('singing');
      }
    }, 820);

    return () => window.clearInterval(timer);
  }, [phase, sfxMuted]);

  // Fase APPLAUSE: Aplausómetro del público (4.5s)
  useEffect(() => {
    if (phase !== 'applause') return undefined;
    let cancelled = false;

    const run = async () => {
      try {
        const meter = await startApplauseMeter({
          durationMs: 4500,
          noiseFloor,
          onTick: ({ level, progress, currentBonus }) => {
            if (cancelled) return;
            setApplauseLevel(level);
            setApplauseProgress(progress);
            setApplauseBonusLive(currentBonus);
            if (level > 55 && engine) {
              engine.spawnBurst(
                window.innerWidth * (0.2 + Math.random() * 0.6),
                window.innerHeight * 0.72,
                8,
                1,
                0
              );
            }
          },
          onFinish: (bonus) => {
            if (cancelled) return;
            applauseMeterRef.current = null;
            const pending = pendingScoreRef.current;
            pendingScoreRef.current = null;
            commitTurnScore(pending, bonus);
          },
        });
        if (cancelled) {
          meter.stopEarly();
        } else {
          applauseMeterRef.current = meter;
        }
      } catch {
        if (!cancelled) {
          const pending = pendingScoreRef.current;
          pendingScoreRef.current = null;
          commitTurnScore(pending, 0);
        }
      }
    };

    run();

    return () => {
      cancelled = true;
      if (applauseMeterRef.current) {
        applauseMeterRef.current.stopEarly();
        applauseMeterRef.current = null;
      }
    };
  }, [phase, noiseFloor, engine, commitTurnScore]);

  const handleSkipApplause = () => {
    const bonus = applauseMeterRef.current ? applauseMeterRef.current.stopEarly() : applauseBonusLive;
    applauseMeterRef.current = null;
    const pending = pendingScoreRef.current;
    pendingScoreRef.current = null;
    commitTurnScore(pending, bonus);
  };

  // Revelación dramática del puntaje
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

  // 1) Montar YouTube player inmediatamente al cantar (independiente del mic)
  useEffect(() => {
    if (phase !== 'singing' || !selectedSong) return undefined;
    let cancelled = false;

    const mountPlayer = async () => {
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

    mountPlayer();

    return () => {
      cancelled = true;
      stopYtPlayerOnly();
    };
  }, [phase, selectedSong, stopYtPlayerOnly]);

  // 2) Micrófono WASM independiente (con umbral calibrado y live ON/OFF)
  useEffect(() => {
    if (phase !== 'singing') return undefined;
    let cancelled = false;

    const mountMic = async () => {
      if (!useMic) {
        stopMicOnly();
        setMicStatus('off');
        setLiveMetrics(null);
        return;
      }

      try {
        const session = await startWasmMicSession(
          engine,
          (metrics) => {
            const now = performance.now();
            if (now - lastUiMetricAtRef.current >= 75 && !cancelled) {
              lastUiMetricAtRef.current = now;
              setLiveMetrics(metrics);
            }
          },
          () => {
            if (!cancelled) {
              stopMicOnly();
              setMicStatus('denied');
            }
          },
          noiseFloor
        );
        if (cancelled) {
          session.stop();
        } else {
          micSessionRef.current = session;
          setMicStatus('active');
        }
      } catch {
        if (!cancelled) setMicStatus('denied');
      }
    };

    mountMic();

    return () => {
      cancelled = true;
      stopMicOnly();
    };
  }, [phase, useMic, engine, noiseFloor, stopMicOnly]);

  const handleRouletteEnd = useCallback(() => {
    setSpinning(false);
    setBurstEvent({ id: Date.now(), kind: 'starburst' });
  }, []);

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

    setPerformances((prev) =>
      prev.map((p) => (p.id === lastResult.id ? { ...p, score: clamped } : p))
    );

    setScores((prev) => {
      const next = { ...prev };
      (lastResult.singers || []).forEach((name) => {
        const entry = next[name];
        if (entry) {
          next[name] = { ...entry, total: entry.total + realDelta };
        }
      });
      return next;
    });
  };

  const handleToggleChallengeBonus = () => {
    if (!lastResult?.challenge) return;
    if (challengeAwarded) {
      handleAdjustScore(-15);
      setChallengeAwarded(false);
    } else {
      handleAdjustScore(15);
      setChallengeAwarded(true);
    }
  };

  const handleNextTurn = () => {
    const nextIdx = turnIndex + 1;
    if (nextIdx >= totalTurns) {
      setPhase('podium');
      playPodiumFanfare(sfxMuted);
      setBurstEvent({ id: Date.now(), kind: 'cannons' });
      return;
    }
    const nextTurn = turnSchedule[nextIdx];
    setTurnIndex(nextIdx);
    setCustomQuery('');
    setCustomResults([]);
    setCustomError('');
    setPickedManually(false);
    setPhase('roulette');
    triggerSpin(usedVideoIds, Boolean(nextTurn?.isDuo));
  };

  const handleToggleTvFullscreen = () => {
    const el = stageFullscreenRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  };

  const handleExitGame = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    stopAllMedia();
    engine?.clearParticles?.();
    onBack();
  };

  const verdict = lastResult ? getScoreVerdict(lastResult.total) : null;
  const maxLeaderboardScore = Math.max(1, ...ranking.map((r) => r.total));

  const previewTurnsCount =
    playMode === 'duos' && players.length >= 2
      ? Math.max(1, Math.ceil(players.length / 2)) * rounds
      : players.length * rounds;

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
              Ruleta impredecible en WebAssembly, modo Individual o Parejas, retos locos, aplausómetro y placa descargable del podio.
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

          {/* Modalidad: Individual / Parejas / Sorpresa */}
          <div className="space-y-2">
            <p className="text-[11px] font-black uppercase tracking-widest text-slate-500 dark:text-zinc-400">
              Modalidad de micrófonos
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {[
                { id: 'solo', label: 'Individual', desc: '1 cantante por turno', icon: User },
                { id: 'duos', label: 'Parejas (2 mics)', desc: 'Sortea 2 personas por tema', icon: Users },
                { id: 'mixed', label: 'Sorpresa', desc: 'Mezcla solos y parejas random', icon: Sparkles },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = playMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPlayMode(opt.id)}
                    className={`p-3.5 rounded-2xl border text-left transition-all ${
                      active
                        ? 'bg-rose-500/10 border-rose-500 text-rose-600 dark:text-rose-400 shadow-sm'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 dark:bg-zinc-900/60 dark:border-zinc-800 dark:text-zinc-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-black text-sm">
                      <Icon className="w-4 h-4" />
                      {opt.label}
                    </div>
                    <p className="text-[11px] opacity-75 mt-0.5">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Opciones principales */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 dark:bg-zinc-900/60 dark:border-zinc-800 space-y-2">
              <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Rondas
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
              <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400 flex items-center justify-between">
                <span>Temas</span>
                {loadingDuos && <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-500" />}
              </p>
              <select
                value={poolSource}
                onChange={(e) => handlePoolSourceChange(e.target.value)}
                className="w-full px-3 py-2 rounded-xl text-xs font-bold border bg-white border-slate-200 text-slate-800 dark:bg-zinc-950 dark:border-zinc-800 dark:text-zinc-100"
              >
                <option value="mix">
                  Mix (todos · {dedupeVideos([...queue, ...duosVideos, ...videos, ...favorites, ...history]).length})
                </option>
                <option value="duos">
                  Solo Dúos / 2 voces {duosVideos.length > 0 ? `(${duosVideos.length})` : '(cargar)'}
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

          {/* Extras de Show: Retos, Aplausómetro y Calibración de ruido */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setChallengesEnabled((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors ${
                challengesEnabled
                  ? 'bg-violet-500/15 border-violet-500/35 text-violet-700 dark:text-violet-300'
                  : 'bg-slate-50 border-slate-200 text-slate-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-400'
              }`}
            >
              <Dices className="w-3.5 h-3.5" />
              Retos locos: {challengesEnabled ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={() => setApplauseEnabled((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors ${
                applauseEnabled && useMic
                  ? 'bg-amber-500/15 border-amber-500/35 text-amber-700 dark:text-amber-300'
                  : 'bg-slate-50 border-slate-200 text-slate-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-400'
              }`}
            >
              👏 Aplausómetro: {applauseEnabled && useMic ? 'ON' : 'OFF'}
            </button>

            {useMic && (
              <button
                type="button"
                disabled={calibrating}
                onClick={handleCalibrateNoise}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border bg-slate-50 border-slate-200 text-slate-700 hover:border-rose-400 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300 disabled:opacity-60"
              >
                {calibrating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-500" />
                    Midiendo ruido... {calibrationPct}%
                  </>
                ) : (
                  <>
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    {calibrationDone
                      ? `Calibrado (${Math.round(noiseFloor * 1000)})`
                      : 'Calibrar ruido (2.5s)'}
                  </>
                )}
              </button>
            )}
          </div>

          {duosError && (
            <p className="text-xs font-semibold text-rose-500 bg-rose-500/10 border border-rose-500/20 rounded-xl px-4 py-2.5">
              {duosError}
            </p>
          )}

          {playMode === 'duos' && players.length < 2 && (
            <p className="text-xs font-semibold text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-2.5">
              Para jugar en Parejas necesitás al menos 2 jugadores en la lista.
            </p>
          )}

          {songPool.length === 0 && !loadingDuos && (
            <p className="text-xs font-semibold text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">
              No hay canciones cargadas en esa fuente todavía. Volvé al inicio para cargar una categoría o cambiá la fuente.
            </p>
          )}

          <button
            type="button"
            disabled={
              players.length === 0 ||
              (playMode === 'duos' && players.length < 2) ||
              songPool.length === 0 ||
              loadingDuos ||
              !engine
            }
            onClick={startNewGame}
            className="w-full py-4 rounded-2xl font-black text-base tracking-wide bg-gradient-to-r from-rose-600 via-orange-500 to-amber-500 text-white shadow-lg shadow-rose-500/30 hover:opacity-95 disabled:opacity-40 transition-all cursor-pointer"
          >
            ¡QUE ARRANQUE EL SHOW! ({previewTurnsCount} turnos)
          </button>
        </div>
      )}

      {/* FASE 2: RULETA ARCADE WASM */}
      {phase === 'roulette' && (
        <div className="rounded-3xl border bg-white border-slate-200 dark:bg-zinc-950 dark:border-zinc-800 p-6 sm:p-8 shadow-xl text-center space-y-6">
          <div className="space-y-2">
            <div className="flex items-center justify-center gap-2">
              <span className="text-xs font-black uppercase tracking-widest text-rose-500">
                Ronda {currentRound} de {rounds} · Turno {turnIndex + 1}/{totalTurns}
              </span>
              {currentTurn.isDuo && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400 border border-fuchsia-500/30">
                  <Users className="w-3 h-3" />
                  Dúo · 2 Mics
                </span>
              )}
            </div>

            {currentTurn.isDuo ? (
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                {currentSingers.map((name, idx) => (
                  <div key={name} className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-2xl bg-gradient-to-r ${
                        playerColorMap[name] || AVATAR_COLORS[idx]
                      } text-white font-black text-xl sm:text-2xl shadow-md`}
                    >
                      {name}
                    </span>
                    {idx === 0 && (
                      <span className="text-xl font-black text-slate-400 dark:text-zinc-500">&amp;</span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <h2 className="text-3xl sm:text-4xl font-black tracking-tight">
                ¡Al escenario, {currentSingersLabel}!
              </h2>
            )}
          </div>

          <GameRoulette
            engine={engine}
            songPool={songPool}
            winnerSong={selectedSong}
            spinConfig={spinConfig}
            muted={sfxMuted}
            onSpinEnd={handleRouletteEnd}
          />

          {selectedSong && !spinning && (
            <div className="animate-[slide-up_0.3s_ease-out] space-y-1">
              <p className="text-xs font-black uppercase tracking-widest text-emerald-500">
                {pickedManually ? 'Tema elegido a mano' : 'Tema sorteado'}
              </p>
              <p className="text-lg font-black line-clamp-2 max-w-xl mx-auto">
                {selectedSong.title}
              </p>
            </div>
          )}

          {/* Tarjeta de Reto / Prenda opcional */}
          {challengesEnabled && currentChallenge && (
            <div className="max-w-xl mx-auto p-3.5 rounded-2xl border border-violet-500/30 bg-violet-500/10 flex items-center justify-between gap-3 text-left">
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-widest text-violet-600 dark:text-violet-300 flex items-center gap-1">
                  <Dices className="w-3.5 h-3.5" />
                  Reto opcional (+15 pts del jurado)
                </p>
                <p className="text-xs sm:text-sm font-bold text-slate-800 dark:text-zinc-100 mt-0.5">
                  {currentChallenge}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setCurrentChallenge(pickRandomChallenge(currentTurn.isDuo, currentChallenge))
                }
                title="Cambiar reto"
                className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold border border-violet-500/30 bg-white/70 dark:bg-zinc-900 text-violet-700 dark:text-violet-300 hover:bg-violet-500/20 shrink-0"
              >
                Otro reto
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {currentTurn.isDuo && players.length > 2 && (
              <button
                type="button"
                disabled={spinning}
                onClick={handleReshufflePair}
                className="flex items-center gap-2 px-4 py-3 rounded-xl font-bold text-sm border border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-600 dark:text-fuchsia-400 hover:bg-fuchsia-500/20 disabled:opacity-40"
              >
                <Users className="w-4 h-4" />
                Otra pareja
              </button>
            )}

            <button
              type="button"
              disabled={spinning}
              onClick={() => triggerSpin(usedVideoIds, currentTurn.isDuo)}
              className="flex items-center gap-2 px-5 py-3 rounded-xl font-bold text-sm border border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
            >
              <Shuffle className="w-4 h-4" />
              Sortear otro tema
            </button>

            <button
              type="button"
              disabled={spinning || !selectedSong}
              onClick={() => launchCountdownForSong(selectedSong)}
              className={`flex items-center gap-2 px-8 py-3 rounded-xl font-black text-sm bg-gradient-to-r from-rose-600 to-orange-500 text-white shadow-lg shadow-rose-500/30 hover:opacity-95 disabled:opacity-40 transition-transform ${
                !spinning ? 'scale-105' : ''
              }`}
            >
              <Play className="w-4 h-4 fill-current" />
              ¡CANTAR AHORA!
            </button>
          </div>

          {/* Buscador manual dentro del juego */}
          <div className="pt-5 mt-2 border-t border-slate-200 dark:border-zinc-800 text-left space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-black uppercase tracking-widest text-slate-500 dark:text-zinc-400">
                ¿Preferís elegir el tema? Buscalo acá sin salir del juego
              </p>
              <div className="inline-flex rounded-xl p-0.5 bg-slate-100 border border-slate-200 dark:bg-zinc-900 dark:border-zinc-800 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setCustomSearchMode('karaoke')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg transition-colors ${
                    customSearchMode === 'karaoke'
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-600 dark:text-zinc-400'
                  }`}
                >
                  <Mic className="w-3 h-3" />
                  Karaoke
                </button>
                <button
                  type="button"
                  onClick={() => setCustomSearchMode('free')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg transition-colors ${
                    customSearchMode === 'free'
                      ? 'bg-slate-900 text-white dark:bg-zinc-100 dark:text-black'
                      : 'text-slate-600 dark:text-zinc-400'
                  }`}
                >
                  <Video className="w-3 h-3" />
                  Video / Libre
                </button>
              </div>
            </div>

            <form onSubmit={handleCustomSearch} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={customQuery}
                  onChange={(e) => setCustomQuery(e.target.value)}
                  placeholder={
                    customSearchMode === 'karaoke'
                      ? 'Buscar karaoke o pegar link de YouTube...'
                      : 'Buscar cualquier videoclip / canción o pegar link...'
                  }
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-sm border bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-rose-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>
              <button
                type="submit"
                disabled={customSearching || !customQuery.trim()}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-black bg-slate-900 text-white hover:bg-slate-800 dark:bg-zinc-100 dark:text-black dark:hover:bg-white disabled:opacity-40"
              >
                {customSearching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                Buscar
              </button>
            </form>

            {customError && <p className="text-xs font-semibold text-rose-500">{customError}</p>}

            {customResults.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                {customResults.map((song) => (
                  <div
                    key={song.videoId}
                    className="flex items-center gap-2.5 p-2 rounded-xl border bg-slate-50 border-slate-200 hover:border-rose-400 dark:bg-zinc-900 dark:border-zinc-800 dark:hover:border-rose-500/60 transition-colors"
                  >
                    <div className="w-20 aspect-video rounded-lg overflow-hidden bg-zinc-800 shrink-0 relative">
                      <img
                        src={song.thumbnail || FALLBACK_THUMBNAIL}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                      {song.durationLabel && (
                        <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/80 text-white text-[9px] font-bold">
                          {song.durationLabel}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold line-clamp-2 leading-tight text-slate-800 dark:text-zinc-100">
                        {song.title}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-zinc-400 truncate uppercase mt-0.5">
                        {song.channelTitle}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectCustomSong(song, true)}
                      className="px-3 py-2 rounded-lg text-[11px] font-black bg-rose-600 text-white hover:bg-rose-500 shrink-0"
                    >
                      Cantar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* FASE 2.5: CUENTA REGRESIVA 3 - 2 - 1 - ¡A CANTAR! */}
      {phase === 'countdown' && (
        <div className="rounded-3xl border border-zinc-800 bg-zinc-950 text-white p-8 sm:p-12 shadow-2xl text-center space-y-6">
          <div className="space-y-1">
            <p className="text-xs font-black uppercase tracking-[0.25em] text-rose-400">
              {currentTurn.isDuo ? '¡Agarren los 2 micrófonos!' : '¡Agarrá el micrófono!'}
            </p>
            <h2 className="text-3xl sm:text-5xl font-black tracking-tight">
              {currentSingersLabel}
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400 line-clamp-1 max-w-lg mx-auto">
              {selectedSong?.title}
            </p>
          </div>

          <div
            key={countdownNum}
            className="py-4 text-7xl sm:text-9xl font-black tracking-tighter bg-clip-text text-transparent bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 animate-bounce"
          >
            {countdownNum > 0 ? countdownNum : '¡A CANTAR!'}
          </div>

          {challengesEnabled && currentChallenge && (
            <p className="max-w-md mx-auto text-xs sm:text-sm font-bold text-violet-300 bg-violet-500/15 border border-violet-500/30 rounded-2xl px-4 py-2.5">
              🎲 Reto: {currentChallenge}
            </p>
          )}

          <button
            type="button"
            onClick={() => setPhase('singing')}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-400 hover:text-white"
          >
            <FastForward className="w-3.5 h-3.5" />
            Saltar cuenta regresiva
          </button>
        </div>
      )}

      {/* FASE 3: CANTANDO (MODO TV FULLSCREEN INTEGRADO CON VIDEO + VISUALIZADOR WASM) */}
      {phase === 'singing' && selectedSong && (
        <div
          ref={stageFullscreenRef}
          className={
            isTvFullscreen
              ? 'h-screen w-screen bg-zinc-950 text-zinc-100 p-4 flex flex-col gap-3'
              : 'space-y-4'
          }
        >
          <div
            className={`flex flex-wrap items-center justify-between gap-3 p-3.5 sm:p-4 rounded-2xl border ${
              isTvFullscreen
                ? 'bg-zinc-900/90 border-zinc-800 shrink-0'
                : 'bg-white border-slate-200 dark:bg-zinc-900 dark:border-zinc-800'
            }`}
          >
            <div className="min-w-0">
              <span className="text-[11px] font-black uppercase tracking-widest text-rose-500 flex items-center gap-1.5">
                Ronda {currentRound}/{rounds} · {currentTurn.isDuo ? 'Dúo (2 Mics)' : 'Al micrófono'}
              </span>
              <h2 className="text-lg sm:text-xl font-black truncate">{currentSingersLabel}</h2>
              {challengesEnabled && currentChallenge && (
                <p className="text-[11px] font-semibold text-violet-500 dark:text-violet-300 truncate max-w-md">
                  🎲 {currentChallenge}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setUseMic((prev) => !prev)}
                title={useMic ? 'Apagar micrófono en vivo' : 'Prender micrófono en vivo'}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-colors ${
                  useMic && micStatus === 'active'
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                    : isTvFullscreen
                    ? 'bg-zinc-950 border-zinc-700 text-zinc-300'
                    : 'border-slate-200 bg-slate-50 text-slate-600 dark:bg-zinc-950 dark:border-zinc-700 dark:text-zinc-300'
                }`}
              >
                {useMic ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                {useMic ? 'Mic ON' : 'Mic OFF'}
              </button>

              <button
                type="button"
                onClick={handleToggleTvFullscreen}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border ${
                  isTvFullscreen
                    ? 'bg-zinc-950 border-zinc-700 text-zinc-200 hover:bg-zinc-800'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:bg-zinc-950 dark:border-zinc-700 dark:text-zinc-200'
                }`}
              >
                {isTvFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    Salir TV
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    Modo TV
                  </>
                )}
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
            className={
              isTvFullscreen
                ? 'flex-1 min-h-0 w-full rounded-2xl overflow-hidden shadow-2xl bg-black ring-1 ring-white/10'
                : 'aspect-video w-full rounded-2xl overflow-hidden shadow-2xl bg-black ring-1 ring-slate-200 dark:ring-white/10'
            }
          >
            <div ref={playerContainerRef} className="w-full h-full" />
          </div>

          <div className={isTvFullscreen ? 'shrink-0' : ''}>
            <GameStageCanvas
              engine={engine}
              micSessionRef={micSessionRef}
              micStatus={micStatus}
              liveMetrics={liveMetrics}
              onComboUp={handleComboUp}
            />
          </div>
        </div>
      )}

      {/* FASE 3.5: APLAUSÓMETRO DEL PÚBLICO */}
      {phase === 'applause' && (
        <div className="rounded-3xl border border-amber-500/40 bg-zinc-950 text-white p-8 sm:p-10 shadow-2xl text-center space-y-6">
          <div className="space-y-1">
            <span className="text-xs font-black uppercase tracking-[0.2em] text-amber-400">
              ¡Bonus del público!
            </span>
            <h2 className="text-3xl sm:text-4xl font-black">
              👏 ¡APLAUSOS Y GRITOS! 🔊
            </h2>
            <p className="text-xs text-zinc-400">
              Hagan ruido para sumar hasta +15 pts extra a {currentSingersLabel}
            </p>
          </div>

          <div className="max-w-md mx-auto space-y-3">
            <div className="h-8 rounded-full bg-zinc-900 border border-zinc-800 overflow-hidden p-1">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-rose-500 transition-all duration-75"
                style={{ width: `${Math.max(6, applauseLevel)}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-xs font-black">
              <span className="text-zinc-400">Ruido en sala: {applauseLevel}%</span>
              <span className="text-amber-400 text-base">+{applauseBonusLive} pts bonus</span>
            </div>

            <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
              <div
                className="h-full bg-white/80 transition-all duration-75"
                style={{ width: `${Math.round((1 - applauseProgress) * 100)}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleSkipApplause}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold border border-zinc-800 text-zinc-400 hover:text-white"
          >
            <FastForward className="w-3.5 h-3.5" />
            Ver puntaje ya
          </button>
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
              {lastResult.isDuo ? ' · Puntos para ambos' : ''}
            </span>
            <h2 className="text-2xl font-black mt-1">{lastResult.label}</h2>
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
            {lastResult.applauseBonus > 0 && (
              <span className="inline-block mt-2 px-3 py-0.5 rounded-full text-xs font-black bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                Incluye +{lastResult.applauseBonus} pts del Aplausómetro 👏
              </span>
            )}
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

          {/* Ajuste manual del jurado + Cumplió reto */}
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
            {lastResult.challenge && (
              <button
                type="button"
                onClick={handleToggleChallengeBonus}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-black border transition-colors ${
                  challengeAwarded
                    ? 'bg-violet-600 text-white border-violet-500'
                    : 'border-violet-500/35 bg-violet-500/15 text-violet-700 dark:text-violet-300 hover:bg-violet-500/25'
                }`}
              >
                <Dices className="w-3.5 h-3.5" />
                {challengeAwarded ? '✓ Reto (+15)' : '+15 Cumplió reto'}
              </button>
            )}
          </div>

          {/* Ranking parcial */}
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

      {/* FASE 5: PODIO FINAL + PREMIOS GRACIOSOS + PLACA PNG WHATSAPP */}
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
            <div className="max-w-lg mx-auto p-3.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 flex items-center gap-3 text-left">
              <Award className="w-7 h-7 text-amber-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-widest text-amber-600 dark:text-amber-400">
                  Mejor interpretación ({bestPerformance.score} pts)
                </p>
                <p className="text-xs font-black truncate">
                  {bestPerformance.label} · {bestPerformance.song?.title}
                </p>
              </div>
            </div>
          )}

          {/* Premios graciosos de la noche */}
          {podiumAwards.length > 0 && (
            <div className="max-w-lg mx-auto space-y-2.5 text-left">
              <p className="text-[11px] font-black uppercase tracking-widest text-center text-slate-500 dark:text-zinc-400">
                Premios de la noche
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {podiumAwards.map((aw) => (
                  <div
                    key={aw.id}
                    className="p-3 rounded-2xl border bg-slate-50 border-slate-200 dark:bg-zinc-900 dark:border-zinc-800"
                  >
                    <p className="text-[11px] font-black uppercase tracking-wide text-rose-500">
                      {aw.emoji} {aw.title}
                    </p>
                    <p className="text-sm font-black truncate mt-0.5">{aw.winner}</p>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400">{aw.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {ranking.length > 3 && (
            <div className="max-w-lg mx-auto space-y-2 text-left">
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
              onClick={() =>
                downloadPodiumCard({ ranking, bestPerformance, awards: podiumAwards })
              }
              className="flex items-center gap-2 px-6 py-3 rounded-xl font-black text-sm bg-emerald-600 text-white hover:bg-emerald-500 shadow-lg shadow-emerald-600/25"
            >
              <Download className="w-4 h-4" />
              Guardar placa (PNG)
            </button>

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
