/* ---------- Vind, kryss med avståndsringar och mätning ---------- */

/* Gemensamt: riktning och avstånd */
const DIR16 = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSV', 'SV', 'VSV', 'V', 'VNV', 'NV', 'NNV'];
const dirName = deg => DIR16[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
function bearingDeg(a, b){
  const r = Math.PI / 180, f1 = a.lat * r, f2 = b.lat * r, dl = (b.lng - a.lng) * r;
  const y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return (Math.atan2(y, x) / r + 360) % 360;
}
const metersPerPixel = (lat, z) => 40075016.686 * Math.cos(lat * Math.PI / 180) / Math.pow(2, z + 8);
const blocked = () => placing || drawing || (typeof cal !== 'undefined' && cal) || (typeof adj !== 'undefined' && adj);

/* ---------- Vindriktning ----------
   Vinden hämtas från Open-Meteo (gratis, utan nyckel). De blå pilarna rör sig med vinden över hela den synliga kartan
   och visar vart vittringen driver. (Ett gult område från min position fanns tidigare, men togs bort: pilarna räcker.) */
map.createPane('wind'); map.getPane('wind').style.zIndex = 450; map.getPane('wind').style.pointerEvents = 'none';
const wind = {data:null, fc:null, at:0, from:null, busy:false, canvas:null, raf:0, timer:null};
// Påslagen från början. Bara den som själv stängt av den (wind === false) har den avstängd.
const windOn = () => state.settings.wind !== false;
function windOrigin(){ return myPos ? L.latLng(myPos.lat, myPos.lng) : map.getCenter(); }
async function windFetch(force){
  if(!windOn() || wind.busy) return;
  const o = windOrigin();
  if(!force && wind.data && Date.now() - wind.at < 10 * 60000 && wind.from && distM(wind.from, o) < 3000) return;
  wind.busy = true; windChip();
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${o.lat.toFixed(3)}&longitude=${o.lng.toFixed(3)}&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=ms&timezone=auto`);
    if(!r.ok) throw new Error('http');
    const c = (await r.json()).current || {};
    if(typeof c.wind_direction_10m !== 'number' || typeof c.wind_speed_10m !== 'number') throw new Error('data');
    wind.data = {dir:c.wind_direction_10m, speed:c.wind_speed_10m, gust:typeof c.wind_gusts_10m === 'number' ? c.wind_gusts_10m : null, time:c.time || ''};
    wind.at = Date.now(); wind.from = o;
  } catch(e){ if(!wind.data) toast('Vinden kunde inte hämtas just nu.'); }
  wind.busy = false; windRender();
}
/* Vinden som pilarna visar: prognosens vind under Placera skyttar (wind.fc, se wx.js), annars vinden just nu. */
const windCur = () => wind.fc || wind.data;
const windShown = () => windOn() || !!wind.fc;
function windRender(){
  if(!windShown() || !windCur()){ windChip(); windAnim(false); renderWindNote(); return; }
  windChip(); windAnim(true); renderWindNote();
}
function windChip(){
  const el = $('#windChip'); if(!el) return;
  el.hidden = !windShown();
  if(!windShown()) return;
  const d = windCur(), f = wind.fc;
  el.innerHTML = d ? `<svg viewBox="0 0 24 24" style="transform:rotate(${(d.dir + 180) % 360}deg)" aria-hidden="true"><path d="M12 3l5 9h-3.5v9h-3v-9H7z" fill="currentColor"/></svg><span><b>${dirName(d.dir)}</b> ${fmtNum(d.speed)} m/s${d.gust != null ? ` <span class="muted">byar ${fmtNum(d.gust)}</span>` : ''}${f ? ` <span class="muted">prognos kl. ${String(f.h).padStart(2, '0')}</span>` : ''}</span>`
    : `<span>${wind.busy ? 'Hämtar vind …' : 'Ingen vinddata'}</span>`;
  el.title = !d ? '' : f ? `Prognos för jakten kl. ${String(f.h).padStart(2, '0')}: vind från ${dirName(d.dir)} (${Math.round(d.dir)}°).` : `Vind från ${dirName(d.dir)} (${Math.round(d.dir)}°). Tryck för att hämta igen.`;
}
const fmtNum = v => (Math.round(v * 10) / 10).toLocaleString('sv-SE');
function renderWindNote(){
  const n = $('#windNote'); if(!n) return;
  const d = wind.data;
  n.textContent = !windOn() ? 'Blå pilar som visar vart vinden blåser' : d ? `Vind från ${dirName(d.dir)}, ${fmtNum(d.speed)} m/s. Pilarna visar vart vinden blåser. Open-Meteo.` : 'Hämtar …';
  const c = $('#popWind'); if(c) c.checked = windOn();
}
function setWind(on){
  state.settings.wind = !!on; save();
  if(on){ windFetch(); clearInterval(wind.timer); wind.timer = setInterval(() => { if(!document.hidden) windFetch(); }, 10 * 60000); }
  else { clearInterval(wind.timer); }
  windRender();
}
/* Blå pilar som rör sig i vindens riktning över hela den synliga kartan, ritade på en canvas som följer kartan. */
function windAnim(on){
  if(!on){ cancelAnimationFrame(wind.raf); clearTimeout(wind.tmo); wind.raf = 0; wind.tmo = 0; if(wind.canvas) wind.canvas.hidden = true; return; }
  if(!wind.canvas){ wind.canvas = L.DomUtil.create('canvas', 'wind-arrows', map.getPane('wind')); }
  wind.canvas.hidden = false;
  if(!wind.raf && !wind.tmo) wind.raf = requestAnimationFrame(windFrame);
}
/* Medan kartlagermenyn, sidomenyn eller en ruta är öppen står vindpilarna och kompassen still. Annars ritas kartan under
   menyn om 10–20 gånger i sekunden, och på en del Android-telefoner flimrar menyn då. De fortsätter när menyn stängs. */
const calm = () => !$('#layerPop').hidden || !$('#drawer').hidden || !!modalEl;
function windFrame(t){
  wind.raf = 0;
  const d = windCur(), cv = wind.canvas; if(!d || !cv || cv.hidden) return;
  if(calm()){ wind.tmo = setTimeout(() => { wind.tmo = 0; wind.raf = requestAnimationFrame(windFrame); }, 300); return; }
  // Kom skärmuppdateringen för tidigt: vänta på nästa (aldrig tätare än WIND_FRAME_MS)
  if(t - (wind.lastT || 0) < WIND_FRAME_MS - 4){ wind.raf = requestAnimationFrame(windFrame); return; }
  wind.lastT = t;
  if(!document.hidden){
    const size = map.getSize(), dpr = window.devicePixelRatio || 1;
    if(cv.width !== Math.round(size.x * dpr) || cv.height !== Math.round(size.y * dpr)){ cv.width = Math.round(size.x * dpr); cv.height = Math.round(size.y * dpr); cv.style.width = size.x + 'px'; cv.style.height = size.y + 'px'; }
    L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0]));
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, size.x, size.y);
    // Rutnätet är fäst i kartan (där vinden hämtades), så pilarna följer kartan när man flyttar den
    const A = map.latLngToContainerPoint(wind.from || map.getCenter()), axis = (d.dir + 180) % 360;
    g.save();
    const r = Math.PI / 180, ax = Math.sin(axis * r), ay = -Math.cos(axis * r), px = -ay, py = ax;   // axel (nedvind) och tvärs
    const step = 56, len = 11, speed = 6 + d.speed * 2.5;                // pixlar mellan pilarna, pilens längd, fart (px/s): glest och lugnt
    const phase = ((t / 1000) * speed) % step;
    // Bara den del av rutnätet som syns på skärmen
    const cs = [[0, 0], [size.x, 0], [size.x, size.y], [0, size.y]].map(([x, y]) => [(x - A.x) * ax + (y - A.y) * ay, (x - A.x) * px + (y - A.y) * py]);
    const u0 = Math.min(...cs.map(c => c[0])) - step, u1 = Math.max(...cs.map(c => c[0])) + step;
    const v0 = Math.min(...cs.map(c => c[1])) - step, v1 = Math.max(...cs.map(c => c[1])) + step;
    g.strokeStyle = '#1a73e8'; g.fillStyle = '#1a73e8'; g.lineWidth = 2; g.lineCap = 'round';
    let n = 0;
    for(let u = Math.floor(u0 / step) * step; u <= u1 && n < 4000; u += step){
      const row = Math.round(u / step), off = (row & 1) ? step / 2 : 0;
      for(let v = Math.floor(v0 / step) * step; v <= v1 && n < 4000; v += step){
        const uu = u + phase, vv = v + off, x = A.x + ax * uu + px * vv, y = A.y + ay * uu + py * vv;
        const hx = x + ax * len / 2, hy = y + ay * len / 2;
        g.beginPath(); g.moveTo(x - ax * len / 2, y - ay * len / 2); g.lineTo(hx, hy); g.stroke();
        g.beginPath(); g.moveTo(hx + ax * 3, hy + ay * 3); g.lineTo(hx - ax * 3 + px * 3.5, hy - ay * 3 + py * 3.5); g.lineTo(hx - ax * 3 - px * 3.5, hy - ay * 3 - py * 3.5); g.closePath(); g.fill();
        n++;
      }
    }
    g.restore();
    wind.frames = (wind.frames || 0) + 1; diagHit('vindpilar ritas');
  }
  // Pilarna ritas om tio gånger i sekunden, med eller utan sparläge. Nästa bild väntar på skärmuppdateringen
  // (requestAnimationFrame), därför startas väntan en halv skärmuppdatering tidigare. Med släckt skärm pausar
  // webbläsaren ritandet helt.
  const wait = Math.max(0, WIND_FRAME_MS - WIND_RAF_SLACK_MS - (performance.now() - t));
  wind.tmo = setTimeout(() => { wind.tmo = 0; wind.raf = requestAnimationFrame(windFrame); }, wait);
}
map.on('moveend', () => { if(windOn()) windFetch(); });
$('#popWind').addEventListener('change', e => setWind(e.target.checked));
$('#windChip').addEventListener('click', () => {
  if(wind.fc){ toast(`Pilarna visar prognosen för jakten kl. ${String(wind.fc.h).padStart(2, '0')}. Byt timme i listen nedanför.`, 4000); return; }
  windFetch(true); toast('Hämtar vinden igen …', 1500);
});

/* ---------- Kryss med avståndsringar ----------
   Visas i mitten av den synliga kartan medan man panorerar och zoomar, och en stund efteråt.
   Är din position känd visas i stället för ringarna en tunn streckad linje från dig till krysset,
   och avståndet i hela meter. Ligger kvar hela tiden när man mäter. */
const NICE = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000];
const pan = {el:null, timer:null, ready:false, line:null};
const ringLabel = m => m < 1000 ? `${m} m` : `${(m / 1000).toLocaleString('sv-SE')} km`;
function panInit(){
  if(pan.el) return;
  pan.el = h(`<div class="pancross" hidden aria-hidden="true"><div class="pc-rings"></div><svg class="pc-x" viewBox="0 0 30 30"><path d="M15 3v9M15 18v9M3 15h9M18 15h9" stroke="#fff" stroke-width="4" stroke-linecap="round"/><path d="M15 3v9M15 18v9M3 15h9M18 15h9" stroke="#16231c" stroke-width="2" stroke-linecap="round"/></svg><div class="pc-label"></div></div>`);
  map.getContainer().appendChild(pan.el);
}
function panShow(stay){
  if(!pan.ready) return;
  if(blocked() && !measure) { panHide(); return; }
  panInit(); pan.el.hidden = false; panUpdate();
  clearTimeout(pan.timer);
  if(!stay && !measure) pan.timer = setTimeout(panHide, 2500);
}
function panHide(){ clearTimeout(pan.timer); if(pan.el && !measure){ pan.el.hidden = true; panLine(null); } }
/* Linjen från din position till krysset. null tar bort den. */
function panLine(to){
  if(!to || !myPos){ if(pan.line){ map.removeLayer(pan.line); pan.line = null; } return; }
  const pts = [L.latLng(myPos.lat, myPos.lng), to];
  if(pan.line) pan.line.setLatLngs(pts);
  else pan.line = L.polyline(pts, {color:'#1a73e8', weight:2, opacity:.95, dashArray:'4 6', lineCap:'butt', interactive:false, className:'me-line'}).addTo(map);
}
function panUpdate(){
  if(!pan.el || pan.el.hidden) return;
  // Samma punkt som placeringskorset: mitt på kartan
  const p = crossPoint(), ll = map.containerPointToLatLng(p), mpp = metersPerPixel(ll.lat, map.getZoom());
  pan.el.style.left = p.x + 'px'; pan.el.style.top = p.y + 'px';
  const step = NICE.find(m => m / mpp >= 38) || NICE[NICE.length - 1];
  // Med känd position: linje från dig i stället för ringar. När man mäter från egna punkter behövs ingen linje från dig.
  panLine(myPos && !(measure && measure.pts.length) ? ll : null);
  pan.el.querySelector('.pc-rings').innerHTML = myPos ? '' : [1, 2, 3].map(k => { const rpx = k * step / mpp; return `<span class="pc-ring" style="width:${2 * rpx}px;height:${2 * rpx}px;margin:${-rpx}px 0 0 ${-rpx}px"></span><span class="pc-rl" style="top:${-rpx}px">${ringLabel(k * step)}</span>`; }).join('');
  const lab = pan.el.querySelector('.pc-label');
  lab.textContent = myPos ? `${fmtDist(distM(myPos, ll))} från dig · ${dirName(bearingDeg(L.latLng(myPos.lat, myPos.lng), ll))}` : '';
  lab.hidden = !myPos;
}
map.on('movestart zoomstart', () => panShow(true));
map.on('move zoom', () => { if(pan.el && !pan.el.hidden) panUpdate(); else panShow(true); });
map.on('moveend zoomend', () => { if(pan.el && !pan.el.hidden){ panUpdate(); if(!measure){ clearTimeout(pan.timer); pan.timer = setTimeout(panHide, 2500); } } });

/* ---------- Avståndsringar runt min position ----------
   Ligger kvar hela tiden när positionen är känd. Avståndet mellan ringarna väljs efter zoomen,
   så att de inte hamnar för tätt, och den yttersta ringen är högst 500 m. */
const ME_RING_MAX = 500, ME_RING_STEPS = [10, 20, 25, 50, 100, 250, 500];
const meRings = {layer:null, radii:[]};
const meRingsOn = () => state.settings.meRings !== false;
function meRingRadii(lat, zoom){
  const mpp = metersPerPixel(lat, zoom);
  let step = ME_RING_STEPS.find(m => m / mpp >= 45);
  if(!step){ if(ME_RING_MAX / mpp < 14) return []; step = ME_RING_MAX; }   // utzoomat: bara 500 m-ringen, eller inget alls
  const out = [];
  for(let k = 1; k <= 5 && k * step <= ME_RING_MAX; k++) out.push(k * step);
  return out;
}
function meRingsRender(){
  if(!meRings.layer) meRings.layer = L.layerGroup().addTo(map);
  meRings.layer.clearLayers(); meRings.radii = [];
  if(!myPos || !meRingsOn()) return;
  const c = L.latLng(myPos.lat, myPos.lng), radii = meRingRadii(c.lat, map.getZoom());
  meRings.radii = radii;
  for(const r of radii){
    L.circle(c, {radius:r, color:'#ffffff', weight:3, opacity:.55, fill:false, interactive:false, className:'me-ring-halo'}).addTo(meRings.layer);
    L.circle(c, {radius:r, color:'#16231c', weight:1.2, opacity:.75, fill:false, interactive:false, className:'me-ring'}).addTo(meRings.layer);
    L.marker([c.lat + r / 111320, c.lng], {icon:L.divIcon({className:'me-rl', html:`<span>${r} m</span>`, iconSize:[0, 0]}), interactive:false, keyboard:false, zIndexOffset:-1000}).addTo(meRings.layer);
  }
}
function setMeRings(on){ state.settings.meRings = !!on; save(); meRingsRender(); const c = $('#popMeRings'); if(c) c.checked = meRingsOn(); }
map.on('zoomend', meRingsRender);
$('#popMeRings').addEventListener('change', e => setMeRings(e.target.checked));

/* ---------- Mäta avstånd ----------
   Flytta kartan så att krysset hamnar på en punkt och tryck Sätt punkt. Linjen och avståndet följer krysset
   till nästa punkt. Man kan sätta flera punkter, då visas hela sträckan. */
let measure = null;   // {pts:[latlng], layer}
function startMeasure(){
  if(drawing || placing || (typeof cal !== 'undefined' && cal) || (typeof adj !== 'undefined' && adj)) return;
  measure = {pts:[], layer:L.layerGroup().addTo(map)};
  $('#btnMeasure').setAttribute('aria-pressed', 'true');
  $('#measurebar').hidden = false; $('#btnAdd').hidden = true; if(!isDesktop()) setSheet('min');
  panShow(true); measureRender();
  setTimeout(() => { syncCross(); panUpdate(); measureRender(); }, 320);
}
function endMeasure(){
  if(!measure) return;
  map.removeLayer(measure.layer); measure = null;
  $('#btnMeasure').setAttribute('aria-pressed', 'false');
  $('#measurebar').hidden = true; $('#btnAdd').hidden = false; panHide(); sheetRestore();
}
const pathLen = pts => pts.reduce((s, p, i) => i ? s + distM(pts[i - 1], p) : 0, 0);
function measureRender(){
  if(!measure) return;
  measure.layer.clearLayers();
  const c = crossLatLng(), P = measure.pts;
  if(P.length){
    L.polyline(P.concat([c]), {color:'#ffffff', weight:6, opacity:.8, interactive:false}).addTo(measure.layer);
    L.polyline(P, {color:'#d9520e', weight:3, interactive:false}).addTo(measure.layer);
    L.polyline([P[P.length - 1], c], {color:'#d9520e', weight:3, dashArray:'6 6', interactive:false}).addTo(measure.layer);
    P.forEach(p => L.circleMarker(p, {radius:5, color:'#fff', weight:2, fillColor:'#d9520e', fillOpacity:1, interactive:false}).addTo(measure.layer));
  }
  const last = P[P.length - 1], seg = last ? distM(last, c) : 0, tot = pathLen(P);
  $('#measureText').innerHTML = !P.length ? 'Flytta kartan så att krysset hamnar på den första punkten och tryck <b>Sätt punkt</b>.'
    : `<b>${fmtDist(tot + seg)}</b> till krysset${P.length > 1 ? ` <span class="muted">(${fmtDist(tot)} mellan punkterna)</span>` : ''}<br><span class="small muted">Senaste delen ${fmtDist(seg)} mot ${dirName(bearingDeg(last, c))}${P.length > 1 ? ` · ${P.length} punkter` : ''}</span>`;
  $('#mUndo').disabled = !P.length;
}
map.on('move zoom', () => { if(measure) measureRender(); });
map.on('click', e => { if(measure) panToCross(e.latlng, true); });
$('#btnMeasure').addEventListener('click', () => { if(measure) endMeasure(); else startMeasure(); });
$('#mAdd').addEventListener('click', () => { const c = crossLatLng(); measure.pts.push(L.latLng(c.lat, c.lng)); measureRender(); });
$('#mUndo').addEventListener('click', () => { measure.pts.pop(); measureRender(); });
$('#mClose').addEventListener('click', endMeasure);

/* Starta när kartan har fått sitt första läge */
map.whenReady(() => setTimeout(() => { pan.ready = true; if(windOn()) setWind(true); }, 400));

/* ---------- Riktningen jag tittar åt ----------
   En blå kon från positionspricken och en kompass uppe till vänster, efter telefonens kompass. Startas av ett tryck på positionsknappen
   (på iPhone krävs ett tryck för att få tillåtelse att läsa kompassen). */
const compass = {on:false, heading:null, raf:0, rot:0, timer:null, mask:0, bad:false, last:0};

/* ---------- Felsökning ----------
   Under Inställningar: en ruta som räknar vad appen gör (omritningar, ändringar från molnet, GPS, kompass, sparläge,
   Meshtastic, långa uppgifter som låser skärmen). Visar senaste hela tiosekundersperioden och den som pågår.
   För att hitta vad som får skärmen att flimra på en riktig telefon. Inget skickas någonstans. */
function diagHit(k){ const d = window.__diag; if(d) d.c[k] = (d.c[k] || 0) + 1; }
function diagOn(){ return lsGet('jk.diag') === '1'; }
function diagStart(){
  const old = window.__diag; if(old){ clearInterval(old.t); if(old.po) try { old.po.disconnect(); } catch(e){} }
  const box = $('#diagBox'), on = diagOn();
  window.__diag = null; if(box) box.hidden = !on;
  const cb = $('#popDiag'); if(cb) cb.checked = on;
  if(!on) return;
  const d = window.__diag = {c:{}, prev:null, t0:Date.now(), t:0, po:null};
  try { d.po = new PerformanceObserver(l => { for(const e of l.getEntries()){ diagHit('lång uppgift'); d.c['lång uppgift, ms'] = (d.c['lång uppgift, ms'] || 0) + Math.round(e.duration); } }); d.po.observe({type:'longtask', buffered:false}); } catch(e){ d.po = null; }
  const paint = () => {
    if(Date.now() - d.t0 >= 10000){ d.prev = d.c; d.c = {}; d.t0 = Date.now(); }
    const keys = [...new Set([...Object.keys(d.prev || {}), ...Object.keys(d.c)])].sort();
    const row = k => `${k}: ${(d.prev || {})[k] || 0} | ${d.c[k] || 0}`;
    box.textContent = `Felsökning (senaste 10 s | nu ${Math.round((Date.now() - d.t0) / 1000)} s)\nsparläge ${power.on ? 'PÅ (' + power.reason + ')' : 'av'}\n` + (keys.length ? keys.map(row).join('\n') : 'inget ännu');
  };
  paint(); d.t = setInterval(paint, 1000);
}
function diagSet(on){ lsSet('jk.diag', on ? '1' : ''); diagStart(); }
window.addEventListener('resize', () => diagHit('fönstret ändrar storlek'));
document.addEventListener('visibilitychange', () => diagHit(document.hidden ? 'appen dold' : 'appen synlig'));
$('#popDiag').addEventListener('change', e => diagSet(e.target.checked));
setTimeout(diagStart, 0);

/* ---------- Sparläge ----------
   Slås på när man är incheckad på sitt pass under en pågående jakt och inte har rört skärmen på 30 sekunder,
   och (där webbläsaren berättar det, t.ex. Android) när batteriet är under 20 % och telefonen inte laddas.
   Då mäter GPS:en mer sällan, positionen skickas mer sällan och kompassen ritas om cirka tio gånger i sekunden
   (vindpilarna ritas alltid om i den takten). Ett tryck på skärmen, att lämna passet eller att peka mot en förbjuden riktning ger full fart direkt. */
const power = {on:false, touch:Date.now(), battery:null, reason:''};
const POWER_IDLE_MS = 30000, POWER_FRAME_MS = 100;
// Har telefonen pekat mot en förbjuden skjutriktning är det full fart en stund till (annars slog sparläget av och på,
// med etiketten och GPS:en, varje gång kompassen darrade kring gränsen)
const POWER_NOFIRE_HOLD_MS = 15000, NOFIRE_HYST = 5;
// Vindpilarna ritas om tio gånger i sekunden för alla, även utan sparläge (de rör sig långsamt, så det syns knappt,
// men det är en sjättedel av arbetet för processorn och grafiken jämfört med skärmens 60). Kompassen högst 20 gånger.
const WIND_FRAME_MS = 100, WIND_RAF_SLACK_MS = 8, COMPASS_FRAME_MS = 50;
const powerAllowed = () => state.settings.powerSave !== false;
const powerOn = () => power.on;
function powerReason(){
  if(!powerAllowed() || compass.bad || Date.now() - (compass.badT || 0) < POWER_NOFIRE_HOLD_MS || Date.now() - power.touch < POWER_IDLE_MS) return '';
  const b = power.battery;
  if(b && !b.charging && b.level < 0.2) return 'battery';
  if(typeof checkOf === 'function' && typeof myStands === 'function' && myStands().some(({g, hid, p}) => { const c = checkOf(g, hid); return c && c.in && c.pid === p.id; })) return 'pass';
  return '';
}
function powerUpdate(){
  const r = powerReason(), on = !!r;
  power.reason = r;
  if(on !== power.on){ power.on = on; diagHit(on ? 'sparläge på' : 'sparläge av'); if(typeof gpsSync === 'function') gpsSync(); }
  const chip = $('#powerChip'), txt = r === 'battery' ? 'Sparläge · lågt batteri' : 'Sparläge';
  if(chip){ if(chip.hidden !== !on) chip.hidden = !on; if(chip.textContent !== txt) chip.textContent = txt; }
}
['pointerdown', 'keydown', 'wheel'].forEach(ev => window.addEventListener(ev, () => { power.touch = Date.now(); if(power.on) powerUpdate(); }, {passive:true, capture:true}));
setInterval(powerUpdate, 5000);
try { if(navigator.getBattery) navigator.getBattery().then(b => { power.battery = b; b.addEventListener('levelchange', powerUpdate); b.addEventListener('chargingchange', powerUpdate); powerUpdate(); }).catch(() => {}); } catch(e){}
$('#popPower').addEventListener('change', e => { state.settings.powerSave = e.target.checked; save(); powerUpdate(); });
$('#powerChip').addEventListener('click', () => toast(power.reason === 'battery' ? 'Sparläge: batteriet är under 20 %. GPS, sändning och animationer går långsammare. Tryck på skärmen för full fart en stund.' : 'Sparläge på passet: GPS och sändning går mer sällan och animationer långsammare. Lämnar du passet eller rör skärmen blir det full fart igen.', 6000));
/* Nattläge: se CSS för :root[data-theme="night"]. Sparas i den här enheten. */
const nightOn = () => !!state.settings.night;
function nightApply(){
  const r = document.documentElement;
  if(nightOn()) r.dataset.theme = 'night'; else if(r.dataset.theme === 'night') delete r.dataset.theme;
}
nightApply();
$('#popNight').addEventListener('change', e => { state.settings.night = e.target.checked; save(); nightApply(); });
const compassOn = () => state.settings.compass !== false;
const isTouch = () => !!(window.matchMedia && window.matchMedia('(pointer:coarse)').matches);
const screenAngle = () => (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (typeof window.orientation === 'number' ? window.orientation : 0);
function onOrient(e){
  let hd = null;
  if(typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) hd = e.webkitCompassHeading;   // iPhone: medsols från norr
  else if(e.absolute && typeof e.alpha === 'number') hd = 360 - e.alpha;                                            // Android: moturs från norr
  if(hd == null) return;
  diagHit('kompass');
  compass.heading = ((hd + screenAngle()) % 360 + 360) % 360;
  if(compass.raf || (typeof pocket !== 'undefined' && pocket.on) || calm()) return;
  // Kompassen ritas om högst 20 gånger i sekunden, i sparläget högst tio
  const wait = Math.max(0, (power.on ? POWER_FRAME_MS : COMPASS_FRAME_MS) - (Date.now() - compass.last));
  const draw = () => { compass.raf = 0; compass.last = Date.now(); diagHit('kompassen ritas'); const was = compass.bad; renderHeading(); if(compass.bad !== was) powerUpdate(); };
  compass.raf = wait ? setTimeout(() => requestAnimationFrame(draw), wait) : requestAnimationFrame(draw);
}
/* Kompassen uppe till vänster. Syns på telefon (och på dator om den ger en riktning). */
function renderCompass(){
  const btn = $('#compassBtn'); if(!btn) return;
  // Är panelen så utdragen att kartan bara är en smal remsa skulle kompassen krocka med vinden: dölj den då.
  const roomy = isDesktop() || window.innerHeight - bottomPad() >= 330;
  btn.hidden = !compassOn() || !(isTouch() || compass.heading != null) || !roomy;
  const h = compass.heading;
  btn.classList.toggle('off', h == null);
  if(h == null){ $('#compassTxt').textContent = compass.on ? 'Väntar …' : 'Kompass'; btn.setAttribute('aria-label', compass.on ? 'Kompass: väntar på telefonens riktning' : 'Kompass: tryck för att starta'); return; }
  // Vrid kortaste vägen så att rosen inte snurrar ett helt varv när riktningen passerar norr
  const last = ((compass.rot % 360) + 360) % 360; let d = h - last; if(d > 180) d -= 360; if(d < -180) d += 360;
  compass.rot += d;
  $('#compassDial').style.transform = `rotate(${-compass.rot}deg)`;
  // Förbjudna skjutriktningar på mitt pass: röda fält i rosen, och varning när telefonen pekar in i ett (utan vibration)
  const mask = typeof myNoFireMask === 'function' ? myNoFireMask() : 0;
  if(mask !== compass.mask){
    compass.mask = mask;
    const pt = (r, a) => `${(r * Math.sin(a * Math.PI / 180)).toFixed(2)},${(-r * Math.cos(a * Math.PI / 180)).toFixed(2)}`;
    $('#cmpNo').innerHTML = maskRuns(mask).map(([i, n]) => { const a0 = i * 22.5 - 11.25, a1 = a0 + n * 22.5, big = n * 22.5 > 180 ? 1 : 0;
      return n >= 16 ? '<path d="M0,-47A47,47 0 1 1 0,47A47,47 0 1 1 0,-47Z"/>' : `<path d="M0,0L${pt(47, a0)}A47,47 0 ${big} 1 ${pt(47, a1)}Z"/>`; }).join('');
  }
  // Glapp vid gränsen: en varning släpper först när telefonen pekar NOFIRE_HYST grader utanför den förbjudna riktningen,
  // så att den inte blinkar när kompassen darrar kring gränsen
  const no = a => !!(mask & (1 << (Math.round((((a % 360) + 360) % 360) / 22.5) % 16)));
  const bad = no(h) || (!!compass.bad && (no(h - NOFIRE_HYST) || no(h + NOFIRE_HYST)));
  btn.classList.toggle('nofire', bad);
  compass.bad = bad; if(bad) compass.badT = Date.now();
  const t = `${dirName(h)} ${Math.round(h) % 360}°`;
  $('#compassTxt').textContent = bad ? `Förbjuden riktning · ${t}` : t;
  btn.setAttribute('aria-label', bad ? `Förbjuden skjutriktning: telefonen pekar mot ${t}` : 'Telefonen pekar mot ' + t);
}
function renderHeading(){
  renderCompass();
  const el = typeof meMarker !== 'undefined' && meMarker && meMarker.getElement(), cone = el && el.querySelector('.me-cone');
  if(!cone) return;
  // SVG-element har ingen hidden-egenskap, så attributet sätts direkt
  if(compass.heading == null){ cone.setAttribute('hidden', ''); return; }
  cone.removeAttribute('hidden'); cone.style.transform = `rotate(${compass.heading}deg)`;
}
/* Lyssnarna på telefonens riktning tas bort när appen ligger i bakgrunden eller skärmen är släckt, och läggs tillbaka
   när den syns igen. Då tar kompassen ingen ström medan ingen tittar. */
const onOrientAny = e => { if(typeof e.webkitCompassHeading === 'number' || e.absolute) onOrient(e); };
function compassListen(on){
  if(on === !!compass.listening) return;
  compass.listening = on;
  const f = on ? 'addEventListener' : 'removeEventListener';
  window[f]('deviceorientationabsolute', onOrient);
  window[f]('deviceorientation', onOrientAny);
  diagHit(on ? 'kompassen lyssnar' : 'kompassen vilar');
}
document.addEventListener('visibilitychange', () => { if(compass.on) compassListen(!document.hidden); });
function startCompass(){
  if(compass.on) return;
  const go = () => {
    compass.on = true; renderCompass();
    clearTimeout(compass.timer);
    compass.timer = setTimeout(() => { if(compass.heading == null && compassOn() && isTouch()) toast('Telefonen ger ingen kompassriktning. Kontrollera att sidan får använda rörelse och orientering i webbläsarens inställningar.', 6000); }, 4000);
    compassListen(!document.hidden);
  };
  try {
    if(typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') DeviceOrientationEvent.requestPermission().then(r => { if(r === 'granted') go(); }).catch(() => {});
    else go();
  } catch(e){}
}
$('#btnLocate').addEventListener('click', startCompass);
$('#compassBtn').addEventListener('click', () => { if(!compass.on) startCompass(); else if(compass.heading != null) toast(`Telefonen pekar mot ${dirName(compass.heading)}, ${Math.round(compass.heading) % 360}°.`, 2500); });
$('#popCompass').addEventListener('change', e => { state.settings.compass = e.target.checked; save(); renderCompass(); if(e.target.checked) startCompass(); });
map.whenReady(renderCompass);
// Försök starta direkt. Där tillåtelse ges utan tryck (t.ex. Android) startar kompassen av sig själv.
// iPhone nekar utan ett tryck: då väntar kompassen på ett tryck (på kompassen eller positionsknappen).
if(compassOn()) startCompass();
$('#popTrailRec').addEventListener('change', startCompass);
$('#paneJakt').addEventListener('change', e => { if(e.target.id === 'shareToggle') startCompass(); });
/* Kikaren: välj viltobservation eller fällt vilt. Menyn visas till vänster om knappen. */
function obsMenu(show){
  const m = $('#obsMenu'), b = $('#btnObs'); if(!m) return;
  if(show === undefined) show = m.hidden;
  m.hidden = !show; b.setAttribute('aria-expanded', show ? 'true' : 'false');
  if(show){ const r = b.getBoundingClientRect(); m.style.top = r.top + 'px'; m.style.right = (window.innerWidth - r.left + 8) + 'px'; }
}
$('#btnObs').addEventListener('click', e => { e.stopPropagation(); if(!blocked() && !measure) obsMenu(); });
$('#obsMenu').addEventListener('click', e => { const k = e.target.closest('[data-obs-kind]'); if(!k) return; obsMenu(false); startPlacing({mode:k.dataset.obsKind}); });
document.addEventListener('click', e => { if(!e.target.closest('#obsMenu') && !e.target.closest('#btnObs')) obsMenu(false); });
document.addEventListener('keydown', e => { if(e.key === 'Escape') obsMenu(false); });

/* ---------- Värmekarta över tidigare viltobservationer ----------
   Observationerna arkiveras utan namn när en jakt avslutas (groups/<lag>/obsArchive). Bara jaktledare och admin
   kan läsa arkivet, så värmekartan visas bara för dem. Den kan filtreras på art, jaktår och område. */
map.createPane('heat'); map.getPane('heat').style.zIndex = 380; map.getPane('heat').style.pointerEvents = 'none';
const heat = {refs:{}, data:{}, canvas:null, count:0};
const heatGroups = () => Object.values(cloud.groups).filter(g => g.kind === 'member' && g.meta && canLeadGroup(g));
const heatOn = () => !!state.settings.heat;
const heatFilter = () => Object.assign({sp:'', period:'season', area:''}, state.settings.heatFilter || {});
/* Jaktåret börjar 1 juli. */
function seasonStart(offset){ const d = new Date(), y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; return new Date(y - (offset || 0), 6, 1).getTime(); }
function heatRange(p){
  if(p === 'season') return [seasonStart(0), Infinity];
  if(p === 'last') return [seasonStart(1), seasonStart(0)];
  if(p === '365') return [Date.now() - 365 * 86400000, Infinity];
  return [0, Infinity];
}
function inRing(pt, ring){
  let inside = false;
  for(let i = 0, j = ring.length - 1; i < ring.length; j = i++){
    const [yi, xi] = ring[i], [yj, xj] = ring[j];
    if(((yi > pt.lat) !== (yj > pt.lat)) && (pt.lng < (xj - xi) * (pt.lat - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function heatAll(){ const out = []; for(const [gid, d] of Object.entries(heat.data)) for(const o of Object.values(d || {})) if(o && typeof o.lat === 'number') out.push(Object.assign({gid}, o, {sp:spName(o.sp)})); return out; }
function heatPoints(){
  const f = heatFilter(), [t0, t1] = heatRange(f.period), area = f.area && areaById(f.area), rings = area ? areaRings(area) : null;
  return heatAll().filter(o => (!f.sp || o.sp === f.sp) && o.t >= t0 && o.t < t1 && (!rings || rings.some(r => inRing(o, r))));
}
function heatSync(){
  const want = new Set(heatOn() && fb && cloud.user ? heatGroups().map(g => g.id) : []);
  for(const gid of Object.keys(heat.refs)) if(!want.has(gid)){ heat.refs[gid].off(); delete heat.refs[gid]; delete heat.data[gid]; }
  for(const gid of want) if(!heat.refs[gid]){
    const r = fb.db.ref(`groups/${gid}/obsArchive`);
    r.on('value', s => { if(heat.refs[gid] === r){ heat.data[gid] = s.val() || {}; heatRender(); renderHeatControls(); } }, () => { if(heat.refs[gid] === r){ delete heat.refs[gid]; delete heat.data[gid]; heatRender(); } });
    heat.refs[gid] = r;
  }
  renderHeatControls(); heatRender();
}
function renderHeatControls(){
  const box = $('#heatBox'); if(!box) return;
  const groups = heatGroups(); box.hidden = !groups.length; if(!groups.length) return;
  $('#popHeat').checked = heatOn(); $('#heatFilters').hidden = !heatOn();
  if(!heatOn()){ $('#heatNote').textContent = 'Var vilt har setts på tidigare jakter'; return; }
  const f = heatFilter(), all = heatAll(), sps = [...new Set(all.map(o => o.sp))].sort((a, b) => a.localeCompare(b, 'sv'));
  const areas = state.areas.filter(a => a.gid && groups.some(g => g.id === a.gid) && areaRings(a).length);
  const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
  $('#heatSp').innerHTML = opt('', 'Allt vilt', f.sp) + sps.map(s => opt(s, s, f.sp)).join('');
  $('#heatPeriod').innerHTML = [['season', 'Det här jaktåret'], ['last', 'Förra jaktåret'], ['365', 'Senaste 12 månaderna'], ['all', 'Alla år']].map(([v, l]) => opt(v, l, f.period)).join('');
  $('#heatArea').innerHTML = opt('', 'Alla jaktmarker', f.area) + areas.map(a => opt(a.id, a.name, f.area)).join('');
  const n = heatPoints().reduce((s, o) => s + (o.n || 1), 0);
  $('#heatNote').textContent = !all.length ? 'Inga observationer i arkivet ännu. De sparas när en jakt avslutas.' : `${n} ${n === 1 ? 'djur' : 'djur'} i ${heatPoints().length} observationer`;
}
/* Ritar värmekartan: suddiga fläckar som läggs på varandra, sedan färgade från blått (få) till rött (många). */
const HEAT_COLORS = (() => { const c = document.createElement('canvas'); c.width = 256; c.height = 1; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 256, 0);
  [[0, '#2563eb'], [.35, '#06b6d4'], [.55, '#84cc16'], [.75, '#facc15'], [1, '#dc2626']].forEach(([o, col]) => gr.addColorStop(o, col)); g.fillStyle = gr; g.fillRect(0, 0, 256, 1); return g.getImageData(0, 0, 256, 1).data; })();
function heatRender(){
  if(!heat.canvas){ heat.canvas = L.DomUtil.create('canvas', 'heat-canvas leaflet-zoom-hide', map.getPane('heat')); }
  const cv = heat.canvas, pts = heatOn() ? heatPoints() : [];
  heat.count = pts.length; cv.hidden = !pts.length; if(!pts.length) return;
  const size = map.getSize(); cv.width = size.x; cv.height = size.y;
  L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0]));
  const g = cv.getContext('2d'), c = map.getCenter(), r = Math.max(14, Math.min(90, 70 / metersPerPixel(c.lat, map.getZoom())));
  for(const o of pts){
    const p = map.latLngToContainerPoint([o.lat, o.lng]);
    if(p.x < -r || p.y < -r || p.x > size.x + r || p.y > size.y + r) continue;
    const gr = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    gr.addColorStop(0, `rgba(0,0,0,${Math.min(.9, .25 + .12 * (o.n || 1))})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(p.x - r, p.y - r, 2 * r, 2 * r);
  }
  const img = g.getImageData(0, 0, size.x, size.y), d = img.data;
  for(let i = 0; i < d.length; i += 4){ const a = d[i + 3]; if(!a) continue; const k = a * 4; d[i] = HEAT_COLORS[k]; d[i + 1] = HEAT_COLORS[k + 1]; d[i + 2] = HEAT_COLORS[k + 2]; d[i + 3] = Math.min(200, 60 + a); }
  g.putImageData(img, 0, 0);
}
map.on('moveend zoomend resize', () => { if(heatOn() && heat.count) heatRender(); });
$('#popHeat').addEventListener('change', e => { state.settings.heat = e.target.checked; save(); heatSync(); });
for(const [id, k] of [['#heatSp', 'sp'], ['#heatPeriod', 'period'], ['#heatArea', 'area']])
  $(id).addEventListener('change', e => { state.settings.heatFilter = Object.assign(heatFilter(), {[k]: e.target.value}); save(); renderHeatControls(); heatRender(); });

