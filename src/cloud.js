/* ---------- Moln: jaktlag, rättigheter, jakter och positioner (Firebase Realtime Database) ---------- */
const FB_VER = '10.12.2', FBKEY = 'faltkartan.fb', NAMEKEY = 'faltkartan.name';
const BAKED_CFG = {apiKey:"AIzaSyDlhnsDFs3HxuMmGPYBUm-3e0ZBmVsCiq0", authDomain:"jaktkartan-daa0a.firebaseapp.com", databaseURL:"https://jaktkartan-daa0a-default-rtdb.europe-west1.firebasedatabase.app", projectId:"jaktkartan-daa0a", storageBucket:"jaktkartan-daa0a.firebasestorage.app", messagingSenderId:"813258995773", appId:"1:813258995773:web:00660a1eb536eaa85cd254"};
const ROLES = {admin:'Admin', leader:'Jaktledare', editor:'Medlem', viewer:'Läsare'};
const ROLE_HELP = {admin:'Allt, även medlemmar och rättigheter', leader:'Skapa jakter, ändra nålar', editor:'Lägga till och ändra nålar', viewer:'Bara titta'};
let fb = null;
const cloud = {autoOff:{}, autoShared:false, cleanAfter:3600000, cleaning:{}, owner:undefined, creator:false, ownRef:null, cfg:null, status:'off', user:null, groups:{}, ugRef:null, sharing:false, watchId:null, lastSent:0, err:'', pending:null, pend:{}, profile:null};
const newCode = n => { const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', a = new Uint32Array(n); crypto.getRandomValues(a); return Array.from(a, x => abc[x % 32]).join(''); };
const canon = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort().reduce((r, key) => { r[key] = v[key]; return r; }, {}) : v);
const lsGet = k => { try { return localStorage.getItem(k); } catch(e){ return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch(e){} };
const b64e = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const b64d = s => decodeURIComponent(escape(atob(s.replace(/-/g,'+').replace(/_/g,'/'))));

/* Firebase App Check med reCAPTCHA Enterprise (Google Cloud Fraud Defense): databasen tar bara emot anrop från den riktiga sidan och appen, inte från skript
   som bara har den publika konfigurationen. Nyckeln är reCAPTCHA Enterprise-nyckelns ID (webbnyckel), som inte är hemlig.
   Tom nyckel = App Check används inte. Se README (App Check) för hur nyckeln skapas och hur kravet slås på i Firebase. */
const APPCHECK_KEY = '6Lf3BEEuAAAAABbq-jgbYqB64JdJ0AhSavyl1azu';
const appCheckKey = () => typeof window.JK_APPCHECK === 'string' ? window.JK_APPCHECK : APPCHECK_KEY;
let appCheck = null;
async function appCheckStart(){
  const key = appCheckKey(); if(!key || appCheck) return;
  try {
    await loadScript(`firebase/${FB_VER}/firebase-app-check-compat.js`);
    const ac = firebase.appCheck(); ac.activate(new firebase.appCheck.ReCaptchaEnterpriseProvider(key), true); appCheck = ac;
    // Hämta en token direkt, och igen varje gång sidan syns (skärmen tänds), så att det finns en färsk till bakgrunden
    appCheckToken();
    document.addEventListener('visibilitychange', () => { if(!document.hidden) appCheckToken(); });
  } catch(e){ diagHit('App Check kunde inte startas'); }
}
/* Token för App Check till anrop som går utanför Firebase-biblioteket: appens egen HTTP, som skickar positionen när skärmen är släckt.
   Tom om App Check inte används. Hämtningen får aldrig stoppa positionen: förnyelsen kräver reCAPTCHA, som kanske inte hinner
   eller fungerar när skärmen är släckt. Svarar den inte inom AC_WAIT, eller misslyckas den (Firebase svarar då med en ogiltig
   token och error), används den senaste token som fortfarande gäller i minst AC_MARGIN. Annars skickas anropet utan token.
   Hur länge en token gäller ställs in i Firebase (App Check → Apps → webbappen → Token time to live, se README). */
const AC_WAIT = 4000, AC_MARGIN = 30000, acLast = {t:'', exp:0};
async function appCheckToken(){
  if(!appCheck) return '';
  let timer = null;
  try {
    const t = await Promise.race([
      Promise.resolve(appCheck.getToken()).then(r => (r && !r.error && r.token) || ''),
      new Promise(res => { timer = setTimeout(() => res(''), AC_WAIT); })]);
    if(t){ const exp = natJwtExp(t); if(exp > Date.now()){ acLast.t = t; acLast.exp = exp; } return t; }
  } catch(e){ /* som när den inte svarar */ } finally { clearTimeout(timer); }
  return acLast.exp - Date.now() > AC_MARGIN ? acLast.t : '';
}
function loadCfg(){ if(BAKED_CFG) return BAKED_CFG; try { return JSON.parse(lsGet(FBKEY) || 'null'); } catch(e){ return null; } }
function parseCfg(text){
  const out = {};
  for(const k of ['apiKey','authDomain','databaseURL','projectId','appId','storageBucket','messagingSenderId']){
    const r = new RegExp('["\']?' + k + '["\']?\\s*:\\s*["\']([^"\']+)["\']').exec(text || ''); if(r) out[k] = r[1];
  }
  return out.apiKey && out.databaseURL && out.projectId ? out : null;
}
function loadScript(src){ return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load')); document.head.appendChild(s); }); }
async function cloudInit(){
  const cfg = loadCfg(); if(!cfg){ cloud.status = 'off'; renderJakt(); return; }
  cloud.cfg = cfg; cloud.status = 'loading'; renderJakt();
  try {
    // Firebase ligger på sidans egen domän (firebase/<version>/, byggs från src/vendor/firebase)
    for(const m of ['app','auth','database']) await loadScript(`firebase/${FB_VER}/firebase-${m}-compat.js`);
    if(!firebase.apps || !firebase.apps.length) firebase.initializeApp(cfg);
    await appCheckStart();   // före databasen, så att första anropet redan har en token
    fb = {auth:firebase.auth(), db:firebase.database()};
    fb.auth.onAuthStateChanged(onAuth);
  } catch(e){ cloud.status = 'error'; cloud.err = 'Kunde inte ansluta till Firebase. Kontrollera nätverket och konfigurationen.'; renderJakt(); }
}
const myUid = () => cloud.user ? cloud.user.uid : null;
const myName = () => (lsGet(NAMEKEY) || (cloud.user && cloud.user.displayName) || 'Jägare').slice(0, 60);
const myRole = g => g.kind === 'member' ? ((g.members[myUid()] || {}).role || null) : null;
/* Ett lag som bara visas från den sparade kopian (tcLive) går inte att ändra förrän molnet har svarat */
const canEditGroup = g => tcLive(g) && ['admin','leader','editor'].includes(myRole(g));
const canLeadGroup = g => tcLive(g) && ['admin','leader'].includes(myRole(g));
const isAdminGroup = g => tcLive(g) && myRole(g) === 'admin';
function canEditArea(a){ if(!a || !a.gid) return true; const g = cloud.groups[a.gid]; return !!g && canEditGroup(g); }
function canEditPin(p){ return canEditArea(p.areaId ? areaById(p.areaId) : null); }
// Provperiod, betalning och ägaren: se acct.js
const canCreate = () => !!cloud.user && !cloud.user.isAnonymous && acctCanCreate();
const gname = g => g && g.meta ? g.meta.name : 'Jaktlag';

let renderTimer = null;
/* Med släckt skärm (eller appen i bakgrunden) ritas inget om: det sparar batteri när positioner och meddelanden kommer in.
   Allt ritas om när skärmen tänds igen. */
let renderDirty = false;
/* Fickläget (pocket) är en svart skärm över allt: då ritas inget heller, men GPS och sändning fortsätter. */
const pocket = {on:false, t:null};
const noDraw = () => document.hidden || pocket.on;
function redrawIfDirty(){ if(noDraw() || !renderDirty) return; renderDirty = false; if(myPos) showMe(myPos.lat, myPos.lng, myPos.acc); renderPositions(); scheduleRender(); }
document.addEventListener('visibilitychange', redrawIfDirty);
/* Ligger ett finger på skärmen ritas panelen inte om förrän det lyfts: annars byts knappen ut under fingret och trycket
   försvinner (det gick inte att trycka på knappar när något ritades om ofta). Högst 3 s, ifall pointerup aldrig kommer. */
const touchHold = {down:0, up:0};
window.addEventListener('pointerdown', () => { touchHold.down = Date.now(); touchHold.up = 0; diagHit('tryck'); }, {capture:true, passive:true});
['pointerup', 'pointercancel'].forEach(ev => window.addEventListener(ev, () => { touchHold.up = Date.now(); }, {capture:true, passive:true}));
const touching = () => touchHold.down && !touchHold.up && Date.now() - touchHold.down < 3000;
function scheduleRender(){
  if(noDraw()){ renderDirty = true; return; }
  diagHit('scheduleRender');
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    if(touching()){ diagHit('väntar på fingret'); scheduleRender(); return; }
    const ae = document.activeElement, keep = ae && ae.id && $('#panel').contains(ae) && 'value' in ae ? {id:ae.id, v:ae.value} : null;
    renderAll();
    // Fick fältet ett nytt element läggs texten tillbaka. Är det samma element (chatten) lämnas det orört.
    if(keep){ const n = document.getElementById(keep.id); if(n && n !== ae && n.type !== 'checkbox'){ n.value = keep.v; n.focus(); } }
  }, 30);
}

function onAuth(user){
  for(const gid of Object.keys(cloud.groups)) dropGroup(gid, true);
  for(const gid of Object.keys(cloud.pend)) pendStop(gid);
  if(cloud.ugRef){ cloud.ugRef.off(); cloud.ugRef = null; }
  if(cloud.ownRef){ cloud.ownRef.off(); cloud.ownRef = null; }
  cloud.profile = null;
  cloud.owner = undefined; cloud.creator = false; acctStop();
  stopSharing(true);
  cloud.user = user; cloud.status = user ? 'in' : 'out';
  if(user){
    cloud.ugRef = fb.db.ref('userGroups/' + user.uid);
    cloud.ugRef.on('value', s => {
      const v = s.val() || {};
      for(const gid of Object.keys(cloud.groups)) if(!v[gid] || v[gid] === 'pending') dropGroup(gid);
      for(const gid of Object.keys(cloud.pend)) if(v[gid] !== 'pending') pendStop(gid);
      for(const gid of Object.keys(v)) if(v[gid] === 'pending') pendWatch(gid); else if(!cloud.groups[gid]) subGroup(gid, v[gid] === 'guest' ? 'guest' : 'member');
      scheduleRender();
    }, () => {});
    cloud.profile = phoneLoad(user.uid);
    phoneMigrate(user);
    // Den första som loggar in med Google blir ägare. Andra får en provperiod (acct.js).
    acctStart(user);
    cloud.ownRef = fb.db.ref('owner');
    cloud.ownRef.on('value', s => {
      cloud.owner = s.val();
      if(!cloud.owner && !user.isAnonymous) fb.db.ref('owner').set(user.uid).then(() => toast('Du är nu ägare av appen och kan skapa jaktlag.', 5000)).catch(() => {});
      acctEnsure(); scheduleRender();
    }, () => {});
    if(!user.isAnonymous) fb.db.ref('creators/' + user.uid).get().then(s => { cloud.creator = s.val() === true; scheduleRender(); }).catch(() => {});
    if(cloud.pending){ const c = cloud.pending; cloud.pending = null; joinByCode(c); }
  }
  tcAuth(user);
  scheduleRender();
}
function purgeLocal(gid){
  const ids = new Set(state.areas.filter(a => a.gid === gid).map(a => a.id));
  state.pins = state.pins.filter(p => !ids.has(p.areaId));
  state.areas = state.areas.filter(a => a.gid !== gid);
}
/* keep: laget släpps bara för att inloggningen ändras (onAuth), inte för att man lämnat det: kopian ändras inte */
function dropGroup(gid, keep){
  const g = cloud.groups[gid]; if(!g) return;
  g.refs.forEach(r => r.off()); Object.values(g.posRefs).forEach(r => r.off()); Object.values(g.trailRefs).forEach(r => r.off()); Object.values(g.obsRefs).forEach(r => r.off()); Object.values(g.msgRefs).forEach(r => r.off()); Object.values(g.checkRefs).forEach(r => r.off()); Object.values(g.phoneRefs).forEach(r => r.off()); delete cloud.groups[gid];
  purgeLocal(gid); scheduleRender(); renderPositions();
  if(!keep) tcSave();   // lämnat laget eller tagits bort: bort ur kopian direkt
}
function forgetGroup(gid){ if(fb && cloud.user) fb.db.ref('userGroups/' + myUid() + '/' + gid).remove().catch(() => {}); dropGroup(gid); guestAccountDone(); }
/* En gäst som inte längre är med i någon jakt behöver inte sitt anonyma konto: det tas bort, så att gästkonton inte samlas
   i Firebase. Firebase kan neka om inloggningen är gammal; då loggas gästen bara ut (resten städas av Firebase, se README). */
function guestAccountDone(){
  const u = fb && fb.auth.currentUser;
  if(!u || !u.isAnonymous || Object.keys(cloud.groups).length || cloud.pending || eraseBusy) return;   // eraseBusy: Radera mitt konto raderar själv
  Promise.resolve().then(() => u.delete()).catch(() => fb.auth.signOut()).catch(() => {});
}
function newGroup(gid, kind){
  const g = {id:gid, kind, meta:null, members:{}, areas:{}, pins:{}, types:{}, hunts:{}, guests:{}, guest:null, refs:[], areaRefs:{}, huntRef:null, posRefs:{}, huntPos:{}, huntPosEnc:{}, trailRefs:{}, huntTrail:{}, huntTrailEnc:{}, keyRefs:{}, huntKey:{}, obsRefs:{}, huntObs:{}, huntPlan:{}, phoneRefs:{}, huntPhone:{}, huntRsvp:{}, msgRefs:{}, huntMsg:{}, msgKeys:{}, checkRefs:{}, huntCheck:{}, sos:{}, disc:{}, live:{}, kills:{}, killsErr:false, huntLog:{}, archive:null};
  tcFill(g);
  return g;
}
function subGroup(gid, kind){
  const g = cloud.groups[gid] = newGroup(gid, kind);
  // Svar från molnet (även ett nekat) ersätter den sparade kopian för den delen (g.live), och kopian sparas om
  const got = path => { if(g.kind !== 'member' || !TC_PATHS.includes(path)) return; g.live[path] = true; tcDirty(); };
  const on = (path, fn) => { const r = fb.db.ref('groups/' + gid + '/' + path); r.on('value', s => { diagHit('moln: ' + path); if(cloud.groups[gid] === g){ got(path); fn(s.val()); } }, () => { if(cloud.groups[gid] === g){ got(path); fn(null, true); } }); g.refs.push(r); return r; };
  on('meta', v => { g.meta = v; if(!v){ forgetGroup(gid); toast('Du har inte längre åtkomst till ett jaktlag eller en jakt.'); return; } scheduleRender(); });
  on('types', v => { g.types = v || {}; applyRemote(gid); });
  on('msgKeys', v => { g.msgKeys = v || {}; msgPublish(g); for(const hid of myKeyHunts(g)) hkSync(g, hid); scheduleRender(); });
  if(kind === 'member') on('sos', v => { const prev = g.sosLoaded ? g.sos : undefined; g.sos = v || {}; g.sosLoaded = true; sosOnData(g, prev); natGpsMode(); });
  if(kind === 'member'){
    on('members', v => { g.members = v || {}; msgPublish(g); scheduleRender(); if(canLeadGroup(g) && !g.gearRef) g.gearRef = on('gear', (gv, err) => { if(err){ g.gearRef = null; return; } g.gear = gv || {}; scheduleRender(); });
      // Lagets arkiv med observationer: jaktledare och admin ser och rättar dem under tidigare jakter
      if(canLeadGroup(g) && !g.archRef) g.archRef = on('obsArchive', (av, err) => { if(err){ g.archRef = null; return; } g.archive = av || {}; hlogBackfill(g); scheduleRender(); hlogRefresh(g); });
      if(isAdminGroup(g) && !g.reqRef){
        g.reqRef = on('requests', (rv, err) => { if(err){ g.reqRef = null; return; } const prev = g.requests; g.requests = rv || {};
          if(prev) for(const [ru, r] of Object.entries(g.requests)) if(!prev[ru] && r) toast(`${r.name || 'Någon'} vill gå med i ${gname(g)}. Godkänn under Medlemmar.`, 7000);
          scheduleRender(); });
        g.invRef = on('inviteList', (iv, err) => { if(err){ g.invRef = null; return; } g.inviteList = iv || {}; invitesClean(g); scheduleRender(); });
      } });
    on('areas', v => { g.areas = v || {}; applyRemote(gid); });
    on('pins', v => { g.pins = v || {}; applyRemote(gid); });
    on('hunts', v => { g.hunts = v || {}; g.huntsLoaded = true; scheduleRender(); syncHuntPos(); huntInvitesCheck(); });
    on('guests', v => { g.guests = v || {}; scheduleRender(); });
    on('huntPlan', v => { const prev = g.planLoaded ? g.huntPlan : undefined; g.huntPlan = v || {}; g.planLoaded = true; planOnData(g, prev); scheduleRender(); });
    on('huntRsvp', v => { g.huntRsvp = v || {}; g.rsvpLoaded = true; syncHuntPos(); huntInvitesCheck(); });
    // Fällt vilt för statistiken (nekas läsningen, t.ex. innan de nya reglerna är publicerade, visas ett besked i fliken)
    on('kills', (v, err) => { g.kills = err ? {} : v || {}; g.killsErr = !!err; g.killsLoaded = !err; hlogBackfill(g); scheduleRender(); });
    // Tidigare jakter (se hlog.js)
    on('huntLog', (v, err) => { g.huntLog = err ? {} : v || {}; g.logErr = !!err; g.logLoaded = !err; hlogBackfill(g); scheduleRender(); hlogRefresh(g); });
  } else {
    on('guests/' + myUid(), v => {
      g.guest = v;
      if(!v) return;
      msgPublish(g);
      if(g.huntRef) return;
      on('sos', sv => { const prev = g.sosLoaded ? g.sos : undefined; g.sos = sv || {}; g.sosLoaded = true; sosOnData(g, prev); natGpsMode(); });
      on('huntPlan/' + v.hid, pv => { const prev = g.planLoaded ? g.huntPlan : undefined; g.huntPlan = pv ? {[v.hid]: pv} : {}; g.planLoaded = true; planOnData(g, prev); scheduleRender(); });
      // Vilka som deltar (nekas läsningen, till exempel med äldre regler, visas bara ingen lista)
      on('huntRsvp/' + v.hid, (rv, err) => { if(err) return; g.huntRsvp = rv ? {[v.hid]: rv} : {}; scheduleRender(); });
      // Nekas en läsning (t.ex. om den hinner före gästposten i databasen) försöker vi igen efter en stund,
      // annars skulle gästen sakna jaktens områden och nålar tills sidan laddas om.
      const alive = () => cloud.groups[gid] === g && g.guest && g.guest.hid === v.hid;
      const areasFor = hv => {
        const want = hv && hv.areas ? Object.keys(hv.areas).filter(k => hv.areas[k] === true) : [];
        for(const aid of want){ if(g.areaRefs[aid]) continue; g.areaRefs[aid] = true;
          const retry = () => { delete g.areaRefs[aid]; setTimeout(() => { if(alive()) areasFor((g.hunts || {})[v.hid]); }, 3000); };
          on('areas/' + aid, (av, err) => { if(err){ retry(); return; } if(av) g.areas[aid] = av; else delete g.areas[aid]; applyRemote(gid); });
          on('pins/' + aid, (pv, err) => { if(err){ retry(); return; } if(pv) g.pins[aid] = pv; else delete g.pins[aid]; applyRemote(gid); }); }
        for(const aid of Object.keys(g.areas)) if(!want.includes(aid)){ delete g.areas[aid]; delete g.pins[aid]; }
        applyRemote(gid);
      };
      const subHunt = () => { g.huntRef = on('hunts/' + v.hid, (hv, err) => {
        if(err){ g.huntRef = null; setTimeout(() => { if(alive() && !g.huntRef) subHunt(); }, 3000); return; }
        g.hunts = hv ? {[v.hid]: hv} : {}; g.huntsLoaded = true; syncHuntPos(); areasFor(hv);
      }); };
      subHunt();
    });
  }
  if(g.cached) applyRemote(gid);
}
function applyRemote(gid){
  const g = cloud.groups[gid]; if(!g) return;
  const hidden = state.settings.hiddenAreas || {};
  purgeLocal(gid);
  for(const [aid, a] of Object.entries(g.areas)){
    if(!a) continue;
    const clash = state.areas.find(x => x.id === aid); // privat område med samma id: ge det ett nytt
    if(clash){ const nid = 'a-' + uid(); state.pins.forEach(p => { if(p.areaId === aid) p.areaId = nid; }); clash.id = nid; }
    { const na = {id:aid, name:a.name || 'Område', gid, visible:!hidden[aid], updated:a.updated || 0}; if(typeof a.border === 'string' && a.border) na.border = a.border; if(a.lines && typeof a.lines === 'object') na.lines = JSON.parse(JSON.stringify(a.lines)); if(a.texts && typeof a.texts === 'object') na.texts = JSON.parse(JSON.stringify(a.texts)); state.areas.push(na); }
    for(const [pid, p] of Object.entries(g.pins[aid] || {})){
      if(p && typeof p.lat === 'number' && typeof p.lng === 'number'){
        const np = {id:pid, areaId:aid, name:p.name || '', note:p.note || '', typeId:p.typeId, lat:p.lat, lng:p.lng, created:p.created || 0, updated:p.updated || 0, by:p.by || ''};
        if(p.easy === true) np.easy = true;
        if(p.ammo === 'hagel' || p.ammo === 'kula') np.ammo = p.ammo;
        if(Number.isInteger(p.no) && p.no > 0 && p.no <= 0xffff) np.no = p.no;
        if(typeof p.ph === 'number' && p.ph > 0) np.ph = p.ph;
        state.pins.push(np);
      }
    }
  }
  for(const [tid, t] of Object.entries(g.types)){
    if(!t) continue; const loc = typeById(tid);
    const data = {name:t.name, color:t.color, icon:t.icon || 'dot', text:t.text || '', svamp:!!t.svamp, updated:t.updated || 0};
    if(!loc) state.types.push(Object.assign({id:tid, visible:true}, data));
    else if(loc.ghost || (t.updated || 0) >= (loc.updated || 0)){ Object.assign(loc, data); delete loc.ghost; }
  }
  for(const p of state.pins){ if(!typeById(p.typeId)) state.types.push({id:p.typeId, name:'Okänd typ', color:'#475569', icon:'dot', text:'', svamp:false, visible:true, ghost:true, updated:0}); }
  scheduleRender();
}
/* Ett pass kan vara lättillgängligt (easy), ha hagel eller kula som förstahandsval (ammo) och förbjudna skjutriktningar
   (no, en bitmask som i jaktplanen). ph är tiden då nålens bild sparades: bilden ligger i photos/<område>/<nål>. */
const pinJson = p => Object.assign({name:String(p.name || '').slice(0, 200), note:String(p.note || '').slice(0, 5000), typeId:p.typeId, lat:p.lat, lng:p.lng, created:p.created || 0, updated:p.updated || 0, by:p.by || myUid()},
  p.easy === true ? {easy:true} : {}, p.ammo === 'hagel' || p.ammo === 'kula' ? {ammo:p.ammo} : {},
  Number.isInteger(p.no) && p.no > 0 && p.no <= 0xffff ? {no:p.no} : {}, typeof p.ph === 'number' && p.ph > 0 ? {ph:p.ph} : {});
