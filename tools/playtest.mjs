// Automated playtest: runs a level start-to-finish in headless Chromium and screenshots key moments.
// Usage: node tools/playtest.mjs <levelId> [extraParams e.g. "god"] [outDir=.shots]
import { createRequire } from 'module';
import { homedir } from 'os';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const [level = 'earth', extra = 'god', outDir = '.shots', W = '1280', H = '800'] = process.argv.slice(2);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || `${homedir()}/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +W, height: +H } });
const errors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GL Driver|favicon|status of 404/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));

await page.goto(`http://localhost:8080/?level=${level}&steps=8&fixeddt=0.0166&${extra}`);
const st = () => page.evaluate(() => { const g = window.__asterfox; return { s: g.state, d: +g.distance.toFixed(1), L: g.level.length, lives: g.lives, coins: g.coins, fruits: g.fruits, t: +g.time.toFixed(2) }; });
let shotMid = false;
const t0 = Date.now();
let s;
while (Date.now() - t0 < 240000) {
  s = await st();
  if (!shotMid && s.d > s.L * 0.35) { shotMid = true; await page.screenshot({ path: `${outDir}/pt-${level}-mid.png` }); console.log('mid', JSON.stringify(s)); }
  if (s.s === 'finish' || s.s === 'gameover') break;
  await page.waitForTimeout(500);
}
console.log('end', JSON.stringify(s));
await page.waitForTimeout(2500);
await page.screenshot({ path: `${outDir}/pt-${level}-end.png` });
console.log('save', await page.evaluate(() => localStorage.getItem('asterfox-save-v1')));
console.log(errors.length ? errors.slice(0, 15).join('\n') : 'no console errors');
await browser.close();