/* ---------- Numrera om passen ----------
   Pass och jakttorn (alla platser där en skytt kan stå, se isStandType) numreras i samma nummerserie.
   Passen i en jaktmark får nummer i ordning efter läge, t.ex. från söder till norr. Namnet blir numret följt av ett kort
   namn: "3 – Kalhygget". Bara numret byts, det korta namnet behålls: "Pass 3 – kalhygget" och "3 – kalhygget" blir
   "1 – kalhygget". Varje jaktmark numreras för sig och kan börja på ett eget nummer (sparas per jaktmark), t.ex. 1–15 i en
   och 16–35 i nästa. "Alla jaktmarker" kan också numreras löpande, så att nästa jaktmark fortsätter där den förra slutade. */
var renumberUndo = null;   /* var: listan kan ritas innan den här filen har körts klart */
const RENUM_DIRS = {sn:'Söder till norr', ns:'Norr till söder', wo:'Väster till öster', ow:'Öster till väster'};
function isPassType(t){ return !!t && (t.id === 't-pass' || /^pass$/i.test((t.name || '').trim())); }
/* Platser där en skytt kan stå i planeringen: pass och jakttorn, och egna nåltyper med en pass- eller tornsymbol eller ett
   namn som börjar med Pass, Jakttorn eller Torn. Numrera om passen gäller alla dessa, i samma nummerserie. */
