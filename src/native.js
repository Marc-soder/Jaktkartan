/* ---------- Hayabusa Hunting som app på Android (Capacitor) ----------
   Appen är ett tunt skal som öppnar samma sida som webben. Skalet lägger in window.Capacitor, med anrop till
   telefonens egna funktioner (insticksprogram):
   - JaktGps (appens eget, android/.../JaktGpsPlugin.java): positionen även med släckt skärm, via en tjänst i förgrunden
     med en fast avisering. Mäter var 10:e sekund när man rör sig och varje minut när man är incheckad på passet.
     Appar byggda före JaktGps använder BackgroundGeolocation, som mäter varje sekund.
   - CapacitorHttp: positionen skickas med telefonens egen HTTP till Firebase REST. Webbvyn får sämre nät i bakgrunden
     (Android stryper dess anrop efter några minuter), och Firebase tar då inte bort positionen när anslutningen bryts.
   - FirebaseAuthentication: inloggning med Google i telefonens eget system. Google tillåter inte inloggning i webbvyer.
   - LocalNotifications: aviseringar om nödlarm, och en påminnelse när en jakt man deltar i startar.
   - Filesystem och Share: export (säkerhetskopia, GPX, GeoJSON). Webbvyn kan inte ladda ned filer.
   - AppUpdate (appens eget, android/.../AppUpdatePlugin.java): ny version av appen från GitHub Releases.
   I en vanlig webbläsare finns inget window.Capacitor. Då är NAT.on false och inget här används.
   Skalet anropas direkt via Capacitors brygga (nativePromise och nativeCallback), så sidan behöver inga extra filer. */
const NAT = (() => {
  const C = window.Capacitor;
  const on = !!(C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() && typeof C.nativePromise === 'function' && typeof C.nativeCallback === 'function');
  const has = name => on && (C.PluginHeaders || []).some(p => p && p.name === name);
  const call = (plugin, method, opts) => has(plugin) ? C.nativePromise(plugin, method, opts || {}) : Promise.reject(new Error('Appen saknar ' + plugin));
  const listen = (plugin, method, opts, cb) => has(plugin) ? C.nativeCallback(plugin, method, opts || {}, cb) : null;
  return {on, has, call, listen, notif:'unknown', watch:null};
})();

