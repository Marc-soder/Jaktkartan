/* ---------- Tidigare jakter ----------
   När en jakt avslutas sparas den i groups/<lag>/huntLog/<jakt>: namn, dag, start- och sluttid och vilka som deltog
   (de som svarat Jag deltar, och gästerna). Alla lagets medlemmar ser de tidigare jakterna i kalendern och under Statistik,
   med deltagare och fällt vilt (kills). Observationerna ligger i lagets arkiv (obsArchive), som bara jaktledare och admin
   läser. Jaktledare och admin kan i efterhand ändra namn och dag, lägga till och ta bort deltagare, och lägga till, ändra
   och ta bort observationer och fällt vilt. De kan också lägga till en jakt som har varit och ta bort en jakt helt. */
const HLOG_KEY = /^[A-Za-z0-9_-]{1,64}$/;
function hlogRec(x){
  const r = {name:String(x.name || '').trim().slice(0, 80) || 'Jakt', day:x.day};
  if(typeof x.starts === 'number' && isFinite(x.starts)) r.starts = x.starts;
  if(typeof x.ends === 'number' && isFinite(x.ends)) r.ends = x.ends;
  if(x.people && Object.keys(x.people).length) r.people = x.people;
  return r;
}
/* Deltagarna i en jakt som avslutas: de som svarat Jag deltar, och jaktens gäster */
function hlogPeople(g, hid){
  const out = {};
  for(const [u, r] of Object.entries((g.huntRsvp || {})[hid] || {})) if(r && !r.no && r.name && HLOG_KEY.test(u)) out[u] = {name:String(r.name).slice(0, 60)};
  for(const [u, v] of Object.entries(g.guests || {})) if(v && v.hid === hid && v.name && HLOG_KEY.test(u)) out[u] = {name:String(v.name).slice(0, 60), guest:true};
  return out;
}
const hlogPeopleList = l => Object.entries((l && l.people) || {}).filter(([, p]) => p && p.name).sort((a, b) => a[1].name.localeCompare(b[1].name, 'sv'));
const hlogKills = (g, hid) => Object.entries(g.kills || {}).filter(([, k]) => k && k.hid === hid && typeof k.t === 'number').sort((a, b) => a[1].t - b[1].t);
const hlogObs = (g, hid) => Object.entries(g.archive || {}).filter(([, o]) => o && o.hid === hid && o.kind !== 'kill' && typeof o.t === 'number').sort((a, b) => a[1].t - b[1].t);
/* Rättar upp det som saknas, en gång per lag och session (bara jaktledare och admin, som läser arkivet):
   - fällt vilt i arkivet som inte finns i statistiken (jakter som avslutades innan statistiken fanns) läggs till där, utan skytt,
   - jakter som har observationer i arkivet men inte finns bland de tidigare jakterna läggs till, med namnet Jakt och dagen
     för den första observationen. Namn och deltagare kan sedan fyllas i. */
