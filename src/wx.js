/* ---------- Väder och vind för planerade jakter ----------
   Prognosen för jaktdagen hämtas från Open-Meteo (gratis, utan nyckel), för mitten av jaktens områden.
   Den visas på jaktens kort under Planera och överst i Planera jakten: väder, temperatur, nederbörd och vind
   timme för timme under jakttiden. Prognosen räcker 16 dagar fram (i dag och 15 dagar till).
   Under Placera skyttar på kartan visar de blå pilarna prognosens vind för vald timme i stället för vinden just nu.
   Saknas ett värde i svaret visas raden ändå, utan det värdet. */
const FC_DAYS = 16, FC_TTL = 30 * 60000, FC_RETRY = 60000;
const fc = {cache:{}, busy:{}, sel:{}, open:{}, place:{}};
const WMO = {0:'Klart', 1:'Mest klart', 2:'Halvklart', 3:'Mulet', 45:'Dimma', 48:'Dimma med rimfrost',
  51:'Lätt duggregn', 53:'Duggregn', 55:'Tätt duggregn', 56:'Underkylt duggregn', 57:'Underkylt duggregn',
  61:'Lätt regn', 63:'Regn', 65:'Kraftigt regn', 66:'Underkylt regn', 67:'Kraftigt underkylt regn',
  71:'Lätt snöfall', 73:'Snöfall', 75:'Kraftigt snöfall', 77:'Snökorn', 80:'Lätta regnskurar', 81:'Regnskurar',
  82:'Kraftiga regnskurar', 85:'Snöbyar', 86:'Kraftiga snöbyar', 95:'Åska', 96:'Åska med hagel', 99:'Åska med kraftigt hagel'};
