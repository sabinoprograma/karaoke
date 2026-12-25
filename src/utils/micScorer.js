/**
 * Sesión de micrófono conectada al motor Rust WebAssembly (YIN pitch + RMS + combo).
 * 100% local en memoria: no graba ni envía audio a ningún servidor.
 */
import { midiToNoteInfo } from '../wasm/engine';

const VERDICTS = [
  { min: 92, title: '¡SE CAE EL ESTADIO!', subtitle: 'Directo al Luna Park. El jurado de pie.' },
  { min: 82, title: '¡TEMAZO TOTAL!', subtitle: 'Afinación, pulmón y un fernet bien ganado.' },
  { min: 70, title: '¡MUY BIEN AHÍ!', subtitle: 'La defendiste con altura y mucha onda.' },
  { min: 56, title: 'ZAFÓ CON ACTITUD', subtitle: 'Hubo un par de gallos pero se cantó con el alma.' },
  { min: 40, title: 'NIVEL DUCHA', subtitle: 'Faltó garra o afinación, pero la risa no faltó.' },
  { min: 22, title: '¡CANTÁ MÁS FUERTE!', subtitle: 'Apenas se escuchó — ¡sin timidez la próxima!' },
  { min: 0, title: '¿ESTABA PRENDIDO EL MIC?', subtitle: 'Silencio total o cortaste el tema al toque 😂' },
];

export function getScoreVerdict(score) {
  return VERDICTS.find((v) => score >= v.min) || VERDICTS[VERDICTS.length - 1];
}

export function generateFictitiousScore() {
  const energy = Math.floor(42 + Math.random() * 52);
  const consistency = Math.floor(40 + Math.random() * 54);
  const pitchStability = Math.floor(38 + Math.random() * 56);
  const maxCombo = Math.floor(1 + Math.random() * 4);
  const total = Math.min(
    98,
    Math.max(35, Math.round(energy * 0.36 + consistency * 0.32 + pitchStability * 0.32))
  );
  return {
    total,
    energy,
    consistency,
    pitchStability,
    maxCombo,
    usedMic: false,
    usedWasm: false,
  };
}

export const DEFAULT_NOISE_FLOOR = 0.032;

const RAW_MIC_CONSTRAINTS = {
  audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  },
};

/**
 * Mide el ruido ambiente durante ~2.5s para calibrar el umbral de voz del mic.
 */
export async function calibrateAmbientNoise(durationMs = 2500, onProgress) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Tu navegador no soporta acceso al micrófono.');
  }
  const stream = await navigator.mediaDevices.getUserMedia(RAW_MIC_CONSTRAINTS);
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AudioCtx();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});

  const source = audioCtx.createMediaStreamSource(stream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);

  const buf = new Float32Array(1024);
  const samples = [];
  const start = performance.now();

  return new Promise((resolve) => {
    const timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sumSq = 0;
      for (let i = 0; i < buf.length; i += 1) sumSq += buf[i] * buf[i];
      const rms = Math.sqrt(sumSq / buf.length);
      samples.push(rms);

      const elapsed = performance.now() - start;
      onProgress?.(Math.min(1, elapsed / durationMs), Math.min(100, Math.round(rms * 380)));

      if (elapsed >= durationMs) {
        window.clearInterval(timer);
        stream.getTracks().forEach((t) => t.stop());
        audioCtx.close().catch(() => {});

        const sorted = [...samples].sort((a, b) => a - b);
        const p85 = sorted[Math.floor(sorted.length * 0.85)] || 0.015;
        // Umbral justo por encima del ruido ambiente (clamped seguro)
        const floor = Math.min(0.14, Math.max(0.022, Number((p85 * 1.45 + 0.012).toFixed(4))));
        resolve(floor);
      }
    }, 65);
  });
}

/**
 * Aplausómetro del público: mide gritos/aplausos durante ~4.5s y devuelve bonus (0..15 pts).
 */
