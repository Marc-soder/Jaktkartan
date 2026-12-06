/* ---------- Kartor offline: Lantmäteriets Topografiska webbkarta ----------
   Kartan (Topografisk webbkarta Visning, cache) är öppna data från Lantmäteriet, men tjänsten kräver inloggning:
   ett eget, kostnadsfritt konto hos Lantmäteriet (Geotorget). Användarnamn och lösenord sparas bara på enheten
   (localStorage 'jk.lm') och skickas bara till Lantmäteriet. De ligger aldrig i koden eller i Firebase.
   Kartrutorna hämtas med fetch, eftersom en vanlig <img> inte kan skicka inloggningen.
   Ett område (det som syns på kartan, eller en jaktmark) kan laddas ned för zoomnivå 8–15 och sparas i IndexedDB
   ('jk-lm', nyckel 'z/x/y'). Sparade rutor används först, även med nät. Rutor som bara visas sparas inte.
   Lantmäteriets karta finns till och med zoomnivå 15 och förstoras därefter.
   Nedladdade områden: state.settings.offAreas = [{id, name, s, w, n, e, z0, z1, tiles, bytes, t}] */
const LM = {maxZ:15, z0:8, z1:15, cap:4000, kbEst:20, run:null, pick:null};
const LM_URL = (z, x, y) => `https://maps.lantmateriet.se/open/topowebb-ccby/v1/wmts/1.0.0/topowebb/default/3857/${z}/${y}/${x}.png`;
const LMKEY = 'jk.lm';
function lmCred(){ try { const v = JSON.parse(lsGet(LMKEY) || 'null'); return v && v.u && v.p ? v : null; } catch(e){ return null; } }
const lmAuth = c => 'Basic ' + btoa(unescape(encodeURIComponent(c.u + ':' + c.p)));

/* IndexedDB för rutorna */
let lmDbP = null;
function lmDb(){
  if(lmDbP) return lmDbP;
  lmDbP = new Promise((res, rej) => {
    const o = indexedDB.open('jk-lm', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('t');
    o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error);
  });
  lmDbP.catch(() => { lmDbP = null; });
  return lmDbP;
}
function lmTx(mode, fn){
  return lmDb().then(db => new Promise((res, rej) => {
    const tx = db.transaction('t', mode), r = fn(tx.objectStore('t'));
    tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
  }));
}
const lmGet = k => lmTx('readonly', s => s.get(k));
const lmPut = (k, v) => lmTx('readwrite', s => s.put(v, k));
const lmDelMany = keys => lmTx('readwrite', s => { keys.forEach(k => s.delete(k)); });

/* Rutor i ett område (Web Mercator, samma numrering som OpenStreetMap) */
const lmX = (lng, z) => Math.min(2 ** z - 1, Math.max(0, Math.floor((lng + 180) / 360 * 2 ** z)));
const lmY = (lat, z) => { const r = lat * Math.PI / 180; return Math.min(2 ** z - 1, Math.max(0, Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z))); };
function lmRange(b, z){ return {x0:lmX(b.w, z), x1:lmX(b.e, z), y0:lmY(b.n, z), y1:lmY(b.s, z)}; }
function lmCount(b, z0, z1){ let n = 0; for(let z = z0; z <= z1; z++){ const r = lmRange(b, z); n += (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1); } return n; }
function lmKeys(b, z0, z1){
  const out = [];
  for(let z = z0; z <= z1; z++){ const r = lmRange(b, z); for(let x = r.x0; x <= r.x1; x++) for(let y = r.y0; y <= r.y1; y++) out.push(z + '/' + x + '/' + y); }
  return out;
}
const lmCovers = (a, k) => { const [z, x, y] = k.split('/').map(Number); if(z < a.z0 || z > a.z1) return false; const r = lmRange(a, z); return x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1; };

