// Usage: node tools/shot.mjs <url> <out.png> [waitMs=2500] [width=1280] [height=800] [jsToEvalBeforeShot]
// Prints browser console errors/warnings. Uses playwright-core installed in tools/node_modules (npm i --prefix tools).
import { createRequire } from 'module';
import { homedir } from 'os';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const [url, out, wait = '2500', w = '1280', h = '800', js] = process.argv.slice(2);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || `${homedir()}/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/GL Driver|favicon|status of 404/.test(m.text())) console.log(`[${m.type()}]`, m.text()); });
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.goto(url);
await page.waitForTimeout(+wait);
if (js) { console.log('eval ->', await page.evaluate(js)); await page.waitForTimeout(800); }
await page.screenshot({ path: out });
await browser.close();
console.log('saved', out);