const wmoText = c => WMO[c] || '';
const pad2 = n => String(n).padStart(2, '0');
const fcIso = t => { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const fcArrow = dir => `<svg viewBox="0 0 24 24" style="transform:rotate(${Math.round((dir + 180) % 360)}deg)" aria-hidden="true"><path d="M12 3l5 9h-3.5v9h-3v-9H7z" fill="currentColor"/></svg>`;

/* Platsen: mitten av jaktens områden, annars passen, annars min position eller kartans mitt (som då sparas,
   så att prognosen inte hämtas på nytt varje gång kartan flyttas). */
function fcAreaPts(g, hunt){
  const pts = [];
  for(const aid of planAreaIds(g, hunt)){ const a = areaById(aid); if(a) for(const r of areaRings(a)) for(const q of r) pts.push(q); }
  return pts;
}
function fcPlace(g, hid, hunt){
  let pts = fcAreaPts(g, hunt);
  if(!pts.length) pts = planPasses(g, hunt).map(p => [p.lat, p.lng]);
  if(pts.length){ const c = L.latLngBounds(pts).getCenter(); return {lat:c.lat, lng:c.lng}; }
  const k = g.id + '/' + hid;
  if(!fc.place[k]){ const c = myPos ? myPos : map.getCenter(); fc.place[k] = {lat:c.lat, lng:c.lng}; }
  return fc.place[k];
}
/* Timmarna som visas: jakttiden. En jakt som startas för hand har ingen starttid: då dagtid, 06 till 18.
   Under en pågående jakt: från timmen nu. */
function fcHours(hunt){
  const now = Date.now(), live = huntLive(hunt, now), timed = !hunt.manual && !!hunt.starts;
  let a = live ? new Date(now).getHours() : timed ? new Date(hunt.starts).getHours() : 6, b = new Date(hunt.expires).getHours();
  if(!timed && !live) b = Math.min(b, 18);
  if(live && fcIso(hunt.expires) !== fcIso(now)) b = 23;
  if(b < a) b = live ? 23 : Math.max(a, 18);
  return [a, b];
}
/* Prognosen för jakten: läget och, om den är hämtad, timmarna under jakttiden. Hämtar den om det behövs. */
function fcGet(g, hid, hunt){
  const live = huntLive(hunt), day = live ? todayISO() : huntDay(hunt), p = fcPlace(g, hid, hunt);
  const ahead = Math.round((dayMs(day) - dayMs(todayISO())) / 864e5);
  const key = `${day}@${p.lat.toFixed(2)},${p.lng.toFixed(2)}`;
  const x = {key, day, p, ahead, far:ahead >= FC_DAYS, past:ahead < 0, live};
  if(x.far || x.past) return x;
  const c = fc.cache[key];
  if(!c || Date.now() - c.at > (c.err ? FC_RETRY : FC_TTL)) fcLoad(key, day, p);
  x.busy = !!fc.busy[key];
  if(c && c.rows){ const [a, b] = fcHours(hunt); x.rows = c.rows.filter(r => r.h >= a && r.h <= b); x.err = !x.rows.length; }
  else x.err = !!(c && c.err);
  return x;
}
async function fcLoad(key, day, p){
  if(fc.busy[key]) return;
  fc.busy[key] = true;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(3)}&longitude=${p.lng.toFixed(3)}&hourly=temperature_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=ms&timezone=auto&start_date=${day}&end_date=${day}`);
    if(!r.ok) throw new Error('http');
    const H = (await r.json()).hourly || {}, T = Array.isArray(H.time) ? H.time : [];
    const v = (k, i) => Array.isArray(H[k]) && typeof H[k][i] === 'number' ? H[k][i] : null;
    const rows = T.map((t, i) => ({day:String(t).slice(0, 10), h:+String(t).slice(11, 13), temp:v('temperature_2m', i), pr:v('precipitation', i), pp:v('precipitation_probability', i),
      code:v('weather_code', i), speed:v('wind_speed_10m', i), dir:v('wind_direction_10m', i), gust:v('wind_gusts_10m', i)}))
      .filter(x => x.day === day && x.speed != null && x.dir != null);
    if(!rows.length) throw new Error('data');
    fc.cache[key] = {at:Date.now(), rows};
  } catch(e){ fc.cache[key] = {at:Date.now(), err:true}; }
  fc.busy[key] = false;
  fcPaint(key);
}
/* Sammanfattning: vanligaste vädret (vid lika det sämre), temperaturen, nederbörden och vinden.
   Vindriktningen är medelvärdet av timmarnas vindar, där en starkare vind väger mer. */
function fcSum(rows){
  let x = 0, y = 0, pr = 0, hasPr = false, gust = null; const temps = [], speeds = [], codes = {};
  for(const r of rows){
    const a = r.dir * Math.PI / 180; x += Math.sin(a) * (r.speed || 0.1); y += Math.cos(a) * (r.speed || 0.1);
    speeds.push(r.speed); if(r.temp != null) temps.push(r.temp);
    if(r.pr != null){ pr += r.pr; hasPr = true; }
    if(r.gust != null) gust = Math.max(gust == null ? 0 : gust, r.gust);
    if(r.code != null) codes[r.code] = (codes[r.code] || 0) + 1;
  }
  const code = Object.keys(codes).map(Number).sort((a, b) => codes[b] - codes[a] || b - a)[0];
  return {dir:(Math.atan2(x, y) * 180 / Math.PI + 360) % 360, smin:Math.min(...speeds), smax:Math.max(...speeds), gust,
    tmin:temps.length ? Math.min(...temps) : null, tmax:temps.length ? Math.max(...temps) : null, pr:hasPr ? pr : null, code:code == null ? null : code};
}
const fcSpan = (a, b, u) => Math.round(a) === Math.round(b) ? `${Math.round(a)} ${u}` : `${Math.round(a)}–${Math.round(b)} ${u}`;
const fcSel = (g, hid, rows) => { const s = fc.sel[g.id + '/' + hid]; return rows.find(r => r.h === s) || rows[0]; };

/* Rutan med prognosen. mode 'plan': i Planera jakten, där en timme kan väljas och visas på kartan.
   mode 'card': på jaktens kort, hopfälld till en rad. */
function fcBoxHtml(g, hid, hunt, mode){
  const x = fcGet(g, hid, hunt);
  return `<div class="fc fc-${mode}" data-fc="${esc(x.key)}" data-g="${esc(g.id)}" data-h="${esc(hid)}" data-mode="${mode}">${fcInner(g, hid, hunt, mode, x)}</div>`;
}
function fcInner(g, hid, hunt, mode, x){
  x = x || fcGet(g, hid, hunt);
  const k = g.id + '/' + hid;
  if(x.far){ const from = fcIso(dayMs(x.day) - (FC_DAYS - 1) * 864e5); return `<div class="small muted">Väderprognosen för ${esc(fmtDay(x.day))} kommer ${esc(fmtDay(from))}. Den räcker ${FC_DAYS} dagar fram.</div>`; }
  if(x.past) return '';
  if(!x.rows){
    if(x.err) return `<div class="small muted">Väderprognosen kunde inte hämtas. <button class="linkbtn" type="button" data-fcr>Försök igen</button></div>`;
    return `<div class="small muted">Hämtar väderprognosen …</div>`;
  }
  const s = fcSum(x.rows), sel = fcSel(g, hid, x.rows), [a, b] = fcHours(hunt);
  const when = `kl. ${pad2(a)}–${pad2(b)}`;
  const weather = [s.code != null ? wmoText(s.code) : '', s.tmin != null ? fcSpan(s.tmin, s.tmax, '°C') : '', s.pr != null ? (s.pr >= 0.1 ? fmtNum(Math.round(s.pr * 10) / 10) + ' mm' : 'uppehåll') : ''].filter(Boolean).join(', ');
  const windTxt = `vind från <b>${dirName(s.dir)}</b>, ${fcSpan(s.smin, s.smax, 'm/s')}${s.gust != null ? `, byar upp till ${Math.round(s.gust)} m/s` : ''}`;
  const head = `<div class="fc-row fc-head" aria-hidden="true"><span>Tid</span><span>Vind m/s (byar)</span><span>Temp</span><span>Nederbörd</span><span>Väder</span></div>`;
  const row = r => {
    const cells = `<span class="fc-t">${pad2(r.h)}</span><span class="fc-w">${fcArrow(r.dir)} ${dirName(r.dir)} ${Math.round(r.speed)}${r.gust != null ? ` <span class="muted">(${Math.round(r.gust)})</span>` : ''}</span><span>${r.temp != null ? Math.round(r.temp) + '°' : ''}</span><span>${r.pr != null && r.pr >= 0.1 ? fmtNum(Math.round(r.pr * 10) / 10) + ' mm' : r.pp ? `<span class="muted">${Math.round(r.pp)} %</span>` : ''}</span><span class="fc-x">${esc(wmoText(r.code))}</span>`;
    const label = `Kl. ${pad2(r.h)}: vind från ${dirName(r.dir)} ${Math.round(r.speed)} meter per sekund${r.gust != null ? `, byar ${Math.round(r.gust)}` : ''}${r.temp != null ? `, ${Math.round(r.temp)} grader` : ''}${r.code != null ? ', ' + wmoText(r.code).toLowerCase() : ''}`;
    return mode === 'plan' && !x.live ? `<button class="fc-row${r === sel ? ' on' : ''}" type="button" data-fch="${r.h}" aria-pressed="${r === sel}" aria-label="${esc(label)}">${cells}</button>`
      : `<div class="fc-row" role="listitem" aria-label="${esc(label)}">${cells}</div>`;
  };
  const table = `<div class="fc-tab" role="list">${head}${x.rows.map(row).join('')}</div>`;
  const src = `<div class="small muted fc-src">Prognos från Open-Meteo för mitten av jaktens område${x.live ? ', resten av dagen' : ''}. Pilarna visar vart vinden blåser. Nedtonad procent: risken för nederbörd.</div>`;
  if(mode === 'card'){
    const open = fc.open[k] ? ' open' : '';
    return `<details class="fc-box" data-hk="${esc(k)}"${open}><summary><span class="fc-i">${fcArrow(s.dir)}</span> Väder ${esc(when)}: ${esc(weather)}${weather ? ', ' : ''}${windTxt}</summary>${table}${src}</details>`;
  }
  const sun = sunTimes(x.day, x.p.lat, x.p.lng);
  const sunTxt = sun.polar ? '' : ` Solen går upp ${hm(sun.rise)} och ned ${hm(sun.set)}.`;
  return `<div class="fc-sum">${esc(fmtDay(x.day))} ${esc(when)}: ${esc(weather)}${weather ? '.' : ''} <span class="fc-i">${fcArrow(s.dir)}</span> ${windTxt.charAt(0).toUpperCase() + windTxt.slice(1)}.${sunTxt}</div>
    ${table}${src}
    ${x.live ? '' : `<div class="btnrow"><button class="btn sm" type="button" data-fcmap>Visa vinden kl. ${pad2(sel.h)} på kartan</button></div>`}`;
}
/* Ritar om rutorna för en prognos när den är hämtad, utan att rita om resten av panelen eller dialogen. */
function fcPaint(key){
  for(const el of $$('.fc[data-fc]')){
    if(el.dataset.fc !== key) continue;
    const g = cloud.groups[el.dataset.g], hunt = g && (g.hunts || {})[el.dataset.h];
    if(hunt) el.innerHTML = fcInner(g, el.dataset.h, hunt, el.dataset.mode);
  }
  if(planMap.on) planMapRender();
}
document.addEventListener('toggle', e => { const d = e.target; if(d.matches && d.matches('details.fc-box')) fc.open[d.dataset.hk] = d.open; }, true);
document.addEventListener('click', e => {
  const box = e.target.closest && e.target.closest('.fc[data-fc]'); if(!box) return;
  const b = e.target.closest('[data-fch],[data-fcr],[data-fcmap]'); if(!b) return;
  const g = cloud.groups[box.dataset.g], hid = box.dataset.h, hunt = g && (g.hunts || {})[hid]; if(!hunt) return;
  if('fcr' in b.dataset){ delete fc.cache[box.dataset.fc]; fcGet(g, hid, hunt); fcPaint(box.dataset.fc); }
  else if('fch' in b.dataset){ fc.sel[g.id + '/' + hid] = +b.dataset.fch; fcPaint(box.dataset.fc); }
  else planMapStart(g, hid);
});

/* Placera skyttar på kartan: pilarna visar prognosens vind för vald timme (inte under en pågående jakt,
   då visar de vinden just nu). Raden i listen väljer timme. */
function fcMapRowHtml(g, hid, hunt){
  if(huntLive(hunt)) return '';
  const x = fcGet(g, hid, hunt);
  if(x.far) return `<div class="small muted">Väderprognosen kommer ${esc(fmtDay(fcIso(dayMs(x.day) - (FC_DAYS - 1) * 864e5)))}.</div>`;
  if(!x.rows) return `<div class="small muted">${x.err ? 'Väderprognosen kunde inte hämtas.' : 'Hämtar väderprognosen …'}</div>`;
  const r = fcSel(g, hid, x.rows), i = x.rows.indexOf(r);
  return `<div class="pm-wind"><button class="iconbtn" type="button" data-fcs="-1" aria-label="Timmen före"${i <= 0 ? ' disabled' : ''}>‹</button>
    <span class="fc-w">${fcArrow(r.dir)} Prognos kl. ${pad2(r.h)}: vind från <b>${dirName(r.dir)}</b> ${Math.round(r.speed)} m/s${r.gust != null ? `, byar ${Math.round(r.gust)}` : ''}</span>
    <button class="iconbtn" type="button" data-fcs="1" aria-label="Timmen efter"${i >= x.rows.length - 1 ? ' disabled' : ''}>›</button></div>`;
}
function fcMapStep(d){
  const g = cloud.groups[planMap.gid], hid = planMap.hid, hunt = g && (g.hunts || {})[hid]; if(!hunt) return;
  const x = fcGet(g, hid, hunt); if(!x.rows) return;
  const i = Math.max(0, Math.min(x.rows.length - 1, x.rows.indexOf(fcSel(g, hid, x.rows)) + d));
  fc.sel[g.id + '/' + hid] = x.rows[i].h; planMapRender();
}
function fcMapWind(){
  let w = null;
  if(planMap.on){
    const g = cloud.groups[planMap.gid], hunt = g && (g.hunts || {})[planMap.hid];
    if(hunt && !huntLive(hunt)){ const x = fcGet(g, planMap.hid, hunt); if(x.rows){ const r = fcSel(g, planMap.hid, x.rows); w = {dir:r.dir, speed:r.speed, gust:r.gust, h:r.h}; } }
  }
  const was = wind.fc; wind.fc = w;
  if(JSON.stringify(was || null) !== JSON.stringify(w)) windRender();
}
