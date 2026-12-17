/* Ritar appikonerna (webb och Android) och startbilderna från motivet i design/ikon.svg.
   Körs för hand när symbolen ändras: node design/ikoner.js (kräver Playwright och Chromium, som testerna).
   Skriver src/icons/*.png och android/app/src/main/res/{mipmap-*,drawable*}/; kör sedan npm run build. */
const fs = require('fs'), path = require('path'), {chromium} = require('playwright');
const ROOT = path.join(__dirname, '..'), RES = path.join(ROOT, 'android/app/src/main/res/');
const BG = '#16231C';
// Motivet: allt i ikon.svg utom bakgrunden (första <rect>), i 512-koordinater.
const MARK = fs.readFileSync(path.join(__dirname, 'ikon.svg'), 'utf8').replace(/^[\s\S]*?<rect[^>]*\/>/, '').replace(/<\/svg>\s*$/, '');
const mark = (s, w = 512, h = 512) => `<g transform="translate(${w / 2} ${h / 2}) scale(${s}) translate(-256 -256)">${MARK}</g>`;
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const rounded = svg(512, 512, `<rect width="512" height="512" rx="96" fill="${BG}"/>${mark(1)}`);
const jobs = [
  [path.join(ROOT, 'src/icons/icon-512.png'), 512, 512, rounded],
  [path.join(ROOT, 'src/icons/icon-192.png'), 192, 192, rounded],
  // maskable: motivet inom säkra cirkeln (80 %)
  [path.join(ROOT, 'src/icons/icon-maskable-512.png'), 512, 512, svg(512, 512, `<rect width="512" height="512" fill="${BG}"/>${mark(0.8)}`)],
];
for(const [d, k] of Object.entries({mdpi:1, hdpi:1.5, xhdpi:2, xxhdpi:3, xxxhdpi:4})){
  const L = 48 * k, F = 108 * k;
  jobs.push([RES + `mipmap-${d}/ic_launcher.png`, L, L, svg(512, 512, `<rect width="512" height="512" fill="${BG}"/>${mark(0.9)}`)]);
  jobs.push([RES + `mipmap-${d}/ic_launcher_round.png`, L, L, svg(512, 512, `<circle cx="256" cy="256" r="256" fill="${BG}"/>${mark(0.8)}`)]);
  // adaptiv ikon: motivet inom säkra zonen (66 av 108 dp)
  jobs.push([RES + `mipmap-${d}/ic_launcher_foreground.png`, F, F, svg(512, 512, `<rect width="512" height="512" fill="${BG}"/>${mark(0.66)}`)]);
}
const splash = {'drawable/splash.png':[480, 320]};
for(const [d, [w, h]] of Object.entries({mdpi:[320, 480], hdpi:[480, 800], xhdpi:[720, 1280], xxhdpi:[960, 1600], xxxhdpi:[1280, 1920]})){
  splash[`drawable-port-${d}/splash.png`] = [w, h]; splash[`drawable-land-${d}/splash.png`] = [h, w];
}
for(const [p, [w, h]] of Object.entries(splash))
  jobs.push([RES + p, w, h, svg(w, h, `<rect width="${w}" height="${h}" fill="${BG}"/>${mark(Math.min(w, h) * 0.34 / 444, w, h)}`)]);

(async () => {
  const b = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}), p = await b.newPage();
  for(const [out, w, h, s] of jobs){
    await p.setViewportSize({width:w, height:h});
    await p.setContent(`<style>html,body{margin:0;background:transparent}</style><img src="data:image/svg+xml;base64,${Buffer.from(s).toString('base64')}" width="${w}" height="${h}" style="display:block">`);
    await p.waitForFunction(() => document.images[0].complete);
    await p.screenshot({path:out, omitBackground:true});
  }
  await b.close();
  console.log(jobs.length + ' bilder skrivna');
})();
