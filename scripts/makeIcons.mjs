import { Resvg } from "@resvg/resvg-js";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const assets = join(here, "..", "assets");
mkdirSync(assets, { recursive: true });

/*
 * Chrono icon: a stopwatch ring with a sweeping arc on a deep blue to violet squircle.
 * Geometry is on a 512 grid so it stays crisp when Raycast scales it down.
 */
const cx = 256;
const cy = 288;
const radius = 132;
const stroke = 34;

const polar = (angleDeg, r = radius) => {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
};

const sweep = 262;
const [startX, startY] = polar(0);
const [endX, endY] = polar(sweep);
const arc = `M ${startX.toFixed(2)} ${startY.toFixed(2)} A ${radius} ${radius} 0 ${sweep > 180 ? 1 : 0} 1 ${endX.toFixed(2)} ${endY.toFixed(2)}`;
const [handX, handY] = polar(sweep, radius - 62);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0.1" y1="0" x2="0.9" y2="1">
      <stop offset="0" stop-color="#7C5CFF"/>
      <stop offset="0.55" stop-color="#4A5BFF"/>
      <stop offset="1" stop-color="#1F8CFF"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.3" cy="0.12" r="0.8">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.34"/>
      <stop offset="0.6" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="face" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFFFFF"/>
      <stop offset="1" stop-color="#E4ECFF"/>
    </linearGradient>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#0B1B6B" flood-opacity="0.35"/>
    </filter>
  </defs>
  <rect width="512" height="512" rx="116" fill="url(#bg)"/>
  <rect width="512" height="512" rx="116" fill="url(#glow)"/>
  <g filter="url(#soft)">
    <rect x="${cx - 34}" y="62" width="68" height="34" rx="14" fill="url(#face)"/>
    <rect x="${cx - 13}" y="92" width="26" height="42" fill="url(#face)"/>
    <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="#FFFFFF" stroke-opacity="0.28" stroke-width="${stroke}"/>
    <path d="${arc}" fill="none" stroke="url(#face)" stroke-width="${stroke}" stroke-linecap="round"/>
    <line x1="${cx}" y1="${cy}" x2="${handX.toFixed(2)}" y2="${handY.toFixed(2)}" stroke="url(#face)" stroke-width="26" stroke-linecap="round"/>
    <circle cx="${cx}" cy="${cy}" r="25" fill="url(#face)"/>
  </g>
</svg>`;

writeFileSync(join(assets, "icon.svg"), svg);

function render(size, file) {
  const png = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
  writeFileSync(join(assets, file), png);
  console.log(`wrote ${file} (${size}px, ${png.length} bytes)`);
}

render(512, "icon.png");
render(128, "toast.png");