const typeJson = t => ({name:String(t.name || '').slice(0, 80), color:t.color, icon:t.icon || 'dot', text:String(t.text || '').slice(0, 8), svamp:!!t.svamp, updated:t.updated || 0});
/* Jämför det som visas med det som ligger i molnet och skriver skillnaden. Körs vid varje sparning. */
function cloudSync(){
  if(!fb || !cloud.user) return;
  for(const g of Object.values(cloud.groups)){
    if(g.kind !== 'member' || !canEditGroup(g)) continue;
    const up = {}, want = {};
    for(const a of state.areas){ if(a.gid !== g.id) continue;
      const aj = {name:a.name, updated:a.updated || 0}; if(a.border) aj.border = a.border; if(a.lines && Object.keys(a.lines).length) aj.lines = JSON.parse(JSON.stringify(a.lines)); if(a.texts && Object.keys(a.texts).length) aj.texts = JSON.parse(JSON.stringify(a.texts));
      if(!g.areas[a.id] || canon(g.areas[a.id]) !== canon(aj)){ up['areas/' + a.id] = aj; g.areas[a.id] = aj; }
      want[a.id] = {};
    }
    for(const p of state.pins){ if(want[p.areaId]){ if(!p.by) p.by = myUid(); want[p.areaId][p.id] = pinJson(p); } }
    const photoUp = [];
    for(const aid of Object.keys(g.areas)){ if(!want[aid]){ up['areas/' + aid] = null; if(g.pins[aid]){ up['pins/' + aid] = null; if(Object.values(g.pins[aid]).some(x => x && x.ph)) up['photos/' + aid] = null; } delete g.areas[aid]; delete g.pins[aid]; } }
    const used = new Set();
    for(const [aid, pins] of Object.entries(want)){
      const have = g.pins[aid] || (g.pins[aid] = {});
      for(const [pid, pj] of Object.entries(pins)){ used.add(pj.typeId); if(!have[pid] || canon(have[pid]) !== canon(pj)){
        // Ny eller ändrad bild: laddas upp när nålen sparas. Borttagen bild: tas bort i molnet.
        const was = have[pid] && have[pid].ph;
        if(pj.ph && pj.ph !== was) photoUp.push([aid, pid, pj.ph]); else if(was && !pj.ph) up['photos/' + aid + '/' + pid] = null;
        up['pins/' + aid + '/' + pid] = pj; have[pid] = pj; } }
      for(const pid of Object.keys(have)){ if(!pins[pid]){ up['pins/' + aid + '/' + pid] = null; if(have[pid] && have[pid].ph) up['photos/' + aid + '/' + pid] = null; delete have[pid]; } }
    }
    for(const tid of used){ const t = typeById(tid); if(!t || t.ghost) continue;
      const cur = g.types[tid];
      if(!cur || ((t.updated || 0) > (cur.updated || 0) && canon(cur) !== canon(typeJson(t)))){ const tj = typeJson(t); up['types/' + tid] = tj; g.types[tid] = tj; } }
    if(Object.keys(up).length){
      fb.db.ref('groups/' + g.id).update(up).catch(() => { toast(`Ändringen kunde inte sparas i ${gname(g)}. Du kanske saknar behörighet.`, 5000); refetch(g); });
    }
    for(const [aid, pid, ph] of photoUp) photoUpload(g, aid, pid, ph);
  }
}
function refetch(g){
  const get = p => fb.db.ref('groups/' + g.id + '/' + p).get().then(s => s.val() || {}).catch(() => ({}));
  Promise.all([get('areas'), get('pins'), get('types')]).then(([a, p, t]) => { if(cloud.groups[g.id] !== g) return; g.areas = a; g.pins = p; g.types = t; applyRemote(g.id); });
}

/* ---------- Lagens data offline ----------
   Realtime Database på webben sparar inget mellan sessioner, så utan täckning syntes inga gränser, pass eller jakter
   från laget. Därför sparas en kopia av varje lag man är medlem i (namn, medlemmar, områden, nålar, typer, jakter och
   jaktplaner) i IndexedDB, per inloggad användare. Den visas direkt vid start, även innan Firebase har laddats, och
   ersätts del för del när molnet svarar (g.live). Gäster (en enda jakt via jaktkod) och delad jaktdata (positioner,
   spår, observationer, meddelanden, incheckningar, svar) sparas inte.
   Kopian rensas när man loggar ut, och ett lag tas bort ur den när man lämnar laget eller tas bort ur det.
   Så länge något av laget bara kommer från kopian går laget inte att ändra (canEditGroup med flera): då kan inget som
   tagits bort i molnet skrivas tillbaka av cloudSync, och kopian skriver aldrig något till molnet. */
const TC_PATHS = ['meta', 'members', 'areas', 'pins', 'types', 'hunts', 'huntPlan'], TC_UID = 'jk.teamUid', TC_DB = 'jk-team', TC_STORE = 'teams', TC_SAVE_MS = 1500;
const tc = {uid:null, data:null, q:Promise.resolve(), timer:null, db:null, saves:0};
/* Laget visar något som bara kommer från kopian */
const tcLive = g => !g || !g.cached || TC_PATHS.every(p => g.live && g.live[p]);
function tcOpen(){
  if(!tc.db) tc.db = new Promise((res, rej) => {
    const r = indexedDB.open(TC_DB, 1);
    r.onupgradeneeded = () => { if(!r.result.objectStoreNames.contains(TC_STORE)) r.result.createObjectStore(TC_STORE); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('blocked'));
  }).catch(e => { tc.db = null; throw e; });
  return tc.db;
}
/* Alla läsningar och skrivningar i tur och ordning, så att en rensning vid utloggning aldrig följs av en äldre sparning */
function tcOp(mode, fn){
  const run = () => tcOpen().then(db => new Promise(res => {
    const tx = db.transaction(TC_STORE, mode), r = fn(tx.objectStore(TC_STORE));
    tx.oncomplete = () => res(r && 'result' in r ? r.result : null); tx.onerror = tx.onabort = () => res(null);
  })).catch(() => null);
  return (tc.q = tc.q.then(run, run));
}
const tcClone = v => v == null ? v : JSON.parse(JSON.stringify(v));
/* Fyll ett nytt lag från kopian (bara medlemslag, och bara kopian för den som är inloggad) */
function tcFill(g){
  const d = g.kind === 'member' && tc.data && tc.data[g.id];
  if(!d || (cloud.user && cloud.user.uid !== tc.uid)) return;
  for(const k of TC_PATHS) if(d[k] != null) g[k] = tcClone(d[k]);
  g.cached = true;
}
function tcDirty(){ if(!tc.uid || tc.timer) return; tc.timer = setTimeout(tcSave, TC_SAVE_MS); }
function tcSave(){
  clearTimeout(tc.timer); tc.timer = null;
  const uid = tc.uid; if(!uid || !cloud.user || cloud.user.uid !== uid || typeof indexedDB === 'undefined') return;
  const groups = {};
  for(const g of Object.values(cloud.groups)){
    if(g.kind !== 'member' || !g.meta) continue;
    const d = groups[g.id] = {}; for(const k of TC_PATHS) d[k] = tcClone(g[k]);
  }
  tc.data = groups; tc.saves++;
  return tcOp('readwrite', st => st.put({uid, t:Date.now(), groups}, uid));
}
function tcClear(){
  const uid = tc.uid; clearTimeout(tc.timer); tc.timer = null; tc.uid = null; tc.data = null;
  try { localStorage.removeItem(TC_UID); } catch(e){}
  if(typeof indexedDB === 'undefined') return Promise.resolve();
  return tcOp('readwrite', st => uid ? st.delete(uid) : st.clear());
}
/* Inloggningen är känd: annan eller ingen användare rensar kopian, samma användare visar lagen från kopian tills
   molnet svarar (även utan täckning, då userGroups aldrig kommer). */
function tcAuth(user){
  tc.ready.then(() => {
    if(cloud.user !== user) return;
    if(!user || (tc.uid && tc.uid !== user.uid)) tcClear();
    if(!user) return;
    tc.uid = user.uid; lsSet(TC_UID, user.uid); tc.data = tc.data || {};
    for(const gid of Object.keys(tc.data)) if(!cloud.groups[gid]) subGroup(gid, 'member');
  });
}
/* Vid start: visa kopian för den som senast var inloggad, innan Firebase har svarat */
tc.ready = (() => {
  const uid = lsGet(TC_UID);
  if(!uid || typeof indexedDB === 'undefined') return Promise.resolve();
  return tcOp('readonly', st => st.get(uid)).then(rec => {
    if(!rec || !rec.groups || lsGet(TC_UID) !== uid) return;
    tc.uid = uid; tc.data = rec.groups;
    if(cloud.status === 'in' || cloud.status === 'out') return;   // inloggningen är redan känd: tcAuth tar hand om den
    for(const gid of Object.keys(tc.data)) if(!cloud.groups[gid]){ cloud.groups[gid] = newGroup(gid, 'member'); applyRemote(gid); }
  });
})();
// Appen kan stängas när som helst i bakgrunden: spara det som väntar direkt
document.addEventListener('visibilitychange', () => { if(document.hidden && tc.timer) tcSave(); });

/* Positioner */
const posLayer = L.layerGroup().addTo(map);
const initials = n => (n || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const ago = t => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? 'nyss' : m < 60 ? `för ${m} min sedan` : `för ${Math.round(m / 60)} h sedan`; };
/* Positioner delas bara under en pågående jakt. Varje jakt har sina egna positioner i groups/<lag>/huntPos/<jakt>,
   och säkerhetsreglerna släpper bara igenom läsning och skrivning mellan jaktens start och slut. */
/* En jakt kan planeras långt i förväg. Den startar antingen automatiskt vid starts, eller för hand (manual):
   då är starts satt till en sekund före sluttiden, så att reglerna räknar den som kommande tills jaktledaren trycker
   Starta jakten (som sätter starts till nu och tar bort manual). */
const huntLive = (h, now) => !!h && !h.manual && h.expires > (now || Date.now()) && !(h.starts > (now || Date.now()));
const huntState = (h, now) => { now = now || Date.now(); return !h ? 'gone' : h.expires <= now ? 'ended' : huntLive(h, now) ? 'live' : h.manual ? 'planned' : 'upcoming'; };
const MANUAL_GAP = 1000;
const dayMs = d => { const [y, m, dd] = String(d || todayISO()).split('-').map(Number); return new Date(y, m - 1, dd).getTime(); };
const huntDay = h => h.day || todayISO();
/* Sorteringsordning: dagen, och starttiden för jakter som startar vid en viss tid. */
const huntSort = h => h.manual || !h.starts ? dayMs(huntDay(h)) : h.starts;
const liveHunts = g => Object.entries(g.hunts || {}).filter(([hid, h]) => huntLive(h) && (g.kind === 'member' || (g.guest && g.guest.hid === hid))).map(([hid]) => hid);
const anyLiveHunt = () => Object.values(cloud.groups).some(g => liveHunts(g).length);
/* "Jag deltar": medlemmar svarar på jaktkortet. Den som gått med som gäst via jaktkod deltar alltid. */
/* Svaret på en inbjudan: {name, t} = deltar, {name, t, no:true} = har avböjt, inget = har inte svarat. */
const rsvpOf = (g, hid, u) => ((g.huntRsvp || {})[hid] || {})[u || myUid()] || null;
const going = r => !!r && !r.no;
/* Inbjuden: jakten har ingen lista över inbjudna (hela laget) eller så står man på listan (hunt.invited). */
const invitedTo = (g, hid, u) => { const h = (g.hunts || {})[hid]; return g.kind !== 'member' || !h || !h.invited || h.invited[u || myUid()] === true; };
const accepted = (g, hid) => g.kind === 'member' ? going(rsvpOf(g, hid)) : !!(g.guest && g.guest.hid === hid);
const declined = (g, hid) => g.kind === 'member' && !!(rsvpOf(g, hid) || {}).no;
/* Jaktens deltagare: har svarat Jag deltar, är jaktens gäst, eller är jaktledare eller admin. Bara de får läsa jaktens
   positioner, spår, incheckningar, meddelanden och telefonnummer (huntPart i src/rules.js). */
const inHunt = (g, hid) => accepted(g, hid) || (g.kind === 'member' && canLeadGroup(g));
const myLiveHunts = g => liveHunts(g).filter(hid => inHunt(g, hid));
/* Jakter där jag behöver jaktens nyckel: planerade och pågående som jag deltar i. Nyckeln skapas redan när jakten
   planeras, så att halsbanden kan få den före start (beslut D57, huntOpen i src/rules.js). */
const myKeyHunts = g => Object.entries(g.hunts || {}).filter(([hid, h]) => !!h && h.expires > Date.now() && (g.kind === 'member' || (g.guest && g.guest.hid === hid)) && inHunt(g, hid)).map(([hid]) => hid);
const acceptedLive = () => Object.values(cloud.groups).flatMap(g => liveHunts(g).filter(hid => accepted(g, hid)).map(hid => g.id + '/' + hid));
/* Delar positionen automatiskt när en jakt man deltar i startar, och slutar när den är slut.
   Stänger man av delningen själv under jakten startas den inte igen automatiskt för den jakten. */
function autoShare(){
  if(!fb || !cloud.user) return;
  const live = acceptedLive().filter(k => !cloud.autoOff[k]);   // jakter där man själv stängt av räknas inte
  if(cloud.sharing && cloud.autoShared && !live.length){ stopSharing(); toast('Jakten är slut. Din position delas inte längre.', 5000); return; }
  if(cloud.sharing || !live.length) return;
  // Jägaren väljer själv om positionen får gå via mobilnätet (share4g). Har hen inte svarat får hen frågan först.
  if(share4g() === 'no') return;
  if(!share4g()){ share4gAsk(); return; }
  startSharing();
  // Har man precis tryckt Jag deltar har man redan fått besked: ingen andra avisering
  if(cloud.sharing){ cloud.autoShared = true; if(Date.now() - (cloud.rsvpAt || 0) > 5000) toast(NAT.on ? 'Jakten har startat. Din position delas med jaktlaget, även med släckt skärm.' : 'Jakten har startat. Din position delas med jaktlaget medan appen är öppen.', 5000); }
}
/* Får positionen delas via mobilnätet? 'yes', 'no' eller '' (inte svarat). Sparas på enheten (jk.share4g). Frågan ställs
   när en jakt man deltar i startar, och svaret kan ändras under Inställningar. Slår man på Dela min position själv
   delas den, oavsett det sparade svaret. */
const SHARE4G_KEY = 'jk.share4g';
const share4g = () => { const v = lsGet(SHARE4G_KEY); return v === 'yes' || v === 'no' ? v : ''; };
function share4gSet(v){
  lsSet(SHARE4G_KEY, v); renderShare4g();
  if(v === 'yes') autoShare();
  else if(cloud.sharing && cloud.autoShared){ stopSharing(); renderJakt(); }
}
function share4gAsk(){
  if(cloud.share4gAsking) return;
  cloud.share4gAsking = true;
  openModal(`<h3>Dela din position via mobilnätet?</h3>
    <p>Jaktlaget ser var du är under jakten. Positionen är krypterad och bara de som är med i jakten kan läsa den. Svarar du nej syns du bara via jaktradion, om du har en.</p>
    <p class="note">Svaret sparas på den här enheten. Du kan ändra det under Inställningar.</p>
    <div class="btnrow"><button class="btn primary" type="button" id="share4gYes">Ja, dela</button><button class="btn" type="button" id="share4gNo">Nej</button></div>`, m => {
    const done = v => { closeModal(); share4gSet(v); if(v === 'no') toast('Din position delas inte via mobilnätet. Du kan ändra det under Inställningar.', 6000); };
    m.querySelector('#share4gYes').addEventListener('click', () => done('yes'));
    m.querySelector('#share4gNo').addEventListener('click', () => done('no'));
  });
  // Stängs rutan utan svar kommer frågan igen nästa gång appen öppnas. Under tiden delas positionen inte.
}
function renderShare4g(){
  const c = $('#popShare4g'); if(!c) return;
  const v = share4g(); c.checked = v === 'yes';
  $('#share4gNote').textContent = 'Krypterad, bara jaktens deltagare ser den. ' + (v === 'yes' ? 'Delas när en jakt du deltar i startar.' : v === 'no' ? 'Delas inte, om du inte slår på Dela min position själv.' : 'Du får frågan när nästa jakt du deltar i startar.');
}
$('#popShare4g').addEventListener('change', e => share4gSet(e.target.checked ? 'yes' : 'no'));
let huntPosTimer = null;
/* Tar bort en avslutad jakts delade data (positioner, spår, meddelanden, incheckningar och telefonnummer). Görs av vilken
   medlem som helst en timme efter sluttiden, så att inget ligger kvar om ingen jaktledare öppnar appen. */
const HUNT_SHARED = ['huntPos', 'huntTrail', 'huntKey', 'huntMsg', 'huntCheck', 'huntPhone'];
function huntDataClean(g, hid){
  const up = {}; for(const k of HUNT_SHARED) up[`${k}/${hid}`] = null;
  return fb.db.ref('groups/' + g.id).update(up).catch(() => {});
}
function syncHuntPos(){
  if(!fb || !cloud.user) return;
  let next = Infinity;
  for(const g of Object.values(cloud.groups)){
    const live = new Set(liveHunts(g)), part = new Set(myLiveHunts(g)), keyed = new Set(msgCryptoOk() ? myKeyHunts(g) : []);
    for(const hid of Object.keys(g.posRefs)) if(!part.has(hid)){ g.posRefs[hid].off(); delete g.posRefs[hid]; delete g.huntPos[hid]; delete g.huntPosEnc[hid]; delete g.disc[hid]; }
    for(const hid of Object.keys(g.trailRefs)) if(!part.has(hid)){ g.trailRefs[hid].off(); delete g.trailRefs[hid]; delete g.huntTrail[hid]; delete g.huntTrailEnc[hid]; }
    for(const hid of Object.keys(g.keyRefs)) if(!keyed.has(hid)){ g.keyRefs[hid].off(); delete g.keyRefs[hid]; delete g.huntKey[hid]; delete hk[g.id + '/' + hid]; }
    for(const hid of Object.keys(g.obsRefs)) if(!live.has(hid)){ g.obsRefs[hid].off(); delete g.obsRefs[hid]; delete g.huntObs[hid]; }
    for(const hid of Object.keys(g.msgRefs)) if(!part.has(hid)){ g.msgRefs[hid].off(); delete g.msgRefs[hid]; delete g.huntMsg[hid]; }
    for(const hid of Object.keys(g.checkRefs)) if(!part.has(hid)){ g.checkRefs[hid].off(); delete g.checkRefs[hid]; delete g.huntCheck[hid]; }
    for(const hid of Object.keys(g.phoneRefs)) if(!part.has(hid)){ g.phoneRefs[hid].off(); delete g.phoneRefs[hid]; delete g.huntPhone[hid]; }
    for(const hid of keyed){
      // Jaktens nyckel (msg.js), från planering till jaktens slut: positioner och spår är krypterade med den och avkrypteras
      // av posRefresh. Nekas läsningen (svaret Jag deltar eller jakten har inte hunnit fram, eller klockorna skiljer)
      // försöker vi igen om 3 s: utan nyckeln kan man varken skicka eller se positioner.
      if(!g.keyRefs[hid]){
        const kr = fb.db.ref(`groups/${g.id}/huntKey/${hid}`);
        kr.on('value', s => { diagHit('moln: huntKey'); if(g.keyRefs[hid] === kr){ g.huntKey[hid] = s.val(); hkSync(g, hid); posRefresh(g, hid); } }, () => { if(g.keyRefs[hid] === kr){ delete g.keyRefs[hid]; delete g.huntKey[hid]; setTimeout(syncHuntPos, 3000); } });
        g.keyRefs[hid] = kr;
      }
    }
    for(const hid of live){
      if(!g.obsRefs[hid]){
        const or = fb.db.ref(`groups/${g.id}/huntObs/${hid}`);
        or.on('value', s => { diagHit('moln: huntObs'); if(g.obsRefs[hid] === or){ g.huntObs[hid] = s.val() || {}; renderObs(); scheduleRender(); } }, () => { if(g.obsRefs[hid] === or){ delete g.obsRefs[hid]; delete g.huntObs[hid]; renderObs(); } });
        g.obsRefs[hid] = or;
      }
      // Resten läser bara jaktens deltagare (inHunt). Svarar man Jag deltar körs syncHuntPos igen och de läses då.
      if(!part.has(hid)) continue;
      // Telefonnummer. Nekas läsningen (svaret har inte hunnit fram) försöker vi igen nästa gång.
      if(!g.phoneRefs[hid]){
        const pr = fb.db.ref(`groups/${g.id}/huntPhone/${hid}`);
        pr.on('value', s => { diagHit('moln: huntPhone'); if(g.phoneRefs[hid] === pr){ g.huntPhone[hid] = s.val() || {}; renderPositions(); scheduleRender(); } }, () => { if(g.phoneRefs[hid] === pr){ delete g.phoneRefs[hid]; delete g.huntPhone[hid]; } });
        g.phoneRefs[hid] = pr;
      }
      if(!g.checkRefs[hid]){
        const cr = fb.db.ref(`groups/${g.id}/huntCheck/${hid}`);
        cr.on('value', s => { diagHit('moln: huntCheck'); if(g.checkRefs[hid] === cr){ const prev = g.huntCheck[hid]; g.huntCheck[hid] = s.val() || {}; checkNotify(g, hid, prev); natGpsMode(); powerUpdate(); scheduleRender(); } }, () => { if(g.checkRefs[hid] === cr){ delete g.checkRefs[hid]; delete g.huntCheck[hid]; } });
        g.checkRefs[hid] = cr;
      }
      if(!g.msgRefs[hid] && msgCryptoOk()){
        const mr = fb.db.ref(`groups/${g.id}/huntMsg/${hid}`);
        mr.on('value', s => { diagHit('moln: huntMsg'); if(g.msgRefs[hid] === mr){ g.huntMsg[hid] = s.val() || {}; msgOnData(g, hid); scheduleRender(); } }, () => { if(g.msgRefs[hid] === mr){ delete g.msgRefs[hid]; delete g.huntMsg[hid]; } });
        g.msgRefs[hid] = mr;
      }
      if(!g.trailRefs[hid]){
        const tr = fb.db.ref(`groups/${g.id}/huntTrail/${hid}`);
        tr.on('value', s => { diagHit('moln: huntTrail'); if(g.trailRefs[hid] === tr){ g.huntTrailEnc[hid] = s.val() || {}; posRefresh(g, hid); } }, () => { if(g.trailRefs[hid] === tr){ delete g.trailRefs[hid]; delete g.huntTrail[hid]; delete g.huntTrailEnc[hid]; renderTrails(); } });
        g.trailRefs[hid] = tr;
      }
      if(g.posRefs[hid]) continue;
      const r = fb.db.ref(`groups/${g.id}/huntPos/${hid}`);
      r.on('value', s => { diagHit('moln: huntPos'); if(g.posRefs[hid] === r){ g.huntPosEnc[hid] = s.val() || {}; posRefresh(g, hid); } }, () => { if(g.posRefs[hid] === r){ delete g.posRefs[hid]; delete g.huntPos[hid]; delete g.huntPosEnc[hid]; renderPositions(); } });
      g.posRefs[hid] = r;
    }
    // Jakter som passerat sluttiden städas bort efter en stund av en jaktledare eller admin, så att inget ligger kvar i databasen.
    // Andra medlemmar tar bort jaktens positioner, spår, meddelanden, incheckningar och telefonnummer (reglerna tillåter det en
    // timme efter sluttiden; en minut extra för att telefonens klocka kan gå före). Jakten, svaren och observationerna
    // (som arkiveras) lämnas åt jaktledaren.
    const lead = g.kind === 'member' && canLeadGroup(g), cleanAt = h => h.expires + cloud.cleanAfter + (lead ? 0 : 60000);
    if(g.kind === 'member') for(const [hid, h] of Object.entries(g.hunts || {}))
      if(h && cleanAt(h) <= Date.now() && !cloud.cleaning[g.id + '/' + hid]){ cloud.cleaning[g.id + '/' + hid] = true; if(lead) endHunt(g, hid, true); else huntDataClean(g, hid); }
    // Nästa gång en jakt startar, slutar eller ska städas
    for(const h of Object.values(g.hunts || {})) if(h){ for(const t of [h.starts, h.expires, cleanAt(h)]) if(t > Date.now() && t < next) next = t; }
  }
  if(cloud.sharing && !anyLiveHunt()){ stopSharing(); toast('Jakten är slut. Din position delas inte längre.', 5000); }
  autoShare(); phoneSync(); hkSyncAll();
  if(typeof checkPass === 'function') checkPass();
  renderPositions(); renderObs(); scheduleRender();
  clearTimeout(huntPosTimer);
  if(next < Infinity) huntPosTimer = setTimeout(syncHuntPos, Math.min(next - Date.now() + 1000, 2147483000));
}
/* Har någon inte hörts av på 5 minuter (telefonen låst, appen stängd eller ingen täckning) markeras hen på kartan och i
   listan med "senast sedd för X min sedan". Markören ligger kvar tills personen stoppar delningen eller jakten slutar. */
