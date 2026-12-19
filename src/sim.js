/* ---------- Jaktsimulatorn (bara för appens ägare) ----------
   Modellen är Ulfs "Hayabusa jaktsimulator" (version 17 december 2026 kl. 22.22, beslut D1–D89) och används med hans tillstånd,
   se TREDJEPART.md. Den simulerar en jakt på ett område om 3 × 3 km: hundar, hundförare, passkyttar, bilar och repeatrar
   rör sig, och hundpejlens LoRa-protokoll körs mot en förenklad radiomodell (sändtid, kollisioner, budget, vidaresändning,
   chat och SOS). Den testar logik och belastning, inte verklig räckvidd.
   Ändringar mot Ulfs sida: simuleringen ritas på appens karta med appens markörer, området ligger på en riktig plats och
   marktypen (skog, hygge, myr, berg, vatten, öppen mark) hämtas från OpenStreetMap för platsen. Höjden är modellens påhittade.
   Området är 3 × 3 km (Ulfs sida går upp till 30 × 30 km). Ulfs påhittade sjöar och vattendrag används bara när
   OpenStreetMap inte svarar.
   Ingen import av scenarier (Ulfs import kunde köra inklistrad kod), inga Google-typsnitt. Rör inga data i molnet.
   Allt i modellen räknas i meter i området: x österut och y söderut från områdets nordvästra hörn. */