const STAND_ICONS = new Set(['crosshair', 'passfan', 'stool', 'hunter', 'cartridge', 'tower']);
function isStandType(t){ return !!t && (isPassType(t) || t.id === 't-torn' || STAND_ICONS.has(t.icon) || /^(pass|jakttorn|torn)\b/i.test((t.name || '').trim())); }
function passPins(){ return state.pins.filter(p => isStandType(typeById(p.typeId)) && canEditPin(p)); }
/* Det korta namnet efter numret: "Pass 3 – kalhygget" och "Torn 2: Mossen" ger "kalhygget" och "Mossen".
   Utan nummer tas bara ordet Pass bort, så att "Tornet vid mossen" behålls som det är. */
function passRest(name){
  const s = (name || '').trim();
  const m = s.match(/^(?:(?:pass|jakttorn|torn)\s*)?(?:nr\.?\s*)?\d+\s*[–—\-:.,)]*\s*(.*)$/i);
  if(m) return m[1].trim();
  return s.replace(/^pass\b[\s–—\-:.,]*/i, '').trim();
}
function passName(n, rest){ return n + (rest ? ' – ' + rest : ''); }
/* Numret i början av ett passnamn ("3 – Kalhygget", "Pass 12"), eller null */
function passNum(name){ const m = String(name || '').trim().match(/^(?:(?:pass|jakttorn|torn)\s*)?(?:nr\.?\s*)?(\d+)(?!\d)/i); return m ? +m[1] : null; }
/* Första lediga numret efter passen i de andra jaktmarkerna (för att fortsätta numreringen), eller 1 */
function renumberNext(areaKey){
  let max = 0;
  for(const p of passPins()) if((p.areaId || '') !== areaKey){ const n = passNum(p.name); if(n != null && n < 1000) max = Math.max(max, n); }
  return max + 1;
}
/* Grupperar per område och sorterar. Returnerar [{pin, name}] med de nya namnen.
   cont: med alla jaktmarker ('*') fortsätter numreringen i nästa jaktmark (i områdeslistans ordning) i stället för att börja om. */
