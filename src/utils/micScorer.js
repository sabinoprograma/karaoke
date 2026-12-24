/**
 * Analizador simple de micrófono en tiempo real usando Web Audio API.
 * 100% local en memoria: no graba ni envía audio a ningún servidor.
 */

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
  const energy = Math.floor(66 + Math.random() * 34);
  const consistency = Math.floor(64 + Math.random() * 36);
  const expressiveness = Math.floor(65 + Math.random() * 35);
  const total = Math.min(100, Math.max(60, Math.round(energy * 0.4 + consistency * 0.35 + expressiveness * 0.25)));
  return {
    total,
    energy,
    consistency,
    expressiveness,
    usedMic: false,
  };
}

export async function startMicMonitor(onLevel) {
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
  analyser.fftSize = 1024;
  source.connect(analyser);

  const buffer = new Float32Array(analyser.fftSize);
  let totalFrames = 0;
  let activeFrames = 0;
  let rmsSum = 0;
  let peakRms = 0;
  const zcrSamples = [];
  let stopped = false;

  const timer = window.setInterval(() => {
    if (stopped) return;
    analyser.getFloatTimeDomainData(buffer);

    let sumSq = 0;
    let zeroCrossings = 0;
    for (let i = 0; i < buffer.length; i += 1) {
      const sample = buffer[i];
      sumSq += sample * sample;
      if (i > 0 && ((buffer[i - 1] >= 0 && sample < 0) || (buffer[i - 1] < 0 && sample >= 0))) {
        zeroCrossings += 1;
      }
    }

    const rms = Math.sqrt(sumSq / buffer.length);
    totalFrames += 1;
    rmsSum += rms;
    if (rms > peakRms) peakRms = rms;

    // Umbral razonable para distinguir voz de ruido ambiente
    if (rms > 0.022) {
      activeFrames += 1;
      zcrSamples.push(zeroCrossings / buffer.length);
    }

    // Nivel normalizado 0..100 para el vúmetro visual
    const level = Math.min(100, Math.round(rms * 420));
    onLevel?.(level);
  }, 80);

  const stop = () => {
    if (stopped) return generateFictitiousScore();
    stopped = true;
    window.clearInterval(timer);
    stream.getTracks().forEach((track) => track.stop());
    audioCtx.close().catch(() => {});

    if (totalFrames < 10) {
      return generateFictitiousScore();
    }

    const avgRms = rmsSum / totalFrames;
    const activeRatio = activeFrames / totalFrames;

    // Energía (0..100) basada en volumen promedio + pico
    const energy = Math.min(100, Math.max(35, Math.round(45 + avgRms * 520 + peakRms * 65)));

    // Constancia (0..100) basada en cuánto tiempo cantó
    const consistency = Math.min(100, Math.max(35, Math.round(40 + activeRatio * 85)));

    // Expresividad (0..100) basada en variación del tono/timbre (desvío de ZCR)
    let expressiveness = 62;
    if (zcrSamples.length >= 5) {
      const mean = zcrSamples.reduce((acc, v) => acc + v, 0) / zcrSamples.length;
      const variance =
        zcrSamples.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / zcrSamples.length;
      const std = Math.sqrt(variance);
      expressiveness = Math.min(100, Math.max(50, Math.round(58 + std * 520)));
    }

    const total = Math.min(
      100,
      Math.max(45, Math.round(energy * 0.4 + consistency * 0.35 + expressiveness * 0.25))
    );

    return {
      total,
      energy,
      consistency,
      expressiveness,
      usedMic: true,
    };
  };

  return { stop };
}