export async function startApplauseMeter({ durationMs = 4500, noiseFloor = DEFAULT_NOISE_FLOOR, onTick, onFinish }) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Sin acceso al micrófono.');
  }

  const stream = await navigator.mediaDevices.getUserMedia(RAW_MIC_CONSTRAINTS);
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AudioCtx();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});

  const source = audioCtx.createMediaStreamSource(stream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);

  const buf = new Float32Array(1024);
  const start = performance.now();
  let stopped = false;
  let peakLevel = 0;
  let levelSum = 0;
  let ticks = 0;

  const computeBonus = () => {
    const avg = ticks > 0 ? levelSum / ticks : 0;
    const score = avg * 0.55 + peakLevel * 0.45;
    return Math.min(15, Math.max(0, Math.round((score / 82) * 15)));
  };

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    audioCtx.close().catch(() => {});
  };

  const timer = window.setInterval(() => {
    if (stopped) return;
    analyser.getFloatTimeDomainData(buf);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i += 1) sumSq += buf[i] * buf[i];
    const rms = Math.sqrt(sumSq / buf.length);
    const excess = Math.max(0, rms - noiseFloor * 0.75);
    const level = Math.min(100, Math.round(excess * 520));

    ticks += 1;
    levelSum += level;
    if (level > peakLevel) peakLevel = level;

    const elapsed = performance.now() - start;
    const progress = Math.min(1, elapsed / durationMs);
    const currentBonus = computeBonus();

    onTick?.({ level, progress, currentBonus });

    if (elapsed >= durationMs) {
      cleanup();
      onFinish?.(currentBonus);
    }
  }, 60);

  return {
    stopEarly: () => {
      const b = computeBonus();
      cleanup();
      return b;
    },
  };
}