/* En ruta: den sparade om den finns, annars från Lantmäteriet (kräver inloggning). */
async function lmFetch(z, x, y, c){
  const r = await fetch(LM_URL(z, x, y), {headers:{Authorization:lmAuth(c)}, credentials:'omit', cache:'no-store'});
  if(!r.ok) throw new Error('http ' + r.status);
  return r.blob();
}
async function lmTile(z, x, y){
  let hit = null; try { hit = await lmGet(z + '/' + x + '/' + y); } catch(e){}
  if(hit && hit.b) return hit.b;
  const c = lmCred(); if(!c) throw new Error('nokey');
  return lmFetch(z, x, y, c);
}
const LmLayer = L.GridLayer.extend({
  createTile(c, done){
    const img = document.createElement('img'); img.alt = ''; img.setAttribute('role', 'presentation');
    lmTile(c.z, c.x, c.y).then(b => {
      const u = URL.createObjectURL(b);
      img.onload = () => { URL.revokeObjectURL(u); done(null, img); };
      img.onerror = () => { URL.revokeObjectURL(u); done(new Error('bild'), img); };
      img.src = u;
    }).catch(e => done(e, img));
    return img;
  }
});
function lmLayer(){ return new LmLayer({maxZoom:20, maxNativeZoom:LM.maxZ, attribution:'© <a href="https://www.lantmateriet.se/">Lantmäteriet</a>'}); }

/* Inloggningen prövas med en ruta. Är användarnamn eller lösenord fel svarar Lantmäteriet utan CORS-rubriker,
   så webbläsaren ser bara att anropet misslyckades: då kan det lika gärna vara nätet. */
async function lmTest(c){
  const z = 8;   // en ruta mitt i Sverige, som alltid finns
  try { await lmFetch(z, lmX(15, z), lmY(59, z), c); return true; } catch(e){ return false; }
}

/* Vad som kan laddas ned: det som syns på kartan, eller en jaktmark (med lite marginal runt). */
function lmSources(){
  const v = map.getBounds(), out = [{id:'view', name:'Det som syns på kartan', b:{s:v.getSouth(), w:v.getWest(), n:v.getNorth(), e:v.getEast()}}];
  if(LM.pick) out.push({id:'pick', name:'Valt på kartan', b:LM.pick});
  for(const a of state.areas){
    const pts = []; areaRings(a).forEach(r => r.forEach(p => pts.push(p)));
    if(pts.length < 3) continue;
    const bb = L.latLngBounds(pts).pad(0.15);
    out.push({id:a.id, name:a.name || 'Jaktmark', b:{s:bb.getSouth(), w:bb.getWest(), n:bb.getNorth(), e:bb.getEast()}});
  }
  return out;
}
const fmtMB = bytes => bytes >= 1e6 ? (bytes / 1e6).toLocaleString('sv-SE', {maximumFractionDigits:1}) + ' MB' : Math.max(1, Math.round(bytes / 1e3)) + ' kB';