function hlogBackfill(g){
  if(g.backfilled || g.kind !== 'member' || !fb || !canLeadGroup(g) || !g.archive || !g.killsLoaded || !g.logLoaded) return;
  g.backfilled = true;
  const kills = {}, logs = {}, first = {};
  for(const [k, o] of Object.entries(g.archive)){
    if(!o || typeof o.t !== 'number' || typeof o.sp !== 'string') continue;
    if(o.hid && HLOG_KEY.test(o.hid) && !g.huntLog[o.hid] && !(g.hunts || {})[o.hid]) first[o.hid] = Math.min(first[o.hid] || Infinity, o.t);
    if(o.kind === 'kill' && !g.kills[k] && HLOG_KEY.test(k)) kills[k] = o;
  }
  for(const [hid, t] of Object.entries(first)) logs[hid] = hlogRec({name:'Jakt', day:isoOf(new Date(t))});
  const ku = {};
  for(const [k, o] of Object.entries(kills)){ const l = o.hid && (g.huntLog[o.hid] || logs[o.hid]); ku[k] = killRec({sp:o.sp, n:o.n, t:o.t, hid:o.hid, hunt:l && l.name !== 'Jakt' ? l.name : ''}); }
  const nk = Object.keys(ku).length, nl = Object.keys(logs).length;
  if(nk) fb.db.ref(`groups/${g.id}/kills`).update(ku).then(() => toast(`${nk === 1 ? 'Ett fällt vilt' : nk + ' fällda vilt'} från tidigare jakter lades till i statistiken för ${gname(g)}. Skytt, kön och ålder kan fyllas i under Statistik.`, 7000)).catch(() => {});
  if(nl) fb.db.ref(`groups/${g.id}/huntLog`).update(logs).catch(() => {});
}
/* Den öppna rutan för en tidigare jakt ritas om när något ändras i molnet (om man inte håller på att skriva i den). */
const hlogUi = {gid:null, hid:null};
function hlogRefresh(g){
  if(!hlogUi.hid || hlogUi.gid !== g.id || !modalEl || !modalEl.querySelector('#hlogBox')) return;
  const ae = document.activeElement; if(ae && modalEl.contains(ae) && /INPUT|SELECT|TEXTAREA/.test(ae.tagName)) return;
  openHuntLog(g.id, hlogUi.hid);
}
/* Under Statistik: jaktårets tidigare jakter */
function hlogListHtml(g, season){
  if(g.logErr) return '';
  const ls = Object.entries(g.huntLog || {}).filter(([, l]) => l && l.day && seasonOf(new Date(l.day + 'T12:00').getTime()) === season).sort((a, b) => b[1].day.localeCompare(a[1].day) || (b[1].starts || 0) - (a[1].starts || 0));
  let h = `<div class="lbl">Jakter</div>`;
  if(!ls.length) return h + `<p class="note" style="margin-top:0">Inga avslutade jakter jaktåret ${seasonName(season)}.${canLeadGroup(g) ? ' En jakt som har varit kan läggas till i kalendern.' : ''}</p>`;
  return h + ls.map(([hid, l]) => { const np = hlogPeopleList(l).length, nk = hlogKills(g, hid).reduce((n, [, k]) => n + (k.n || 1), 0);
    return `<button class="frow hlog-row" type="button" data-j="hlog" data-g="${esc(g.id)}" data-h="${esc(hid)}"><span class="fname"><b>${esc(l.name)}</b><br><span class="small muted">${esc(dayLabel(l.day))}${np ? ` · ${np} ${np === 1 ? 'deltagare' : 'deltagare'}` : ''}${nk ? ` · ${nk} fällt` : ''}</span></span><span class="small muted">Visa ›</span></button>`; }).join('');
}
const hlogTime = t => new Date(t).toLocaleString('sv-SE', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'});
function hlogHtml(g, hid, l){
  const lead = canLeadGroup(g), people = hlogPeopleList(l), kills = hlogKills(g, hid), obs = hlogObs(g, hid);
  const when = l.starts && l.ends ? `${fmtClock(l.starts)}–${fmtClock(l.ends)}` : l.ends ? 'slutade ' + fmtClock(l.ends) : '';
  const names = new Set(people.map(([, p]) => p.name)), cand = memberNames(g).filter(n => !names.has(n));
  let h = `<div id="hlogBox"><h2>${esc(l.name)}</h2><p class="small muted" style="margin-top:-6px">${esc(dayLabel(l.day))} ${l.day.slice(0, 4)}${when ? ' · ' + esc(when) : ''} · ${esc(gname(g))}</p>`;
  if(lead) h += `<details class="field hl-edit"><summary><span>Ändra namn och dag</span></summary><div class="row2" style="margin-top:8px"><label class="field"><span>Namn</span><input class="input" id="hlName" maxlength="80" value="${esc(l.name)}"></label>
    <label class="field"><span>Dag</span><input class="input" id="hlDay" type="date" max="${todayISO()}" value="${esc(l.day)}"></label></div><div class="btnrow"><button class="btn sm" type="button" data-hl="save">Spara</button></div></details>`;
  // Deltagare
  h += `<div class="lbl">Deltagare (${people.length})</div>`;
  h += people.length ? `<div class="hl-people">${people.map(([pk, p]) => `<span class="hl-p">${esc(p.name)}${p.guest ? ' <span class="muted">(gäst)</span>' : ''}${lead ? `<button class="hl-x" type="button" data-hl="p-del" data-p="${esc(pk)}" aria-label="Ta bort ${esc(p.name)}">×</button>` : ''}</span>`).join('')}</div>`
    : '<p class="note" style="margin-top:0">Inga deltagare är sparade.</p>';
  if(lead) h += `<div class="addrow"><input class="input" id="hlPerson" maxlength="60" list="hlPeople" placeholder="Lägg till deltagare" autocomplete="off" aria-label="Deltagare att lägga till"><datalist id="hlPeople">${cand.map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist><button class="btn sm" type="button" data-hl="p-add">Lägg till</button></div>`;
  // Fällt vilt
  h += `<div class="lbl">Fällt vilt (${kills.reduce((n, [, k]) => n + (k.n || 1), 0)})</div>`;
  h += kills.length ? kills.map(([kid, k]) => { const kt = killText(Object.assign({}, k, {n:1}));
    return `<div class="frow stat-row"><span class="fname"><b>${esc(spName(k.sp))}</b>${k.n > 1 ? ' × ' + k.n : ''}<br><span class="small muted">${esc(hlogTime(k.t))}${kt ? ' · ' + esc(kt) : ''}</span></span>${lead ? `<button class="btn sm" type="button" data-hl="k-edit" data-k="${esc(kid)}">Ändra</button><button class="btn sm ghost" type="button" data-hl="k-del" data-k="${esc(kid)}">Ta bort</button>` : ''}</div>`; }).join('')
    : '<p class="note" style="margin-top:0">Inget fällt vilt.</p>';
  // Observationer (bara jaktledare och admin läser arkivet)
  if(lead){
    h += `<div class="lbl">Observationer (${obs.length})</div>`;
    h += g.archive ? (obs.length ? obs.map(([oid, o]) => `<div class="frow"><span class="fname"><b>${esc(spName(o.sp))}</b>${o.n > 1 ? ' × ' + o.n : ''}<br><span class="small muted">${esc(hlogTime(o.t))}</span></span><button class="btn sm" type="button" data-hl="o-edit" data-k="${esc(oid)}">Ändra</button><button class="btn sm ghost" type="button" data-hl="o-del" data-k="${esc(oid)}">Ta bort</button></div>`).join('')
      : '<p class="note" style="margin-top:0">Inga observationer.</p>') : '<p class="note" style="margin-top:0">Hämtar observationerna …</p>';
    h += `<div class="btnrow"><button class="btn sm" type="button" data-hl="o-add">Lägg till observation</button><button class="btn sm" type="button" data-hl="k-add">Lägg till fällt vilt</button></div>`;
  } else h += '<p class="note">Observationerna under jakten ser jaktledare och admin. De syns i värmekartan.</p>';
  h += `<div class="actions">${lead ? '<button class="btn danger" type="button" data-hl="del">Ta bort jakten</button>' : ''}<button class="btn ghost grow" type="button" data-hl="close">Stäng</button></div></div>`;
  return h;
}
function openHuntLog(gid, hid){
  const g = cloud.groups[gid], l = g && (g.huntLog || {})[hid];
  if(!l){ toast('Jakten finns inte längre.'); return; }
  hlogUi.gid = gid; hlogUi.hid = hid;
  const back = () => openHuntLog(gid, hid), ref = p => fb.db.ref(`groups/${gid}/${p}`);
  openModal(hlogHtml(g, hid, l), m => {
    m.addEventListener('click', e => {
      const b = e.target.closest('[data-hl]'); if(!b) return;
      const a = b.dataset.hl, k = b.dataset.k, cur = (g.huntLog || {})[hid]; if(!cur && a !== 'close') return;
      if(a === 'close'){ hlogUi.hid = null; closeModal(); }
      else if(a === 'save'){
        const name = m.querySelector('#hlName').value.trim(), day = m.querySelector('#hlDay').value;
        if(!name){ toast('Skriv ett namn.'); return; }
        if(!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > todayISO()){ toast('Välj en dag som har varit.'); return; }
        // Jaktens namn står också på det fällda viltet i statistiken
        const up = {[`huntLog/${hid}/name`]: name.slice(0, 80), [`huntLog/${hid}/day`]: day};
        for(const [kid] of hlogKills(g, hid)) up[`kills/${kid}/hunt`] = name.slice(0, 60);
        fb.db.ref(`groups/${gid}`).update(up).then(() => { toast('Ändringen är sparad.'); back(); }).catch(fail());
      }
      else if(a === 'p-add'){
        const name = m.querySelector('#hlPerson').value.trim(); if(!name){ toast('Skriv ett namn.'); return; }
        if(hlogPeopleList(cur).some(([, p]) => p.name.toLowerCase() === name.toLowerCase())){ toast(`${name} är redan med.`); return; }
        const mem = Object.entries(g.members || {}).find(([u, x]) => x && x.name === name && HLOG_KEY.test(u)), pk = mem && !(cur.people || {})[mem[0]] ? mem[0] : 'p' + uid();
        ref(`huntLog/${hid}/people/${pk}`).set({name:name.slice(0, 60)}).then(back).catch(fail());
      }
      else if(a === 'p-del') ref(`huntLog/${hid}/people/${b.dataset.p}`).remove().then(back).catch(fail());
      else if(a === 'k-del' || a === 'o-del') confirmClick(b, 'Bekräfta', () => fb.db.ref(`groups/${gid}`).update({[`kills/${k}`]: null, [`obsArchive/${k}`]: null}).then(() => { toast(a === 'k-del' ? 'Det fällda viltet är borttaget.' : 'Observationen är borttagen.'); back(); }).catch(fail()));
      else if(a === 'k-edit' || a === 'o-edit'){
        const kill = a === 'k-edit', o = (g.archive || {})[k], rec = kill ? Object.assign({}, (g.kills || {})[k]) : Object.assign({}, o);
        if(!rec.sp){ toast('Den finns inte längre.'); return; }
        openLateObsForm(g, o && typeof o.lat === 'number' ? o : null, kill ? 'kill' : 'obs', {key:k, rec, hid, hunt:cur.name, after:back});
      }
      else if(a === 'o-add' || a === 'k-add') startLateObs(g, a === 'k-add' ? 'kill' : 'obs', {hid, hunt:cur.name, t:cur.starts || new Date(cur.day + 'T12:00').getTime(), after:back});
      else if(a === 'del'){
        const kills = hlogKills(g, hid), obs = Object.entries(g.archive || {}).filter(([, o]) => o && o.hid === hid);
        const n = new Set([...kills.map(([x]) => x), ...obs.map(([x]) => x)]).size;
        confirmClick(b, n ? `Ta bort med ${n} ${n === 1 ? 'registrering' : 'registreringar'}?` : 'Bekräfta', () => {
          const up = {[`huntLog/${hid}`]: null}; for(const [x] of kills) up[`kills/${x}`] = null; for(const [x] of obs) up[`obsArchive/${x}`] = null;
          fb.db.ref(`groups/${gid}`).update(up).then(() => { hlogUi.hid = null; closeModal(); toast(`Jakten ”${cur.name}” är borttagen${n ? ', med dess observationer och fällda vilt' : ''}.`); }).catch(fail());
        });
      }
    });
  });
}
/* Ändra fällt vilt från statistiken */
function killEdit(g, kid){
  const k = (g.kills || {})[kid]; if(!k) return;
  const o = (g.archive || {})[kid], l = k.hid && (g.huntLog || {})[k.hid];
  openLateObsForm(g, o && typeof o.lat === 'number' ? o : null, 'kill', {key:kid, rec:Object.assign({}, k), hid:k.hid, hunt:k.hunt || (l && l.name) || ''});
}
/* Kalendern: tidigare jakter i lagen man är medlem i. [{g, hid, l, day, me}] */
function calPast(){
  const out = [];
  if(typeof cloud === 'undefined') return out;
  for(const g of Object.values(cloud.groups)){
    if(g.kind !== 'member' || !g.meta) continue;
    for(const [hid, l] of Object.entries(g.huntLog || {})) if(l && l.day && !(g.hunts || {})[hid]) out.push({g, hid, l, day:l.day, me:(l.people || {})[myUid()] ? 'was' : ''});
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || (a.l.starts || 0) - (b.l.starts || 0));
}
function hlogCalRow(x){
  const [, mo, d] = x.day.split('-').map(Number), np = hlogPeopleList(x.l).length, nk = hlogKills(x.g, x.hid).reduce((n, [, k]) => n + (k.n || 1), 0);
  return `<div class="cal-row st-done">
    <button class="cal-date" type="button" data-c="hlog" data-g="${esc(x.g.id)}" data-h="${esc(x.hid)}" aria-label="Visa ${esc(x.l.name)}"><b>${d}</b><span>${MON[mo - 1]}</span></button>
    <div class="cal-info"><button class="cal-name" type="button" data-c="hlog" data-g="${esc(x.g.id)}" data-h="${esc(x.hid)}">${esc(x.l.name)}</button>
      <div class="small muted">${esc(dayLabel(x.day))} · ${np} ${np === 1 ? 'deltagare' : 'deltagare'}${nk ? ` · ${nk} fällt` : ''} · ${esc(gname(x.g))}</div>
      <div class="cal-tags"><span class="tag done">Genomförd</span>${x.me ? '<span class="tag me going">Du var med</span>' : ''}</div>
      <div class="btnrow cal-btns"><button class="btn sm" type="button" data-c="hlog" data-g="${esc(x.g.id)}" data-h="${esc(x.hid)}">Visa jakten</button></div></div></div>`;
}
/* En jakt som har varit men inte finns i appen (t.ex. från innan appen användes) läggs till från kalendern */
function hlogNewPast(g, day){
  askText('Lägg till jakt som har varit', 'Jaktens namn', '', 'Lägg till', name => {
    const hid = 'h' + uid();
    fb.db.ref(`groups/${g.id}/huntLog/${hid}`).set(hlogRec({name, day})).then(() => openHuntLog(g.id, hid)).catch(fail('Det gick inte att spara. Bara jaktledare och admin kan lägga till jakter.'));
  }, 80);
}