function renumberPlan(areaKey, dir, start, cont){
  start = Math.max(1, Math.floor(+start) || 1);
  const pins = passPins().filter(p => areaKey === '*' || (p.areaId || '') === areaKey);
  const groups = {};
  for(const p of pins) (groups[p.areaId || ''] = groups[p.areaId || ''] || []).push(p);
  const cmp = {sn:(a,b) => a.lat - b.lat || a.lng - b.lng, ns:(a,b) => b.lat - a.lat || a.lng - b.lng,
               wo:(a,b) => a.lng - b.lng || a.lat - b.lat, ow:(a,b) => b.lng - a.lng || a.lat - b.lat}[dir] || ((a,b) => a.lat - b.lat);
  const out = []; let n = start;
  /* Jaktmarkerna i samma ordning som i områdeslistan, nålar utan område sist */
  const order = state.areas.map(a => a.id).concat('').filter((id, i, l) => groups[id] && l.indexOf(id) === i);
  for(const id of order){ if(!(areaKey === '*' && cont)) n = start; groups[id].slice().sort(cmp).forEach(p => out.push({pin:p, name:passName(n++, passRest(p.name))})); }
  return out;
}
function renumberAreas(){
  const counts = {};
  for(const p of passPins()) counts[p.areaId || ''] = (counts[p.areaId || ''] || 0) + 1;
  return Object.entries(counts).map(([id, n]) => ({id, n, name:id ? ((areaById(id) || {}).name || 'Okänt område') : 'Utan område'}))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'sv'));
}
/* areaId: börja med det området (från områdets vy) */
function openRenumber(areaId){
  const areas = renumberAreas();
  if(!passPins().length){ toast('Det finns inga pass eller torn som du kan ändra.'); return; }
  const set = state.settings.renumber || {};
  let areaKey = areaId && areas.some(a => a.id === areaId) ? areaId : areas.some(a => a.id === set.area) ? set.area : areas[0].id, dir = RENUM_DIRS[set.dir] ? set.dir : 'sn', cont = !!set.cont;
  const starts = Object.assign({}, set.starts || {}), startOf = k => Math.min(999, Math.max(1, Math.floor(+starts[k]) || 1));
  let start = startOf(areaKey);
  openModal(`<h2>Numrera om pass och torn</h2>
    <p class="note" style="margin-top:0">Pass och torn får nummer i samma serie, i ordning efter var de ligger, följt av det korta namnet: <b>3 – Kalhygget</b>. Bara numret byts. Varje jaktmark kan börja på ett eget nummer.</p>
    <div class="row2">
      <label class="field"><span>Jaktmark</span><select class="input" id="rnArea">${areas.map(a => `<option value="${esc(a.id)}"${a.id === areaKey ? ' selected' : ''}>${esc(a.name)} (${a.n})</option>`).join('')}${areas.length > 1 ? `<option value="*"${areaKey === '*' ? ' selected' : ''}>Alla jaktmarker</option>` : ''}</select></label>
      <label class="field"><span>Ordning</span><select class="input" id="rnDir">${Object.entries(RENUM_DIRS).map(([k, v]) => `<option value="${esc(k)}"${k === dir ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    </div>
    <div class="rn-startrow"><label class="field rn-start"><span>Börja på nummer</span><input class="input" id="rnStart" type="number" inputmode="numeric" min="1" max="999" step="1" value="${start}"></label>
      <button class="btn sm" type="button" id="rnNext" hidden></button></div>
    <label class="checkline" id="rnContRow" hidden><input type="checkbox" id="rnCont"${cont ? ' checked' : ''}> Fortsätt numreringen i nästa jaktmark (annars börjar varje jaktmark om)</label>
    <div class="field"><span>Så här blir det</span><div id="rnPreview" class="rn-preview"></div></div>
    <div class="actions"><button class="btn primary grow" type="button" id="rnOk">Numrera om</button><button class="btn ghost" type="button" id="rnCancel">Avbryt</button></div>`, m => {
    const preview = () => {
      const plan = renumberPlan(areaKey, dir, start, cont), nx = areaKey === '*' ? 1 : renumberNext(areaKey), nb = m.querySelector('#rnNext');
      nb.hidden = nx <= 1 || nx === start; nb.textContent = `Fortsätt efter andra jaktmarker: ${nx}`; nb.dataset.n = nx;
      m.querySelector('#rnContRow').hidden = areaKey !== '*';
      m.querySelector('#rnPreview').innerHTML = plan.map(({pin, name}) => {
        const same = (pin.name || '') === name;
        return `<div class="rn-row${same ? ' same' : ''}"><span class="rn-old">${esc(pin.name || 'Pass')}</span><span class="rn-arrow" aria-hidden="true">→</span><span class="rn-new">${esc(name)}</span></div>`;
      }).join('');
      const changed = plan.filter(x => (x.pin.name || '') !== x.name).length;
      const ok = m.querySelector('#rnOk'); ok.disabled = !changed; ok.textContent = changed ? `Numrera om ${changed} pass och torn` : 'Redan i ordning';
    };
    const setStart = v => { start = Math.min(999, Math.max(1, Math.floor(+v) || 1)); starts[areaKey] = start; };
    m.querySelector('#rnArea').addEventListener('change', e => { areaKey = e.target.value; start = startOf(areaKey); m.querySelector('#rnStart').value = start; preview(); });
    m.querySelector('#rnNext').addEventListener('click', e => { setStart(e.currentTarget.dataset.n); m.querySelector('#rnStart').value = start; preview(); });
    m.querySelector('#rnCont').addEventListener('change', e => { cont = e.target.checked; preview(); });
    m.querySelector('#rnDir').addEventListener('change', e => { dir = e.target.value; preview(); });
    m.querySelector('#rnStart').addEventListener('input', e => { setStart(e.target.value); preview(); });
    m.querySelector('#rnCancel').addEventListener('click', closeModal);
    m.querySelector('#rnOk').addEventListener('click', () => {
      const plan = renumberPlan(areaKey, dir, start, cont), now = Date.now();
      const undo = plan.map(({pin}) => [pin.id, pin.name]);   // ångra får en ny tid, så att den syns i molnet
      let changed = 0;
      for(const {pin, name} of plan){ if((pin.name || '') === name) continue; pin.name = name; pin.updated = now; delete pin.example; changed++; }
      starts[areaKey] = start;
      state.settings.renumber = {area:areaKey, dir, cont, starts};
      renumberUndo = changed ? undo : null;
      save(); closeModal(); renderAll();
      toast(changed ? `${changed} pass och torn har numrerats om. Ångra i områdets vy.` : 'Passen var redan i ordning.', 4500);
    });
    preview();
  });
}
function undoRenumber(){
  if(!renumberUndo) return;
  for(const [id, name] of renumberUndo){ const p = pinById(id); if(p && canEditPin(p)){ p.name = name; p.updated = Date.now(); } }
  renumberUndo = null; save(); renderAll(); toast('Numreringen är ångrad.');
}

/* ---------- Bild på nålen ----------
   En nål kan ha en bild, t.ex. utsikten från passet. Bilden krymps till en JPEG (högst PHOTO_MAX pixlar på längden och
   PHOTO_LEN tecken som data-URL) och sparas i webbläsaren (IndexedDB, nyckeln pin:<nål>). Ligger nålen i ett delat område
   laddas bilden också upp till groups/<lag>/photos/<område>/<nål> (se cloudSync), så att laget och jaktens gäster ser den.
   Nålens ph är tiden då bilden sparades, så att en gammal bild i webbläsaren inte visas efter att den bytts. */
const PHOTO_MAX = 1280, PHOTO_LEN = 400000, PHOTO_PRE = 'data:image/jpeg;base64,';
const photoMem = new Map();   // nål -> {ph, d}
function photoShrink(file){
  return new Promise((ok, no) => {
    if(!file || !/^image\//.test(file.type || '')){ no(new Error('type')); return; }
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const W = img.naturalWidth, H = img.naturalHeight; if(!W || !H){ no(new Error('size')); return; }
      let max = PHOTO_MAX, q = .75;
      for(let k = 0; k < 8; k++){
        const sc = Math.min(1, max / Math.max(W, H)), w = Math.max(1, Math.round(W * sc)), h = Math.max(1, Math.round(H * sc));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
        const d = c.toDataURL('image/jpeg', q);
        if(d.startsWith(PHOTO_PRE) && d.length <= PHOTO_LEN){ ok(d); return; }
        max = Math.round(max * .8); q = Math.max(.5, q - .05);
      }
      no(new Error('big'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('read')); };
    img.src = url;
  });
}
const photoOk = d => typeof d === 'string' && d.startsWith(PHOTO_PRE) && d.length <= PHOTO_LEN;
/* Sätter (d = data-URL) eller tar bort (d = null) nålens bild. Sparas med save(), som också laddar upp den. */
function photoSet(p, d){
  if(d){ p.ph = Date.now(); const x = {ph:p.ph, d}; photoMem.set(p.id, x); idbPut('pin:' + p.id, x); }
  else { delete p.ph; photoMem.delete(p.id); idbDel('pin:' + p.id); }
}
/* Nålens bild som data-URL, eller null. Från minnet, webbläsaren eller molnet. */
async function photoGet(p){
  if(!p || !p.ph) return null;
  const m = photoMem.get(p.id); if(m && m.ph === p.ph) return m.d;
  const loc = await idbGet('pin:' + p.id);
  if(loc && loc.ph === p.ph && photoOk(loc.d)){ photoMem.set(p.id, loc); return loc.d; }
  const a = p.areaId ? areaById(p.areaId) : null;
  if(a && a.gid && fb){
    try {
      const v = (await fb.db.ref(`groups/${a.gid}/photos/${p.areaId}/${p.id}`).get()).val();
      if(v && photoOk(v.d)){ const x = {ph:p.ph, d:v.d}; photoMem.set(p.id, x); idbPut('pin:' + p.id, x); return v.d; }
    } catch(e){}
  }
  return loc && photoOk(loc.d) ? loc.d : null;   // en äldre bild är bättre än ingen när molnet inte nås
}
async function photoUpload(g, aid, pid, ph){
  const x = photoMem.get(pid) || await idbGet('pin:' + pid);
  if(!x || x.ph !== ph || !photoOk(x.d) || !fb) return;
  fb.db.ref(`groups/${g.id}/photos/${aid}/${pid}`).set({d:x.d, t:ph, by:myUid()}).catch(() => toast('Bilden kunde inte sparas hos jaktlaget.', 4500));
}
function openPhoto(p, d){
  openModal(`<h2>${esc(p.name || 'Bild')}</h2><img class="photo-full" src="${esc(d)}" alt="Bild på ${esc(p.name || 'nålen')}">
    <div class="actions"><button class="btn primary grow" type="button" id="phClose">Stäng</button></div>`, m => m.querySelector('#phClose').addEventListener('click', closeModal));
}

/* ---------- Passet i popupen: bild och karta med förbjudna skjutriktningar ----------
   Riktningarna är passets egna, eller jaktens om en pågående jakt har ändrat dem för passet. */
function pinNoNow(p){
  for(const {g, hid, hunt} of planHunts()){
    if(!huntLive(hunt)) continue;
    const s = (planOf(g, hid).stands || {})[p.id];
    if(s && typeof s.no === 'number' && planPasses(g, hunt).some(q => q.id === p.id)) return {no:s.no, hunt:hunt.name || 'jakten'};
  }
  return {no:pinNo(p), hunt:null};
}
const ppMini = {map:null, el:null};
function ppMiniGc(){ if(ppMini.map && !(ppMini.el && ppMini.el.isConnected)){ ppMini.map.remove(); ppMini.map = ppMini.el = null; } }
/* Fyller popupens bild och lilla karta när popupen har lagts in på sidan */
function pinPopupExtras(el, p){
  const ph = el.querySelector('.pp-photo');
  if(ph) photoGet(p).then(d => {
    if(!d){ ph.hidden = true; return; }
    const img = ph.querySelector('img'); img.src = d; ph.classList.add('ok');
    ph.addEventListener('click', () => { map.closePopup(); openPhoto(p, d); });
  });
  const box = el.querySelector('.pp-map'); if(!box) return;
  const draw = (tries) => {
    if(!box.isConnected){ if(tries < 20) requestAnimationFrame(() => draw(tries + 1)); return; }
    ppMiniGc(); if(ppMini.map){ ppMini.map.remove(); ppMini.map = null; }
    const mm = L.map(box, {zoomControl:false, attributionControl:false, dragging:false, touchZoom:false, scrollWheelZoom:false, doubleClickZoom:false, boxZoom:false, keyboard:false, tap:false, zoomSnap:.25, fadeAnimation:false, zoomAnimation:false});
    ppMini.map = mm; ppMini.el = box;
    (BASES[state.settings.base] || BASES.osm).make().addTo(mm);
    const {no} = pinNoNow(p), c = L.latLng(p.lat, p.lng);
    for(const [i, n] of maskRuns(no)){ const from = i * 22.5 - 11.25; L.polygon(sectorPts(p, from, from + n * 22.5, PLAN_R), {color:'#dc2626', weight:1, opacity:.8, fillColor:'#dc2626', fillOpacity:.3, interactive:false}).addTo(mm); }
    for(const x of pinNeighbors(p)) L.circleMarker([x.p.lat, x.p.lng], {radius:5, color:'#fff', weight:2, fillColor:'#1d4ed8', fillOpacity:1, interactive:false}).addTo(mm);
    L.circleMarker(c, {radius:6, color:'#fff', weight:2, fillColor:'#c81e1e', fillOpacity:1, interactive:false}).addTo(mm);
    mm.fitBounds(c.toBounds(PLAN_R * 2.4), {animate:false});
  };
  draw(0);
}
map.on('popupclose', () => setTimeout(ppMiniGc, 400));   // Leaflet tar bort popupen efter att den tonats ut (200 ms)