/* Ett heltal 1..2 000 000 000 för en avisering (Android kräver ett heltal som id). */
const natId = s => { let x = 7; for(let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0; return (Math.abs(x) % 2000000000) + 1; };

function natInit(){
  if(!NAT.on) return;
  if(NAT.has('LocalNotifications')){
    NAT.call('LocalNotifications', 'createChannel', {id:'sos', name:'Nödlarm', description:'Nödlarm från jaktlaget', importance:5, visibility:1, vibration:true}).catch(() => {});
    NAT.call('LocalNotifications', 'createChannel', {id:'jakt', name:'Jakten börjar', description:'När en jakt du deltar i startar', importance:4, visibility:1, vibration:true}).catch(() => {});
    NAT.call('LocalNotifications', 'createChannel', {id:'msg', name:'Meddelanden', description:'Meddelanden i jakten', importance:4, visibility:0, vibration:true}).catch(() => {});
    NAT.call('LocalNotifications', 'createChannel', {id:'upd', name:'Ny version av appen', description:'När en ny version av Hayabusa Hunting finns', importance:3, visibility:1, vibration:false}).catch(() => {});
    NAT.call('LocalNotifications', 'checkPermissions').then(r => { NAT.notif = (r && r.display) || 'unknown'; renderJakt(); }).catch(() => {});
  }
  if(NAT.has('AppUpdate')){
    natUpdateCheck();
    document.addEventListener('visibilitychange', () => { if(!document.hidden) natUpdateCheck(); });
    setInterval(() => natUpdateCheck(), NAT_UPD_MS);   // även när appen ligger i bakgrunden under en jakt
    const bar = document.getElementById('appUpdBar');
    if(bar) bar.addEventListener('click', e => { if(e.target.closest('[data-natupd]')) natUpdateGo(); });
  }
}
setTimeout(natInit, 0);

/* Aviseringar: Android 13 och senare frågar användaren. Behövs också för att aviseringen om delad position ska synas. */
function natNotifPerm(quiet){
  if(!NAT.has('LocalNotifications')) return Promise.resolve('denied');
  return NAT.call('LocalNotifications', 'requestPermissions').then(r => {
    NAT.notif = (r && r.display) || 'denied';
    if(!quiet) toast(NAT.notif === 'granted' ? 'Aviseringar är tillåtna.' : 'Aviseringar är inte tillåtna. Det går att ändra under Inställningar, Appar, Hayabusa Hunting.', 5000);
    renderJakt(); return NAT.notif;
  }).catch(() => 'denied');
}
function natNotify(key, title, body, channelId){
  if(!NAT.has('LocalNotifications')) return;
  NAT.call('LocalNotifications', 'schedule', {notifications:[{id:natId(key), title, body, channelId:channelId || 'sos'}]}).catch(() => {});
}

/* ---------- Position i bakgrunden ----------
   JaktGps mäter med ett intervall som sidan väljer (natGpsWant), och GPS:en vilar mellan mätningarna:
   var 10:e sekund när man rör sig, var 20:e när man står still (gpsStill i cloud.js), varje minut när man är incheckad
   på passet, var 30:e sekund i sparläget. Under ett eget nödlarm alltid var 10:e sekund. Intervallet byts med
   setInterval när läget ändras (natGpsMode), och tillbaka till 10 s vid första mätningen som visar att man rör sig.
   Äldre appar har bara BackgroundGeolocation: en position i sekunden, även när man står still (distanceFilter 0),
   och gpsPos glesar ut sändningen. */
const NAT_GPS_MS = 10000, NAT_GPS_STILL_MS = 20000, NAT_GPS_PASS_MS = 60000, NAT_GPS_SAVE_MS = 30000;
function natGpsWant(){
  if(typeof mySos === 'function' && mySos()) return NAT_GPS_MS;
  if(typeof checkedIn === 'function' && checkedIn()) return NAT_GPS_PASS_MS;
  if(typeof powerOn === 'function' && powerOn()) return NAT_GPS_SAVE_MS;
  return typeof gpsStill === 'function' && gpsStill() ? NAT_GPS_STILL_MS : NAT_GPS_MS;
}
function natGpsMode(){
  if(!NAT.gps || NAT.watch == null) return;
  const ms = natGpsWant(); if(ms === NAT.gpsMs) return;
  NAT.gpsMs = ms; diagHit('GPS-intervall byts'); NAT.call('JaktGps', 'setInterval', {interval:ms}).catch(() => {});
}
function natGpsStart(){
  natGpsStop();
  if(NAT.notif !== 'granted') natNotifPerm(true);
  NAT.gps = NAT.has('JaktGps'); NAT.gpsRetry = false;
  if(typeof stillReset === 'function') stillReset();
  const plugin = NAT.gps ? 'JaktGps' : 'BackgroundGeolocation';
  const onLoc = (loc, err) => {
    if(err){
      if(err.code === 'NOT_AUTHORIZED'){
        gpsErr({code:1});
        NAT.call(plugin, 'openSettings').catch(() => {});
      } else if(err.code === 'BACKGROUND'){ NAT.watch = null; NAT.gpsRetry = true; }   // startas igen när appen syns
      else gpsErr({code:2});
      return;
    }
    if(loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number')
      gpsPos({coords:{latitude:loc.latitude, longitude:loc.longitude, accuracy:loc.accuracy || 0}});
  };
  if(NAT.gps){
    NAT.gpsMs = natGpsWant();
    NAT.watch = NAT.listen('JaktGps', 'start', Object.assign({interval:NAT.gpsMs}, natGpsText()), onLoc);
    return;
  }
  const tx = natGpsText(), opts = {backgroundTitle:tx.title, backgroundMessage:tx.text, requestPermissions:true, stale:false, distanceFilter:0};
  NAT.watch = NAT.listen('BackgroundGeolocation', 'addWatcher', opts, onLoc);
}
/* Aviseringen medan GPS-tjänsten är igång: delning under jakten, eller bara inspelning av det egna spåret */
function natGpsText(){
  return cloud.sharing ? {title:'Hayabusa Hunting delar din position', text:'Under jakten. Stoppa delningen i appen.'}
    : {title:'Hayabusa Hunting spelar in ditt spår', text:'Spåret sparas bara i telefonen. Stoppa inspelningen i appen under Inställningar.'};
}
function natGpsStop(){
  NAT.gpsRetry = false;
  if(NAT.watch == null) return;
  if(NAT.gps) NAT.call('JaktGps', 'stop', {id:NAT.watch}).catch(() => {});
  else NAT.call('BackgroundGeolocation', 'removeWatcher', {id:NAT.watch}).catch(() => {});
  NAT.watch = null; NAT.gpsMs = 0;
}
/* Delningen startade medan appen låg i bakgrunden (till exempel när jakten började): Android tillåter inte att
   positionen startas då. Den startas när appen syns igen. */
document.addEventListener('visibilitychange', () => { if(!document.hidden && NAT.gpsRetry && (cloud.sharing || trail.nat)) natGpsStart(); });

/* ---------- Sändning till Firebase REST med telefonens egen HTTP ----------
   ID-token gäller en timme. När sidan syns hämtas den från Firebase-biblioteket. När skärmen är släckt förnyas den
   med telefonens egen HTTP (securetoken.googleapis.com), eftersom webbvyns anrop stryps i bakgrunden.
   API-nyckeln är begränsad till sidans adress, därför skickas Referer med. */
const natTok = {uid:null, t:null, exp:0, rt:null};
const NAT_TOK_MARGIN = 5 * 60000;
function natJwtExp(t){
  try { const p = String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(atob(p + '==='.slice((p.length + 3) % 4))).exp * 1000 || 0; } catch(e){ return 0; }
}
function natSetTok(t, rt){ natTok.t = t; natTok.exp = natJwtExp(t); if(rt) natTok.rt = rt; }
/* Samtidiga sändningar (position och spår) delar på samma förnyelse. */
function natToken(force){
  const u = fb && fb.auth.currentUser; if(!u) return Promise.reject(new Error('Inte inloggad'));
  if(natTok.uid !== u.uid){ natTok.uid = u.uid; natTok.t = null; natTok.exp = 0; natTok.rt = null; natTok.p = null; }
  if(!force && natTok.t && natTok.exp - Date.now() > NAT_TOK_MARGIN) return Promise.resolve(natTok.t);
  if(!natTok.p) natTok.p = natTokenNew(u, force).finally(() => { natTok.p = null; });
  return natTok.p;
}
async function natTokenNew(u, force){
  if(!document.hidden){
    try { const t = await u.getIdToken(!!force); natSetTok(t, u.refreshToken); if(natTok.exp - Date.now() > NAT_TOK_MARGIN) return t; } catch(e){}
  }
  const rt = natTok.rt || u.refreshToken; if(!rt) throw new Error('Ingen förnyelse');
  const r = await NAT.call('CapacitorHttp', 'request', {
    url:'https://securetoken.googleapis.com/v1/token?key=' + encodeURIComponent(cloud.cfg.apiKey), method:'POST',
    headers:{'Content-Type':'application/x-www-form-urlencoded', 'Referer':location.origin + location.pathname},
    data:{grant_type:'refresh_token', refresh_token:rt}});
  const d = r && typeof r.data === 'string' ? JSON.parse(r.data) : (r && r.data) || {};
  if(!r || r.status !== 200 || !d.id_token) throw new Error('Förnyelsen misslyckades (' + (r && r.status) + ')');
  natSetTok(d.id_token, d.refresh_token);
  return natTok.t;
}
async function natRest(method, path, body, retried){
  const t = await natToken(retried);
  const base = String(cloud.cfg.databaseURL || '').replace(/\/+$/, '');
  // PATCH skickas som POST med X-HTTP-Method-Override, som Firebase REST tar emot (Androids HTTP saknar PATCH)
  const headers = {'Content-Type':'application/json'}; if(method === 'PATCH') headers['X-HTTP-Method-Override'] = 'PATCH';
  const ac = await appCheckToken(); if(ac) headers['X-Firebase-AppCheck'] = ac;   // krävs när App Check är påslaget i Firebase
  const r = await NAT.call('CapacitorHttp', 'request', {url:`${base}/${path}.json?auth=${encodeURIComponent(t)}`, method:method === 'PATCH' ? 'POST' : method, headers, data:body});
  if(r && r.status === 401 && !retried) return natRest(method, path, body, true);   // ogiltig token: hämta en ny och försök en gång till
  if(!r || r.status < 200 || r.status >= 300) throw new Error('HTTP ' + (r && r.status));
  return r.data;
}
/* Bara den senaste positionen skickas. Är en sändning på väg väntar nästa, och mellanliggande hoppas över. */
const natQ = {busy:false, next:null};
function natPutPos(path, val){
  natQ.next = Object.assign(natQ.next || {}, {[path]:val});
  if(natQ.busy) return;
  natQ.busy = true;
  (async () => {
    while(natQ.next){
      const batch = natQ.next; natQ.next = null;
      for(const [p, v] of Object.entries(batch)){ try { await natRest('PUT', p, v); } catch(e){} }
    }
    natQ.busy = false;
  })();
}
function natPatchTrail(path, upd){ natRest('PATCH', path, upd).catch(() => {}); }

/* ---------- Export ----------
   Webbvyn i appen sparar inte filer som laddas ned. Filen skrivs i stället i appens cache och öppnas i Androids
   Dela-meny, där man kan spara den (Filer, Drive) eller skicka den. Appar byggda före export (1.4) saknar
   insticksprogrammen och får besked om att installera en nyare version. */
async function natShareFile(name, text){
  if(!NAT.has('Filesystem') || !NAT.has('Share')){
    // Efter exportens eget besked ("sparas som fil"), som annars skulle skriva över det här
    setTimeout(() => toast('Export kräver en nyare version av appen. Installera den senaste från Releases.', 7000), 0);
    return false;
  }
  try {
    const w = await NAT.call('Filesystem', 'writeFile', {path:'export/' + name, data:text, directory:'CACHE', encoding:'utf8', recursive:true});
    await NAT.call('Share', 'share', {title:name, files:[w.uri], dialogTitle:'Spara eller dela ' + name});
    return true;
  } catch(e){
    const m = String((e && (e.message || e.code)) || e || '');
    if(!/cancel/i.test(m)) toast('Filen kunde inte delas. ' + m.slice(0, 120), 7000);
    return false;
  }
}

/* ---------- Ny version av appen ----------
   Appen frågar GitHub efter den senaste releasen (app-1.<nr>, nr = versionCode, se .github/workflows/android.yml),
   högst en gång i timmen. Finns en nyare aviseras den som andra nyheter (natUpdNotify): raden "Ny version av appen"
   överst, en siffra på klockan och vid Mitt konto i menyn, en rad i appen och en avisering i telefonen (en gång per
   version). Uppdatera laddar ned APK-filen och öppnar Androids installerare, som frågar en gång till. Första gången
   måste Hayabusa Hunting få installera appar ("Tillåt från den här källan"). Android installerar bara en uppdatering som är
   signerad med samma nyckel. */
const NAT_UPD_KEY = 'jk.natUpd', NAT_UPD_MS = 3600000, NAT_UPD_SEEN = 'jk.natUpdSeen';
const NAT_RELEASE = 'https://api.github.com/repos/Marc-soder/Jaktkartan/releases/latest';
async function natUpdateCheck(force){
  if(!NAT.has('AppUpdate')) return null;
  try {
    NAT.app = await NAT.call('AppUpdate', 'info');
    let c = {}; try { c = JSON.parse(lsGet(NAT_UPD_KEY) || '{}') || {}; } catch(e){}
    if(force || !c.t || Date.now() - c.t > NAT_UPD_MS){
      const r = await fetch(NAT_RELEASE, {headers:{Accept:'application/vnd.github+json'}, cache:'no-store'});
      if(!r.ok) throw new Error('GitHub svarade ' + r.status);
      const j = await r.json(), m = /^app-1\.(\d+)$/.exec(j.tag_name || ''), a = (j.assets || []).find(x => x && /\.apk$/.test(x.name || ''));
      c = {t:Date.now(), code:m ? +m[1] : 0, name:m ? '1.' + m[1] : '', url:a ? a.browser_download_url : ''};
      lsSet(NAT_UPD_KEY, JSON.stringify(c));
    }
    NAT.upd = c.code > (+NAT.app.versionCode || 0) && c.url ? c : null;
  } catch(e){ if(force) toast('Kunde inte söka efter uppdateringar. ' + String(e && e.message || '').slice(0, 80), 6000); }
  natUpdBar(); natUpdNotify(); renderKonto(); if(typeof msgBell === 'function') msgBell();
  return NAT.upd;
}
/* En gång per version: en rad i appen och en avisering i telefonen. Är appen uppdaterad tas aviseringen bort. */
function natUpdNotify(){
  const seen = +(lsGet(NAT_UPD_SEEN) || 0), u = NAT.upd;
  if(!u){
    if(seen && NAT.app && seen <= (+NAT.app.versionCode || 0)){ NAT.call('LocalNotifications', 'cancel', {notifications:[{id:natId('upd/' + seen)}]}).catch(() => {}); lsSet(NAT_UPD_SEEN, '0'); }
    return;
  }
  if(seen === u.code) return;
  lsSet(NAT_UPD_SEEN, String(u.code));
  natNotify('upd/' + u.code, 'Ny version av Hayabusa Hunting: ' + u.name, 'Öppna appen och tryck Uppdatera.', 'upd');
  if(!document.hidden) toast(`Ny version av appen: ${u.name}. Tryck Uppdatera överst.`, 8000);
}
/* Klockan när bara en ny version väntar: fråga om appen ska uppdateras nu. */
function natUpdAsk(){
  const u = NAT.upd; if(!u) return;
  openModal(`<h2>Ny version av appen</h2><p>Version ${esc(u.name)} finns${NAT.app && NAT.app.versionName ? `. Du har ${esc(NAT.app.versionName)}` : ''}.</p>
    <div class="actions"><button class="btn primary grow" type="button" id="natUpdYes">Uppdatera</button><button class="btn ghost" type="button" id="natUpdLater">Senare</button></div>`, m => {
    m.querySelector('#natUpdLater').addEventListener('click', closeModal);
    m.querySelector('#natUpdYes').addEventListener('click', () => { closeModal(); natUpdateGo(); });
  });
}
function natUpdBar(text){
  const bar = document.getElementById('appUpdBar'); if(!bar) return;
  bar.hidden = !NAT.upd;
  if(!NAT.upd) return;
  bar.innerHTML = text ? esc(text) : `Ny version av appen: ${esc(NAT.upd.name)}. <button type="button" data-natupd>Uppdatera</button>`;
}
async function natUpdateGo(){
  const u = NAT.upd; if(!u || NAT.updBusy) return;
  const info = await NAT.call('AppUpdate', 'info').catch(() => null);
  if(info && !info.canInstall){
    openModal(`<h2>Tillåt uppdateringar</h2><p>Android behöver tillåta att Hayabusa Hunting installerar sina egna uppdateringar. Det görs en gång.</p>
      <ol><li>Tryck <b>Öppna inställningar</b>.</li><li>Slå på <b>Tillåt från den här källan</b>.</li><li>Gå tillbaka till Hayabusa Hunting och tryck <b>Uppdatera</b> igen.</li></ol>
      <div class="actions"><button class="btn primary grow" type="button" id="natUpdSet">Öppna inställningar</button><button class="btn ghost" type="button" id="natUpdNo">Avbryt</button></div>`, m => {
      m.querySelector('#natUpdNo').addEventListener('click', closeModal);
      m.querySelector('#natUpdSet').addEventListener('click', () => { closeModal(); NAT.call('AppUpdate', 'openInstallSettings').catch(() => {}); });
    });
    return;
  }
  NAT.updBusy = true; natUpdBar('Laddar ned uppdateringen …');
  const lid = NAT.listen('AppUpdate', 'addListener', {eventName:'progress'}, d => { if(d && d.percent >= 0 && NAT.updBusy) natUpdBar(`Laddar ned uppdateringen … ${d.percent} %`); });
  try {
    await NAT.call('AppUpdate', 'install', {url:u.url});
    toast('Tryck Uppdatera i Androids ruta. Appen startar om med den nya versionen.', 8000);
  } catch(e){
    const m = String((e && (e.message || e.code)) || e || '');
    toast('Uppdateringen kunde inte laddas ned. ' + m.slice(0, 120), 7000);
  } finally {
    NAT.updBusy = false;
    if(lid) NAT.call('AppUpdate', 'removeListener', {callbackId:lid, eventName:'progress'}).catch(() => {});
    natUpdBar();
  }
}

/* ---------- Inloggning med Google ---------- */
function natGoogleLogin(){
  NAT.call('FirebaseAuthentication', 'signInWithGoogle', {skipNativeAuth:true})
    .then(r => {
      const t = r && r.credential && r.credential.idToken; if(!t) throw new Error('Ingen inloggning från Google');
      return fb.auth.signInWithCredential(firebase.auth.GoogleAuthProvider.credential(t));
    })
    .catch(e => {
      const m = String((e && (e.message || e.code)) || '');
      toast(/cancel|avbr/i.test(m) ? 'Inloggningen avbröts.' : 'Inloggningen med Google misslyckades. ' + m.slice(0, 120), 7000);
    });
}
function natLogout(){
  if(!NAT.on) return;
  NAT.call('FirebaseAuthentication', 'signOut').catch(() => {});
  natRemindersClear();
}

/* ---------- Påminnelse när en jakt man deltar i startar ----------
   Schemaläggs i telefonen, så den kommer även om appen är stängd. Ett tryck öppnar appen, och delningen startar
   som vanligt när jakten pågår. Jakter som startas för hand av jaktledaren har ingen tid och får ingen påminnelse. */
const NAT_REM_KEY = 'jk.natRem';
const natRemGet = () => { try { return JSON.parse(lsGet(NAT_REM_KEY) || '{}') || {}; } catch(e){ return {}; } };
function natReminders(){
  if(!NAT.has('LocalNotifications') || NAT.notif !== 'granted' || !cloud.user) return;
  const now = Date.now(), want = {};
  for(const g of Object.values(cloud.groups)) if(g.kind === 'member' && g.meta) for(const [hid, h] of Object.entries(g.hunts || {})){
    if(h && huntState(h, now) === 'upcoming' && h.starts > now && accepted(g, hid)) want[`${g.id}/${hid}/${h.starts}`] = {at:h.starts, name:h.name || 'Jakt', team:gname(g)};
  }
  const have = natRemGet(), add = Object.keys(want).filter(k => !have[k]);
  // Ta bort påminnelser som har passerat, och sådana för lag som är laddade men där jakten ändrats, avböjts eller tagits bort
  // (ett lag som bara visas från den sparade kopian räknas inte som laddat: där saknas svaren på inbjudningarna)
  const del = Object.keys(have).filter(k => !want[k] && (have[k] <= now || (g => g && g.meta && tcLive(g))(cloud.groups[k.split('/')[0]])));
  if(!add.length && !del.length) return;
  if(del.length) NAT.call('LocalNotifications', 'cancel', {notifications:del.map(k => ({id:natId('rem/' + k)}))}).catch(() => {});
  if(add.length) NAT.call('LocalNotifications', 'schedule', {notifications:add.map(k => ({id:natId('rem/' + k), title:'Jakten börjar: ' + want[k].name,
    body:want[k].team + '. Tryck för att öppna Hayabusa Hunting och dela din position.', channelId:'jakt', schedule:{at:new Date(want[k].at).toISOString(), allowWhileIdle:true}}))}).catch(() => {});
  for(const k of del) delete have[k];
  for(const k of add) have[k] = want[k].at;
  lsSet(NAT_REM_KEY, JSON.stringify(have));
}
function natRemindersClear(){
  const have = Object.keys(natRemGet()); if(!have.length) return;
  NAT.call('LocalNotifications', 'cancel', {notifications:have.map(k => ({id:natId('rem/' + k)}))}).catch(() => {});
  lsSet(NAT_REM_KEY, '{}');
}