const POS_LOST_MS = 5 * 60000;
const posLost = p => Date.now() - p.t > POS_LOST_MS;
const lostAgo = p => { const m = Math.max(0, Math.round((Date.now() - p.t) / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
function activePositions(){
  const seen = {}, out = [];
  for(const g of Object.values(cloud.groups)) for(const pos of Object.values(g.huntPos || {})) for(const [uid, p] of Object.entries(pos || {})){
    if(!p || uid === myUid() || seen[uid] || typeof p.lat !== 'number') continue;
    seen[uid] = true; out.push(Object.assign({uid}, p));
  }
  return out;
}
/* Rutan för en person på kartan. Byggs när den öppnas, med personens senaste position. */
function posPopup(m){
  const p = m._p, lost = posLost(p);
  const el = h(`<div class="pp"><h4>${esc(p.name || 'Jägare')}</h4>${lost ? `<div class="pnote pos-lost-note">Senast sedd för ${lostAgo(p)} sedan (kl. ${esc(fmtClock(p.t))}). Telefonen kan vara låst, appen stängd eller sakna täckning.</div>` : ''}<div class="pnote">Position ${ago(p.t)}${p.acc ? ` · ±${Math.round(p.acc)} m` : ''}${myPos ? `<br>${fmtDist(distM(myPos, p))} bort` : ''}</div><div class="pbtns"><a class="navbtn" href="${navUrl(p.lat, p.lng)}" target="_blank" rel="noopener">${ICON_NAV}Navigera</a>${phoneOf(p.uid) ? `<a class="btn sm" data-tel href="${esc(telHref(phoneOf(p.uid)))}">Ring</a>` : ''}<button class="btn sm" type="button" data-follow>${follow.uid === p.uid ? 'Sluta följa' : 'Följ'}</button></div></div>`);
  el.querySelector('[data-follow]').addEventListener('click', () => { if(follow.uid === p.uid) followStop(); else followStart(p.uid); });
  return el;
}
function renderPositions(){
  if(noDraw()){ renderDirty = true; return; }
  // Markörerna flyttas och uppdateras där de står, i stället för att ritas om. Annars skulle en öppen ruta
  // för en person stängas varje gång någon i jakten skickar en ny position.
  const act = activePositions(), seen = new Set();
  for(const p of act){
    const lost = posLost(p), cls = 'pos-icon' + (lost ? ' lost' : ''), z = lost ? 400 : 500;
    const html = `<span class="pos-dot" style="background:${personColor(p.uid)}">${esc(initials(p.name))}</span><span class="pos-name">${esc(p.name || 'Jägare')}${lost ? ` · sedd för ${lostAgo(p)} sedan` : ''}</span>`;
    const icon = () => L.divIcon({className:cls, html, iconSize:[32,32], iconAnchor:[16,16], popupAnchor:[0,-14]});
    let m = posMarkers[p.uid];
    if(!m){
      m = L.marker([p.lat, p.lng], {icon:icon(), zIndexOffset:z});
      m.bindPopup(posPopup, {maxWidth:260});
      m.addTo(posLayer); posMarkers[p.uid] = m;
    } else {
      m.setLatLng([p.lat, p.lng]); m.setZIndexOffset(z);
      if(m._sig !== cls + html) m.setIcon(icon());
    }
    m._sig = cls + html; m._p = p; seen.add(p.uid);
  }
  for(const [u, m] of Object.entries(posMarkers)) if(!seen.has(u)){ posLayer.removeLayer(m); delete posMarkers[u]; }
  // Följer man någon flyttas kartan med hen. Slutar personen dela slutar man följa.
  if(follow.uid){ const p = act.find(x => x.uid === follow.uid); if(p) map.panTo([p.lat, p.lng], {animate:true}); else { followStop(); toast('Personen delar inte längre sin position.'); } }
  const pc = $('#posChips'); if(pc) pc.innerHTML = posChipsHtml();
  followChip();
  const el = $('#posCount'); if(el) el.textContent = posCountText();
  renderTrails();
  mrMapRender();   // Meshtastic-radioenheterna (meshradio.js)
}
/* ---------- Visa och följ en deltagare ----------
   Knapparna under Dela min position centrerar kartan på en person och öppnar hens ruta. Följ i rutan håller kartan
   centrerad på personen när positionen uppdateras, tills man drar i kartan eller trycker Sluta. */
let posMarkers = {};
const follow = {uid:null};
function posChipsHtml(){
  const act = activePositions().slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', 'sv'));
  return act.map(p => { const lost = posLost(p);
    return `<button class="pos-chip${follow.uid === p.uid ? ' on' : ''}${lost ? ' lost' : ''}" type="button" data-j="pos-go" data-u="${esc(p.uid)}" title="Visa ${esc(p.name || 'Jägare')} på kartan"><span class="pc-dot" style="background:${personColor(p.uid)}">${esc(initials(p.name))}</span>${esc(p.name || 'Jägare')} <span class="muted">${lost ? `senast sedd för ${lostAgo(p)} sedan` : esc(ago(p.t))}</span></button>`; }).join('');
}
function posFocus(uid, open){
  const p = activePositions().find(x => x.uid === uid); if(!p){ toast('Personen delar inte sin position just nu.'); return false; }
  if(!isDesktop()) setSheet('peek');
  map.setView([p.lat, p.lng], Math.max(map.getZoom(), 16), {animate:true});
  if(open) setTimeout(() => { const m = posMarkers[uid]; if(m) m.openPopup(); }, 350);
  return true;
}
function followStart(uid){ if(!posFocus(uid)) return; follow.uid = uid; map.closePopup(); followChip(); const pc = $('#posChips'); if(pc) pc.innerHTML = posChipsHtml(); }
function followStop(){ follow.uid = null; followChip(); const pc = $('#posChips'); if(pc) pc.innerHTML = posChipsHtml(); }
function followChip(){
  const el = $('#followChip'); if(!el) return;
  const p = follow.uid ? activePositions().find(x => x.uid === follow.uid) : null;
  el.hidden = !p;
  if(p) el.innerHTML = `Följer ${esc(p.name || 'Jägare')} <span class="fc-x">Sluta</span>`;
}
map.on('dragstart', () => { if(follow.uid){ followStop(); toast('Kartan följer inte längre.'); } });
const posCountText = () => { if(!anyLiveHunt()) return 'Positioner kan bara delas och ses medan en jakt pågår.'; const act = activePositions(), n = act.length, lost = act.filter(posLost).length;
  return n ? `${n} ${n === 1 ? 'person delar' : 'personer delar'} sin position just nu.${lost ? ` ${lost === 1 ? 'En' : lost} har inte hörts av på minst 5 minuter.` : ''}` : 'Ingen annan delar sin position just nu.'; };
setInterval(renderPositions, 60000);

/* Viltobservationer under jakten. Sparas bara i den pågående jakten (groups/<lag>/huntObs/<jakt>),
   syns bara medan jakten pågår och raderas när jakten avslutas. */
const obsLayer = L.layerGroup().addTo(map);
const obsKey = s => String(s || '?').replace(/[^A-Za-zÅÄÖåäö]/g, '').slice(0, 2) || '?';
function obsAll(){
  const out = [];
  for(const g of Object.values(cloud.groups)) for(const hid of liveHunts(g)) for(const [oid, o] of Object.entries(g.huntObs[hid] || {}))
    if(o && typeof o.lat === 'number' && typeof o.lng === 'number') out.push(Object.assign({oid, hid, g}, o));
  return out.sort((a, b) => b.t - a.t);
}
const canDelObs = o => o.by === myUid() || (o.g.kind === 'member' && canLeadGroup(o.g));
/* Som nålarna: bara observationer som ändrats ritas om, så att en öppen ruta inte stängs när någon annan lägger in en. */
const obsMarkers = new Map();   // lag/jakt/id -> {m, sig}
function renderObs(){
  const b = $('#btnObs'); if(b) b.hidden = !anyLiveHunt();
  pocketBtnSync();
  const seen = new Set();
  for(const o of obsAll()){
    const key = o.g.id + '/' + o.hid + '/' + o.oid, sig = [o.lat, o.lng, o.sp, o.n, o.note, o.name, o.t, o.by, o.kind, o.sex, o.age, o.shooter].join('\u0001'), cur = obsMarkers.get(key);
    seen.add(key);
    if(cur && cur.sig === sig) continue;
    if(cur) obsLayer.removeLayer(cur.m);
    const m = L.marker([o.lat, o.lng], {icon:L.divIcon({className:'obs-icon', html:`<span class="obs-dot${o.kind === 'kill' ? ' kill' : ''}">${esc(obsKey(o.sp))}</span>${o.n > 1 ? `<span class="obs-n">${o.n}</span>` : ''}`, iconSize:[30, 30], iconAnchor:[15, 15], popupAnchor:[0, -14]}), zIndexOffset:400});
    m.bindPopup(() => {
      const el = h(`<div class="pp"><h4>${o.kind === 'kill' ? 'Fällt: ' : ''}${esc(o.sp)}${o.n > 1 ? ' × ' + o.n : ''}</h4>${o.kind === 'kill' && killText(o) ? `<div class="pnote">${esc(killText(o))}</div>` : ''}<div class="pnote">${o.kind === 'kill' ? 'Fällt' : 'Sedd'} ${esc(fmtClock(o.t))} (${ago(o.t)})${o.name ? ' av ' + esc(o.name) : ''}${o.note ? '<br>' + esc(o.note) : ''}${myPos ? `<br>${fmtDist(distM(myPos, o))} bort` : ''}</div>${o.kind === 'kill' || canDelObs(o) ? `<div class="pbtns">${o.kind === 'kill' ? vrBtn() : ''}${canDelObs(o) ? '<button class="btn sm danger" type="button" data-obs-del>Ta bort</button>' : ''}</div>` : ''}</div>`);
      const d = el.querySelector('[data-obs-del]');
      if(d) d.addEventListener('click', () => confirmClick(d, 'Bekräfta', () => { map.closePopup(); fb.db.ref(`groups/${o.g.id}/huntObs/${o.hid}/${o.oid}`).remove().then(() => toast('Observationen är borttagen.')).catch(fail()); }));
      return el;
    });
    m.addTo(obsLayer);
    obsMarkers.set(key, {m, sig});
  }
  for(const [key, cur] of obsMarkers) if(!seen.has(key)){ obsLayer.removeLayer(cur.m); obsMarkers.delete(key); }
}
const fmtClock = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}`; };
const killText = o => [o.n > 1 ? o.n + ' st' : '', SEX[o.sex] && o.sex !== 'u' ? SEX[o.sex].toLowerCase() : '', AGE[o.age] && o.age !== 'u' ? (o.age === 'juv' ? 'ungdjur' : 'vuxen') : '', o.shooter ? 'skytt ' + o.shooter : ''].filter(Boolean).join(', ');
function obsList(g, hid){
  const all = Object.entries(g.huntObs[hid] || {}).filter(([, o]) => o).sort((a, b) => b[1].t - a[1].t);
  const row = ([oid, o]) => { const kill = o.kind === 'kill';
    return `<button class="obs-row" type="button" data-j="obs-go" data-g="${esc(g.id)}" data-h="${esc(hid)}" data-o="${esc(oid)}"><span class="obs-dot sm${kill ? ' kill' : ''}">${esc(obsKey(o.sp))}</span><span><b>${esc(o.sp)}</b>${!kill && o.n > 1 ? ' × ' + o.n : ''} <span class="muted">${esc(fmtClock(o.t))}${o.name ? ' · ' + esc(o.name) : ''}</span>${kill && killText(o) ? `<br><span class="small">${esc(killText(o))}</span>` : ''}${o.note ? `<br><span class="small muted">${esc(o.note)}</span>` : ''}</span></button>`; };
  const kills = all.filter(([, o]) => o.kind === 'kill'), seen = all.filter(([, o]) => o.kind !== 'kill');
  const sum = {}; for(const [, o] of kills) sum[o.sp] = (sum[o.sp] || 0) + (o.n || 1);
  return (kills.length ? `<div class="lbl">Fällt vilt (${kills.reduce((n, [, o]) => n + (o.n || 1), 0)})</div><div class="small">${Object.entries(sum).map(([k, n]) => esc(k) + ' ' + n).join(' · ')}</div>${kills.map(row).join('')}<div class="btnrow" style="margin-top:6px">${vrBtn()}</div>` : '')
    + `<div class="lbl">Viltobservationer</div>` + (seen.length ? seen.map(row).join('')
    : '<div class="small muted">Inga ännu. Tryck på kikaren på kartan för att lägga in en observation eller fällt vilt.</div>');
}
/* Viltobservation (kind 'obs') eller fällt vilt (kind 'kill', med kön, ålder och skytt). */
const SEX = {u:'Okänt kön', m:'Hane', f:'Hona'}, AGE = {u:'Okänd ålder', ad:'Vuxen', juv:'Ungdjur (årsunge, kalv, kid)'};
function openObsForm(ll, kind){
  const kill = kind === 'kill';
  const hunts = [];
  for(const g of Object.values(cloud.groups)) for(const hid of liveHunts(g)) hunts.push({g, hid, hunt:g.hunts[hid]});
  if(!hunts.length){ toast(kill ? 'Fällt vilt kan bara läggas in under en pågående jakt.' : 'Observationer kan bara läggas in under en pågående jakt.'); return; }
  const sel = hunts[0], sp = h0 => { const ids = Object.keys((h0.hunt || {}).species || {}).filter(k => h0.hunt.species[k]); return ids.map(viltById).filter(Boolean); };
  const opts = h0 => { const first = sp(h0), rest = VILT.filter(v => !first.includes(v)); return (first.length ? `<optgroup label="Jaktbart i jakten">${first.map(v => `<option>${esc(v.name)}</option>`).join('')}</optgroup>` : '') + `<optgroup label="Övrigt vilt">${rest.map(v => `<option>${esc(v.name)}</option>`).join('')}</optgroup><option value="__other">Annat …</option>`; };
  openModal(`<h2>${kill ? 'Fällt vilt' : 'Viltobservation'}</h2><form id="obForm">
    ${hunts.length > 1 ? `<label class="field"><span>Jakt</span><select class="input" id="obHunt">${hunts.map((x, i) => `<option value="${esc(i)}">${esc(x.hunt.name)} · ${esc(gname(x.g))}</option>`).join('')}</select></label>` : `<p class="note" style="margin-top:0">Sparas i jakten <b>${esc(sel.hunt.name)}</b> och syns för alla deltagare så länge jakten pågår.</p>`}
    <div class="row2"><label class="field"><span>Vilt</span><select class="input" id="obSp">${opts(sel)}</select></label>
    <label class="field"><span>Antal</span><input class="input" id="obN" type="number" inputmode="numeric" min="1" max="999" value="1"></label></div>
    <input class="input" id="obOther" maxlength="40" placeholder="Vilket vilt?" hidden>
    ${kill ? `<div class="row2"><label class="field"><span>Kön</span><select class="input" id="obSex">${Object.entries(SEX).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    <label class="field"><span>Ålder</span><select class="input" id="obAge">${Object.entries(AGE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label></div>
    <label class="field"><span>Skytt</span><input class="input" id="obShooter" maxlength="60" value="${esc(myName())}"></label>` : ''}
    <label class="field"><span>Anteckning (valfritt)</span><input class="input" id="obNote" maxlength="200" placeholder="Till exempel: hind och kalv, gick mot norr"></label>
    <div class="actions"><button class="btn primary grow" type="submit">Spara</button><button class="btn ghost" type="button" id="obCancel">Avbryt</button></div></form>`, m => {
    const hs = m.querySelector('#obHunt'), spSel = m.querySelector('#obSp'), other = m.querySelector('#obOther');
    if(hs) hs.addEventListener('change', () => { spSel.innerHTML = opts(hunts[+hs.value]); other.hidden = true; });
    spSel.addEventListener('change', () => { other.hidden = spSel.value !== '__other'; if(!other.hidden) other.focus(); });
    m.querySelector('#obCancel').addEventListener('click', closeModal);
    m.querySelector('#obForm').addEventListener('submit', e => {
      e.preventDefault();
      const x = hunts[hs ? +hs.value : 0], name = spSel.value === '__other' ? other.value.trim() : spSel.value;
      if(!name){ toast('Skriv vilket vilt.'); return; }
      const n = Math.max(1, Math.min(999, parseInt(m.querySelector('#obN').value, 10) || 1)), note = m.querySelector('#obNote').value.trim();
      const o = {sp:name.slice(0, 40), n, lat:+ll.lat.toFixed(6), lng:+ll.lng.toFixed(6), t:Date.now(), by:myUid(), name:myName(), kind:kill ? 'kill' : 'obs'}; if(note) o.note = note.slice(0, 200);
      if(kill){ o.sex = m.querySelector('#obSex').value; o.age = m.querySelector('#obAge').value; const sh = m.querySelector('#obShooter').value.trim(); if(sh) o.shooter = sh.slice(0, 60); }
      closeModal();
      if(!navigator.onLine) toast(`Ingen täckning: ${o.sp} skickas när täckningen kommer tillbaka. Håll appen öppen.`, 6000);
      fb.db.ref(`groups/${x.g.id}/huntObs/${x.hid}`).push(o).then(() => toast(kill ? `Fällt vilt: ${o.sp} är sparat i jakten.` : `${o.sp} är sparad i jakten.`)).catch(fail('Observationen kunde inte sparas. Pågår jakten fortfarande?'));
    });
  });
}

/* Efterregistrering: har någon missat att lägga in en observation eller fällt vilt under jakten, kan jaktledaren eller
   admin lägga in den efteråt. Jaktens egna observationer går bara att skriva medan jakten pågår (se reglerna), så den sparas
   direkt i lagets arkiv (obsArchive), utan namn, precis som observationerna som arkiveras när en jakt avslutas.
   Den syns i värmekartan. Den senaste efterregistreringen på enheten går att ångra. */
let lateLast = null;   // {gid, key, text}
function lateObsHtml(g){
  return `<h3 class="sec">Efter jakten</h3><p class="note" style="margin-top:0">Missade någon att lägga in en observation eller fällt vilt? Lägg in den i efterhand. Den sparas utan namn i lagets arkiv och syns i värmekartan.</p>
    <div class="btnrow"><button class="btn sm" type="button" data-j="obs-late" data-g="${esc(g.id)}">Efterregistrera observation</button><button class="btn sm" type="button" data-j="kill-late" data-g="${esc(g.id)}">Efterregistrera fällt vilt</button></div>`
    + (lateLast && lateLast.gid === g.id ? `<div class="btnrow"><button class="btn sm ghost" type="button" data-j="late-undo" data-g="${esc(g.id)}">Ångra: ${esc(lateLast.text)}</button></div>` : '');
}
function startLateObs(g, kind, opts){
  const kill = kind === 'kill'; opts = opts || {};
  closeModal();
  startPlacing({text:kill ? 'Flytta kartan så att korset hamnar där viltet fälldes.' : 'Flytta kartan så att korset hamnar där viltet sågs.', ok:kill ? 'Viltet fälldes här' : 'Viltet sågs här',
    done:ll => openLateObsForm(g, ll, kind, opts), cancel:opts.after});
}
const localDT = t => { const d = new Date(t), p = v => String(v).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
/* Formulär för en efterregistrerad eller ändrad observation eller fällt vilt. ll: platsen (null om den saknas).
   opts: {hid, hunt} för en tidigare jakt, {key, rec} för att ändra en befintlig, {t} förvald tid, {after} körs efter sparandet. */
function openLateObsForm(g, ll, kind, opts){
  opts = opts || {};
  const kill = kind === 'kill', now = Date.now(), rec = opts.rec || {}, edit = !!opts.key;
  const sp0 = rec.sp ? spName(rec.sp) : '', known = !sp0 || VILT.some(v => v.name === sp0);
  const t0 = Math.min(now, rec.t || opts.t || now);
  const title = edit ? (kill ? 'Ändra fällt vilt' : 'Ändra observation') : opts.hid ? (kill ? 'Lägg till fällt vilt' : 'Lägg till observation') : (kill ? 'Efterregistrera fällt vilt' : 'Efterregistrera observation');
  const where = opts.hunt ? ` i jakten <b>${esc(opts.hunt)}</b>` : '';
  openModal(`<h2>${title}</h2><form id="loForm" novalidate>
    <p class="note" style="margin-top:0">${kill ? `Syns i statistiken för <b>${esc(gname(g))}</b>${where} och, utan skytt, i värmekartan.` : `Sparas utan namn i arkivet för <b>${esc(gname(g))}</b>${where} och syns i värmekartan.`}</p>
    <div class="row2"><label class="field"><span>Vilt</span><select class="input" id="loSp">${VILT.map(v => `<option${v.name === sp0 ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}<option value="__other"${known ? '' : ' selected'}>Annat …</option></select></label>
    <label class="field"><span>Antal</span><input class="input" id="loN" type="number" inputmode="numeric" min="1" max="999" value="${Math.max(1, Math.round(rec.n) || 1)}"></label></div>
    <input class="input" id="loOther" maxlength="40" placeholder="Vilket vilt?" value="${known ? '' : esc(sp0)}"${known ? ' hidden' : ''}>
    ${kill ? `<div class="row2"><label class="field"><span>Kön</span><select class="input" id="loSex">${Object.entries(SEX).map(([k, v]) => `<option value="${k}"${rec.sex === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="field"><span>Ålder</span><select class="input" id="loAge">${Object.entries(AGE).map(([k, v]) => `<option value="${k}"${rec.age === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label></div>
    <label class="field"><span>Skytt</span><input class="input" id="loShooter" maxlength="60" list="loShooters" placeholder="Vem fällde viltet?" autocomplete="off" value="${esc(rec.shooter || '')}"></label>
    <datalist id="loShooters">${memberNames(g).map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>` : ''}
    <label class="field"><span>${kill ? 'När fälldes det?' : 'När sågs det?'}</span><input class="input" id="loT" type="datetime-local" max="${localDT(now)}" value="${localDT(t0)}" required></label>
    <div class="actions"><button class="btn primary grow" type="submit">Spara</button><button class="btn ghost" type="button" id="loCancel">Avbryt</button></div></form>`, m => {
    const spSel = m.querySelector('#loSp'), other = m.querySelector('#loOther');
    spSel.addEventListener('change', () => { other.hidden = spSel.value !== '__other'; if(!other.hidden) other.focus(); });
    m.querySelector('#loCancel').addEventListener('click', () => { closeModal(); if(opts.after) opts.after(); });
    m.querySelector('#loForm').addEventListener('submit', e => {
      e.preventDefault();
      const tIn = m.querySelector('#loT').value, name = (spSel.value === '__other' ? other.value : spSel.value).trim();
      const t = rec.t && tIn === localDT(t0) ? t0 : new Date(tIn).getTime();   // orörd tid behålls exakt (fältet visar bara minuter)
      if(!name){ toast('Skriv vilket vilt.'); return; }
      if(!isFinite(t)){ toast('Fyll i datum och klockslag.'); return; }
      if(t > Date.now()){ toast('Tiden kan inte vara senare än nu.'); return; }
      const o = {sp:name.slice(0, 40), n:Math.max(1, Math.min(999, parseInt(m.querySelector('#loN').value, 10) || 1)), t, kind:kill ? 'kill' : 'obs'};
      if(ll){ o.lat = +(+ll.lat).toFixed(6); o.lng = +(+ll.lng).toFixed(6); }
      if(opts.hid) o.hid = String(opts.hid).slice(0, 40);
      const text = `${kill ? 'fällt ' : ''}${o.sp}${o.n > 1 ? ' × ' + o.n : ''}, ${new Date(t).toLocaleString('sv-SE', {weekday:'short', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'})}`;
      // Samma nyckel i arkivet och, för fällt vilt, i statistiken, så att båda ändras och tas bort tillsammans
      const key = opts.key || 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), up = {};
      if(ll) up[`groups/${g.id}/obsArchive/${key}`] = o;
      if(kill) up[`groups/${g.id}/kills/${key}`] = killRec(Object.assign({}, o, {sex:m.querySelector('#loSex').value, age:m.querySelector('#loAge').value, shooter:m.querySelector('#loShooter').value, hunt:opts.hunt}));
      if(!Object.keys(up).length){ closeModal(); return; }
      closeModal();
      fb.db.ref().update(up).then(() => {
        if(!edit && !opts.hid) lateLast = {gid:g.id, key, text};
        toast(edit ? 'Ändringen är sparad.' : opts.hid ? `Sparat i jakten: ${text}.` : `Efterregistrerat: ${text}. ${kill ? 'Syns i statistiken och värmekartan.' : 'Syns i värmekartan.'}`, 5000);
        if(opts.after) opts.after(); else renderJakt();
      }).catch(fail('Det gick inte att spara. Bara jaktledare och admin kan efterregistrera och ändra.'));
    });
  });
}
function lateUndo(){
  const x = lateLast; if(!x) return;
  fb.db.ref(`groups/${x.gid}`).update({[`obsArchive/${x.key}`]: null, [`kills/${x.key}`]: null}).then(() => { lateLast = null; toast('Efterregistreringen är borttagen.'); renderJakt(); }).catch(fail());
}

/* ---------- Statistik över fällt vilt ----------
   groups/<lag>/kills: art, antal, tid, skytt, kön, ålder och jakt, utan plats. Alla lagets medlemmar ser den.
   Sparas när en jakt avslutas och när fällt vilt efterregistreras. Jaktåret räknas från 1 juli. */
function killRec(o){
  const r = {sp:String(o.sp).slice(0, 40), n:Math.max(1, Math.min(999, Math.round(o.n) || 1)), t:o.t};
  const sh = String(o.shooter || '').trim().slice(0, 60); if(sh) r.shooter = sh;
  if(SEX[o.sex]) r.sex = o.sex; if(AGE[o.age]) r.age = o.age;
  if(o.hid) r.hid = String(o.hid).slice(0, 40); if(o.hunt) r.hunt = String(o.hunt).slice(0, 60);
  return r;
}
const memberNames = g => [...new Set(Object.values(g.members || {}).map(m => m && m.name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'sv'));
const seasonOf = t => { const d = new Date(t); return d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; };
const seasonName = y => `${y}/${String(y + 1).slice(2)}`;
let statSeason = null;   // valt jaktår i statistiken (null: det här jaktåret)
function statsHtml(g){
  if(g.killsErr) return '<p class="note">Statistiken kunde inte läsas. Jaktledaren eller admin behöver publicera de nya reglerna i Firebase.</p>';
  const all = Object.entries(g.kills || {}).filter(([, k]) => k && typeof k.t === 'number').map(([kid, k]) => Object.assign({kid}, k, {sp:spName(k.sp)}));
  const now = seasonOf(Date.now()), years = [...new Set([now, ...all.map(k => seasonOf(k.t))])].sort((a, b) => b - a), y = years.includes(statSeason) ? statSeason : now;
  const ks = all.filter(k => seasonOf(k.t) === y).sort((a, b) => b.t - a.t), lead = canLeadGroup(g);
  const tot = ks.reduce((n, k) => n + (k.n || 1), 0);
  let html = `<div class="addrow" style="margin-top:0"><select class="input" id="statSeason" aria-label="Jaktår">${years.map(v => `<option value="${v}"${v === y ? ' selected' : ''}>Jaktåret ${seasonName(v)}</option>`).join('')}</select></div>`;
  if(!ks.length) return html + `<p class="note">Inget fällt vilt är registrerat jaktåret ${seasonName(y)}. Fällt vilt som läggs in under en jakt kommer med när jakten avslutas${lead ? ', och det går att efterregistrera under Jakt eller i en tidigare jakt' : ''}.</p>` + hlogListHtml(g, y);
  html += `<p class="stat-tot"><b>${tot}</b> ${tot === 1 ? 'djur fällt' : 'djur fällda'} jaktåret ${seasonName(y)}</p>`;
  // Per art, med kön och ålder
  const bySp = {};
  for(const k of ks){ const s = bySp[k.sp] = bySp[k.sp] || {n:0, m:0, f:0, juv:0}; const n = k.n || 1; s.n += n; if(k.sex === 'm') s.m += n; if(k.sex === 'f') s.f += n; if(k.age === 'juv') s.juv += n; }
  const det = s => [s.m ? `${s.m} ${s.m === 1 ? 'hane' : 'hanar'}` : '', s.f ? `${s.f} ${s.f === 1 ? 'hona' : 'honor'}` : '', s.juv ? `${s.juv} ${s.juv === 1 ? 'ungdjur' : 'ungdjur'}` : ''].filter(Boolean).join(', ');
  html += `<div class="lbl">Per art</div><table class="stat-t"><tbody>${Object.entries(bySp).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0], 'sv')).map(([sp, s]) =>
    `<tr><td><b>${esc(sp)}</b>${det(s) ? `<br><span class="small muted">${esc(det(s))}</span>` : ''}</td><td class="num">${s.n}</td></tr>`).join('')}</tbody></table>`;
  // Per skytt
  const bySh = {};
  for(const k of ks){ const who = k.shooter || 'Okänd skytt', s = bySh[who] = bySh[who] || {n:0, sp:{}}; const n = k.n || 1; s.n += n; s.sp[k.sp] = (s.sp[k.sp] || 0) + n; }
  html += `<div class="lbl">Per skytt</div><table class="stat-t"><tbody>${Object.entries(bySh).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0], 'sv')).map(([who, s]) =>
    `<tr><td><b>${esc(who)}</b><br><span class="small muted">${esc(Object.entries(s.sp).map(([sp, n]) => sp + ' ' + n).join(' · '))}</span></td><td class="num">${s.n}</td></tr>`).join('')}</tbody></table>`;
  // Alla, senaste först
  html += `<div class="lbl">Fällt vilt</div>` + ks.map(k => { const kt = killText(Object.assign({}, k, {shooter:'', n:1}));
    return `<div class="frow stat-row"><span class="fname"><b>${esc(k.sp)}</b>${k.n > 1 ? ' × ' + k.n : ''}${kt ? ` <span class="small muted">${esc(kt)}</span>` : ''}<br><span class="small muted">${esc(new Date(k.t).toLocaleDateString('sv-SE', {weekday:'short', day:'numeric', month:'short'}))}${k.shooter ? ' · ' + esc(k.shooter) : ''}${k.hunt ? ' · ' + esc(k.hunt) : ''}</span></span>
      ${lead ? `<button class="btn sm" type="button" data-j="kill-edit" data-g="${esc(g.id)}" data-k="${esc(k.kid)}">Ändra</button><button class="btn sm ghost" type="button" data-j="kill-del" data-g="${esc(g.id)}" data-k="${esc(k.kid)}">Ta bort</button>` : ''}</div>`; }).join('');
  return html + hlogListHtml(g, y);
}
function killDel(g, kid, btn){
  confirmClick(btn, 'Bekräfta', () => fb.db.ref(`groups/${g.id}`).update({[`kills/${kid}`]: null, [`obsArchive/${kid}`]: null}).then(() => toast('Det fällda viltet är borttaget ur statistiken.')).catch(fail()));
}

/* Spår: var man själv och andra deltagare har varit de senaste minuterna.
   Det egna spåret sparas bara i den här webbläsaren. Deltagarnas spår finns i groups/<lag>/huntTrail/<jakt> under jakten. */
const TRAIL_KEY = 'faltkartan.trail', TRAIL_KEEP = 12 * 3600000, TRAIL_GAP = 5 * 60000;
const PERSON_COLORS = ['#e11d48', '#7c3aed', '#0891b2', '#ca8a04', '#16a34a', '#db2777', '#4f46e5', '#ea580c'];
const personColor = id => { let h = 0; for(const c of String(id || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PERSON_COLORS[h % PERSON_COLORS.length]; };
const trailLayer = L.layerGroup().addTo(map);
const trail = {own:[], watchId:null, wake:null, timer:null, nat:false};
/* Spelar in: på webben med webbläsarens GPS (bara medan sidan syns), i appen med telefonens egen GPS-tjänst (nat),
   som fortsätter med släckt skärm. */
const trailRec = () => trail.watchId != null || trail.nat;
try { const v = JSON.parse(lsGet(TRAIL_KEY) || '[]'); if(Array.isArray(v)) trail.own = v.filter(p => p && typeof p.lat === 'number' && typeof p.lng === 'number' && Date.now() - p.t < TRAIL_KEEP); } catch(e){}
const trailMinutes = () => { const v = state.settings.trailMin; return typeof v === 'number' && v >= 0 ? v : 30; };
/* Det egna spåret sparas bara när Spela in mitt spår är på. (Delar man positionen under jakten ser laget ändå jaktens spår.) */
function trailAdd(lat, lng, acc){
  if(!trailRec()) return;
  if(acc > 100) return;
  const now = Date.now(), last = trail.own[trail.own.length - 1];
  if(last && now - last.t < 60000 && distM(last, {lat, lng}) < 5) return;
  trail.own.push({lat:+lat.toFixed(6), lng:+lng.toFixed(6), t:now});
  trail.own = trail.own.filter(p => now - p.t < TRAIL_KEEP).slice(-5000);
  trailSave();
  renderTrails();
}
/* Det egna spåret (upp till 5000 punkter) skrivs till localStorage högst var 30:e sekund, och direkt när appen göms eller stängs. */
let trailSaveTimer = null;
function trailSave(now){
  if(now){ clearTimeout(trailSaveTimer); trailSaveTimer = null; lsSet(TRAIL_KEY, JSON.stringify(trail.own)); return; }
  if(!trailSaveTimer) trailSaveTimer = setTimeout(() => trailSave(true), 30000);
}
document.addEventListener('visibilitychange', () => { if(document.hidden && trailSaveTimer) trailSave(true); });
window.addEventListener('pagehide', () => { if(trailSaveTimer) trailSave(true); });
/* Delar upp punkterna i sträckor där det inte är för långt glapp i tid. */
function trailSegments(pts, since){
  const segs = []; let cur = [], prev = null;
  for(const p of pts){
    if(p.t < since) continue;
    if(prev && p.t - prev.t > TRAIL_GAP){ if(cur.length > 1) segs.push(cur); cur = []; }
    cur.push([p.lat, p.lng]); prev = p;
  }
  if(cur.length > 1) segs.push(cur);
  return segs;
}
/* Varje persons spår (och det egna, nyckeln '') har ett eget lager som bara byggs om när just det spåret har ändrats:
   en ny punkt från en deltagare ritar inte om de andras spår. */
const trailDrawn = new Map();   // nyckel -> {sig, layer}
function renderTrails(){
  clearTimeout(trail.timer);
  trail.timer = setTimeout(() => {
    const min = trailMinutes(), since = Date.now() - min * 60000, seen = new Set();
    const draw = (key, segs, color) => {
      seen.add(key);
      const n = segs.reduce((a, s) => a + s.length, 0), sig = n ? [color, n, segs[0][0], segs[segs.length - 1][segs[segs.length - 1].length - 1]].join() : '';
      const cur = trailDrawn.get(key);
      if(cur && cur.sig === sig) return;
      if(cur) trailLayer.removeLayer(cur.layer);
      const layer = L.layerGroup();
      for(const seg of segs){
        L.polyline(seg, {color:'#ffffff', weight:6, opacity:.75, interactive:false}).addTo(layer);
        L.polyline(seg, {color, weight:3.5, opacity:.95, interactive:false, lineCap:'round', lineJoin:'round'}).addTo(layer);
      }
      trailDrawn.set(key, {sig, layer}); layer.addTo(trailLayer);
    };
    if(min){
      draw('', trailSegments(trail.own, since), '#1a73e8');
      const people = {};
      for(const g of Object.values(cloud.groups)){
        for(const pts of Object.values(g.huntTrail || {})) for(const [u, list] of Object.entries(pts || {})){
          if(u === myUid() || !list) continue;
          (people[u] = people[u] || []).push(...Object.values(list).filter(p => p && typeof p.lat === 'number' && typeof p.lng === 'number' && typeof p.t === 'number'));
        }
        for(const pos of Object.values(g.huntPos || {})) for(const [u, p] of Object.entries(pos || {})) if(u !== myUid() && people[u] && p && typeof p.lat === 'number') people[u].push({lat:p.lat, lng:p.lng, t:p.t});
      }
      for(const [u, list] of Object.entries(people)) draw(u, trailSegments(list.sort((a, b) => a.t - b.t), since), personColor(u));
    }
    for(const [k, cur] of trailDrawn) if(!seen.has(k)){ trailLayer.removeLayer(cur.layer); trailDrawn.delete(k); }
  }, 150);
}
setInterval(renderTrails, 60000);
function renderTrailControls(){
  const r = $('#trailMin'); if(!r) return;
  const v = trailMinutes(); r.value = v;
  $('#trailMinTxt').textContent = v ? (v >= 60 ? `${Math.floor(v / 60)} h${v % 60 ? ' ' + (v % 60) + ' min' : ''}` : `${v} min`) : 'Av';
  $('#popTrailRec').checked = trailRec();
  $('#trailNote').textContent = trail.nat ? 'Spelar in, även med släckt skärm. Telefonen visar en avisering under tiden.'
    : trail.watchId != null ? 'Spelar in. Skärmen hålls tänd medan sidan är öppen.' : 'Visar var du har gått. Sparas bara i din telefon.';
}
/* I appen används samma GPS-tjänst som när positionen delas under jakten (natGpsStart). Tjänsten stoppas först när
   både inspelningen och delningen är avslutade. */
const natGpsOk = () => NAT.on && (NAT.has('JaktGps') || NAT.has('BackgroundGeolocation'));
function startTrailRec(){
  if(natGpsOk()){
    trail.nat = true;
    if(NAT.watch == null) natGpsStart();
    if(!trailMinutes()){ state.settings.trailMin = 30; save(); }
    renderTrailControls(); renderTrails(); return;
  }
  if(!('geolocation' in navigator)){ toast('Den här webbläsaren kan inte ge din position.'); renderTrailControls(); return; }
  trail.watchId = navigator.geolocation.watchPosition(pos => showMe(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy || 0),
    err => { if(err.code === 1){ stopTrailRec(); toast('Positionen är blockerad. Tillåt plats för sidan i webbläsarens inställningar.'); } },   // tillfälliga GPS-fel: fortsätt spela in
    {enableHighAccuracy:true, maximumAge:5000, timeout:30000});
  try { if(navigator.wakeLock) navigator.wakeLock.request('screen').then(l => { trail.wake = l; }).catch(() => {}); } catch(e){}
  if(!trailMinutes()){ state.settings.trailMin = 30; save(); }
  renderTrailControls(); renderTrails();
}
function stopTrailRec(){
  if(trail.nat){ trail.nat = false; if(!cloud.sharing) natGpsStop(); }
  if(trail.watchId != null){ navigator.geolocation.clearWatch(trail.watchId); trail.watchId = null; }
  if(trail.wake){ try { trail.wake.release(); } catch(e){} trail.wake = null; }
  renderTrailControls();
}
$('#trailMin').addEventListener('input', e => { state.settings.trailMin = +e.target.value; renderTrailControls(); renderTrails(); });
$('#trailMin').addEventListener('change', () => save());
$('#popTrailRec').addEventListener('change', e => { if(e.target.checked) startTrailRec(); else stopTrailRec(); });
/* Vart positionen skickas: startade man själv, till alla pågående jakter. Startade den automatiskt, bara till jakterna man deltar i. */
const shareHunts = g => liveHunts(g).filter(hid => invitedTo(g, hid) && (!cloud.autoShared || (accepted(g, hid) && !cloud.autoOff[g.id + '/' + hid])));
const shareableLive = () => Object.values(cloud.groups).some(g => liveHunts(g).some(hid => invitedTo(g, hid)));
/* I appen skickas positionen med telefonens egen HTTP (natPutPos). Varken i appen eller på webben tar Firebase bort den när
   anslutningen bryts (onDisconnect): då skulle den som låser telefonen eller tappar täckningen försvinna från kartan, i stället
   för att synas som "senast sedd" (posLost). Den tas bort när man stoppar delningen eller jakten slutar.
   Positionen och spårpunkterna krypteras med jaktens nyckel (posSeal i msg.js). Saknas nyckeln än skickas inget till
   den jakten: då väntar man på att någon i jakten lämnar över den (hkSync), vilket brukar ta några sekunder. */
function sendPos(){
  if(!fb || !cloud.user || !myPos) return;
  const t = Date.now(), pos = {lat:+myPos.lat.toFixed(6), lng:+myPos.lng.toFixed(6), acc:Math.round(myPos.acc || 0), name:myName()};
  for(const g of Object.values(cloud.groups)) for(const hid of shareHunts(g)){
    const path = `groups/${g.id}/huntPos/${hid}/${myUid()}`;
    posSeal(g, hid, t, pos, 'pos').then(x => {
      if(!x){ hkSync(g, hid); return; }
      const val = {e:x.e, k:x.k, t};
      if(NAT.on) natPutPos(path, val); else fb.db.ref(path).set(val).catch(() => {});
    }).catch(() => {});
  }
  // Spårpunkt när man flyttat sig minst 10 m, eller varje minut, och högst var 5:e sekund. Punkten skrivs med nyckeln
  // t<tid> tillsammans med last = {k, t}: reglerna släpper bara igenom en punkt per skrivning och 4 sekunder.
  const lt = cloud.lastTrail;
  if((myPos.acc || 0) <= 100 && (!lt || (t - lt.t >= TRAIL_GAP_MS && (t - lt.t >= 60000 || distM(lt, myPos) >= 10)))){
    cloud.lastTrail = {lat:myPos.lat, lng:myPos.lng, t};
    const k = 't' + t, pt = {lat:pos.lat, lng:pos.lng};
    for(const g of Object.values(cloud.groups)) for(const hid of shareHunts(g)){
      const path = `groups/${g.id}/huntTrail/${hid}/${myUid()}`;
      posSeal(g, hid, t, pt, 'trail').then(x => {
        if(!x) return;
        const upd = {[k]:{e:x.e, k:x.k, t}, last:{k, t}};
        if(NAT.on) natPatchTrail(path, upd); else fb.db.ref(path).update(upd).catch(() => {});
      }).catch(() => {});
    }
  }
}
function startSharing(){
  if(!NAT.on && !('geolocation' in navigator)){ toast('Den här webbläsaren kan inte ge din position.'); return; }
  if(!anyLiveHunt()){ toast('Positioner kan bara delas medan en jakt pågår.'); renderJakt(); return; }
  if(!shareableLive()){ toast('Du är inte inbjuden till den pågående jakten.'); renderJakt(); return; }
  cloud.sharing = true; cloud.lastSent = 0; cloud.lastTrail = null; cloud.sentAt = null;
  gpsStart(powerOn());
  // I appen fortsätter delningen med släckt skärm. På webben hålls skärmen tänd.
  wakeLockGet();
  pocketBtnSync();
  renderJakt();
}
/* GPS: i vanligt läge följs positionen hela tiden. I sparläget görs en mätning var 30:e sekund (fortfarande med hög
   noggrannhet, så att utcheckningen från passet blir rätt). Positionen skickas var 8:e sekund, och var 20:e när man
   står still (gpsStill). Incheckad på passet och i sparläget skickas den varje minut, eller direkt om man har rört sig
   mer än 40 m (mindre än så är oftast GPS:en som hoppar). I appen mäter telefonen själv var 10:e sekund, var 20:e när
   man står still, och varje mätning skickas (se natGpsWant). */
const TRAIL_GAP_MS = 5000;
const GPS_SAVE_MS = 30000, SEND_MS = 8000, SEND_STILL_MS = 20000, SEND_SAVE_MS = 60000, SEND_MOVE_M = 40, SEND_BG_MS = 20000;
/* Står man still? Ja när positionen har legat inom 25 m (eller inom noggrannheten, högst 50 m, när GPS:en är osäker)
   från samma punkt i minst 30 s. Så fort en mätning hamnar längre bort räknas man som i rörelse igen, och GPS:en och
   sändningen går tillbaka till full fart direkt. */
const STILL_M = 25, STILL_MAX_M = 50, STILL_AFTER_MS = 30000;
const still = {at:null, t:0, on:false};
const gpsStill = () => still.on;
function stillReset(){ still.at = null; still.t = 0; still.on = false; }
function stillTrack(la, lo, ac){
  const now = Date.now(), p = {lat:la, lng:lo};
  if(!still.at || distM(still.at, p) > Math.max(STILL_M, Math.min(ac || 0, STILL_MAX_M))){
    if(still.on) diagHit('i rörelse');
    still.at = p; still.t = now; still.on = false; return;
  }
  if(!still.on && now - still.t >= STILL_AFTER_MS){ still.on = true; diagHit('står still'); }
}
/* Äldre appar (BackgroundGeolocation, en mätning i sekunden): med släckt skärm skickas positionen var 20:e sekund,
   eller direkt när man rört sig 40 m (men högst var 8:e sekund). */
function gpsPos(pos){
  diagHit('GPS-position');
  const la = pos.coords.latitude, lo = pos.coords.longitude, ac = pos.coords.accuracy || 0;
  // Med släckt skärm i appen: bara det som behövs (spår, incheckning på passet, nödlarmets position), inte kartan
  if(!pocket.on && (!document.hidden || !NAT.on)) showMe(la, lo, ac);
  else { myPos = {lat:la, lng:lo, acc:ac}; renderDirty = true; trailAdd(la, lo, ac); if(typeof checkPass === 'function') checkPass(); if(typeof sosTrack === 'function') sosTrack(); }
  stillTrack(la, lo, ac);
  natGpsMode();
  if(!cloud.sharing) return;   // bara spårinspelning (appen), ingen delning
  const save = powerOn() || (typeof checkedIn === 'function' && checkedIn()), bg = NAT.on && document.hidden && !NAT.gps;
  // Står man still skickas positionen var 20:e sekund. I appen bestämmer mätintervallet takten (varje mätning skickas).
  const moved = cloud.sentAt && myPos ? distM(cloud.sentAt, myPos) : Infinity, every = save ? SEND_SAVE_MS : bg ? SEND_BG_MS : still.on && !NAT.gps ? SEND_STILL_MS : SEND_MS;
  if(Date.now() - cloud.lastSent < every && !((save || bg) && moved > SEND_MOVE_M && Date.now() - cloud.lastSent >= SEND_MS)) return;
  cloud.lastSent = Date.now(); cloud.sentAt = myPos ? {lat:myPos.lat, lng:myPos.lng} : null; sendPos();
}
/* Bara nekad platsåtkomst stänger av delningen. Tillfälliga fel (ingen GPS-signal, för långsamt svar) är vanliga i skogen:
   då fortsätter delningen, och positionen skickas igen när GPS:en svarar. */
function gpsErr(err){
  if(err && err.code === 1){ for(const k of acceptedLive()) cloud.autoOff[k] = true; if(trail.nat) stopTrailRec(); stopSharing(); toast(NAT.on ? 'Positionen är blockerad. Tillåt plats för Hayabusa Hunting: När appen används, och Exakt plats.' : 'Positionen är blockerad. Tillåt plats för sidan i webbläsarens inställningar.', 6000); renderJakt(); return; }
  if(cloud.sharing && Date.now() - (cloud.gpsWarned || 0) > 120000){ cloud.gpsWarned = Date.now(); toast('Svag GPS-signal just nu. Positionen skickas igen så fort telefonen får en.', 5000); }
}
function gpsStop(){
  if(!trail.nat) natGpsStop();   // spårinspelningen i appen använder samma GPS-tjänst
  if(cloud.watchId != null){ navigator.geolocation.clearWatch(cloud.watchId); cloud.watchId = null; }
  if(cloud.gpsTimer){ clearInterval(cloud.gpsTimer); cloud.gpsTimer = null; }
}
function gpsStart(save){
  gpsStop(); cloud.gpsSave = !!save; stillReset();
  if(NAT.on){ natGpsStart(); return; }
  const opt = {enableHighAccuracy:true, maximumAge:5000, timeout:30000};
  if(!save){ cloud.watchId = navigator.geolocation.watchPosition(gpsPos, gpsErr, opt); return; }
  const once = () => navigator.geolocation.getCurrentPosition(gpsPos, gpsErr, Object.assign({}, opt, {maximumAge:10000}));
  once(); cloud.gpsTimer = setInterval(once, GPS_SAVE_MS);
}
/* Byt GPS-läge när sparläget slås på eller av (bara medan positionen delas). */
function gpsSync(){
  if(NAT.on){ cloud.gpsSave = powerOn(); natGpsMode(); return; }   // appen: intervallet väljs av natGpsWant
  if(cloud.sharing && cloud.gpsSave !== powerOn()) gpsStart(powerOn());
}
function stopSharing(silent){
  gpsStop();
  if(cloud.wake){ try { cloud.wake.release(); } catch(e){} cloud.wake = null; }
  const was = cloud.sharing; cloud.sharing = false; cloud.autoShared = false;
  pocketBtnSync();
  if(pocket.on){ pocketStatus(); setTimeout(pocketOff, 1500); }
  if(was && !silent && fb && cloud.user) for(const g of Object.values(cloud.groups)) for(const hid of liveHunts(g)){ fb.db.ref(`groups/${g.id}/huntPos/${hid}/${myUid()}`).remove().catch(() => {}); fb.db.ref(`groups/${g.id}/huntTrail/${hid}/${myUid()}`).remove().catch(() => {}); }
}

/* ---------- Webben: skärmen tänd, fickläge och återstart ----------
   I en webbläsare (särskilt på iPhone) stannar GPS och sändning när skärmen låses eller man byter app. Därför hålls
   skärmen tänd medan man delar, och fickläget gör den svart och okänslig för tryck. Webbläsaren släpper skärmlåset när
   sidan döljs, så det begärs igen när den syns. Då skickas positionen också direkt, och man får veta hur länge den inte
   delades. Appen behöver inget av detta: den skickar positionen även med släckt skärm. */
function wakeLockGet(){
  if(NAT.on || !cloud.sharing) return;
  try { if(navigator.wakeLock && (!cloud.wake || cloud.wake.released)) navigator.wakeLock.request('screen').then(l => { cloud.wake = l; }).catch(() => {}); } catch(e){}
}
const webHide = {t:0};
document.addEventListener('visibilitychange', () => {
  if(NAT.on || !cloud.sharing) return;
  if(document.hidden){ webHide.t = Date.now(); return; }
  const gone = webHide.t ? Date.now() - webHide.t : 0; webHide.t = 0;
  wakeLockGet();
  cloud.lastSent = 0;   // nästa mätning skickas direkt
  try { navigator.geolocation.getCurrentPosition(gpsPos, () => {}, {enableHighAccuracy:true, maximumAge:15000, timeout:20000}); } catch(e){}
  if(gone >= 60000) toast(`Positionen delades inte på ${Math.round(gone / 60000)} min medan sidan inte syntes. Nu delas den igen. Använd Fickläge i stället för att låsa telefonen.`, 9000);
});
function pocketOn(){
  if(pocket.on) return;
  if(!cloud.sharing){ toast('Slå på Dela min position först.'); return; }
  pocket.on = true; $('#pocket').hidden = false;
  try { if(document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch(e){}
  map.closePopup(); wakeLockGet();
  if(typeof windAnim === 'function') windAnim(false);
  pocketStatus(); clearInterval(pocket.t); pocket.t = setInterval(pocketStatus, 15000);
  pocketKnob(0);
}
/* Fickläge-knappen på kartan (månen): bara på webben, där skärmen måste vara tänd för att positionen ska delas,
   och bara medan man delar. I appen delas positionen med släckt skärm, så där behövs den inte. */
function pocketBtnSync(){ const b = $('#btnPocket'); if(b) b.hidden = !(cloud.sharing && !NAT.on); }
$('#btnPocket').addEventListener('click', pocketOn);
function pocketOff(){
  if(!pocket.on) return;
  pocket.on = false; $('#pocket').hidden = true; clearInterval(pocket.t); pocket.t = null;
  if(typeof windRender === 'function') windRender();
  renderDirty = true; redrawIfDirty();
}
function pocketStatus(){
  if(!pocket.on) return;
  const st = $('#pkStatus'); if(!st) return;
  st.textContent = !cloud.sharing ? 'Positionen delas inte längre.' : cloud.lastSent ? `Positionen delas. Senast skickad ${fmtClock(cloud.lastSent)}.` : 'Positionen delas. Väntar på GPS …';
  // Texten flyttas lite då och då, så att den inte bränns in i skärmen
  st.parentNode.style.transform = `translateY(${(Math.floor(Date.now() / 15000) % 7) * 12}px)`;
}
/* Lås upp: dra knappen hela vägen åt höger. Det händer inte av misstag i fickan. Tangentbord: Enter eller Escape. */
const pocketKnob = x => { const k = $('#pkKnob'); if(k) k.style.transform = `translateX(${x}px)`; };
(() => {
  const k = $('#pkKnob'), track = $('#pkSlide'), el = $('#pocket'); if(!k || !track || !el) return;
  let x0 = null, max = 0, dx = 0;
  k.addEventListener('pointerdown', e => { x0 = e.clientX; dx = 0; max = track.clientWidth - k.offsetWidth - 8; try { k.setPointerCapture(e.pointerId); } catch(er){} e.preventDefault(); });
  k.addEventListener('pointermove', e => { if(x0 == null) return; dx = Math.max(0, Math.min(max, e.clientX - x0)); pocketKnob(dx); });
  const end = () => { if(x0 == null) return; x0 = null; if(max > 0 && dx >= max * 0.9) pocketOff(); else pocketKnob(0); };
  k.addEventListener('pointerup', end); k.addEventListener('pointercancel', end);
  k.addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === 'Escape'){ e.preventDefault(); pocketOff(); } });
  // Allt annat på skärmen är avstängt i fickläget
  ['click', 'dblclick', 'contextmenu', 'touchstart', 'wheel'].forEach(t => el.addEventListener(t, e => { if(e.target !== k) e.preventDefault(); }, {passive:false}));
})();

/* Gästen: zooma kartan till jaktens områden (gränser) och nålarna i dem, så att man kan orientera sig före jakten. */
function guestZoom(g){
  if(!g) return;
  const areas = state.areas.filter(a => a.gid === g.id), ids = new Set(areas.map(a => a.id)), pts = [];
  for(const a of areas) for(const r of areaRings(a)) pts.push(...r);
  for(const p of state.pins) if(ids.has(p.areaId)) pts.push([p.lat, p.lng]);
  if(!pts.length){ toast('Jaktmarken är inte laddad än. Försök igen om en stund.'); return; }
  if(!isDesktop()) setSheet('peek');
  map.fitBounds(L.latLngBounds(pts).pad(0.08), {maxZoom:16});
}

/* Åtgärder */
const fail = msg => () => toast(msg || 'Det gick inte. Kontrollera nätverket och dina rättigheter.', 5000);
function createGroup(name){
  const gid = uid(), u = myUid(), up = {};
  up[`groups/${gid}/meta`] = {name, owner:u, created:Date.now()};
  up[`groups/${gid}/members/${u}`] = {role:'admin', name:myName(), joined:Date.now()};
  up[`userGroups/${u}/${gid}`] = 'member';
  return fb.db.ref().update(up).then(() => toast(`Jaktlaget ”${name}” skapades`)).catch(fail());
}
/* ---------- Telefonnummer ----------
   Numret och valet att dela sparas bara på enheten (localStorage jk.phone.<uid>: phone, share), aldrig i molnet.
   Har man valt att dela läggs numret i varje jakt man deltar i (groups/<lag>/huntPhone/<jakt>/<uid>), som bara jaktens
   deltagare och jaktledare kan läsa medan jakten pågår, och som raderas när jakten avslutas.
   Vilka jakter numret ligger i sparas på enheten, så att det tas bort när man avböjer eller slutar dela. */
const PHONE_RE = /^[+]?[0-9][0-9 -]{4,18}[0-9]$/;
const normPhone = v => String(v || '').trim().replace(/\s+/g, ' ');
const telHref = v => 'tel:' + String(v || '').replace(/[^+0-9]/g, '');
const phonePubKey = () => 'jk.phonePub.' + myUid();
const phoneKey = uid => 'jk.phone.' + uid;
function phoneLoad(uid){
  let v = null; try { v = JSON.parse(lsGet(phoneKey(uid)) || 'null'); } catch(e){}
  return v && typeof v.phone === 'string' && PHONE_RE.test(v.phone) ? {phone:v.phone, share:v.share === true} : {};
}
/* Äldre versioner sparade numret i molnet (profiles/<uid>). Finns det kvar flyttas det till enheten och raderas i molnet. */
function phoneMigrate(user){
  const ref = fb.db.ref('profiles/' + user.uid);
  ref.get().then(s => {
    const v = s.val(); if(!v) return;
    if(cloud.user === user && !cloud.profile.phone && typeof v.phone === 'string' && PHONE_RE.test(v.phone)){
      cloud.profile = {phone:v.phone, share:v.share === true};
      lsSet(phoneKey(user.uid), JSON.stringify(cloud.profile));
    }
    return ref.remove();
  }).catch(() => {}).then(() => { if(cloud.user === user){ phoneSync(); scheduleRender(); } });
}
function phoneOf(uid){
  for(const g of Object.values(cloud.groups)) for(const hid of liveHunts(g)){ const p = ((g.huntPhone || {})[hid] || {})[uid]; if(p && p.phone) return p.phone; }
  return '';
}
function phoneSave(){
  const num = normPhone($('#phNum').value), share = $('#phShare').checked;
  if(num && !PHONE_RE.test(num)){ toast('Skriv numret med siffror, till exempel 070-123 45 67 eller +46 70 123 45 67.', 6000); return; }
  if(share && !num){ toast('Fyll i ett nummer för att kunna dela det.'); return; }
  cloud.profile = num ? {phone:num, share} : {};
  try { if(num) localStorage.setItem(phoneKey(myUid()), JSON.stringify(cloud.profile)); else localStorage.removeItem(phoneKey(myUid())); }
  catch(e){ toast('Numret kunde inte sparas på enheten.'); return; }
  phoneSync();
  toast(!num ? 'Numret är borttaget.' : share ? 'Numret är sparat på telefonen och delas med deltagarna i jakter du deltar i.' : 'Numret är sparat på telefonen. Det delas inte.', 5000);
}
function phoneSync(){
  if(!fb || !cloud.user || !cloud.profile || eraseBusy) return;   // eraseBusy: kontot raderas, inget läggs tillbaka
  const pf = cloud.profile, now = Date.now(), want = {};
  let pub = {}; try { pub = JSON.parse(lsGet(phonePubKey()) || '{}') || {}; } catch(e){}
  for(const g of Object.values(cloud.groups)) if(g.huntsLoaded) for(const [hid, h] of Object.entries(g.hunts || {}))
    if(h && h.expires > now && pf.share && pf.phone && accepted(g, hid)) want[g.id + '/' + hid] = pf.phone;
  let changed = false;
  for(const [k, num] of Object.entries(want)) if(pub[k] !== num){
    const [gid, hid] = k.split('/');
    fb.db.ref(`groups/${gid}/huntPhone/${hid}/${myUid()}`).set({name:myName(), phone:num, t:Date.now()}).catch(() => {});
    pub[k] = num; changed = true;
  }
  for(const k of Object.keys(pub)) if(!want[k]){
    const [gid, hid] = k.split('/'), g = cloud.groups[gid];
    if(g && !g.huntsLoaded) continue;   // laget laddas fortfarande: vänta
    const h = g && (g.hunts || {})[hid];
    if(h && h.expires > now) fb.db.ref(`groups/${gid}/huntPhone/${hid}/${myUid()}`).remove().catch(() => {});
    delete pub[k]; changed = true;
  }
  if(changed) lsSet(phonePubKey(), JSON.stringify(pub));
}
/* Förfrågan som väntar på godkännande (userGroups = 'pending'). Den som frågat ser sin egen förfrågan. När den
   försvinner har admin antingen godkänt (då finns medlemskapet) eller nekat. */
function pendWatch(gid){
  if(cloud.pend[gid]) return;
  const u = myUid(), ref = fb.db.ref(`groups/${gid}/requests/${u}`), p = cloud.pend[gid] = {ref, req:null, seen:false};
  ref.on('value', s => {
    if(cloud.pend[gid] !== p) return;
    const v = s.val();
    if(v){ p.req = v; p.seen = true; scheduleRender(); return; }
    const team = (p.req && p.req.team) || 'jaktlaget';
    fb.db.ref(`groups/${gid}/members/${u}`).get().then(ms => ms.exists(), () => false).then(ok => {
      if(cloud.pend[gid] !== p) return;
      pendStop(gid);
      if(ok){ fb.db.ref(`userGroups/${u}/${gid}`).set('member').catch(() => {}); toast(`Du är godkänd och nu med i ${team}.`, 6000); }
      else { fb.db.ref(`userGroups/${u}/${gid}`).remove().catch(() => {}); if(p.seen) toast(`Din förfrågan till ${team} godkändes inte.`, 6000); }
      scheduleRender();
    });
  }, () => { if(cloud.pend[gid] === p){ pendStop(gid); scheduleRender(); } });
}
function pendStop(gid){ const p = cloud.pend[gid]; if(!p) return; try { p.ref.off(); } catch(e){} delete cloud.pend[gid]; }
function pendCancel(gid){
  const u = myUid(), up = {}; up[`groups/${gid}/requests/${u}`] = null; up[`userGroups/${u}/${gid}`] = null;
  fb.db.ref().update(up).then(() => toast('Förfrågan är tillbakadragen.')).catch(fail());
}
/* Utgångna inbjudningar tas bort av admin. */
function invitesClean(g){
  if(!isAdminGroup(g)) return;
  const up = {};
  for(const [c, i] of Object.entries(g.inviteList || {})) if(i && i.expires < Date.now()){ up[`invites/${c}`] = null; up[`groups/${g.id}/inviteList/${c}`] = null; }
  if(Object.keys(up).length) fb.db.ref().update(up).catch(() => {});
}
function inviteRevoke(g, c){
  const up = {}; up[`invites/${c}`] = null; up[`groups/${g.id}/inviteList/${c}`] = null;
  return fb.db.ref().update(up);
}
async function joinByCode(raw){
  const c = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, ''); if(!c) return;
  if(!fb || !cloud.user){ cloud.pending = c; renderJakt(); return; }
  const u = myUid();
  try {
    const inv = (await fb.db.ref('invites/' + c).get()).val();
    if(inv){
      if(inv.expires < Date.now()){ toast('Inbjudan har gått ut. Be om en ny.'); return; }
      if(cloud.groups[inv.gid] && cloud.groups[inv.gid].kind === 'member'){ toast('Du är redan med i det jaktlaget.'); return; }
      if(cloud.pend[inv.gid]){ toast('Du väntar redan på att bli godkänd i det jaktlaget.'); return; }
      if(inv.once && inv.usedBy){ toast('Koden har redan använts. Den kan bara användas en gång. Be om en ny.', 6000); return; }
      if(cloud.groups[inv.gid]){ await fb.db.ref(`groups/${inv.gid}/guests/${u}`).remove().catch(() => {}); dropGroup(inv.gid); }
      // Allt i samma skrivning: medlemskap (eller förfrågan), lagets rad hos användaren och att engångskoden är använd
      const up = {};
      if(inv.once) up[`invites/${c}/usedBy`] = u;
      if(inv.approve){
        up[`groups/${inv.gid}/requests/${u}`] = Object.assign({name:myName(), role:inv.role, code:c, t:Date.now()}, inv.team ? {team:String(inv.team).slice(0, 80)} : {});
        up[`userGroups/${u}/${inv.gid}`] = 'pending';
        await fb.db.ref().update(up);
        toast(`Förfrågan är skickad${inv.team ? ' till ' + inv.team : ''}. Du får tillgång när en admin har godkänt dig.`, 7000); return;
      }
      up[`groups/${inv.gid}/members/${u}`] = {role:inv.role, name:myName(), code:c, joined:Date.now()};
      up[`userGroups/${u}/${inv.gid}`] = 'member';
      await fb.db.ref().update(up);
      toast(`Du är nu med som ${ROLES[inv.role].toLowerCase()}.`); return;
    }
    const hc = (await fb.db.ref('huntCodes/' + c).get()).val();
    if(hc){
      if(hc.expires < Date.now()){ toast('Jakten är avslutad, koden gäller inte längre.'); return; }
      if(cloud.groups[hc.gid]){ toast(cloud.groups[hc.gid].kind === 'member' ? 'Du är redan med i jaktlaget och ser jakten under Jakt.' : 'Du är redan med i den jakten.'); return; }
      await fb.db.ref(`groups/${hc.gid}/guests/${u}`).set({hid:hc.hid, code:c, name:myName(), expires:hc.expires});
      await fb.db.ref(`userGroups/${u}/${hc.gid}`).set('guest');
      toast('Du är med i jakten som gäst.'); return;
    }
    toast('Koden hittades inte. Kontrollera att den är rätt.');
  } catch(e){ toast('Det gick inte att gå med. Koden kan ha gått ut.', 5000); }
}
const shareLink = (kind, c) => `${location.origin}${location.pathname}#${kind}-${c}${BAKED_CFG ? '' : '.' + b64e(JSON.stringify(cloud.cfg))}`;
function copyText(text, okMsg){
  const fallback = () => openModal(`<h2>Kopiera</h2><textarea class="input" id="cpText" readonly style="min-height:110px">${esc(text)}</textarea><div class="actions"><button class="btn primary grow" type="button" id="cpClose">Klar</button></div>`, m => { const t = m.querySelector('#cpText'); t.focus(); t.select(); m.querySelector('#cpClose').addEventListener('click', closeModal); });
  try { navigator.clipboard.writeText(text).then(() => toast(okMsg || 'Kopierat'), fallback); } catch(e){ fallback(); }
}
function readHash(){
  const m = /^#([lj])-([A-Za-z0-9]+)(?:\.([A-Za-z0-9_-]+))?$/.exec(location.hash || ''); if(!m) return;
  if(m[3] && !loadCfg()){ try { const cfg = parseCfg(b64d(m[3])) || JSON.parse(b64d(m[3])); if(cfg && cfg.apiKey && cfg.databaseURL) lsSet(FBKEY, JSON.stringify(cfg)); } catch(e){} }
  cloud.pending = m[2].toUpperCase();
  try { history.replaceState(null, '', location.pathname + location.search); } catch(e){}
}

/* Jakt-fliken */
const HUNT_TAG = {live:'Pågår', planned:'Planerad', upcoming:'Kommande', ended:'Avslutad', gone:''};
function huntChips(hunt){ const ids = Object.keys(hunt.species || {}).filter(k => hunt.species[k]); return ids.length ? `<div class="chips">${ids.map(id => `<span class="chip">${esc((viltById(id) || {name:id}).name)}</span>`).join('')}</div>` : '<div class="small muted">Inget vilt valt.</div>'; }
const fmtDay = d => d ? `${+d.slice(8)} ${MON[+d.slice(5,7) - 1]} ${d.slice(0,4)}` : '';
const fmtTime = t => { const d = new Date(t); return `${fmtDay(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`)} kl. ${String(d.getHours()).padStart(2,'0')}.${String(d.getMinutes()).padStart(2,'0')}`; };
/* Jaktkortet: det viktigaste överst, resten i fällbara delar.
   Överst: namn, dag och tider, väderprognosen (före jakten), det som gäller just nu i planen (återsamling, såten,
   mitt pass och incheckningen, jaktledarens knappar för såtarna), chatten och svaret på inbjudan.
   Fällbara delar (hcFold): Såtar och pass, Deltagare, Observationer och fällt vilt, Skjutljus och vilt, Gäster och jaktkod.
   Varje del har en kort sammanfattning i rubriken. Vilka delar som är öppna gäller alla jaktkort och sparas på enheten
   (localStorage 'jk.hc', {del: true, ...}). Från början är alla stängda. */
const HC_KEY = 'jk.hc';
const hcOpen = (() => { try { const v = JSON.parse(lsGet(HC_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch(e){ return {}; } })();
const hcIsOpen = sec => sec in hcOpen ? !!hcOpen[sec] : !!hcOpen['*'];
function hcFold(sec, title, sum, body){
  return `<details class="hc-sec" data-sec="${esc(sec)}"${hcIsOpen(sec) ? ' open' : ''}><summary><span class="hc-t">${title}</span>${sum ? `<span class="hc-sum">${sum}</span>` : ''}</summary><div class="hc-in">${body}</div></details>`;
}
document.addEventListener('toggle', e => {
  const d = e.target; if(!(d.matches && d.matches('details.hc-sec'))) return;
  const sec = d.dataset.sec; if(hcIsOpen(sec) === d.open) return;
  hcOpen[sec] = d.open; lsSet(HC_KEY, JSON.stringify(hcOpen));
  $$('details.hc-sec').forEach(x => { if(x.dataset.sec === sec && x.open !== d.open) x.open = d.open; });   // samma del i de andra korten
}, true);
function huntCard(g, hid, hunt, lead){
  const now = Date.now(), st = huntState(hunt, now), live = st !== 'ended', upcoming = st === 'planned' || st === 'upcoming';
  const guests = Object.entries(g.guests || {}).filter(([, v]) => v && v.hid === hid);
  const areas = Object.keys(hunt.areas || {}).map(a => (g.areas[a] || {}).name).filter(Boolean);
  const plan = live ? planParts(g, hid, hunt, lead) : null, rs = live ? rsvpParts(g, hid) : null;
  const unread = msgUnread(g), chat = live && !upcoming && msgCryptoOk();
  // Fällt vilt och observationer: antal i rubriken
  const obs = Object.values((g.huntObs || {})[hid] || {}).filter(Boolean), kills = obs.filter(o => o.kind === 'kill').reduce((n, o) => n + (o.n || 1), 0), seen = obs.filter(o => o.kind !== 'kill').length;
  const place = live ? huntPlace(g, hunt) : null, sun = place ? sunTimes(hunt.day || todayISO(), place.lat, place.lng) : null;
  const sunSum = sun && !sun.polar ? `Skjutljus ${hm(sun.rise - 3600000)}–${hm(sun.set + 3600000)}` : '';
  // Tider på jaktdagen skrivs bara som klockslag (dagen står redan först på raden)
  const at = t => hunt.day && fmtTime(t).startsWith(fmtDay(hunt.day) + ' ') ? 'kl. ' + fmtClock(t) : fmtTime(t);
  const vilt = Object.keys(hunt.species || {}).filter(k => hunt.species[k]).map(id => (viltById(id) || {name:id}).name);
  const viltSum = vilt.length > 3 ? `${vilt.slice(0, 2).join(', ')} och ${vilt.length - 2} till` : vilt.join(', ');
  let h = `<div class="card hc${live ? '' : ' dim'}${st === 'live' ? ' live' : ''}" id="hc-${esc(g.id)}-${esc(hid)}"><div class="card-h"><button class="card-t" type="button" data-j="hunt-info" data-g="${esc(g.id)}" data-h="${esc(hid)}" aria-label="Visa ${esc(hunt.name)}: pass och såtar"><strong>${esc(hunt.name)}</strong><span class="chev" aria-hidden="true">›</span></button><span class="tag${st === 'live' ? ' on' : st === 'planned' ? ' plan' : ''}">${HUNT_TAG[st]}</span></div>
    ${!live ? `<div class="small muted">Flyttas till tidigare jakter ${esc(fmtTime(hunt.expires + cloud.cleanAfter))}, och observationerna sparas till värmekartan.</div>` : ''}
    <div class="small muted">${esc(fmtDay(hunt.day))}${hunt.lan ? ' · ' + esc(hunt.lan) : ''}${st === 'planned' ? ' · startas av jaktledaren' : st === 'upcoming' ? ` · startar automatiskt ${esc(at(hunt.starts))}` : hunt.starts && st === 'live' ? ` · startade ${esc(at(hunt.starts))}` : ''} · gäller till ${esc(at(hunt.expires))}</div>
    ${upcoming ? fcBoxHtml(g, hid, hunt, 'card') : ''}`;
  if(plan && plan.top) h += `<div class="hc-top">${plan.top}</div>`;
  if(chat) h += `<div class="btnrow hc-chat" style="margin-top:8px"><button class="btn sm${unread ? ' primary' : ''}" type="button" data-j="team-sub" data-s="chat">Chatt${unread ? ` (${unread} olästa)` : ''}</button></div>`;
  if(rs && rs.act) h += rs.act;
  if(plan) h += hcFold('plan', plan.title, esc(plan.sum), plan.body);
  if(rs) h += hcFold('del', 'Deltagare', rs.sum, rs.list);
  if(live && !upcoming) h += hcFold('obs', 'Observationer och fällt vilt', kills || seen ? [kills ? `${kills} fällt` : '', seen ? `${seen} ${seen === 1 ? 'observation' : 'observationer'}` : ''].filter(Boolean).join(' · ') : 'inga ännu', obsList(g, hid));
  h += hcFold('info', live ? 'Skjutljus och vilt' : 'Vilt och områden', [sunSum, esc(viltSum)].filter(Boolean).join(' · '),
    `${place ? sunHtml(hunt.day || todayISO(), place) : ''}<div class="lbl">Jaktbart vilt</div>${huntChips(hunt)}${areas.length ? `<div class="lbl">Områden</div><div class="small">${areas.map(esc).join(', ')}</div>` : ''}`);
  if(lead && live) h += hcFold('gst', 'Gäster och jaktkod', `kod <b class="hc-code">${esc(hunt.code)}</b>${guests.length ? ` · ${guests.length} ${guests.length === 1 ? 'gäst' : 'gäster'}` : ''}`,
    `<div class="small muted" style="margin-bottom:6px">Tillfällig åtkomst för gäster, bara till den här jakten.</div><div class="codebox"><span>Jaktkod <b>${esc(hunt.code)}</b></span><button class="btn sm" type="button" data-j="hunt-link" data-g="${esc(g.id)}" data-h="${esc(hid)}">Kopiera länk</button></div>
      ${guests.length ? `<div class="small" style="margin-top:6px">${guests.map(([gu, v]) => `<span class="gst">${esc(v.name)}<button class="x" type="button" data-j="guest-del" data-g="${esc(g.id)}" data-u="${esc(gu)}" aria-label="Ta bort ${esc(v.name)}">×</button></span>`).join(' ')}</div>` : '<div class="small muted" style="margin-top:6px">Inga gäster har gått med.</div>'}`);
  if(lead) h += `<div class="btnrow" style="margin-top:10px">${upcoming ? `<button class="btn sm primary" type="button" data-j="hunt-start" data-g="${esc(g.id)}" data-h="${esc(hid)}">Starta jakten</button>` : ''}${live ? `<button class="btn sm" type="button" data-j="plan" data-g="${esc(g.id)}" data-h="${esc(hid)}">Planera</button><button class="btn sm" type="button" data-j="hunt-edit" data-g="${esc(g.id)}" data-h="${esc(hid)}">Ändra jakt</button>` : ''}<button class="btn sm danger" type="button" data-j="hunt-end" data-g="${esc(g.id)}" data-h="${esc(hid)}">${st === 'live' ? 'Avsluta jakten' : upcoming ? 'Ta bort jakten' : 'Ta bort'}</button></div>`;
  return h + '</div>';
}
/* Skjutljus för jakten: min position, annars mitten av jaktens första område med gräns, annars kartans mitt. */
function huntPlace(g, hunt){
  if(myPos) return {lat:myPos.lat, lng:myPos.lng, mine:true};
  for(const aid of Object.keys(hunt.areas || {})){ const a = areaById(aid), r = a ? areaRings(a)[0] : null; if(r && r.length){ const c = L.latLngBounds(r).getCenter(); return {lat:c.lat, lng:c.lng, mine:false}; } }
  return sunPlace();
}
/* Vilka som deltar, och knappen Jag deltar. Gäster deltar alltid (de har gått med via jaktkoden).
   act: svaret på inbjudan (överst i kortet). list: deltagarna, de som avböjt och de som inte svarat (i delen Deltagare).
   sum: antalen, i rubriken på delen Deltagare. */
function rsvpParts(g, hid){
  const auto = 'Din position delas automatiskt med jaktlaget medan jakten pågår och appen är öppen.';
  const ph = (g.huntPhone || {})[hid] || {}, rs = (g.huntRsvp || {})[hid] || {}, h = (g.hunts || {})[hid] || {};
  const person = (pu, name) => esc(name) + (ph[pu] && ph[pu].phone ? ` <a class="tel" href="${esc(telHref(ph[pu].phone))}">${esc(ph[pu].phone)}</a>` : '');
  const byName = (a, b) => a[0].localeCompare(b[0], 'sv');
  // Gäst: vilka i laget som har svarat Jag deltar, även före start
  if(g.kind !== 'member'){
    const gn = Object.entries(rs).filter(([, r]) => going(r)).map(([u, r]) => [r.name || 'Deltagare', person(u, r.name || 'Deltagare')]).sort(byName).map(x => x[1]);
    return {act:'', sum:`${gn.length} från laget`, list:`${gn.length ? `<div class="lbl" style="margin-top:4px">Deltar från laget (${gn.length})</div><div class="small rsvp-list">${gn.join(', ')}</div>` : '<div class="small muted">Ingen från laget har svarat ännu.</div>'}<p class="note">${auto}</p>`};
  }
  // De inbjudna: hela laget, eller de utvalda. Svaren visas för varje inbjuden: deltar, avböjt eller inte svarat.
  const mem = Object.entries(g.members || {}).filter(([, v]) => v), invited = mem.filter(([mu]) => invitedTo(g, hid, mu));
  const nameOf = mu => ((g.members || {})[mu] || {}).name || (rs[mu] || {}).name || 'Medlem';
  const names = invited.filter(([mu]) => going(rs[mu])).map(([mu]) => [nameOf(mu), person(mu, nameOf(mu))])
    .concat(Object.entries(g.guests || {}).filter(([, v]) => v && v.hid === hid).map(([pu, v]) => [(v.name || 'Gäst') + ' (gäst)', person(pu, (v.name || 'Gäst') + ' (gäst)')]))
    .sort(byName).map(x => x[1]);
  const nos = invited.filter(([mu]) => rs[mu] && rs[mu].no).map(([mu]) => nameOf(mu)).sort((a, b) => a.localeCompare(b, 'sv'));
  const waits = invited.filter(([mu]) => !rs[mu]).map(([mu]) => nameOf(mu)).sort((a, b) => a.localeCompare(b, 'sv'));
  const me = accepted(g, hid), no = declined(g, hid);
  const who = h.invited ? `Inbjudna: ${invited.length} av ${mem.length} medlemmar` : 'Inbjudna: hela laget';
  const sum = [`${names.length} deltar`, nos.length ? `${nos.length} avböjt` : '', waits.length ? `${waits.length} inte svarat` : ''].filter(Boolean).join(' · ');
  const list = `<div class="lbl" style="margin-top:4px">Deltar${names.length ? ' (' + names.length + ')' : ''}</div><div class="small rsvp-list">${names.length ? names.join(', ') : '<span class="muted">Ingen deltar ännu.</span>'}${nos.length ? `<br><span class="muted">Avböjt: ${nos.map(esc).join(', ')}</span>` : ''}${waits.length ? `<br><span class="muted">Inte svarat: ${waits.map(esc).join(', ')}</span>` : ''}<br><span class="muted">${esc(who)}</span></div>${me ? `<p class="note">${auto}</p>` : ''}`;
  if(!invitedTo(g, hid)) return {sum, list, act:`<div class="btnrow hc-rsvp" style="margin-top:6px"><span class="tag">Du är inte inbjuden</span></div>`};
  return {sum, list, act:`<div class="btnrow hc-rsvp" style="margin-top:6px">${me ? `<span class="tag on">Du deltar</span><button class="btn sm ghost" type="button" data-j="rsvp-no" data-g="${esc(g.id)}" data-h="${esc(hid)}">Avböj</button>` : no ? `<span class="tag">Du har avböjt</span><button class="btn sm" type="button" data-j="rsvp" data-g="${esc(g.id)}" data-h="${esc(hid)}">Jag deltar ändå</button>` : `<button class="btn sm primary" type="button" data-j="rsvp" data-g="${esc(g.id)}" data-h="${esc(hid)}">Jag deltar</button><button class="btn sm ghost" type="button" data-j="rsvp-no" data-g="${esc(g.id)}" data-h="${esc(hid)}">Avböj</button>`}</div>
    ${me ? '' : '<p class="note" style="margin-top:4px">Deltar du delas din position automatiskt med jaktlaget medan jakten pågår.</p>'}`};
}
/* ---------- Mitt konto ----------
   Inloggning (Google eller gäst med jaktkod), namn, logga ut, aviseringar och Mina dokument. */
function renderKonto(){
  const pane = $('#paneKonto'); if(!pane) return;
  let html = '';
  const st = cloud.status;
  if(st === 'off' || st === 'error'){
    html += `${st === 'error' ? `<div class="banner"><span>${esc(cloud.err)}</span></div>` : ''}
      <h3 class="sec">Koppla på delning</h3>
      <p class="note" style="margin-top:0">Delade nålar, jakter och positioner sparas i ett eget Firebase-projekt som du äger. Gör så här en gång:</p>
      <ol class="steps"><li>Skapa ett projekt på console.firebase.google.com och lägg till en webbapp.</li><li>Slå på Authentication med Google och Anonym.</li><li>Skapa en Realtime Database (Europa) och klistra in reglerna nedan under Regler.</li><li>Klistra in webbappens konfiguration här.</li></ol>
      <div class="btnrow"><button class="btn sm" type="button" data-j="copy-rules">Kopiera säkerhetsregler</button></div>
      <label class="field" style="margin-top:12px"><span>Firebase-konfiguration</span><textarea class="input" id="fbCfg" placeholder="const firebaseConfig = { apiKey: &quot;…&quot;, authDomain: &quot;…&quot;, databaseURL: &quot;…&quot;, projectId: &quot;…&quot; }" style="font-family:var(--font-mono);font-size:13px"></textarea></label>
      <div class="btnrow"><button class="btn primary" type="button" data-j="cfg-save">Spara och anslut</button></div>
      ${location.protocol === 'file:' ? '<p class="note">Inloggning fungerar bara när appen ligger på en webbadress (https), inte när filen öppnas direkt.</p>' : ''}`;
  } else if(st === 'loading'){
    html += `<div class="empty">Ansluter …</div>`;
  } else if(st === 'out'){
    html += `<h3 class="sec">Logga in</h3>
      ${cloud.pending ? `<div class="banner"><span>Du har en inbjudan med kod <b>${esc(cloud.pending)}</b>. Logga in för att gå med.</span></div>` : ''}
      <div class="btnrow"><button class="btn primary" type="button" data-j="login-google">Logga in med Google</button></div>
      <h3 class="sec">Gäst på en jakt</h3>
      <p class="note" style="margin-top:0">Har du fått en jaktkod behöver du inget konto. Åtkomsten gäller bara den jakten och försvinner när den avslutas.</p>
      <label class="field" style="margin-top:8px"><span>Ditt namn</span><input class="input" id="gName" maxlength="40" value="${esc(lsGet(NAMEKEY) || '')}" placeholder="Syns för jaktlaget"></label>
      <label class="field"><span>Jaktkod</span><input class="input" id="gCode" maxlength="12" value="${esc(cloud.pending || '')}" autocapitalize="characters" autocomplete="off"></label>
      <div class="btnrow"><button class="btn" type="button" data-j="login-guest">Gå med som gäst</button></div>
      ${BAKED_CFG ? '' : '<p class="note"><button class="linkbtn" type="button" data-j="cfg-reset">Byt Firebase-projekt</button></p>'}`;
  } else {
    const u = cloud.user;
    html += `<div class="userrow"><span class="pos-dot">${esc(initials(myName()))}</span><span class="grow"><strong>${esc(myName())}</strong><br><span class="small muted">${u.isAnonymous ? 'Gäst' : esc(u.email || 'Inloggad')}</span></span></div>
      <div class="btnrow" style="margin-top:8px"><button class="btn sm" type="button" data-j="name">Byt namn</button><button class="btn sm ghost" type="button" data-j="logout">Logga ut</button></div>
      ${NAT.on ? (NAT.notif !== 'granted' && NAT.has('LocalNotifications') ? '<div class="btnrow"><button class="btn sm" type="button" data-j="notif">Tillåt aviseringar</button></div><p class="note" style="margin-top:2px">För nödlarm, påminnelse när en jakt du deltar i startar, och aviseringen som visar att positionen delas.</p>' : '')
      : window.Notification && Notification.permission === 'default' ? '<div class="btnrow"><button class="btn sm" type="button" data-j="notif">Tillåt aviseringar</button></div><p class="note" style="margin-top:2px">Då syns nödlarm och meddelanden i jakten även när appen ligger i bakgrunden.</p>' : ''}`;
    html += acctKontoHtml();
  }
  if(cloud.status === 'in' && cloud.user){ const pf = cloud.profile || {};
    html += `<h3 class="sec">Telefonnummer</h3><label class="field" style="margin-top:0"><span>Ditt nummer</span><input class="input" id="phNum" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" value="${esc(pf.phone || '')}" placeholder="070-123 45 67"></label>
      <label class="checkline"><input type="checkbox" id="phShare" ${pf.share ? 'checked' : ''}><span>Dela med deltagarna i jakter jag deltar i<br><span class="small muted">Numret syns bara för jaktens deltagare och jaktledare, och bara medan jakten pågår. De kan då ringa dig från deltagarlistan, din position och ett nödlarm. Numret sparas bara på den här enheten.</span></span></label>
      <div class="btnrow"><button class="btn sm" type="button" data-j="phone-save">Spara</button></div>`; }
  if(NAT.app) html += `<p class="note" style="margin-top:10px">Appen för Android, version ${esc(NAT.app.versionName || '')}.${NAT.upd ? ` Version ${esc(NAT.upd.name)} finns.` : ''}
    <button class="linkbtn" type="button" data-j="${NAT.upd ? 'app-update' : 'app-check'}">${NAT.upd ? 'Uppdatera' : 'Sök efter uppdatering'}</button></p>`;
  html += meshKontoHtml();
  html += pkKontoHtml();
  html += docsCardHtml();
  html += eraseKontoHtml();
  pane.innerHTML = html;
}

/* ---------- Jakt ----------
   Utan valt jaktlag: kommande jakter och inbjudningar, en rad per jaktlag, och skapa eller gå med i ett lag.
   Med valt jaktlag (nav.team): lagets egen vy med flikarna Jakt, Planera, Områden och Medlemmar.
   Alla ser flikarna. Knappar för att ändra syns bara för den som har rättighet. */
/* Flikarna i jaktlaget. Pågår en jakt visas Chatt i stället för Planera (planeringen nås med knappen Planera i jakten),
   utom när man kommit till Planera från kalendern. Gäster har bara Jakt och Chatt, och bara medan jakten pågår. */
function teamTabs(g){
  if(!g) return {};
  const live = liveHunts(g).length > 0;
  if(g.kind !== 'member') return live ? {jakt:'Jakt', chat:'Chatt'} : {};
  if(!live) return {jakt:'Jakt', plan:'Planera', omr:'Områden', med:'Medlemmar', stat:'Statistik'};
  return Object.assign({jakt:'Jakt'}, nav.team === g.id && nav.sub === 'plan' ? {plan:'Planera'} : {}, {chat:'Chatt', omr:'Områden', med:'Medlemmar', stat:'Statistik'});
}
/* Chatt-fliken: meddelandena i lagets pågående jakter. */
/* Ritar om chatten runt skrivraden där man skriver (ta), utan att röra den. Går det inte (annan uppbyggnad) returneras false. */
function chatPatch(pane, html, ta){
  const tmp = document.createElement('div'); tmp.innerHTML = html;
  const oc = pane.firstElementChild, nc = tmp.firstElementChild, bar = ta.closest('.chat-bar');
  if(pane.children.length !== 1 || tmp.children.length !== 1 || !oc || !nc || !oc.classList.contains('chat') || !nc.classList.contains('chat') || !bar || bar.parentElement !== oc) return false;
  const nt = [...nc.querySelectorAll('.chat-bar textarea')].find(t => t.id === ta.id), nb = nt && nt.closest('.chat-bar');
  if(!nb || nb.parentElement !== nc) return false;
  const kids = [...nc.childNodes], i = kids.indexOf(nb);
  while(oc.firstChild !== bar) oc.removeChild(oc.firstChild);
  while(bar.nextSibling) oc.removeChild(bar.nextSibling);
  kids.slice(0, i).forEach(n => oc.insertBefore(n, bar));
  kids.slice(i + 1).forEach(n => oc.appendChild(n));
  return true;
}
function chatHtml(g){
  const live = liveHunts(g);
  if(!live.length) return '<div class="empty">Chatten finns medan en jakt pågår.</div>';
  // Chatten är bara för jaktens deltagare: den som inte svarat Jag deltar får en hänvisning till jaktkortet
  return `<div class="chat">${live.map(hid => `${live.length > 1 ? `<h3 class="sec">${esc(((g.hunts || {})[hid] || {}).name || 'Jakt')}</h3>` : ''}${inHunt(g, hid) ? msgHtml(g, hid, true) + chatBarHtml(g, hid) : '<div class="empty">Svara Jag deltar på jaktkortet för att läsa och skriva meddelanden.</div>'}`).join('')}</div>`;
}
/* Jaktlagen i den ordning användaren har valt (state.settings.teamOrder, sparas bara på enheten). Nya lag hamnar sist. */
function teamGroups(){
  const ord = state.settings.teamOrder || [], at = g => { const i = ord.indexOf(g.id); return i < 0 ? 1e6 : i; };
  return Object.values(cloud.groups).filter(g => g.meta).sort((a, b) => (at(a) - at(b)) || gname(a).localeCompare(gname(b), 'sv'));
}
function teamMove(gid, dir){
  const ids = teamGroups().map(g => g.id), i = ids.indexOf(gid), j = i + dir;
  if(i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  state.settings.teamOrder = ids; save(); renderJakt();
}
const teamLive = g => liveHunts(g).length > 0;
function teamRowHtml(g, i, n){
  const role = g.kind === 'guest' ? 'Gäst' : ROLES[myRole(g)] || '';
  const row = `<button class="team-row" type="button" data-j="team" data-g="${esc(g.id)}"><span class="tr-name">${esc(gname(g))}</span>${teamLive(g) ? '<span class="tag on">Pågår</span>' : ''}<span class="tag">${esc(role)}</span><span class="tr-go" aria-hidden="true">›</span></button>`;
  if(!(n > 1)) return row;
  return `<div class="team-item">${row}<span class="team-ord"><button class="iconbtn" type="button" data-j="team-up" data-g="${esc(g.id)}" aria-label="Flytta upp ${esc(gname(g))}"${i === 0 ? ' disabled' : ''}>↑</button><button class="iconbtn" type="button" data-j="team-down" data-g="${esc(g.id)}" aria-label="Flytta ned ${esc(gname(g))}"${i === n - 1 ? ' disabled' : ''}>↓</button></span></div>`;
}
function renderJakt(){
  // Ligger ett finger på skärmen väntar även en direkt omritning (från en lyssnare eller en timer) tills det lyfts, som scheduleRender
  if(touching()){ scheduleRender(); return; }
  renderKonto();
  if(nav.tab === 'intro' && typeof renderIntro === 'function') renderIntro();
  if(NAT.on) natReminders();
  const pane = $('#paneJakt'); if(!pane) return;
  const st = cloud.status;
  // Lagets vy stängs bara om laget är borta. Är det kvar men inte laddat än (meta saknas en kort stund efter att man
  // gått med) visas "laddas", annars hamnade man på listan över jaktlag om vyn ritades innan namnet kom fram.
  if(nav.team && !cloud.groups[nav.team]) nav.team = null;
  let html = '';
  if(st !== 'in'){
    html += st === 'loading' ? '<div class="empty">Ansluter …</div>'
      : `<p class="note" style="margin-top:0">Logga in för att se dina jaktlag och jakter, eller gå med som gäst med en jaktkod.</p><div class="btnrow"><button class="btn primary sm" type="button" data-j="go-konto">Logga in under Mitt konto</button></div>`;
  } else if(nav.team){
    html += cloud.groups[nav.team].meta ? teamHtml(cloud.groups[nav.team]) : '<div class="empty">Jaktlaget laddas …</div>';
  } else {
    const u = cloud.user, gs = teamGroups();
    html += calAgendaHtml();
    const pend = Object.entries(cloud.pend).filter(([, p]) => p.req);
    if(pend.length) html += `<h3 class="sec">Väntar på godkännande</h3>` + pend.map(([pg, p]) => `<div class="frow"><span class="fname">${esc(p.req.team || 'Jaktlag')}<br><span class="small muted">Som ${esc((ROLES[p.req.role] || '').toLowerCase())}. En admin i laget godkänner dig.</span></span><button class="btn sm ghost" type="button" data-j="req-cancel" data-g="${esc(pg)}">Dra tillbaka</button></div>`).join('');
    html += `<h3 class="sec">Jaktlag</h3>${gs.length ? `<div class="team-list">${gs.map((g, i) => teamRowHtml(g, i, gs.length)).join('')}</div>${gs.length > 1 ? '<p class="note" style="margin:6px 0 0">Ordningen gäller också i menyn. Den sparas på den här enheten.</p>' : ''}` : '<p class="note" style="margin-top:0">Du är inte med i något jaktlag ännu.</p>'}
      <div class="btnrow">${canCreate() ? '<button class="btn sm" type="button" data-j="group-new">Skapa jaktlag</button>' : ''}<button class="btn sm" type="button" data-j="join">Gå med med kod</button></div>
      ${u.isAnonymous ? '<p class="note">Som gäst kan du gå med i jakter. Logga in med Google för att bli medlem i ett jaktlag.</p>' : canCreate() ? '' : acctNoCreateNote()}`;
  }
  const body = $('#pBody'), chatNow = nav.tab === 'jakt' && nav.sub === 'chat' && !!nav.team;
  // Chatten: längst ned när den öppnas, efter att man skickat, och när något nytt kommer om man redan var längst ned
  if(chatNow) chatStick = chatStick === 'send' || !pane.querySelector('.chat') || !body || body.scrollHeight - body.scrollTop - body.clientHeight <= 80;
  // Skriver man i chatten byts bara meddelandena: skrivfältet lämnas orört. Byts det ut tappar telefonens tangentbord
  // det man håller på att skriva (bokstäver försvinner och markören hoppar), även om texten läggs tillbaka.
  // Är innehållet detsamma som förra gången lämnas panelen orörd (inget blinkar, och knapparna ligger kvar under fingret).
  const ae = document.activeElement;
  if(pane._html !== html || !pane.firstChild){
    if(!(chatNow && ae && ae.tagName === 'TEXTAREA' && pane.contains(ae) && chatPatch(pane, html, ae))) pane.innerHTML = html;
    pane._html = html; diagHit('panelen byggs om');
  }
  if(chatNow) pane.querySelectorAll('.chat-bar textarea').forEach(t => { if(t.value) chatGrow(t); });
  if(chatNow && chatStick && body) body.scrollTop = body.scrollHeight;
  if(st === 'in' && nav.team && cloud.groups[nav.team] && chatOpen(cloud.groups[nav.team])) msgMarkRead(cloud.groups[nav.team]);
  msgBell();
  renderDrawerTeams(); if(typeof renderNav === 'function') renderNav();
  calRefresh();
  // Stänger man av själv under en jakt man deltar i startar delningen inte automatiskt igen för den jakten.
  const stg = $('#shareToggle'); if(stg) stg.addEventListener('change', e => { if(e.target.checked){ cloud.autoOff = {}; startSharing(); } else { for(const k of acceptedLive()) cloud.autoOff[k] = true; stopSharing(); renderJakt(); } });
}
/* Saknar någon av de pågående jakterna man deltar i nyckeln än? */
const keyWaiting = () => msgCryptoOk() && Object.values(cloud.groups).some(g => myLiveHunts(g).some(hid => !hkHave(g, hid)));
/* Dela min position: under jakten, i jaktlagets flik Jakt */
function shareHtml(){
  return `<label class="bigtoggle" for="shareToggle"><span><strong>Dela min position</strong><br><span class="small muted">Syns bara för deltagarna i pågående jakter</span></span><input class="sw-toggle" type="checkbox" id="shareToggle" ${cloud.sharing ? 'checked' : ''} ${shareableLive() ? '' : 'disabled'}></label>
    ${cloud.sharing && keyWaiting() ? '<p class="note">Väntar på jaktens krypteringsnyckel från någon annan i jakten. Positionerna skickas och syns när den har kommit.</p>' : ''}
    ${!msgCryptoOk() ? '<p class="note">Den här webbläsaren kan inte kryptera positioner, så de kan varken delas eller ses här. Använd appen eller en nyare webbläsare.</p>' : ''}
    <p class="note" id="posCount">${posCountText()}</p><div class="pos-chips" id="posChips">${posChipsHtml()}</div>
    ${cloud.sharing ? (NAT.on ? '<p class="note">Positionen skickas även med släckt skärm. Aviseringen <b>Hayabusa Hunting delar din position</b> visar att den delas.</p>'
      : `<div class="share-warn"><b>Lås inte telefonen och byt inte app.</b> Då slutar positionen att delas, och laget ser att du inte hörts av. Lägg telefonen i fickan i <b>Fickläge</b>: skärmen blir svart och tål tryck, men positionen delas.</div>
      <div class="btnrow"><button class="btn sm primary" type="button" data-j="pocket">Fickläge</button></div>`) : ''}`;
}
function teamHtml(g){
  const u = cloud.user;
  if(g.kind === 'guest'){
    if(nav.sub === 'chat' && teamTabs(g).chat) return chatHtml(g);
    const hid = g.guest && g.guest.hid, hunt = hid && g.hunts[hid];
    return shareHtml() + (hunt ? `<div class="btnrow" style="margin-top:0"><button class="btn sm primary" type="button" data-j="guest-zoom" data-g="${esc(g.id)}">Visa jaktmarken på kartan</button></div>` + huntCard(g, hid, hunt, false) : '<div class="empty">Jakten laddas eller är avslutad.</div>')
      + `<div class="btnrow"><button class="btn sm" type="button" data-j="guest-leave" data-g="${esc(g.id)}">Lämna jakten</button></div>`;
  }
  const lead = canLeadGroup(g), adm = isAdminGroup(g), sub = teamTabs(g)[nav.sub] ? nav.sub : 'jakt';
  if(sub === 'chat') return chatHtml(g);
  const all = Object.entries(g.hunts || {}).filter(([, v]) => v).sort((a, b) => huntSort(a[1]) - huntSort(b[1]));
  let html = '';
  if(sub === 'jakt'){
    // Pågående jakter (och avslutade som inte är städade än), och de som kan startas
    const live = all.filter(([, h]) => ['live', 'ended'].includes(huntState(h))).sort((a, b) => (huntState(a[1]) === 'live' ? 0 : 1) - (huntState(b[1]) === 'live' ? 0 : 1));
    const next = all.filter(([, h]) => ['planned', 'upcoming'].includes(huntState(h)));
    html += shareHtml();
    html += live.map(([hid, h]) => huntCard(g, hid, h, lead)).join('');
    if(next.length) html += `<h3 class="sec">Kommande jakter</h3>` + next.map(([hid, h]) => { const st = huntState(h);
      return `<div class="hunt-row"><span><button class="linkbtn hr-name" type="button" data-j="hunt-info" data-g="${esc(g.id)}" data-h="${esc(hid)}"><b>${esc(h.name)}</b></button><br><span class="small muted">${esc(fmtDay(huntDay(h)))} · ${st === 'planned' ? 'startas av jaktledaren' : 'startar automatiskt ' + esc(fmtTime(h.starts))}</span></span>
        ${lead ? `<button class="btn sm primary" type="button" data-j="hunt-start" data-g="${esc(g.id)}" data-h="${esc(hid)}">Starta jakten</button>` : `<button class="btn sm" type="button" data-j="hunt-info" data-g="${esc(g.id)}" data-h="${esc(hid)}">Visa</button>`}</div>`; }).join('');
    if(!live.length && !next.length) html += `<p class="note">Ingen jakt pågår.${lead ? ' Planera en jakt under Planera.' : ''}</p>`;
    if(lead) html += lateObsHtml(g);
  } else if(sub === 'plan'){
    const plan = all.filter(([, h]) => ['planned', 'upcoming'].includes(huntState(h)));
    if(lead) html += `<div class="btnrow" style="margin-top:0"><button class="btn primary sm" type="button" data-j="hunt-new" data-g="${esc(g.id)}">Ny jakt</button></div>`;
    html += plan.length ? plan.map(([hid, h]) => huntCard(g, hid, h, lead)).join('') : `<p class="note">Ingen jakt är planerad.${lead ? ' Tryck Ny jakt för att planera en.' : ''}</p>`;
  } else if(sub === 'stat'){
    html += statsHtml(g);
  } else if(sub === 'omr'){
    const shared = state.areas.filter(a => a.gid === g.id), own = canEditGroup(g) ? state.areas.filter(a => !a.gid && !a.example) : [];
    html += `<p class="note" style="margin-top:0">Lagets delade marker. Tryck Ändra för gränser, vägar, stigar, bäckar och nålar.</p>`;
    html += shared.length ? shared.map(a => { const n = state.pins.filter(p => p.areaId === a.id).length, ha = areaRings(a).reduce((s, r) => s + areaHa(r), 0);
      return `<div class="frow"><span class="fname">${esc(a.name)}<br><span class="small muted">${n} ${n === 1 ? 'nål' : 'nålar'}${ha ? ' · ' + fmtHa(ha) : ''}${areaLines(a).length ? ' · ' + areaLines(a).length + (areaLines(a).length === 1 ? ' linje' : ' linjer') : ''}</span></span>
        <button class="iconbtn" type="button" data-act="area-zoom" data-id="${esc(a.id)}" aria-label="Zooma till ${esc(a.name)}">${ICON_ZOOM}</button>
        ${canEditArea(a) ? `<button class="btn sm" type="button" data-act="area-edit" data-id="${esc(a.id)}">Ändra</button>` : ''}</div>`; }).join('') : '<p class="note">Laget har inga delade områden ännu.</p>';
    if(own.length) html += `<div class="lbl">Dela ett av dina områden med laget</div><div class="addrow"><select class="input" id="teamShareArea" aria-label="Område att dela">${own.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select><button class="btn sm" type="button" data-j="area-share" data-g="${esc(g.id)}">Dela</button></div>`;
  } else {
    const members = Object.entries(g.members || {}).filter(([, v]) => v).sort((a, b) => (a[1].name || '').localeCompare(b[1].name || '', 'sv'));
    html += `<div class="lbl" style="margin-top:0">Medlemmar och rättigheter</div>`;
    for(const [mu, m] of members){
      const isOwner = g.meta.owner === mu;
      html += `<div class="frow"><span class="fname">${esc(m.name || 'Medlem')}${mu === u.uid ? ' <span class="muted">(du)</span>' : ''}</span>${adm && !isOwner ? `<select class="input rolesel" data-j="role" data-g="${esc(g.id)}" data-u="${esc(mu)}" aria-label="Rättighet för ${esc(m.name)}">${Object.entries(ROLES).map(([k, l]) => `<option value="${esc(k)}"${m.role === k ? ' selected' : ''}>${l}</option>`).join('')}</select><button class="iconbtn" type="button" data-j="member-del" data-g="${esc(g.id)}" data-u="${esc(mu)}" aria-label="Ta bort ${esc(m.name)}">${ICON_TRASH}</button>` : `<span class="tag">${isOwner ? 'Ägare' : esc(ROLES[m.role] || '')}</span>`}</div>`;
      // Ägaren kan lämna över laget till en annan admin (krävs innan ägaren kan radera sitt konto)
      if(g.meta.owner === u.uid && !isOwner && m.role === 'admin') html += `<div class="btnrow" style="margin:0 0 6px"><button class="btn sm ghost" type="button" data-j="owner-set" data-g="${esc(g.id)}" data-u="${esc(mu)}">Gör ${esc(m.name || 'admin')} till ägare</button></div>`;
    }
    if(adm){
      const reqs = Object.entries(g.requests || {}).filter(([, r]) => r).sort((a, b) => (a[1].t || 0) - (b[1].t || 0));
      if(reqs.length) html += `<div class="lbl">Vill gå med (${reqs.length})</div>` + reqs.map(([ru, r]) => { const inv = (g.inviteList || {})[r.code] || {};
        return `<div class="frow req-row"><span class="fname">${esc(r.name || 'Okänd')}<br><span class="small muted">${esc(ROLES[r.role] || '')}${inv.to ? ` · kod till ${esc(inv.to)}` : ''}</span></span><button class="btn sm primary" type="button" data-j="req-ok" data-g="${esc(g.id)}" data-u="${esc(ru)}">Godkänn</button><button class="btn sm ghost" type="button" data-j="req-no" data-g="${esc(g.id)}" data-u="${esc(ru)}">Neka</button></div>`; }).join('');
      const invs = Object.entries(g.inviteList || {}).filter(([, i]) => i && i.expires > Date.now()).sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
      if(invs.length){
        const usedBy = c => { const m = Object.values(g.members || {}).find(x => x && x.code === c) || Object.values(g.requests || {}).find(x => x && x.code === c); return m ? m.name || 'någon' : ''; };
        html += `<div class="lbl">Inbjudningar (${invs.length})</div>` + invs.map(([c, i]) => { const by = usedBy(c);
          return `<div class="frow inv-row"><span class="fname">${esc(i.to || 'Inbjudan')} <span class="muted">${esc(c)}</span><br><span class="small muted">${esc(ROLES[i.role] || '')}${i.once ? ' · engångskod' : ' · flera kan använda'}${i.approve ? ' · godkänns av admin' : ''} · gäller till ${esc(fmtTime(i.expires))}${by ? ` · använd av ${esc(by)}` : ''}</span></span><button class="btn sm ghost" type="button" data-j="inv-del" data-g="${esc(g.id)}" data-c="${esc(c)}">Återkalla</button></div>`; }).join('');
      }
      html += `<p class="note">${Object.entries(ROLES).map(([k, l]) => `<b>${l}</b>: ${ROLE_HELP[k].toLowerCase()}`).join(' · ')}.</p><div class="btnrow"><button class="btn sm" type="button" data-j="invite" data-g="${esc(g.id)}">Bjud in medlem</button></div>`;
    }
    html += `<div class="btnrow" style="margin-top:8px">${g.meta.owner === u.uid ? `<button class="btn sm danger" type="button" data-j="group-del" data-g="${esc(g.id)}">Ta bort jaktlaget</button>` : `<button class="btn sm" type="button" data-j="group-leave" data-g="${esc(g.id)}">Lämna jaktlaget</button>`}</div>`;
  }
  return html;
}
/* Sidomenyn: en rad per jaktlag under Jakt */
function renderDrawerTeams(){
  const box = document.getElementById('drTeams'); if(!box) return;
  const gs = cloud.status === 'in' ? teamGroups() : [];
  box.innerHTML = gs.map(g => `<button class="dr-team${nav.tab === 'jakt' && nav.team === g.id ? ' on' : ''}" type="button" data-team="${esc(g.id)}"><span>${esc(gname(g))}</span>${teamLive(g) ? '<span class="tag on">Pågår</span>' : ''}</button>`).join('');
}
/* ---------- Logga ut, och om man vill rensa allt som appen sparat på enheten ----------
   Rensningen görs vid nästa start (WIPE i src.html), innan någon modul hunnit öppna sina databaser. */
function logout(){ stopSharing(); natLogout(); tcClear(); return fb.auth.signOut(); }
function askLogout(){
  openModal(`<h2>Logga ut</h2><p>Vill du också rensa allt som appen har sparat på den här enheten?</p>
    <p class="note">Rensa tar bort egna nålar och områden, spår, telefonnummer, namn, sparade kartor och skärmdumpar, Mina dokument,
    meddelandenycklar och inloggningen till Lantmäteriet. Det som delas med ett jaktlag ligger kvar i laget. Det går inte att ångra.</p>
    <div class="actions"><button class="btn primary grow" type="button" id="loKeep">Logga ut</button><button class="btn ghost" type="button" id="loCancel">Avbryt</button></div>
    <div class="actions"><button class="btn danger grow" type="button" id="loWipe">Logga ut och rensa enheten</button></div>`, m => {
    m.querySelector('#loCancel').addEventListener('click', closeModal);
    m.querySelector('#loKeep').addEventListener('click', () => { closeModal(); logout(); });
    m.querySelector('#loWipe').addEventListener('click', () => { closeModal(); clearDevice(); });
  });
}
function clearDevice(){
  Promise.resolve().then(logout).catch(() => {}).then(() => {
    try { localStorage.setItem(WIPE_KEY, '1'); } catch(e){}
    location.reload();
  });
}
function askText(title, label, value, okLabel, cb, max){
  openModal(`<h2>${esc(title)}</h2><form id="atForm"><label class="field"><span>${esc(label)}</span><input class="input" id="atVal" maxlength="${max || 60}" value="${esc(value || '')}" autocomplete="off"></label>
    <div class="actions"><button class="btn primary grow" type="submit">${esc(okLabel)}</button><button class="btn ghost" type="button" id="atCancel">Avbryt</button></div></form>`, m => {
    m.querySelector('#atCancel').addEventListener('click', closeModal);
    m.querySelector('#atForm').addEventListener('submit', e => { e.preventDefault(); const v = m.querySelector('#atVal').value.trim(); if(!v) return; closeModal(); cb(v); });
  });
}
const hmOf = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/* Ny jakt, eller ändra en befintlig (hid). En jakt planeras för ett datum, gärna långt i förväg, och startar antingen
   för hand (jaktledaren trycker Starta jakten) eller automatiskt vid en vald tid.
   En pågående jakt ändras utan att brytas: datum och start ligger fast, resten går att ändra.
   Ändras sluttiden följer jaktkoden och gästernas åtkomst med. */
function openHuntForm(g, hid, day){
  const areas = state.areas.filter(a => a.gid === g.id);
  const old = hid ? (g.hunts || {})[hid] : null;
  if(hid && !old){ toast('Jakten finns inte längre.'); return; }
  const live = !!old && huntLive(old);
  const sel = old ? Object.assign({}, old.species || {}) : {};
  const day0 = old ? (old.day || todayISO()) : day && day >= todayISO() ? day : todayISO(), lan0 = old ? (old.lan || '') : state.settings.lan;
  const auto0 = !!old && !old.manual && !!old.starts, start0 = old && old.starts && !old.manual ? hmOf(old.starts) : '07:00';
  const area0 = a => old ? !!(old.areas || {})[a.id] : true;
  const inv0 = old && old.invited ? old.invited : null;
  const members = Object.entries(g.members || {}).filter(([, mm]) => mm).sort((a, b) => (a[0] === myUid() ? -1 : b[0] === myUid() ? 1 : 0) || (a[1].name || '').localeCompare(b[1].name || '', 'sv'));
  openModal(`<h2>${old ? 'Ändra jakt' : 'Ny jakt'}</h2><form id="hfForm">
    ${live ? '<p class="note" style="margin-top:0">Jakten pågår och fortsätter medan du ändrar. Datum och start ligger fast. Positioner, observationer, plan och gäster finns kvar.</p>' : old ? '' : '<p class="note" style="margin-top:0">Planera jakten i förväg. Den syns i lagets kalender, och medlemmarna kan svara om de deltar.</p>'}
    <label class="field"><span>Namn</span><input class="input" id="hfName" maxlength="60" value="${esc(old ? old.name : 'Jakt ' + fmtDay(day0))}"></label>
    <div class="row2"><label class="field"><span>Datum</span><input class="input" type="date" id="hfDay" value="${esc(day0)}"${live ? ' disabled' : ''}></label>
    <label class="field"><span>Slutar kl.</span><input class="input" type="time" id="hfEnd" value="${esc(old ? hmOf(old.expires) : '23:59')}"></label></div>
    <div class="field"><span>Start</span>
      <label class="checkline"><input type="radio" name="hfMode" value="manual"${auto0 ? '' : ' checked'}${live ? ' disabled' : ''}><span>För hand<br><span class="small muted">Jaktledaren trycker Starta jakten när det är dags</span></span></label>
      <label class="checkline"><input type="radio" name="hfMode" value="auto"${auto0 ? ' checked' : ''}${live ? ' disabled' : ''}><span>Automatiskt vid en tid</span></label>
      <label class="field hf-start"><span>Startar kl.</span><input class="input" type="time" id="hfStart" value="${esc(start0)}"${live || !auto0 ? ' disabled' : ''}></label></div>
    <p class="note" style="margin-top:0">Positioner kan bara delas och ses medan jakten pågår. Gästernas åtkomst gäller till sluttiden.</p>
    <label class="field"><span>Län</span><select class="input" id="hfLan"><option value="">Välj län</option>${LAN.map(l => `<option${l === lan0 ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <div class="field"><span>Områden som gästerna får se</span>${areas.length ? areas.map(a => `<label class="checkline"><input type="checkbox" data-area="${esc(a.id)}"${area0(a) ? ' checked' : ''}><span>${esc(a.name)}</span></label>`).join('') : '<span class="small muted">Laget har inga delade områden ännu. Gäster ser då bara varandras positioner.</span>'}</div>
    <div class="field"><span>Inbjudna</span>
      <label class="checkline"><input type="radio" name="hfInv" value="all"${inv0 ? '' : ' checked'}><span>Hela laget<br><span class="small muted">Alla medlemmar får inbjudan och kan svara Jag deltar</span></span></label>
      <label class="checkline"><input type="radio" name="hfInv" value="some"${inv0 ? ' checked' : ''}><span>Utvalda medlemmar</span></label>
      <div id="hfMembers"${inv0 ? '' : ' hidden'}>${members.map(([mu, mm]) => `<label class="checkline"><input type="checkbox" data-mem="${esc(mu)}"${inv0 ? (inv0[mu] ? ' checked' : '') : mu === myUid() ? ' checked' : ''}><span>${esc(mm.name || 'Medlem')}${mu === myUid() ? ' <span class="muted">(du)</span>' : ''}<br><span class="small muted">${esc(ROLES[mm.role] || '')}${old && going(((g.huntRsvp || {})[hid] || {})[mu]) ? ' · deltar' : ''}</span></span></label>`).join('')}
        <div class="btnrow"><button class="btn sm ghost" type="button" id="hfAll">Markera alla</button><button class="btn sm ghost" type="button" id="hfNone">Ingen</button></div></div>
      <p class="note" style="margin-top:4px">Bara de inbjudna får inbjudan i kalendern och kan svara Jag deltar och dela sin position. Gäster bjuds in med jaktkoden.</p></div>
    <div class="field"><span>Jaktbart vilt</span><div id="hfVilt"></div></div>
    <div class="actions">${old ? '<button class="btn primary grow" type="submit" id="hfOk">Spara ändringar</button>' : '<button class="btn primary grow" type="submit" id="hfPlan" data-plan="1">Skapa och planera</button><button class="btn" type="submit" id="hfOk">Skapa jakt</button>'}<button class="btn ghost" type="button" id="hfCancel">Avbryt</button></div></form>`, m => {
    // Start: tiden går bara att välja när jakten ska starta automatiskt
    const modeOf = () => (m.querySelector('input[name=hfMode]:checked') || {}).value || 'manual';
    m.querySelectorAll('input[name=hfMode]').forEach(r => r.addEventListener('change', () => { m.querySelector('#hfStart').disabled = live || modeOf() !== 'auto'; }));
    // Namnet följer datumet så länge man inte har skrivit ett eget
    let autoName = old ? null : 'Jakt ' + fmtDay(day0);
    m.querySelector('#hfDay').addEventListener('change', () => { const n = m.querySelector('#hfName'), d = m.querySelector('#hfDay').value; if(autoName !== null && n.value === autoName && d){ autoName = 'Jakt ' + fmtDay(d); n.value = autoName; } });
    const draw = () => {
      const lan = m.querySelector('#hfLan').value, md = (m.querySelector('#hfDay').value || todayISO()).slice(5);
      if(!lan){ m.querySelector('#hfVilt').innerHTML = '<span class="small muted">Välj län för att se vad som är lovligt den dagen.</span>'; return; }
      let out = '';
      for(const v of VILT){
        const rows = v.lic ? [] : viltLawful(v, lan, md);
        if(!v.lic && !rows.length){ delete sel[v.id]; continue; }
        const info = v.lic ? 'Enligt licens eller länsstyrelsens beslut' : rows.map(r => [rowLabel(r), fmtPer(r.per), r.note].filter(Boolean).join(' · ')).join(' | ');
        out += `<label class="checkline"><input type="checkbox" data-vilt="${esc(v.id)}" ${sel[v.id] ? 'checked' : ''}><span>${esc(v.name)}<br><span class="small muted">${esc(info)}</span></span></label>`;
      }
      m.querySelector('#hfVilt').innerHTML = out + '<p class="note">Bara arter med allmän jakttid den dagen i länet visas. Kontrollera alltid mot Jägareförbundets tabell.</p>';
    };
    m.querySelector('#hfVilt').addEventListener('change', e => { const id = e.target.dataset.vilt; if(id) sel[id] = e.target.checked; });
    m.querySelector('#hfLan').addEventListener('change', draw); m.querySelector('#hfDay').addEventListener('change', draw); draw();
    m.querySelector('#hfCancel').addEventListener('click', closeModal);
    const invMode = () => (m.querySelector('input[name=hfInv]:checked') || {}).value || 'all';
    m.querySelectorAll('input[name=hfInv]').forEach(r => r.addEventListener('change', () => { m.querySelector('#hfMembers').hidden = invMode() !== 'some'; }));
    m.querySelector('#hfAll').addEventListener('click', () => $$('[data-mem]', m).forEach(c => { c.checked = true; }));
    m.querySelector('#hfNone').addEventListener('click', () => $$('[data-mem]', m).forEach(c => { c.checked = false; }));
    m.querySelector('#hfForm').addEventListener('submit', e => {
      e.preventDefault();
      const plan = !!(e.submitter && e.submitter.dataset.plan);   // Skapa och planera: öppna planeringen direkt
      const name = m.querySelector('#hfName').value.trim() || 'Jakt', day = m.querySelector('#hfDay').value || todayISO(), end = m.querySelector('#hfEnd').value || '23:59', lan = m.querySelector('#hfLan').value;
      const [y, mo, d] = day.split('-').map(Number), [hh, mm] = end.split(':').map(Number), [sh, sm] = (m.querySelector('#hfStart').value || '00:00').split(':').map(Number);
      const expires = new Date(y, mo - 1, d, hh, mm, 59).getTime(), manual = !live && modeOf() !== 'auto';
      const starts = live ? old.starts : manual ? expires - MANUAL_GAP : new Date(y, mo - 1, d, sh, sm, 0).getTime();
      if(expires < Date.now()){ toast('Sluttiden har redan passerat. Välj en senare tid.'); return; }
      if(starts >= expires){ toast('Starttiden måste vara före sluttiden.'); return; }
      let invited = null;
      if(invMode() === 'some'){ invited = {}; $$('[data-mem]', m).forEach(c => { if(c.checked) invited[c.dataset.mem] = true; });
        if(!Object.keys(invited).length){ toast('Välj minst en medlem, eller Hela laget.'); return; } }
      const hunt = old ? Object.assign({}, old, {name, day:live ? old.day : day, starts, expires, lan, areas:{}, species:{}}) : {name, day, starts, expires, lan, code:newCode(8), by:myUid(), created:Date.now(), areas:{}, species:{}};
      if(manual) hunt.manual = true; else delete hunt.manual;
      if(!hunt.starts) delete hunt.starts;
      if(!hunt.n) hunt.n = huntNo(g);
      if(invited) hunt.invited = invited; else delete hunt.invited;
      $$('[data-area]', m).forEach(c => { if(c.checked) hunt.areas[c.dataset.area] = true; });
      for(const k of Object.keys(sel)) if(sel[k]) hunt.species[k] = true;
      if(old){
        // Ändra: samma jakt och samma kod. En ny sluttid gäller även koden och gästernas åtkomst.
        const up = {[`groups/${g.id}/hunts/${hid}`]: hunt};
        // Den som inte längre är inbjuden: svaret tas bort
        if(invited) for(const ru of Object.keys((g.huntRsvp || {})[hid] || {})) if(!invited[ru]) up[`groups/${g.id}/huntRsvp/${hid}/${ru}`] = null;
        if(expires !== old.expires){
          if(old.code) up[`huntCodes/${old.code}`] = {gid:g.id, hid, expires};
          for(const [gu, v] of Object.entries(g.guests || {})) if(v && v.hid === hid) up[`groups/${g.id}/guests/${gu}/expires`] = expires;
        }
        if(lan){ state.settings.lan = lan; save(); }
        closeModal();
        fb.db.ref().update(up).then(() => toast(live ? (expires !== old.expires ? `Jakten är ändrad. Den slutar nu ${fmtTime(expires)}.` : 'Jakten är ändrad.') : 'Jakten är ändrad. ' + plannedText(hunt))).catch(fail());
        return;
      }
      hid = uid(); const up = {};
      up[`groups/${g.id}/hunts/${hid}`] = hunt; up[`huntCodes/${hunt.code}`] = {gid:g.id, hid, expires};
      if(lan){ state.settings.lan = lan; save(); }
      closeModal();
      fb.db.ref().update(up).then(() => {
        toast(huntLive(hunt) ? 'Jakten är skapad och har startat. Dela jaktkoden med gästerna.' : 'Jakten är planerad. ' + plannedText(hunt), 6000);
        if(plan){ if(!g.hunts) g.hunts = {}; if(!g.hunts[hid]) g.hunts[hid] = hunt; openPlan(g, hid); }
      }).catch(fail());
    });
  });
}
/* Svar på en inbjudan: deltar (yes) eller avböjt. */
function rsvpSet(g, hid, yes){
  const h = (g.hunts || {})[hid]; if(!h){ toast('Jakten finns inte längre.'); return; }
  if(yes){ delete cloud.autoOff[g.id + '/' + hid]; cloud.rsvpAt = Date.now(); }
  fb.db.ref(`groups/${g.id}/huntRsvp/${hid}/${myUid()}`).set(yes ? {name:myName(), t:Date.now()} : {name:myName(), t:Date.now(), no:true})
    .then(() => toast(!yes ? 'Du har avböjt jakten.' : huntLive(h) ? 'Du deltar. Din position delas med jaktlaget.' : 'Du deltar. Din position delas automatiskt när jakten startar.', 4500)).catch(fail());
}
/* Jaktens nummer i halsbandens paket (hunt_id, 2 byte, beslut D57): slumpat 1–65535 och unikt bland lagets jakter.
   Det ändras aldrig när det väl finns (reglerna), eftersom halsbanden har fått det. */
function huntNo(g){
  const used = new Set(Object.values(g.hunts || {}).map(h => h && h.n));
  for(;;){ const n = 1 + (crypto.getRandomValues(new Uint16Array(1))[0] % 65535); if(!used.has(n)) return n; }
}
const plannedText = h => h.manual ? `Den startar när du trycker Starta jakten (${fmtDay(huntDay(h))}).` : `Den startar automatiskt ${fmtTime(h.starts)}.`;
/* Startar en planerad jakt nu. Är den planerad till en annan dag flyttas den till i dag, med samma sluttid på dagen.
   Ändras sluttiden följer jaktkoden och gästernas åtkomst med. */
function startHunt(g, hid){
  const h = (g.hunts || {})[hid]; if(!h){ toast('Jakten finns inte längre.'); return; }
  const now = Date.now(), today = todayISO();
  let expires = h.expires, day = huntDay(h);
  if(day !== today || expires <= now){
    const e = new Date(h.expires), [y, mo, d] = today.split('-').map(Number);
    expires = new Date(y, mo - 1, d, e.getHours(), e.getMinutes(), 59).getTime(); day = today;
  }
  if(expires <= now + 60000){ toast('Sluttiden har redan passerat i dag. Ändra jakten och välj en senare sluttid.', 5000); return; }
  const hunt = Object.assign({}, h, {starts:now, day, expires}); delete hunt.manual;
  if(!hunt.n) hunt.n = huntNo(g);
  const up = {[`groups/${g.id}/hunts/${hid}`]: hunt};
  if(expires !== h.expires){
    if(h.code) up[`huntCodes/${h.code}`] = {gid:g.id, hid, expires};
    for(const [gu, v] of Object.entries(g.guests || {})) if(v && v.hid === hid) up[`groups/${g.id}/guests/${gu}/expires`] = expires;
  }
  fb.db.ref().update(up).then(() => toast(`Jakten har startat. Den pågår till ${fmtTime(expires)}.`, 5000)).catch(fail());
}
/* Avslutar en jakt: arkiverar viltobservationerna utan namn (för värmekartan) och raderar jakten med positioner,
   spår, observationer, plan, svar, meddelanden, kod, gäster och gästernas nycklar.
   auto: körs av sig själv en stund efter sluttiden (bara hos jaktledare och admin), utan felmeddelande. */
async function endHunt(g, hid, auto){
  const hunt = g.hunts[hid], up = {};
  // Viltobservationerna sparas utan namn i lagets arkiv, för värmekartan. Bara jaktledare och admin kan läsa arkivet.
  let obs = {}; try { obs = (await fb.db.ref(`groups/${g.id}/huntObs/${hid}`).get()).val() || {}; } catch(e){}
  let na = 0;
  for(const [oid, o] of Object.entries(obs)) if(o && typeof o.lat === 'number' && typeof o.lng === 'number' && typeof o.sp === 'string' && o.n >= 1){
    up[`groups/${g.id}/obsArchive/${oid}`] = {sp:o.sp.slice(0, 40), n:Math.min(999, Math.round(o.n)), lat:o.lat, lng:o.lng, t:Math.min(o.t || Date.now(), Date.now()), hid:String(hid).slice(0, 40), kind:o.kind === 'kill' ? 'kill' : 'obs'}; na++;
    // Fällt vilt sparas också med skytt, kön och ålder i lagets statistik (utan plats), som alla medlemmar ser
    if(o.kind === 'kill') up[`groups/${g.id}/kills/${oid}`] = killRec(Object.assign({}, o, {t:Math.min(o.t || Date.now(), Date.now()), hid, hunt:hunt && hunt.name}));
  }
  // Jakten sparas bland lagets tidigare jakter, med deltagarna (de som svarat Jag deltar, och gästerna). En jakt som aldrig
  // startades (jaktledaren startar den för hand) sparas inte.
  if(hunt && !hunt.manual) up[`groups/${g.id}/huntLog/${hid}`] = hlogRec({name:hunt.name, day:huntDay(hunt), starts:hunt.starts, ends:Math.min(hunt.expires, Date.now()), people:hlogPeople(g, hid)});
  up[`groups/${g.id}/hunts/${hid}`] = null; up[`groups/${g.id}/huntPos/${hid}`] = null; up[`groups/${g.id}/huntTrail/${hid}`] = null; up[`groups/${g.id}/huntKey/${hid}`] = null; up[`groups/${g.id}/huntObs/${hid}`] = null; up[`groups/${g.id}/huntPlan/${hid}`] = null; up[`groups/${g.id}/huntRsvp/${hid}`] = null; up[`groups/${g.id}/huntMsg/${hid}`] = null; up[`groups/${g.id}/huntCheck/${hid}`] = null; up[`groups/${g.id}/huntPhone/${hid}`] = null;
  for(const [gu, v] of Object.entries(g.guests || {})) if(v && v.hid === hid){ up[`groups/${g.id}/guests/${gu}`] = null; up[`groups/${g.id}/msgKeys/${gu}`] = null; if((g.gear || {})[gu]) up[`groups/${g.id}/gear/${gu}`] = null; }
  // Koden tas bara bort om den finns kvar och hör till jakten (annars nekas hela skrivningen och jakten blir aldrig städad)
  if(hunt && hunt.code){ try { const c = (await fb.db.ref(`huntCodes/${hunt.code}`).get()).val(); if(c && c.hid === hid && c.gid === g.id) up[`huntCodes/${hunt.code}`] = null; } catch(e){} }
  return fb.db.ref().update(up).then(() => {
    if(auto) toast(`Jakten ”${hunt ? hunt.name : ''}” har passerat sluttiden och är avslutad.` + (na ? ` ${na === 1 ? 'En observation' : na + ' observationer'} sparades till värmekartan.` : ''), 5000);
    else toast('Jakten är avslutad. Gästernas åtkomst är borttagen.' + (na ? ` ${na === 1 ? 'En observation' : na + ' observationer'} sparades till värmekartan.` : ''), 5000);
  }, err => { if(!auto) fail()(err); });
}
/* Knappar i Jakt, Mitt konto och Kalender */
function jaktClick(e){
  const b = e.target.closest('[data-j]'); if(!b || b.tagName === 'SELECT') return;
  const act = b.dataset.j, g = cloud.groups[b.dataset.g], u = b.dataset.u, hid = b.dataset.h;
  if(act === 'go-konto') setTab('konto');
  else if(act === 'pocket') pocketOn();
  else if(act === 'guest-zoom') guestZoom(g);
  else if(act === 'team') openTeam(b.dataset.g);
  else if(act === 'team-up' || act === 'team-down') teamMove(b.dataset.g, act === 'team-up' ? -1 : 1);
  else if(act === 'team-sub'){ nav.sub = b.dataset.s; renderJakt(); $('#pBody').scrollTop = 0; }
  else if(act === 'copy-rules') fetch('database.rules.json', {cache:'no-cache'}).then(r => { if(!r.ok) throw new Error(r.status); return r.text(); })
    .then(t => copyText(t, 'Reglerna är kopierade'), () => toast('Kunde inte hämta reglerna. Kontrollera täckningen.'));   // ligger bredvid index.html
  else if(act === 'cfg-save'){ const cfg = parseCfg($('#fbCfg').value); if(!cfg){ toast('Hittade inte apiKey, databaseURL och projectId i texten.', 5000); return; } lsSet(FBKEY, JSON.stringify(cfg)); cloudInit(); }
  else if(act === 'cfg-reset') confirmClick(b, 'Tryck igen för att byta', () => { try { localStorage.removeItem(FBKEY); } catch(e){} location.reload(); });
  else if(act === 'login-google' && NAT.on) natGoogleLogin();
  else if(act === 'login-google') fb.auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()).catch(err => toast(err && err.code === 'auth/unauthorized-domain' ? 'Webbadressen är inte godkänd i Firebase. Lägg till den under Authentication, Settings, Authorized domains.' : 'Inloggningen avbröts.', 6000));
  else if(act === 'login-guest'){ const n = $('#gName').value.trim(), c = $('#gCode').value.trim(); if(!n || !c){ toast('Fyll i namn och jaktkod.'); return; } lsSet(NAMEKEY, n); cloud.pending = c.toUpperCase(); fb.auth.signInAnonymously().catch(() => toast('Gästinloggning är inte påslagen i Firebase (Anonym).', 6000)); }
  else if(act === 'logout') askLogout();
  else if(act === 'name') askText('Byt namn', 'Namn som syns för andra', myName(), 'Spara', v => { lsSet(NAMEKEY, v); for(const gr of Object.values(cloud.groups)){ if(gr.kind === 'member'){ fb.db.ref(`groups/${gr.id}/members/${myUid()}/name`).set(v).catch(() => {}); for(const [h, r] of Object.entries(gr.huntRsvp || {})) if(r && r[myUid()]) fb.db.ref(`groups/${gr.id}/huntRsvp/${h}/${myUid()}/name`).set(v).catch(() => {}); } else fb.db.ref(`groups/${gr.id}/guests/${myUid()}/name`).set(v).catch(() => {}); msgPublish(gr); } renderJakt(); }, 40);
  else if(act === 'notif' && NAT.on) natNotifPerm();
  else if(act === 'app-update') natUpdateGo();
  else if(act === 'phone-save') phoneSave();
  else if(act === 'mesh-via') meshToggle();
  else if(act === 'mesh-pos') meshSendPos();
  else if(act === 'mesh-to') openMeshTo();
  else if(act === 'mesh-conn') mrConnTap();
  else if(act === 'pos-go') posFocus(u, true);
  else if(act === 'app-check') natUpdateCheck(true).then(u => { if(NAT.app && !u) toast('Appen är uppdaterad.'); });
  else if(act === 'notif'){ try { Notification.requestPermission().then(p => { toast(p === 'granted' ? 'Aviseringar om nödlarm är tillåtna.' : 'Aviseringar är inte tillåtna. Det går att ändra i webbläsarens inställningar.', 5000); renderJakt(); }); } catch(e){} }
  else if(act === 'group-new') askText('Skapa jaktlag', 'Namn på jaktlaget', '', 'Skapa', v => createGroup(v), 60);
  else if(act === 'join') askText('Gå med med kod', 'Inbjudningskod eller jaktkod', '', 'Gå med', v => joinByCode(v), 14);
  else if(act === 'cal') openCal();
  else if(act === 'area-share'){ const sel = $('#teamShareArea'), a = sel && areaById(sel.value); if(!a || !g) return; a.gid = g.id; a.updated = Date.now(); delete a.example; save(); renderAll(); toast(`${a.name} delas nu med ${gname(g)}.`); }
  else if(!g) return;
  else if(act === 'obs-go'){ const o = ((g.huntObs || {})[hid] || {})[b.dataset.o]; if(o){ map.setView([o.lat, o.lng], Math.max(map.getZoom(), 16)); if(!isDesktop()) setSheet('peek'); } }
  else if(act === 'hunt-new') openHuntForm(g);
  else if(act === 'obs-late' || act === 'kill-late') startLateObs(g, act === 'kill-late' ? 'kill' : 'obs');
  else if(act === 'late-undo') lateUndo();
  else if(act === 'kill-del') killDel(g, b.dataset.k, b);
  else if(act === 'kill-edit') killEdit(g, b.dataset.k);
  else if(act === 'hlog') openHuntLog(g.id, hid);
  else if(act === 'hunt-edit') openHuntForm(g, hid);
  else if(act === 'plan') openPlan(g, hid);
  else if(act === 'hunt-info') openHuntInfo(g, hid);
  else if(act === 'check-in') checkSet(g, hid, b.dataset.p, true, true);
  else if(act === 'check-out') checkSet(g, hid, b.dataset.p, false, true);
  else if(act === 'msg-new') openMsgForm(g, hid);
  else if(act === 'msg-reply') openMsgForm(g, hid, u, b.dataset.m);
  else if(act === 'msg-goto') msgGoto(b.dataset.m);
  else if(act === 'chat-send') chatSend(g, hid, b);
  else if(act === 'rsvp') rsvpSet(g, hid, true);
  else if(act === 'rsvp-no') rsvpSet(g, hid, false);
  else if(act === 'cal-go') calGo(g.id, hid);
  else if(act === 'hunt-start'){ const h = g.hunts[hid]; if(h && (h.day || todayISO()) !== todayISO()) confirmClick(b, 'Starta i dag?', () => startHunt(g, hid)); else startHunt(g, hid); }
  else if(act === 'plan-go') gotoPin(b.dataset.p);
  else if(act === 'drive-start') driveStart(g, hid, b.dataset.d);
  else if(act === 'drive-stop') confirmClick(b, 'Bekräfta: bryt såten', () => driveStop(g, hid));
  else if(act === 'drive-call') driveCall(g, hid, b.dataset.m);
  else if(act === 'hunt-link'){ const hunt = g.hunts[hid]; copyText(`${hunt.name}: gå med i jakten med kod ${hunt.code}\n${shareLink('j', hunt.code)}`, 'Länken är kopierad'); }
  else if(act === 'hunt-end') confirmClick(b, 'Bekräfta', () => endHunt(g, hid));
  else if(act === 'guest-del') fb.db.ref(`groups/${g.id}/guests/${u}`).remove().catch(fail());
  else if(act === 'member-del') confirmClick(b, 'Bekräfta', () => {
    // Koden som medlemmen gick med med återkallas också, så att hen inte kan gå med igen med den
    const code = ((g.members || {})[u] || {}).code, up = {}; up[`groups/${g.id}/members/${u}`] = null;
    if(code && (g.inviteList || {})[code]){ up[`invites/${code}`] = null; up[`groups/${g.id}/inviteList/${code}`] = null; }
    fb.db.ref().update(up).then(() => toast(code && (g.inviteList || {})[code] ? 'Medlemmen är borttagen, och koden hen använde är återkallad.' : 'Medlemmen är borttagen')).catch(fail());
  });
  else if(act === 'req-ok'){ const r = (g.requests || {})[u]; if(!r) return; const up = {};
    up[`groups/${g.id}/members/${u}`] = {role:r.role, name:String(r.name || 'Medlem').slice(0, 60), code:r.code, joined:Date.now()}; up[`groups/${g.id}/requests/${u}`] = null;
    fb.db.ref().update(up).then(() => toast(`${r.name || 'Medlemmen'} är godkänd.`)).catch(fail()); }
  else if(act === 'req-no') confirmClick(b, 'Bekräfta', () => { const r = (g.requests || {})[u] || {}; fb.db.ref(`groups/${g.id}/requests/${u}`).remove().then(() => toast(`${r.name || 'Förfrågan'} är nekad.`)).catch(fail()); });
  else if(act === 'req-cancel') pendCancel(b.dataset.g);
  else if(act === 'owner-set') confirmClick(b, 'Tryck igen: du blir vanlig admin', () => { const m = (g.members || {})[u];
    fb.db.ref(`groups/${g.id}/meta/owner`).set(u).then(() => toast(`${(m && m.name) || 'Admin'} äger nu ${gname(g)}.`)).catch(fail()); });
  else if(act === 'inv-del') confirmClick(b, 'Bekräfta', () => inviteRevoke(g, b.dataset.c).then(() => toast('Inbjudan är återkallad. Koden fungerar inte längre.')).catch(fail()));
  else if(act === 'invite') openInvite(g);
  else if(act === 'group-leave') confirmClick(b, 'Tryck igen för att lämna', () => { stopSharing(); fb.db.ref(`groups/${g.id}/members/${myUid()}`).remove().then(() => forgetGroup(g.id)).catch(fail()); });
  // Meddelandenyckeln tas bort först: när gästposten är borta får gästen inte längre skriva i laget
  else if(act === 'guest-leave'){ g.leaving = true; stopSharing(); fb.db.ref(`groups/${g.id}/msgKeys/${myUid()}`).remove().catch(() => {}).then(() => fb.db.ref(`groups/${g.id}/guests/${myUid()}`).remove()).catch(() => {}).then(() => forgetGroup(g.id)); }
  else if(act === 'group-del') confirmClick(b, 'Tryck igen: allt i laget raderas', () => { const codes = {}; for(const hv of Object.values(g.hunts || {})) if(hv && hv.code) codes['huntCodes/' + hv.code] = null;
    (Object.keys(codes).length ? fb.db.ref().update(codes) : Promise.resolve()).catch(() => {}).then(() => fb.db.ref('groups/' + g.id).remove()).then(() => { forgetGroup(g.id); toast('Jaktlaget är borttaget'); }).catch(fail()); });
}
$('#paneJakt').addEventListener('click', jaktClick);
$('#paneKonto').addEventListener('click', jaktClick);
$('#paneJakt').addEventListener('change', e => {
  if(e.target.id === 'statSeason'){ statSeason = +e.target.value; renderJakt(); return; }
  const n = e.target.closest('select[data-j=drive-next]'), ng = n && cloud.groups[n.dataset.g];
  if(n){ if(ng && n.value) driveSetNext(ng, n.dataset.h, n.value); return; }
  const b = e.target.closest('select[data-j=role]'); if(!b) return;
  fb.db.ref(`groups/${b.dataset.g}/members/${b.dataset.u}/role`).set(b.value).then(() => toast('Rättigheten är ändrad')).catch(fail());
});
function openInvite(g){
  openModal(`<h2>Bjud in till ${esc(gname(g))}</h2><label class="field"><span>Rättighet</span><select class="input" id="ivRole">${['editor','viewer','leader'].map(k => `<option value="${esc(k)}">${ROLES[k]} – ${ROLE_HELP[k].toLowerCase()}</option>`).join('')}</select></label>
    <label class="field"><span>Till (valfritt, syns bara för admin)</span><input class="input" id="ivTo" maxlength="40" autocomplete="off" placeholder="Till exempel Kalle"></label>
    <label class="checkline"><input type="checkbox" id="ivOnce" checked><span>Engångskod<br><span class="small muted">Bara en person kan använda koden. Skicka en kod till varje person.</span></span></label>
    <label class="checkline"><input type="checkbox" id="ivApprove" checked><span>Jag godkänner den som går med<br><span class="small muted">Den som använder koden ser ingenting förrän du har godkänt hen under Medlemmar.</span></span></label>
    <p class="note" style="margin-top:6px">Koden gäller i sju dagar. Du kan återkalla den under Medlemmar, och ändra rättigheten efteråt.</p>
    <div class="actions"><button class="btn primary grow" type="button" id="ivOk">Skapa inbjudan</button><button class="btn ghost" type="button" id="ivCancel">Avbryt</button></div>`, m => {
    m.querySelector('#ivCancel').addEventListener('click', closeModal);
    m.querySelector('#ivOk').addEventListener('click', () => {
      const role = m.querySelector('#ivRole').value, c = newCode(10), to = m.querySelector('#ivTo').value.trim().slice(0, 40);
      const once = m.querySelector('#ivOnce').checked, approve = m.querySelector('#ivApprove').checked, expires = Date.now() + 7 * 864e5, up = {};
      up[`invites/${c}`] = {gid:g.id, role, expires, by:myUid(), once, approve, team:gname(g).slice(0, 80)};
      up[`groups/${g.id}/inviteList/${c}`] = Object.assign({role, expires, t:Date.now(), once, approve}, to ? {to} : {});
      fb.db.ref().update(up).then(() => { closeModal();
        copyText(`Gå med i ${gname(g)} i Hayabusa Hunting med kod ${c}${once ? ' (kan bara användas av en person)' : ''}.\nI appen: menyn, Jakt, Gå med med kod.\n${shareLink('l', c)}`, 'Inbjudan är kopierad'); }).catch(fail());
    });
  });
}
