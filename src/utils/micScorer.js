/**
 * Sesión de micrófono conectada al motor Rust WebAssembly (YIN pitch + RMS + combo).
 * 100% local en memoria: no graba ni envía audio a ningún servidor.
 */
import { midiToNoteInfo } from '../wasm/engine';

const VERDICTS = [
  { min: 95, title: '¡SE CAE EL ESTADIO!', subtitle: 'Directo al Luna Park. El jurado de pie.' },
  { min: 88, title: '¡TEMAZO TOTAL!', subtitle: 'Afinación, actitud y un fernet ganado.' },
  { min: 80, title: '¡MUY BIEN AHÍ!', subtitle: 'Pasaste la prueba con altura y mucha onda.' },
  { min: 72, title: 'ZAFÓ CON ACTITUD', subtitle: 'Hubo un par de gallos pero se cantó con el alma.' },
  { min: 62, title: 'NIVEL DUCHA', subtitle: 'Más ganas que afinación, pero la rompiste igual.' },
  { min: 0, title: '¿ESTABA PRENDIDO EL MIC?', subtitle: 'Para la próxima sin timidez, ¡a todo pulmón!' },
];

export function getScoreVerdict(score) {
  return VERDICTS.find((v) => score >= v.min) || VERDICTS[VERDICTS.length - 1];
}

export function generateFictitiousScore() {
  const energy = Math.floor(68 + Math.random() * 31);
  const consistency = Math.floor(66 + Math.random() * 33);
  const pitchStability = Math.floor(65 + Math.random() * 34);
  const maxCombo = Math.floor(2 + Math.random() * 3);
  const total = Math.min(
    100,
    Math.max(60, Math.round(energy * 0.38 + consistency * 0.32 + pitchStability * 0.3))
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

export async function startWasmMicSession(engine, onMetrics) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Tu navegador no soporta acceso al micrófono.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: false,
    },
  });

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AudioCtx();
  const source = audioCtx.createMediaStreamSource(stream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.72;
  source.connect(analyser);

  const sampleRate = audioCtx.sampleRate;
  const timeTemp = new Float32Array(1024);
  const freqTemp = new Uint8Array(64);
  engine?.resetAudio?.();

  let stopped = false;
  let totalFrames = 0;
  let activeFrames = 0;
  let pitchedFrames = 0;
  let inTuneFrames = 0;
  let rmsSum = 0;
  let peakRms = 0;
  let streakFrames = 0;
  let maxCombo = 1;
  let livePoints = 0;
  let lastComboTier = 1;

  const sampleFrame = () => {
    if (stopped) return null;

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
    rmsSum += rms;

    const isVoice = rms > 0.02;
    if (isVoice) {
      activeFrames += 1;
      streakFrames += 1;
    } else {
      streakFrames = Math.max(0, streakFrames - 2);
    }

    const comboTier =
      streakFrames > 150 ? 4 : streakFrames > 85 ? 3 : streakFrames > 35 ? 2 : 1;
    if (comboTier > maxCombo) maxCombo = comboTier;

    const comboUp = comboTier > lastComboTier;
    lastComboTier = comboTier;

    if (pitchHz > 0 && confidence >= 0.6) {
      pitchedFrames += 1;
      if (Math.abs(cents) <= 32) {
        inTuneFrames += 1;
      }
      livePoints += Math.round((2 + comboTier * 1.5) * (Math.abs(cents) <= 28 ? 1.4 : 1));
    } else if (isVoice) {
      livePoints += comboTier;
    }

    const level = Math.min(100, Math.round(rms * 420));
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

    if (totalFrames < 18) {
      return generateFictitiousScore();
    }

    const avgRms = rmsSum / totalFrames;
    const activeRatio = activeFrames / totalFrames;
    const tuneRatio = pitchedFrames > 8 ? inTuneFrames / pitchedFrames : activeRatio * 0.72;

    const energy = Math.min(100, Math.max(38, Math.round(46 + avgRms * 520 + peakRms * 55)));
    const consistency = Math.min(100, Math.max(36, Math.round(42 + activeRatio * 88)));
    const pitchStability = Math.min(
      100,
      Math.max(42, Math.round(50 + tuneRatio * 50 + (maxCombo - 1) * 3))
    );

    const total = Math.min(
      100,
      Math.max(45, Math.round(energy * 0.36 + consistency * 0.32 + pitchStability * 0.32))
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
