const NOTE_NAMES_ES = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];

export function midiToNoteInfo(midiFloat) {
  if (!midiFloat || midiFloat <= 0) return null;
  const rounded = Math.round(midiFloat);
  const idx = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return {
    name: `${NOTE_NAMES_ES[idx]}${octave}`,
    shortName: NOTE_NAMES_ES[idx],
    midi: rounded,
  };
}

let enginePromise = null;

function createJsFallbackEngine() {
  const audioBuf = new Float32Array(2048);
  const audioOut = new Float32Array(6);
  const freqIn = new Uint8Array(64);
  const bars = new Float32Array(32);
  const peaks = new Float32Array(32);
  let t = 0;
  let rActive = false;
  let rElapsed = 0;
  let rDur = 3;
  let rStart = 0;
  let rTarget = 0;
  let rPos = 0;
  let rVel = 0;
  let rStride = 220;
  let rLastTick = 0;

  return {
    isWasm: false,
    audioBufLen: 2048,
    getAudioBuffer: () => audioBuf,
    getFreqBuffer: () => freqIn,
    resetAudio: () => audioOut.fill(0),
    analyzeAudio: (len) => {
      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < len; i += 1) {
        const s = audioBuf[i];
        sumSq += s * s;
        if (Math.abs(s) > peak) peak = Math.abs(s);
      }
      audioOut[0] = Math.sqrt(sumSq / Math.max(len, 1));
      audioOut[1] = peak;
      audioOut[2] = 0;
      audioOut[3] = 0;
      audioOut[4] = 0;
      audioOut[5] = 0;
      return audioOut;
    },
    updateSpectrum: (dt, active) => {
      t += dt;
      for (let i = 0; i < 32; i += 1) {
        const target = active
          ? Math.min(1, freqIn[i * 2] / 255)
          : 0.1 + 0.45 * Math.abs(Math.sin(t * 3.5 + i * 0.35));
        bars[i] += (target - bars[i]) * Math.min(1, dt * 12);
        peaks[i] = Math.max(bars[i], peaks[i] - dt * 0.5);
      }
      return { bars, peaks };
    },
    clearParticles: () => {},
    spawnBurst: () => {},
    stepParticles: () => 0,
    getParticlesView: () => ({ data: new Float32Array(0), count: 0, stride: 10 }),
    rouletteStart: (start, target, stride, dur) => {
      rActive = true;
      rElapsed = 0;
      rStart = start;
      rTarget = target;
      rPos = start;
      rVel = 1;
      rStride = Math.max(10, stride);
      rDur = Math.max(0.8, dur);
      rLastTick = Math.floor(start / rStride);
    },
    rouletteStep: (dt) => {
      if (!rActive) return 0;
      rElapsed += dt;
      const p = Math.min(1, rElapsed / rDur);
      const inv = 1 - p;
      rVel = inv ** 4;
      rPos = rStart + (rTarget - rStart) * (1 - inv ** 5);
      if (p >= 1) {
        rPos = rTarget;
        rVel = 0;
        rActive = false;
        return 2;
      }
      const tick = Math.floor(rPos / rStride);
      if (tick !== rLastTick) {
        rLastTick = tick;
        return 1;
      }
      return 0;
    },
    roulettePosition: () => rPos,
    rouletteVelocity: () => rVel,
  };
}

export function loadKaraokeWasmEngine() {
  if (enginePromise) return enginePromise;

  enginePromise = (async () => {
    try {
      const wasmUrl = new URL('./karaoke-engine.wasm', window.location.href).toString();
      const response = await fetch(wasmUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      let instantiated;
      const contentType = response.headers.get('content-type') || '';
      if (typeof WebAssembly.instantiateStreaming === 'function' && contentType.includes('wasm')) {
        instantiated = await WebAssembly.instantiateStreaming(response);
      } else {
        const bytes = await response.arrayBuffer();
        instantiated = await WebAssembly.instantiate(bytes);
      }

      const exp = instantiated.instance.exports;
      exp.seed_rng(((Date.now() & 0xffffffff) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);

      const audioPtr = exp.audio_buf_ptr();
      const audioBufLen = exp.audio_buf_len();
      const audioOutPtr = exp.audio_out_ptr();
      const freqPtr = exp.freq_in_ptr();
      const barsPtr = exp.bars_ptr();
      const peaksPtr = exp.peaks_ptr();
      const particlesPtr = exp.particles_ptr();
      const stride = exp.particle_stride();

      return {
        isWasm: true,
        audioBufLen,
        getAudioBuffer: () => new Float32Array(exp.memory.buffer, audioPtr, audioBufLen),
        getFreqBuffer: () => new Uint8Array(exp.memory.buffer, freqPtr, 64),
        resetAudio: () => exp.reset_audio(),
        analyzeAudio: (len, sampleRate) => {
          exp.analyze_audio(len, sampleRate);
          return new Float32Array(exp.memory.buffer, audioOutPtr, 6);
        },
        updateSpectrum: (dt, micActive, hype = 0) => {
          exp.update_spectrum(dt, micActive ? 1 : 0, hype);
          return {
            bars: new Float32Array(exp.memory.buffer, barsPtr, 32),
            peaks: new Float32Array(exp.memory.buffer, peaksPtr, 32),
          };
        },
        clearParticles: () => exp.clear_particles(),
        spawnBurst: (x, y, count, mode = 0, dirX = 0) => exp.spawn_burst(x, y, count, mode, dirX),
        stepParticles: (dt, width, height) => exp.step_particles(dt, width, height),
        getParticlesView: () => {
          const count = exp.particle_count();
          return {
            data: new Float32Array(exp.memory.buffer, particlesPtr, count * stride),
            count,
            stride,
          };
        },
        rouletteStart: (start, target, itemStride, dur) =>
          exp.roulette_start(start, target, itemStride, dur),
        rouletteStep: (dt) => exp.roulette_step(dt),
        roulettePosition: () => exp.roulette_position(),
        rouletteVelocity: () => exp.roulette_velocity(),
      };
    } catch (err) {
      console.warn('WASM engine fallback a JS:', err);
      return createJsFallbackEngine();
    }
  })();

  return enginePromise;
}
