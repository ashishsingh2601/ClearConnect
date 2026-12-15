// One-off: render the PWA icon PNGs from client/public/icons/icon.svg with Playwright's Chromium.
// Usage: node scripts/render-icons.mjs [circle-check-output.png]
// The optional argument also writes a maskable-safe-zone check (512 maskable icon in a circle crop).
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'client/public');
const svg = await readFile(path.join(pub, 'icons/icon.svg'), 'utf8');
const svgUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

// N5 is full-bleed and its artwork sits inside the maskable safe zone, so every size is the same art.
const outputs = [
  ['icons/icon-192.png', 192],
  ['icons/icon-512.png', 512],
  ['icons/icon-maskable-512.png', 512],
  ['icons/apple-touch-icon.png', 180],
  ['favicon-32.png', 32],
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const [file, size] of outputs) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<html><body style="margin:0;background:#0b0d12"><img src="${svgUrl}" width="${size}" height="${size}" style="display:block"></body></html>`,
    );
    await page.locator('img').evaluate((img) => img.decode());
    await writeFile(path.join(pub, file), await page.screenshot({ omitBackground: false }));
    console.log(`wrote client/public/${file}`);
  }

  const checkOut = process.argv[2];
  if (checkOut) {
    const png = await readFile(path.join(pub, 'icons/icon-maskable-512.png'));
    await page.setViewportSize({ width: 1040, height: 520 });
    // Left: circle crop of the full 512 icon. Right: same, with the 40%-radius safe zone outlined.
    const src = `data:image/png;base64,${png.toString('base64')}`;
    await page.setContent(`<html><body style="margin:0;background:#fff;display:flex;gap:16px;padding:4px">
      <img src="${src}" width="512" height="512" style="border-radius:50%">
      <div style="position:relative;width:512px;height:512px">
        <img src="${src}" width="512" height="512" style="border-radius:50%;opacity:.6">
        <div style="position:absolute;left:51.2px;top:51.2px;width:409.6px;height:409.6px;border:2px dashed red;border-radius:50%;box-sizing:border-box"></div>
      </div></body></html>`);
    await page
      .locator('img')
      .first()
      .evaluate((img) => img.decode());
    await page.screenshot({ path: checkOut });
    console.log(`wrote ${checkOut}`);
  }
} finally {
  await browser.close();
}