export async function startWasmMicSession(
  engine,
  onMetrics,
  onDisconnected,
  noiseFloor = DEFAULT_NOISE_FLOOR
) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Tu navegador no soporta acceso al micrófono.');
  }

  // echoCancellation/noiseSuppression en false evita que Chrome en Windows active
  // el modo Comunicación/Hands-Free que congela la reproducción de YouTube.
  const stream = await navigator.mediaDevices.getUserMedia(RAW_MIC_CONSTRAINTS);

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AudioCtx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  const source = audioCtx.createMediaStreamSource(stream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.72;
  source.connect(analyser);

  const track = stream.getAudioTracks()[0];
  if (track) {
    track.onended = () => {
      onDisconnected?.();
    };
  }

  const sampleRate = audioCtx.sampleRate;
  const timeTemp = new Float32Array(1024);
  const freqTemp = new Uint8Array(64);
  engine?.resetAudio?.();

  let stopped = false;
  let totalFrames = 0;
  let activeFrames = 0;
  let pitchedFrames = 0;
  let inTuneFrames = 0;
  let activeRmsSum = 0;
  let peakRms = 0;
  let streakFrames = 0;
  let maxCombo = 1;
  let livePoints = 0;
  let lastComboTier = 1;
  let lastSampleAt = performance.now();
  let activeVoiceSec = 0;

  const sampleFrame = () => {
    if (stopped) return null;

    const now = performance.now();
    const dtSec = Math.min(0.1, Math.max(0.005, (now - lastSampleAt) / 1000));
    lastSampleAt = now;

    analyser.getFloatTimeDomainData(timeTemp);
    analyser.getByteFrequencyData(freqTemp);

    let rms = 0;
    let pitchHz = 0;
    let confidence = 0;
    let midi = 0;
    let cents = 0;

    if (engine) {
      const wasmAudio = engine.getAudioBuffer();
      wasmAudio.set(timeTemp, 0);
      const wasmFreq = engine.getFreqBuffer();
      wasmFreq.set(freqTemp, 0);

      const out = engine.analyzeAudio(timeTemp.length, sampleRate);
      rms = out[0];
      const peak = out[1];
      pitchHz = out[2];
      confidence = out[3];
      midi = out[4];
      cents = out[5];
      if (peak > peakRms) peakRms = peak;
    }

    totalFrames += 1;

    // Umbral calibrado para que el ruido ambiente o susurros no sumen gratis
    const isVoice = rms > noiseFloor;
    if (isVoice) {
      activeFrames += 1;
      activeRmsSum += rms;
      activeVoiceSec += dtSec;
      streakFrames += 1;
    } else {
      streakFrames = Math.max(0, streakFrames - 3);
    }

    // Combos más difíciles de mantener (requieren cantar continuo)
    const comboTier =
      streakFrames > 260 ? 4 : streakFrames > 150 ? 3 : streakFrames > 70 ? 2 : 1;
    if (comboTier > maxCombo) maxCombo = comboTier;

    const comboUp = comboTier > lastComboTier;
    lastComboTier = comboTier;

    // Ventana de afinación más estricta (<= 22 cents y buena confianza YIN)
    if (isVoice && pitchHz > 0 && confidence >= 0.68) {
      pitchedFrames += 1;
      if (Math.abs(cents) <= 22) {
        inTuneFrames += 1;
      }
      livePoints += Math.round((1.5 + comboTier * 1.2) * (Math.abs(cents) <= 20 ? 1.5 : 0.8));
    } else if (isVoice) {
      livePoints += Math.max(1, Math.floor(comboTier * 0.6));
    }

    const level = Math.min(100, Math.round(rms * 380));
    const note = midiToNoteInfo(midi);

    const frame = {
      level,
      rms,
      pitchHz,
      confidence,
      midi,
      cents,
      note,
      comboTier,
      comboUp,
      livePoints,
      isVoice,
    };

    onMetrics?.(frame);
    return frame;
  };

  const stop = () => {
    if (stopped) return generateFictitiousScore();
    stopped = true;
    stream.getTracks().forEach((track) => track.stop());
    audioCtx.close().catch(() => {});

    // Si cortó casi al instante o casi no hubo voz, puntaje bajo realista
    if (totalFrames < 15 || activeVoiceSec < 0.8) {
      return {
        total: Math.round(8 + Math.random() * 10),
        energy: 10,
        consistency: 8,
        pitchStability: 12,
        maxCombo: 1,
        usedMic: true,
        usedWasm: Boolean(engine?.isWasm),
      };
    }

    const avgActiveRms = activeFrames > 0 ? activeRmsSum / activeFrames : 0;
    const activeRatio = activeFrames / totalFrames;

    // Factor de participación: cantar apenas unos segundos penaliza fuerte
    // 0s -> 0.25, 10s -> 0.68, 22s+ -> 1.0
    const durationFactor = Math.min(1, 0.25 + (activeVoiceSec / 22) * 0.75);

    // 1. Energía (sin piso regalado de 46): proyectar la voz de verdad
    const rawEnergy = Math.min(100, Math.round(avgActiveRms * 540 + peakRms * 28));
    const energy = Math.min(100, Math.max(5, Math.round(rawEnergy * durationFactor)));

    // 2. Constancia: cuánto del tema cantó realmente
    const rawConsistency = Math.min(100, Math.round(activeRatio * 115));
    const consistency = Math.min(100, Math.max(5, Math.round(rawConsistency * durationFactor)));

    // 3. Afinación / Estabilidad vocal (YIN): exige notas reales sostenidas
    const pitchCoverage = activeFrames > 0 ? Math.min(1, pitchedFrames / (activeFrames * 0.65)) : 0;
    const tuneAccuracy = pitchedFrames >= 10 ? inTuneFrames / pitchedFrames : 0.25;
    const comboBonus = (maxCombo - 1) * 4;
    const rawPitch = Math.round(tuneAccuracy * 78 * (0.45 + 0.55 * pitchCoverage) + comboBonus);
    const pitchStability = Math.min(100, Math.max(5, Math.round(rawPitch * (0.4 + 0.6 * durationFactor))));

    const total = Math.min(
      100,
      Math.max(5, Math.round(energy * 0.34 + consistency * 0.33 + pitchStability * 0.33))
    );

    return {
      total,
      energy,
      consistency,
      pitchStability,
      maxCombo,
      usedMic: true,
      usedWasm: Boolean(engine?.isWasm),
    };
  };

  return { sampleFrame, stop };
}