const simE = (() => {
'use strict';
const NG = 150, CS = 20, SIZE = 3000, DT = 0.5;
const OPEN = 0, SPRUCE = 1, CLEAR = 2, BOG = 3, ROCK = 4, MIXED = 5, WATER = 6;
const COVER = [
  {n:'Öppen mark', c:[212,222,160], a:0.004}, {n:'Granskog', c:[62,98,72], a:0.03}, {n:'Hygge', c:[196,170,112], a:0.008},
  {n:'Mosse', c:[138,170,172], a:0.0}, {n:'Hed och berg', c:[170,164,154], a:0.0}, {n:'Blandskog', c:[122,158,92], a:0.018}, {n:'Vatten', c:[28,104,214], a:0.0}];

/* ---------- slump och brus ---------- */
let rs = 1;
function rnd(){ rs = (rs + 0x6D2B79F5) | 0; let t = Math.imul(rs ^ (rs >>> 15), 1 | rs); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
function gauss(){ return Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.283185307 * rnd()); }
function hash2(a, b, s){ let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; }
function vnoise(x, y, s){ const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, s), b = hash2(ix + 1, iy, s), c = hash2(ix, iy + 1, s), d = hash2(ix + 1, iy + 1, s); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; }
function fbm(x, y, s, o){ let a = 0, amp = .5, f = 1, t = 0; for(let i = 0; i < o; i++){ a += amp * vnoise(x * f, y * f, s + i * 17); t += amp; amp *= .5; f *= 2.03; } return a / t; }
const ctr = (v, k) => Math.min(1, Math.max(0, (v - .5) * k + .5));

/* ---------- områden: höjd (h) och påhittad marktyp (c, används utanför området och när OpenStreetMap inte svarar) ---------- */
const AREAS = {
 skane:{label:'Skåne', sub:'Öppen slätt, svagt böljande', base:35,
  h:(x, y) => 35 + 9 * (fbm(x / 1700, y / 1700, 11, 3) * 2 - 1) + 2.5 * (fbm(x / 260, y / 260, 12, 2) * 2 - 1),
  c:(x, y) => { const g = ctr(fbm(x / 240, y / 240, 51, 3), 3); if(g > .80) return MIXED; if(ctr(fbm(x / 600, y / 600, 52, 2), 3) > .86 && g > .55) return SPRUCE; return OPEN; },
  masts:[{x:-700, y:900, h:45}, {x:3600, y:2300, h:45}]},
 smaland:{label:'Småland', sub:'Granskog, hyggen och mossar', base:190,
  h:(x, y) => 190 + 34 * (fbm(x / 800, y / 800, 23, 4) * 2 - 1) + 7 * (fbm(x / 170, y / 170, 24, 2) * 2 - 1),
  c:(x, y) => { const f = ctr(fbm(x / 520, y / 520, 61, 3), 3), b = ctr(fbm(x / 210, y / 210, 63, 3), 3); if(b > .93) return BOG; if(f < .18) return OPEN; if(f < .28) return MIXED; return hash2(Math.floor(x / 170), Math.floor(y / 170), 62) < .22 ? CLEAR : SPRUCE; },
  masts:[{x:-900, y:2400, h:40}]},
 jamtland:{label:'Jämtland', sub:'Skog och berg blandat', base:480,
  h:(x, y) => { const r = 1 - Math.abs(fbm(x / 1300, y / 1300, 37, 4) * 2 - 1); return 430 + 330 * (r * r - .5) + 25 * (fbm(x / 260, y / 260, 38, 2) * 2 - 1); },
  c:(x, y, h) => { if(h > 590) return ROCK; if(h > 535) return fbm(x / 200, y / 200, 71, 2) > .5 ? MIXED : ROCK; const b = ctr(fbm(x / 230, y / 230, 73, 3), 3); if(b > .92 && h < 470) return BOG; return hash2(Math.floor(x / 190), Math.floor(y / 190), 72) < .12 ? CLEAR : SPRUCE; },
  masts:[{x:-300, y:1500, h:45}]},
 fjall:{label:'Fjäll', sub:'Över trädgränsen', base:1050,
  h:(x, y) => { const r = 1 - Math.abs(fbm(x / 1500, y / 1500, 41, 4) * 2 - 1); return 980 + 520 * (r * r * r - .4) + 30 * (fbm(x / 300, y / 300, 42, 2) * 2 - 1); },
  c:(x, y, h) => { if(h < 880) return fbm(x / 200, y / 200, 81, 2) > .55 ? MIXED : BOG; if(h < 960) return ctr(fbm(x / 230, y / 230, 83, 3), 3) > .7 ? BOG : OPEN; return ctr(fbm(x / 180, y / 180, 82, 3), 3) > .45 ? ROCK : OPEN; },
  masts:[{x:-1500, y:1500, h:45}]},
 dalar:{label:'Fjäll, djupa dalar', sub:'Grenade dalgångar i radioskugga', base:1000,
  h:(x, y) => { const D = P.valDepth, w = Math.max(.02, P.valW / 100), br = P.valBr / 100,
    wx = x + 700 * (fbm(x / 3500, y / 3500, 91, 3) * 2 - 1), wy = y + 700 * (fbm(x / 3500 + 9, y / 3500 + 4, 92, 3) * 2 - 1),
    a = Math.abs(fbm(wx / 9000, wy / 9000, 93, 3) * 2 - 1), b = Math.abs(fbm(wx / 4000, wy / 4000, 94, 3) * 2 - 1), c = Math.abs(fbm(wx / 1800, wy / 1800, 95, 2) * 2 - 1),
    v1 = Math.exp(-((a / w) ** 2)), v2 = br * Math.exp(-((a / (w * 4)) ** 2)) * Math.exp(-((b / (w * 1.2)) ** 2)), v3 = br * br * Math.exp(-((a / (w * 6)) ** 2)) * Math.exp(-((c / (w * 1.2)) ** 2)),
    v = 1 - (1 - v1) * (1 - .9 * v2) * (1 - .8 * v3);
    return 1000 + 110 * (fbm(x / 2200, y / 2200, 96, 3) * 2 - 1) + 22 * (fbm(x / 300, y / 300, 97, 2) * 2 - 1) - D * v * (0.85 + .3 * fbm(x / 5000, y / 5000, 98, 2)); },
  c:(x, y, h) => { if(h < 720) return fbm(x / 220, y / 220, 84, 2) > .45 ? SPRUCE : MIXED; if(h < 840) return ctr(fbm(x / 230, y / 230, 85, 3), 3) > .72 ? BOG : MIXED; if(h < 930) return OPEN; return ctr(fbm(x / 180, y / 180, 86, 3), 3) > .5 ? ROCK : OPEN; },
  masts:[{x:-1500, y:1500, h:45}]}
};

/* ---------- tillstånd ---------- */
const P = {dogs:2, hun:4, prof:'R', seed:7, chat:300, wx:'torr', wxk:70, hunt:true, sat:6, drev:45, satR:300, tower:30, towerH:4.5, bg:3, dogCfg:[], tx:20, dg:-4, hop:4, thr:-112, relay:true, guard:true, cad:true,
  budgetDog:.06, budgetHun:.10, carKm:4, detour:1.8, carRepPct:50, postRepPct:10, carpool:30, teams:0, xdog:2, teamMem:8, teamDogs:2, satDiv:'0', satOv:20, corner:50, carGain:5, repGain:3, postWalk:20,
  relief:100, feat:100, valDepth:450, valW:7, valBr:70, lakes:3, lakeSz:100, rivers:50, pins:{}};
const S = {area:'smaland', t:0, masts:[], hg:null, cg:null, rsrp:null, ov:null, nodes:[], active:[], recent:[], hist:[], ev:[], txid:0, mid:0, msgs:{}, cloud:{}, log:[],
  stats:null, lost:{}, ext:[], reps:[], H:[], D:[], R:[], cover:[0, 0, 0, 0, 0, 0, 0], osm:null, gen:0, law:{cur:0, who:'', peak:0, peakWho:'', peakT:0}, terr:null, lakeList:[], riverCells:0};
const WX = {
  torr:{n:'Torrt', forest:1, body:0, cov:0, gnss:1, walk:1, dog:{tax:1, stovare:1, jamt:1}, t:'Normala förhållanden.'},
  regn:{n:'Regn', forest:1.25, body:1, cov:2, gnss:1.2, walk:.95, dog:{tax:.9, stovare:.95, jamt:.95}, t:'Blött lövverk och barr dämpar mer.'},
  sno:{n:'Snö', forest:1.12, body:.5, cov:1, gnss:1.2, walk:.85, dog:{tax:.65, stovare:.85, jamt:.9}, t:'Snö på marken och i träden, taxen sjunker i.'},
  tina:{n:'Tö och blötsnö', forest:1.6, body:2, cov:3, gnss:1.6, walk:.8, dog:{tax:.5, stovare:.8, jamt:.85}, t:'Tung blötsnö på granarna, is och snö på halsbandet.'}};
const wxk = () => (P.wxk || 0) / 100;
const wxm = k => 1 + (WX[P.wx][k] - 1) * wxk();
const wxa = k => WX[P.wx][k] * wxk();
const dsp = n => n.cfg.sp * (1 + (WX[P.wx].dog[n.cfg.b] - 1) * wxk());
const BREEDS = {
  tax:{n:'Tax', ah:.25, run:[.8, 1.3], search:[.35, .7], range:150, longP:0, longMax:0, standP:0, restW:.2, runW:.25},
  stovare:{n:'Stövare', ah:.5, run:[1.9, 2.7], search:[.55, .95], range:700, longP:1 / 7200, longMax:2500, standP:0, restW:.15, runW:.3},
  jamt:{n:'Jämthund', ah:.55, run:[2.2, 3.5], search:[.8, 1.4], range:600, longP:1 / 8100, longMax:10000, standP:1 / 1500, restW:.08, runW:.4}};
function ensureCfg(){ while(P.dogCfg.length < P.dogs){ const i = P.dogCfg.length, b = ['stovare', 'tax', 'jamt'][i % 3]; P.dogCfg.push({b, sp:1, h:BREEDS[b].ah}); } }
function pickMode(n, t, hunt){ const B = BREEDS[n.cfg.b], m = dsp(n), r = rnd();
  if(r < B.runW){ n.mode = 'run'; n.spd = (B.run[0] + rnd() * (B.run[1] - B.run[0])) * m; n.until = t + (hunt ? 40 + rnd() * 80 : 40 + rnd() * 110); }
  else if(r < 1 - B.restW){ n.mode = 'search'; n.spd = (B.search[0] + rnd() * (B.search[1] - B.search[0])) * m; n.until = t + (hunt ? 60 + rnd() * 140 : 120 + rnd() * 280); }
  else { n.mode = 'rest'; n.spd = 0; n.until = t + (hunt ? 20 + rnd() * 70 : 60 + rnd() * 420); } }

/* ---------- terräng ---------- */
/* osm: marktyp per ruta (NG × NG) från OpenStreetMap, eller null för modellens påhittade.
   Relief skalar höjdskillnaderna och detaljstorlek avståndet i sidled mellan kullar och dalar (Ulfs reglage). */
function buildTerrain(osm){
  const A = AREAS[S.area], fk = Math.max(.2, P.feat / 100), rl = P.relief / 100, bs = A.base; S.hg = new Float32Array(NG * NG); S.cg = new Uint8Array(NG * NG); S.osm = osm || null;
  for(let j = 0; j < NG; j++) for(let i = 0; i < NG; i++){ const x = (i + .5) * CS, y = (j + .5) * CS, h = bs + rl * (A.h(x / fk, y / fk) - bs), k = j * NG + i; S.hg[k] = h; S.cg[k] = osm ? osm[k] : A.c(x / fk, y / fk, h); }
  S.lakeList = []; S.riverCells = 0; if(!osm) waterGen();
  const cnt = [0, 0, 0, 0, 0, 0, 0]; for(let i = 0; i < S.cg.length; i++) cnt[S.cg[i]]++; S.cover = cnt.map(v => v / S.cg.length);
  let mn = 1e9, mx = -1e9; for(const v of S.hg){ if(v < mn) mn = v; if(v > mx) mx = v; } S.hmin = mn; S.hmax = mx;
  S.terr = terrStats(A);
}
/* Ulfs påhittade vatten (bara utan OpenStreetMap): sjöar i lågpunkter och vattendrag som följer markens lutning */
function waterGen(){
  const hg = S.hg, cg = S.cg, N = NG * NG, sd = P.seed | 0;
  const nL = Math.max(0, Math.round(P.lakes)), szf = P.lakeSz / 100, scl = Math.pow(SIZE / 3000, .6);
  /* Kandidaterna rangordnas efter höjd (de lägsta 30 % av marken) och fördjupning mot omgivningen. Vattenytan läggs strax
     över det lägsta stället, och bara rutor under ytan blir vatten, så en sjö fyller bassängen och skär aldrig ner en kulle. */
  const srt = Float32Array.from(hg).sort(), q = v => { let lo = 0, hi = srt.length; while(lo < hi){ const m = (lo + hi) >> 1; if(srt[m] < v) lo = m + 1; else hi = m; } return lo / srt.length; };
  for(let L = 0; L < nL; L++){
    const u = hash2(L, sd, 201), r = (70 + 330 * u * u) * szf * scl; let best = null, bs = 1e18;
    for(let c = 0; c < 40; c++){ const cx = SIZE * (.06 + .88 * hash2(L, c + sd * 7, 202)), cy = SIZE * (.06 + .88 * hash2(L, c + sd * 7, 203));
      if(S.lakeList.some(o => Math.hypot(o.x - cx, o.y - cy) < (o.r + r) * 1.3)) continue;
      const hc = hGround(cx, cy); let ring = 0; for(let a = 0; a < 8; a++){ const aa = a * .785; ring += hGround(cx + Math.cos(aa) * r * 1.8, cy + Math.sin(aa) * r * 1.8); } ring /= 8;
      const pc = q(hc); if(pc > .3) continue;
      const sc = pc * 3 - (ring - hc) / Math.max(5, srt[srt.length - 1] - srt[0]) * 2; if(sc < bs){ bs = sc; best = {cx, cy}; } }
    if(!best) continue;
    const inShape = []; let lo = 1e9;
    for(let j = 0; j < NG; j++) for(let i = 0; i < NG; i++){ const x = (i + .5) * CS, y = (j + .5) * CS, d = Math.hypot(x - best.cx, y - best.cy); if(d > r * 1.6) continue;
      const lim = r * (.55 + .9 * fbm(x / (r * .9 + 1) + L * 3.1, y / (r * .9 + 1) + sd * .13, 210 + L, 2)); if(d < lim){ inShape.push(j * NG + i); if(hg[j * NG + i] < lo) lo = hg[j * NG + i]; } }
    if(!inShape.length) continue;
    const vs = inShape.map(k => hg[k]).sort((a, b) => a - b), med = vs[vs.length >> 1], lvl = lo + Math.min(25, Math.max(1.5, (med - lo) * .6 + 1));
    let n = 0; inShape.forEach(k => { if(hg[k] <= lvl){ hg[k] = lvl; cg[k] = WATER; n++; } });
    if(n) S.lakeList.push({x:best.cx, y:best.cy, r:Math.round(r), lvl:Math.round(lvl), n});
  }
  const nR = P.rivers; if(nR <= 0) return;
  /* Fördjupningar fylls så att varje ruta har en väg ut, sedan rinner vattnet till den lägsta grannen (D8) */
  const f = new Float32Array(N), done = new Uint8Array(N), heap = [];
  const push = k => { heap.push(k); let c = heap.length - 1; while(c > 0){ const p = (c - 1) >> 1; if(f[heap[p]] <= f[heap[c]]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
  const pop = () => { const t = heap[0], l = heap.pop(); if(heap.length){ heap[0] = l; let c = 0; for(;;){ const a = 2 * c + 1, b = a + 1; let m = c; if(a < heap.length && f[heap[a]] < f[heap[m]]) m = a; if(b < heap.length && f[heap[b]] < f[heap[m]]) m = b; if(m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } } return t; };
  for(let j = 0; j < NG; j++) for(let i = 0; i < NG; i++) if(i === 0 || j === 0 || i === NG - 1 || j === NG - 1){ const k = j * NG + i; f[k] = hg[k]; done[k] = 1; push(k); }
  const D8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  while(heap.length){ const k = pop(), i = k % NG, j = (k / NG) | 0;
    for(const [d0, d1] of D8){ const a = i + d0, b = j + d1; if(a < 0 || b < 0 || a >= NG || b >= NG) continue; const q2 = b * NG + a; if(done[q2]) continue; done[q2] = 1; f[q2] = Math.max(hg[q2], f[k] + 1e-3); push(q2); } }
  const order = Array.from({length:N}, (_, k) => k).sort((a, b) => f[b] - f[a]), acc = new Float32Array(N).fill(1);
  for(const k of order){ const i = k % NG, j = (k / NG) | 0; if(i === 0 || j === 0 || i === NG - 1 || j === NG - 1) continue; let bq = -1, bf = f[k];
    for(const [d0, d1] of D8){ const q2 = (j + d1) * NG + (i + d0); if(f[q2] < bf){ bf = f[q2]; bq = q2; } } if(bq >= 0) acc[bq] += acc[k]; }
  const thr = Math.max(10, Math.round(N * .014 * 100 / Math.max(10, nR))); let rc = 0;
  for(let k = 0; k < N; k++) if(acc[k] >= thr && cg[k] !== WATER){ cg[k] = WATER; rc++; }
  S.riverCells = rc;
}
/* Mått i meter på marken, för texten under reglagen */
function terrStats(A){
  const hg = S.hg, pct = (arr, q) => arr[Math.min(arr.length - 1, Math.floor(arr.length * q))];
  const sorted = Array.from(hg).sort((a, b) => a - b), p10 = pct(sorted, .1), p90 = pct(sorted, .9), span = p90 - p10;
  const base = []; for(let j = 0; j < 60; j++) for(let i = 0; i < 60; i++) base.push(A.h((i + .5) * SIZE / 60, (j + .5) * SIZE / 60)); base.sort((a, b) => a - b);
  const bspan = pct(base, .9) - pct(base, .1);
  const sl = []; for(let j = 1; j < NG - 1; j += 2) for(let i = 1; i < NG - 1; i += 2){ const dx = (hg[j * NG + i + 1] - hg[j * NG + i - 1]) / (2 * CS), dy = (hg[(j + 1) * NG + i] - hg[(j - 1) * NG + i]) / (2 * CS); sl.push(Math.atan(Math.hypot(dx, dy)) * 57.3); }
  sl.sort((a, b) => a - b);
  /* krön till krön i sidled: lokala toppar längs rader, med minst 15 % av spannet som utsticksvärde */
  let cr = 0, rows = 0; const pr = Math.max(.5, span * .15);
  for(let j = 0; j < NG; j += 3){ rows++; let lastMin = hg[j * NG], lastMax = hg[j * NG], up = true;
    for(let i = 1; i < NG; i++){ const v = hg[j * NG + i];
      if(up){ if(v > lastMax) lastMax = v; else if(lastMax - v > pr){ cr++; up = false; lastMin = v; } } else { if(v < lastMin) lastMin = v; else if(v - lastMin > pr){ up = true; lastMax = v; } } } }
  return {span, bspan, slMean:sl.reduce((a, b) => a + b, 0) / sl.length, slHi:pct(sl, .95), wl:cr > 0 ? SIZE * rows / cr : SIZE, hmin:sorted[0], hmax:sorted[sorted.length - 1]};
}
/* Närmaste ruta som inte är vatten (pass, förare och uppställning placeras på land) */
function nearestLand(x, y){
  const ci = Math.min(NG - 1, Math.max(0, (x / CS) | 0)), cj = Math.min(NG - 1, Math.max(0, (y / CS) | 0));
  if(S.cg[cj * NG + ci] !== WATER) return {x, y};
  for(let r = 1; r < NG; r++){ for(let j = cj - r; j <= cj + r; j++) for(let i = ci - r; i <= ci + r; i++){ if(i < 0 || j < 0 || i >= NG || j >= NG) continue; if(Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
    if(S.cg[j * NG + i] !== WATER) return {x:(i + .5) * CS, y:(j + .5) * CS}; } }
  return {x, y};
}
function inside(x, y){ return x >= 0 && y >= 0 && x < SIZE && y < SIZE; }
function hGround(x, y){
  if(!inside(x, y)) return AREAS[S.area].h(x, y);
  const gx = Math.min(NG - 1.001, Math.max(0, x / CS - .5)), gy = Math.min(NG - 1.001, Math.max(0, y / CS - .5)), i = gx | 0, j = gy | 0, fx = gx - i, fy = gy - j, g = S.hg;
  return g[j * NG + i] * (1 - fx) * (1 - fy) + g[j * NG + i + 1] * fx * (1 - fy) + g[(j + 1) * NG + i] * (1 - fx) * fy + g[(j + 1) * NG + i + 1] * fx * fy;
}
function coverXY(x, y){
  if(inside(x, y)) return S.cg[((y / CS) | 0) * NG + ((x / CS) | 0)];
  const A = AREAS[S.area]; return A.c(x, y, A.h(x, y));
}
/* Vägförlust i dB: bas (fri rymd eller tvåstråle), knivegg och skogsdämpning */
function linkLoss(ax, ay, ah, bx, by, bh, f, fm, cap, step, ca, cb){ ca = ca || 0; cb = cb || 0;
  const d = Math.max(10, Math.hypot(bx - ax, by - ay)); if(d > 12000) return 400; const lam = 300 / f, za = hGround(ax, ay) + ah, zb = hGround(bx, by) + bh;
  const fspl = 32.44 + 20 * Math.log10(f) + 20 * Math.log10(d / 1000);
  const two = 40 * Math.log10(d) - 20 * Math.log10(ah) - 20 * Math.log10(bh);
  const base = d > 4 * ah * bh / lam ? Math.max(fspl, two) : fspl;
  const n = Math.min(130, Math.max(4, Math.ceil(d / step))); let vmax = -9, forest = 0;
  for(let i = 1; i < n; i++){ const s = i / n, px = ax + (bx - ax) * s, py = ay + (by - ay) * s, hg = hGround(px, py), los = za + (zb - za) * s, ho = hg - los;
    const d1 = s * d, d2 = d - d1, v = ho * Math.sqrt(2 / lam * (1 / d1 + 1 / d2)); if(v > vmax) vmax = v; if(d1 > ca && d2 > cb) forest += COVER[coverXY(px, py)].a * fm * (d / n); }
  const J = vmax > -.7 ? 6.9 + 20 * Math.log10(Math.sqrt((vmax - .1) * (vmax - .1) + 1) + vmax - .1) : 0;
  return base + Math.min(60, Math.max(0, J)) + Math.min(cap, forest);
}
function computeCoverage(){
  const M = 50, cs = SIZE / M, arr = new Float32Array(M * M).fill(-170);
  for(const m of S.masts){ for(let j = 0; j < M; j++) for(let i = 0; i < M; i++){ const x = (i + .5) * cs, y = (j + .5) * cs, pl = linkLoss(m.x, m.y, m.h, x, y, 1.5, 800, .9, 30, 60), r = 61 - 30.8 - pl; if(r > arr[j * M + i]) arr[j * M + i] = r; } }
  S.rsrp = new Float32Array(NG * NG);
  for(let j = 0; j < NG; j++) for(let i = 0; i < NG; i++){ const gx = Math.min(M - 1.001, Math.max(0, (i + .5) * CS / cs - .5)), gy = Math.min(M - 1.001, Math.max(0, (j + .5) * CS / cs - .5)), a = gx | 0, b = gy | 0, fx = gx - a, fy = gy - b;
    S.rsrp[j * NG + i] = arr[b * M + a] * (1 - fx) * (1 - fy) + arr[b * M + a + 1] * fx * (1 - fy) + arr[(b + 1) * M + a] * (1 - fx) * fy + arr[(b + 1) * M + a + 1] * fx * fy; }
}
/* I randzonen (0–8 dB över tröskeln) har en telefon 4G med 55 % sannolikhet. Läget lottas om var 5:e minut per telefon,
   med egen fas, inte var 30:e s: en telefon som står still byter inte täckning så ofta (antagande, mäts i fälttestet). */
const G4_HOLD = 300;
function has4gT(n, t){ const k = Math.min(NG - 1, Math.max(0, (n.y / CS) | 0)) * NG + Math.min(NG - 1, Math.max(0, (n.x / CS) | 0)), o = S.ov[k]; if(o === 1) return true; if(o === 2) return false;
  const r = S.rsrp[k], th = P.thr + wxa('cov'); if(r >= th + 8) return true; if(r < th) return false; const o2 = hash2(n.id, 0, 4) * G4_HOLD; return hash2(n.id, Math.floor((t + o2) / G4_HOLD), 3) < .55; }
/* 4G per ruta: 0 ingen, 1 marginell, 2 bra */
function covAt(k){ const o = S.ov[k], r = S.rsrp[k], th = P.thr + wxa('cov'); return o === 1 ? 2 : o === 2 ? 0 : r >= th + 8 ? 2 : r >= th ? 1 : 0; }

/* ---------- radio ---------- */
const sf = () => P.prof === 'R' ? 10 : 9, sens = () => P.prof === 'R' ? -132 : -129;
const toaCache = {};
function toa(pl){ const s = sf(), key = s * 1000 + pl; if(toaCache[key]) return toaCache[key]; const ts = Math.pow(2, s) / 125000, de = ts > .016 ? 1 : 0;
  const n = 8 + Math.max(Math.ceil((8 * pl - 4 * s + 28 + 16) / (4 * (s - 2 * de))) * 5, 0); return toaCache[key] = (8 + 4.25 + n) * ts; }
const plCache = new Map();
function pathLoss(a, b){ const k = a.id * 1024 + b.id, ca = ((a.y / CS) | 0) * NG + ((a.x / CS) | 0), cb = ((b.y / CS) | 0) * NG + ((b.x / CS) | 0);
  const key = k + ':' + ca + ':' + cb; let v = plCache.get(key); if(v === undefined){ v = linkLoss(a.x, a.y, a.ah, b.x, b.y, b.ah, 869.5, wxm('forest'), 35 * wxm('forest'), 25, a.clear, b.clear); if(plCache.size > 400000) plCache.clear(); plCache.set(key, v); } return v; }
function fade(a, b, t){ const i = Math.min(a.id, b.id), j = Math.max(a.id, b.id), k = Math.floor(t / 20), u1 = hash2(i * 97 + j, k, 5), u2 = hash2(i * 31 + j * 7, k, 9);
  return 4 * Math.sqrt(-2 * Math.log(1 - u1)) * Math.cos(6.283185307 * u2); }
function fastFade(a, b, id){ const u1 = hash2(a.id * 53 + b.id, id, 13), u2 = hash2(a.id * 7 + b.id * 5, id, 19); return 2.5 * Math.sqrt(-2 * Math.log(1 - u1)) * Math.cos(6.283185307 * u2); }
function bodyLoss(n){ return n.kind === 'dog' || n.kind === 'xdog' ? (n.mode === 'rest' || n.mode === 'stand' || n.mode === 'follow' ? 4 : 1.5) + wxa('body') : n.bl; }
function rssiAt(a, b, t, id){ const gt = gainOf(a), gr = gainOf(b); return P.tx + gt + gr - pathLoss(a, b) - fade(a, b, t) - (id ? fastFade(a, b, id) : 0) - bodyLoss(a) - bodyLoss(b); }

/* ---------- noder ---------- */
const hunters = () => S.H, dogs = () => S.D, radios = () => S.R.filter(n => n.kind !== 'car' || n.isRep), isPh = n => n.kind === 'handler' || n.kind === 'post';
const gainOf = n => n.kind === 'dog' || n.kind === 'xdog' ? P.dg : n.kind === 'car' ? P.carGain : n.kind === 'rep' ? P.repGain : 2;
const chatScale = () => Math.max(1, S.H.length / 6);
function mkNode(kind, name, x, y){ return {id:S.nodes.length + 1, kind, name, x, y, hdg:rnd() * 6.28, mode:'search', until:0, spd:1, last:{x, y, t:-999}, statStep:0, queue:[], cur:null, air:[], txN:{pos:0, hpos:0, chat:0, sos:0, relay:0, xpos:0}, dropped:0,
  ah:1.6, bl:2.5, clear:0, tower:false, fixLost:0, fixDrops:0, backoff:0, has4g:true, seen:new Map(), cancel:new Set(), know:[], trail:[], seq:0, tgt:null, tgtUntil:0, chatGot:0, chatLate:0, maxChatTs:-1, chatLog:new Set(), relayed:0, lastPosT:-999, cadHits:0}; }
const ELEV = {skane:.25, smaland:.15, jamtland:.3, fjall:.6};
function buildExt(){ let a = (P.seed * 7919 + 13) | 0; const er = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  S.ext = []; for(let i = 0; i < P.teams; i++){ const d = 20 * Math.sqrt(er()), m = Math.max(1, Math.round(P.teamMem * (.6 + .8 * er()))), dg = P.teamDogs > 0 ? Math.max(0, Math.round(P.teamDogs * (.5 + er()))) : 0, bonus = er() < (ELEV[S.area] || .2) ? 5 + er() * 25 : 0, sh = (er() + er() + er() - 1.5) * 8;
    S.ext.push({d, rssi:P.tx + P.dg + 2 - (124 + 38 * Math.log10(Math.max(1, d))) + bonus + sh, m, dg, rate:m * (1 / 90 + 1 / 300) + dg / 25}); } }
function extRates(){ const t = S.t, hs = S.H, ds = S.D; let rH = 1 / 90 + 1 / 300, rD = 1 / 25; if(t >= 300 && hs.length && ds.length){ rH = hs.reduce((a, x) => a + x.txN.hpos + x.txN.chat + x.txN.sos, 0) / (hs.length * t); rD = ds.reduce((a, x) => a + x.txN.pos, 0) / (ds.length * t); } S.rH = rH; S.rD = rD; S.ext.forEach(e => { e.rate = e.m * rH + e.dg * rD; }); }
function reset(){
  rs = P.seed * 9973 + 1; plCache.clear(); Object.keys(toaCache).forEach(k => delete toaCache[k]);
  S.hunt = null; S.t = 0; S.nodes = []; S.active = []; S.recent = []; S.hist = []; S.ev = []; S.txid = 0; S.mid = 0; S.msgs = {}; S.cloud = {}; S.log = []; S.logAll = []; S.logCut = 0; S.snaps = []; S.lost = {}; S.sos = null; S.sosNum = 0; S.gen++; S.law = {cur:0, who:'', peak:0, peakWho:'', peakT:0};
  S.stats = {pos:{sent:0, heard:0, col:0, hd:0}, hpos:{sent:0, heard:0, col:0, hd:0}, chat:{sent:0, heard:0, col:0, hd:0}, sos:{sent:0, heard:0, col:0, hd:0}, xpos:{sent:0}, xpass:0, rxX:0, noHear:0, chatDone:0, chatMsgs:0, rxOK:0, rxHd:0, rxCol:0, replyFirst:0, rxBg:0, carTrips:0, rxExt:0};
  const hl0 = nearestLand(600 + rnd() * 1800, 600 + rnd() * 1800), hx = hl0.x, hy = hl0.y;
  const hs = []; ensureCfg();
  for(let i = 0; i < P.dogs; i++){ const hh = mkNode('handler', 'Hundförare ' + (i + 1), hx + gauss() * 30, hy + gauss() * 30); hh.ah = 1.7; hs.push(hh); }
  for(let i = 1; i <= P.hun; i++){ let best = null, bh = -1e9; for(let c = 0; c < 14; c++){ const x = 250 + rnd() * 2500, y = 250 + rnd() * 2500;
      if(hs.some(o => Math.hypot(o.x - x, o.y - y) < 500)) continue; const h = hGround(x, y) + (coverXY(x, y) === SPRUCE ? -3 : 0); if(h > bh){ bh = h; best = {x, y}; } }
    if(!best) best = {x:250 + rnd() * 2500, y:250 + rnd() * 2500}; best = nearestLand(best.x, best.y);
    const pn = mkNode('post', 'Pass ' + i, best.x, best.y), pin = P.pins && P.pins[pn.name]; if(pin){ pn.x = pin.x; pn.y = pin.y; pn.pinned = true; pn.walker = false; pn.holdUntil = Infinity; } hs.push(pn); }
  hs.forEach(h => S.nodes.push(h));
  { const pl = S.nodes.filter(n => n.kind === 'post'), nt = Math.round(P.tower / 100 * pl.length), ix = pl.map((_, i) => i).sort(() => rnd() - .5); ix.slice(0, nt).forEach(i => { pl[i].tower = true; pl[i].ah = P.towerH; pl[i].clear = 40; pl[i].bl = .5; }); }
  for(let i = 0; i < P.dogs; i++){ const a = rnd() * 6.28, r = 60 + rnd() * 160; const d = mkNode('dog', 'Hund ' + (i + 1), Math.min(2950, Math.max(50, hs[i].x + Math.cos(a) * r)), Math.min(2950, Math.max(50, hs[i].y + Math.sin(a) * r)));
    d.idx = i; d.handler = hs[i]; hs[i].dog = d; d.odo = 0; d.maxH = 0; d.ox = d.x; d.oy = d.y; d.last.t = -999; d.cfg = P.dogCfg[i]; d.ah = d.cfg.h; S.nodes.push(d); }
  for(let i = 0; i < P.dogs; i++){ const h = hs[i], c = mkNode('car', 'Hundförarbil ' + (i + 1), h.x + 12, h.y + 8); c.ah = 2.1; c.bl = .5; c.clear = 6; c.owner = h; h.car = c; h.cs = 'idle'; h.carCool = 0; S.nodes.push(c); }
  { const hh = S.nodes.filter(n => n.kind === 'handler').sort(() => rnd() - .5), k = Math.round(P.carRepPct / 100 * hh.length); hh.forEach((h, i) => { if(h.car) h.car.isRep = i < k; });
    const pp = S.nodes.filter(n => n.kind === 'post').sort(() => rnd() - .5), kc = Math.min(pp.length, Math.round(P.carpool / 100 * pp.length)) & ~1, grp = [];
    for(let i = 0; i < kc; i += 2) grp.push([pp[i], pp[i + 1]]); for(let i = kc; i < pp.length; i++) grp.push([pp[i]]); grp.sort(() => rnd() - .5);
    const kp = Math.round(P.postRepPct / 100 * grp.length); S.carpoolCars = grp.length;
    grp.slice(0, kp).forEach(g => { const p = g[0], a = rnd() * 6.28, d = 70 + rnd() * 60, c = mkNode('car', 'Passbil ' + g.map(q => q.name.replace('Pass ', '')).join('+'), clampA(p.x + Math.cos(a) * d), clampA(p.y + Math.sin(a) * d));
      c.ah = 2.1; c.bl = .5; c.clear = 6; c.owner = p; c.isRep = true; c.ang = a; c.off = d; g.forEach(q => { q.car = c; }); S.nodes.push(c); }); }
  S.reps.forEach((r, i) => { const c = mkNode('rep', 'Flaggstång ' + (i + 1), r.x, r.y); c.ah = 8; c.bl = .5; c.clear = 35; c.ri = i; S.nodes.push(c); });
  for(let i = 0; i < 12; i++){ const c = mkNode('xdog', 'Främmande hund ' + (i + 1), -1e5, -1e5); c.ah = .4; c.xa = false; S.nodes.push(c); }
  S.nodes.forEach((n, i) => { n.id = i + 1; });
  S.xnext = P.xdog > 0 ? -Math.log(1 - rnd()) * 3600 / P.xdog : 1e12;
  buildExt(); S.H = S.nodes.filter(isPh); S.D = S.nodes.filter(n => n.kind === 'dog'); S.R = S.nodes.filter(n => n.kind !== 'dog' && n.kind !== 'xdog');
  hunters().forEach(h => { h.know = dogs().map(() => null); h.has4g = has4gT(h, 0); h.nextBeacon = rnd() * 180; h.nextChat = rnd() * P.chat * chatScale(); });
  dogs().forEach(d => { d.until = rnd() * 60; });
  S.hunt = {on:P.hunt, n:0, phase:'transport', until:0, c:null, r:300, dir:0, start:null, end:null, stands:{}}; if(P.hunt) newSat(true);
  addLog('Start: ' + AREAS[S.area].label + ', ' + WX[P.wx].n.toLowerCase() + ', ' + P.dogs + ' hundar med varsin förare, ' + P.hun + ' passkyttar, profil ' + P.prof + ', seed ' + P.seed, '');
}
function addLog(msg, cls){ const e = {t:S.t, msg, cls}; S.log.unshift(e); if(S.log.length > 120) S.log.pop();
  // Hela loggen för testkörningar (sparas som fil). Taket skyddar minnet vid mycket långa körningar.
  if(S.logAll.length < LOG_MAX) S.logAll.push(e); else S.logCut++; }
const LOG_MAX = 50000;

/* ---------- rörelse ---------- */
const clampA = v => Math.min(2950, Math.max(50, v));
const SATDIV = {
  '1':{r:[[0, 0, 3000, 3000]]},
  '2ns':{r:[[0, 0, 3000, 1500], [0, 1500, 3000, 3000]], nm:['norr', 'söder']},
  '2ew':{r:[[0, 0, 1500, 3000], [1500, 0, 3000, 3000]], nm:['väst', 'öst']},
  '3ew':{r:[[0, 0, 1000, 3000], [1000, 0, 2000, 3000], [2000, 0, 3000, 3000]], nm:['väst', 'mitten', 'öst']},
  '3ns':{r:[[0, 0, 3000, 1000], [0, 1000, 3000, 2000], [0, 2000, 3000, 3000]], nm:['norr', 'mitten', 'söder']},
  '4':{r:[[0, 0, 1500, 1500], [1500, 0, 3000, 1500], [0, 1500, 1500, 3000], [1500, 1500, 3000, 3000]], nm:['nordväst', 'nordost', 'sydväst', 'sydöst']}};
function satRegion(k){ const d = SATDIV[P.satDiv], e = P.satOv / 100, [x0, y0, x1, y1] = d.r[k], w = x1 - x0, h = y1 - y0;
  const a = Math.max(0, x0 - e * w / 2), b = Math.max(0, y0 - e * h / 2), c = Math.min(3000, x1 + e * w / 2), f = Math.min(3000, y1 + e * h / 2);
  return {cx:(a + c) / 2, cy:(b + f) / 2, rx:(c - a) / 2, ry:(f - b) / 2, name:d.nm ? d.nm[k] : 'hela marken'}; }
function newSat(first){
  const H = S.hunt, hd = S.nodes[0], leg = !SATDIV[P.satDiv]; let nm = '';
  if(leg){
    H.r = P.satR * (.9 + rnd() * .2); const mg = Math.min(1450, H.r + 60);
    if(first) H.c = {x:Math.min(3000 - mg, Math.max(mg, hd.x)), y:Math.min(3000 - mg, Math.max(mg, hd.y))};
    else for(let k = 0; k < 40; k++){ let x, y; if(rnd() * 100 < P.corner){ x = rnd() < .5 ? mg : 3000 - mg; y = rnd() < .5 ? mg : 3000 - mg; } else { const a = rnd() * 6.28, r = Math.max(500, H.r * 2.2) + rnd() * 500; x = H.c.x + Math.cos(a) * r; y = H.c.y + Math.sin(a) * r; }
      if(x >= mg && x <= 3000 - mg && y >= mg && y <= 3000 - mg && Math.hypot(x - H.c.x, y - H.c.y) > H.r * 1.5){ H.c = {x, y}; break; } }
    H.rx = H.ry = H.r; }
  else { const nR = SATDIV[P.satDiv].r.length; if(!H.ord || H.n % nR === 0) H.ord = SATDIV[P.satDiv].r.map((_, i) => i).sort(() => rnd() - .5);
    const R = satRegion(H.ord[H.n % nR]); H.c = {x:R.cx, y:R.cy}; H.rx = R.rx; H.ry = R.ry; H.r = Math.max(R.rx, R.ry); nm = ' (' + R.name + ')'; }
  H.dir = ((rnd() * 4) | 0) * Math.PI / 2; H.n++;
  const hor = Math.abs(Math.cos(H.dir)) > .5, L = hor ? H.rx : H.ry, W = hor ? H.ry : H.rx;
  H.start = {x:clampA(H.c.x - Math.cos(H.dir) * L), y:clampA(H.c.y - Math.sin(H.dir) * L)}; H.end = {x:clampA(H.c.x + Math.cos(H.dir) * L), y:clampA(H.c.y + Math.sin(H.dir) * L)};
  { const hh = S.nodes.filter(n => n.kind === 'handler'), ux = -Math.sin(H.dir), uy = Math.cos(H.dir);
    hh.forEach((h, k) => { const lat = (k - (hh.length - 1) / 2) * Math.min(220, W * 1.6 / Math.max(1, hh.length)); h.start = {x:clampA(H.start.x + ux * lat), y:clampA(H.start.y + uy * lat)}; h.end = {x:clampA(H.end.x + ux * lat), y:clampA(H.end.y + uy * lat)}; h.pause = 0; }); }
  const posts = S.nodes.filter(n => n.kind === 'post'); H.stands = {};
  posts.forEach(p => { const q = rnd(); let u, v, nu, nv;
    if(q < .5){ u = L; v = (rnd() * 2 - 1) * W; nu = 1; nv = 0; } else if(q < .7){ u = (rnd() * 2 - 1) * L; v = W; nu = 0; nv = 1; } else if(q < .9){ u = (rnd() * 2 - 1) * L; v = -W; nu = 0; nv = -1; } else { u = -L; v = (rnd() * 2 - 1) * W; nu = -1; nv = 0; }
    const w = rnd(); let o; if(w < .2) o = -(30 + rnd() * 90); else if(w < .7) o = (rnd() * 2 - 1) * 30; else o = 80 + rnd() * 220;
    u += nu * o; v += nv * o; const dx = Math.cos(H.dir), dy = Math.sin(H.dir); H.stands[p.id] = nearestLand(clampA(H.c.x + dx * u - dy * v), clampA(H.c.y + dy * u + dx * v)); });
  posts.forEach(p => { if(p.pinned) H.stands[p.id] = {x:p.x, y:p.y}; });
  posts.forEach(p => { if(p.pinned) return; const was0 = p.holdUntil, far = Math.max(Math.abs(p.x - H.c.x) - H.rx, Math.abs(p.y - H.c.y) - H.ry) > 500, was = (was0 !== undefined && far) ? -1 : was0;
    if(was === undefined || S.t >= was){ p.holdUntil = S.t + 3600 * (1 + rnd() * 5); if(p.walker === undefined) p.walker = rnd() * 100 < P.postWalk; if(!p.walker){ p.x = H.stands[p.id].x; p.y = H.stands[p.id].y; } } else H.stands[p.id] = {x:p.x, y:p.y};
    if(p.car && p.car.owner === p && (was === undefined || S.t >= was)){ p.car.ang = rnd() * 6.28; p.car.off = 70 + rnd() * 60; p.car.x = clampA(H.stands[p.id].x + Math.cos(p.car.ang) * p.car.off); p.car.y = clampA(H.stands[p.id].y + Math.sin(p.car.ang) * p.car.off); } });
  S.nodes.filter(n => n.kind === 'handler').forEach(h => { h.cs = 'idle'; h.carCool = 0; if(h.dog) h.dog.carried = false; if(h.car){ h.car.x = clampA(h.start.x + 14); h.car.y = clampA(h.start.y + 10); h.home = {x:h.car.x, y:h.car.y}; } });
  H.phase = 'transport'; H.until = S.t + (leg ? 900 : 1800);
  addLog('Såt ' + H.n + ' av ' + P.sat + nm + ': uppställning, passkyttarna går till sina pass', '');
}
function say(n, text){ const mid = newChat(n, S.t, text);
  hunters().filter(x => x !== n).sort(() => rnd() - .5).slice(0, 5).forEach(p => { S.ev.push({t:S.t + 15 + rnd() * 70, fn:() => newChat(p, S.t, pick(REPLY), mid)}); }); return mid; }
function stepTo(n, tg, sp){ sp *= wxm('walk'); const d = Math.hypot(tg.x - n.x, tg.y - n.y); if(d < 8) return true; const a = Math.atan2(tg.y - n.y, tg.x - n.x); n.x += Math.cos(a) * sp * DT; n.y += Math.sin(a) * sp * DT; return false; }
function huntHandler(n, t){
  const H = S.hunt;
  if(H.phase === 'transport') stepTo(n, n.start || H.start, 1.4);
  else if(H.phase === 'drev'){ if(n.pause && t < n.pause) return; if(rnd() < DT / 240) n.pause = t + 30 + rnd() * 70; stepTo(n, n.end || H.end, .85); }
}
function huntPost(n){ const H = S.hunt, s = H.stands && H.stands[n.id]; if(s && (H.phase === 'transport' || H.phase === 'drev')) stepTo(n, s, 1.3); }
function huntStep(t){
  const H = S.hunt; if(!H || !H.on || H.phase === 'klar') return; const hnd = S.nodes.filter(n => n.kind === 'handler'), hd = hnd[0];
  if(H.phase === 'transport'){
    const postsOk = S.nodes.filter(n => n.kind === 'post').every(p => Math.hypot(H.stands[p.id].x - p.x, H.stands[p.id].y - p.y) < 40), hOk = hnd.every(h => Math.hypot(h.start.x - h.x, h.start.y - h.y) < 40);
    if((postsOk && hOk) || t > H.until){ H.phase = 'drev'; H.until = t + P.drev * 60 * (.8 + rnd() * .4); dogs().forEach(d => { d.until = t; d.mode = 'search'; }); if(hd) say(hd, 'Släpper hunden nu, drev mot passen'); addLog('Såt ' + H.n + ': drev, hunden släppt', ''); } }
  else if(H.phase === 'drev'){
    if(t > H.until){ H.phase = 'samling'; H.until = t + 300; H.samStart = t; if(hd) say(hd, 'Såten klar, samlar hunden'); addLog('Såt ' + H.n + ': klar, samling', ''); } }
  else if(H.phase === 'samling' && t > H.until && (dogs().every(d => Math.hypot(d.handler.x - d.x, d.handler.y - d.y) < 250) || t > H.samStart + 7200)){ if(H.n >= P.sat){ H.phase = 'klar'; addLog('Jaktpasset slut: ' + H.n + ' såtar', ''); } else newSat(false); }
}
function huntDog(n, t){
  const H = S.hunt, hd = n.handler, dh = Math.hypot(hd.x - n.x, hd.y - n.y);
  const go = (x, y, sp, turn) => { const a = Math.atan2(y - n.y, x - n.x); let df = a - n.hdg; df = Math.atan2(Math.sin(df), Math.cos(df)); n.hdg += df * turn; n.x += Math.cos(n.hdg) * sp * DT; n.y += Math.sin(n.hdg) * sp * DT; bounce(n); };
  if(n.carried){ n.mode = 'follow'; if(dh > 20) go(hd.x, hd.y, Math.min(2.5, .5 + dh / 20) * dsp(n), .6); return; }
  if(H.phase === 'transport' || H.phase === 'klar'){ n.mode = 'follow'; if(dh > 20) go(hd.x, hd.y, Math.min(2.5, .5 + dh / 20) * dsp(n), .6); return; }
  if(H.phase === 'samling'){ if(dh > 25){ n.mode = 'run'; go(hd.x, hd.y, 3 * dsp(n), .35); } else n.mode = 'rest'; return; }
  const B = BREEDS[n.cfg.b];
  if(n.mode === 'stand'){ if(t < n.standUntil) return; n.mode = 'search'; n.until = t; }
  if(n.longS){ const L = n.longS; n.mode = 'run';
    if(L.phase === 'out'){ if(Math.hypot(L.tx - n.x, L.ty - n.y) < 120){ L.phase = 'back'; addLog(n.name + ' (' + B.n + ') släpper på ' + fmtK(L.D) + ' och vänder tillbaka', ''); } else go(L.tx, L.ty, B.run[1] * dsp(n) * .9, .15); }
    else { if(dh < 150){ n.longS = null; n.until = t; addLog(n.name + ' är tillbaka hos föraren', ''); } else go(hd.x, hd.y, B.run[1] * dsp(n) * .9, .15); }
    return; }
  if(B.longP && H.phase === 'drev' && rnd() < DT * B.longP){ const D = Math.max(800, B.longMax * (.4 + .6 * rnd())), a = H.dir + gauss() * .6; n.longS = {phase:'out', D, tx:hd.x + Math.cos(a) * D, ty:hd.y + Math.sin(a) * D}; addLog(n.name + ' (' + B.n + ') drar rakt ut, mål ca ' + fmtK(D), ''); return; }
  if(B.standP && rnd() < DT * B.standP){ n.mode = 'stand'; n.standUntil = t + 300 + rnd() * 600; addLog(n.name + ' (' + B.n + ') står och skäller vid vilt', ''); return; }
  if(t >= n.until) pickMode(n, t, true);
  if(!n.wp || t > n.wpUntil || Math.hypot(n.wp.x - n.x, n.wp.y - n.y) < 40){ const L = rnd() * B.range, lat = gauss() * B.range * .8; n.wp = {x:hd.x + Math.cos(H.dir) * L - Math.sin(H.dir) * lat, y:hd.y + Math.sin(H.dir) * L + Math.cos(H.dir) * lat}; n.wpUntil = t + 60 + rnd() * 90; }
  if(n.mode !== 'rest') go(n.wp.x, n.wp.y, n.spd, n.mode === 'run' ? .12 : .3);
}
function bounce(n){ if(n.kind === 'dog'){ if(n.x < -12000 || n.x > 15000) n.hdg = Math.PI - n.hdg; if(n.y < -12000 || n.y > 15000) n.hdg = -n.hdg; return; }
  if(n.x < 40){ n.x = 40; n.hdg = Math.PI - n.hdg; } if(n.x > 2960){ n.x = 2960; n.hdg = Math.PI - n.hdg; } if(n.y < 40){ n.y = 40; n.hdg = -n.hdg; } if(n.y > 2960){ n.y = 2960; n.hdg = -n.hdg; } }
function moveDog(n, t){
  if(S.hunt && S.hunt.on) return huntDog(n, t);
  const hd = n.handler;
  if(t >= n.until) pickMode(n, t, false);
  if(n.mode !== 'rest'){ n.hdg += gauss() * (n.mode === 'run' ? .12 : .45) * Math.sqrt(DT);
    const dh = Math.hypot(hd.x - n.x, hd.y - n.y); if(dh > BREEDS[n.cfg.b].range * 1.6 + 300){ const want = Math.atan2(hd.y - n.y, hd.x - n.x); let df = want - n.hdg; df = Math.atan2(Math.sin(df), Math.cos(df)); n.hdg += df * .15; }
    n.x += Math.cos(n.hdg) * n.spd * DT; n.y += Math.sin(n.hdg) * n.spd * DT; bounce(n); }
}
const fmtK = v => (v / 1000).toFixed(1).replace('.', ',') + ' km';
function carLogic(h, t){
  const H = S.hunt, car = h.car, d = h.dog; if(!car || !d) return false;
  const act = H.phase === 'drev' || H.phase === 'samling', spd = 12 / Math.max(1, P.detour), D = Math.hypot(d.x - h.x, d.y - h.y), home = h.home || {x:car.x, y:car.y};
  const drive = (tg, stopAt) => { const dd = Math.hypot(tg.x - car.x, tg.y - car.y); if(dd <= stopAt + 1) return true; const a = Math.atan2(tg.y - car.y, tg.x - car.x), sp = Math.min(dd - stopAt, spd * DT); car.x += Math.cos(a) * sp; car.y += Math.sin(a) * sp; h.x = car.x; h.y = car.y; return false; };
  if(h.cs === 'idle'){
    if(act && t >= h.carCool && !d.carried && D > P.carKm * 1000){ h.cs = 'toCar'; h.reach = 300 + rnd() * 1200; h.carT0 = t; S.stats.carTrips++; addLog(h.name + ' tar bilen efter ' + d.name + ', ' + fmtK(D) + ' bort', 'warn'); }
    return false; }
  if(h.cs === 'toCar'){ if(D < P.carKm * 500){ h.cs = 'idle'; h.carCool = t + 300; return false; } if(stepTo(h, car, 1.4)) h.cs = 'drive'; return true; }
  if(h.cs === 'drive'){
    if(Math.hypot(d.x - home.x, d.y - home.y) < P.carKm * 500){ h.cs = 'return'; return true; }
    if(drive(d, h.reach)){ h.cs = 'foot'; addLog(h.name + ' ställer bilen ' + Math.round(Math.hypot(d.x - car.x, d.y - car.y)) + ' m från ' + d.name + ' och går', ''); }
    return true; }
  if(h.cs === 'foot'){
    if(D < 80){ d.carried = true; d.longS = null; h.cs = 'back'; addLog(h.name + ' har ' + d.name + ' i koppel efter ' + Math.round((t - h.carT0) / 60) + ' min', ''); return true; }
    stepTo(h, d, 1.2); return true; }
  if(h.cs === 'back'){ if(stepTo(h, car, 1.2)) h.cs = 'return'; return true; }
  if(h.cs === 'return'){
    if(drive(home, 6)){ h.cs = 'idle'; h.carCool = t + 900; d.carried = false; addLog(h.name + ' är tillbaka vid startplatsen, bilturen tog ' + Math.round((t - h.carT0) / 60) + ' min', ''); }
    else if(d.carried){ d.x = h.x; d.y = h.y; }
    return true; }
  return false; }
function moveHandler(n, t){
  if(S.hunt && S.hunt.on){ if(carLogic(n, t)) return; return huntHandler(n, t); }
  if(!n.tgt || t >= n.tgtUntil || Math.hypot(n.tgt.x - n.x, n.tgt.y - n.y) < 30){
    const cx = n.dog.x, cy = n.dog.y;
    n.tgt = {x:Math.min(2900, Math.max(100, cx + gauss() * 350)), y:Math.min(2900, Math.max(100, cy + gauss() * 350))}; n.tgtUntil = t + 180 + rnd() * 240; n.pause = rnd() < .3 ? t + 30 + rnd() * 90 : 0; }
  if(n.pause && t < n.pause) return;
  const a = Math.atan2(n.tgt.y - n.y, n.tgt.x - n.x); n.x += Math.cos(a) * 1.1 * DT; n.y += Math.sin(a) * 1.1 * DT;
}

/* ---------- sändningslogik ---------- */
const floorDog = () => P.prof === 'R' ? 15 : (P.dogs <= 8 ? 15 : P.dogs <= 14 ? 20 : 25);
function airUsed(n, t){ while(n.air.length && n.air[0][0] < t - 3600) n.air.shift(); let s = 0; for(const a of n.air) s += a[1]; return s; }
/* Högsta hop_limit per pakettyp (Marcus 17 december 2026): hundposition 0 (går via samlingspaket), jägarposition 1,
   chatt 4, SOS 4. Reglaget P.hop är ett tak för försök; SOS vidaresänds alltid med 4 (D86).
   Repeatrar och bilar får vidaresända en direkt hörd hundposition ett hopp (ägaren 2026-12-18), se maybeRelay. */
const HOP_MAX = {pos:0, hpos:1, chat:4, sos:4};
const hopFor = type => type === 'sos' ? HOP_MAX.sos : Math.min(HOP_MAX[type], P.hop);
function enq(n, q){ q.born = S.t; n.queue.push(q); }
function dogLogic(n, t){
  if(n.fixLost > t) return;
  { const c = coverXY(n.x, n.y), pm = (c === SPRUCE ? .05 : c === MIXED ? .03 : .004) * wxm('gnss'); if(rnd() < DT / 60 * pm){ n.fixLost = t + 15 + rnd() * 30; n.fixDrops++; return; } }
  if(n.queue.some(q => q.type === 'pos' && !q.payload.relay)) return;
  if(n.refT === undefined){ n.refX = n.x; n.refY = n.y; n.refT = t; }
  if(Math.hypot(n.x - n.refX, n.y - n.refY) >= 25){ n.refX = n.x; n.refY = n.y; n.refT = t; }
  const still = t - n.refT >= 300;
  const d = Math.hypot(n.x - n.last.x, n.y - n.last.y), since = t - n.last.t; let due = false;
  if(d >= 25 && since >= floorDog()) due = true;
  else if(since >= (still ? 60 : 30)) due = true;   // D80: 30 s, 60 s efter under 25 m på 5 min
  if(due) enq(n, {prio:3, type:'pos', maxAge:30, payload:{d:n.idx, seq:n.seq++, hop:hopFor('pos'), relay:false}});
}
function sosCloud(){ const s = S.sos; if(!s || s.cloudQ) return; s.cloudQ = true; S.ev.push({t:S.t + 1.5 + rnd() * 2.5, fn:() => { s.cloud = true; hunters().forEach(h => { if(h.has4g) sosGot(h, 'moln'); }); }}); }
function sosGot(h, via){ const s = S.sos; if(!s || s.off !== null || h.id === s.who || s.got[h.id] !== undefined) return; s.got[h.id] = S.t; addLog('SOS framme hos ' + h.name + ' via ' + via + ' efter ' + Math.round(S.t - s.t0) + ' s', 'warn'); }
function sosStart(n){ if(S.sos && S.sos.off === null){ addLog('En SOS pågår redan', 'warn'); return; }
  const num = (S.sosNum = (S.sosNum || 0) + 1); n.sos = {next:S.t, num}; S.sos = {who:n.id, name:n.name, t0:S.t, num, got:{}, cloud:false, cloudQ:false, off:null};
  addLog('SOS från ' + n.name + ' (nr ' + num + '), repeteras var 30 s tills Sett', 'bad'); }
function sosEnd(){ const s = S.sos; if(!s || s.off !== null) return; s.off = S.t; hunters().forEach(h => { h.sos = null; });
  addLog('Sett: SOS nr ' + s.num + ' avslutad efter ' + Math.round(S.t - s.t0) + ' s, framme hos ' + Object.keys(s.got).length + ' av ' + (hunters().length - 1) + ' övriga', ''); }
/* Lagkrav 869,40–869,65 MHz: högst 500 mW e.r.p. och högst 10 % sändtid per sändare och timme (PTSFS 2025:1, 146 §; ERC/REC 70-03) */
const FRESH_S = 90, LAW_DUTY = 10, LAW_ERP_DBM = 10 * Math.log10(500);
function sampleFresh(){ const ds = dogs(); for(const d of ds){ const a = dogAges(d); d.fs = (d.fs || 0) + 1; if(a.best < FRESH_S) d.fb = (d.fb || 0) + 1; if(a.worst < FRESH_S) d.fw = (d.fw || 0) + 1; }
  if(ds.length) for(const h of hunters()){ let f = 0; for(const d of ds){ const k = h.know[d.idx]; if(k && S.t - k.t < FRESH_S) f++; } h.fs = (h.fs || 0) + 1; h.ff = (h.ff || 0) + f / ds.length; } }
const txNodes = () => S.nodes.filter(n => n.kind === 'dog' || isPh(n) || n.kind === 'rep' || (n.kind === 'car' && n.isRep));
const erpDbm = n => P.tx + gainOf(n) - 2.15;
function lawScan(){ let mx = 0, who = null; for(const n of txNodes()){ const u = airUsed(n, S.t) / 3600 * 100; if(u > mx){ mx = u; who = n; } }
  const L = S.law; L.cur = mx; L.who = who ? who.name : ''; if(mx > L.peak){ L.peak = mx; L.peakWho = who ? who.name : ''; L.peakT = S.t; } }
/* Främmande hundar (grannlag och okända) korsar marken. De sänder som våra hundar men med annan jakt-id (D22), så de tar
   sändtid och ger kollisioner men läses och vidaresänds inte. */
function xdogSpawn(n, t){ const sd = (rnd() * 4) | 0, a = rnd() * SIZE, b = rnd() * SIZE; let x, y, tx, ty;
  if(sd === 0){ x = -150; y = a; tx = SIZE + 150; ty = b; } else if(sd === 1){ x = SIZE + 150; y = a; tx = -150; ty = b; } else if(sd === 2){ x = a; y = -150; tx = b; ty = SIZE + 150; } else { x = a; y = SIZE + 150; tx = b; ty = -150; }
  n.x = x; n.y = y; n.xt = {x:tx, y:ty}; n.hdg = Math.atan2(ty - y, tx - x); n.spd = 2 + rnd() * 1.6; n.xa = true; n.xnext = t + rnd() * 10; n.mode = 'run'; n.queue = []; n.cur = null; S.stats.xpass++;
  addLog('Främmande hund kommer in från ' + ['väst', 'öst', 'norr', 'söder'][sd] + ' och passerar marken', ''); }
function xdogs(t){
  if(P.xdog > 0 && t >= S.xnext){ S.xnext = t - Math.log(1 - rnd()) * 3600 / P.xdog; const n = S.nodes.find(q => q.kind === 'xdog' && !q.xa); if(n) xdogSpawn(n, t); }
  for(const n of S.nodes){ if(n.kind !== 'xdog' || !n.xa) continue;
    const want = Math.atan2(n.xt.y - n.y, n.xt.x - n.x); let df = want - n.hdg; df = Math.atan2(Math.sin(df), Math.cos(df)); n.hdg += df * .1 + gauss() * .12 * Math.sqrt(DT);
    n.x += Math.cos(n.hdg) * n.spd * DT; n.y += Math.sin(n.hdg) * n.spd * DT;
    if(Math.hypot(n.xt.x - n.x, n.xt.y - n.y) < 200){ n.xa = false; n.x = n.y = -1e5; n.queue = []; n.cur = null; continue; }
    if(t >= n.xnext){ n.xnext = t + floorDog() + rnd() * 8; enq(n, {prio:3, type:'xpos', maxAge:30, payload:{}}); } } }
function hunterLogic(n, t){
  const d = Math.hypot(n.x - n.last.x, n.y - n.last.y), since = t - n.last.t, fl = hunters().length * 6;
  if(!n.queue.some(q => q.type === 'hpos' && !q.payload.relay)){
    if((d >= 25 && since >= Math.max(30, fl)) || t >= n.nextBeacon){ n.nextBeacon = t + Math.max(180, fl); enq(n, {prio:6, type:'hpos', maxAge:60, payload:{h:n.id, seq:n.seq++, hop:hopFor('hpos'), relay:false}}); } }
  if(n.sos && t >= n.sos.next){ n.sos.next = t + 30; enq(n, {prio:10, type:'sos', maxAge:25, payload:{h:n.id, seq:n.seq++, hop:hopFor('sos'), relay:false, num:n.sos.num}}); if(n.has4g) sosCloud(); }
  if(t >= n.nextChat){ n.nextChat = t + P.chat * (.5 + rnd()) * chatScale(); newChat(n, t); }
}
function busyFrac(w){ const t = S.t, a = Math.max(0, t - w); let s = 0, end = a; const arr = S.hist.filter(h => h[1] > a).sort((x, y) => x[0] - y[0]);
  for(const h of arr){ const st = Math.max(h[0], end), en = Math.min(h[1], t); if(en > st){ s += en - st; end = en; } } return s / Math.max(1, Math.min(w, t)); }
function chatLimit(){ const b = busyFrac(60); return b < .05 ? 160 : b < .10 ? 80 : 30; }
const TALK = ['Kallt i dag, kaffet är slut', 'Såg färska spår vid stenen', 'Vem tog termosen?', 'Mycket mossa här, det går tungt', 'Står bra, ser hela hygget', 'Ska vi grilla efter sista såten?', 'Hör hunden i norr', 'Vinden vridit, nu från väst',
  'Åke kommer vid 14, tar bilen till vägen', 'Björkarna är fina här, ställer mig under', 'Någon som ser något?', 'Två rådjur strax söder om mig, inget skott', 'Hunden är lugn nu', 'Byter pass, hör av er', '😀 kul dag!', 'Hälsa Östen, han äger marken här',
  'Räv över hygget, tyvärr för långt', 'Lite regn på väg från sydväst, snart här', 'Håll ögonen på kanten mot ån', 'Fick en ny kniv av Mårten, riktigt skarp',
  'Såg tre älgar vid ån, de gick österut mot hygget, så ni på pass 4 och 5 får hålla utkik', 'Hunden är på väg mot er, den hörs tydligt i nordost, förbered er och håll er stilla'];
const REPLY = ['Uppfattat', 'Klar på passet', 'Står, ser fritt', 'Uppfattat, väntar', 'Ok, jag står kvar'];
const enc = s => [...s].map(c => c.codePointAt(0) <= 255 || 'ŠšŽžŒœŸ€'.includes(c) ? c : '?').join('');
const pick = a => a[(rnd() * a.length) | 0];
function newChat(n, t, text, replyTo){
  // D82/D88: appen delar ett långt meddelande i högst 6 egna meddelanden. Varje del är ett eget LoRa-paket med eget id.
  text = enc(text || pick(TALK));
  const lim = chatLimit(), all = [...text].slice(0, lim * 6), of = Math.max(1, Math.ceil(all.length / lim)); let first = 0;
  for(let k = 0; k < of; k++){
    const piece = all.slice(k * lim, (k + 1) * lim).join(''), chars = [...piece].length, mid = ++S.mid;
    S.msgs[mid] = {id:mid, sender:n.id, name:n.name, ts:t, chars, text:piece, parts:1, k:k + 1, of, got:{}, cloud:false, lim, replyTo:k === 0 ? (replyTo || 0) : 0}; S.stats.chatMsgs++;
    enq(n, {prio:2, type:'chat', maxAge:400, payload:{mid, part:0, parts:1, chars, hop:hopFor('chat'), relay:false}});
    addChat(n, S.msgs[mid], 'egen');
    if(n.has4g){ S.msgs[mid].cloud = true; S.ev.push({t:t + .8 + rnd() * 2, fn:() => hunters().forEach(h => { if(h.has4g) addChat(h, S.msgs[mid], 'moln'); })}); }
    if(k === 0) first = mid; }
  return first;
}
function addChat(h, m, via){ if(h.chatLog.has(m.id)) return;
  if(via !== 'egen' && m.replyTo && !h.chatLog.has(m.replyTo)){ h.replyFirst = (h.replyFirst || 0) + 1; S.stats.replyFirst++; addLog('Svar från ' + m.name + ' kom före frågan hos ' + h.name + ', läks av tidsstämpeln (D67)', 'warn'); }
  h.chatLog.add(m.id); m.got[h.id] = S.t;
  if(via !== 'egen'){ h.chatGot++; if(m.ts < h.maxChatTs){ h.chatLate++; addLog('Chat ' + m.id + ' kom i fel ordning hos ' + h.name + ' (' + Math.round(S.t - m.ts) + ' s gammal, via ' + via + ')', 'warn'); } }
  h.maxChatTs = Math.max(h.maxChatTs, m.ts); }
function pktBytes(q){ return q.type === 'chat' ? 19 + q.payload.chars : q.type === 'sos' ? 27 : 24; }   // chat: header 10 + id 3 + tid 2 + text + tagg 4
function channelBusyAt(n, t){ for(const o of S.recent){ if(o.node !== n && o.t0 <= t + DT && o.t1 > t && rssiAt(o.node, n, o.t0, o.id) >= sens()) return true; } return false; }
function tryStart(n, t){
  if(n.cur){ if(t >= n.cur.t1) n.cur = null; else return; }
  if(n.backoff > t) return;
  n.queue = n.queue.filter(q => !(q.maxAge && t - q.born > q.maxAge));
  if(!n.queue.length) return;
  n.queue.sort((a, b) => b.prio - a.prio || a.born - b.born);
  const q = n.queue[0], bytes = pktBytes(q), dur = toa(bytes), cap = P.guard === false ? 1e9 : (n.kind === 'dog' ? P.budgetDog : P.budgetHun) * 3600;
  if(airUsed(n, t) + dur > cap){ n.queue.shift(); n.dropped++; return; }
  if(P.cad && channelBusyAt(n, t)){ n.backoff = t + .15 + rnd() * .6; n.cadHits++; return; }
  n.queue.shift();
  const t0 = t + rnd() * DT, tx = {id:++S.txid, node:n, type:q.type, payload:Object.assign({}, q.payload), bytes, t0, t1:t0 + dur, dur, rx:0, weak:0, col:0, hd:0};
  if(q.type === 'pos' && !q.payload.relay){ const c = coverXY(n.x, n.y), sg = (c === OPEN ? 2.5 : c === ROCK ? 3 : c === SPRUCE ? 6 : 4) * wxm('gnss'); tx.payload.t = t0; tx.payload.x = n.x + gauss() * sg; tx.payload.y = n.y + gauss() * sg; n.last = {x:n.x, y:n.y, t:t0}; }
  if(q.type === 'hpos' && !q.payload.relay){ tx.payload.x = n.x; tx.payload.y = n.y; tx.payload.cov = n.has4g; n.last = {x:n.x, y:n.y, t:t0}; }
  n.cur = tx; n.air.push([t0, dur]); S.active.push(tx); S.recent.push(tx); S.hist.push([t0, tx.t1]);
  if(q.payload.relay){ n.txN.relay++; n.relayed++; } else n.txN[q.type]++;
}
const anyNoCov = () => hunters().some(h => !h.has4g);
function knowUpd(h, d, p, via){ const k = h.know[d]; if(!k || p.t > k.t) h.know[d] = {t:p.t, via, x:p.x, y:p.y}; }
function finish(tx){
  if(tx.type === 'xpos'){ S.stats.xpos.sent++; return; }
  const st = S.stats[tx.type]; st.sent++;
  const ovl = S.recent.filter(o => o !== tx && o.t0 < tx.t1 && o.t1 > tx.t0);
  for(const r of radios()){ if(r === tx.node) continue;
    const rssi = rssiAt(tx.node, r, tx.t0, tx.id); if(rssi < sens()){ tx.weak++; continue; }
    const ph = isPh(r); let hd = false, col = false, extHit = false, xHit = false;
    for(const o of ovl){
      if(o.node === r){ hd = true; break; }
      const ri = rssiAt(o.node, r, o.t0, o.id); if(ri > sens() - 3 && rssi - ri < 6){ col = true; if(o.type === 'xpos') xHit = true; } }
    if(!hd && !col && S.ext.length){ const dur = tx.t1 - tx.t0; for(const e of S.ext){ if(e.rssi < sens() - 3) continue; const er = e.rssi + (rnd() * 6 - 3); if(rssi - er < 6 && rnd() < 1 - Math.exp(-e.rate * (dur + .6))){ col = true; extHit = true; break; } } }
    if(hd){ tx.hd++; if(ph){ st.hd++; S.stats.rxHd++; } continue; }
    if(col){ tx.col++; if(ph){ st.col++; S.stats.rxCol++; if(extHit) S.stats.rxExt++; if(xHit) S.stats.rxX++; } continue; }
    if(rnd() * 100 < P.bg){ tx.weak++; if(ph) S.stats.rxBg++; continue; }
    tx.rx++; if(ph){ tx.rxPh = (tx.rxPh || 0) + 1; S.stats.rxOK++; } deliver(tx, r, rssi); }
  if(tx.rxPh > 0) st.heard++; else if(tx.type === 'pos' && !tx.payload.relay) S.stats.noHear++;
}
function deliver(tx, r, rssi){
  const p = tx.payload, t = tx.t1;
  if(!isPh(r)){ const key = tx.type === 'chat' ? 'c' + p.mid + ':' + p.part : tx.type === 'sos' ? 's' + p.h + ':' + p.seq : tx.type === 'hpos' ? 'h' + p.h + ':' + p.seq : 'd' + p.d + ':' + p.seq; if(r.seen.has(key)){ r.cancel.add(key); return; } r.seen.set(key, t); maybeRelay(r, tx, key, rssi); return; }
  if(tx.type === 'sos'){ const key = 's' + p.h + ':' + p.seq; if(r.seen.has(key)){ r.cancel.add(key); return; } r.seen.set(key, t); sosGot(r, p.relay ? 'LoRa (relä)' : 'LoRa'); if(r.has4g) sosCloud(); maybeRelay(r, tx, key, rssi); return; }
  if(tx.type === 'chat'){
    const key = 'c' + p.mid + ':' + p.part; if(r.seen.has(key)){ r.cancel.add(key); return; } r.seen.set(key, t);
    const m = S.msgs[p.mid]; r.parts = r.parts || {}; const set = r.parts[p.mid] || (r.parts[p.mid] = new Set()); set.add(p.part);
    if(set.size >= p.parts && !r.chatLog.has(p.mid)){ addChat(r, m, 'LoRa'); if(r.has4g && !m.cloud){ m.cloud = true; S.ev.push({t:S.t + .8 + rnd() * 2, fn:() => hunters().forEach(h => { if(h.has4g) addChat(h, m, 'moln'); })}); } }
    maybeRelay(r, tx, key, rssi); return; }
  if(tx.type === 'hpos'){ const key = 'h' + p.h + ':' + p.seq; if(r.seen.has(key)){ r.cancel.add(key); return; } r.seen.set(key, t); maybeRelay(r, tx, key, rssi); return; }
  const key = 'd' + p.d + ':' + p.seq;
  if(r.seen.has(key)){ r.cancel.add(key); return; } r.seen.set(key, t);
  knowUpd(r, p.d, p, p.relay ? 'relä' : 'direkt');
  if(r.has4g) S.ev.push({t:S.t + 1.5 + rnd() * 2.5, fn:() => { const c = S.cloud[p.d]; if(!c || p.t > c.t) S.cloud[p.d] = {t:p.t, x:p.x, y:p.y}; hunters().forEach(h => { if(h.has4g) knowUpd(h, p.d, p, 'moln'); }); }});
  maybeRelay(r, tx, key, rssi);
}
function sameKey(a, b){ return a.d !== undefined ? (b.d === a.d && b.seq === a.seq) : a.h !== undefined ? (b.h === a.h && b.seq === a.seq) : (b.mid === a.mid && b.part === a.part); }
function maybeRelay(r, tx, key, rssi){
  const p = tx.payload, inf = r.kind === 'rep' || r.kind === 'car', sos = tx.type === 'sos';
  // Undantag (ägaren 2026-12-18): repeatrar och bilar vidaresänder en hundposition som de hört direkt, ett hopp, trots hoppgränsen 0
  const repDog = inf && tx.type === 'pos' && !p.relay;
  if(p.hop <= 0 && !repDog) return;
  if(!sos && (!P.relay || (!inf && !anyNoCov()))) return;   // SOS vidaresänds alltid (D86)
  if(tx.type === 'hpos' && p.relay) return;   // D18: jägarposition vidaresänds bara om den togs emot direkt
  const strong = Math.min(1, Math.max(0, (rssi - sens()) / 45)), delay = inf ? .2 + rnd() * 2.0 : .25 + (1 - strong) * .4 + strong * 1.6 + rnd() * .35;
  S.ev.push({t:S.t + delay, fn:() => { if(r.cancel.has(key)) return; if(!inf && S.recent.some(o => o.node !== r && o.type === tx.type && o.payload.relay && sameKey(o.payload, p))) return; if(!sos && !inf && !anyNoCov()) return;
    enq(r, {prio:sos ? 10 : tx.type === 'pos' ? 7 : tx.type === 'hpos' ? 5 : 2, type:tx.type, maxAge:25, payload:Object.assign({}, p, {hop:Math.max(0, p.hop - 1), relay:true})}); }});
}

/* ---------- huvudsteg ---------- */
function step(){
  const t = S.t;
  for(const n of S.nodes){
    if(n.kind === 'dog'){ moveDog(n, t); n.odo += Math.hypot(n.x - n.ox, n.y - n.oy); n.ox = n.x; n.oy = n.y; const dh2 = Math.hypot(n.x - n.handler.x, n.y - n.handler.y); if(dh2 > n.maxH) n.maxH = dh2; }
    else if(n.kind === 'handler') moveHandler(n, t);
    else if(n.kind === 'post' && S.hunt && S.hunt.on) huntPost(n);
    if(isPh(n)){ const prev = n.has4g; n.has4g = has4gT(n, t);
      if(prev !== n.has4g){ addLog(n.name + (n.has4g ? ' fick 4G igen' : ' tappade 4G'), n.has4g ? '' : 'warn');
        if(n.has4g){ dogs().forEach(d => { const c = S.cloud[d.idx]; if(c) knowUpd(n, d.idx, c, 'moln'); }); for(const k in S.msgs){ if(S.msgs[k].cloud) addChat(n, S.msgs[k], 'moln'); } if(S.sos && S.sos.cloud) sosGot(n, 'moln'); } } }
    if(n.kind === 'dog') dogLogic(n, t); else if(isPh(n)) hunterLogic(n, t);
    if(((t * 2) | 0) % 20 === 0 && n.kind === 'dog'){ n.trail.push([n.x, n.y]); if(n.trail.length > 80) n.trail.shift(); }
  }
  huntStep(t);
  if(((t * 2) | 0) % 60 === 0) lawScan();
  if(t >= 120 && ((t * 2) | 0) % 10 === 0) sampleFresh();
  xdogs(t);
  if(S.ext.length && ((t * 2) | 0) % 20 === 0) extRates();
  for(let i = S.ev.length - 1; i >= 0; i--){ if(S.ev[i].t <= t + DT){ const e = S.ev[i]; S.ev.splice(i, 1); e.fn(); } }
  for(const n of S.nodes) tryStart(n, t);
  for(let i = S.active.length - 1; i >= 0; i--){ const tx = S.active[i]; if(tx.t1 <= t + DT){ S.active.splice(i, 1); finish(tx); } }
  if(S.recent.length > 400 || ((t * 2) | 0) % 40 === 0){ const lim = t - 20; S.recent = S.recent.filter(o => o.t1 > lim); }
  if(((t * 2) | 0) % 120 === 0){ S.hist = S.hist.filter(h => h[1] > t - 600); for(const h of S.R){ for(const [k, v] of h.seen) if(v < t - 300) h.seen.delete(k); if(h.cancel.size > 400) h.cancel.clear(); } }
  if(((t * 2) | 0) % 20 === 0) watch();
  if(t > 0 && ((t * 2) | 0) % 120 === 0) S.snaps.push({t, k:kpis().map(x => [x[1], x[0]])});   // mätvärdena varje minut, till loggfilen
  S.t += DT;
}

/* ---------- mätvärden ---------- */
function dogAges(d){ let best = Infinity, worst = 0, via = '–'; for(const h of hunters()){ const k = h.know[d.idx]; const a = k ? S.t - k.t : Infinity; if(a < best){ best = a; via = k.via; } if(a > worst) worst = a; } return {best, worst, via}; }
/* Anmärker i loggen när ingen jägare har en färsk position för en hund, och när den kommer tillbaka */
function watch(){
  for(const d of dogs()){ const a = dogAges(d);
    if(a.best > 120 && !S.lost[d.idx] && S.t > 150){ S.lost[d.idx] = true; addLog(d.name + ': ingen jägare har position, senaste är över 2 min gammal', 'bad'); }
    if(a.best < 60 && S.lost[d.idx]){ S.lost[d.idx] = false; addLog(d.name + ': position igen', ''); } }
}
/* Färgkod för andelar: grön 98 % eller mer, gul 50–98 %, röd under 50 % */
const qc = p => p >= 98 ? 'st-good' : p >= 50 ? 'st-warn' : 'st-bad';
/* Mätvärdena: [värde, förklaring, klass] */
function kpis(){
  const ds = dogs(), hs = hunters(), s = S.stats; let fresh = 0, freshW = 0;
  ds.forEach(d => { const a = dogAges(d); if(a.best < FRESH_S) fresh++; if(a.worst < FRESH_S) freshW++; });
  const busy = busyFrac(300) * 100, noCov = hs.filter(h => !h.has4g).length;
  const maxUse = Math.max(0, ...ds.map(d => airUsed(d, S.t) / 3600 * 100)), maxAll = Math.max(0, ...radios().map(d => airUsed(d, S.t) / 3600 * 100));
  let done = 0, tot2 = 0; for(const k in S.msgs){ const m = S.msgs[k]; if(S.t - m.ts > 120){ tot2++; const ok = hs.filter(h => m.got[h.id] !== undefined && m.got[h.id] - m.ts <= 120).length; done += ok / Math.max(1, hs.length); } }
  const late = hs.reduce((a, h) => a + h.chatLate, 0), heard = S.ext.filter(e => e.rssi >= sens() - 3);
  let sosK = '–'; const so = S.sos; if(so){ const others = hs.filter(h => h.id !== so.who); sosK = others.filter(h => so.got[h.id] !== undefined).length + ' / ' + others.length; }
  const pc = v => v.toFixed(1).replace('.', ',') + ' %', rx = Math.max(1, s.rxOK + s.rxCol + s.rxHd), lost = (s.rxCol + s.rxHd) / rx * 100;
  return [[pc(busy), 'Kanal upptagen, senaste 5 min, summa av alla sändare (ingen laglig gräns för totalen)', busy >= 10 ? 'st-warn' : ''],
    [freshW + ' / ' + ds.length, 'Hundar med position yngre än 90 s hos sämsta jägare (värsta fallet)', ds.length ? qc(freshW / ds.length * 100) : ''], [fresh + ' / ' + ds.length, 'Hundar med position yngre än 90 s hos bästa jägare', ds.length ? qc(fresh / ds.length * 100) : ''],
    [noCov + ' / ' + hs.length, 'Jägare utan 4G'], [pc(lost), 'Mottagningar förlorade, kollision eller sändande puck', qc(100 - lost)],
    [pc(maxUse), 'Högsta hundbudget, tak 6 %'], [pc(maxAll), 'Högsta sändartid per enhet senaste timmen, lagkrav 10 %', maxAll > 10 ? 'st-bad' : maxAll > 9 ? 'st-warn' : ''],
    [String(s.noHear), 'Hundpaket som ingen hörde', qc(100 - s.noHear / Math.max(1, s.pos.sent) * 100)], [tot2 ? Math.round(done / tot2 * 100) + ' %' : '–', 'Chat framme hos alla inom 2 min', tot2 ? qc(done / tot2 * 100) : ''], [String(late), 'Chat i fel ordning (äldre än ett redan mottaget)'],
    [String(s.replyFirst), 'Svar som kom före frågan'], [String(s.carTrips), 'Bilturer efter hund'],
    [P.teams ? heard.length + ' / ' + P.teams : '–', 'Andra lag inom 2 mil som hörs hos oss' + (P.teams ? ', belastning ca ' + pc(heard.reduce((a, e) => a + e.rate * .6, 0) * 100) + ', ' + pc(s.rxExt / Math.max(1, s.rxOK + s.rxCol + s.rxHd) * 100) + ' av mottagningarna förlorade på grund av dem' : '')],
    [String(S.R.filter(n => n.kind === 'rep' || (n.kind === 'car' && n.isRep)).reduce((a, n) => a + n.relayed, 0)), 'Paket reläade av repeatrar'], [sosK, 'SOS (D86): framme hos övriga jägare'],
    [String(s.xpass), 'Främmande hundar som passerat marken'], [pc(s.rxX / rx * 100), 'Mottagningar förlorade på grund av främmande hundar', qc(100 - s.rxX / rx * 100)]];
}
/* Lagkravet för rutan överst i panelen: klass (ok, warn, bad), rubrik och raderna i siffror */
function law(){
  const L = S.law, dropped = S.nodes.reduce((a, n) => a + n.dropped, 0); let erpMax = -99, erpWho = '';
  for(const n of txNodes()){ const e = erpDbm(n); if(e > erpMax){ erpMax = e; erpWho = n.name; } }
  const dutyBad = L.peak > LAW_DUTY + .001, erpBad = erpMax > LAW_ERP_DBM + .001, near = L.cur >= 9 || L.peak >= 9 || (P.guard !== false && dropped > 0);
  const other = P.teams ? Math.max((S.rH || 1 / 90 + 1 / 300) * toa(30), (S.rD || 1 / 25) * toa(24)) * 100 : null;
  return {cls:dutyBad || erpBad ? 'bad' : near ? 'warn' : 'ok', head:dutyBad ? 'Utanför lagens gräns: sändtiden över 10 % per timme' : erpBad ? 'Utanför lagens gräns: sändeffekten över 500 mW e.r.p.' : near ? 'Inom lagen, men nära gränsen' : 'Inom lagen',
    cur:L.cur, who:L.who, peak:L.peak, peakWho:L.peakWho, peakT:L.peakT, dutyBad, erpMax, erpBad, erpWho, guard:P.guard !== false, dropped, busy:busyFrac(300) * 100, other}; }
/* Flyttar ett pass (låses där), en jägare eller en repeater, som när man drar dem på Ulfs karta */
function moveNode(n, x, y){
  n.x = Math.min(SIZE - 40, Math.max(40, x)); n.y = Math.min(SIZE - 40, Math.max(40, y)); n.dragged = true; plCache.clear();
  if(n.kind === 'post'){ (P.pins = P.pins || {})[n.name] = {x:n.x, y:n.y}; n.pinned = true; n.walker = false; n.holdUntil = Infinity; if(S.hunt && S.hunt.stands) S.hunt.stands[n.id] = {x:n.x, y:n.y};
    if(n.car && n.car.owner === n){ n.car.x = Math.min(SIZE - 40, Math.max(40, n.x + Math.cos(n.car.ang || 0) * (n.car.off || 80))); n.car.y = Math.min(SIZE - 40, Math.max(40, n.y + Math.sin(n.car.ang || 0) * (n.car.off || 80))); } }
  if(n.kind === 'rep' && S.reps[n.ri]){ S.reps[n.ri].x = n.x; S.reps[n.ri].y = n.y; } }
function setArea(k, osm, keep){ const old = S.ov; S.area = k; S.ov = keep && old && old.length === NG * NG ? old : new Int8Array(NG * NG); buildTerrain(osm); computeCoverage(); plCache.clear(); reset(); }
function recalcCov(){ computeCoverage(); plCache.clear(); }
return {NG, CS, SIZE, DT, HOP_MAX, hopFor, G4_HOLD, has4gT, COVER, AREAS, BREEDS, WX, SATDIV, P, S, OPEN, SPRUCE, CLEAR, BOG, ROCK, MIXED, WATER, FRESH_S, ensureCfg, setArea, reset, step, recalcCov, covAt, inside,
  hunters, dogs, dogAges, airUsed, watch, kpis, addLog, law, qc, moveNode, sosStart, sosEnd, clearPl:() => plCache.clear(), wxm, wxa};
})();

/* ---------- Simulatorn i appen: plats, OpenStreetMap, karta och panel ---------- */
/* Förvalda platser (mitten av området). Allmänna skogs- och fjällområden, inte någons jaktmark. */
const SIM_PLACES = {skane:{lat:55.4335, lng:13.3035}, smaland:{lat:57.0535, lng:14.555}, jamtland:{lat:63.1, lng:13.62}, fjall:{lat:67.9035, lng:18.555}, dalar:{lat:67.2, lng:17.7}};
const SIM_KEY = 'jk.sim';   // {area, at:{område:[lat, lng]}} bara på enheten
const SIM_HALF = 1500;   // halva sidan i meter
const sim = {shown:false, running:true, speed:60, until:0, endHunt:false, tick:0, acc:0, last:0, lastDraw:0, lastUi:0, raf:0, mode:null, area:'smaland', at:{}, osmNote:'', osmErr:[], osmBusy:false, osmCache:{},
  layer:L.layerGroup(), mk:{}, stands:{}, trails:{}, ovCov:null, ovTer:null, showCov:true, showTer:false, built:false, gen:-1, satSig:''};
try { const v = JSON.parse(localStorage.getItem(SIM_KEY) || 'null'); if(v && simE.AREAS[v.area]) sim.area = v.area; if(v && v.at && typeof v.at === 'object') for(const k of Object.keys(simE.AREAS)){ const a = v.at[k]; if(Array.isArray(a) && a.length === 2 && isFinite(a[0]) && isFinite(a[1])) sim.at[k] = [+a[0], +a[1]]; } } catch(e){ /* ingen sparad plats */ }
function simSave(){ try { localStorage.setItem(SIM_KEY, JSON.stringify({area:sim.area, at:sim.at})); } catch(e){ /* lagringen är full eller avstängd */ } }
const simCenter = () => sim.at[sim.area] || [SIM_PLACES[sim.area].lat, SIM_PLACES[sim.area].lng];
/* Områdets nordvästra hörn och meter per grad öster ut */
function simGeo(){ const [lat, lng] = simCenter(), kx = 111320 * Math.cos(lat * Math.PI / 180); return {lat0:lat + SIM_HALF / 111320, lng0:lng - SIM_HALF / kx, kx}; }
function simLL(x, y){ const g = simGeo(); return [g.lat0 - y / 111320, g.lng0 + x / g.kx]; }
function simXY(ll){ const g = simGeo(); return {x:(ll.lng - g.lng0) * g.kx, y:(g.lat0 - ll.lat) * 111320}; }
const simBounds = () => L.latLngBounds([simLL(0, simE.SIZE), simLL(simE.SIZE, 0)]);
const simFit = () => map.fitBounds(simBounds(), {paddingTopLeft:[30, 30], paddingBottomRight:[70, bottomPad() + 30]});
const simAllowed = () => acctIsTester();

/* Marktypen från OpenStreetMap: skog (barr eller löv/bland), buskmark som hygge, myr, hed och berg, vatten. Glaciär och resten är öppen mark.
   Ytor ritas i ordning så att myr och vatten inne i en skog vinner. Sumpskog (wetland=swamp) räknas som skog. */
function simOsmClass(t){
  const E = simE;
  if(t.natural === 'water') return [5, E.WATER];
  if(t.natural === 'glacier') return [5, E.OPEN];
  if(t.natural === 'wetland') return t.wetland === 'swamp' ? null : [4, E.BOG];
  if(/^(bare_rock|scree|heath|fell)$/.test(t.natural || '')) return [3, E.ROCK];
  if(t.natural === 'scrub') return [2, E.CLEAR];
  if(t.landuse === 'forest' || t.natural === 'wood') return [1, /^(broadleaved|mixed)$/.test(t.leaf_type || '') ? E.MIXED : E.SPRUCE];
  return null;
}
/* Ringarna i en yta (way) eller multipolygon (relation, delar sätts ihop i ändarna), i områdets meter */
function simRings(el){
  const g = simGeo(), xy = p => [(p.lon - g.lng0) * g.kx, (g.lat0 - p.lat) * 111320], same = (a, b) => a.lat === b.lat && a.lon === b.lon;
  const ok = gm => Array.isArray(gm) ? gm.filter(p => p && isFinite(p.lat) && isFinite(p.lon)) : [];
  if(el.type === 'way'){ const gm = ok(el.geometry); return gm.length > 2 ? [gm.map(xy)] : []; }
  const segs = (el.members || []).filter(m => m.type === 'way').map(m => ok(m.geometry)).filter(s => s.length > 1), rings = [];
  while(segs.length){
    let r = segs.shift();
    for(let guard = 0; guard < 5000 && !same(r[0], r[r.length - 1]); guard++){
      const end = r[r.length - 1], i = segs.findIndex(s => same(s[0], end) || same(s[s.length - 1], end)); if(i < 0) break;
      let s = segs.splice(i, 1)[0]; if(!same(s[0], end)) s = s.slice().reverse(); r = r.concat(s.slice(1));
    }
    if(r.length > 2) rings.push(r.map(xy));
  }
  return rings;
}
/* Fyller rutorna vars mittpunkt ligger i ytan (jämn-udda-regeln, så hål i multipolygoner blir hål) */
function simFill(grid, rings, val){
  const NG = simE.NG, CS = simE.CS;
  for(let j = 0; j < NG; j++){
    const y = (j + .5) * CS, xs = [];
    for(const r of rings) for(let i = 0, k = r.length - 1; i < r.length; k = i++){ const [x1, y1] = r[k], [x2, y2] = r[i]; if((y1 > y) !== (y2 > y)) xs.push(x1 + (y - y1) / (y2 - y1) * (x2 - x1)); }
    xs.sort((a, b) => a - b);
    for(let q = 0; q + 1 < xs.length; q += 2){ const a = Math.max(0, Math.ceil(xs[q] / CS - .5)), b = Math.min(NG - 1, Math.floor(xs[q + 1] / CS - .5)); for(let i = a; i <= b; i++) grid[j * NG + i] = val; }
  }
}
/* Svaret från Overpass → marktyp per ruta, och hur många ytor som användes */
function simOsmGrid(d){
  const NG = simE.NG, grid = new Uint8Array(NG * NG).fill(simE.OPEN), els = [];
  for(const el of (d && d.elements) || []){ const c = simOsmClass(el.tags || {}); if(c) els.push([c, el]); }
  els.sort((a, b) => a[0][0] - b[0][0]);
  let n = 0; for(const [c, el] of els){ const rings = simRings(el); if(rings.length){ simFill(grid, rings, c[1]); n++; } }
  return {grid, n};
}
/* Overpass-servrar i tur och ordning: huvudservern först, sedan två speglar om den inte svarar */
const SIM_OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
/* Varför en Overpass-server inte gav något, i klartext för sidan och loggfilen */
function simOsmWhy(url, e){
  const host = url.split('/')[2], m = String((e && e.message) || e || '');
  const why = e && e.name === 'AbortError' ? 'svarade inte inom 25 s' : /^http \d+/.test(m) ? 'svarade med fel ' + m.slice(5)
    : e && e.name === 'SyntaxError' ? 'svaret var inte JSON (troligen en felsida)' : e && e.name === 'TypeError' ? 'gick inte att nå (nätverksfel eller spärr: ' + m + ')' : 'servern hann inte: ' + m;
  return host + ': ' + why.slice(0, 200);
}
function simOsmFetch(){
  const b = simBounds(), key = simCenter().map(v => v.toFixed(4)).join(',');
  const errs = sim.osmErr = [];   // felorsak per server, för sidan och loggfilen
  if(sim.osmCache[key]) return Promise.resolve(sim.osmCache[key]);
  const bb = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map(v => v.toFixed(5)).join(','), nat = '^(wood|wetland|bare_rock|scree|heath|fell|scrub|water|glacier)$';
  const q = `[out:json][timeout:25];(way["landuse"="forest"](${bb});relation["landuse"="forest"](${bb});way["natural"~"${nat}"](${bb});relation["natural"~"${nat}"](${bb}););out geom;`;
  // Varje server får 25 s. Svarar den inte, eller svarar med fel, frågas nästa.
  const ask = i => { const ac = typeof AbortController === 'function' ? new AbortController() : null, tm = ac ? setTimeout(() => ac.abort(), 25000) : 0;
    return fetch(SIM_OVERPASS[i] + '?data=' + encodeURIComponent(q), ac ? {signal:ac.signal} : {})
      .then(r => { if(!r.ok) throw new Error('http ' + r.status); return r.json(); })   // ett felsvar i HTML blir också fel här
      .then(d => { if(d && d.remark && !(d.elements || []).length) throw new Error(d.remark); return d; })   // servern hann inte
      .finally(() => clearTimeout(tm))
      .catch(e => { errs.push(simOsmWhy(SIM_OVERPASS[i], e)); if(i + 1 < SIM_OVERPASS.length) return ask(i + 1); throw e; }); };
  return ask(0).then(d => { const g = simOsmGrid(d); sim.osmCache[key] = g; return g; });
}
/* Bygger om modellen för vald plats: hämtar skogen och startar om. Påhittad skog om OpenStreetMap inte svarar. */
function simLoad(){
  const gen = (sim.loadGen = (sim.loadGen || 0) + 1);
  sim.osmBusy = true; sim.osmNote = 'Hämtar skog och mark från OpenStreetMap …';
  simE.S.masts = simE.AREAS[sim.area].masts.map(m => Object.assign({}, m)); simE.S.reps = []; simE.P.pins = {}; sim.pick = null;
  simE.setArea(sim.area, null); simRebuild();
  simOsmFetch().then(g => {
    if(gen !== sim.loadGen) return;
    simE.setArea(sim.area, g.grid);
    sim.osmNote = (g.n ? `Mark från OpenStreetMap (${g.n} ytor). Höjden är modellens påhittade.` : 'OpenStreetMap har ingen skog eller myr här, allt räknas som öppen mark. Höjden är modellens påhittade.') + (sim.osmErr.length ? ' Hämtad från en reservserver. ' + sim.osmErr.join('. ') + '.' : '');
  }).catch(() => { if(gen !== sim.loadGen) return; sim.osmNote = 'Skogen kunde inte hämtas från OpenStreetMap. Modellens påhittade skog används. Tryck Hämta igen för att försöka igen. ' + sim.osmErr.join('. ') + '.'; })
    .then(() => { if(gen !== sim.loadGen) return; sim.osmBusy = false; simRebuild(); simUi(); });
}

/* ---------- Kartan ---------- */
const simTxt = s => esc(String(s));
const simDogColor = i => `hsl(${(i * 47 + 200) % 360} 85% 45%)`;
const SIM_COVER_RGB = simE.COVER.map(c => c.c);
function simIcon(n){
  if(n.kind === 'dog'){ const no = n.idx + 1; return {cls:'pos-icon sim-dog', html:`<span class="pos-dot" style="background:${simDogColor(n.idx)}">🐕${no}</span><span class="pos-name">${simTxt(n.name)} · ${simTxt(simE.BREEDS[n.cfg.b].n)}</span>`, z:700}; }
  if(n.kind === 'car') return {cls:'sim-car' + (n.isRep ? ' rep' : ''), html:`<span>🚙</span>`, z:100, sz:22};
  if(n.kind === 'rep') return {cls:'sim-car rep', html:`<span>📡</span>`, z:100, sz:22};
  if(n.kind === 'xdog') return {cls:'pos-icon sim-xdog', html:`<span class="pos-dot" style="background:#e64980">?</span>`, z:650, sz:24};
  const handler = n.kind === 'handler', ini = handler ? 'H' + (n.dog ? n.dog.idx + 1 : '') : 'P' + n.name.replace('Pass ', '');
  // Passkyttarna står vid passens nålar (som har namnet), så de får bara en bokstav och nummer. Röd ring = utan 4G.
  return {cls:'pos-icon' + (n.has4g ? '' : ' sim-no4g'), html:`<span class="pos-dot" style="background:${handler ? '#1a73e8' : '#c2410c'}">${simTxt(ini)}</span>${handler ? `<span class="pos-name">${simTxt(n.name)}${n.has4g ? '' : ' · utan 4G'}</span>` : ''}`, z:600};
}
function simMarker(n){
  let m = sim.mk[n.id];
  if(n.kind === 'xdog' && !n.xa){ if(m){ sim.layer.removeLayer(m); delete sim.mk[n.id]; } return; }   // främmande hund utanför marken
  const ic = simIcon(n), sz = ic.sz || 32, sig = ic.cls + ic.html;
  if(!m){ m = L.marker(simLL(n.x, n.y), {icon:L.divIcon({className:ic.cls, html:ic.html, iconSize:[sz, sz], iconAnchor:[sz / 2, sz / 2]}), zIndexOffset:ic.z, keyboard:false, interactive:false}).addTo(sim.layer); sim.mk[n.id] = m; m._sig = sig; return; }
  m.setLatLng(simLL(n.x, n.y));
  if(m._sig !== sig){ m.setIcon(L.divIcon({className:ic.cls, html:ic.html, iconSize:[sz, sz], iconAnchor:[sz / 2, sz / 2]})); m._sig = sig; }
}
/* Passen ritas som appens nålar (typen Pass eller Jakttorn) */
function simStandIcon(tower, name){
  const t = typeById(tower ? 't-torn' : 't-pass') || (tower ? {color:'#b45309', icon:'tower'} : {color:'#c81e1e', icon:'crosshair'}), k = pinLook(), g = pinGeom(k);
  return L.divIcon({className:'pin-icon pin-' + k.style, html:pinSvg(t, k) + `<span class="pin-label">${simTxt(name)}</span>`, iconSize:[g.w, g.h], iconAnchor:[g.ax, g.ay]});
}
function simDrawStands(){
  const H = simE.S.hunt, st = H && H.on ? H.stands : {}, posts = simE.S.nodes.filter(n => n.kind === 'post');
  for(const p of posts){ const s = st[p.id];
    let m = sim.stands[p.id];
    if(!s){ if(m){ sim.layer.removeLayer(m); delete sim.stands[p.id]; } continue; }
    const sig = (p.tower ? 't' : 'p') + s.x.toFixed(0) + ',' + s.y.toFixed(0);
    if(!m){ m = L.marker(simLL(s.x, s.y), {icon:simStandIcon(p.tower, p.name), zIndexOffset:300, keyboard:false, interactive:false}).addTo(sim.layer); sim.stands[p.id] = m; }
    else if(m._sig !== sig) m.setLatLng(simLL(s.x, s.y));
    m._sig = sig;
  }
}
function simDrawHunt(){
  const H = simE.S.hunt, sig = H && H.on && H.c ? [H.n, H.c.x, H.c.y, H.rx, H.ry, H.dir].join(',') : '';
  if(sig === sim.satSig) return; sim.satSig = sig;
  if(sim.sat){ sim.layer.removeLayer(sim.sat); sim.sat = null; }
  if(!sig) return;
  const g = L.layerGroup();
  L.polygon([simLL(H.c.x - H.rx, H.c.y - H.ry), simLL(H.c.x + H.rx, H.c.y - H.ry), simLL(H.c.x + H.rx, H.c.y + H.ry), simLL(H.c.x - H.rx, H.c.y + H.ry)], {color:'#fff', weight:2, dashArray:'6 5', fill:false, interactive:false}).addTo(g);
  L.marker(simLL(H.c.x, H.c.y - H.ry), {icon:L.divIcon({className:'map-text sim-sat', html:`<span>Såt ${H.n}</span>`, iconSize:[0, 0]}), interactive:false, keyboard:false}).addTo(g);
  simE.S.nodes.filter(q => q.kind === 'handler' && q.start).forEach(q => L.polyline([simLL(q.start.x, q.start.y), simLL(q.end.x, q.end.y)], {color:'#fff', weight:1.5, opacity:.7, interactive:false}).addTo(g));
  sim.sat = g.addTo(sim.layer);
}
function simGridImage(px){
  const NG = simE.NG, c = document.createElement('canvas'); c.width = c.height = NG; const g = c.getContext('2d'), im = g.createImageData(NG, NG);
  for(let k = 0; k < NG * NG; k++){ const v = px(k); if(v){ im.data.set(v, k * 4); } }
  g.putImageData(im, 0, 0); return c.toDataURL();
}
function simDrawOverlays(){
  if(sim.ovCov){ sim.layer.removeLayer(sim.ovCov); sim.ovCov = null; }
  if(sim.ovTer){ sim.layer.removeLayer(sim.ovTer); sim.ovTer = null; }
  const S = simE.S; if(!S.rsrp) return;
  if(sim.showTer) sim.ovTer = L.imageOverlay(simGridImage(k => [...SIM_COVER_RGB[S.cg[k]], 150]), simBounds(), {interactive:false, className:'sim-pix'}).addTo(sim.layer);
  if(sim.showCov) sim.ovCov = L.imageOverlay(simGridImage(k => { const v = simE.covAt(k); return v === 0 ? [10, 16, 40, 105] : v === 1 ? [255, 200, 40, 60] : null; }), simBounds(), {interactive:false, className:'sim-pix'}).addTo(sim.layer);
}
/* Ritar om allt efter ny plats eller omstart */
function simRebuild(){
  sim.layer.clearLayers(); sim.mk = {}; sim.stands = {}; sim.trails = {}; sim.sat = null; sim.satSig = ''; sim.ovCov = sim.ovTer = null;
  const S = simE.S;
  L.rectangle(simBounds(), {color:'#e8590c', weight:2, fill:false, interactive:false}).addTo(sim.layer);
  simDrawOverlays();
  S.masts.forEach(m => L.marker(simLL(m.x, m.y), {icon:L.divIcon({className:'sim-car mast', html:'<span>🗼</span>', iconSize:[24, 24], iconAnchor:[12, 12]}), interactive:false, keyboard:false}).addTo(sim.layer));
  sim.gen = S.gen; simDraw();
}
function simDraw(){
  const S = simE.S; if(sim.gen !== S.gen){ simRebuild(); return; }
  simDrawHunt(); simDrawStands();
  for(const d of simE.dogs()){ const pts = d.trail.map(p => simLL(p[0], p[1])); pts.push(simLL(d.x, d.y));
    if(!sim.trails[d.id]) sim.trails[d.id] = L.polyline(pts, {color:simDogColor(d.idx), weight:2.5, opacity:.75, interactive:false}).addTo(sim.layer); else sim.trails[d.id].setLatLngs(pts); }
  for(const n of S.nodes) simMarker(n);
}

/* ---------- Panelen ---------- */
const simPct = v => v + ' %';
/* Reglagen: [nyckel, etikett, typ (r reglage, c kryssruta, s val, n tal), min, max, steg, format, startar om] */
const SIM_GROUPS = [
  ['Marken', [['relief', 'Reliefhöjd (höjdskillnader i marken)', 'r', 20, 300, 10, simPct, 1, 'ter'], ['feat', 'Detaljstorlek (hur stora kullar och dalar är)', 'r', 30, 300, 10, simPct, 1, 'ter'],
    ['valDepth', 'Dalarnas djup', 'r', 100, 900, 50, v => v + ' m', 1, 'ter', 'dalar'], ['valW', 'Dalarnas bredd', 'r', 3, 20, 1, simPct, 1, 'ter', 'dalar'], ['valBr', 'Förgrening, sidodalar', 'r', 0, 100, 10, simPct, 1, 'ter', 'dalar']], 'ter'],
  ['Hundarna', [['dogs', 'Hundar', 'r', 1, 15, 1, null, 1]], 'dogs'],
  ['Jaktlaget och jakten', [['hunt', 'Gå en jakt med såtar (av = fri rörelse)', 'c', 0, 0, 0, null, 1],
    ['satDiv', 'Indelning av marken i såtar', 's', [['0', 'Små såtar som flyttar sig'], ['1', '1: hela marken'], ['2ns', '2: norr och söder'], ['2ew', '2: väst och öst'], ['3ew', '3: väst, mitten och öst'], ['3ns', '3: norr, mitten och söder'], ['4', '4: fyra kvadranter']], 0, 0, null, 1],
    ['satOv', 'Överlapp mellan såtar', 'r', 0, 50, 5, simPct, 1], ['sat', 'Antal såtar som går', 'r', 1, 10, 1, null, 1], ['drev', 'Drevets längd per såt', 'r', 15, 360, 15, v => v + ' min', 1],
    ['corner', 'Såt i hörn av marken (små såtar)', 'r', 0, 100, 10, simPct, 1], ['satR', 'Såtens halva sida (små såtar)', 'r', 100, 700, 25, v => v + ' m', 1],
    ['hun', 'Passkyttar (varje hund har en egen förare)', 'r', 0, 70, 1, null, 1], ['postWalk', 'Passkyttar som går till fots (övriga kör bil)', 'r', 0, 100, 10, simPct, 1],
    ['tower', 'Andel pass i torn', 'r', 0, 100, 10, simPct, 1], ['towerH', 'Tornets höjd, antenn', 'r', 3, 8, .5, v => v + ' m', 1],
    ['carKm', 'Föraren tar bilen när hunden är längre bort än', 'r', 2, 10, .5, v => v + ' km'], ['detour', 'Omväg på vägen (1 = rak linje)', 'r', 1, 3, .1, v => '×' + v],
    ['carpool', 'Passkyttar som samåker två och två', 'r', 0, 100, 10, simPct, 1], ['carRepPct', 'Hundförarbilar med LoRa-repeater', 'r', 0, 100, 10, simPct, 1],
    ['postRepPct', 'Passbilar med repeater', 'r', 0, 100, 5, simPct, 1], ['carGain', 'Bilantenn, förstärkning', 'r', 0, 9, 1, v => v + ' dBi'], ['repGain', 'Flaggstångsantenn, förstärkning', 'r', 0, 9, 1, v => v + ' dBi'],
    ['chat', 'Chat, ett meddelande per jägare var', 'r', 60, 900, 30, v => v + ' s']], 'hunt'],
  ['Omgivningen: väder, mobilnät och andra lag', [['wx', 'Väder', 's', [['torr', 'Torrt'], ['regn', 'Regn'], ['sno', 'Snö'], ['tina', 'Tö och blötsnö']], 0, 0, null], ['wxk', 'Hur kraftigt', 'r', 0, 100, 10, simPct],
    ['thr', '4G-tröskel (RSRP), dBm', 'r', -125, -95, 1, null], ['teams', 'Andra aktiva lag inom 2 mil', 'r', 0, 40, 1, null, 1], ['teamMem', 'Deltagare per lag, medel', 'r', 1, 30, 1, null, 1],
    ['teamDogs', 'Lösa hundar per lag, medel', 'r', 0, 10, 1, null, 1], ['xdog', 'Främmande hundar som passerar marken (grannlag och okända), per timme', 'r', 0, 20, 1, v => v + ' / h', 1],
    ['bg', 'Annan trafik på bandet, andel förlorat', 'r', 0, 15, 1, simPct]], 'env'],
  ['Teknik: radio och protokoll', [['prof', 'Radioprofil', 's', [['R', 'R (SF10), standard'], ['T', 'T (SF9)']], 0, 0, null, 1], ['tx', 'Sändeffekt, dBm', 'r', 10, 22, 1, null],
    ['dg', 'Hundens antennvinst, dBi', 'r', -10, 0, 1, null], ['hop', 'Högsta hopp (tak), hund 0, jägare 1, chatt 4', 'r', 0, 4, 1, null], ['relay', 'Vidaresänd bara när någon saknar 4G (D41)', 'c', 0, 0, 0, null],
    ['guard', 'Budgetvakt på (stoppar sändning vid gränsen). Av = testa utan skydd och se om lagen bryts', 'c', 0, 0, 0, null],
    ['cad', 'Lyssna före sändning (CAD), på som standard i v1 (Q27, ej bekräftat på RAK4631)', 'c', 0, 0, 0, null], ['seed', 'Slumptal (seed)', 'n', 1, 99999, 1, null, 1]], 'tech']];
const SIM_CTL = Object.fromEntries(SIM_GROUPS.flatMap(g => g[1]).map(c => [c[0], c]));
function simCtlHtml(c){
  const [k, l, t, min, max, st, f] = c, v = simE.P[k], id = 'sim-' + k;
  if(c[9] && c[9] !== sim.area) return '';
  if(t === 'c') return `<label class="sim-check"><input type="checkbox" id="${id}" data-sk="${k}"${v ? ' checked' : ''}> ${simTxt(l)}</label>`;
  if(t === 's') return `<label class="sim-row" for="${id}"><span>${simTxt(l)}</span><select id="${id}" data-sk="${k}">${min.map(o => `<option value="${simTxt(o[0])}"${String(v) === o[0] ? ' selected' : ''}>${simTxt(o[1])}</option>`).join('')}</select></label>`;
  if(t === 'n') return `<label class="sim-row" for="${id}"><span>${simTxt(l)}</span><input type="number" id="${id}" data-sk="${k}" min="${min}" max="${max}" step="${st}" value="${v}"></label>`;
  return `<label class="sim-row" for="${id}"><span>${simTxt(l)} <output id="${id}-o">${simTxt(f ? f(v) : v)}</output></span><input type="range" id="${id}" data-sk="${k}" min="${min}" max="${max}" step="${st}" value="${v}"></label>`;
}
function simDogCfgHtml(){
  const E = simE; E.ensureCfg();
  return `<table class="sim-tbl"><thead><tr><th>Hund</th><th>Ras</th><th>Fart</th><th>Halsband, höjd</th></tr></thead><tbody>${E.P.dogCfg.slice(0, E.P.dogs).map((c, i) =>
    `<tr><td>Hund ${i + 1}</td><td><select data-dog="${i}" data-dk="b" aria-label="Ras hund ${i + 1}">${Object.keys(E.BREEDS).map(k => `<option value="${k}"${k === c.b ? ' selected' : ''}>${E.BREEDS[k].n}</option>`).join('')}</select></td>` +
    `<td><input type="number" data-dog="${i}" data-dk="sp" min="0.5" max="1.5" step="0.1" value="${c.sp}" aria-label="Fart hund ${i + 1}"> ×</td><td><input type="number" data-dog="${i}" data-dk="h" min="0.1" max="1" step="0.05" value="${c.h}" aria-label="Halsbandets höjd hund ${i + 1}"> m</td></tr>`).join('')}</tbody></table>`;
}
function simPaneHtml(){
  if(!simAllowed()) return '<p class="note">Jaktsimulatorn finns bara för appens ägare och testare.</p>';
  const A = simE.AREAS;
  return `<p class="note" style="margin-top:0">Simulerar en jakt på ett område om 3 × 3 km med hundpejlens LoRa-protokoll. Den testar logik och belastning, inte verklig räckvidd. Modell: Ulfs jaktsimulator, version 17 december kl. 22.22 (beslut D1–D89).</p>
  <div class="sim-places" role="group" aria-label="Plats">${Object.keys(A).map(k => `<button type="button" class="btn sim-place" data-sim="area" data-a="${k}" aria-pressed="${k === sim.area}"><b>${simTxt(A[k].label)}</b><span>${simTxt(A[k].sub)}</span></button>`).join('')}</div>
  <p class="note" id="simOsm"></p>
  <div class="sim-bar">
    <button type="button" class="btn primary" data-sim="play" id="simPlay"></button>
    <select id="simSpeed" aria-label="Hastighet">${[10, 60, 200, 600, 0].map(v => `<option value="${v}"${v === sim.speed ? ' selected' : ''}>${v ? v + '×' : 'Så fort det går'}</option>`).join('')}</select>
    <select id="simDur" aria-label="Hur länge">${SIM_DUR.map(h => `<option value="${h}"${(h < 0 ? sim.endHunt : !sim.endHunt && h * 3600 === sim.until) ? ' selected' : ''}>${h < 0 ? 'Stanna när jakten är slut' : h ? 'Stanna vid ' + h + ' h' : 'Utan slut'}</option>`).join('')}</select>
    <button type="button" class="btn" data-sim="log">Spara logg</button>
    <button type="button" class="btn" data-sim="reset">Starta om</button>
    <button type="button" class="btn" data-sim="fit">Visa området</button>
    <span class="sim-clock" id="simClock"></span>
  </div>
  <p class="note" id="simRunNote"></p>
  <div class="sim-bar">
    <button type="button" class="btn" data-sim="mode" data-m="move" aria-pressed="false">Flytta området</button>
    <button type="button" class="btn" data-sim="mode" data-m="mast" aria-pressed="false">Ny mast</button>
    <button type="button" class="btn" data-sim="mode" data-m="rep" aria-pressed="false">Ny repeater (8 m)</button>
    <button type="button" class="btn" data-sim="mode" data-m="pin" aria-pressed="false">Flytta pass, jägare och repeatrar</button>
    <button type="button" class="btn" data-sim="pins" title="Släpp alla pass fria så att simulatorn placerar dem igen">Släpp pass</button>
    <button type="button" class="btn" data-sim="osm">Hämta igen</button>
  </div>
  <p class="note" id="simModeNote" hidden></p>
  <label class="sim-check"><input type="checkbox" data-sim="cov" id="simShowCov"${sim.showCov ? ' checked' : ''}> Visa 4G-täckning (mörkt = ingen, gult = marginell)</label>
  <label class="sim-check"><input type="checkbox" data-sim="ter" id="simShowTer"${sim.showTer ? ' checked' : ''}> Visa marktypen som modellen räknar med</label>
  <p class="note" id="simTerLegend"></p>
  <h3 class="sec">Lagkrav och mätvärden</h3><div class="sim-law" id="simLaw" role="status" aria-live="polite"></div>
  <p class="note">Färgkod: <span class="st-good">grön 98 % eller mer</span>, <span class="st-warn">gul 50–98 %</span>, <span class="st-bad">röd under 50 %</span>. Färsk position = yngre än 90 s, mätt över hela körningen (första 2 minuterna räknas inte).</p>
  <div class="sim-kpis" id="simKpi"></div>
  <p class="note" id="simHunt"></p>
  <h3 class="sec">Hundar</h3><div class="sim-scroll" id="simDogs"></div>
  <h3 class="sec">Jägare</h3><div class="sim-scroll sim-tall" id="simHun"></div>
  <h3 class="sec">SOS (D86, D87)</h3>
  <div class="sim-bar"><select id="simSosWho" aria-label="Vem utlöser SOS"></select><button type="button" class="btn sos-btn" data-sim="sos">Utlös SOS</button><button type="button" class="btn" data-sim="sett">Sett</button></div>
  <p class="note" id="simSos"></p>
  ${SIM_GROUPS.map(g => `<details class="sim-grp" data-g="${g[2]}"><summary>${simTxt(g[0])}</summary>${g[2] === 'dogs' ? simCtlHtml(g[1][0]) + `<div class="sim-scroll" id="simDogCfg">${simDogCfgHtml()}</div>` : g[1].map(simCtlHtml).join('')}${g[2] === 'env' ? '<p class="note" id="simWx"></p><div id="simMasts"></div>' : ''}${g[2] === 'ter' ? '<p class="note" id="simTerr"></p>' : ''}${g[2] === 'hunt' ? '<div class="sim-scroll" id="simReps"></div>' : ''}</details>`).join('')}
  <details class="sim-grp"><summary>Chat</summary><div class="sim-log" id="simChat"></div></details>
  <details class="sim-grp" open><summary>Logg</summary><div class="sim-log" id="simLog"></div></details>
  <details class="sim-grp"><summary>Vad modellen gör och inte gör</summary><ul class="note">
    <li>Marktypen inne i området kommer från OpenStreetMap. Hyggen finns sällan där och räknas då som skog. Vatten dämpar inte, och pass och förare placeras på land. Höjden är påhittad, så räckvidden bakom berg stämmer inte med platsen. Utanför området är allt påhittat. Svarar inte OpenStreetMap används Ulfs påhittade mark med sjöar och vattendrag.</li>
    <li>Radio: fri rymd eller tvåstrålemodell, en knivegg för höjden, dämpning per meter skog och slumpmässig fädning. Mottagarkänslighet −132 dBm i R och −129 dBm i T.</li>
    <li>Kollision: ett paket tappas om ett annat med mindre än 6 dB lägre styrka överlappar hos mottagaren, eller om mottagaren själv sänder.</li>
    <li>Protokoll: rörelsestyrd sändning och golv, stilla hund, budgetvakt (kan stängas av), vidaresändning, prioritet (D81), chat i högst 6 delar (D82, D88), SOS var 30 s (D86, D87), CAD och molnet med 2 s fördröjning för telefoner med 4G.</li>
    <li>Lagkravet räknas per sändare: högst 10 % sändtid per timme och 500 mW e.r.p. i 869,40–869,65 MHz (PTSFS 2025:1, 146 §). Att gränsen gäller per sändare följer gängse praxis, ej bekräftat av jurist eller PTS.</li>
    <li>Främmande hundar (grannlag och okända) korsar marken då och då med annan jakt-id (D22). De tar sändtid och ger kollisioner men läses och vidaresänds inte.</li>
    <li>Inte med: samlingspaket, kommandopaket, kvittens och STOP, hundens mottagning, riktiga vägar och jägarnas verkliga rörelser. Reläerna vet alltid om någon saknar 4G, vilket gör siffrorna något för goda.</li>
  </ul></details>`;
}
function simRenderPane(){ const p = $('#paneSim'); if(!p) return; p.innerHTML = simPaneHtml(); sim.built = simAllowed(); simModeSync(); simUi(); }
function simModeSync(){
  $$('#paneSim [data-sim="mode"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.m === sim.mode)));
  const n = $('#simModeNote'); if(n){ n.hidden = !sim.mode; n.textContent = sim.mode === 'move' ? 'Tryck på kartan där området ska ligga.' : sim.mode === 'mast' ? 'Tryck på kartan där masten ska stå (40 m).' : sim.mode === 'rep' ? 'Tryck på kartan där repeatern ska stå.'
    : sim.mode === 'pin' ? (sim.pick ? `Tryck där ${sim.pick.name} ska stå. Ett pass låses där tills du trycker Släpp pass.` : 'Tryck nära passet, jägaren eller repeatern som ska flyttas.') : ''; }
}
const simFmtTime = t => [t / 3600, t % 3600 / 60, t % 60].map(v => String(Math.floor(v)).padStart(2, '0')).join(':');
const simFmtAge = a => a === Infinity ? '–' : a < 120 ? Math.round(a) + ' s' : Math.round(a / 60) + ' min';
const simKm = v => (v / 1000).toFixed(1).replace('.', ',') + ' km';
/* Uppdaterar det som ändras medan simuleringen går (en gång i sekunden) */
function simUi(){
  if(!sim.shown) return;
  if(!simAllowed()){ simNavSync(); return; }
  if(!sim.built){ simRenderPane(); return; }
  const E = simE, S = E.S, set = (id, h) => { const el = $('#' + id); if(el) el.innerHTML = h; };
  set('simClock', `Simulerad tid ${simFmtTime(S.t)}`);
  const pl = $('#simPlay'); if(pl) pl.textContent = sim.running ? 'Stopp' : 'Start';
  set('simRunNote', simTxt(sim.running ? `Går${sim.endHunt ? ' tills jakten är slut' : sim.until ? ' till ' + simFmtTime(sim.until) : ''}, även när du är på andra sidor i appen. Appen måste vara öppen: Android pausar den när skärmen släcks eller appen läggs undan.`
    : simReached() ? `Klar vid ${simFmtTime(S.t)}. Tryck Spara logg för att spara körningen som fil.` : 'Stoppad. Tryck Start för att fortsätta.'));
  set('simOsm', simTxt(sim.osmNote));
  set('simTerLegend', sim.showTer ? E.COVER.map((c, i) => `<span class="sim-sw" style="background:rgb(${c.c.join(',')})"></span>${simTxt(c.n)} ${Math.round(S.cover[i] * 100)} %`).join(' · ') : '');
  { const w = E.law(), f1 = v => v.toFixed(1).replace('.', ','), box = $('#simLaw');
    if(box){ box.className = 'sim-law ' + w.cls;
      box.innerHTML = `<b class="big">${simTxt(w.head)}</b>` +
        `<div>Sändtid, högsta sändare senaste timmen: <b>${f1(w.cur)} %</b>${w.who ? ' (' + simTxt(w.who) + ')' : ''}. Gräns: <b>10 %</b> per sändare och timme.</div>` +
        `<div>Högsta under hela körningen: <b class="${w.dutyBad ? 'st-bad' : ''}">${f1(w.peak)} %</b>${w.peakWho ? ' (' + simTxt(w.peakWho) + ' kl. ' + simFmtTime(w.peakT) + ')' : ''}. ${w.dutyBad ? 'Gränsen har passerats.' : 'Gränsen har inte passerats.'}</div>` +
        `<div>Sändeffekt, högsta: <b class="${w.erpBad ? 'st-bad' : ''}">${f1(w.erpMax)} dBm e.r.p. (${Math.round(Math.pow(10, w.erpMax / 10))} mW)</b>${w.erpWho ? ' (' + simTxt(w.erpWho) + ')' : ''}. Gräns: 500 mW (27 dBm). Förutsätter att inställd effekt är effekt vid antennen.</div>` +
        `<div>Budgetvakt: <b>${w.guard ? 'på' : 'AV'}</b>. Paket den har stoppat: <b class="${w.dropped > 0 ? 'st-warn' : ''}">${w.dropped}</b>${w.guard && w.dropped > 0 ? '. Efterfrågan nådde gränsen, och gränsen håller bara tack vare vakten.' : '.'}</div>` +
        `<div>Kanalen totalt (alla sändare, även andra lag), senaste 5 min: <b>${f1(w.busy)} %</b>. Lagen sätter ingen gräns på summan, bara på varje sändare, men hög last ger kollisioner.</div>` +
        (w.other !== null ? `<div>Andra lag: varje sändare sänder ca ${f1(w.other)} % av tiden (egna meddelanden), ${w.other < 10 ? 'under' : 'över'} 10 %.</div>` : '') +
        `<div class="muted">Regel: 869,40–869,65 MHz, 500 mW e.r.p., sändtid högst 10 % per timme (PTSFS 2025:1, 146 §; ERC/REC 70-03). Hundarnas egen konstruktionsgräns är 6 % (D10).</div>`; } }
  set('simKpi', E.kpis().map(x => `<div class="sim-kpi"><b class="${x[2] || ''}">${simTxt(x[0])}</b><span>${simTxt(x[1])}</span></div>`).join(''));
  { const t = S.terr, fm = v => Math.round(v).toLocaleString('sv-SE');
    if(t) set('simTerr', simTxt(`I meter: 90 % av marken ligger inom ${fm(t.span)} m höjdskillnad (lägsta ${fm(t.hmin)} m, högsta ${fm(t.hmax)} m över havet). Vid 100 % relief är det normala för förvalet ${fm(t.bspan)} m. Typisk lutning ${t.slMean.toFixed(1).replace('.', ',')}°, och de brantaste 5 % är brantare än ${t.slHi.toFixed(0)}°. Ungefär ${t.wl >= 1000 ? (t.wl / 1000).toFixed(1).replace('.', ',') + ' km' : fm(t.wl) + ' m'} mellan kullarnas toppar i sidled.`
      + (S.area === 'dalar' ? ` Dalbotten ligger upp till ${fm(E.P.valDepth * 1.15)} m under kammarna, de flesta dalar ${fm(E.P.valDepth * .4)}–${fm(E.P.valDepth * .8)} m.` : '')
      + ` Vatten: ${Math.round(S.cover[E.WATER] * 100)} % av området${S.osm ? ', från OpenStreetMap' : (S.lakeList.length ? `, ${S.lakeList.length} påhittade sjöar` : '') + (S.riverCells ? ' och påhittade vattendrag' : '')}. Höjden är påhittad.`)); }
  const H = S.hunt;
  set('simHunt', simTxt(H && H.on ? (H.phase === 'klar' ? `Jaktpasset är slut efter ${H.n} såtar.` : `Såt ${H.n} av ${E.P.sat}, ${({transport:'uppställning', drev:'drev', samling:'samling'})[H.phase]}.`) : 'Fri rörelse utan såtar.'));
  const hs = E.hunters(), mode = {run:'springer', rest:'vilar', follow:'i koppel', stand:'står', search:'söker'};
  const share = (a, b) => b ? {cls:E.qc(a / b * 100), txt:Math.round(a / b * 100) + ' %'} : {cls:'', txt:'–'};
  set('simDogs', `<table class="sim-tbl"><thead><tr><th>Hund</th><th>Läge</th><th>Till närmsta jägare</th><th>Från föraren</th><th>Sträcka</th><th>Längst ut</th><th>Bästa ålder</th><th>Sämsta ålder</th><th>Färsk hos bästa</th><th>Färsk hos sämsta</th><th>Väg</th><th>Sända</th><th>Timbudget</th></tr></thead><tbody>${E.dogs().map(d => {
    const a = E.dogAges(d), near = hs.length ? Math.min(...hs.map(h => Math.hypot(h.x - d.x, h.y - d.y))) : 0, use = E.airUsed(d, S.t) / 36, fb = share(d.fb || 0, d.fs), fw = share(d.fw || 0, d.fs);
    return `<tr><td><span class="sim-sw" style="background:${simDogColor(d.idx)}"></span>${simTxt(d.name)} <span class="muted">${simTxt(E.BREEDS[d.cfg.b].n)}</span></td><td>${mode[d.mode] || simTxt(d.mode)}</td><td>${Math.round(near)} m</td><td>${Math.round(Math.hypot(d.handler.x - d.x, d.handler.y - d.y))} m</td><td>${simKm(d.odo)}</td><td>${simKm(d.maxH)}</td><td>${simFmtAge(a.best)}</td><td>${simFmtAge(a.worst)}</td><td class="${fb.cls}">${fb.txt}</td><td class="${fw.cls}">${fw.txt}</td><td>${simTxt(a.via)}</td><td>${d.txN.pos}</td><td class="${use > 5.5 ? 'st-warn' : ''}">${use.toFixed(1).replace('.', ',')} %</td></tr>`; }).join('')}</tbody></table>`);
  { const old = Object.values(S.msgs).filter(m => S.t - m.ts > 120).slice(-300);
    set('simHun', `<table class="sim-tbl"><thead><tr><th>Jägare</th><th>4G</th><th>Sända</th><th>Reläade</th><th>Timbudget</th><th>Chat mottagen</th><th>Chat fått</th><th>Hundposition färsk</th><th>I fel ordning</th></tr></thead><tbody>${hs.map(h => { const use = E.airUsed(h, S.t) / 36,
      cq = share(old.filter(m => h.chatLog.has(m.id)).length, old.length), fq = share(h.ff || 0, h.fs);
      return `<tr><td>${h.kind === 'handler' ? `<b>${simTxt(h.name)}</b>` : simTxt(h.name) + (h.tower ? ' (torn)' : '')}</td><td class="${h.has4g ? 'st-good' : 'st-bad'}">${h.has4g ? 'ja' : 'nej'}</td><td>${h.txN.hpos + h.txN.chat + h.txN.sos}</td><td>${h.relayed}</td><td>${use.toFixed(1).replace('.', ',')} %</td><td>${h.chatGot}</td><td class="${cq.cls}">${cq.txt}</td><td class="${fq.cls}">${fq.txt}</td><td class="${h.chatLate ? 'st-warn' : ''}">${h.chatLate}</td></tr>`; }).join('')}</tbody></table>`); }
  { const sel = $('#simSosWho'); if(sel && sel.options.length !== hs.length){ const cur = sel.value; sel.innerHTML = hs.map(h => `<option value="${h.id}">${simTxt(h.name)}</option>`).join(''); if([...sel.options].some(o => o.value === cur)) sel.value = cur; } }
  { const so = S.sos; let txt = 'Ingen SOS aktiv.';
    if(so){ const others = hs.filter(h => h.id !== so.who), got = others.filter(h => so.got[h.id] !== undefined), first = got.length ? Math.min(...got.map(h => so.got[h.id] - so.t0)) : null;
      txt = `${so.name}, SOS nr ${so.num}: ${so.off === null ? 'pågår, repeteras var 30 s' : 'avslutad med Sett efter ' + Math.round(so.off - so.t0) + ' s'}. Framme hos ${got.length} av ${others.length} övriga jägare${first !== null ? ', första efter ' + Math.round(first) + ' s' : ''}${so.cloud ? ', molnet har den.' : ', molnet har den inte ännu.'}`; }
    set('simSos', simTxt(txt)); }
  { const w = E.WX[E.P.wx], k = (E.P.wxk || 0) / 100, pc = b => Math.round(100 * (1 + (w.dog[b] - 1) * k)) + ' %';
    set('simWx', simTxt(`${w.t} Skogsdämpning ×${E.wxm('forest').toFixed(2).replace('.', ',')}, 4G −${E.wxa('cov').toFixed(1).replace('.', ',')} dB, tax går ${pc('tax')} av normal fart, stövare ${pc('stovare')}, jämthund ${pc('jamt')}.`)); }
  { const ms = $('#simMasts'); const sig = JSON.stringify(S.masts); if(ms && ms._sig !== sig){ ms._sig = sig;
    ms.innerHTML = S.masts.length ? S.masts.map((m, i) => `<div class="sim-mast"><span>Mast ${i + 1}: ${Math.round(m.h)} m hög${E.inside(m.x, m.y) ? ', i området' : ', utanför området'}</span><button type="button" class="btn" data-sim="mast-del" data-i="${i}">Ta bort</button></div>`).join('') : '<p class="note">Inga master. Hela området saknar 4G.</p>'; } }
  { const rr = S.R.filter(n => n.kind === 'car' || n.kind === 'rep'), cst = {idle:'parkerad', toCar:'föraren går till bilen', drive:'kör mot hunden', foot:'föraren går till fots', back:'går tillbaka till bilen', return:'kör tillbaka'};
    set('simReps', rr.length ? `<table class="sim-tbl"><thead><tr><th>Nod</th><th>Typ</th><th>Läge</th><th>Reläade</th><th>Timbudget</th><th></th></tr></thead><tbody>${rr.map(n => { const car = n.kind === 'car', off = car && !n.isRep, use = E.airUsed(n, S.t) / 36;
      return `<tr><td>${simTxt(n.name)}</td><td>${car ? 'bil' + (off ? ' (repeater av)' : '') : 'flaggstång 8 m'}</td><td>${car ? simTxt((n.owner.cs && cst[n.owner.cs]) || 'parkerad') : '–'}</td><td>${off ? '–' : n.relayed}</td><td>${off ? '–' : use.toFixed(1).replace('.', ',') + ' %'}</td><td>${car ? '' : `<button type="button" class="btn" data-sim="rep-del" data-i="${n.ri}">Ta bort</button>`}</td></tr>`; }).join('')}</tbody></table>` : '<p class="note">Inga bilar eller repeatrar.</p>'); }
  set('simChat', Object.values(S.msgs).sort((a, b) => b.id - a.id).slice(0, 25).map(m => { const all = hs.filter(h => m.got[h.id] !== undefined).length, in60 = hs.filter(h => m.got[h.id] !== undefined && m.got[h.id] - m.ts <= 60).length;
    return `<div><span class="muted">${simFmtTime(m.ts)}</span> <b>${simTxt(m.name)}</b>${m.replyTo ? ' <span class="muted">(svar)</span>' : ''}: ${simTxt(m.text)}<br><span class="muted">${m.chars} tecken${m.of > 1 ? `, del ${m.k} av ${m.of}` : ''}, framme hos ${all}/${hs.length}, inom 60 s hos ${in60}</span></div>`; }).join(''));
  set('simLog', S.log.slice(0, 45).map(l => `<div><b>${simFmtTime(l.t)}</b> <span class="${l.cls === 'bad' ? 'st-bad' : l.cls === 'warn' ? 'st-warn' : ''}">${simTxt(l.msg)}</span></div>`).join(''));
}
const SIM_DUR = [0, -1, 1, 2, 4, 6, 8, 12, 24];   // timmar simulerad tid, 0 = utan slut, -1 = när jakten är slut
/* Har testkörningen nått sitt slut: vald tid, eller att sista såten är klar (Stanna när jakten är slut) */
const simReached = () => { const S = simE.S; return !!((sim.until && S.t >= sim.until) || (sim.endHunt && S.hunt && S.hunt.on && S.hunt.phase === 'klar')); };
/* Simuleringen räknas här, tio gånger i sekunden, också när sidan inte är öppen (simTick).
   Vid "Så fort det går" (speed 0) räknas den i 40 ms åt gången, så att appen svarar mellan varven. */
function simTick(){
  const now = performance.now(), dt = Math.min(1, (now - sim.last) / 1000); sim.last = now;
  if(!sim.running || sim.osmBusy || !simE.S.hg || !simAllowed()) return;
  const done = simReached;
  if(done()){ simDone(); return; }
  if(!sim.speed){ while(performance.now() - now < 40){ for(let i = 0; i < 20 && !done(); i++) simE.step(); if(done()) break; } }
  else { sim.acc += sim.speed * dt / simE.DT; let n = Math.min(2400, Math.floor(sim.acc)); sim.acc -= n; if(sim.acc > 2400) sim.acc = 0; while(n-- > 0 && !done()) simE.step(); }
  if(done()) simDone();
}
function simDone(){
  sim.running = false;
  simE.addLog('Testkörningen klar vid ' + simFmtTime(simE.S.t), '');
  toast('Jaktsimulatorn är klar (' + simFmtTime(simE.S.t) + '). Spara loggen under Jaktsimulator.', 6000);
  simUi();
}
/* Loggfilen för en testkörning: inställningar, mätvärden varje minut, hela loggen och läget vid slutet */
function simLogFile(){
  const E = simE, S = E.S, P = E.P, A = E.AREAS[S.area], r1 = v => Math.round(v * 10) / 10;
  const params = Object.assign({}, P); delete params.pins;
  return {app:'Hayabusa Hunting, jaktsimulator', fil:1, skapad:new Date().toISOString(), modell:'Ulfs version 17 december 2026 kl. 22.22 (D1–D89)',
    omrade:A ? A.label : S.area, simuleradTid:simFmtTime(S.t), sekunder:S.t, stannaVid:sim.endHunt ? 'när jakten är slut' : sim.until || null, hastighet:sim.speed || 'så fort det går', marken:sim.osmNote, osmFel:sim.osmErr.slice(),
    installningar:params, master:S.masts.length, repeatrar:S.reps.length,
    // Var allt står, i meter i modellen (x österut och y söderut från områdets nordvästra hörn)
    platser:{omradetsMitt:simCenter().map(v => Math.round(v * 1e4) / 1e4), storlekM:E.SIZE, master:S.masts.map(m => ({x:Math.round(m.x), y:Math.round(m.y), hojdM:Math.round(m.h)})),
      repeatrar:S.reps.map(r => ({x:Math.round(r.x), y:Math.round(r.y)})), lastaPass:Object.entries(P.pins || {}).map(([n, q]) => ({namn:n, x:Math.round(q.x), y:Math.round(q.y)}))},
    lag:E.law(), matvarden:E.kpis().map(x => [x[1], x[0]]),
    hundar:E.dogs().map(d => { const a = E.dogAges(d); return {namn:d.name, ras:E.BREEDS[d.cfg.b].n, x:Math.round(d.x), y:Math.round(d.y), strackaKm:r1(d.odo / 1000), langstUtKm:r1(d.maxH / 1000), sanda:d.txN.pos, utanFix:d.fixDrops,
      basta:isFinite(a.best) ? Math.round(a.best) : null, samsta:isFinite(a.worst) ? Math.round(a.worst) : null, timbudgetPct:r1(E.airUsed(d, S.t) / 36), farskHosBasta:d.fs ? r1((d.fb || 0) / d.fs * 100) : null, farskHosSamsta:d.fs ? r1((d.fw || 0) / d.fs * 100) : null}; }),
    jagare:E.hunters().map(h => ({namn:h.name, roll:h.kind === 'handler' ? 'förare' : 'pass', torn:!!h.tower, x:Math.round(h.x), y:Math.round(h.y), g4:h.has4g, sanda:h.txN.hpos + h.txN.chat + h.txN.sos, relaade:h.relayed, timbudgetPct:r1(E.airUsed(h, S.t) / 36), chatMottagen:h.chatGot, chatFelOrdning:h.chatLate})),
    chatt:Object.values(S.msgs).map(m => ({t:Math.round(m.ts), fran:m.name, tecken:m.chars, del:m.of > 1 ? m.k + '/' + m.of : null, framme:Object.keys(m.got).length})),
    minutvis:S.snaps, logg:S.logAll.map(l => [Math.round(l.t), l.cls || '', l.msg]), loggAvkapad:S.logCut};
}
function simSaveLog(){
  const S = simE.S, d = new Date(), z = v => String(v).padStart(2, '0');
  const name = `jaktsimulator-${S.area}-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}.json`;
  download(name, JSON.stringify(simLogFile()), 'application/json');
}
/* Ritar kartan och panelen medan sidan Jaktsimulator är öppen */
function simFrame(now){
  if(!sim.shown){ sim.raf = 0; return; }
  if(now - sim.lastDraw > 200){ sim.lastDraw = now; simDraw(); }
  if(now - sim.lastUi > 1000){ sim.lastUi = now; simUi(); }
  sim.raf = requestAnimationFrame(simFrame);
}
/* Från showPane: sidan visas eller döljs. Simuleringen och lagret på kartan finns bara medan sidan är öppen. */
function simShow(on){
  const want = !!on && simAllowed(), was = sim.shown; sim.shown = want;
  if(want && !was){
    if(!simE.S.hg) simLoad(); else simRebuild();
    sim.layer.addTo(map); simFit();
    if(!sim.tick){ sim.last = performance.now(); sim.tick = setInterval(simTick, 100); }
    if(!sim.raf) sim.raf = requestAnimationFrame(simFrame);
  } else if(was && !want){ map.removeLayer(sim.layer); sim.mode = null; }
  if(on) simRenderPane();
}
/* Menyraden syns bara för appens ägare och testare. Loggar man ut medan sidan är öppen går appen till Jakt. */
function simNavSync(){
  const b = $('#tab-sim'), ok = simAllowed(); if(b) b.hidden = !ok;
  if(!ok && nav.tab === 'sim') setTab('jakt');
}
function simSetArea(k){ if(!simE.AREAS[k]) return; sim.area = k; simSave(); simRenderPane(); simLoad(); simFit(); }
map.on('click', e => {
  if(!sim.shown || !sim.mode) return;
  const S = simE.S;
  if(sim.mode === 'move'){ sim.at[sim.area] = [e.latlng.lat, e.latlng.lng]; sim.mode = null; simSave(); simModeSync(); simLoad(); simFit(); return; }
  const p = simXY(e.latlng);
  if(sim.mode === 'pin'){
    if(!sim.pick){ let b = null, bd = 200;
      S.nodes.filter(n => n.kind === 'handler' || n.kind === 'post' || n.kind === 'rep').forEach(n => { const d = Math.hypot(n.x - p.x, n.y - p.y) - (n.kind === 'post' ? 30 : 0); if(d < bd){ bd = d; b = n; } });
      if(!b){ toast('Inget pass, ingen jägare eller repeater nära där du tryckte.'); return; } sim.pick = b; simModeSync(); return; }
    if(!simE.inside(p.x, p.y)){ toast('Det måste vara inne i området.'); return; }
    simE.moveNode(sim.pick, p.x, p.y); sim.pick = null; simModeSync(); simDraw(); simUi(); return; }
  if(sim.mode === 'mast'){ S.masts.push({x:p.x, y:p.y, h:40}); simE.recalcCov(); simRebuild(); }
  else if(sim.mode === 'rep'){ if(!simE.inside(p.x, p.y)){ toast('Repeatern måste stå inne i området.'); return; } S.reps.push({x:Math.min(2950, Math.max(50, p.x)), y:Math.min(2950, Math.max(50, p.y))}); simE.reset(); simRebuild(); }
  simUi();
});
function simCtlChanged(el){
  const k = el.dataset.sk, c = SIM_CTL[k]; if(!c) return; const P = simE.P;
  let v = el.type === 'checkbox' ? el.checked : (c[2] === 'r' || c[2] === 'n') ? +el.value : el.value;
  if(c[2] === 'n' && !(v >= c[3] && v <= c[4])) return;
  P[k] = v; const o = $('#sim-' + k + '-o'); if(o) o.textContent = c[6] ? c[6](v) : v;
  if(c[8] === 'ter'){ simE.setArea(sim.area, simE.S.osm, true); simRebuild(); }   // ny höjd med samma mark, master och repeatrar
  else if(c[7]){ simE.reset(); if(k === 'dogs'){ const dc = $('#simDogCfg'); if(dc) dc.innerHTML = simDogCfgHtml(); } simRebuild(); }
  else if(k === 'thr' || k === 'wx' || k === 'wxk'){ simE.clearPl(); simDrawOverlays(); }
  else if(k === 'tx' || k === 'dg') simE.clearPl();
  simUi();
}
function simDogChanged(el){
  const P = simE.P, c = P.dogCfg[+el.dataset.dog]; if(!c) return; const k = el.dataset.dk;
  if(k === 'b'){ c.b = el.value; c.h = simE.BREEDS[c.b].ah; c.sp = 1; const dc = $('#simDogCfg'); if(dc) dc.innerHTML = simDogCfgHtml(); simE.reset(); simRebuild(); }
  else { const v = +el.value; if(!(v > 0 && v <= (k === 'sp' ? 1.5 : 1))) return; c[k] = v; const d = simE.dogs()[+el.dataset.dog]; if(d){ d.cfg = c; d.ah = c.h; } simE.clearPl(); }
  simUi();
}
{ const pane = $('#paneSim');
  // Medan ett reglage dras: siffran följer med, och det som inte kräver omstart ändras direkt. Omstart sker när det släpps.
  pane.addEventListener('input', e => { const t = e.target, c = SIM_CTL[t.dataset.sk]; if(!c || t.type !== 'range') return;
    const o = $('#sim-' + c[0] + '-o'); if(o) o.textContent = c[6] ? c[6](+t.value) : t.value; if(!c[7]) simCtlChanged(t); });
  pane.addEventListener('change', e => { const t = e.target;
    if(t.dataset.sk) simCtlChanged(t);
    else if(t.dataset.dog !== undefined) simDogChanged(t);
    else if(t.id === 'simSpeed'){ sim.speed = +t.value; sim.acc = 0; }
    else if(t.id === 'simDur'){ const v = +t.value; sim.endHunt = v < 0; sim.until = v > 0 ? v * 3600 : 0; }
    else if(t.dataset.sim === 'cov'){ sim.showCov = t.checked; simDrawOverlays(); }
    else if(t.dataset.sim === 'ter'){ sim.showTer = t.checked; simDrawOverlays(); simUi(); } });
  pane.addEventListener('click', e => { const b = e.target.closest('button[data-sim]'); if(!b || !simAllowed()) return; const S = simE.S, a = b.dataset.sim;
    if(a === 'area') simSetArea(b.dataset.a);
    else if(a === 'play'){ if(!sim.running && simReached()){ toast('Körningen har nått sitt slut. Välj en längre tid eller Starta om.'); return; } sim.running = !sim.running; sim.last = performance.now(); }
    else if(a === 'log') simSaveLog();
    else if(a === 'reset'){ simE.reset(); simRebuild(); sim.running = true; sim.acc = 0; sim.last = performance.now(); }
    else if(a === 'fit') simFit();
    else if(a === 'mode'){ sim.mode = sim.mode === b.dataset.m ? null : b.dataset.m; sim.pick = null; simModeSync(); if(sim.mode && !isDesktop()) setSheet('peek'); }
    else if(a === 'pins'){ simE.P.pins = {}; sim.pick = null; simE.reset(); simRebuild(); simModeSync(); }
    else if(a === 'osm'){ delete sim.osmCache[simCenter().map(v => v.toFixed(4)).join(',')]; simLoad(); }
    else if(a === 'sos'){ const n = simE.hunters().find(h => h.id === +($('#simSosWho') || {}).value); if(n) simE.sosStart(n); }
    else if(a === 'sett') simE.sosEnd();
    else if(a === 'mast-del'){ S.masts.splice(+b.dataset.i, 1); simE.recalcCov(); simRebuild(); }
    else if(a === 'rep-del'){ S.reps.splice(+b.dataset.i, 1); simE.reset(); simRebuild(); }
    simUi(); });
}
