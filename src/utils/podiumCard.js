/**
 * Genera una placa vertical estilo Spotify Wrapped (1080x1350 PNG) en Canvas
 * lista para compartir por WhatsApp o Instagram Stories.
 */

function truncateText(ctx, text, maxWidth) {
  if (!text) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 3 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

export function downloadPodiumCard({ ranking = [], bestPerformance = null, awards = [] }) {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Fondo gradiente nocturno arcade
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#09090b');
  bg.addColorStop(0.45, '#1e0b1e');
  bg.addColorStop(1, '#09090b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Luces radiales sutiles
  const glow1 = ctx.createRadialGradient(W * 0.2, H * 0.15, 20, W * 0.2, H * 0.15, 420);
  glow1.addColorStop(0, 'rgba(244, 63, 94, 0.28)');
  glow1.addColorStop(1, 'rgba(244, 63, 94, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, W, H);

  const glow2 = ctx.createRadialGradient(W * 0.85, H * 0.3, 20, W * 0.85, H * 0.3, 420);
  glow2.addColorStop(0, 'rgba(249, 115, 22, 0.24)');
  glow2.addColorStop(1, 'rgba(249, 115, 22, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  // Encabezado
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fb7185';
  ctx.font = '900 28px system-ui, sans-serif';
  ctx.fillText('YT-KARAOKE · SHOW MODE', W / 2, 92);

  const dateStr = new Date().toLocaleDateString('es-AR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  ctx.fillStyle = '#a1a1aa';
  ctx.font = '700 22px system-ui, sans-serif';
  ctx.fillText(dateStr.toUpperCase(), W / 2, 130);

  // Campeón
  ctx.font = '900 72px system-ui, sans-serif';
  ctx.fillText('🏆', W / 2, 225);

  ctx.fillStyle = '#facc15';
  ctx.font = '900 26px system-ui, sans-serif';
  ctx.fillText('CAMPEÓN DE LA NOCHE', W / 2, 276);

  const champGrad = ctx.createLinearGradient(240, 290, 840, 360);
  champGrad.addColorStop(0, '#facc15');
  champGrad.addColorStop(0.5, '#f97316');
  champGrad.addColorStop(1, '#f43f5e');
  ctx.fillStyle = champGrad;
  ctx.font = '900 76px system-ui, sans-serif';
  ctx.fillText(truncateText(ctx, ranking[0]?.name || '—', 860), W / 2, 355);

  // Podio 3 escalones (2º - 1º - 3º)
  const slots = [
    ranking[1] ? { ...ranking[1], place: '2', medal: '🥈', x: 165, h: 170, c1: '#38bdf8', c2: '#2563eb' } : null,
    ranking[0] ? { ...ranking[0], place: '1', medal: '🥇', x: 430, h: 240, c1: '#f43f5e', c2: '#f97316' } : null,
    ranking[2] ? { ...ranking[2], place: '3', medal: '🥉', x: 695, h: 125, c1: '#a855f7', c2: '#ec4899' } : null,
  ].filter(Boolean);

  const baseY = 720;
  const colW = 220;

  slots.forEach((s) => {
    const cx = s.x + colW / 2;
    const topY = baseY - s.h;

    ctx.font = '46px system-ui, sans-serif';
    ctx.fillText(s.medal, cx, topY - 78);

    ctx.fillStyle = '#fafafa';
    ctx.font = '900 32px system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, s.name, colW + 10), cx, topY - 38);

    ctx.fillStyle = '#d4d4d8';
    ctx.font = '800 24px system-ui, sans-serif';
    ctx.fillText(`${s.total} pts`, cx, topY - 10);

    const colGrad = ctx.createLinearGradient(s.x, topY, s.x, baseY);
    colGrad.addColorStop(0, s.c1);
    colGrad.addColorStop(1, s.c2);
    ctx.fillStyle = colGrad;
    drawRoundedRect(ctx, s.x, topY, colW, s.h, [24, 24, 0, 0]);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = '900 68px system-ui, sans-serif';
    ctx.fillText(s.place, cx, topY + s.h / 2 + 24);
  });

  // Mejor interpretación
  let cursorY = 775;
  if (bestPerformance) {
    ctx.fillStyle = 'rgba(250, 204, 21, 0.12)';
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.4)';
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, 84, cursorY, W - 168, 128, 24);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#facc15';
    ctx.font = '900 22px system-ui, sans-serif';
    ctx.fillText(`⭐ MEJOR INTERPRETACIÓN (${bestPerformance.score} PTS)`, 120, cursorY + 46);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 28px system-ui, sans-serif';
    ctx.fillText(
      truncateText(ctx, `${bestPerformance.label} · ${bestPerformance.song?.title || ''}`, W - 240),
      120,
      cursorY + 92
    );
    cursorY += 160;
  }

  // Premios graciosos (2x2 grid)
  if (awards.length > 0) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#a1a1aa';
    ctx.font = '900 22px system-ui, sans-serif';
    ctx.fillText('PREMIOS DE LA NOCHE', W / 2, cursorY + 12);
    cursorY += 36;

    const cardW = (W - 168 - 24) / 2;
    const cardH = 128;

    awards.slice(0, 4).forEach((aw, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = 84 + col * (cardW + 24);
      const y = cursorY + row * (cardH + 20);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, x, y, cardW, cardH, 20);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = '#fb7185';
      ctx.font = '900 21px system-ui, sans-serif';
      ctx.fillText(`${aw.emoji} ${aw.title.toUpperCase()}`, x + 22, y + 40);

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 28px system-ui, sans-serif';
      ctx.fillText(truncateText(ctx, aw.winner, cardW - 44), x + 22, y + 78);

      ctx.fillStyle = '#a1a1aa';
      ctx.font = '700 20px system-ui, sans-serif';
      ctx.fillText(truncateText(ctx, aw.detail, cardW - 44), x + 22, y + 108);
    });
  }

  // Footer
  ctx.textAlign = 'center';
  ctx.fillStyle = '#71717a';
  ctx.font = '700 22px system-ui, sans-serif';
  ctx.fillText('sabinoprograma.github.io/karaoke', W / 2, H - 44);

  const link = document.createElement('a');
  link.download = `yt-karaoke-podio-${Date.now()}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
