/* ---------- Jaktplan ----------
   Jaktledaren planerar en jakt innan den startar (och kan ändra under jakten):
   - vem som står på vilket pass, för hela jakten eller för varje såt, för hand eller genom lottning
   - om passen är lättillgängliga och om hagel eller kula passar bäst, och vad deltagarna har med sig
   - förbjudna skjutriktningar för varje pass (16 kompassriktningar)
   - såtar, ritade som ytor på kartan, i den ordning de ska drivas
   - vägar för hundförare och drevkarlar, med vem som går
   - samlingsplatser för återsamling efter en såt
   Planen ligger i groups/<lag>/huntPlan/<jakt>. Lagets medlemmar och jaktens gäster ser den, även före start.
   Bara jaktledare och admin ändrar den. Den tas bort när jakten avslutas. */
var planLayer = null;
const PLAN_R = 150;   // meter, längden på de röda sektorerna för förbjudna skjutriktningar
const ROUTE_KIND = {hund:{name:'Hundförare', color:'#db2777'}, drev:{name:'Drevkarl', color:'#6d28d9'}};
const DRIVE_STYLE = {color:'#166534', weight:2.5, dashArray:'8 6', fillColor:'#22c55e', fillOpacity:.08};
/* Varje såt har en egen färg efter sin plats i ordningen (1 grön, 2 blå, 3 senap, ...), på kartan, i etiketterna och i siffrorna.
   Färgerna är mörka nog för vit text, och skiljer sig från hundförarens (rosa) och drevkarlens (violett) vägar. */
const DRIVE_COLORS = ['#15803d', '#1d4ed8', '#a16207', '#92400e', '#0e7490', '#581c87'];
const driveColor = i => DRIVE_COLORS[((i % DRIVE_COLORS.length) + DRIVE_COLORS.length) % DRIVE_COLORS.length];
const dcAttr = i => ` style="--dc:${driveColor(i)}"`;
const planUi = {gid:null, hid:null, open:{}};
const planMap = {on:false, gid:null, hid:null, did:null, view:false, layer:null};   // Placera skyttar på kartan (se planMapStart). view: bara titta (alla i jakten)
const planOf = (g, hid) => ((g && g.huntPlan) || {})[hid] || {};
const planOn = () => state.settings.planOn !== false;

/* Jakter jag deltar i som inte är slut: kommande och pågående. */
function planHunts(){
  const out = [], now = Date.now();
  for(const g of Object.values(cloud.groups)){
    for(const [hid, h] of Object.entries(g.hunts || {})){
      if(!h || !(h.expires > now)) continue;
      if(g.kind !== 'member' && !(g.guest && g.guest.hid === hid)) continue;
      out.push({g, hid, hunt:h});
    }
  }
  return out;
}
/* Passen i jaktens områden: pass och jakttorn (isStandType). Har jakten inga valda områden används lagets alla delade områden. */
function planAreaIds(g, hunt){ const a = Object.keys(hunt.areas || {}).filter(k => hunt.areas[k] === true); return a.length ? a : Object.keys(g.areas || {}); }
function planPasses(g, hunt){
  const ids = new Set(planAreaIds(g, hunt));
  return state.pins.filter(p => ids.has(p.areaId) && isStandType(typeById(p.typeId)))
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'sv', {numeric:true}));
}
/* Deltagare att välja bland: lagets medlemmar och jaktens gäster. */
function planPeople(g, hid){
  const out = [];
  const rs = (g.huntRsvp || {})[hid] || {};
  for(const [u, m] of Object.entries(g.members || {})) if(m) out.push({uid:u, name:m.name || 'Medlem', label:(going(rs[u]) ? '✓ ' : '') + (m.name || 'Medlem'), going:going(rs[u])});
  for(const [u, v] of Object.entries(g.guests || {})) if(v && v.hid === hid) out.push({uid:u, name:v.name || 'Gäst', label:'✓ ' + (v.name || 'Gäst') + ' (gäst)', going:true});
  // De som deltar först
  return out.sort((a, b) => (b.going - a.going) || a.name.localeCompare(b.name, 'sv'));
}

/* ---------- Såtar ----------
   En jakt kan delas upp i såtar som drivs en i taget, i den ordning jaktledaren bestämmer (ord). Varje såt är som en liten
   jakt: den har egna pass (drives/<såt>/pass/<pass> = {who, uid, ok}) och egna vägar för hundförare och drevkarlar
   (routes/<väg>.drive). Jaktledaren startar och bryter såtarna: cur = {did, on, t}, och en bruten såt får done = tiden.
   När en såt bryts skickas "Såten är bruten, patron ur." i chatten. Sedan kan jaktledaren kalla till återsamling vid en av
   planens samlingsplatser (meets): call = {mid, name, lat, lng, t}, och alla får en hänvisning att navigera dit.
   Förbjudna skjutriktningar sparas på passet (nålens no) och gäller i alla jakter. En jakt kan ändra dem för just den
   jakten (stands/<pass>.no, även 0 = inga), och det gäller då i alla såtar. Passet ändras inte.
   Utan såtar (eller om ingen såt har egna pass) gäller tilldelningen i stands för hela jakten, som tidigare. */
const ordOf = d => typeof d.ord === 'number' ? d.ord : -1;   // såtar från före ordningen kommer först
const driveList = plan => Object.entries(plan.drives || {}).filter(([, d]) => d && d.ring)
  .sort((a, b) => (ordOf(a[1]) - ordOf(b[1])) || String(a[1].name || '').localeCompare(String(b[1].name || ''), 'sv', {numeric:true}));
const perDrive = plan => driveList(plan).some(([, d]) => d.pass && Object.values(d.pass).some(s => s && (s.who || s.uid)));
/* Nästa såt: den som jaktledaren har valt (next, vilken såt som helst, även en bruten), annars den första som inte
   är bruten. Aldrig den som pågår. {did, d, on:false, n} eller null. */
function planNext(plan){
  const ds = driveList(plan), c = plan.cur, on = c && c.on ? c.did : null;
  let j = plan.next && plan.next !== on ? ds.findIndex(([k]) => k === plan.next) : -1;
  if(j < 0) j = ds.findIndex(([k, d]) => !d.done && k !== on);
  return j < 0 ? null : {did:ds[j][0], d:ds[j][1], on:false, n:j + 1};
}
/* Såten som gäller nu: den som pågår, annars nästa. {did, d, on, n} eller null. */
function planFocus(plan){
  const ds = driveList(plan); if(!ds.length) return null;
  const c = plan.cur, i = c && c.on ? ds.findIndex(([k]) => k === c.did) : -1;
  if(i >= 0) return {did:ds[i][0], d:ds[i][1], on:true, n:i + 1};
  return planNext(plan);
}
/* ---------- Jaktledaren på kartan ----------
   Trycker jaktledaren på en nål under en pågående jakt (ett pass, en parkering, vad som helst inom jaktens marker eller
   såtar) kan hen i nålens ruta göra en såt där nålen ligger till nästa såt, kalla till återsamling vid nålen, eller välja
   nålen som samling efter såten. Samlingsplatsen skapas av nålen (eller återanvänds om det redan finns en där). */
