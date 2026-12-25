import { useEffect, useRef } from 'react';

const PALETTE = [
  '#f43f5e', // rose
  '#f97316', // orange
  '#facc15', // gold
  '#22c55e', // emerald
  '#06b6d4', // cyan
  '#a855f7', // purple
  '#ec4899', // pink
  '#ffffff', // white
];

function drawStar(ctx, r) {
  ctx.beginPath();
  for (let i = 0; i < 5; i += 1) {
    const outer = (i * 2 * Math.PI) / 5 - Math.PI / 2;
    const inner = outer + Math.PI / 5;
    if (i === 0) ctx.moveTo(Math.cos(outer) * r, Math.sin(outer) * r);
    else ctx.lineTo(Math.cos(outer) * r, Math.sin(outer) * r);
    ctx.lineTo(Math.cos(inner) * (r * 0.45), Math.sin(inner) * (r * 0.45));
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * Overlay fullscreen de partículas físicas 2D ejecutado en Rust WebAssembly.
 */
export default function ConfettiCanvas({ engine, burstEvent, continuousCelebration = false }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!engine || !burstEvent) return;
    const w = window.innerWidth;
    const h = window.innerHeight;

    if (burstEvent.kind === 'cannons') {
      engine.spawnBurst(40, h * 0.78, 120, 3, 1);
      engine.spawnBurst(w - 40, h * 0.78, 120, 3, -1);
    } else if (burstEvent.kind === 'starburst') {
      engine.spawnBurst(w * 0.5, h * 0.42, 95, 2, 0);
    } else {
      engine.spawnBurst(w * 0.5, h * 0.45, 140, 0, 0);
    }
  }, [engine, burstEvent]);

  useEffect(() => {
    if (!engine) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let lastTime = performance.now();
    let cannonCooldown = 0;

    const frame = (now) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const w = window.innerWidth;
      const h = window.innerHeight;

      if (continuousCelebration) {
        cannonCooldown -= dt;
        if (cannonCooldown <= 0) {
          cannonCooldown = 1.65;
          engine.spawnBurst(36, h * 0.85, 55, 3, 1);
          engine.spawnBurst(w - 36, h * 0.85, 55, 3, -1);
        }
      }

      const active = engine.stepParticles(dt, w, h);
      ctx.clearRect(0, 0, w, h);

      if (active > 0) {
        const { data, count, stride } = engine.getParticlesView();
        for (let i = 0; i < count; i += 1) {
          const o = i * stride;
          const x = data[o];
          const y = data[o + 1];
          const size = data[o + 4];
          const angle = data[o + 5];
          const life = data[o + 7];
          const maxLife = data[o + 8];
          const packed = data[o + 9] | 0;
          const shape = packed & 3;
          const color = PALETTE[(packed >> 2) % PALETTE.length];

          const alpha = Math.max(0, Math.min(1, life / Math.max(maxLife * 0.35, 0.01)));

          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.translate(x, y);
          ctx.rotate(angle);
          ctx.fillStyle = color;

          if (shape === 0) {
            // Cinta de confeti con giro 3D simulado
            const flutter = Math.max(0.22, Math.abs(Math.cos(angle * 2.5)));
            ctx.fillRect(-size * 0.5, -size * 0.28 * flutter, size, size * 0.56 * flutter);
          } else if (shape === 2) {
            drawStar(ctx, size * 0.65);
          } else {
            ctx.beginPath();
            ctx.arc(0, 0, size * 0.45, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [engine, continuousCelebration]);

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 z-50 pointer-events-none"
      aria-hidden="true"
    />
  );
}
