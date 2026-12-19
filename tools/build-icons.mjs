// Renders icons/icon.svg to the PNG sizes PWAs and iOS need (uses Playwright).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { readFileSync } from 'node:fs';

const svg = readFileSync('icons/icon.svg', 'utf8');
const mono = readFileSync('icons/icon-monochrome.svg', 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage();
const out = [
  ['icons/icon-192.png', 192, 0],
  ['icons/icon-512.png', 512, 0],
  ['icons/apple-touch-icon.png', 180, 0],
  ['icons/maskable-512.png', 512, 0], // artwork already keeps key shapes inside the maskable safe zone
];
for (const [file, size, pad] of out) {
  await page.setViewportSize({ width: size, height: size });
  const inner = Math.round(size * (1 - pad * 2));
  await page.setContent(`<body style="margin:0;background:#1b2340;display:grid;place-items:center;height:${size}px">
    <div style="width:${inner}px;height:${inner}px">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</div></body>`);
  await page.screenshot({ path: file, omitBackground: false });
  console.log('wrote', file);
}
// Monochrome: transparent background, line art only (Android themed icons).
await page.setViewportSize({ width: 512, height: 512 });
await page.setContent(`<body style="margin:0;background:transparent">${mono.replace('<svg ', '<svg width="512" height="512" ')}</body>`);
await page.screenshot({ path: 'icons/monochrome-512.png', omitBackground: true });
console.log('wrote icons/monochrome-512.png');
await browser.close();
