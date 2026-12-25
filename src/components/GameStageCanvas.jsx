import { useEffect, useRef } from 'react';
import { Flame, Mic, MicOff, Music2 } from 'lucide-react';

/**
 * Escenario visualizador de audio a 60 FPS impulsado por Rust WebAssembly:
 * - Ecualizador de 32 bandas neón con peak-hold gravitacional
 * - Curva de afinación (pitch ribbon estilo SingStar) con nota musical en vivo
 * - Chispas / fuego WASM cuando el cantante entra en racha (Combo)
 */
export default function GameStageCanvas({
  engine,
  micSessionRef,
  micStatus,
  liveMetrics,
  onComboUp,
}) {
  const canvasRef = useRef(null);
  const pitchHistoryRef = useRef([]);
  const onComboUpRef = useRef(onComboUp);

  useEffect(() => {
    onComboUpRef.current = onComboUp;
  }, [onComboUp]);

  useEffect(() => {
    if (!engine) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let lastTime = performance.now();
    let emberAccum = 0;

    const draw = (now) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;

      const frame = micSessionRef.current?.sampleFrame?.() || null;
      const isMicLive = micStatus === 'active' && Boolean(frame);
      const comboTier = frame?.comboTier || 1;
      const hype = isMicLive ? (comboTier - 1) / 3 : 0.2;

      if (frame?.comboUp) {
        onComboUpRef.current?.(comboTier);
      }

      // Historial deslizante de pitch (MIDI 45..84)
      const hist = pitchHistoryRef.current;
      hist.push(frame?.midi && frame.confidence >= 0.6 ? frame.midi : 0);
      if (hist.length > 110) hist.shift();

      // Actualizar barras + picos en Rust WASM
      const { bars, peaks } = engine.updateSpectrum(dt, isMicLive, hype);

      // Spawnear brasas en WASM cuando el cantante está en llamas (Combo >= 3)
      if (isMicLive && comboTier >= 3 && frame?.isVoice) {
        emberAccum += dt;
        if (emberAccum >= 0.14) {
          emberAccum = 0;
          engine.spawnBurst(
            window.innerWidth * (0.25 + Math.random() * 0.5),
            window.innerHeight * 0.85,
            comboTier >= 4 ? 10 : 5,
            1,
            0
          );
        }
      }

      // Fondo oscuro escénico con aura reactiva
      ctx.clearRect(0, 0, w, h);
      const bgGrad = ctx.createLinearGradient(0, 0, w, h);
      bgGrad.addColorStop(0, '#09090b');
      bgGrad.addColorStop(0.5, comboTier >= 4 ? '#2b0914' : '#120b1c');
      bgGrad.addColorStop(1, '#09090b');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Líneas guía de pentagrama sutiles
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      for (let g = 1; g <= 4; g += 1) {
        const gy = (h * g) / 5;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
        ctx.stroke();
      }

      // 32 barras de espectro neón (WASM)
      const count = bars.length;
      const gap = 4;
      const barW = Math.max(3, (w - gap * (count + 1)) / count);
      const maxBarH = h * 0.72;

      for (let i = 0; i < count; i += 1) {
        const val = bars[i];
        const peak = peaks[i];
        const x = gap + i * (barW + gap);
        const bh = Math.max(3, val * maxBarH);
        const y = h - bh;

        const barGrad = ctx.createLinearGradient(x, h, x, y);
        barGrad.addColorStop(0, '#f43f5e');
        barGrad.addColorStop(0.55, '#f97316');
        barGrad.addColorStop(1, comboTier >= 4 ? '#fef08a' : '#38bdf8');

        ctx.fillStyle = barGrad;
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, bh, [4, 4, 0, 0]);
        ctx.fill();

        // Tapa peak-hold brillante
        const py = h - Math.max(4, peak * maxBarH) - 3;
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x, py, barW, 2.5);
      }

      // Curva de afinación en vivo (estilo SingStar)
      ctx.globalAlpha = 1;
      let started = false;
      let lastX = 0;
      let lastY = 0;

      ctx.save();
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = comboTier >= 4 ? '#facc15' : '#38bdf8';
      ctx.shadowColor = comboTier >= 4 ? '#f97316' : '#38bdf8';
      ctx.shadowBlur = 14;
      ctx.beginPath();

      for (let i = 0; i < hist.length; i += 1) {
        const m = hist[i];
        if (m <= 0) {
          started = false;
          continue;
        }
        const norm = Math.max(0, Math.min(1, (m - 45) / 36));
        const px = (i / 109) * (w - 28) + 14;
        const py = h - 16 - norm * (h - 32);
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
        lastX = px;
        lastY = py;
      }
      ctx.stroke();

      // Orbe brillante en la nota actual
      if (started && frame?.midi > 0) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(lastX, lastY, 5.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [engine, micSessionRef, micStatus]);

  const note = liveMetrics?.note;
  const cents = liveMetrics?.cents || 0;
  const comboTier = liveMetrics?.comboTier || 1;
  const isInTune = Boolean(note && Math.abs(cents) <= 25);

  return (
    <div className="relative w-full h-36 sm:h-40 rounded-2xl overflow-hidden border border-zinc-800 bg-zinc-950 shadow-xl">
      <canvas ref={canvasRef} className="w-full h-full block" />

      {/* HUD superior izquierdo: Nota musical + afinómetro */}
      <div className="absolute top-2.5 left-3 flex flex-wrap items-center gap-2 pointer-events-none">
        {micStatus === 'active' ? (
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-xl bg-black/70 backdrop-blur-md border border-white/10 text-white">
            <Mic className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
            {note ? (
              <>
                <span className="text-sm font-black tracking-tight text-cyan-300">{note.name}</span>
                <span className="text-[10px] font-mono text-zinc-400">
                  {Math.round(liveMetrics.pitchHz)} Hz
                </span>
                <span
                  className={`w-2 h-2 rounded-full ${
                    isInTune ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400'
                  }`}
                />
              </>
            ) : (
              <span className="text-[11px] font-bold text-zinc-400 flex items-center gap-1">
                <Music2 className="w-3 h-3" />
                Cantá para detectar nota...
              </span>
            )}
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-black/70 backdrop-blur-md border border-white/10 text-zinc-300 text-[11px] font-bold">
            <MicOff className="w-3.5 h-3.5 text-zinc-400" />
            {micStatus === 'denied' ? 'Sin mic · Modo Jurado' : 'Modo Show / Jurado'}
          </div>
        )}
      </div>

      {/* HUD superior derecho: Combo & puntos live */}
      <div className="absolute top-2.5 right-3 flex items-center gap-2 pointer-events-none">
        {micStatus === 'active' && comboTier >= 2 && (
          <div
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl font-black text-xs border backdrop-blur-md animate-bounce ${
              comboTier >= 4
                ? 'bg-gradient-to-r from-rose-600 to-amber-500 text-white border-amber-300 shadow-[0_0_16px_rgba(249,115,22,0.8)]'
                : 'bg-rose-500/25 text-rose-200 border-rose-400/40'
            }`}
          >
            <Flame className="w-3.5 h-3.5 fill-current" />
            {comboTier >= 4 ? '¡EN LLAMAS! x4' : `COMBO x${comboTier}`}
          </div>
        )}

        {micStatus === 'active' && (
          <div className="px-2.5 py-1 rounded-xl bg-black/70 backdrop-blur-md border border-white/10 text-xs font-black text-amber-300 tabular-nums">
            {(liveMetrics?.livePoints || 0).toLocaleString()} hype
          </div>
        )}
      </div>
    </div>
  );
}
