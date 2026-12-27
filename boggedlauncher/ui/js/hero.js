export function buildHeroSvg() {
  const stars = [];
  let seed = 7331;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 58; i++) {
    const x = Math.floor(rand() * 1200);
    const y = Math.floor(rand() * 210);
    const s = rand() > 0.8 ? 2.4 : 1.4;
    const o = (0.18 + rand() * 0.58).toFixed(2);
    stars.push(`<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="0.4" fill="#d9eeff" opacity="${o}"/>`);
  }

  // Far voxel ridge
  const farBlocks = [];
  for (let x = 0; x < 1200; x += 30) {
    const h = 76 + Math.floor(Math.sin(x * 0.0085) * 32 + Math.cos(x * 0.019) * 18 + rand() * 18);
    farBlocks.push(`<rect x="${x}" y="${416 - h}" width="31" height="${h + 64}" fill="#0f1c31"/>`);
  }

  // Mid voxel cliffs & pine silhouettes
  const midBlocks = [];
  for (let x = 0; x < 1200; x += 28) {
    const h = 48 + Math.floor(Math.cos(x * 0.012 + 0.8) * 24 + Math.sin(x * 0.025) * 12 + rand() * 16);
    const topY = 434 - h;
    midBlocks.push(`<rect x="${x}" y="${topY}" width="29" height="${h + 64}" fill="#0a1324"/>`);
    if (rand() > 0.62) {
      midBlocks.push(`<rect x="${x}" y="${topY}" width="28" height="3" fill="#183254" opacity="0.65"/>`);
    }
    if (rand() > 0.8) {
      const tx = x + 7;
      midBlocks.push(`<rect x="${tx + 5}" y="${topY - 12}" width="4" height="14" fill="#070e1c"/>`);
      midBlocks.push(`<rect x="${tx - 2}" y="${topY - 22}" width="18" height="11" fill="#0d1d34"/>`);
      midBlocks.push(`<rect x="${tx + 2}" y="${topY - 30}" width="10" height="9" fill="#102540"/>`);
    }
  }

  // Subtle isometric grid lines in sky corner
  const gridLines = [];
  for (let i = 0; i < 8; i++) {
    const y = 30 + i * 38;
    gridLines.push(`<line x1="760" y1="${y}" x2="1200" y2="${y - 120}" stroke="var(--accent)" stroke-opacity="0.06" stroke-width="1"/>`);
  }

  return `
  <svg viewBox="0 0 1200 460" preserveAspectRatio="xMidYMax slice" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bogSky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#070a12"/>
        <stop offset="48%" stop-color="#0b1322"/>
        <stop offset="78%" stop-color="#10233f"/>
        <stop offset="100%" stop-color="#173861"/>
      </linearGradient>
      <radialGradient id="bogGlow" cx="76%" cy="68%" r="42%">
        <stop offset="0%" stop-color="var(--hero-glow-core, #38a0ff)" stop-opacity="0.46"/>
        <stop offset="35%" stop-color="var(--accent, #0082ff)" stop-opacity="0.18"/>
        <stop offset="75%" stop-color="#0b1322" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="moonHalo" cx="76%" cy="30%" r="22%">
        <stop offset="0%" stop-color="#cbe8ff" stop-opacity="0.18"/>
        <stop offset="100%" stop-color="#0b1322" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="1200" height="460" fill="url(#bogSky)"/>
    <g>${gridLines.join("")}</g>
    <g class="hero-stars">${stars.join("")}</g>
    <rect width="1200" height="460" fill="url(#moonHalo)"/>
    <rect width="1200" height="460" fill="url(#bogGlow)"/>
    <rect x="892" y="102" width="44" height="44" rx="8" fill="#d9efff" opacity="0.12"/>
    <rect x="900" y="110" width="28" height="28" rx="5" fill="#e6f4ff" opacity="0.72"/>
    <g opacity="0.92">${farBlocks.join("")}</g>
    <g>${midBlocks.join("")}</g>
    <rect x="0" y="424" width="1200" height="44" fill="#080b14"/>
  </svg>`;
}