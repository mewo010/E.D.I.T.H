// Rasterise the E.D.I.T.H. mark into the Android launcher, adaptive-icon and
// splash resources, so the APK never ships Capacitor's placeholder artwork.
//
// Usage: node scripts/make-android-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const root = path.resolve(import.meta.dirname, '..');
const res = path.join(root, 'android/app/src/main/res');
const source = fs.readFileSync(path.join(root, 'public/edith.svg'), 'utf8');
const inner = source.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

const BRAND = '#030914';

const DENSITIES = [
  ['mdpi', 1],
  ['hdpi', 1.5],
  ['xhdpi', 2],
  ['xxhdpi', 3],
  ['xxxhdpi', 4],
];

function write(file, svg, width, height = width) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: width }, background: 'transparent' })
    .render()
    .asPng();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, png);
  return png.length;
}

const art = (size, mark = 1) => {
  const offset = (64 - 64 * mark) / 2;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">` +
    `<rect width="64" height="64" fill="${BRAND}"/>` +
    `<g transform="translate(${offset} ${offset}) scale(${mark})">${inner}</g>` +
    `</svg>`
  );
};

const roundArt = (size) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">` +
  `<defs><clipPath id="c"><circle cx="32" cy="32" r="32"/></clipPath></defs>` +
  `<g clip-path="url(#c)"><rect width="64" height="64" fill="${BRAND}"/>${inner}</g>` +
  `</svg>`;

// Adaptive icons: the system crops the 108dp foreground into a shape, so the
// mark is kept inside the 66/108 safe zone on a transparent canvas.
const foreground = (size) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 108 108">` +
  `<g transform="translate(32 32) scale(0.69)">${inner}</g>` +
  `</svg>`;

const splash = (width, height) => {
  const mark = Math.min(width, height) * 0.34;
  const x = (width - mark) / 2;
  const y = (height - mark) / 2;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="${BRAND}"/>` +
    `<g transform="translate(${x} ${y}) scale(${mark / 64})">${inner}</g>` +
    `</svg>`
  );
};

for (const [density, scale] of DENSITIES) {
  const dir = path.join(res, `mipmap-${density}`);
  const launcher = Math.round(48 * scale);
  write(path.join(dir, 'ic_launcher.png'), art(launcher), launcher);
  write(path.join(dir, 'ic_launcher_round.png'), roundArt(launcher), launcher);
  const fg = Math.round(108 * scale);
  write(path.join(dir, 'ic_launcher_foreground.png'), foreground(fg), fg);
}

// Launch screen: portrait and landscape bitmaps for each density.
const SPLASH = {
  mdpi: { port: [320, 480], land: [480, 320] },
  hdpi: { port: [480, 800], land: [800, 480] },
  xhdpi: { port: [720, 1280], land: [1280, 720] },
  xxhdpi: { port: [960, 1600], land: [1600, 960] },
  xxxhdpi: { port: [1280, 1920], land: [1920, 1280] },
};

for (const [density, sizes] of Object.entries(SPLASH)) {
  for (const orientation of ['port', 'land']) {
    const [width, height] = sizes[orientation];
    write(path.join(res, `drawable-${orientation}-${density}`, 'splash.png'), splash(width, height), width, height);
  }
}
write(path.join(res, 'drawable', 'splash.png'), splash(480, 800), 480, 800);

// Adaptive icon background colour (referenced by mipmap-anydpi-v26).
fs.writeFileSync(
  path.join(res, 'values', 'ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BRAND}</color>\n</resources>\n`,
);

console.log('Android icons and splash screens regenerated from public/edith.svg');