const planLeadHunts = () => planHunts().filter(x => huntLive(x.hunt) && x.g.kind === 'member' && canLeadGroup(x.g));
function planPinLead(el, p){
  const hs = planLeadHunts(), ll = L.latLng(p.lat, p.lng);
  for(const {g, hid, hunt} of hs){
    const plan = planOf(g, hid), ds = driveList(plan), f = planFocus(plan), nx = planNext(plan), on = f && f.on ? f : null, after = on || nx;
    const inDs = ds.map(([did, d], i) => ({did, d, i})).filter(x => inRing(ll, parseBorder(x.d.ring)));
    if(!planAreaIds(g, hunt).includes(p.areaId) && !inDs.length) continue;
    let b = inDs.filter(x => !(on && on.did === x.did) && !(nx && nx.did === x.did))
      .map(x => `<button class="btn sm" type="button" data-pk="next" data-d="${esc(x.did)}">Nästa såt: ${x.i + 1}. ${esc(driveName(x.d))}</button>`).join('');
    if(!on) b += `<button class="btn sm primary" type="button" data-pk="call">Återsamling här</button>`;
    if(after) b += `<button class="btn sm" type="button" data-pk="meet" data-d="${esc(after.did)}">Samling här efter ${esc(driveName(after.d))}</button>`;
    const sec = h(`<div class="pp-lead"><div class="lbl">Jaktledare${hs.length > 1 ? ' · ' + esc(hunt.name) : ''}</div><div class="pbtns">${b}</div></div>`);
    sec.addEventListener('click', e => { const t = e.target.closest('[data-pk]'); if(!t) return; map.closePopup(); planPinAct(g.id, hid, p, t.dataset.pk, t.dataset.d); });
    el.appendChild(sec);
  }
}
/* Samlingsplatsen vid nålen: en som redan finns inom 15 m, annars en ny med nålens namn. Ger [mid, plats]. */
function planMeetAt(g, hid, p){
  const hit = Object.entries(planOf(g, hid).meets || {}).find(([, m]) => m && distM(m, p) < 15);
  if(hit) return Promise.resolve(hit);
  const t = typeById(p.typeId), mid = 'm-' + uid(), m = {name:String(p.name || (t && t.name) || 'Samlingsplats').slice(0, 60), lat:p.lat, lng:p.lng};
  return planRef(g, hid, 'meets/' + mid).set(m).then(() => [mid, m]);
}
function planPinAct(gid, hid, p, k, did){
  const g = cloud.groups[gid]; if(!g) return;
  if(k === 'next') driveSetNext(g, hid, did);
  else if(k === 'call') planMeetAt(g, hid, p).then(([mid, m]) => driveCall(g, hid, mid, m)).catch(fail());
  else if(k === 'meet') planMeetAt(g, hid, p).then(([mid, m]) => planRef(g, hid, `drives/${did}/meet`).set(mid)
    .then(() => toast(`Efter ${driveName((planOf(g, hid).drives || {})[did] || {})} samlas alla vid ${m.name}.`))).catch(fail());
}
/* Rutan när jaktledaren trycker på en såts namn på kartan. */
function drivePopup(gid, hid, did){
  const g = cloud.groups[gid], plan = g ? planOf(g, hid) : {}, d = (plan.drives || {})[did];
  if(!g || !d) return h('<div class="pp"><div class="pnote">Såten finns inte längre.</div></div>');
  const ds = driveList(plan), i = ds.findIndex(([k]) => k === did), f = planFocus(plan), nx = planNext(plan), on = f && f.on;
  const me = on && f.did === did, ms = Object.entries(plan.meets || {}).filter(([, m]) => m), cur = d.meet && (plan.meets || {})[d.meet] ? d.meet : '', st = driveStatus(plan, f, did, d);
  const el = h(`<div class="pp drive-pp"><h4>${i + 1}. ${esc(driveName(d))}</h4>${st ? `<div class="small muted">${esc(st)}</div>` : ''}
    <div class="pbtns">${me ? '<button class="btn sm danger" type="button" data-dk="stop">Bryt såten</button>'
      : `${on ? '' : '<button class="btn sm primary" type="button" data-dk="start">Starta såten</button>'}${nx && nx.did === did ? '' : '<button class="btn sm" type="button" data-dk="next">Gör till nästa såt</button>'}`}</div>
    ${ms.length ? `<label class="field"><span>Samling efter såten</span><select class="input" data-dk="meet" aria-label="Samling efter ${esc(driveName(d))}"><option value="">Ingen</option>${ms.map(([mid, m]) => `<option value="${esc(mid)}"${mid === cur ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>`
      : '<div class="small muted">Tryck på en nål och välj Samling här för att välja samlingsplats.</div>'}</div>`);
  el.addEventListener('click', e => {
    const b = e.target.closest('button[data-dk]'); if(!b) return;
    const k = b.dataset.dk, G = cloud.groups[gid]; if(!G) return;
    if(k === 'start'){ map.closePopup(); driveStart(G, hid, did); }
    else if(k === 'next'){ map.closePopup(); driveSetNext(G, hid, did); }
    else if(k === 'stop') confirmClick(b, 'Bekräfta: bryt såten', () => { map.closePopup(); driveStop(G, hid); });
  });
  const sel = el.querySelector('select[data-dk=meet]');
  if(sel) sel.addEventListener('change', () => { const G = cloud.groups[gid]; if(G) planRef(G, hid, `drives/${did}/meet`).set(sel.value || null).then(() => toast(sel.value ? `Samling efter såten: ${sel.selectedOptions[0].textContent}.` : 'Ingen samling efter såten.')).catch(fail()); });
  return el;
}
/* Jaktledaren väljer vilken såt som är nästa. Den gäller tills den startar. */
function driveSetNext(g, hid, did){
  const d = (planOf(g, hid).drives || {})[did]; if(!d) return;
  planRef(g, hid, 'next').set(did).then(() => toast(`Nästa såt: ${driveName(d)}.`)).catch(fail());
}
/* Vem som står var just nu: i såten som gäller om jakten har pass per såt, annars för hela jakten.
   Jaktens egna förbjudna riktningar kommer alltid från stands (no finns bara om jakten har ändrat dem, se noOf).
   {pass: {who, uid, ok, no}} */
function planStands(plan){
  const base = plan.stands || {}, out = {};
  for(const [pid, s] of Object.entries(base)) if(s && typeof s.no === 'number') out[pid] = {no:s.no};
  const src = perDrive(plan) ? (((planFocus(plan) || {}).d || {}).pass || {}) : base;
  for(const [pid, s] of Object.entries(src)) if(s && (s.who || s.uid)) out[pid] = Object.assign(out[pid] || {}, {who:s.who, uid:s.uid, ok:s.ok});
  return out;
}
/* Vägarna som gäller nu: de som hör till såten som gäller, och de som inte hör till någon såt. [[id, väg]] */
function focusRoutes(plan){
  const f = planFocus(plan), drives = plan.drives || {};
  return Object.entries(plan.routes || {}).filter(([, r]) => r && ROUTE_KIND[r.kind] && (!r.drive || !drives[r.drive] || (f && r.drive === f.did)));
}
const driveName = d => (d && d.name) || 'Såten';

/* ---------- Passens egenskaper och deltagarnas utrustning ----------
   Ett pass kan vara lättillgängligt (nålen har easy) och ha hagel eller kula som förstahandsval (nålen har ammo).
   Jaktledaren för in vad deltagarna har med sig: groups/<lag>/gear/<uid> = {name, gun:'hagel'|'kula'|'both', easy}.
   Placeras någon på ett pass som inte passar visas en varning, och jaktledaren kan godkänna placeringen ändå (ok). */
const GUN = {hagel:'Hagel', kula:'Kula', both:'Hagel och kula'};
const AMMO = {hagel:'hagel', kula:'kula'};
const gearOf = (g, u) => u ? (((g && g.gear) || {})[u] || null) : null;
function passIssues(g, p, u, name){
  const x = gearOf(g, u), out = []; if(!x || !p) return out;
  const pn = p.name || 'Passet', n = name || x.name || 'Deltagaren';
  if(x.easy && !p.easy) out.push(`${n} behöver ett lättillgängligt pass, men ${pn} är inte markerat som lättillgängligt.`);
  if(p.ammo === 'kula' && x.gun === 'hagel') out.push(`${pn} är ett pass för kula, men ${n} har bara hagel.`);
  if(p.ammo === 'hagel' && x.gun === 'kula') out.push(`${pn} är ett pass för hagel, men ${n} har bara kula.`);
  return out;
}
const passTags = p => [p.easy ? 'lättillgängligt' : '', AMMO[p.ammo] || ''].filter(Boolean).join(' · ');
/* Varning under en tilldelning i planeringen */
function warnHtml(g, p, s){
  const is = s && s.uid ? passIssues(g, p, s.uid, s.who) : [];
  if(!is.length) return '';
  return s.ok ? `<div class="pwarn ok">Godkänd avvikelse: ${esc(is.join(' '))}</div>` : `<div class="pwarn">⚠ ${esc(is.join(' '))}</div>`;
}
/* Lottning: slumpar deltagarna på passen. Den som behöver ett lättillgängligt pass lottas först, sedan den som bara har
   ett vapen, och var och en får i första hand ett pass som passar. {out: {pass: person}, left: [personer utan pass]} */
function lottery(g, passes, people){
  const rnd = n => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
  const shuffle = a => { for(let i = a.length - 1; i > 0; i--){ const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pri = u => { const x = gearOf(g, u.uid); return !x ? 2 : x.easy ? 0 : x.gun && x.gun !== 'both' ? 1 : 2; };
  const us = shuffle(people.slice()).sort((a, b) => pri(a) - pri(b)), free = shuffle(passes.slice()), out = {}, left = [];
  for(const u of us){
    if(!free.length){ left.push(u); continue; }
    let i = free.findIndex(p => !passIssues(g, p, u.uid, u.name).length);
    if(i < 0) i = 0;
    out[free[i].id] = u; free.splice(i, 1);
  }
  return {out, left};
}

/* Förbjudna riktningar sparas som en bitmask: bit i = riktningen DIR16[i] (i * 22,5° medurs från norr, ± 11,25°). */
function maskRuns(no){
  no = no || 0; if(!no) return []; if(no === 0xffff) return [[0, 16]];
  let s = 0; while(no & (1 << s)) s++;   // börja på en tillåten riktning så att en sektor över norr hålls ihop
  const runs = []; let cur = null;
  for(let k = 1; k <= 16; k++){
    const i = (s + k) % 16;
    if(no & (1 << i)){ if(cur) cur[1]++; else cur = [i, 1]; }
    else if(cur){ runs.push(cur); cur = null; }
  }
  if(cur) runs.push(cur);
  return runs;
}
/* Riktningarna i läsordning: medurs, sektor för sektor (t.ex. NNV, N, NNO). */
const maskDirs = no => maskRuns(no).flatMap(([i, n]) => Array.from({length:n}, (x, k) => DIR16[(i + k) % 16]));
/* Passets egna förbjudna riktningar (nålens no), 0 om det inte har några */
const pinNo = p => p && Number.isInteger(p.no) && p.no > 0 && p.no <= 0xffff ? p.no : 0;
/* Förbjudna riktningar för ett pass i en jakt: jaktens egna om jakten har ändrat dem (även 0 = inga), annars passets. */
const noOf = (s, p) => s && typeof s.no === 'number' ? s.no : pinNo(p);
/* Tårtbit från punkten c, från och till i grader medurs från norr, radie r meter. */
function sectorPts(c, from, to, r){
  const pts = [[c.lat, c.lng]], n = Math.max(2, Math.ceil((to - from) / 5));
  const dLat = r / 111320, dLng = r / (111320 * Math.cos(c.lat * Math.PI / 180));
  for(let k = 0; k <= n; k++){ const a = (from + (to - from) * k / n) * Math.PI / 180; pts.push([c.lat + dLat * Math.cos(a), c.lng + dLng * Math.sin(a)]); }
  return pts;
}
const planLabel = (ll, cls, text, color, tap) => L.marker(ll, {icon:L.divIcon({className:'plan-lbl ' + cls, html:`<span${color ? ` style="--dc:${color}"` : ''}>${esc(text)}</span>`, iconSize:[0, 0]}), interactive:!!tap, keyboard:false, zIndexOffset:-500});
function routeStyle(kind, pts){
  const k = ROUTE_KIND[kind] || ROUTE_KIND.hund, o = {interactive:false};
  return [L.polyline(pts, Object.assign({color:'#ffffff', weight:6, opacity:.8}, o)), L.polyline(pts, Object.assign({color:k.color, weight:3, dashArray:'2 7', lineCap:'round', className:'plan-route ' + kind}, o))];
}

/* Mitt pass under en pågående jakt, med förbjudna riktningar (för kompassen). {mask, lat, lng} eller null. */
var planMine = null;
function findMyNoFire(){
  let mine = null;
  for(const {g, hid, hunt} of planHunts()){
    if(!huntLive(hunt)) continue;
    for(const [pid, s] of Object.entries(planStands(planOf(g, hid)))){
      if(!s || s.uid !== myUid()) continue;
      const p = pinById(pid), no = noOf(s, p); if(!p || !no) continue;
      mine = mine ? Object.assign(mine, {mask:mine.mask | no}) : {mask:no, lat:p.lat, lng:p.lng, name:p.name || 'Pass'};
    }
  }
  return mine;
}
/* Gäller bara nära passet (inom 300 m) eller när positionen inte är känd. */
const NOFIRE_NEAR = 300;
function myNoFireMask(){
  const m = planMine; if(!m) return 0;
  if(myPos && distM(myPos, m) > NOFIRE_NEAR) return 0;
  return m.mask;
}

/* ---------- Incheckning på passet ----------
   Under en pågående jakt checkas man in automatiskt när man är inom CHECK_IN meter från sitt pass, och ut när man är
   längre bort än CHECK_OUT (glappet gör att det inte slår av och på när GPS:en hoppar). Det går också för hand.
   Har man själv sagt att man lämnar passet checkas man inte in automatiskt igen förrän man har varit borta från det. */
const CHECK_IN = 40, CHECK_OUT = 100;
const checkState = {busy:{}, manualOut:{}, fail:{}};
// Nekas en automatisk incheckning görs inget nytt försök på en minut. Förut försökte appen igen vid varje position:
// skrivningen syntes först på telefonen och togs sedan tillbaka, GPS-intervallet byttes, telefonen gav en ny position,
// och allt ritades om ungefär tio gånger i sekunden (skärmen blinkade och knapparna gick inte att trycka på).
const CHECK_RETRY_MS = 60000;
const checkOf = (g, hid, u) => ((g.huntCheck || {})[hid] || {})[u || myUid()] || null;
/* Mina pass i pågående jakter: [{g, hid, p}] */
function myStands(){
  const out = [];
  for(const {g, hid, hunt} of planHunts()){
    // Bara jaktens deltagare checkar in (de andra får varken läsa eller skriva incheckningarna)
    if(!huntLive(hunt) || !inHunt(g, hid)) continue;
    for(const [pid, s] of Object.entries(planStands(planOf(g, hid)))){ const p = s && s.uid === myUid() ? pinById(pid) : null; if(p) out.push({g, hid, p}); }
  }
  return out;
}
/* Incheckad på ett pass i en pågående jakt: positionen mäts och skickas då glesare (natGpsWant, gpsPos). */
const checkedIn = () => planHunts().some(({g, hid, hunt}) => huntLive(hunt) && !!(checkOf(g, hid) || {}).in);
function checkSet(g, hid, pid, inside, manual){
  diagHit(inside ? 'checkar in (skrivs)' : 'checkar ut (skrivs)');
  setTimeout(() => { if(typeof powerUpdate === 'function') powerUpdate(); }, 1500);
  const p = pinById(pid), key = g.id + '/' + hid;
  if(manual) checkState.manualOut[key] = !inside;
  checkState.busy[key] = Date.now();
  // Har jakten pass per såt står man på passet i såten som gäller: reglerna kontrollerar det mot drives/<did>/pass
  const plan = planOf(g, hid), f = perDrive(plan) ? planFocus(plan) : null, val = {pid, in:!!inside, t:Date.now(), name:myName()};
  if(f && f.did) val.did = f.did;
  return fb.db.ref(`groups/${g.id}/huntCheck/${hid}/${myUid()}`).set(val)
    .then(() => { delete checkState.fail[key]; toast(inside ? `Du är incheckad på ${p ? p.name || 'passet' : 'passet'}.` : `Du har checkat ut från ${p ? p.name || 'passet' : 'passet'}.`, 4000); })
    .catch(() => { checkState.fail[key] = Date.now(); diagHit('incheckning nekas'); if(manual) toast('Kunde inte checka in. Pågår jakten, och är du tilldelad passet?', 5000); })
    // En position som kom medan en automatisk skrivning pågick hoppades över: pröva igen nu (nekas den väntar fail i stället).
    // Inte efter en incheckning för hand, som ska gälla även om GPS:en säger att man är en bit bort.
    .finally(() => { checkState.busy[key] = 0; if(!manual) setTimeout(checkPass, 0); });
}
/* Knappen på kartan: Checka in när man är nära sitt pass (inom CHECK_OUT), och Checka ut när man är incheckad.
   Syns i alla flikar, så att man inte behöver leta upp jaktkortet. Utcheckningen kräver två tryck. */
function renderCheckChip(){
  const b = $('#checkChip'); if(!b) return;
  let show = null;
  if(fb && cloud.user) for(const {g, hid, p} of myStands()){
    const c = checkOf(g, hid), isIn = !!(c && c.in && c.pid === p.id), d = myPos ? distM(myPos, p) : Infinity;
    if(isIn){ show = {g, hid, p, isIn}; break; }
    if(d <= CHECK_OUT && !show) show = {g, hid, p, isIn};
  }
  const hide = !show || drawing || placing;
  if(b.hidden !== hide) b.hidden = hide;
  if(hide) return;
  if(b.classList.contains('armed')) return;   // väntar på andra trycket för att checka ut
  const txt = show.isIn ? `✓ Incheckad · Checka ut` : `Checka in på ${show.p.name || 'passet'}`;
  if(b.textContent !== txt) b.textContent = txt;
  b.classList.toggle('in', show.isIn);
  b.dataset.g = show.g.id; b.dataset.h = show.hid; b.dataset.p = show.p.id; b.dataset.in = show.isIn ? '1' : '';
}
$('#checkChip').addEventListener('click', e => {
  const b = e.currentTarget, g = cloud.groups[b.dataset.g]; if(!g) return;
  if(b.dataset.in) confirmClick(b, 'Tryck igen för att checka ut', () => { checkSet(g, b.dataset.h, b.dataset.p, false, true); b.classList.remove('armed'); });
  else checkSet(g, b.dataset.h, b.dataset.p, true, true);
});
/* Körs vid varje ny position, och när jakter och planer ändras. */
function checkPass(){
  renderCheckChip();
  if(!fb || !cloud.user || !myPos) return;
  for(const {g, hid, p} of myStands()){
    const key = g.id + '/' + hid, cur = checkOf(g, hid), d = distM(myPos, p);
    if(checkState.busy[key] && Date.now() - checkState.busy[key] < 10000) continue;
    if(checkState.fail[key] && Date.now() - checkState.fail[key] < CHECK_RETRY_MS) continue;
    if(d > CHECK_OUT) checkState.manualOut[key] = false;   // borta från passet: automatiken gäller igen
    const isIn = !!(cur && cur.in && cur.pid === p.id);
    if(!isIn && d <= CHECK_IN && !checkState.manualOut[key]) checkSet(g, hid, p.id, true, false);
    else if(isIn && d > CHECK_OUT) checkSet(g, hid, p.id, false, false);
  }
}
/* Jaktledaren och admin får besked när någon kommer på plats, och när alla tilldelade pass är bemannade. */
function checkNotify(g, hid, prev){
  if(!prev || g.kind !== 'member' || !canLeadGroup(g)) return;   // inte vid första hämtningen
  const now = g.huntCheck[hid] || {}, msgs = [];   // en enda avisering, så att ingen skriver över en annan
  for(const [u, c] of Object.entries(now)){
    if(!c || u === myUid() || !c.in || (prev[u] && prev[u].in && prev[u].pid === c.pid)) continue;
    const p = pinById(c.pid);
    msgs.push(`${c.name || 'En deltagare'} är på plats på ${p ? p.name || 'passet' : 'passet'}.`);
  }
  const hunt = (g.hunts || {})[hid], stands = planStands(planOf(g, hid));
  const assigned = hunt ? planPasses(g, hunt).filter(p => stands[p.id] && stands[p.id].uid) : [];
  const manned = list => assigned.every(p => Object.values(list).some(c => c && c.in && c.pid === p.id));
  if(assigned.length && manned(now) && !manned(prev)) msgs.push(`Alla ${assigned.length} pass är bemannade.`);
  if(msgs.length) toast(msgs.join(' '), 6000);
}
/* Status för ett pass i jaktkortet: på plats, lämnat, och när personen senast hördes av (positionen). */
function checkText(g, hid, p, s){
  if(!s || !s.uid) return '';
  const c = checkOf(g, hid, s.uid), pos = ((g.huntPos || {})[hid] || {})[s.uid];
  let t = '';
  if(c && c.pid === p.id) t = c.in ? ` <span class="check-ok">✓ på plats ${esc(fmtClock(c.t))}</span>` : ` <span class="check-out">lämnade ${esc(fmtClock(c.t))}</span>`;
  else t = ' <span class="muted">ej incheckad</span>';
  if(pos && pos.t) t += ` <span class="muted">· hörd ${esc(ago(pos.t))}</span>`;
  return t;
}

/* ---------- Planen på kartan ---------- */
function renderPlan(){
  diagHit('planen på kartan');
  renderCheckChip();
  if(!planLayer) planLayer = L.layerGroup().addTo(map);
  planMine = findMyNoFire();
  if(typeof renderCompass === 'function') renderCompass();
  renderDriveBar();
  const foc = planOn() ? driveFocusTargets() : [];
  driveFocus.key = planViewKey(foc);
  map.getContainer().classList.toggle('drive-focus', foc.length > 0);
  // Lagret byggs bara om när något som ritas har ändrats (renderPlan körs vid varje händelse från molnet)
  const sig = planSig(foc);
  if(sig !== planDrawn){
    planDrawn = sig; planLayer.clearLayers(); driveFocus.rings = [];
    if(planOn()) planDraw(foc);
  }
  planFocusPins();
  if(!planOn()) return;
  planMapRender();
  huntInfoRender();
}
/* Allt som planlagret ritas från: planerna, jakterna, incheckningarna, passens läge och riktningar, vem man är och vad som är i fokus. */
let planDrawn = null;
function planSig(foc){
  if(!planOn()) return 'av';
  return JSON.stringify([focusKey(foc), myUid(), planMap.on ? [planMap.gid, planMap.hid, planMap.did] : 0,
    planHunts().map(({g, hid, hunt}) => planShown(g, hid, hunt) ? [g.id, hid, hunt, Object.keys(g.areas || {}), planOf(g, hid), (g.huntCheck || {})[hid] || 0, huntLive(hunt), g.kind === 'member' && canLeadGroup(g)] : 0),
    state.pins.map(p => [p.id, p.lat, p.lng, p.no || 0, p.areaId || 0, isStandType(typeById(p.typeId))])]);
}
function planDraw(foc){
  if(foc.length) focusPanes();
  const pins = new Map(state.pins.map(p => [p.id, p]));
  for(const {g, hid, hunt} of planHunts()){
    if(!planShown(g, hid, hunt)) continue;
    const plan = planOf(g, hid), f = planFocus(plan), live = huntLive(hunt), lead = live && g.kind === 'member' && canLeadGroup(g);
    const ft = foc.find(x => x.g === g && x.hid === hid), top = ft ? {pane:'planTop'} : {};
    // Jaktledaren trycker på såtens namn på kartan för att starta eller bryta den, göra den till nästa och välja samling efter den
    const tap = (m, did) => lead ? m.on('click', e => { L.DomEvent.stopPropagation(e); L.popup({maxWidth:270}).setLatLng(m.getLatLng()).setContent(drivePopup(g.id, hid, did)).openOn(map); }) : m;
    driveList(plan).forEach(([did, d], i) => {
      const ring = parseBorder(d.ring); if(ring.length < 3) return;
      const emph = !!ft && ft.dids.has(did), c = driveColor(i);
      if(emph){
        driveFocus.rings.push(ring);
        L.polygon(ring, {pane:'planTop', interactive:false, className:'plan-drive emph', color:c, weight:4, opacity:1, fillColor:c, fillOpacity:.16}).addTo(planLayer);
        tap(planLabel(L.latLngBounds(ring).getCenter(), 'drive emph' + (lead ? ' tap' : ''), `${i + 1}. ${driveName(d)}${f && f.did === did && f.on ? ' · pågår' : ''}`, c, lead), did).addTo(planLayer);
        return;
      }
      // En bruten såt behåller sin färg men blir tunn och blek
      const focus = f && f.did === did, style = focus ? Object.assign({}, DRIVE_STYLE, {color:c, fillColor:c, weight:3.5, fillOpacity:.14}) : d.done ? {color:c, opacity:.55, weight:1.5, dashArray:'4 6', fillColor:c, fillOpacity:.03} : Object.assign({}, DRIVE_STYLE, {color:c, fillColor:c, weight:2.5, fillOpacity:.07});
      L.polygon(ring, Object.assign({interactive:false, className:'plan-drive' + (focus ? ' focus' : d.done ? ' done' : '')}, style)).addTo(planLayer);
      tap(planLabel(L.latLngBounds(ring).getCenter(), 'drive' + (focus ? ' focus' : d.done ? ' done' : '') + (lead ? ' tap' : ''), `${i + 1}. ${driveName(d)}${focus && f.on ? ' · pågår' : d.done ? ' · bruten' : ''}`, c, lead), did).addTo(planLayer);
    });
    for(const [, r] of focusRoutes(plan)){
      const pts = parseBorder(r.pts), k = ROUTE_KIND[r.kind]; if(pts.length < 2) continue;
      routeStyle(r.kind, pts).forEach(l => { if(ft) l.options.pane = 'planTop'; l.addTo(planLayer); });
      planLabel(pts[0], 'route ' + r.kind + (r.uid && r.uid === myUid() ? ' me' : ''), k.name + (r.who ? ': ' + r.who : '')).addTo(planLayer);
    }
    const stands = planStands(plan), ids = new Set(Object.keys(stands));
    for(const p of planPasses(g, hunt)) if(pinNo(p)) ids.add(p.id);   // passets egna riktningar, även utan tilldelning
    for(const pid of ids){
      const p = pins.get(pid), s = stands[pid] || {}; if(!p) continue;
      for(const [i, n] of maskRuns(noOf(s, p))){
        const from = i * 22.5 - 11.25;
        L.polygon(sectorPts(p, from, from + n * 22.5, PLAN_R), Object.assign({color:'#dc2626', weight:1, opacity:.8, fillColor:'#dc2626', fillOpacity:.28, interactive:false, className:'plan-nofire'}, top)).addTo(planLayer);
      }
      const cin = s.uid && checkOf(g, hid, s.uid), isIn = !!(cin && cin.in && cin.pid === pid);
      if(s.who && !(planMap.on && planMap.gid === g.id && planMap.hid === hid)) planLabel([p.lat, p.lng], 'who' + (s.uid && s.uid === myUid() ? ' me' : '') + (isIn ? ' in' : ''), s.who).addTo(planLayer);
    }
    // Samlingsplatser. Den man har kallats till är markerad.
    const call = live ? activeCall(plan) : null;
    for(const [mid, m] of Object.entries(plan.meets || {})){
      if(!m || typeof m.lat !== 'number') continue;
      const on = !!call && call.mid === mid;
      L.marker([m.lat, m.lng], {icon:L.divIcon({className:'meet-icon' + (on ? ' on' : ''), html:`<span class="meet-dot">⚑</span><span class="meet-name">${esc(m.name)}</span>`, iconSize:[28, 28], iconAnchor:[14, 14]}), keyboard:false, zIndexOffset:on ? 1500 : 0})
        .on('click', () => openMeet(m.name, m.lat, m.lng, on)).addTo(planLayer);
    }
  }
  // Mörkare utanför såten (en stor yta med såtarna som hål), i ett lager under såtarna men över kartan och områdena
  if(driveFocus.rings.length) L.polygon([[[-85, -179.9], [85, -179.9], [85, 179.9], [-85, 179.9]], ...driveFocus.rings], {pane:'planMask', stroke:false, fillColor:'#0b1410', fillOpacity:.4, interactive:false, className:'plan-mask'}).addTo(planLayer);
}
/* ---------- Såten i fokus ----------
   Såtarna ritas tydligt (grön kant, ljusare yta) och resten av kartan tonas ned: utanför såten blir kartan mörkare och
   nålarna blekare. Det gäller bara
   - i jaktlagets flik Planera: de kommande jakternas såtar som inte är brutna,
   - i Placera skyttar på kartan: den valda såten,
   - under en pågående jakt: den såt som pågår (för alla i jakten).
   Annars ritas såtarna som vanligt. */
const driveFocus = {key:'', rings:[]};
function driveFocusTargets(){
  const out = [], planTab = nav.tab === 'jakt' && !!nav.team && nav.sub === 'plan';
  for(const {g, hid, hunt} of planHunts()){
    const plan = planOf(g, hid), ds = driveList(plan); if(!ds.length) continue;
    if(planMap.on && planMap.gid === g.id && planMap.hid === hid){ if(planMap.did) out.push({g, hid, dids:new Set([planMap.did])}); continue; }
    if(huntLive(hunt)){ const f = planFocus(plan); if(f && f.on) out.push({g, hid, dids:new Set([f.did])}); continue; }
    const open = ds.filter(([, d]) => !d.done).map(([k]) => k);
    if(planTab && nav.team === g.id && open.length) out.push({g, hid, dids:new Set(open)});
  }
  return out;
}
const focusKey = foc => foc.map(x => x.g.id + '/' + x.hid + ':' + [...x.dids].join(',')).join('|');
function focusPanes(){
  if(map.getPane('planMask')) return;
  const a = map.createPane('planMask'); a.style.zIndex = 450; a.style.pointerEvents = 'none';
  const b = map.createPane('planTop'); b.style.zIndex = 460; b.style.pointerEvents = 'none';
}
/* ---------- Pass som syns under jakten ----------
   Under planeringen syns alla pass. När jakten pågår syns bara de pass där någon står (i såten som gäller, se planStands),
   där någon har checkat in, och de som jaktledaren har valt att alltid visa: huntPlan/<jakt>/show/<pass> = true.
   Övriga pass och jakttorn i jaktens områden döljs för alla i jakten. Har planen inget sådant pass döljs inget.
   Inget döljs när Jaktplan är avstängd under Inställningar, och inte i Placera skyttar på kartan.
   Ligger ett pass i flera pågående jakter döljs det bara om ingen av dem visar det. Ger id:n för nålarna som döljs. */
/* Jaktledaren planerar jakten just nu: planen är öppen, eller en såt eller väg ritas från planen. Då syns alla pass,
   även lediga under en pågående jakt, så att man kan placera ut skyttar och ändra såtarna. */
function planEditing(g, hid){
  if(document.getElementById('planBody') && planUi.gid === g.id && planUi.hid === hid) return true;
  const c = typeof drawing !== 'undefined' && drawing && drawing.custom;
  return !!(c && c.plan === g.id + '/' + hid);
}
function huntHiddenPasses(){
  const hide = new Set(), keep = new Set();
  if(!planOn()) return hide;
  for(const {g, hid, hunt} of planHunts()){
    if(!huntLive(hunt)) continue;
    const passes = planPasses(g, hunt);
    if((planMap.on && planMap.gid === g.id && planMap.hid === hid) || planEditing(g, hid)){ for(const p of passes) keep.add(p.id); continue; }
    const plan = planOf(g, hid), st = planStands(plan), used = new Set();
    for(const [pid, s] of Object.entries(st)) if(s.who || s.uid) used.add(pid);
    for(const c of Object.values((g.huntCheck || {})[hid] || {})) if(c && c.in && c.pid) used.add(c.pid);
    for(const [pid, v] of Object.entries(plan.show || {})) if(v === true) used.add(pid);
    for(const p of passes) (!used.size || used.has(p.id) ? keep : hide).add(p.id);
  }
  for(const k of keep) hide.delete(k);
  return hide;
}
/* Nålar inuti en såt i fokus behåller full styrka (klassen pin-in). Körs också när nålarna ritas om. */
function planFocusPins(){
  if(typeof pinMarkers === 'undefined') return;
  const rings = driveFocus.rings, all = planMapAll();
  for(const [id, c] of pinMarkers){ const el = c.m.getElement(); if(el) el.classList.toggle('pin-in', all.has(id) || rings.some(r => inRing(c.m.getLatLng(), r))); }
}
/* I Placera skyttar på kartan syns alla jaktens pass med full styrka, oavsett vilken såt som är vald. */
function planMapAll(){
  const g = planMap.on && cloud.groups[planMap.gid], hunt = g && (g.hunts || {})[planMap.hid];
  return new Set(hunt ? planPasses(g, hunt).map(p => p.id) : []);
}
/* En kommande jakts plan (vem som står var, såtar, vägar, samlingsplatser) visas på kartan först när man planerar den:
   i jaktlagets flik Planera, i Placera skyttar på kartan och (för gästen) i jaktens vy. Pågående jakter visas alltid. */
function planShown(g, hid, hunt){
  if(huntLive(hunt)) return true;
  if(planMap.on && planMap.gid === g.id && planMap.hid === hid) return true;
  return nav.tab === 'jakt' && nav.team === g.id && (g.kind !== 'member' || nav.sub === 'plan');
}
const planViewKey = foc => focusKey(foc) + '#' + planHunts().filter(x => !huntLive(x.hunt) && planShown(x.g, x.hid, x.hunt)).map(x => x.g.id + '/' + x.hid).join(',');
/* Navigering (flikar, jaktlag): rita om när såten i fokus eller vilka planer som visas ändras. */
function planFocusSync(){ if(planViewKey(planOn() ? driveFocusTargets() : []) !== driveFocus.key) renderPlan(); }
window.__planReady = true;

/* Passöversikt för jaktledaren: vilket pass varje deltagare har i varje såt som inte är bruten. En rad per person
   (deltagare som har svarat Jag deltar men saknar pass finns också med), en kolumn per såt och en rad med lediga pass. */
function passMatrixHtml(g, hid, plan){
  const all = driveList(plan), f = planFocus(plan), ds = all.filter(([k, d]) => !d.done || (f && f.did === k)), hunt = (g.hunts || {})[hid];
  if(!ds.length || !perDrive(plan) || !hunt) return '';
  const passes = planPasses(g, hunt), rows = new Map();
  const row = (key, name) => { if(!rows.has(key)) rows.set(key, {name, cells:{}}); return rows.get(key); };
  for(const [did, d] of ds) for(const p of passes){
    const s = (d.pass || {})[p.id]; if(!s || !(s.who || s.uid)) continue;
    const r = row(s.uid || 'n:' + s.who, s.who || 'Okänd'); (r.cells[did] = r.cells[did] || []).push(p.name || 'Pass');
  }
  for(const u of planPeople(g, hid)) if(u.going) row(u.uid, u.name);
  const list = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'sv'));
  const num = did => all.findIndex(([k]) => k === did) + 1;
  const head = ds.map(([did, d]) => `<th class="${f && f.did === did ? 'cur' : ''}" scope="col"><span class="dn"${dcAttr(num(did) - 1)}>${num(did)}</span> ${esc(driveName(d))}${f && f.did === did ? `<br><span class="small muted">${f.on ? 'pågår' : 'nästa'}</span>` : ''}</th>`).join('');
  const body = list.map(r => `<tr><th scope="row">${esc(r.name)}</th>${ds.map(([did]) => { const c = r.cells[did]; return c ? `<td class="${f && f.did === did ? 'cur' : ''}">${esc(c.join(', '))}</td>` : `<td class="none${f && f.did === did ? ' cur' : ''}">–</td>`; }).join('')}</tr>`).join('');
  const free = ds.map(([did, d]) => { const n = passes.filter(p => !((d.pass || {})[p.id] && ((d.pass || {})[p.id].who || (d.pass || {})[p.id].uid))).length; return `<td class="${f && f.did === did ? 'cur' : ''}">${n}</td>`; }).join('');
  return `<div class="pmx" role="region" aria-label="Passöversikt" tabindex="0"><table><thead><tr><th scope="col">Deltagare</th>${head}</tr></thead><tbody>${body || `<tr><td colspan="${ds.length + 1}" class="none">Ingen har ett pass ännu.</td></tr>`}</tbody><tfoot><tr><th scope="row">Lediga pass</th>${free}</tr></tfoot></table></div>`;
}
function openMeet(name, lat, lng, called){
  openModal(`<h2>${called ? 'Återsamling vid ' : 'Samlingsplats: '}${esc(name)}</h2>
    <p class="small muted">${fmtLatLng(lat, lng)} · SWEREF 99 TM ${fmtSweref(lat, lng)}${myPos ? ` · ${esc(fmtDist(distM(myPos, {lat, lng})))} härifrån` : ''}</p>
    <div class="actions"><a class="btn primary grow" href="${esc(navUrl(lat, lng))}" target="_blank" rel="noopener">${ICON_NAV}Navigera</a><button class="btn ghost" type="button" id="meetClose">Stäng</button></div>`, m => m.querySelector('#meetClose').addEventListener('click', closeModal));
}
/* Återsamlingen gäller tills nästa såt startar. */
const activeCall = plan => { const c = plan.cur, call = plan.call; return call && (!c || !c.on || call.t >= c.t) ? call : null; };

/* ---------- Raden överst: såten har startat, är bruten, eller återsamling ----------
   Syns för alla i en pågående jakt, även för den som inte har öppnat Jakt-fliken. Går att stänga. */
const driveBar = {hide:{}};
function driveEvent(){
  let ev = null; const now = Date.now();
  for(const {g, hid, hunt} of planHunts()){
    if(!huntLive(hunt)) continue;
    const plan = planOf(g, hid), c = plan.cur, call = activeCall(plan);
    let e = null;
    if(call && now - call.t < 2 * 3600000) e = {key:`${hid}/call/${call.t}`, t:call.t, kind:'call', call};
    else if(c && !c.on && now - c.t < 20 * 60000) e = {key:`${hid}/stop/${c.t}`, t:c.t, kind:'stop'};
    else if(c && c.on && now - c.t < 15 * 60000) e = {key:`${hid}/start/${c.t}`, t:c.t, kind:'start', plan};
    if(e && (!ev || e.t > ev.t)) ev = e;
  }
  return ev;
}
function renderDriveBar(){
  const bar = document.getElementById('driveBar'); if(!bar) return;
  const ev = driveEvent();
  if(!ev || driveBar.hide[ev.key]){ bar.hidden = true; return; }
  let h = '';
  if(ev.kind === 'stop') h = `<b>Såten är bruten, patron ur.</b> <span>${esc(fmtClock(ev.t))}</span>`;
  else if(ev.kind === 'call') h = `<b>Återsamling vid ${esc(ev.call.name)}.</b> <a href="${esc(navUrl(ev.call.lat, ev.call.lng))}" target="_blank" rel="noopener" id="driveNav">${ICON_NAV}Navigera</a> <button type="button" data-db="show">Visa</button>`;
  else {
    const f = planFocus(ev.plan), st = planStands(ev.plan), mine = Object.entries(st).filter(([, s]) => s.uid === myUid()).map(([pid]) => pinById(pid)).filter(Boolean);
    const myRoute = focusRoutes(ev.plan).find(([, r]) => r.uid === myUid());
    h = `<b>${esc(driveName(f && f.d))} har startat.</b> ${mine.length ? `Ditt pass: <b>${esc(mine.map(p => p.name || 'Pass').join(', '))}</b> <button type="button" data-db="pass" data-p="${esc(mine[0].id)}">Visa</button>` : myRoute ? `Du går som ${esc(ROUTE_KIND[myRoute[1].kind].name.toLowerCase())}.` : ''}`;
  }
  bar.innerHTML = `<span class="db-t">${h}</span><button type="button" class="x" data-db="x" aria-label="Stäng">×</button>`;
  bar.dataset.key = ev.key; bar.className = 'drivebar ' + ev.kind; bar.hidden = false;
  if(ev.kind === 'call') bar.dataset.ll = ev.call.lat + ',' + ev.call.lng;
}
$('#driveBar').addEventListener('click', e => {
  const b = e.target.closest('[data-db]'), bar = $('#driveBar'); if(!b) return;
  if(b.dataset.db === 'x'){ driveBar.hide[bar.dataset.key] = true; renderDriveBar(); }
  else if(b.dataset.db === 'pass') gotoPin(b.dataset.p);
  else if(b.dataset.db === 'show'){ const [la, ln] = (bar.dataset.ll || '').split(',').map(Number); if(isFinite(la)){ map.setView([la, ln], Math.max(map.getZoom(), 16)); if(!isDesktop()) setSheet('peek'); } }
});
setInterval(renderDriveBar, 30000);
/* Körs när planen ändras i molnet: en ny händelse visas på raden överst, och telefonen vibrerar när såten bryts eller
   när det är återsamling. prev är förra läget (undefined första gången: då larmar inget). */
function planOnData(g, prev){
  if(prev === undefined) return;
  // Har planen ändrats (till exempel vem som står på passet i en såt) kan en nekad incheckning gå igenom nu: pröva direkt
  // i stället för att vänta ut pausen. Incheckningarna ändrar inte planen, så det kan inte bli en loop.
  let replan = false;
  for(const hid of new Set([...Object.keys(g.huntPlan || {}), ...Object.keys(prev || {})])){
    const key = g.id + '/' + hid;
    if(checkState.fail[key] && JSON.stringify((g.huntPlan || {})[hid] || null) !== JSON.stringify((prev || {})[hid] || null)){ delete checkState.fail[key]; replan = true; }
  }
  if(replan) setTimeout(checkPass, 0);
  for(const [hid, plan] of Object.entries(g.huntPlan || {})){
    const old = (prev || {})[hid] || {}, c = plan && plan.cur, oc = old.cur, call = plan && plan.call, ocall = old.call;
    const newStop = c && !c.on && (!oc || oc.t !== c.t || oc.on), newCall = call && (!ocall || ocall.t !== call.t), newStart = c && c.on && (!oc || oc.t !== c.t || !oc.on);
    if(newStop || newCall){ try { if(navigator.vibrate) navigator.vibrate([400, 150, 400]); } catch(e){} }
    else if(newStart){ try { if(navigator.vibrate) navigator.vibrate(200); } catch(e){} }
  }
}

/* ---------- Planen i jaktkortet ----------
   Kortet visar planen i två delar (se huntCard i cloud.js):
   - top: det som gäller just nu, överst i kortet: återsamling eller bruten såt, vilken såt som pågår eller är nästa,
     jaktledarens knappar för såtarna, mitt pass med incheckningen, och min väg som hundförare eller drevkarl.
   - body: hela planen i den fällbara delen Såtar och pass: såtarna, passöversikten (jaktledaren), vem som står var
     och vägarna, med knappen Pass och såtar. (Jaktledarens knapp Planera ligger längst ned i kortet.)
   sum är en kort rad om planen som står i den fällbara delens rubrik. */
function driveListHtml(plan, ds, f){
  const nx = planNext(plan);
  return `<div class="drive-list">${ds.map(([did, d], i) => {
    const on = f && f.did === did && f.on, next = !on && nx && nx.did === did;
    return `<div class="drive-li${on ? ' on' : next ? ' next' : d.done ? ' done' : ''}"><span class="dn"${dcAttr(i)}>${i + 1}</span><span>${esc(driveName(d))}</span><span class="small muted">${on ? 'pågår sedan ' + esc(fmtClock(plan.cur.t)) : next ? 'nästa' : d.done ? 'bruten ' + esc(fmtClock(d.done)) : ''}</span></div>`;
  }).join('')}</div>`;
}
/* Överst under jakten: händelsen (återsamling eller bruten såt), såten som pågår eller är nästa, och jaktledarens knappar. */
function driveTopHtml(g, hid, plan, ds, f, live, lead){
  if(!live) return '';
  const nx = planNext(plan), c = plan.cur, call = activeCall(plan);
  let h = '';
  if(call) h += `<div class="drive-msg call">Återsamling vid <b>${esc(call.name)}</b> <span class="muted">${esc(fmtClock(call.t))}</span> <a class="btn sm" href="${esc(navUrl(call.lat, call.lng))}" target="_blank" rel="noopener">${ICON_NAV}Navigera</a></div>`;
  else if(c && !c.on && Date.now() - c.t < 60 * 60000) h += `<div class="drive-msg stop">Såten är bruten, patron ur. <span class="muted">${esc(fmtClock(c.t))}</span></div>`;
  const idx = did => ds.findIndex(([k]) => k === did) + 1;
  if(f && f.on) h += `<div class="drive-now"><span class="dn"${dcAttr(idx(f.did) - 1)}>${idx(f.did)}</span><span><b>${esc(driveName(f.d))}</b> pågår</span><span class="small muted">sedan ${esc(fmtClock(c.t))}</span></div>`;
  else if(nx) h += `<div class="drive-now next"><span class="dn"${dcAttr(idx(nx.did) - 1)}>${idx(nx.did)}</span><span>Nästa såt: <b>${esc(driveName(nx.d))}</b></span></div>`;
  if(lead){
    const meets = Object.entries(plan.meets || {}).filter(([, m]) => m);
    const btns = (f && f.on ? `<button class="btn sm danger" type="button" data-j="drive-stop" data-g="${esc(g.id)}" data-h="${esc(hid)}">Bryt såten</button>`
      : f ? `<button class="btn sm primary" type="button" data-j="drive-start" data-g="${esc(g.id)}" data-h="${esc(hid)}" data-d="${esc(f.did)}">Starta ${esc(driveName(f.d))}</button>` : '')
      + (!(f && f.on) ? meets.map(([mid, m]) => `<button class="btn sm" type="button" data-j="drive-call" data-g="${esc(g.id)}" data-h="${esc(hid)}" data-m="${esc(mid)}">Återsamling vid ${esc(m.name)}</button>`).join('') : '');
    if(btns) h += `<div class="btnrow" style="margin-top:6px">${btns}</div>`;
    // Nästa såt kan vara vilken såt som helst, även en som redan är bruten
    if(ds.length > 1) h += `<label class="drive-next"><span class="small">Nästa såt</span><select class="input" data-j="drive-next" data-g="${esc(g.id)}" data-h="${esc(hid)}" aria-label="Välj nästa såt">${nx ? '' : '<option value="" selected>Välj såt</option>'}${ds.filter(([did]) => !(f && f.on && f.did === did)).map(([did, d]) => `<option value="${esc(did)}"${nx && nx.did === did ? ' selected' : ''}>${ds.findIndex(([k]) => k === did) + 1}. ${esc(driveName(d))}${d.done ? ' (bruten)' : ''}</option>`).join('')}</select></label>`;
  }
  return h;
}
function planParts(g, hid, hunt, lead){
  const plan = planOf(g, hid), stands = planStands(plan), passes = planPasses(g, hunt), ds = driveList(plan), f = planFocus(plan), live = huntLive(hunt);
  const shown = passes.filter(p => (stands[p.id] && stands[p.id].who) || noOf(stands[p.id], p));
  const routes = focusRoutes(plan).map(([, r]) => r);
  if(!lead && !shown.length && !routes.length && !ds.length) return null;
  const me = myUid(), mine = passes.filter(p => stands[p.id] && stands[p.id].uid === me), myRoutes = routes.filter(r => r.uid === me);
  const inDrive = ds.length && perDrive(plan) && f ? (f.on ? ` i ${esc(driveName(f.d))}` : ` i nästa såt, ${esc(driveName(f.d))}`) : '';
  let top = ds.length ? driveTopHtml(g, hid, plan, ds, f, live, lead) : '';
  if(mine.length){
    const c = checkOf(g, hid), isIn = !!(c && c.in && mine.some(p => p.id === c.pid));
    top += `<div class="plan-mine">Ditt pass${inDrive}: <b>${mine.map(p => esc(p.name || 'Pass')).join(', ')}</b>${maskDirs(noOf(stands[mine[0].id], mine[0])).length ? `. Skjut inte mot ${maskDirs(noOf(stands[mine[0].id], mine[0])).join(', ')}.` : ''} <button class="linkbtn" type="button" data-j="plan-go" data-g="${esc(g.id)}" data-p="${esc(mine[0].id)}">Visa</button>
      ${live ? `<div class="check-row">${isIn ? `<span class="check-ok">✓ Incheckad ${esc(fmtClock(c.t))}</span> <button class="btn sm ghost" type="button" data-j="check-out" data-g="${esc(g.id)}" data-h="${esc(hid)}" data-p="${esc(c.pid)}">Lämnar passet</button>`
        : `<button class="btn sm primary" type="button" data-j="check-in" data-g="${esc(g.id)}" data-h="${esc(hid)}" data-p="${esc(mine[0].id)}">Jag är på passet</button> <span class="small muted">Du checkas in automatiskt inom ${CHECK_IN} m.</span>`}</div>` : ''}</div>`;
  }
  for(const r of myRoutes) top += `<div class="plan-mine">Du går som <b>${ROUTE_KIND[r.kind].name.toLowerCase()}</b>${inDrive}.</div>`;
  let body = ds.length ? driveListHtml(plan, ds, f) : '';
  const pmx = lead ? passMatrixHtml(g, hid, plan) : '';
  if(pmx) body += `<details class="pmx-box" open><summary>Passöversikt</summary>${pmx}</details>`;
  if(shown.length) body += `<div class="small plan-list">${shown.map(p => { const s = stands[p.id] || {}, no = maskDirs(noOf(s, p));
    return `<div><span>${esc(p.name || 'Pass')}</span>: ${s.who ? `<b>${esc(s.who)}</b>` : '<span class="muted">ingen</span>'}${no.length ? ` <span class="muted">· ej mot ${no.join(', ')}</span>` : ''}${live ? checkText(g, hid, p, s) : ''}</div>`; }).join('')}</div>`;
  if(routes.length) body += `<div class="small plan-list">${routes.map(r => `<div>${ROUTE_KIND[r.kind].name}: ${r.who ? `<b>${esc(r.who)}</b>` : '<span class="muted">ingen</span>'} <span class="muted">· ${fmtDist(lineLen(parseBorder(r.pts)))}</span></div>`).join('')}</div>`;
  const set = passes.filter(p => stands[p.id] && stands[p.id].who).length;
  const withUid = passes.filter(p => stands[p.id] && stands[p.id].uid), manned = withUid.filter(p => { const c = checkOf(g, hid, stands[p.id].uid); return c && c.in && c.pid === p.id; }).length;
  const sum = `${set} av ${passes.length} pass tillsatta${live && withUid.length ? ` · ${manned} av ${withUid.length} på plats` : ''}`;
  body += `<div class="small muted">${sum} · ${ds.length} ${ds.length === 1 ? 'såt' : 'såtar'} · ${routes.length} ${routes.length === 1 ? 'väg' : 'vägar'}</div>`;
  // Planera ligger bland jaktledarens knappar längst ned i kortet
  if(passes.length) body += `<div class="btnrow" style="margin-top:6px"><button class="btn sm" type="button" data-j="hunt-info" data-g="${esc(g.id)}" data-h="${esc(hid)}">${ds.length ? 'Pass och såtar' : 'Alla pass'}</button></div>`;
  return {top, body, sum, title:ds.length ? 'Såtar och pass' : 'Pass'};
}

/* ---------- Planera (jaktledare och admin) ---------- */
const planRef = (g, hid, sub) => fb.db.ref(`groups/${g.id}/huntPlan/${hid}${sub ? '/' + sub : ''}`);
function openPlan(g, hid){
  if(planUi.gid !== g.id || planUi.hid !== hid) planUi.open = {};
  planUi.gid = g.id; planUi.hid = hid;
  openModal(`<h2>Planera jakten</h2><div id="planBody"></div>
    <div class="actions"><button class="btn primary grow" type="button" id="plClose">Klar</button></div>`, m => {
    m.querySelector('#plClose').addEventListener('click', closeModal);
    m.addEventListener('change', planChange);
    m.addEventListener('click', planClick);
    m.addEventListener('toggle', e => { const d = e.target.closest && e.target.closest('details.drive-box'); if(d) planUi.open[d.dataset.d] = d.open; }, true);
    planBodyRender(true);
  });
  renderMarkers();   // lediga pass under en pågående jakt syns medan planen är öppen
}
function planCtx(){ const g = cloud.groups[planUi.gid], hunt = g && (g.hunts || {})[planUi.hid]; return hunt ? {g, hid:planUi.hid, hunt, plan:planOf(g, planUi.hid)} : null; }
function planBodyRender(force){
  const body = document.getElementById('planBody'); if(!body) return;
  // Rita inte om medan man skriver i dialogen (en uppdatering från molnet skulle annars ta bort det man skrivit).
  if(!force && body.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && document.activeElement.type !== 'checkbox') return;
  const c = planCtx();
  if(!c){ body.innerHTML = '<div class="empty">Jakten finns inte längre.</div>'; return; }
  const {g, hid, hunt, plan} = c, passes = planPasses(g, hunt), people = planPeople(g, hid), ds = driveList(plan), f = planFocus(plan), nx = planNext(plan), live = huntLive(hunt);
  const opts = (who, u) => {
    let found = false;
    const o = people.map(p => { const sel = !!u && p.uid === u; if(sel) found = true; return `<option value="u:${esc(p.uid)}"${sel ? ' selected' : ''}>${esc(p.label)}</option>`; }).join('');
    return `<option value="">Ingen</option>${o}${who && !found ? `<option value="n" selected>${esc(who)}</option>` : ''}<option value="__name">Annat namn …</option>`;
  };
  const now = Date.now(), upcoming = !live && hunt.expires > now;
  let h = `<p class="note" style="margin-top:0"><b>${esc(hunt.name)}</b> · ${upcoming ? (hunt.manual ? 'planerad' : 'startar ' + esc(fmtTime(hunt.starts))) : 'pågår'}. Planen syns för alla i jakten, även gästerna, och tas bort när jakten avslutas.</p>`;
  // Väder och vind för jaktdagen (se wx.js)
  h += `<h3 class="sec">Väder och vind</h3>${fcBoxHtml(g, hid, hunt, 'plan')}`;
  // Pass: egenskaper, förbjudna riktningar, och vem som står var när jakten inte är uppdelad i såtar
  h += `<h3 class="sec">Pass och jakttorn</h3><p class="note" style="margin-top:0">${ds.length ? 'Vem som står var väljs för varje såt längre ned.' : 'Vem som står var gäller hela jakten. Rita såtar längre ned för att dela upp jakten.'} Lättillgängligt, hagel eller kula och skjutriktningarna sparas på passet och gäller i alla jakter. Skjutriktningarna kan ändras för bara den här jakten.</p>
    <p class="note" style="margin-top:0">Under planeringen syns alla pass på kartan. När jakten startar syns bara pass där någon står, och de du kryssar för med Visa under jakten. Det gäller alla i jakten. Själv ser du alla pass så länge planen är öppen.</p>`;
  if(!passes.length) h += `<p class="note" style="margin-top:0">Det finns inga pass eller jakttorn i jaktens områden. Lägg ut nålar av typen Pass eller Jakttorn i ett område som delas med laget.</p>`;
  else h += `<div class="btnrow"><button class="btn sm primary" type="button" data-pl="pmap">Placera skyttar på kartan</button></div>`;
  for(const p of passes){
    const s = (plan.stands || {})[p.id] || {}, no = maskDirs(noOf(s, p)), own = typeof s.no === 'number' && s.no !== pinNo(p), ed = canEditPin(p) ? '' : ' disabled';
    h += `<div class="plan-pass"><div class="pp-h"><b>${esc(p.name || 'Pass')}</b>
        <label class="pp-easy"><input type="checkbox" data-pl="easy" data-p="${esc(p.id)}"${p.easy ? ' checked' : ''}${ed}> Lättillgängligt</label>
        <select class="input pp-ammo" data-pl="ammo" data-p="${esc(p.id)}" aria-label="Hagel eller kula på ${esc(p.name || 'passet')}"${ed}><option value="">Hagel eller kula</option><option value="hagel"${p.ammo === 'hagel' ? ' selected' : ''}>Hagel</option><option value="kula"${p.ammo === 'kula' ? ' selected' : ''}>Kula</option></select>
        <label class="pp-easy"><input type="checkbox" data-pl="show" data-p="${esc(p.id)}"${(plan.show || {})[p.id] === true ? ' checked' : ''}> Visa under jakten</label></div>
      <div class="plan-row">${ds.length ? '<span></span><span></span>' : `<span class="pr-name small muted">Står här</span><select class="input" data-pl="who" data-p="${esc(p.id)}" aria-label="Vem står på ${esc(p.name || 'passet')}">${opts(s.who, s.uid)}</select>`}
        <button class="btn sm${no.length ? ' nofire' : ''}" type="button" data-pl="dirs" data-p="${esc(p.id)}">${no.length ? 'Ej mot ' + no.join(', ') : 'Skjutriktningar'}${own ? ' (ändrat för jakten)' : ''}</button></div>
      ${ds.length ? '' : warnHtml(g, p, s)}</div>`;
  }
  if(!ds.length && passes.length) h += `<div class="btnrow"><button class="btn sm" type="button" data-pl="lot">Lotta pass</button></div>`;
  // Deltagarnas utrustning
  h += `<h3 class="sec">Deltagare</h3><p class="note" style="margin-top:0">Vapen och behov av lättillgängligt pass används när du placerar och lottar. Bara jaktledare och admin ser det.</p>`;
  for(const u of people){
    const x = gearOf(g, u.uid) || {};
    h += `<div class="plan-row gear-row" data-u="${esc(u.uid)}" data-n="${esc(u.name)}"><span class="pr-name">${esc(u.label)}</span>
      <select class="input" data-pl="gun" aria-label="Vapen för ${esc(u.name)}"><option value="">Vapen?</option>${Object.entries(GUN).map(([k, v]) => `<option value="${k}"${x.gun === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
      <label class="pp-easy"><input type="checkbox" data-pl="geasy"${x.easy ? ' checked' : ''}> Behöver lättillgängligt pass</label></div>`;
  }
  // Såtar i ordning, var och en med egna pass och vägar
  h += `<h3 class="sec">Såtar</h3>`;
  if(!ds.length) h += `<p class="note" style="margin-top:0">Ingen såt är ritad. Med såtar drivs jakten såt för såt, med egna pass och vägar i varje såt. Du startar och bryter såtarna under jakten.</p>`;
  else if(!perDrive(plan) && Object.values(plan.stands || {}).some(s => s && s.who)) h += `<p class="note" style="margin-top:0">Passen är tilldelade för hela jakten. Tilldelar du pass i en såt gäller såtarnas pass i stället.</p>`;
  const pmx = passMatrixHtml(g, hid, plan);
  if(pmx) h += `<div class="lbl">Passöversikt</div>${pmx}`;
  ds.forEach(([did, d], i) => {
    const st = f && f.on && f.did === did ? 'on' : nx && nx.did === did ? 'next' : d.done ? 'done' : '', pass = d.pass || {};
    const set = passes.filter(p => pass[p.id] && (pass[p.id].who || pass[p.id].uid)).length;
    const open = did in planUi.open ? planUi.open[did] : (st === 'on' || st === 'next');
    const routes = Object.entries(plan.routes || {}).filter(([, r]) => r && ROUTE_KIND[r.kind] && r.drive === did);
    h += `<details class="drive-box${st ? ' ' + st : ''}" data-d="${esc(did)}"${dcAttr(i)}${open ? ' open' : ''}><summary><span class="dn">${i + 1}</span><b>${esc(driveName(d))}</b> <span class="small muted">${set} av ${passes.length} pass${routes.length ? ' · ' + routes.length + (routes.length === 1 ? ' väg' : ' vägar') : ''}</span>${st ? `<span class="tag${st === 'on' ? ' on' : ''}">${st === 'on' ? 'Pågår' : st === 'next' ? 'Nästa' : 'Bruten'}</span>` : ''}</summary>
      <div class="drive-name-row"><input class="input" data-pl="dname" data-d="${esc(did)}" maxlength="60" value="${esc(d.name || '')}" aria-label="Namn på såten">
        <button class="iconbtn" type="button" data-pl="up" data-d="${esc(did)}" aria-label="Flytta upp"${i === 0 ? ' disabled' : ''}>↑</button><button class="iconbtn" type="button" data-pl="down" data-d="${esc(did)}" aria-label="Flytta ned"${i === ds.length - 1 ? ' disabled' : ''}>↓</button></div>
      <div class="btnrow">${live ? (st === 'on' ? `<button class="btn sm danger" type="button" data-pl="drive-stop">Bryt såten</button>` : `<button class="btn sm primary" type="button" data-pl="drive-start" data-d="${esc(did)}">Starta såten</button>`) : ''}
        ${st !== 'on' && st !== 'next' && ds.length > 1 ? `<button class="btn sm" type="button" data-pl="drive-next" data-d="${esc(did)}">Gör till nästa såt</button>` : ''}
        <button class="btn sm" type="button" data-pl="drive-draw" data-d="${esc(did)}">Ändra ytan</button><span class="small muted">${fmtHa(areaHa(parseBorder(d.ring)))}</span>
        <button class="iconbtn" type="button" data-pl="drive-del" data-d="${esc(did)}" aria-label="Ta bort ${esc(driveName(d))}">${ICON_TRASH}</button></div>
      ${(() => { const ms = Object.entries(plan.meets || {}).filter(([, m]) => m), cur = d.meet && (plan.meets || {})[d.meet] ? d.meet : '';
        return `<div class="plan-row"><span class="pr-name">Samling efter såten</span>${ms.length ? `<select class="input" data-pl="dmeet" data-d="${esc(did)}" aria-label="Samlingsplats efter ${esc(driveName(d))}"><option value="">Ingen</option>${ms.map(([mid, m]) => `<option value="${esc(mid)}"${mid === cur ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select>` : '<span class="small muted">Lägg till en samlingsplats längst ned först.</span>'}</div>`; })()}
      <div class="lbl">Pass i såten</div>
      ${passes.map(p => { const s = pass[p.id] || {}, tags = passTags(p);
        return `<div class="plan-row"><span class="pr-name">${esc(p.name || 'Pass')}${tags ? `<br><span class="small muted">${esc(tags)}</span>` : ''}</span><select class="input" data-pl="dwho" data-d="${esc(did)}" data-p="${esc(p.id)}" aria-label="Vem står på ${esc(p.name || 'passet')} i ${esc(driveName(d))}">${opts(s.who, s.uid)}</select></div>${warnHtml(g, p, s)}`; }).join('')}
      <div class="btnrow"><button class="btn sm primary" type="button" data-pl="pmap" data-d="${esc(did)}">Placera på kartan</button><button class="btn sm" type="button" data-pl="lot" data-d="${esc(did)}">Lotta pass</button>${i > 0 ? `<button class="btn sm" type="button" data-pl="copy" data-d="${esc(did)}" data-from="${esc(ds[i - 1][0])}">Samma pass som såt ${i}</button>` : ''}</div>
      <div class="lbl">Hundförare och drevkarlar</div>
      ${routes.map(([rid, r]) => routeRow(rid, r, opts)).join('') || '<p class="small muted" style="margin:0">Ingen väg är ritad i den här såten.</p>'}
      <div class="btnrow"><button class="btn sm" type="button" data-pl="route-draw" data-k="hund" data-d="${esc(did)}">Rita väg för hundförare</button><button class="btn sm" type="button" data-pl="route-draw" data-k="drev" data-d="${esc(did)}">Rita väg för drevkarl</button></div></details>`;
  });
  h += `<div class="btnrow"><button class="btn sm" type="button" data-pl="drive-draw">Rita såt</button></div>`;
  // Vägar som inte hör till en såt (jakter utan såtar, eller vägar ritade innan jakten delades upp)
  const loose = Object.entries(plan.routes || {}).filter(([, r]) => r && ROUTE_KIND[r.kind] && (!r.drive || !(plan.drives || {})[r.drive]));
  if(!ds.length || loose.length){
    h += `<h3 class="sec">Hundförare och drevkarlar${ds.length ? ' (hela jakten)' : ''}</h3>`;
    if(!loose.length) h += `<p class="note" style="margin-top:0">Rita hur hundförare och drevkarlar ska gå.</p>`;
    h += loose.map(([rid, r]) => routeRow(rid, r, opts)).join('');
    if(!ds.length) h += `<div class="btnrow"><button class="btn sm" type="button" data-pl="route-draw" data-k="hund">Rita väg för hundförare</button><button class="btn sm" type="button" data-pl="route-draw" data-k="drev">Rita väg för drevkarl</button></div>`;
  }
  // Samlingsplatser
  h += `<h3 class="sec">Samlingsplatser</h3><p class="note" style="margin-top:0">Efter en bruten såt kan du kalla alla till en samlingsplats. De får en hänvisning att navigera dit. Väljer du en samling efter såten (i såten ovan) kallas alla dit av sig själva när såten bryts, och chatten säger var.</p>`;
  for(const [mid, m] of Object.entries(plan.meets || {}).filter(([, m]) => m)){
    h += `<div class="drive-name-row"><input class="input" data-pl="mname" data-m="${esc(mid)}" maxlength="60" value="${esc(m.name)}" aria-label="Namn på samlingsplatsen">
      <button class="btn sm" type="button" data-pl="meet-move" data-m="${esc(mid)}">Flytta</button>${live && !(f && f.on) ? `<button class="btn sm primary" type="button" data-pl="meet-call" data-m="${esc(mid)}">Kalla hit</button>` : ''}
      <button class="iconbtn" type="button" data-pl="meet-del" data-m="${esc(mid)}" aria-label="Ta bort ${esc(m.name)}">${ICON_TRASH}</button></div>`;
  }
  h += `<div class="btnrow"><button class="btn sm" type="button" data-pl="meet-add">Lägg till samlingsplats</button></div>`;
  body.innerHTML = h;
}
function routeRow(rid, r, opts){
  return `<div class="plan-row"><span class="pr-name"><span class="route-dot ${r.kind}"></span>${ROUTE_KIND[r.kind].name}<br><span class="small muted">${fmtDist(lineLen(parseBorder(r.pts)))}</span></span>
    <select class="input" data-pl="rwho" data-r="${esc(rid)}" aria-label="Vem går som ${ROUTE_KIND[r.kind].name.toLowerCase()}">${opts(r.who, r.uid)}</select>
    <button class="btn sm" type="button" data-pl="route-draw" data-r="${esc(rid)}" data-k="${esc(r.kind)}">Ändra</button>
    <button class="iconbtn" type="button" data-pl="route-del" data-r="${esc(rid)}" aria-label="Ta bort vägen">${ICON_TRASH}</button></div>`;
}
/* Vem: '' = ingen, 'u:<uid>' = deltagare, 'n' = oförändrat eget namn, '__name' = skriv ett namn.
   pass: passet när det gäller en passtilldelning. Passar inte passet personen visas en varning först. */
function planWho(c, val, path, row, pass){
  if(val === 'n') return;
  if(val === '__name'){
    const sel = row.querySelector('select[data-pl]'); sel.hidden = true;
    const inp = h(`<input class="input" data-pl="${sel.dataset.pl}-name" maxlength="60" placeholder="Namn" aria-label="Namn">`);
    sel.after(inp); inp.focus();
    return;
  }
  const u = val.startsWith('u:') ? val.slice(2) : null, p = u && planPeople(c.g, c.hid).find(x => x.uid === u);
  const v = {who:p ? p.name : null, uid:p ? u : null};
  if(pass) v.ok = null;
  const issues = pass && p ? passIssues(c.g, pass, u, p.name) : [];
  if(!issues.length){ planRef(c.g, c.hid, path).update(v).catch(fail()); return; }
  openModal(`<h2>Passar passet?</h2>${issues.map(t => `<p class="pwarn">⚠ ${esc(t)}</p>`).join('')}<p class="note">Vill du placera ${esc(p.name)} på ${esc(pass.name || 'passet')} ändå?</p>
    <div class="actions"><button class="btn primary grow" type="button" id="pwOk">Placera ändå</button><button class="btn ghost" type="button" id="pwNo">Avbryt</button></div>`, m => {
    m.querySelector('#pwOk').addEventListener('click', () => { planRef(c.g, c.hid, path).update(Object.assign(v, {ok:true})).then(() => toast(`${p.name} är placerad på ${pass.name || 'passet'}.`)).catch(fail()); openPlan(c.g, c.hid); });
    m.querySelector('#pwNo').addEventListener('click', () => openPlan(c.g, c.hid));
  });
}
function planChange(e){
  const t = e.target, c = planCtx(); if(!c || !t.dataset.pl) return;
  const row = t.closest('.plan-row'), k = t.dataset.pl;
  if(k === 'who') planWho(c, t.value, 'stands/' + t.dataset.p, row, pinById(t.dataset.p));
  else if(k === 'dwho') planWho(c, t.value, `drives/${t.dataset.d}/pass/${t.dataset.p}`, row, pinById(t.dataset.p));
  else if(k === 'rwho') planWho(c, t.value, 'routes/' + t.dataset.r, row);
  else if(k === 'who-name' || k === 'rwho-name' || k === 'dwho-name'){
    const sel = row.querySelector('select[data-pl]'), v = t.value.trim().slice(0, 60);
    const path = k === 'who-name' ? 'stands/' + sel.dataset.p : k === 'dwho-name' ? `drives/${sel.dataset.d}/pass/${sel.dataset.p}` : 'routes/' + sel.dataset.r;
    if(v) planRef(c.g, c.hid, path).update(k === 'rwho-name' ? {who:v, uid:null} : {who:v, uid:null, ok:null}).then(() => planBodyRender(true)).catch(fail()); else planBodyRender(true);
  }
  else if(k === 'dname'){ const v = t.value.trim().slice(0, 60); if(v) planRef(c.g, c.hid, 'drives/' + t.dataset.d + '/name').set(v).catch(fail()); }
  else if(k === 'dmeet') planRef(c.g, c.hid, 'drives/' + t.dataset.d + '/meet').set(t.value || null).catch(fail());
  else if(k === 'mname'){ const v = t.value.trim().slice(0, 60); if(v) planRef(c.g, c.hid, 'meets/' + t.dataset.m + '/name').set(v).catch(fail()); }
  else if(k === 'show') planRef(c.g, c.hid, 'show/' + t.dataset.p).set(t.checked ? true : null).catch(fail());
  else if(k === 'easy' || k === 'ammo'){
    const p = pinById(t.dataset.p); if(!p || !canEditPin(p)) return;
    if(k === 'easy'){ if(t.checked) p.easy = true; else delete p.easy; }
    else if(AMMO[t.value]) p.ammo = t.value; else delete p.ammo;
    p.updated = Date.now(); save(); scheduleRender();
  }
  else if(k === 'gun' || k === 'geasy'){
    const r = t.closest('.gear-row'), gun = r.querySelector('[data-pl="gun"]').value, easy = r.querySelector('[data-pl="geasy"]').checked;
    const v = {name:r.dataset.n.slice(0, 60)}; if(GUN[gun]) v.gun = gun; if(easy) v.easy = true;
    fb.db.ref(`groups/${c.g.id}/gear/${r.dataset.u}`).set(v).catch(fail());
  }
}
function planClick(e){
  const b = e.target.closest('[data-pl]'); if(!b || b.tagName === 'SELECT' || b.tagName === 'INPUT') return;
  const c = planCtx(); if(!c) return;
  const k = b.dataset.pl;
  if(k === 'dirs') openDirs(c.g, c.hid, b.dataset.p);
  else if(k === 'drive-draw') planDrawDrive(c.g, c.hid, b.dataset.d);
  else if(k === 'route-draw') planDrawRoute(c.g, c.hid, b.dataset.k, b.dataset.r, b.dataset.d);
  else if(k === 'drive-del') confirmClick(b, 'Bekräfta', () => {
    const up = {['drives/' + b.dataset.d]: null};
    for(const [rid, r] of Object.entries(c.plan.routes || {})) if(r && r.drive === b.dataset.d) up['routes/' + rid] = null;
    if(c.plan.cur && c.plan.cur.did === b.dataset.d) up.cur = null;
    if(c.plan.next === b.dataset.d) up.next = null;
    planRef(c.g, c.hid).update(up).catch(fail());
  });
  else if(k === 'route-del') confirmClick(b, 'Bekräfta', () => planRef(c.g, c.hid, 'routes/' + b.dataset.r).remove().catch(fail()));
  else if(k === 'up' || k === 'down') driveMove(c, b.dataset.d, k === 'up' ? -1 : 1);
  else if(k === 'drive-start') driveStart(c.g, c.hid, b.dataset.d);
  else if(k === 'drive-next') driveSetNext(c.g, c.hid, b.dataset.d);
  else if(k === 'drive-stop') confirmClick(b, 'Bekräfta: bryt såten', () => driveStop(c.g, c.hid));
  else if(k === 'lot') openLottery(c.g, c.hid, b.dataset.d);
  else if(k === 'pmap') planMapStart(c.g, c.hid, b.dataset.d);
  else if(k === 'copy'){
    const from = ((c.plan.drives || {})[b.dataset.from] || {}).pass || null, has = Object.keys(((c.plan.drives || {})[b.dataset.d] || {}).pass || {}).length;
    const go = () => planRef(c.g, c.hid, `drives/${b.dataset.d}/pass`).set(from).then(() => toast('Passen är kopierade.')).catch(fail());
    if(has) confirmClick(b, 'Ersätt passen?', go); else go();
  }
  else if(k === 'meet-add') meetAdd(c.g, c.hid);
  else if(k === 'meet-move') meetPlace(c.g, c.hid, b.dataset.m);
  else if(k === 'meet-call') driveCall(c.g, c.hid, b.dataset.m);
  else if(k === 'meet-del') confirmClick(b, 'Bekräfta', () => planRef(c.g, c.hid, 'meets/' + b.dataset.m).remove().catch(fail()));
}
/* Ordningen på såtarna: flytta en såt ett steg upp eller ned. Alla såtar får nya ordningsnummer. */
function driveMove(c, did, dir){
  const ids = driveList(c.plan).map(([k]) => k), i = ids.indexOf(did), j = i + dir;
  if(i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  const up = {}; ids.forEach((k, n) => { up[`drives/${k}/ord`] = n; });
  planRef(c.g, c.hid).update(up).catch(fail());
}
/* Lotta pass: i en såt (did) eller för hela jakten. Valda pass lottas på valda deltagare. Den som lottas tas bort från
   pass som inte var med i lottningen, så att ingen står på två pass. */
function openLottery(g, hid, did){
  const hunt = (g.hunts || {})[hid]; if(!hunt) return;
  const plan = planOf(g, hid), passes = planPasses(g, hunt), people = planPeople(g, hid), d = did ? (plan.drives || {})[did] : null;
  const cur = d ? (d.pass || {}) : (plan.stands || {}), used = passes.filter(p => cur[p.id] && (cur[p.id].who || cur[p.id].uid));
  const defP = new Set((used.length ? used : passes).map(p => p.id));
  openModal(`<h2>Lotta pass</h2><p class="note" style="margin-top:0">${d ? esc(driveName(d)) : 'Hela jakten'}. Välj vilka pass och vilka deltagare som är med. Den som behöver ett lättillgängligt pass, eller bara har hagel eller kula, får i första hand ett pass som passar.</p>
    <div class="field"><span>Pass</span>${passes.map(p => `<label class="checkline"><input type="checkbox" data-lp="${esc(p.id)}"${defP.has(p.id) ? ' checked' : ''}><span>${esc(p.name || 'Pass')}${passTags(p) ? ` <span class="small muted">${esc(passTags(p))}</span>` : ''}</span></label>`).join('')}</div>
    <div class="field"><span>Deltagare</span>${people.map(u => { const x = gearOf(g, u.uid); return `<label class="checkline"><input type="checkbox" data-lu="${esc(u.uid)}"${u.going ? ' checked' : ''}><span>${esc(u.label)}${x ? ` <span class="small muted">${esc([GUN[x.gun] || '', x.easy ? 'lättillgängligt pass' : ''].filter(Boolean).join(' · '))}</span>` : ''}</span></label>`; }).join('')}</div>
    <div class="actions"><button class="btn primary grow" type="button" id="lotOk">Lotta</button><button class="btn ghost" type="button" id="lotNo">Avbryt</button></div>`, m => {
    m.querySelector('#lotNo').addEventListener('click', () => openPlan(g, hid));
    m.querySelector('#lotOk').addEventListener('click', () => {
      const ps = passes.filter(p => m.querySelector(`[data-lp="${CSS.escape(p.id)}"]`).checked), us = people.filter(u => m.querySelector(`[data-lu="${CSS.escape(u.uid)}"]`).checked);
      if(!ps.length || !us.length){ toast('Välj minst ett pass och en deltagare.'); return; }
      const {out, left} = lottery(g, ps, us), lotted = new Set(us.map(u => u.uid)), base = d ? `drives/${did}/pass/` : 'stands/', up = {};
      for(const p of passes){
        const was = cur[p.id] || {}, sel = ps.includes(p), u = out[p.id];
        if(sel && u){ up[base + p.id + '/who'] = u.name; up[base + p.id + '/uid'] = u.uid; up[base + p.id + '/ok'] = null; }
        else if(sel || (was.uid && lotted.has(was.uid))){ up[base + p.id + '/who'] = null; up[base + p.id + '/uid'] = null; up[base + p.id + '/ok'] = null; }
      }
      const warn = Object.entries(out).filter(([pid, u]) => passIssues(g, pinById(pid), u.uid, u.name).length).length;
      planRef(g, hid).update(up).then(() => toast(`${Object.keys(out).length} pass är lottade.${left.length ? ` ${left.map(u => u.name).join(', ')} fick inget pass.` : ''}${warn ? ` ${warn === 1 ? 'En placering' : warn + ' placeringar'} passar inte: se varningarna.` : ''}`, 6000)).catch(fail());
      openPlan(g, hid);
    });
  });
}
/* Ny samlingsplats: i första hand en kartnål i jaktens områden (parkering, stuga, eldplats och liknande överst),
   annars en ny position på kartan. Nålens namn och position kopieras till samlingsplatsen. */
const MEET_ICONS = ['parking', 'house', 'fire', 'tent', 'car', 'flag', 'bridge', 'gate'];
function meetAdd(g, hid){
  const hunt = (g.hunts || {})[hid]; if(!hunt) return;
  const aids = new Set(planAreaIds(g, hunt)), used = Object.values(planOf(g, hid).meets || {}).filter(Boolean);
  const pinName = p => p.name || (typeById(p.typeId) || {}).name || 'Nål';
  const pins = state.pins.filter(p => aids.has(p.areaId) && typeof p.lat === 'number' && typeof p.lng === 'number')
    .map(p => ({p, t:typeById(p.typeId) || {name:'', color:'#475569', icon:'dot'}, sug:MEET_ICONS.includes((typeById(p.typeId) || {}).icon), used:used.some(m => Math.abs(m.lat - p.lat) < 1e-6 && Math.abs(m.lng - p.lng) < 1e-6)}))
    .sort((a, b) => (b.sug - a.sug) || pinName(a.p).localeCompare(pinName(b.p), 'sv'));
  const row = x => `<button class="mt-pin" type="button" data-pid="${esc(x.p.id)}" ${x.used ? 'disabled' : ''}>${swatch(x.t)}<span class="grow"><b>${esc(pinName(x.p))}</b><br><span class="small muted">${esc(x.t.name || '')}${x.used ? ' · redan samlingsplats' : ''}</span></span></button>`;
  const sug = pins.filter(x => x.sug), rest = pins.filter(x => !x.sug);
  openModal(`<h2>Ny samlingsplats</h2>
    ${pins.length ? `<p class="note" style="margin-top:0">Välj en kartnål i jaktens områden, eller lägg till en ny position.</p>
      ${pins.length > 8 ? '<input class="input" id="mtFind" type="search" placeholder="Sök bland nålarna" autocomplete="off" style="margin-bottom:8px">' : ''}
      <div class="mt-list">${sug.length ? `<div class="lbl">Förslag</div>${sug.map(row).join('')}` : ''}${rest.length ? `${sug.length ? '<div class="lbl">Övriga nålar</div>' : ''}${rest.map(row).join('')}` : ''}</div>`
    : '<p class="note" style="margin-top:0">Jaktens områden har inga kartnålar. Lägg till en ny position på kartan.</p>'}
    <div class="actions"><button class="btn ${pins.length ? '' : 'primary '}grow" type="button" id="mtNew">Ny position på kartan</button><button class="btn ghost" type="button" id="mtNo">Avbryt</button></div>`, m => {
    m.querySelector('#mtNo').addEventListener('click', () => openPlan(g, hid));
    m.querySelector('#mtNew').addEventListener('click', () => meetPlace(g, hid));
    const find = m.querySelector('#mtFind');
    if(find) find.addEventListener('input', () => { const q = find.value.trim().toLowerCase();
      m.querySelectorAll('.mt-pin').forEach(el => { el.hidden = !!q && !el.textContent.toLowerCase().includes(q); }); });
    m.addEventListener('click', e => {
      const b = e.target.closest('.mt-pin'); if(!b || b.disabled) return;
      const x = pins.find(y => y.p.id === b.dataset.pid); if(!x) return;
      const name = pinName(x.p).slice(0, 60);
      planRef(g, hid, 'meets/m-' + uid()).set({name, lat:+x.p.lat.toFixed(6), lng:+x.p.lng.toFixed(6)}).then(() => toast(`Samlingsplatsen ${name} är sparad.`)).catch(fail());
      openPlan(g, hid);
    });
  });
}
/* Samlingsplats: placera med korset på kartan. Ny plats får ett namn efteråt. */
function meetPlace(g, hid, mid){
  const old = mid ? (planOf(g, hid).meets || {})[mid] : null;
  closeModal();
  if(old) map.setView([old.lat, old.lng], Math.max(map.getZoom(), 16), {animate:false});
  startPlacing({mode:'meet', text:'Flytta kartan så att korset hamnar på samlingsplatsen.', ok:'Samlingsplats här', cancel:() => openPlan(g, hid), done:ll => {
    const pos = {lat:+ll.lat.toFixed(6), lng:+ll.lng.toFixed(6)};
    if(old){ planRef(g, hid, 'meets/' + mid).update(pos).then(() => toast('Samlingsplatsen är flyttad.')).catch(fail()); openPlan(g, hid); return; }
    openModal(`<h2>Ny samlingsplats</h2><form id="mtForm"><label class="field"><span>Namn</span><input class="input" id="mtName" maxlength="60" placeholder="Till exempel boden" autocomplete="off"></label>
      <div class="actions"><button class="btn primary grow" type="submit">Spara</button><button class="btn ghost" type="button" id="mtNo">Avbryt</button></div></form>`, m => {
      m.querySelector('#mtNo').addEventListener('click', () => openPlan(g, hid));
      m.querySelector('#mtForm').addEventListener('submit', e => {
        e.preventDefault(); const name = m.querySelector('#mtName').value.trim().slice(0, 60); if(!name){ toast('Skriv ett namn.'); return; }
        planRef(g, hid, 'meets/m-' + uid()).set(Object.assign({name}, pos)).then(() => toast(`Samlingsplatsen ${name} är sparad.`)).catch(fail());
        openPlan(g, hid);
      });
    });
  }});
}

/* ---------- Jakten för alla deltagare ----------
   Alla i jakten, medlemmar och gäster, kan trycka på jakten och se den: när och var, vilt, och för varje såt vem som står
   på vilket pass, med ens eget pass markerat. Man bläddrar mellan såtarna med flikarna eller pilarna, och kan visa samma
   såt på kartan (Placera skyttar på kartan med view: bara titta, med pilar för att byta såt). */
const huntUi = {gid:null, hid:null, did:null, free:false};
/* Vem som står var i en såt: såtens egna pass om jakten har pass per såt, annars jaktens pass (som gäller i alla såtar). */
const driveSets = (plan, did) => did && perDrive(plan) ? (((plan.drives || {})[did] || {}).pass || {}) : (plan.stands || {});
const occupied = s => !!(s && (s.who || s.uid));
function driveStatus(plan, f, did, d){
  const nx = planNext(plan);
  return f && f.did === did && f.on ? 'pågår sedan ' + fmtClock(plan.cur.t) : nx && nx.did === did ? 'nästa' : d.done ? 'bruten ' + fmtClock(d.done) : '';
}
/* Pilar och namnet på såten, för att bläddra. attr: data-attributet som knapparna får (prev och next). */
function driveNavHtml(plan, ds, did, attr){
  if(!ds.length) return '';
  const i = ds.findIndex(([k]) => k === did), d = ds[i][1], st = driveStatus(plan, planFocus(plan), did, d);
  return `<div class="hi-nav"><button class="iconbtn" type="button" ${attr}="prev" aria-label="Föregående såt"${i <= 0 ? ' disabled' : ''}>‹</button>
    <div class="hi-title"><b><span class="dn"${dcAttr(i)}>${i + 1}</span> ${esc(driveName(d))}</b><span class="small muted">Såt ${i + 1} av ${ds.length}${st ? ' · ' + esc(st) : ''}</span></div>
    <button class="iconbtn" type="button" ${attr}="next" aria-label="Nästa såt"${i >= ds.length - 1 ? ' disabled' : ''}>›</button></div>`;
}
/* Kartans utsnitt för en såt: såtens yta och passen där någon står. Utan såt: alla pass. */
function viewPts(c){
  const d = c.did && (c.plan.drives || {})[c.did], ring = d ? parseBorder(d.ring) : [];
  const used = c.passes.filter(p => occupied(c.sets[p.id])).map(p => [p.lat, p.lng]);
  return ring.length >= 3 ? ring.concat(used) : c.passes.map(p => [p.lat, p.lng]);
}
function huntInfoDid(plan){
  const ds = driveList(plan); if(!ds.length) return null;
  return ds.some(([k]) => k === huntUi.did) ? huntUi.did : ((planFocus(plan) || {}).did || ds[0][0]);
}
function openHuntInfo(g, hid, did){
  if(huntUi.gid !== g.id || huntUi.hid !== hid){ huntUi.did = null; huntUi.free = false; }
  Object.assign(huntUi, {gid:g.id, hid}); if(did) huntUi.did = did;
  map.closePopup();
  openModal(`<div id="huntInfo"></div><div class="actions"><button class="btn primary grow" type="button" id="hiClose">Stäng</button></div>`, m => {
    m.querySelector('#hiClose').addEventListener('click', closeModal);
    m.addEventListener('click', huntInfoClick);
    m.addEventListener('toggle', e => { if(e.target.matches && e.target.matches('details.hi-free')) huntUi.free = e.target.open; }, true);
    huntInfoRender();
  });
}
function huntInfoRender(){
  const box = document.getElementById('huntInfo'); if(!box) return;
  const g = cloud.groups[huntUi.gid], hid = huntUi.hid, hunt = g && (g.hunts || {})[hid];
  if(!hunt){ box.innerHTML = '<h2>Jakten</h2><div class="empty">Jakten finns inte längre.</div>'; return; }
  const plan = planOf(g, hid), ds = driveList(plan), did = huntUi.did = huntInfoDid(plan), st = huntState(hunt), f = planFocus(plan), me = myUid();
  const passes = planPasses(g, hunt), sets = driveSets(plan, did), d = did ? (plan.drives || {})[did] : null;
  const when = st === 'live' ? 'pågår till ' + fmtClock(hunt.expires) : st === 'upcoming' ? 'startar kl. ' + fmtClock(hunt.starts) : st === 'planned' ? 'startas av jaktledaren' : 'avslutad';
  const areas = Object.keys(hunt.areas || {}).map(a => (g.areas[a] || {}).name).filter(Boolean);
  let h = `<h2>${esc(hunt.name)}</h2><div class="hi-head"><span class="tag${st === 'live' ? ' on' : st === 'planned' ? ' plan' : ''}">${HUNT_TAG[st]}</span><span class="small muted">${esc(fmtDay(huntDay(hunt)))} · ${esc(when)} · ${esc(gname(g))}</span></div>`;
  if(areas.length) h += `<div class="small">Områden: ${areas.map(esc).join(', ')}</div>`;
  h += `<div class="lbl">Jaktbart vilt</div>${huntChips(hunt)}`;
  if(st === 'planned' || st === 'upcoming') h += fcBoxHtml(g, hid, hunt, 'card');
  h += `<h3 class="sec">Pass${ds.length ? ' och såtar' : ''}</h3>`;
  if(!passes.length){ h += `<p class="note" style="margin-top:0">Det finns inga pass eller jakttorn i jaktens områden.</p><div class="btnrow"><button class="btn sm ghost" type="button" data-hi="team">Visa i jaktlaget</button></div>`; box.innerHTML = h; return; }
  if(ds.length){
    h += `<div class="hi-tabs" role="tablist" aria-label="Såtar">${ds.map(([k, x], j) => `<button type="button" role="tab" class="hi-tab${k === did ? ' on' : ''}${x.done ? ' done' : ''}${f && f.did === k && f.on ? ' live' : ''}" aria-selected="${k === did}" data-hi="d" data-d="${esc(k)}"${dcAttr(j)}><span class="dn">${j + 1}</span>${esc(driveName(x))}</button>`).join('')}</div>`;
    h += driveNavHtml(plan, ds, did, 'data-hi');
    if(!perDrive(plan)) h += `<p class="note" style="margin-top:0">Passen gäller hela jakten, i alla såtar.</p>`;
  }
  // Mitt pass och min väg i såten
  const mine = passes.filter(p => (sets[p.id] || {}).uid === me), routes = Object.values(plan.routes || {}).filter(r => r && ROUTE_KIND[r.kind] && (!r.drive || !(plan.drives || {})[r.drive] || r.drive === did));
  const myR = routes.filter(r => r.uid === me), inD = d ? ' i ' + esc(driveName(d)) : '';
  h += `<div class="plan-mine hi-mine">${mine.length ? `Du står på <b>${mine.map(p => esc(p.name || 'Pass')).join(', ')}</b>${inD}.` : myR.length ? '' : `Du har inget pass${inD}.`}${myR.map(r => ` Du går som <b>${ROUTE_KIND[r.kind].name.toLowerCase()}</b>${inD}.`).join('')}</div>`;
  // Passen där någon står, sedan de lediga
  const live = huntLive(hunt) && (!did || (f && f.on && f.did === did) || !perDrive(plan));
  const row = p => { const s = sets[p.id] || {}, mn = !!s.uid && s.uid === me, no = maskDirs(noOf((plan.stands || {})[p.id], p));
    return `<button type="button" class="hi-row${mn ? ' me' : ''}${occupied(s) ? '' : ' free'}" data-hi="pass" data-p="${esc(p.id)}" aria-label="Visa ${esc(p.name || 'passet')} på kartan">
      <span class="hi-p">${esc(p.name || 'Pass')}</span><span class="hi-w">${occupied(s) ? esc(s.who || 'Deltagare') + (mn ? ' (du)' : '') : 'ledigt'}${live && occupied(s) ? checkText(g, hid, p, s) : ''}</span>
      ${no.length ? `<span class="small muted hi-no">Ej mot ${no.join(', ')}</span>` : ''}</button>`; };
  const used = passes.filter(p => occupied(sets[p.id])), free = passes.filter(p => !occupied(sets[p.id]));
  h += `<div class="hi-list">${used.length ? used.map(row).join('') : `<p class="note" style="margin:4px 0">Ingen är placerad${inD} ännu.</p>`}</div>`;
  if(free.length) h += `<details class="hi-free"${huntUi.free ? ' open' : ''}><summary>${free.length} ${free.length === 1 ? 'ledigt pass' : 'lediga pass'}</summary><div class="hi-list">${free.map(row).join('')}</div></details>`;
  if(routes.length) h += `<div class="small plan-list">${routes.map(r => `<div>${ROUTE_KIND[r.kind].name}: ${r.who ? `<b>${esc(r.who)}</b>` : '<span class="muted">ingen</span>'}</div>`).join('')}</div>`;
  h += `<div class="btnrow"><button class="btn sm primary" type="button" data-hi="map">${d ? 'Visa såten på kartan' : 'Visa passen på kartan'}</button>${g.kind === 'member' && canLeadGroup(g) && st !== 'ended' ? '<button class="btn sm" type="button" data-hi="plan">Planera</button>' : ''}<button class="btn sm ghost" type="button" data-hi="team">Visa i jaktlaget</button></div>`;
  box.innerHTML = h;
}
function huntInfoClick(e){
  const b = e.target.closest('[data-hi]'); if(!b || b.disabled) return;
  const g = cloud.groups[huntUi.gid]; if(!g) return;
  const ds = driveList(planOf(g, huntUi.hid)), i = ds.findIndex(([k]) => k === huntUi.did), k = b.dataset.hi;
  if(k === 'd') huntUi.did = b.dataset.d;
  else if(k === 'prev' || k === 'next'){ const j = i + (k === 'next' ? 1 : -1); if(ds[j]) huntUi.did = ds[j][0]; }
  else if(k === 'map' || k === 'pass'){
    planMapStart(g, huntUi.hid, huntUi.did, true);
    const p = k === 'pass' && pinById(b.dataset.p); if(p) map.setView([p.lat, p.lng], Math.max(map.getZoom(), 16), {animate:false});
    return;
  }
  else if(k === 'plan'){ openPlan(g, huntUi.hid); return; }
  else if(k === 'team'){ calGo(g.id, huntUi.hid); return; }
  huntInfoRender();
  const t = document.querySelector('#huntInfo .hi-tab.on'); if(t && t.scrollIntoView) t.scrollIntoView({block:'nearest', inline:'nearest'});
}
/* Ett tryck på ett pass i kartvyn: vem som står där, förbjudna riktningar och Navigera. */
function viewPass(pid){
  const c = planMapCtx(), p = pinById(pid); if(!c || !p) return;
  const s = c.sets[pid] || {}, no = maskDirs(noOf((c.plan.stands || {})[pid], p)), d = c.did ? (c.plan.drives || {})[c.did] : null, mn = !!s.uid && s.uid === myUid();
  openModal(`<h2>${esc(p.name || 'Pass')}</h2>
    <p style="margin-top:0">${occupied(s) ? `<b>${esc(s.who || 'Deltagare')}</b>${mn ? ' (du)' : ''} står här` : 'Ingen står här'}${d ? ' i ' + esc(driveName(d)) : ''}.${huntLive(c.hunt) && occupied(s) ? checkText(c.g, c.hid, p, s) : ''}</p>
    ${no.length ? `<p class="small">Skjut inte mot ${no.join(', ')}.</p>` : ''}${passTags(p) ? `<p class="small muted">${esc(passTags(p))}</p>` : ''}
    <div class="actions"><a class="btn primary grow" href="${esc(navUrl(p.lat, p.lng))}" target="_blank" rel="noopener">${ICON_NAV}Navigera</a><button class="btn ghost" type="button" id="vpClose">Stäng</button></div>`, m => m.querySelector('#vpClose').addEventListener('click', closeModal));
}

/* ---------- Placera skyttar på kartan ----------
   Från planeringen: dialogen stängs och kartan visar jaktens pass. Upptagna pass och torn har en grön ring med namnet på
   den som står där, lediga ser ut som vanliga nålar.
   Ett tryck på ett pass öppnar listan över deltagarna (de som deltar först). Den man väljer flyttas dit; stod hen på ett
   annat pass blir det passet ledigt. Har jakten såtar väljs såten i raden nederst. Passar passet inte personen
   (lättillgängligt, hagel eller kula) frågar appen först, som i listan i planeringen. Klar går tillbaka till planeringen. */
function planMapCtx(){
  const g = cloud.groups[planMap.gid], hunt = g && (g.hunts || {})[planMap.hid]; if(!hunt) return null;
  const plan = planOf(g, planMap.hid), ds = driveList(plan);
  let did = ds.length ? (ds.some(([k]) => k === planMap.did) ? planMap.did : ((planFocus(plan) || {}).did || ds[0][0])) : null;
  planMap.did = did;
  const scope = did ? `drives/${did}/pass` : 'stands', sets = planMap.view ? driveSets(plan, did) : did ? ((plan.drives || {})[did] || {}).pass || {} : plan.stands || {};
  return {g, hid:planMap.hid, hunt, plan, ds, did, scope, sets, passes:planPasses(g, hunt)};
}
function planMapStart(g, hid, did, view){
  Object.assign(planMap, {on:true, gid:g.id, hid, did:did || null, view:!!view});
  closeModal(); map.closePopup();
  if(!isDesktop()) setSheet('peek');
  const c = planMapCtx(); let pts = c ? (view ? viewPts(c) : c.passes.map(p => [p.lat, p.lng])) : [];
  if(!pts.length && c) pts = fcAreaPts(c.g, c.hunt);
  if(pts.length === 1) map.setView(pts[0], 16, {animate:false});
  else if(pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.25), {maxZoom:17, animate:false});
  renderMarkers(); renderPlan();
}
function planMapStop(back){
  const g = cloud.groups[planMap.gid], hid = planMap.hid, view = planMap.view;
  planMap.on = false; planMap.view = false; if(planMap.layer) planMap.layer.clearLayers();
  const bar = document.getElementById('planMapBar'); if(bar) bar.hidden = true;
  fcMapWind();
  renderMarkers(); renderPlan();
  if(back && g && (g.hunts || {})[hid]){ if(view) openHuntInfo(g, hid, huntUi.did); else openPlan(g, hid); }
}
function planMapRender(){
  const bar = document.getElementById('planMapBar');
  if(!planMap.on){ if(planMap.layer) planMap.layer.clearLayers(); if(bar) bar.hidden = true; fcMapWind(); return; }
  const c = planMapCtx();
  if(!c){ planMapStop(false); toast('Jakten finns inte längre.'); return; }
  if(!planMap.layer) planMap.layer = L.layerGroup().addTo(map);
  planMap.layer.clearLayers();
  let set = 0;
  const head = pinGeom().head;   // ringen läggs runt nålens huvud, oavsett stil och storlek
  for(const p of c.passes){
    const s = c.sets[p.id] || {}, who = s.who || '', warn = !planMap.view && s.uid && passIssues(c.g, p, s.uid, s.who).length && !s.ok, me = !!s.uid && s.uid === myUid();
    if(who) set++;
    // Upptagna pass och torn får en grön ring och namnet ovanför (ens eget pass i blått). Lediga ser ut som vanliga nålar, med en osynlig tryckyta.
    // Ett ledigt pass vars nål inte syns (typen eller området är avslaget under Kartlager) får en egen markering med namnet
    const lone = !who && !(typeof pinMarkers !== 'undefined' && pinMarkers.has(p.id));
    L.marker([p.lat, p.lng], {icon:L.divIcon({className:'pm-icon' + (who ? ' set' : ' free') + (lone ? ' lone' : '') + (warn ? ' warn' : '') + (me ? ' me' : ''), html:who ? `<span class="pm-ring"></span><span class="pm-lbl">${esc(who)}${warn ? ' ⚠' : ''}</span>` : lone ? `<span class="pm-hit"></span><span class="pm-lbl">${esc(p.name || 'Pass')}</span>` : '<span class="pm-hit"></span>', iconSize:[44, 44], iconAnchor:[22, Math.round(22 + head)]}), zIndexOffset:me ? 3500 : 3000, keyboard:true, title:`${p.name || 'Pass'}: ${who || 'ledigt'}`})
      .on('click', () => planMap.view ? viewPass(p.id) : planMapPick(p.id)).addTo(planMap.layer);
  }
  fcMapWind();
  if(!bar) return;
  bar.hidden = false;
  if(planMap.view){
    bar.innerHTML = `<div class="pm-head"><b>${esc(c.hunt.name)}</b><span class="small muted">${c.passes.length ? `${set} av ${c.passes.length} pass har en skytt${c.did && !perDrive(c.plan) ? ' i hela jakten' : ''}. Tryck på ett pass.` : 'Det finns inga pass eller jakttorn i jaktens områden.'}</span></div>
      ${fcMapRowHtml(c.g, c.hid, c.hunt)}${driveNavHtml(c.plan, c.ds, c.did, 'data-pmd')}
      <div class="actions"><button class="btn primary grow" type="button" id="pmDone">Tillbaka</button></div>`;
    bar.querySelector('#pmDone').addEventListener('click', () => planMapStop(true));
    bar.querySelectorAll('[data-fcs]').forEach(b => b.addEventListener('click', () => fcMapStep(+b.dataset.fcs)));
    bar.querySelectorAll('[data-pmd]').forEach(b => b.addEventListener('click', () => {
      const j = c.ds.findIndex(([k]) => k === c.did) + (b.dataset.pmd === 'next' ? 1 : -1); if(!c.ds[j]) return;
      planMap.did = huntUi.did = c.ds[j][0]; renderPlan();
      const pts = viewPts(planMapCtx()); if(pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.2), {maxZoom:17});
    }));
    return;
  }
  bar.innerHTML = `<div class="pm-head"><b>Placera skyttar</b><span class="small muted">${c.passes.length ? `${set} av ${c.passes.length} pass har en skytt. Tryck på ett pass.` : 'Det finns inga pass eller jakttorn i jaktens områden.'}</span></div>
    ${fcMapRowHtml(c.g, c.hid, c.hunt)}
    ${c.ds.length ? `<select class="input" id="pmScope" aria-label="Såt">${c.ds.map(([k, d], i) => `<option value="${esc(k)}"${k === c.did ? ' selected' : ''}>${i + 1}. ${esc(driveName(d))}</option>`).join('')}</select>` : ''}
    <div class="actions"><button class="btn primary grow" type="button" id="pmDone">Klar</button></div>`;
  bar.querySelector('#pmDone').addEventListener('click', () => planMapStop(true));
  bar.querySelectorAll('[data-fcs]').forEach(b => b.addEventListener('click', () => fcMapStep(+b.dataset.fcs)));
  const sc = bar.querySelector('#pmScope'); if(sc) sc.addEventListener('change', () => { planMap.did = sc.value; renderPlan(); });
}
function planMapPick(pid){
  const c = planMapCtx(), p = pinById(pid); if(!c || !p) return;
  const s = c.sets[pid] || {}, people = planPeople(c.g, c.hid), where = {};
  for(const [opid, os] of Object.entries(c.sets)) if(os && os.uid && opid !== pid){ const op = pinById(opid); where[os.uid] = op ? op.name || 'ett annat pass' : 'ett annat pass'; }
  const drive = c.did ? driveName((c.plan.drives || {})[c.did]) : '', tags = passTags(p);
  const row = u => { const x = gearOf(c.g, u.uid), is = passIssues(c.g, p, u.uid, u.name), cur = s.uid === u.uid;
    const info = [cur ? 'står här' : where[u.uid] ? 'står på ' + where[u.uid] : '', x ? [GUN[x.gun] || '', x.easy ? 'behöver lättillgängligt' : ''].filter(Boolean).join(', ') : ''].filter(Boolean).join(' · ');
    return `<button class="pick-row${cur ? ' on' : ''}" type="button" data-pm="u:${esc(u.uid)}"><span>${esc(u.label)}${is.length ? ' <span class="pwarn-i" title="' + esc(is.join(' ')) + '">⚠</span>' : ''}</span>${info ? `<span class="small muted">${esc(info)}</span>` : ''}</button>`; };
  openModal(`<h2>${esc(p.name || 'Pass')}</h2><p class="note" style="margin-top:0">Vem ska stå här${drive ? ' i ' + esc(drive) : ''}?${tags ? ' Passet: ' + esc(tags) + '.' : ''}</p>
    <div class="pick-list">${people.map(row).join('')}<button class="pick-row${!s.who ? ' on' : ''}" type="button" data-pm="">Ingen (ledigt)</button></div>
    <form id="pmForm" class="drive-name-row" style="margin-top:8px"><input class="input" id="pmName" maxlength="60" placeholder="Annat namn, till exempel någon utan appen" aria-label="Annat namn"${s.who && !s.uid ? ` value="${esc(s.who)}"` : ''}><button class="btn sm" type="submit">Spara</button></form>
    <div class="actions"><button class="btn ghost grow" type="button" id="pmNo">Avbryt</button></div>`, m => {
    m.querySelector('#pmNo').addEventListener('click', closeModal);
    m.querySelectorAll('[data-pm]').forEach(b => b.addEventListener('click', () => planMapSet(c, p, b.dataset.pm)));
    m.querySelector('#pmForm').addEventListener('submit', e => { e.preventDefault(); const v = m.querySelector('#pmName').value.trim().slice(0, 60); if(!v){ toast('Skriv ett namn.'); return; } planMapSet(c, p, 'n:' + v); });
  });
}
/* Skriver placeringen. val: '' = ledigt, 'u:<uid>' = deltagare, 'n:<namn>' = eget namn. Samma person står bara på ett pass. */
function planMapSet(c, p, val, ok){
  const up = {}, base = `${c.scope}/${p.id}/`;
  const put = (who, uid, okv) => { up[base + 'who'] = who; up[base + 'uid'] = uid; up[base + 'ok'] = okv; };
  let msg = `${p.name || 'Passet'} är ledigt.`;
  if(val.startsWith('u:')){
    const u = val.slice(2), person = planPeople(c.g, c.hid).find(x => x.uid === u); if(!person) return;
    const is = passIssues(c.g, p, u, person.name);
    if(is.length && !ok){
      openModal(`<h2>Passar passet?</h2>${is.map(t => `<p class="pwarn">⚠ ${esc(t)}</p>`).join('')}<p class="note">Vill du placera ${esc(person.name)} på ${esc(p.name || 'passet')} ändå?</p>
        <div class="actions"><button class="btn primary grow" type="button" id="pwOk">Placera ändå</button><button class="btn ghost" type="button" id="pwNo">Avbryt</button></div>`, m => {
        m.querySelector('#pwOk').addEventListener('click', () => planMapSet(c, p, val, true));
        m.querySelector('#pwNo').addEventListener('click', () => planMapPick(p.id));
      });
      return;
    }
    put(person.name, u, ok ? true : null);
    for(const [opid, os] of Object.entries(c.sets)) if(os && os.uid === u && opid !== p.id){ const b2 = `${c.scope}/${opid}/`; up[b2 + 'who'] = null; up[b2 + 'uid'] = null; up[b2 + 'ok'] = null; }
    msg = `${person.name} står på ${p.name || 'passet'}.`;
  } else if(val.startsWith('n:')){ put(val.slice(2), null, null); msg = `${val.slice(2)} står på ${p.name || 'passet'}.`; }
  else put(null, null, null);
  closeModal();
  planRef(c.g, c.hid).update(up).then(() => toast(msg)).catch(fail());
}

/* ---------- Under jakten: starta och bryta såtar, återsamling ----------
   Det som händer skrivs i planen (alla i jakten ser det direkt) och skickas som krypterat meddelande i chatten. */
function driveSay(g, hid, text){
  if(!fb || typeof msgSend !== 'function' || !msgCryptoOk()) return;
  msgSend(g, hid, text, msgPeople(g, hid), true).catch(() => toast('Meddelandet i chatten kunde inte skickas. Planen är ändå uppdaterad.', 5000));
}
function driveStart(g, hid, did){
  const hunt = (g.hunts || {})[hid], d = (planOf(g, hid).drives || {})[did]; if(!d) return;
  if(!huntLive(hunt)){ toast('Starta jakten först. Sedan startar du såtarna en i taget.'); return; }
  const t = Date.now();
  planRef(g, hid).update({cur:{did, on:true, t}, call:null, next:null, [`drives/${did}/done`]:null})
    .then(() => { toast(`${driveName(d)} har startat.`); driveSay(g, hid, `${driveName(d)} har startat. Gå till era pass.`); }).catch(fail());
}
/* Bryts en såt som har en vald samlingsplats kallas alla dit direkt, och chatten säger var. */
function driveStop(g, hid){
  const plan = planOf(g, hid), c = plan.cur; if(!c || !c.on) return;
  const t = Date.now(), d = (plan.drives || {})[c.did] || {}, m = d.meet && (plan.meets || {})[d.meet];
  const up = {cur:{did:c.did, on:false, t}, [`drives/${c.did}/done`]:t};
  if(m) up.call = {mid:d.meet, name:m.name, lat:m.lat, lng:m.lng, t};
  planRef(g, hid).update(up)
    .then(() => { toast(m ? `Såten är bruten. Samling vid ${m.name}.` : 'Såten är bruten.'); driveSay(g, hid, m ? `Såten är bruten, patron ur. Samling vid ${m.name}.` : 'Såten är bruten, patron ur.'); }).catch(fail());
}
function driveCall(g, hid, mid, m){
  m = m || (planOf(g, hid).meets || {})[mid]; if(!m) return;
  planRef(g, hid, 'call').set({mid, name:m.name, lat:m.lat, lng:m.lng, t:Date.now()})
    .then(() => { toast(`Återsamling vid ${m.name} är skickad.`); driveSay(g, hid, `Återsamling vid ${m.name}.`); }).catch(fail());
}
/* Vart kartan ska visa när man börjar rita: jaktens pass. */
function planFit(g, hunt){ return planPasses(g, hunt).map(p => [p.lat, p.lng]); }
function planDrawDrive(g, hid, did){
  const hunt = (g.hunts || {})[hid], plan = planOf(g, hid), d = did && (plan.drives || {})[did];
  const di = driveList(plan).findIndex(([k]) => k === did), c = driveColor(di >= 0 ? di : driveList(plan).length);   // en ny såt får nästa färg
  startCustomDrawing({plan:g.id + '/' + hid, poly:true, cls:'border', pts:d ? parseBorder(d.ring) : [], fit:hunt ? planFit(g, hunt) : [], hint:'Tryck på kartan i varje hörn av såten.',
    style:p => p.length >= 3 ? [L.polygon(p, Object.assign({interactive:false}, DRIVE_STYLE, {color:c, fillColor:c, weight:3, fillOpacity:.15}))] : p.length === 2 ? [L.polyline(p, {color:c, weight:3, interactive:false})] : [],
    done:pts => {
      // En befintlig såt behåller namn, ordning och pass: bara ytan ändras
      const ds = driveList(plan), n = ds.length, ord = Math.min(1000, Math.max(-1, ...ds.map(([, x]) => ordOf(x))) + 1);
      (d ? planRef(g, hid, 'drives/' + did + '/ring').set(fmtBorder(pts)) : planRef(g, hid, 'drives/d-' + uid()).set({name:`Såt ${n + 1}`, ring:fmtBorder(pts), ord}))
        .then(() => toast(`Såten är sparad, ${fmtHa(areaHa(pts))}.`)).catch(fail());
      openPlan(g, hid);
    },
    cancel:() => openPlan(g, hid)});
  renderMarkers();   // alla pass syns medan man ritar
}
function planDrawRoute(g, hid, kind, rid, did){
  const hunt = (g.hunts || {})[hid], plan = planOf(g, hid), r = rid && (plan.routes || {})[rid];
  kind = r ? r.kind : (ROUTE_KIND[kind] ? kind : 'hund');
  const drive = r ? r.drive : did, dr = drive && (plan.drives || {})[drive];
  startCustomDrawing({plan:g.id + '/' + hid, poly:false, cls:'path', pts:r ? parseBorder(r.pts) : [], fit:dr ? parseBorder(dr.ring) : hunt ? planFit(g, hunt) : [], hint:`Tryck på kartan där ${kind === 'hund' ? 'hundföraren' : 'drevkarlen'} ska gå${dr ? ' i ' + driveName(dr) : ''}.`,
    style:p => p.length >= 2 ? routeStyle(kind, p) : [],
    done:pts => {
      const id = rid || 'r-' + uid(), v = {kind, pts:fmtBorder(pts)};
      if(r && r.who) v.who = r.who;
      if(r && r.uid) v.uid = r.uid;
      if(drive) v.drive = drive;
      planRef(g, hid, 'routes/' + id).set(v).then(() => toast(`Vägen är sparad, ${fmtDist(lineLen(pts))}.`)).catch(fail());
      openPlan(g, hid);
    },
    cancel:() => openPlan(g, hid)});
  renderMarkers();   // alla pass syns medan man ritar
}

/* Förbjudna skjutriktningar: tryck på riktningarna i kompassrosen.
   Passgrannarna (andra pass i jakten inom NEIGH_MAX meter) visas runt rosen i sin riktning, med nummer, och i en lista
   med namn, vem som står där, avstånd och riktning. Ligger en granne i en riktning som inte är spärrad syns det. */
const NEIGH_MAX = 1500, NEIGH_N = 8;
const dirIdx = deg => Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
function passNeighbors(g, hid, p){
  const hunt = (g.hunts || {})[hid];
  if(!p || !hunt) return [];
  return nearPasses(p, planPasses(g, hunt), planStands(planOf(g, hid)));
}
/* De närmaste passen och tornen runt p bland list (inom NEIGH_MAX), med riktning och avstånd */
function nearPasses(p, list, stands){
  return list.filter(q => q.id !== p.id)
    .map(q => { const b = bearingDeg(p, q); return {p:q, d:distM(p, q), b, i:dirIdx(b), who:((stands || {})[q.id] || {}).who || ''}; })
    .filter(x => x.d <= NEIGH_MAX).sort((a, b) => a.d - b.d).slice(0, NEIGH_N);
}
/* Passgrannarna till en nål utanför en jakt: pass och torn i samma område */
const pinNeighbors = p => !p ? [] : nearPasses(p, state.pins.filter(q => q.areaId === p.areaId && isStandType(typeById(q.typeId))));
function roseSvg(no, nb){
  const R = 100, r0 = 26, pt = (r, a) => `${(r * Math.sin(a * Math.PI / 180)).toFixed(2)},${(-r * Math.cos(a * Math.PI / 180)).toFixed(2)}`;
  const xy = (r, a) => pt(r, a).split(',');
  const nbs = (nb || []).map((x, k) => {
    // Avståndet läggs utanför numret: till höger om det på östra sidan, till vänster på västra, ovanför eller under i norr och söder
    const sn = Math.sin(x.b * Math.PI / 180), anc = sn > 0.35 ? 'start' : sn < -0.35 ? 'end' : 'middle';
    const [x0, y0] = xy(r0, x.b), [x1, y1] = xy(R + 12, x.b), [tx, ty] = xy(anc === 'middle' ? R + 29 : R + 24, x.b), open = !(no & (1 << x.i));
    return `<g class="rose-nb${open ? ' open' : ''}" aria-hidden="true"><line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/><circle cx="${x1}" cy="${y1}" r="9"/><text class="n" x="${x1}" y="${y1}">${k + 1}</text><text class="d" x="${tx}" y="${ty}" text-anchor="${anc}">${esc(fmtDist(x.d))}</text></g>`;
  }).join('');
  return `<svg class="rose" viewBox="-172 -142 344 284" role="group" aria-label="Skjutriktningar">${DIR16.map((d, i) => {
    const a0 = i * 22.5 - 11.25, a1 = a0 + 22.5, on = !!(no & (1 << i)), lp = pt(i % 2 ? 80 : 74, i * 22.5).split(',');
    return `<g class="rose-w${on ? ' on' : ''}" data-i="${esc(i)}" role="button" tabindex="0" aria-pressed="${on}" aria-label="${d}"><path d="M${pt(r0, a0)}L${pt(R, a0)}A${R} ${R} 0 0 1 ${pt(R, a1)}L${pt(r0, a1)}A${r0} ${r0} 0 0 0 ${pt(r0, a0)}Z"/><text x="${lp[0]}" y="${lp[1]}">${d}</text></g>`;
  }).join('')}<circle r="${r0 - 4}" class="rose-c"/><circle r="5" class="rose-me"/>${nbs}</svg>`;
}
function neighborList(nb, no){
  if(!nb.length) return `<p class="small muted" id="roseNb">Inga andra pass i jakten inom ${fmtDist(NEIGH_MAX)}.</p>`;
  return `<div class="lbl">Passgrannar inom ${fmtDist(NEIGH_MAX)}</div><ol class="rose-nbl" id="roseNb">${nb.map((x, k) => {
    const open = !(no & (1 << x.i));
    return `<li class="${open ? 'open' : ''}"><span class="rose-nbn">${k + 1}</span><span><b>${esc(x.p.name || 'Pass')}</b>${x.who ? ' (' + esc(x.who) + ')' : ''} · ${esc(fmtDist(x.d))} mot ${DIR16[x.i]} (${Math.round(x.b)}°)<br><span class="small ${open ? 'warn' : 'muted'}">${open ? '⚠ Riktningen mot passet är inte spärrad' : 'Riktningen är spärrad'}</span></span></li>`;
  }).join('')}</ol>`;
}
/* Jaktens skjutriktningar för ett pass. De börjar från passets egna. Sparas de olika från passets gäller de bara i den
   här jakten. Den som får ändra nålen kan också spara dem på passet, så att de gäller i alla jakter. */
function openDirs(g, hid, pid){
  const p = pinById(pid), plan = planOf(g, hid), s = (plan.stands || {})[pid] || {}, who = (planStands(plan)[pid] || {}).who;
  const base = pinNo(p), own = !!p && canEditPin(p) && !p.example;
  let no = noOf(s, p);
  const nb = passNeighbors(g, hid, p), bd = maskDirs(base);
  openModal(`<h2>Skjutriktningar</h2><p class="note" style="margin-top:0"><b>${esc(p ? p.name || 'Pass' : 'Pass')}</b>${who ? ' (' + esc(who) + ')' : ''}. Tryck på de riktningar där det är <b>förbjudet</b> att skjuta. Norr är uppåt, som på kartan. Siffrorna runt rosen är passgrannarna.</p>
    <div id="roseBox"></div><p class="small" id="roseTxt"></p>
    <p class="small muted" id="roseBase">${bd.length ? `Passets sparade riktningar: ej mot ${esc(bd.join(', '))}.` : 'Passet har inga sparade riktningar.'} <span id="roseMode"></span></p>
    ${own ? '<label class="checkline"><input type="checkbox" id="roseKeep"> Spara på passet, så att det gäller i alla jakter</label>' : ''}
    <div id="roseNbBox"></div>
    <div class="actions"><button class="btn primary grow" type="button" id="roseOk">Spara</button><button class="btn" type="button" id="roseClear">Rensa</button>${base ? '<button class="btn" type="button" id="roseReset">Som passet</button>' : ''}<button class="btn ghost" type="button" id="roseCancel">Avbryt</button></div>`, m => {
    const keep = () => !!(m.querySelector('#roseKeep') || {}).checked;
    const draw = () => {
      m.querySelector('#roseBox').innerHTML = roseSvg(no, nb);
      m.querySelector('#roseNbBox').innerHTML = neighborList(nb, no);
      const d = maskDirs(no);
      m.querySelector('#roseTxt').textContent = d.length ? `Förbjudet att skjuta mot ${d.join(', ')}.` : 'Inga förbjudna riktningar.';
      m.querySelector('#roseMode').textContent = no === base || keep() ? '' : 'Ändringen gäller bara den här jakten.';
    };
    const kb = m.querySelector('#roseKeep'); if(kb) kb.addEventListener('change', draw);
    const rb = m.querySelector('#roseReset'); if(rb) rb.addEventListener('click', () => { no = base; draw(); });
    const toggle = w => { if(!w) return; no ^= 1 << +w.dataset.i; draw(); };
    m.querySelector('#roseBox').addEventListener('click', e => toggle(e.target.closest('.rose-w')));
    m.querySelector('#roseBox').addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); const i = e.target.closest('.rose-w'); toggle(i); const n = m.querySelector(`.rose-w[data-i="${esc(i && i.dataset.i)}"]`); if(n) n.focus(); } });
    m.querySelector('#roseClear').addEventListener('click', () => { no = 0; draw(); });
    m.querySelector('#roseCancel').addEventListener('click', () => openPlan(g, hid));
    m.querySelector('#roseOk').addEventListener('click', () => {
      if(keep() && p && no !== base){ if(no) p.no = no; else delete p.no; p.updated = Date.now(); save(); renderAll(); }
      // Samma som passet: jakten följer passet (inget eget värde). Annars sparas jaktens eget, även 0 = inga.
      const hv = keep() || no === pinNo(p) ? null : no;
      if(hv !== (typeof s.no === 'number' ? s.no : null)) planRef(g, hid, 'stands/' + pid + '/no').set(hv).catch(fail());
      openPlan(g, hid);
    });
    draw();
  });
}
$('#popPlan').addEventListener('change', e => { state.settings.planOn = e.target.checked; save(); renderMarkers(); renderPlan(); });
