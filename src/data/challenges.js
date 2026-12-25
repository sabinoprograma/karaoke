const SOLO_CHALLENGES = [
  'Cantá todo el primer estribillo de espaldas a la tele (¡de memoria!)',
  'Cantá con voz dramática de ópera al menos 15 segundos',
  'Prohibido mover los brazos: cantá firme como un soldado',
  'Actuá la canción como si estuvieras en el Luna Park (señalá al público)',
  'Cantá sentado/a en el piso o arrodillado/a en el estribillo',
  'Imitá la voz y los gestos del cantante original',
  'Hacé contacto visual fijo con alguien del público durante el estribillo',
  'Cantá con una sonrisa gigante de oreja a oreja todo el tema',
  'Bailá sin parar mientras cantás (¡prohibido quedarse quieto!)',
  'Cantá la primera estrofa como si estuvieras susurrando un secreto',
];

const DUO_CHALLENGES = [
  '¡Intercambien de micrófono a mitad de la canción!',
  'Canten el estribillo mirándose a los ojos sin reírse',
  'Uno canta dramático de rodillas y el otro hace de estrella pop',
  'Canten espalda con espalda durante el primer estribillo',
  'Hagan coreografía sincronizada en el estribillo',
  'Uno hace la voz principal y el otro mete coros exagerados',
  'Canten abrazados de los hombros moviéndose de lado a lado',
  'Actúen una pelea teatral tipo Pimpinela mientras cantan',
  'Cada uno señala al otro cuando le toca cantar (acting obligatorio)',
  'Canten saltando juntos en el estribillo final',
];

export function pickRandomChallenge(isDuo, exclude = '') {
  const list = isDuo ? DUO_CHALLENGES : SOLO_CHALLENGES;
  const filtered = list.filter((c) => c !== exclude);
  const pool = filtered.length > 0 ? filtered : list;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function computePodiumAwards(performances) {
  if (!performances || performances.length === 0) return [];
  const awards = [];

  const byEnergy = [...performances].sort((a, b) => (b.energy || 0) - (a.energy || 0));
  if (byEnergy[0] && byEnergy[0].energy > 0) {
    awards.push({
      id: 'energy',
      emoji: '🔊',
      title: 'Pulmón de Acero',
      winner: byEnergy[0].label,
      detail: `${byEnergy[0].energy} de energía`,
    });
  }

  const byPitch = [...performances].sort(
    (a, b) => (b.pitchStability || 0) - (a.pitchStability || 0)
  );
  if (byPitch[0] && byPitch[0].pitchStability > 0) {
    awards.push({
      id: 'pitch',
      emoji: '🎯',
      title: 'Oído Absoluto',
      winner: byPitch[0].label,
      detail: `${byPitch[0].pitchStability} de afinación`,
    });
  }

  const byCombo = [...performances].sort((a, b) => (b.maxCombo || 1) - (a.maxCombo || 1));
  if (byCombo[0] && (byCombo[0].maxCombo || 1) >= 2) {
    awards.push({
      id: 'combo',
      emoji: '🔥',
      title: 'Imparable',
      winner: byCombo[0].label,
      detail: `Racha máxima x${byCombo[0].maxCombo}`,
    });
  }

  if (performances.length >= 2) {
    const byScoreAsc = [...performances].sort((a, b) => a.score - b.score);
    const worst = byScoreAsc[0];
    const best = byScoreAsc[byScoreAsc.length - 1];
    if (worst && best && worst.score < best.score) {
      awards.push({
        id: 'rooster',
        emoji: '💀',
        title: 'Gallo de Oro',
        winner: worst.label,
        detail: `${worst.score} pts · ¡Revancha ya!`,
      });
    }
  }

  return awards;
}