/* Laddar ned rutorna, fyra åt gången. Rutor som redan finns hoppas över. */
async function lmDownload(src, onProgress){
  const c = lmCred(); if(!c) throw new Error('nokey');
  const keys = lmKeys(src.b, LM.z0, LM.z1), run = {stop:false, done:0, fail:0, bytes:0, n:keys.length};
  LM.run = run;
  try { if(navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch(e){}
  let i = 0;
  const worker = async () => {
    while(!run.stop && i < keys.length){
      const k = keys[i++];
      try {
        const hit = await lmGet(k).catch(() => null);
        if(hit && hit.b) run.bytes += hit.b.size;
        else { const [z, x, y] = k.split('/').map(Number), b = await lmFetch(z, x, y, c); await lmPut(k, {b, t:Date.now()}); run.bytes += b.size; }
      } catch(e){ run.fail++; }
      run.done++; if(onProgress) onProgress(run);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  LM.run = null;
  return run;
}
/* Tar bort ett nedladdat område. Rutor som också hör till ett annat sparat område ligger kvar. */
async function lmRemove(id){
  const list = state.settings.offAreas || [], a = list.find(x => x.id === id); if(!a) return;
  const rest = list.filter(x => x.id !== id);
  const keys = lmKeys(a, a.z0, a.z1).filter(k => !rest.some(o => lmCovers(o, k)));
  try { await lmDelMany(keys); } catch(e){}
  state.settings.offAreas = rest; save();
}

/* Fönstret Kartor offline: inloggning, ladda ned, sparade områden */
function openOffline(){
  const c = lmCred(), list = state.settings.offAreas || [], srcs = lmSources();
  const est = s => { const n = lmCount(s.b, LM.z0, LM.z1); return {n, txt:`${n.toLocaleString('sv-SE')} kartrutor, cirka ${fmtMB(n * LM.kbEst * 1000)}`}; };
  openModal(`<h2>Kartor offline</h2>
    <p class="note" style="margin-top:0">Lantmäteriets terrängkarta kan laddas ned och visas utan täckning, till exempel i flygplansläge. Kartan är öppna data men kräver ett eget, kostnadsfritt konto hos Lantmäteriet (Geotorget) med tillgång till <b>Topografisk webbkarta Visning, cache</b>.</p>
    ${c ? `<div class="userrow"><span class="grow">Lantmäteriet: <b>${esc(c.u)}</b></span><button class="btn sm ghost" type="button" id="lmForget">Ta bort inloggningen</button></div>`
    : `<label class="field"><span>Användarnamn hos Lantmäteriet</span><input class="input" id="lmU" autocomplete="username" autocapitalize="off" spellcheck="false"></label>
      <label class="field"><span>Lösenord</span><input class="input" id="lmP" type="password" autocomplete="current-password"></label>
      <div class="btnrow"><button class="btn sm primary" type="button" id="lmSave">Spara och prova</button><a class="btn sm ghost" href="https://geotorget.lantmateriet.se/" target="_blank" rel="noopener">Skapa konto</a></div>
      <p class="note" style="margin-top:2px">Sparas bara i den här telefonen (okrypterat, så att kartan kan hämtas utan att du loggar in varje gång) och skickas bara till Lantmäteriet. Använd ett lösenord som du inte använder någon annanstans.</p>`}
    ${c ? `<h3 class="sec">Ladda ned</h3>
      <label class="field" style="margin-top:0"><span>Område</span><select class="input" id="lmSrc">${srcs.map((s, i) => `<option value="${esc(s.id)}"${(LM.pick ? s.id === 'pick' : i === Math.min(1, srcs.length - 1)) ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}<option value="__pick">Välj på kartan …</option></select></label>
      <label class="field"><span>Namn</span><input class="input" id="lmName" maxlength="40"></label>
      <p class="note" id="lmEst" style="margin-top:0"></p>
      <div class="btnrow"><button class="btn sm primary" type="button" id="lmGo">Ladda ned</button><button class="btn sm ghost" type="button" id="lmStop" hidden>Avbryt</button></div>
      <div class="lm-prog" id="lmProg" hidden><div class="lm-bar"><span id="lmBar"></span></div><span class="small" id="lmProgTxt"></span></div>` : ''}
    <h3 class="sec">Sparade kartor</h3>
    <div id="lmList">${list.length ? list.map(a => `<div class="lm-row"><span class="grow"><b>${esc(a.name)}</b><br><span class="small muted">${a.tiles.toLocaleString('sv-SE')} rutor · ${fmtMB(a.bytes)} · ${esc(new Date(a.t).toLocaleDateString('sv-SE'))}</span></span>
      <button class="btn sm" type="button" data-lm-show="${esc(a.id)}">Visa</button><button class="btn sm ghost" type="button" data-lm-del="${esc(a.id)}">Ta bort</button></div>`).join('') : '<p class="note" style="margin-top:0">Inga ännu.</p>'}</div>
    <p class="note">Kartan visas när du väljer <b>Terrängkarta, Lantmäteriet</b> under Bakgrund. Zoomnivå 8–15 laddas ned, vilket räcker från länsnivå till enskilda stigar. Högst ${LM.cap.toLocaleString('sv-SE')} rutor åt gången.</p>
    <div class="actions">${state.settings.base !== 'lm' ? '<button class="btn primary grow" type="button" id="lmUse">Visa Lantmäteriets karta</button>' : ''}<button class="btn ghost" type="button" id="lmClose">Stäng</button></div>`, m => {
    const q = s => m.querySelector(s);
    q('#lmClose').addEventListener('click', () => { if(LM.run) LM.run.stop = true; closeModal(); });
    const use = q('#lmUse'); if(use) use.addEventListener('click', () => { closeModal(); setBase('lm'); });
    if(q('#lmForget')) q('#lmForget').addEventListener('click', e => confirmClick(e.currentTarget, 'Tryck igen för att ta bort', () => { try { localStorage.removeItem(LMKEY); } catch(er){} closeModal(); openOffline(); }));
    if(q('#lmSave')) q('#lmSave').addEventListener('click', async e => {
      const btn = e.currentTarget, u = q('#lmU').value.trim(), p = q('#lmP').value;
      if(!u || !p){ toast('Fyll i användarnamn och lösenord.'); return; }
      btn.disabled = true;
      const ok = await lmTest({u, p});
      if(!ok){ btn.disabled = false; toast(navigator.onLine === false ? 'Ingen täckning. Prova igen när du har nät.' : 'Lantmäteriet godtog inte inloggningen. Kontrollera användarnamn och lösenord, och att kontot har tillgång till Topografisk webbkarta Visning, cache.', 8000); return; }
      lsSet(LMKEY, JSON.stringify({u, p})); toast('Inloggningen fungerar.'); closeModal(); openOffline();
    });
    const sel = q('#lmSrc');
    const upd = () => { if(sel.value === '__pick'){ closeModal(); lmPick(); return; }
      const s = srcs.find(x => x.id === sel.value), e = est(s), big = e.n > LM.cap;
      q('#lmEst').textContent = big ? `${e.txt}. Det är för stort: zooma in på kartan eller välj en mindre jaktmark.` : e.txt + '.';
      q('#lmGo').disabled = big; q('#lmName').value = s.id === 'view' || s.id === 'pick' ? 'Kartutsnitt ' + new Date().toLocaleDateString('sv-SE') : s.name; };
    if(sel){ sel.addEventListener('change', upd); upd(); }
    if(q('#lmGo')) q('#lmGo').addEventListener('click', async () => {
      const s = srcs.find(x => x.id === sel.value); if(lmCount(s.b, LM.z0, LM.z1) > LM.cap) return;
      const name = q('#lmName').value.trim() || s.name;
      q('#lmGo').hidden = true; q('#lmStop').hidden = false; q('#lmProg').hidden = false; sel.disabled = true;
      if(s.id === 'pick') LM.pick = null;
      const run = await lmDownload(s, r => { if(!modalEl || !modalEl.contains(q('#lmBar'))) return; q('#lmBar').style.width = (100 * r.done / r.n) + '%'; q('#lmProgTxt').textContent = `${r.done} av ${r.n} · ${fmtMB(r.bytes)}`; });
      if(run.stop){ toast('Nedladdningen avbröts. Det som hann laddas ned ligger kvar tills du laddar ned eller tar bort området.', 6000); }
      else {
        const list2 = (state.settings.offAreas || []).filter(a => !(a.name === name && a.s === s.b.s && a.n === s.b.n && a.w === s.b.w && a.e === s.b.e));
        list2.push(Object.assign({id:'o' + uid().replace(/[^a-z0-9]/gi, ''), name, z0:LM.z0, z1:LM.z1, tiles:run.n - run.fail, bytes:run.bytes, t:Date.now()}, s.b));
        state.settings.offAreas = list2; save();
        toast(run.fail ? `${run.n - run.fail} av ${run.n} rutor laddades ned. ${run.fail} gick inte att hämta: prova igen med bättre täckning.` : `Kartan för ${name} är nedladdad (${fmtMB(run.bytes)}). Den visas nu även utan täckning.`, 7000);
      }
      if(modalEl){ closeModal(); openOffline(); }
    });
    if(q('#lmStop')) q('#lmStop').addEventListener('click', () => { if(LM.run) LM.run.stop = true; });
    q('#lmList').addEventListener('click', e => {
      const show = e.target.closest('[data-lm-show]'), del = e.target.closest('[data-lm-del]');
      if(show){ const a = (state.settings.offAreas || []).find(x => x.id === show.dataset.lmShow); if(!a) return; closeModal(); if(state.settings.base !== 'lm') setBase('lm'); map.fitBounds([[a.s, a.w], [a.n, a.e]]); }
      if(del) confirmClick(del, 'Tryck igen', async () => { await lmRemove(del.dataset.lmDel); closeModal(); openOffline(); toast('Den nedladdade kartan är borttagen.'); });
    });
  });
}
/* Välj på kartan: en ram mitt på kartan. Man flyttar och zoomar kartan tills ramen täcker det som ska laddas ned.
   Fungerar på telefonen, där man inte kan dra upp en ruta utan att kartan flyttas. */
function lmPickBounds(){
  const f = document.getElementById('lmFrame'); if(!f) return null;
  const r = f.getBoundingClientRect(), m = map.getContainer().getBoundingClientRect();
  const a = map.containerPointToLatLng([r.left - m.left, r.bottom - m.top]), b = map.containerPointToLatLng([r.right - m.left, r.top - m.top]);
  return {s:a.lat, w:a.lng, n:b.lat, e:b.lng};
}
function lmPick(){
  lmPickEnd();
  const prev = sheet; if(!isDesktop()) setSheet('min');
  const frame = L.DomUtil.create('div', 'lm-frame', map.getContainer()); frame.id = 'lmFrame';
  const bar = document.createElement('div'); bar.className = 'placebar'; bar.id = 'lmPickBar';
  bar.innerHTML = `<p>Flytta och zooma kartan så att ramen täcker det du vill ladda ned.</p><p class="small" id="lmPickEst"></p>
    <div class="btnrow"><button class="btn primary" type="button" id="lmPickOk">Välj det här området</button><button class="btn ghost" type="button" id="lmPickNo">Avbryt</button></div>`;
  document.body.appendChild(bar);
  const upd = () => { const b = lmPickBounds(); if(!b) return; const n = lmCount(b, LM.z0, LM.z1), big = n > LM.cap;
    bar.querySelector('#lmPickEst').textContent = `${n.toLocaleString('sv-SE')} kartrutor, cirka ${fmtMB(n * LM.kbEst * 1000)}${big ? '. För stort: zooma in.' : ''}`;
    bar.querySelector('#lmPickOk').disabled = big; };
  map.on('moveend zoomend', upd); LM.pickOff = () => { map.off('moveend zoomend', upd); frame.remove(); bar.remove(); if(!isDesktop()) setSheet(prev); };
  bar.querySelector('#lmPickOk').addEventListener('click', () => { LM.pick = lmPickBounds(); lmPickEnd(); openOffline(); });
  bar.querySelector('#lmPickNo').addEventListener('click', () => { lmPickEnd(); openOffline(); });
  upd();
}
function lmPickEnd(){ if(LM.pickOff){ LM.pickOff(); LM.pickOff = null; } }
$('#popOffline').addEventListener('click', () => { toggleLayerPop(false); openOffline(); });
