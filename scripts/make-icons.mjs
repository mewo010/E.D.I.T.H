// Rasterise the E.D.I.T.H. mark into the PWA icon set.
// Usage: node scripts/make-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const root = path.resolve(import.meta.dirname, '..');
const source = fs.readFileSync(path.join(root, 'public/edith.svg'), 'utf8');
const inner = source.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

const OUTPUT = path.join(root, 'public/icons');
fs.mkdirSync(OUTPUT, { recursive: true });

function render(svg, width, file) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: width }, background: '#030914' })
    .render()
    .asPng();
  fs.writeFileSync(path.join(OUTPUT, file), png);
  console.log(`${file}  ${width}px  ${(png.length / 1024).toFixed(1)} KB`);
}

const art = (width) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width}" viewBox="0 0 64 64">${inner}</svg>`;

// Maskable icons keep the mark inside the 80% safe zone on a full-bleed field.
const maskable = (width) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width}" viewBox="0 0 64 64">` +
  `<rect width="64" height="64" fill="#030914"/>` +
  `<g transform="translate(32 32) scale(0.78) translate(-32 -32)">${inner}</g>` +
  `</svg>`;

render(art(192), 192, 'icon-192.png');
render(art(512), 512, 'icon-512.png');
render(art(180), 180, 'apple-touch-icon.png');
render(maskable(512), 512, 'icon-maskable-512.png');
render(maskable(72), 72, 'badge-72.png');
