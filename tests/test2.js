// Flera användare mot en låtsas-Firebase där varje läsning och skrivning prövas mot de riktiga reglerna (targaryen).
const { chromium } = require('playwright');
const targaryen = require('targaryen');
const rules = require('../src/rules.js');
const fs = require('fs'), path = require('path'), http = require('http');
const APP = 'http://localhost:8765/jaktkartan.html';
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'));
const SHOTS = path.join(__dirname, 'shots'); fs.mkdirSync(SHOTS, {recursive:true});
const shot = n => path.join(SHOTS, n);
const tile = fs.readFileSync(path.join(__dirname, 'tile_osm.png'));
let data = {}, clock = () => Date.now(); const ghCalls = [];
/* Låtsad väderprognos från Open-Meteo: 24 timmar för den begärda dagen. Vinden vrider 5° i timmen från syd. */
const fcUrls = []; let fcFail = false;
/* Låtsad Overpass för jaktsimulatorn: skog i västra halvan av området, en myr (multipolygon i två delar, med ett hål)
   i nordost och en sjö i skogen. Koordinaterna räknas från simulatorns förvalda plats för Småland. */
const osmUrls = []; let osmFail = false;
function osmBody(){
  const c = {lat:57.0535, lng:14.555}, kx = 111320 * Math.cos(c.lat * Math.PI / 180), ll = (x, y) => ({lat:c.lat + 1500 / 111320 - y / 111320, lon:c.lng - 1500 / kx + x / kx});
  const ring = pts => pts.map(([x, y]) => ll(x, y)), box = (x0, y0, x1, y1) => ring([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]);
  return JSON.stringify({elements:[
    {type:'way', id:1, tags:{landuse:'forest', leaf_type:'needleleaved'}, geometry:box(-200, -200, 1500, 3200)},
    {type:'way', id:2, tags:{natural:'water'}, geometry:box(400, 400, 800, 800)},
    {type:'relation', id:3, tags:{type:'multipolygon', natural:'wetland', wetland:'bog'}, members:[
      {type:'way', role:'outer', geometry:ring([[1800, 300], [2800, 300], [2800, 1300]])},
      {type:'way', role:'outer', geometry:ring([[1800, 300], [1800, 1300], [2800, 1300]])},
      {type:'way', role:'inner', geometry:box(2200, 700, 2400, 900)}]}]});
}
function fcBody(u){
  const day = new URL(u).searchParams.get('start_date'), hs = [...Array(24).keys()];
  return JSON.stringify({hourly:{time:hs.map(h => `${day}T${String(h).padStart(2, '0')}:00`), temperature_2m:hs.map(h => -3 + h * 0.5), precipitation:hs.map(h => h === 12 ? 1.2 : 0),
    precipitation_probability:hs.map(h => h * 3), weather_code:hs.map(h => h < 12 ? 3 : 61), wind_speed_10m:hs.map(h => 2 + h * 0.25), wind_direction_10m:hs.map(h => 180 + h * 5), wind_gusts_10m:hs.map(h => 5 + h * 0.25)}});
}
const subs = []; // {page, id, path, uid, last}
const fails = []; let passes = 0;
const check = (c, msg) => { if(c) passes++; else fails.push(msg); console.log((c ? 'PASS ' : 'FAIL ') + msg); };
const tok = uid => ({uid, token:{firebase:{sign_in_provider:String(uid).startsWith('anon-') ? 'anonymous' : 'google.com'}}});
const dbAs = uid => targaryen.database(rules, data, clock()).as(uid ? tok(uid) : null);
const valAt = p => { let v = data; for(const k of p.split('/').filter(Boolean)){ if(v == null) return null; v = v[k]; } return v === undefined ? null : v; };
const canRead = (uid, p) => dbAs(uid).read('/' + p, clock()).allowed;
// Positioner och spår är krypterade med jaktens nyckel. Appen anmäler varje jaktnyckel den får (window.__hkNote, bara i
// testerna), så att testet kan läsa och skriva dem som appen gör: AES-128-GCM med nyckel härledd ur jaktnyckeln (HKDF).
const nodeCrypto = require('crypto'), KEYS = {};
const posKey = raw => Buffer.from(nodeCrypto.hkdfSync('sha256', raw, Buffer.from('jaktkartan-pos-v1'), Buffer.from('pos'), 16));
const posAad = (gid, hid, u, t, kind, kid) => Buffer.from(`${kind}|${gid}|${hid}|${u}|${t}|${kid}`);
function posDec(gid, hid, u, v, kind){
  const k = KEYS[gid + '/' + hid]; if(!v || typeof v.e !== 'string' || !k || k.kid !== v.k) return null;
  try { const b = Buffer.from(v.e, 'base64'), d = nodeCrypto.createDecipheriv('aes-128-gcm', k.key, b.subarray(0, 12));
    d.setAAD(posAad(gid, hid, u, v.t, kind || 'pos', v.k)); d.setAuthTag(b.subarray(b.length - 16));
    return Object.assign(JSON.parse(Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]).toString()), {t:v.t}); } catch(e){ return null; }
}
function posEnc(gid, hid, u, t, obj, kind){
  const k = KEYS[gid + '/' + hid], iv = nodeCrypto.randomBytes(12), c = nodeCrypto.createCipheriv('aes-128-gcm', k.key, iv);
  c.setAAD(posAad(gid, hid, u, t, kind || 'pos', k.kid));
  return {e:Buffer.concat([iv, c.update(Buffer.from(JSON.stringify(obj))), c.final(), c.getAuthTag()]).toString('base64'), k:k.kid, t};
}
// {uid: krypterad post} -> {uid: {lat, lng, acc, name, t}}, och spår {uid: {punkt: krypterad}} -> {uid: {punkt: {lat, lng, t}}}
const decPos = (gid, hid, m) => Object.fromEntries(Object.entries(m || {}).map(([u, v]) => [u, posDec(gid, hid, u, v, 'pos')]).filter(x => x[1]));
const decTrail = (gid, hid, u, m) => Object.fromEntries(Object.entries(m || {}).filter(([k]) => k !== 'last').map(([k, v]) => [k, posDec(gid, hid, u, v, 'trail')]).filter(x => x[1]));
// Berör skrivningen på sökvägen a lyssnaren på b? (den ena ligger under den andra)
const overlaps = (a, b) => { const x = a.split('/').filter(Boolean), y = b.split('/').filter(Boolean); const n = Math.min(x.length, y.length);
  for(let i = 0; i < n; i++) if(x[i] !== y[i]) return false; return true; };
async function pump(failPage, failPaths){
  for(const s of subs.slice()){
    if(!subs.includes(s)) continue;
    if(!canRead(s.uid, s.path)){ subs.splice(subs.indexOf(s), 1); await s.page.evaluate(id => window.__fbDeny(id), s.id).catch(() => {}); continue; }
    const j = JSON.stringify(valAt(s.path));
    if(j !== s.last || (s.page === failPage && failPaths.some(fp => overlaps(fp, s.path)))){ s.last = j; await s.page.evaluate(([id, v]) => window.__fbEmit(id, v), [s.id, JSON.parse(j)]).catch(() => {}); }
  }
}
const FAKE = `
window.firebase = (function(){
  const who = new URLSearchParams(location.search).get('u');
  let user = null; const cbs = [], subs = {}; let n = 0;
  // Bara när testet ber om det: inloggningen sparas mellan sidladdningar (som i riktiga Firebase), och "utan täckning"
  // svarar databasen aldrig och skrivningar väntar tills __fbOnline() körs (som Firebase gör).
  const ls = k => { try { return localStorage.getItem(k); } catch(e){ return null; } };
  const keep = ls('__fbKeep') === '1'; let offline = ls('__fbOffline') === '1'; const held = [], heldW = [];
  window.__fbHeld = () => heldW.length;
  window.__fbOnline = () => { offline = false; try { localStorage.removeItem('__fbOffline'); } catch(e){}
    held.splice(0).forEach(([id, p]) => { if(subs[id]) window.__fbSub(uid(), id, p); }); heldW.splice(0).forEach(f => f()); };
  const fire = () => { if(keep) try { localStorage.setItem('__fbUser', JSON.stringify(user)); } catch(e){} cbs.forEach(cb => cb(user)); };
  const snap = (v, key) => ({val: () => v, exists: () => v !== null && v !== undefined, key});
  window.__fbEmit = (id, v) => { if(subs[id]) subs[id].cb(snap(v)); };
  window.__fbDeny = id => { if(subs[id]){ const e = subs[id].err; delete subs[id]; if(e) e(new Error('permission_denied')); } };
  const uid = () => user ? user.uid : null;
  window.__popup = 0; window.__od = 0; window.__tokLife = 3600;
  const jwt = u => 'h.' + btoa(JSON.stringify({uid:u, exp:Math.floor(Date.now() / 1000) + window.__tokLife})).replace(/=+$/, '').replace(/[+]/g, '-').replace(/[/]/g, '_') + '.s';
  // Radera mitt konto: ny inloggning (window.__reauthFail = felkod låtsas att den avbryts) och radering av kontot
  const reauth = () => { window.__reauth = (window.__reauth || 0) + 1; const f = window.__reauthFail; return f ? Promise.reject(Object.assign(new Error(f), {code:f})) : Promise.resolve(); };
  const mkUser = o => Object.assign({refreshToken:'rt-' + o.uid, getIdToken(){ return Promise.resolve(jwt(o.uid)); },
    reauthenticateWithPopup: reauth, reauthenticateWithCredential: c => c && c.idToken === 'google-' + who ? reauth() : Promise.reject(new Error('auth/invalid-credential')),
    delete(){ window.__deleted = (window.__deleted || 0) + 1; user = null; fire(); return Promise.resolve(); }}, o);
  const google = () => { user = mkUser({uid:who, displayName:who[0].toUpperCase() + who.slice(1) + ' Test', email:who + '@example.se', isAnonymous:false}); fire(); return Promise.resolve(); };
  const auth = { get currentUser(){ return user; }, onAuthStateChanged(cb){ cbs.push(cb); setTimeout(() => cb(user), 0); },
    signInWithPopup(){ window.__popup++; return google(); },
    signInWithCredential(c){ return c && c.idToken === 'google-' + who ? google() : Promise.reject(new Error('auth/invalid-credential')); },
    signInAnonymously(){ user = {uid:'anon-' + who, displayName:null, isAnonymous:true, delete(){ window.__deleted = (window.__deleted || 0) + 1; user = null; fire(); return Promise.resolve(); }}; fire(); return Promise.resolve(); },
    signOut(){ user = null; fire(); return Promise.resolve(); } };
  if(keep){ try { const k = JSON.parse(ls('__fbUser') || 'null'); if(k) user = k.isAnonymous ? k : mkUser(k); } catch(e){} }
  const authFn = () => auth; authFn.GoogleAuthProvider = function(){}; authFn.GoogleAuthProvider.credential = t => ({idToken:t});
  const wr0 = (kind, p, v) => window.__fbWrite(uid(), kind, p, v === undefined ? null : v).then(ok => { if(!ok) throw new Error('PERMISSION_DENIED'); });
  const wr = (kind, p, v) => offline ? new Promise((res, rej) => heldW.push(() => wr0(kind, p, v).then(res, rej))) : wr0(kind, p, v);
  const ref = p => { p = String(p || '').replace(/^\\/+|\\/+$/g, ''); const ids = [];
    return { on(ev, cb, err){ const id = ++n; subs[id] = {cb, err}; ids.push(id); if(offline) held.push([id, p]); else window.__fbSub(uid(), id, p); },
      off(){ ids.forEach(id => { delete subs[id]; window.__fbUnsub(id); }); },
      set: v => wr('set', p, v), update: v => wr('update', p, v), remove: () => wr('set', p, null),
      push: v => { const k = 'k' + Date.now().toString(36) + (++n); return wr('set', p + '/' + k, v).then(() => ({key:k})); },
      get: () => (offline ? new Promise(() => {}) : window.__fbGet(uid(), p)).then(r => { if(!r.ok) throw new Error('PERMISSION_DENIED'); return snap(r.val); }),
      onDisconnect: () => ({remove: () => { window.__od++; return Promise.resolve(); }}) }; };
  const db = {ref}; const dbFn = () => db;
  const apps = [];
  // App Check: aktiveras bara när appen har en nyckel (window.JK_APPCHECK i testet). getToken styrs av window.__acMode:
  // 'ok' = ny token (en JWT som gäller window.__acTtl sekunder, 3600 om inget anges), 'hang' = svarar aldrig,
  // 'fail' = som Firebase när förnyelsen misslyckas: en ogiltig token med error.
  const acJwt = o => 'h.' + btoa(JSON.stringify(o)).replace(/=+$/, '') + '.ac';
  const appCheck = () => ({activate(p, auto){ window.__appCheck = {key:p && p.key, kind:p && p.kind, auto}; }, getToken(){
    const m = window.__acMode || 'ok';
    if(m === 'hang') return new Promise(() => {});
    if(m === 'fail') return Promise.resolve({token:'eyJlcnJvciI6IlVOS05PV05fRVJST1IifQ==', error:new Error('AppCheck: fetch failed')});
    window.__acCalls = (window.__acCalls || 0) + 1;
    // Som Firebase: samma token tills den har mindre än 5 minuter kvar, sedan en ny
    const c = window.__acCur;
    if(!c || c.exp * 1000 - Date.now() < 300000){ window.__acN = (window.__acN || 0) + 1; const exp = Math.floor(Date.now() / 1000) + (window.__acTtl || 3600); window.__acCur = {exp, t:acJwt({exp, n:window.__acN})}; }
    return Promise.resolve({token:window.__acCur.t}); }});
  appCheck.ReCaptchaV3Provider = function(key){ this.key = key; this.kind = 'v3'; };
  appCheck.ReCaptchaEnterpriseProvider = function(key){ this.key = key; this.kind = 'enterprise'; };
  return {apps, initializeApp(){ apps.push(1); }, auth: authFn, database: dbFn, appCheck};
})();`;
const NATIVE = `
window.__nat = {calls:[], cbs:{}, lis:{}, http:[], perm:'prompt', n:0, wake:0, ver:4, canInstall:false};
try { Object.defineProperty(navigator, 'wakeLock', {configurable:true, value:{request(){ window.__nat.wake++; return Promise.resolve({release(){}}); }}}); } catch(e){}
window.Capacitor = {
  isNativePlatform: () => true, getPlatform: () => 'android',
  PluginHeaders: ['JaktGps', 'BackgroundGeolocation', 'CapacitorHttp', 'FirebaseAuthentication', 'LocalNotifications', 'Filesystem', 'Share', 'AppUpdate'].map(name => ({name, methods:[]})),
  nativeCallback(plugin, method, opts, cb){ const id = String(++window.__nat.n); window.__nat.calls.push({plugin, method, opts, id});
    if(method === 'addListener') window.__nat.lis[id] = {plugin, ev:opts.eventName, cb}; else window.__nat.cbs[id] = cb; return id; },
  nativePromise(plugin, method, opts){
    const N = window.__nat; N.calls.push({plugin, method, opts});
    if(plugin === 'CapacitorHttp'){ N.http.push(opts); return window.__natHttp(opts); }
    if(plugin === 'FirebaseAuthentication' && method === 'signInWithGoogle') return Promise.resolve({credential:{idToken:'google-' + new URLSearchParams(location.search).get('u')}});
    if(plugin === 'LocalNotifications' && method === 'requestPermissions'){ N.perm = 'granted'; return Promise.resolve({display:'granted'}); }
    if(plugin === 'LocalNotifications' && method === 'checkPermissions') return Promise.resolve({display:N.perm});
    if((plugin === 'BackgroundGeolocation' && method === 'removeWatcher') || (plugin === 'JaktGps' && method === 'stop')) delete N.cbs[opts.id];
    if(plugin === 'AppUpdate' && method === 'info') return Promise.resolve({versionCode:N.ver, versionName:'1.' + N.ver, canInstall:N.canInstall});
    if(plugin === 'AppUpdate' && method === 'openInstallSettings'){ N.canInstall = true; return Promise.resolve({}); }
    if(plugin === 'AppUpdate' && method === 'removeListener'){ delete N.lis[opts.callbackId]; return Promise.resolve({}); }
    if(plugin === 'AppUpdate' && method === 'install') return new Promise(res => { N.installBar = []; [40, 100].forEach((p, i) => setTimeout(() => {
      Object.values(N.lis).filter(l => l.plugin === 'AppUpdate' && l.ev === 'progress').forEach(l => l.cb({percent:p})); N.installBar.push(document.getElementById('appUpdBar').textContent);
      if(p === 100) res({}); }, 60 * (i + 1))); });
    if(plugin === 'Filesystem' && method === 'writeFile') return Promise.resolve({uri:'file:///data/user/0/app/cache/' + opts.path});
    return Promise.resolve({});
  }
};
window.__natEmit = (lat, lng, acc) => Object.values(window.__nat.cbs).forEach(cb => cb({latitude:lat, longitude:lng, accuracy:acc, time:Date.now()}));
window.__natErr = code => { const cbs = window.__nat.cbs; window.__nat.cbs = {}; Object.values(cbs).forEach(cb => cb(null, {code, message:'Permission denied.'})); };`;
async function mkPage(browser, who, hash, opts){
  opts = Object.assign({}, opts || {}); const native = opts.native, appCheck = opts.appCheck, folds = opts.folds, ask4g = opts.ask4g; delete opts.native; delete opts.appCheck; delete opts.folds; delete opts.ask4g;
  const ctx = await browser.newContext(Object.assign({viewport:{width:1280, height:900}, geolocation:{latitude:58.72, longitude:14.61, accuracy:12}, permissions:['geolocation', 'accelerometer', 'gyroscope', 'magnetometer']}, opts || {}));
  await ctx.route('**/*', r => { const u = r.request().url();
    if(u.includes('firebase-app-compat')) return r.fulfill({status:200, contentType:'text/javascript', body:FAKE});
    if(/\/firebase\/[0-9.]+\/firebase-|gstatic\.com\/firebasejs/.test(u)) return r.fulfill({status:200, contentType:'text/javascript', body:''});
    if(u.startsWith('https://api.github.com/')){ ghCalls.push({native:!!native, url:u}); return r.fulfill({status:200, contentType:'application/json', headers:{'Access-Control-Allow-Origin':'*'},
      body:JSON.stringify({tag_name:'app-1.6', assets:[{name:'Hayabusa-Hunting-1.6.apk', browser_download_url:'https://github.com/Marc-soder/Jaktkartan/releases/download/app-1.6/Hayabusa-Hunting-1.6.apk'}]})}); }
    if(u.includes('api.open-meteo.com') && u.includes('hourly=')){ fcUrls.push(u); return fcFail ? r.fulfill({status:500, body:''}) : r.fulfill({status:200, contentType:'application/json', headers:{'Access-Control-Allow-Origin':'*'}, body:fcBody(u)}); }
    if(u.includes('api.open-meteo.com')) return r.fulfill({status:200, contentType:'application/json', headers:{'Access-Control-Allow-Origin':'*'}, body:JSON.stringify({current:{wind_speed_10m:3, wind_direction_10m:270, wind_gusts_10m:5}})});
    if(u.startsWith('file:') || u.includes('localhost:8765')) return r.continue();
    if(/overpass-api\.de|overpass\.kumi\.systems|overpass\.private\.coffee/.test(u)){ osmUrls.push(u); return osmFail === true || (osmFail === 'first' && osmUrls.length === 1) ? r.fulfill({status:504, body:''}) : r.fulfill({status:200, contentType:'application/json', headers:{'Access-Control-Allow-Origin':'*'}, body:osmBody()}); }
    if(u.includes('fonts.')) return r.abort();
    return r.fulfill({status:200, contentType:'image/png', body:tile}); });
  if(native) await ctx.addInitScript(NATIVE);
  await ctx.addInitScript(() => { window.__jkIntroSeen = true; });   // introduktionen är redan visad (se tests/offline.py)
  // Frågan om positionen får delas via mobilnätet är redan besvarad med ja, utom när testet vill se frågan (ask4g)
  if(!ask4g) await ctx.addInitScript(() => { try { if(localStorage.getItem('jk.share4g') === null) localStorage.setItem('jk.share4g', 'yes'); } catch(e){} });
  // App Check: av i testerna (tom nyckel), utom 'baked' = appens inbyggda nyckel, eller en egen testnyckel
  if(appCheck !== 'baked') await ctx.addInitScript(k => { window.JK_APPCHECK = k; }, appCheck || '');
  // Allt som sidans Content-Security-Policy stoppar samlas här (ska vara tomt)
  await ctx.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
  await ctx.addInitScript(() => { try { if(!localStorage.getItem('faltkartan.fb')) localStorage.setItem('faltkartan.fb', JSON.stringify({apiKey:'k', databaseURL:'https://x.firebasedatabase.app', projectId:'x'})); } catch(e){} });
  const page = await ctx.newPage(); page.errs = [];
  page.on('pageerror', e => page.errs.push(String(e)));
  await page.exposeFunction('__hkNote', (id, hex, kid) => { KEYS[id] = {kid, key:posKey(Buffer.from(hex, 'hex'))}; });
  await page.exposeFunction('__fbSub', async (uid, id, p) => { if(!canRead(uid, p)){ await page.evaluate(i => window.__fbDeny(i), id).catch(() => {}); return; } const j = JSON.stringify(valAt(p)); subs.push({page, id, path:p, uid, last:j}); await page.evaluate(([i, v]) => window.__fbEmit(i, v), [id, JSON.parse(j)]).catch(() => {}); });
  await page.exposeFunction('__fbUnsub', id => { const i = subs.findIndex(s => s.page === page && s.id === id); if(i >= 0) subs.splice(i, 1); });
  // Appens HTTP: Firebase REST (PUT och POST med ?auth=<ID-token>) och förnyelse av ID-token (securetoken.googleapis.com)
  if(native) await page.exposeFunction('__natHttp', async o => {
    const u = new URL(o.url);
    if(u.hostname === 'securetoken.googleapis.com'){
      const rt = o.data && o.data.refresh_token, uid = String(rt || '').replace(/^rt-/, '');
      if(o.method !== 'POST' || !u.searchParams.get('key') || !rt || !(o.headers || {}).Referer) return {status:400, data:{}};
      const p = Buffer.from(JSON.stringify({uid, exp:Math.floor(Date.now() / 1000) + 3600})).toString('base64url');
      return {status:200, data:{id_token:'h.' + p + '.s', refresh_token:rt, expires_in:'3600'}};
    }
    if(!u.hostname.endsWith('.firebasedatabase.app') || !u.pathname.endsWith('.json')) return {status:404, data:null};
    let tok; try { tok = JSON.parse(Buffer.from(String(u.searchParams.get('auth')).split('.')[1], 'base64url').toString()); } catch(e){ return {status:401, data:{error:'Unauthorized'}}; }
    if(!tok.uid || tok.exp * 1000 < Date.now()) return {status:401, data:{error:'Auth token is expired'}};
    let p = decodeURIComponent(u.pathname.slice(1, -5)), key = null;
    const patch = o.method === 'POST' && (o.headers || {})['X-HTTP-Method-Override'] === 'PATCH';
    if(o.method === 'POST' && !patch){ key = 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); p += '/' + key; }
    else if(o.method !== 'PUT' && !patch) return {status:405, data:null};
    const r = patch ? dbAs(tok.uid).update('/' + p, o.data, clock()) : dbAs(tok.uid).write('/' + p, o.data, undefined, clock());
    if(!r.allowed) return {status:401, data:{error:'Permission denied'}};
    data = r.newDatabase.snapshot('/').val() || {}; await pump();
    return {status:200, data:key ? {name:key} : o.data};
  });
  await page.exposeFunction('__fbGet', (uid, p) => canRead(uid, p) ? {ok:true, val:valAt(p)} : {ok:false});
  await page.exposeFunction('__fbWrite', async (uid, kind, p, v) => {
    const d = dbAs(uid), r = kind === 'set' ? d.write('/' + p, v, undefined, clock()) : d.update('/' + p, v, clock());
    if(r.allowed){ data = r.newDatabase.snapshot('/').val() || {}; await pump(); return true; }
    // Nekad skrivning: som i Firebase får bara de lyssnare som berörs värdet från servern igen (det skrivna togs tillbaka).
    // Förut skickades allt sidan lyssnar på, och med många lyssnare tog det flera sekunder innan skrivningen nekades.
    page.denied = (page.denied || 0) + 1;
    const ps = kind === 'set' || !v || typeof v !== 'object' ? [p] : Object.keys(v).map(k => p ? p + '/' + k : k);
    await pump(page, ps); return false; });
  await page.goto(APP + '?u=' + who + (hash || '')); await page.waitForTimeout(700);
  // Jaktkortets fällbara delar är öppna i testerna, utom på sidor som prövar dem (opts.folds). Sparas som om användaren valt det.
  if(!folds) await page.evaluate(() => { __fk.hcOpen['*'] = true; localStorage.setItem('jk.hc', JSON.stringify(__fk.hcOpen)); });
  return page;
}
const W = (p, ms) => p.waitForTimeout(ms || 350);
// Stänger öppna rutor. Kopieringen kan öppna en ruta en stund efteråt (när urklipp inte är tillåtet),
// så vänta tills ingen ruta har varit öppen på 0,6 s.
const closeModals = async P => { for(let i = 0, calm = 0; i < 40 && calm < 3; i++){ if(await P.locator('.modal-back').first().isVisible()){ calm = 0; await P.keyboard.press('Escape'); } else calm++; await W(P, 200); } };
/* Väntar tills villkoret är sant (eller tiden gått ut) i stället för en fast väntetid. Svarar true om villkoret uppfylldes. */
const waitFor = async (cond, ms = 5000, step = 100) => { const end = Date.now() + ms;
  for(;;){ if(await cond()) return true; if(Date.now() >= end) return false; await new Promise(r => setTimeout(r, step)); } };
const st = p => p.evaluate(() => __fk.state());
const gids = () => Object.keys(data.groups || {});
/* Sidomenyn: öppna menyn och välj en sida. Jaktlagets vy: öppna laget och en flik (jakt, plan, omr, med). */
const go = async (P, tab) => { await P.click('#btnMenu'); await W(P, 80); await P.click('#tab-' + tab); await W(P, 200); };
const team = async (P, sub, g) => { await P.evaluate(([x, t]) => __fk.openTeam(x, t), [g || gids()[0], sub || 'jakt']); await W(P, 250); };

async function inviteRevokeAll(){
  for(const c of Object.keys(data.invites || {})) if(data.invites[c].usedBy !== 'bob'){ delete data.invites[c]; for(const g of Object.values(data.groups || {})) if(g.inviteList) delete g.inviteList[c]; }
  await pump();
}
(async () => {
  const server = http.createServer((q, r) => { r.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}); r.end(HTML); });
  await new Promise(ok => server.listen(8765, ok));
  const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined});
  // ---- Alice skapar lag och delar ett område ----
  const A = await mkPage(browser, 'alice');
  await go(A, 'jakt');
  check(await A.isVisible('[data-j="go-konto"]') && (await A.innerText('#pTitle')) === 'Jakt', 'utloggad: Jakt hänvisar till inloggning under Mitt konto');
  await A.click('[data-j="go-konto"]'); await W(A, 200);
  check(await A.isVisible('[data-j="login-google"]') && (await A.innerText('#pTitle')) === 'Mitt konto', 'utloggad: inloggningsknapp visas under Mitt konto');
  data.profiles = {alice:{phone:'070-999 88 77', share:false}};   // nummer sparat i molnet av en äldre version
  await A.click('[data-j="login-google"]'); await W(A);
  check(data.owner === 'alice', 'första inloggade (Alice) blev ägare');
  check(!(data.profiles || {}).alice && JSON.parse(await A.evaluate(() => localStorage.getItem('jk.phone.alice')) || '{}').phone === '070-999 88 77', 'ett gammalt nummer i molnet flyttas till enheten och raderas i molnet');
  check((await A.innerText('#paneKonto')).includes('Byt namn') && (await A.innerText('#paneKonto')).includes('Logga ut') && (await A.innerText('#paneKonto')).toLowerCase().includes('mina dokument') && await A.isVisible('#docsOpenBtn'), 'Mitt konto har Byt namn, Logga ut och Mina dokument');
  await go(A, 'jakt'); await A.click('[data-j="group-new"]'); await A.fill('#atVal', 'Älglaget'); await A.click('#atForm button[type=submit]'); await W(A, 500);
  const gid = gids()[0];
  check(gid && data.groups[gid].members.alice.role === 'admin' && data.userGroups.alice[gid] === 'member', 'Alice skapade jaktlag och är admin');
  check((await A.innerText('#paneJakt')).toLowerCase().includes('älglaget') && await A.locator(`#paneJakt .team-row[data-g="${gid}"]`).count() === 1, 'laget visas som en rad under Jakt');
  await A.click('#btnMenu'); await W(A, 150);
  check(await A.isVisible('#drawer') && await A.locator(`#drTeams [data-team="${gid}"]`).count() === 1 && (await A.innerText('#drawer')).includes('Älglaget'), 'sidomenyn visar jaktlaget under Jakt');
  check((await A.locator('#drawer .dr-item').allInnerTexts()).join() === 'Mitt konto,Kalender,Jakt,Vilt,Sök och filter,Data,Svampkartan,Inställningar,Introduktion,Jaktsimulator', `menyns ordning (Alice är appens ägare och ser Jaktsimulator): ${(await A.locator('#drawer .dr-item').allInnerTexts()).join()}`);
  await A.click(`#drTeams [data-team="${gid}"]`); await W(A, 300);
  check(!(await A.isVisible('#drawer')) && (await A.innerText('#pTitle')) === 'Älglaget' && await A.isVisible('#subTabs') && (await A.locator('#subTabs .stab').allInnerTexts()).join() === 'JAKT,PLANERA,OMRÅDEN,MEDLEMMAR,STATISTIK', 'jaktlaget öppnas nerifrån med flikarna Jakt, Planera, Områden, Medlemmar och Statistik');
  await A.click('#sub-med'); await W(A, 200);
  check((await A.innerText('#paneJakt')).toLowerCase().includes('medlemmar och rättigheter') && await A.locator('#paneJakt [data-j="invite"]').count() === 1, 'fliken Medlemmar visar medlemmarna och Bjud in');
  await A.click('#pBack'); await W(A, 200);
  check((await A.innerText('#pTitle')) === 'Jakt' && await A.locator('#paneJakt .team-row').count() === 1 && !(await A.isVisible('#subTabs')), 'tillbaka-pilen går till listan med jaktlag');
  await go(A, 'filter'); await A.locator('#paneFilter [data-act="area-edit"]').first().click(); await W(A, 200);
  check(await A.isVisible('#paneArea #afForm') && (await A.innerText('#pTitle')).startsWith('Exempel') && (await A.innerText('#paneArea')).toLowerCase().includes('nålar i området') && (await A.innerText('#paneArea')).toLowerCase().includes('typer som syns'), 'pennan vid ett område öppnar områdets vy nerifrån, med nålar och typer');
  await A.selectOption('#afShare', gid); await A.click('#afForm button[type=submit]'); await W(A, 500);
  const aid = Object.keys(data.groups[gid].areas || {})[0];
  check(aid && Object.keys(data.groups[gid].pins[aid]).length === 5, 'delat område laddades upp med 5 nålar');
  check(Object.keys(data.groups[gid].types || {}).length === 5, 'de 5 typer som nålarna använder följde med');
  check((await st(A)).pins.length === 8 && await A.locator('.pin-icon').count() === 8, 'Alice ser fortfarande 8 nålar, inga dubbletter');
  for(let i = subs.length - 1; i >= 0; i--) if(subs[i].page === A) subs.splice(i, 1);
  await A.reload(); await W(A, 700); await go(A, 'konto'); await A.click('[data-j="login-google"]'); await W(A, 600);
  const sa = await st(A);
  check(sa.pins.length === 8 && sa.areas.filter(a => a.gid === gid).length === 1 && sa.areas.length === 2, 'efter omladdning: delat område hämtas från molnet utan dubbletter');
  await A.evaluate(a => { const ar = __fk.state().areas.find(x => x.id === a); ar.border = '58.72000,14.60000;58.73000,14.61000;58.72000,14.62000'; ar.updated = Date.now(); document.querySelector('#btnZoomIn').click(); }, aid); await W(A, 600);
  check(data.groups[gid].areas[aid].border === '58.72000,14.60000;58.73000,14.61000;58.72000,14.62000', 'gränsen för delat område sparas i laget');
  await A.evaluate(a => { const ar = __fk.state().areas.find(x => x.id === a); ar.lines = {'l-1': {k:'path', p:'58.72100,14.60500;58.72500,14.61000', n:'Stigen till tornet'}}; ar.updated = Date.now(); document.querySelector('#btnZoomIn').click(); }, aid); await W(A, 600);
  check(((data.groups[gid].areas[aid].lines || {})['l-1'] || {}).n === 'Stigen till tornet', 'egen stig i delat område sparas i laget');
  await A.evaluate(a => { const ar = __fk.state().areas.find(x => x.id === a); delete ar.lines['l-1']; ar.lines['l-2'] = {k:'road', p:'58.72000,14.60000;58.72300,14.60800'}; ar.updated = Date.now(); document.querySelector('#btnZoomOut').click(); }, aid); await W(A, 600);
  check(JSON.stringify(Object.keys(data.groups[gid].areas[aid].lines || {})) === '["l-2"]', 'ändrade vägar i delat område synkas (borttagen stig försvinner)');
  await A.evaluate(a => { const ar = __fk.state().areas.find(x => x.id === a); ar.texts = {'x-1': {t:'Gamla tallen', lat:58.7225, lng:14.6075, s:24, c:'#1d4ed8', o:0.7}}; ar.updated = Date.now(); document.querySelector('#btnZoomIn').click(); }, aid); await W(A, 600);
  const tx1 = (data.groups[gid].areas[aid].texts || {})['x-1'] || {}, tx1s = JSON.stringify(Object.keys(tx1).sort().map(k => [k, tx1[k]]));
  check(tx1s === JSON.stringify([['c', '#1d4ed8'], ['lat', 58.7225], ['lng', 14.6075], ['o', 0.7], ['s', 24], ['t', 'Gamla tallen']]), `text på kartan i delat område sparas i laget, med storlek, färg och synlighet (${tx1s})`);
  await A.click('#btnZoomOut'); await W(A, 400);   // samma zoom som förut för resten av testet
  // ---- Inbjudan ----
  await team(A, 'omr');
  check((await A.innerText('#paneJakt')).includes('Exempel: Jaktmarken') && await A.locator(`#paneJakt [data-act="area-edit"][data-id="${aid}"]`).count() === 1, 'fliken Områden visar lagets delade område');
  await A.click(`#paneJakt [data-act="area-edit"][data-id="${aid}"]`); await W(A, 300);
  check(await A.isVisible('#paneArea') && (await A.innerText('#paneArea')).toLowerCase().includes('vägar, stigar och bäckar') && await A.isVisible('#afLine'), 'Ändra öppnar områdets vy, där man ritar gräns, väg, stig och bäck');
  await A.click('#pBack'); await W(A, 300);
  check((await A.innerText('#pTitle')) === 'Älglaget' && await A.isVisible('#sub-omr') && (await A.getAttribute('#sub-omr', 'aria-selected')) === 'true', 'tillbaka från området går till jaktlagets flik Områden');
  await team(A, 'med'); await A.click('[data-j="invite"]'); await A.selectOption('#ivRole', 'editor');
  check(await A.isChecked('#ivOnce') && await A.isChecked('#ivApprove'), 'en ny inbjudan är från början en engångskod som admin godkänner');
  await A.fill('#ivTo', 'Bob'); await A.click('#ivOk'); await W(A, 400);
  await A.keyboard.press('Escape');
  const inv = Object.keys(data.invites || {})[0];
  check(inv && inv.length === 10 && data.invites[inv].role === 'editor' && data.invites[inv].once === true && data.invites[inv].approve === true && data.invites[inv].team === 'Älglaget'
    && data.groups[gid].inviteList[inv].to === 'Bob', 'inbjudan skapad med roll Medlem, engångskod, godkännande och mottagare');
  // ---- Bob går med via länk: förfrågan som Alice godkänner ----
  const B = await mkPage(browser, 'bob', '#l-' + inv);
  check(await B.isVisible('#paneKonto [data-j="login-google"]') && (await B.innerText('#paneKonto')).includes(inv), 'Bob: länken öppnar Mitt konto med koden');
  await B.click('[data-j="login-google"]'); await W(B, 800);
  const rq = () => ((data.groups[gid].requests || {}).bob);
  check(rq() && rq().role === 'editor' && rq().team === 'Älglaget' && !data.groups[gid].members.bob && data.userGroups.bob[gid] === 'pending' && data.invites[inv].usedBy === 'bob', 'Bob: koden ger en förfrågan, inte medlemskap, och engångskoden är använd');
  await go(B, 'jakt');
  check((await B.innerText('#paneJakt')).toLowerCase().includes('väntar på godkännande') && (await B.innerText('#paneJakt')).includes('Älglaget') && !(await st(B)).areas.some(a => a.gid), 'Bob ser att han väntar på godkännande, men inget av lagets innehåll');
  await W(A, 300); await team(A, 'med');
  const medA = (await A.innerText('#paneJakt')).toLowerCase();
  check(medA.includes('vill gå med (1)') && medA.includes('bob test') && medA.includes('kod till bob') && medA.includes('använd av bob test') && medA.includes('engångskod'), 'Alice ser förfrågan och att Bobs engångskod är använd');
  // Någon som fått koden vidareskickad kommer inte in
  const E = await mkPage(browser, 'eve', '#l-' + inv);
  await E.click('[data-j="login-google"]'); await W(E, 800);
  check((await E.innerText('#toast')).includes('har redan använts') && !(data.groups[gid].requests || {}).eve && !(data.userGroups.eve || {})[gid], 'en vidareskickad engångskod fungerar inte för någon annan');
  await A.click('[data-j="req-ok"][data-u="bob"]'); await W(A, 400); await W(B, 800);
  check(data.groups[gid].members.bob && data.groups[gid].members.bob.role === 'editor' && !rq() && data.userGroups.bob[gid] === 'member', 'Alice godkänner: Bob blev medlem med rätt roll');
  check((await B.innerText('#toast')).includes('godkänd') && !(await B.innerText('#paneJakt')).toLowerCase().includes('väntar på godkännande'), 'Bob får besked om att han är godkänd');
  // Kod som flera kan använda, utan godkännande: återkallas när en medlem som använt den tas bort
  await A.click('[data-j="invite"]'); await A.selectOption('#ivRole', 'viewer'); await A.uncheck('#ivOnce'); await A.uncheck('#ivApprove'); await A.click('#ivOk'); await W(A, 400); await closeModals(A);
  const inv2 = Object.keys(data.invites).find(c => c !== inv);
  await E.evaluate(c => __fk.joinByCode(c), inv2); await W(E, 600);
  check(data.groups[gid].members.eve && data.groups[gid].members.eve.role === 'viewer' && !data.invites[inv2].usedBy, 'en kod för flera utan godkännande ger medlemskap direkt, som förut');
  await team(A, 'med'); await A.click('[data-j="member-del"][data-u="eve"]'); await A.click('[data-j="member-del"][data-u="eve"]'); await W(A, 600);
  check(!data.groups[gid].members.eve && !data.invites[inv2] && !data.groups[gid].inviteList[inv2], 'tar admin bort en medlem återkallas koden hen gick med med');
  await W(E, 600); await E.evaluate(c => __fk.joinByCode(c), inv2); await W(E, 500);
  check(!data.groups[gid].members.eve && (await E.innerText('#toast')).includes('hittades inte'), 'den borttagna kan inte gå med igen med samma kod');
  // Återkalla en inbjudan, och neka en förfrågan
  { const n = Object.keys(data.invites || {}).length;   // vänta tills inbjudan är sparad (rutan stängs och koden kopieras då)
    await A.click('[data-j="invite"]'); await A.click('#ivOk'); await waitFor(() => Object.keys(data.invites || {}).length > n, 4000); await W(A, 400); await closeModals(A); }
  const inv3 = Object.keys(data.invites).find(c => c !== inv);
  await team(A, 'med'); await A.click(`[data-j="inv-del"][data-c="${inv3}"]`); await A.click(`[data-j="inv-del"][data-c="${inv3}"]`); await W(A, 500);
  await E.evaluate(c => __fk.joinByCode(c), inv3); await W(E, 500);
  check(!data.invites[inv3] && !data.groups[gid].inviteList[inv3] && (await E.innerText('#toast')).includes('hittades inte'), 'en återkallad inbjudan fungerar inte');
  { const n = Object.keys(data.invites || {}).length;   // vänta tills inbjudan är sparad, stäng sedan rutan
    await A.click('[data-j="invite"]'); await A.click('#ivOk'); await waitFor(() => Object.keys(data.invites || {}).length > n, 4000); await W(A, 400); await closeModals(A); }
  const inv4 = Object.keys(data.invites).find(c => c !== inv);
  await E.evaluate(c => __fk.joinByCode(c), inv4); await W(E, 600);
  check((data.groups[gid].requests || {}).eve && data.userGroups.eve[gid] === 'pending', 'Eve skickar en förfrågan med en ny kod');
  await team(A, 'med'); await A.click('[data-j="req-no"][data-u="eve"]'); await A.click('[data-j="req-no"][data-u="eve"]'); await W(A, 500); await W(E, 800);
  check(!(data.groups[gid].requests || {}).eve && !data.groups[gid].members.eve && !(data.userGroups.eve || {})[gid] && (await E.innerText('#toast')).includes('godkändes inte'), 'Alice nekar: Eve kommer inte in och får besked');
  const errE = E.errs.slice(); for(let i = subs.length - 1; i >= 0; i--) if(subs[i].page === E) subs.splice(i, 1); await E.context().close();
  check(!errE.length, `Eve: inga JS-fel ${errE.slice(0, 2)}`);
  await inviteRevokeAll();
  let sb = await st(B);
  check((sb.areas.find(a => a.id === aid) || {}).border === data.groups[gid].areas[aid].border && await B.evaluate(() => { let n = 0; __fk.map.eachLayer(l => { if(l instanceof L.Polygon && l.options.className !== 'wind-sector') n++; }); return n; }) === 2, 'Bob ser lagets gräns på kartan');
  check((((sb.areas.find(a => a.id === aid) || {}).lines || {})['l-2'] || {}).k === 'road' && await B.evaluate(() => { let n = 0; __fk.map.eachLayer(l => { if(l instanceof L.Polyline && !(l instanceof L.Polygon) && l.options.color === '#8a4b12') n++; }); return n; }) === 1, 'Bob ser lagets egna väg på kartan');
  check(await B.evaluate(() => { const e = document.querySelector('.map-text.user-text span'); return e && e.textContent === 'Gamla tallen' && getComputedStyle(e).fontSize === '24px' && getComputedStyle(e).opacity === '0.7'; }), 'Bob ser lagets text på kartan i samma storlek och synlighet');
  check(sb.pins.length === 13 && sb.areas.length === 3, `Bob ser sina 8 egna + 5 delade nålar (${sb.pins.length}) och 3 områden`);
  // Bob lägger till en nål i det delade området
  await B.evaluate(a => __fk.openPinForm({lat:58.73, lng:14.6, areaId:a}), aid); await W(B, 200);
  await B.fill('#pfName', 'Bobs pass'); await B.click('#pinForm button[type=submit]'); await W(B, 500);
  check(Object.values(data.groups[gid].pins[aid]).some(p => p.name === 'Bobs pass' && p.by === 'bob'), 'Bobs nya nål sparades i laget');
  check((await st(A)).pins.some(p => p.name === 'Bobs pass'), 'Alice ser Bobs nål direkt');
  check(await A.locator('.pin-icon').count() === 9, 'Alice har 9 nålar på kartan');
  // En ny nål i jaktmarken hamnar i lagets område av sig själv (förut valdes senaste området, först Utan område, och nålen blev privat)
  { const c = await B.evaluate(a => { const r = __fk.parseBorder(__fk.state().areas.find(x => x.id === a).border); return [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length]; }, aid);
    await B.evaluate(() => __fk.setLastArea(null));   // som första gången: inget senast använt område
    await B.evaluate(c => __fk.openPinForm({lat:c[0], lng:c[1]}), c); await W(B, 300);
    check(await B.inputValue('#pfArea') === aid && !(await B.isVisible('#pfPriv')), `en ny nål inom lagets område får det området av sig själv, även första gången (${await B.inputValue('#pfArea')})`);
    await B.selectOption('#pfArea', ''); await W(B, 100);
    check(await B.isVisible('#pfPriv') && (await B.innerText('#pfPriv')).includes('bara du ser den'), 'väljer man Utan område varnar formuläret att nålen blir privat');
    await B.click('#pfCancel'); await W(B, 150);
    // Svampnålar delas aldrig av sig själva: samma punkt i jaktmarken, men typen Kantarell
    await B.evaluate(c => __fk.openPinForm({lat:c[0], lng:c[1], typeId:'t-kantarell'}), c); await W(B, 300);
    const a1 = await B.inputValue('#pfArea'), sh1 = await B.isVisible('#pfShare'), pv1 = await B.isVisible('#pfPriv');
    await B.selectOption('#pfType', 't-pass'); await W(B, 100);
    const a2 = await B.inputValue('#pfArea');
    await B.selectOption('#pfType', 't-kantarell'); await W(B, 100);
    const a3 = await B.inputValue('#pfArea');
    check(a1 !== aid && !sh1 && !pv1 && a2 === aid && a3 !== aid, `en svampnål i jaktmarken blir privat, och området följer med när typen byts (${a1 || 'utan'} → ${a2} → ${a3 || 'utan'})`);
    await B.selectOption('#pfArea', aid); await W(B, 100);
    check(await B.isVisible('#pfShare') && (await B.innerText('#pfShare')).includes('delas med jaktlaget'), 'väljer man själv lagets område för en svampnål varnar formuläret att den delas');
    await B.selectOption('#pfType', 't-pass'); await W(B, 100);
    check(await B.inputValue('#pfArea') === aid && !(await B.isVisible('#pfShare')), 'har man valt område själv ändras det inte när typen byts');
    await B.click('#pfCancel'); await W(B, 150);
    await B.evaluate(a => __fk.setLastArea(a), aid); }
  // Alice ändrar en nål, Bob ser det
  const pid = Object.keys(data.groups[gid].pins[aid]).find(k => data.groups[gid].pins[aid][k].name === 'Jaktstugan');
  await A.evaluate(id => __fk.openPinForm({id}), pid); await W(A, 200); await A.fill('#pfName', 'Jaktstugan (ny)'); await A.click('#pinForm button[type=submit]'); await W(A, 500);
  check((await st(B)).pins.some(p => p.name === 'Jaktstugan (ny)'), 'Bob ser Alices namnändring');
  // ---- Rättigheter ----
  await team(A, 'med');
  await A.selectOption('select[data-j="role"][data-u="bob"]', 'viewer'); await W(A, 500);
  check(data.groups[gid].members.bob.role === 'viewer', 'Alice ändrade Bob till Läsare');
  const row = await A.evaluate(() => { const sel = document.querySelector('select[data-j="role"][data-u="bob"]'), r = sel.closest('.frow'), n = r.querySelector('.fname'), t = r.querySelector('.iconbtn');
    return {name:n.getBoundingClientRect().width, text:n.textContent, sel:sel.getBoundingClientRect().width, row:r.getBoundingClientRect().width, trash:t.getBoundingClientRect().right, right:r.getBoundingClientRect().right}; });
  check(row.name > 60 && row.text.includes('Bob') && row.sel < row.row / 2 && row.trash <= row.right + 1, `medlemmens namn syns bredvid rättighetsmenyn, och papperskorgen ryms (${JSON.stringify(row)})`);
  await B.evaluate(id => __fk.openPinForm({id}), pid); await W(B, 200);
  check(!(await B.isVisible('#pinForm')), 'Läsare kan inte öppna redigering av delad nål');
  const before = JSON.stringify(data.groups[gid].pins);
  await B.evaluate(id => { const s = __fk.state(); s.pins.find(p => p.id === id).name = 'HACK'; s.pins = s.pins.filter(p => p.name !== 'Bobs pass'); document.querySelector('#btnZoomIn').click(); }, pid); await W(B, 600);
  check(JSON.stringify(data.groups[gid].pins) === before, 'Läsarens ändringar når inte molnet');
  const d0 = B.denied || 0;
  const r1 = await B.evaluate(g => firebase.database().ref('groups/' + g + '/members/bob/role').set('admin').then(() => 'ok', () => 'denied'), gid);
  const r2 = await B.evaluate(g => firebase.database().ref('groups/' + g + '/pins/x/y').set({lat:1, lng:1, typeId:'t'}).then(() => 'ok', () => 'denied'), gid);
  const r3 = await B.evaluate(g => firebase.database().ref('invites/ABCDEFGHJK').set({gid:g, role:'leader', expires:Date.now() + 1e6}).then(() => 'ok', () => 'denied'), gid);
  check(r1 === 'denied' && r2 === 'denied' && r3 === 'denied', 'Läsare nekas: höja egen roll, skriva nål, skapa inbjudan');
  await A.selectOption('select[data-j="role"][data-u="bob"]', 'leader'); await W(A, 500);
  await team(B, 'plan'); const bNew = await B.locator('#paneJakt [data-j="hunt-new"]').count(); await team(B, 'med');
  check(bNew === 1 && await B.locator('#paneJakt [data-j="invite"]').count() === 0, 'Jaktledare får knappen Ny jakt men inte Bjud in');
  // ---- Ingen jakt: inga positioner ----
  await team(A, 'jakt');
  check(await A.locator('#shareToggle').isDisabled() && (await A.innerText('#posCount')).includes('bara delas och ses medan en jakt pågår'), 'utan pågående jakt går det inte att dela position');
  const noHunt = await A.evaluate(g => firebase.database().ref('groups/' + g + '/huntPos/xx/alice').set({e:'A'.repeat(60), k:'0123456789abcdef', t:1}).then(() => 'ok', () => 'denied'), gid);
  check(noHunt === 'denied', 'utan pågående jakt nekas skrivning av position direkt mot databasen');
  // ---- Jakt med gäståtkomst ----
  await go(A, 'filter'); await A.locator('#paneFilter [data-act="area-edit"]').first().click(); await W(A, 200);
  await A.selectOption('#afShare', gid); await A.click('#afForm button[type=submit]'); await W(A, 500);
  const aid2 = Object.keys(data.groups[gid].areas).find(k => k !== aid);
  check(aid2 && Object.keys(data.groups[gid].pins[aid2]).length === 3, 'andra området (svamp) delat med 3 nålar');
  await team(B, 'plan'); await B.click('[data-j="hunt-new"]'); await W(B, 200);
  await B.selectOption('#hfLan', 'Södermanland'); await W(B, 100);
  const viltTxt = await B.innerText('#hfVilt');
  await B.check('#hfVilt [data-vilt="radjur"]'); await B.check('#hfVilt [data-vilt="vildsvin"]');
  await B.uncheck(`[data-area="${aid2}"]`);
  check(await B.isVisible('#hfOk') && (await B.innerText('#hfPlan')) === 'Skapa och planera', 'formuläret har både Skapa jakt och Skapa och planera');
  await B.click('#hfPlan'); await W(B, 600);
  await waitFor(async () => await B.isVisible('#planBody'), 4000);   // efter att jakten är sparad (och nyckeln skapad)
  check(await B.isVisible('#planBody') && (await B.innerText('#planBody')).includes('3 – Kalhygget') && (await B.innerText('#planBody')).includes('Rita såt'), 'Skapa och planera öppnar planeringen direkt för den nya jakten');
  await B.click('#plClose'); await W(B, 200);
  const hid = Object.keys(data.groups[gid].hunts || {})[0], hunt = hid && data.groups[gid].hunts[hid];
  check(hunt && hunt.species.radjur && hunt.species.vildsvin && hunt.areas[aid] === true && !hunt.areas[aid2] && data.huntCodes[hunt.code].hid === hid, 'Bob (jaktledare) skapade jakt med vilt, ett område och jaktkod');
  check(hunt.expires > Date.now() && new Date(hunt.expires).getHours() === 23, 'jakten gäller till kl. 23.59 i dag');
  check(Number.isInteger(hunt.n) && hunt.n >= 1 && hunt.n <= 65535, `jakten får ett nummer för halsbandens paket (hunt_id ${hunt.n})`);
  { const ns = await B.evaluate(g => { const G = __fk.cloud.groups[g], out = new Set(); for(let i = 0; i < 200; i++) out.add(__fk.huntNo(G)); return [...out]; }, gid);
    check(ns.every(n => Number.isInteger(n) && n >= 1 && n <= 65535 && n !== hunt.n), 'ett nytt jaktnummer är aldrig ett som laget redan använder'); }
  check(hunt.manual === true && hunt.starts === hunt.expires - 1000, 'jakten är planerad och startas för hand som standard');
  await W(A, 300);
  await go(A, 'jakt');
  { const at = await A.innerText('#paneJakt'); check(at.includes('Du har en inbjudan att svara på') && at.includes('Startas av jaktledaren'), 'Alice ser den planerade jakten som en inbjudan under Jakt'); }
  await team(A, 'plan');
  check((await A.innerText('#paneJakt')).toUpperCase().includes('PLANERAD'), 'jaktlagets flik Planera visar den planerade jakten');
  check(await A.evaluate(([g, h]) => firebase.database().ref('groups/' + g + '/huntPos/' + h + '/alice').set({e:'A'.repeat(60), k:'0123456789abcdef', t:Date.now()}).then(() => 'ok', () => 'denied'), [gid, hid]) === 'denied', 'positioner kan inte delas innan jakten har startat');
  check(await B.locator(`[data-j="hunt-start"][data-h="${hid}"]`).count() === 1 && await A.locator(`[data-j="hunt-start"]`).count() === 1, 'jaktledare och admin har knappen Starta jakten');
  await B.click(`[data-j="hunt-start"][data-h="${hid}"]`); await W(B, 600);
  await team(B, 'jakt');
  { const h = data.groups[gid].hunts[hid]; check(!h.manual && h.starts <= Date.now() && Date.now() - h.starts < 60000 && h.expires === hunt.expires && (await B.innerText('#paneJakt')).toUpperCase().includes('PÅGÅR'), 'jaktledaren startar jakten: den pågår nu under fliken Jakt, med samma sluttid'); }
  await team(A, 'jakt');
  check((await A.innerText('#paneJakt')).includes(hunt.code) && await A.isVisible('#shareToggle'), 'Alice ser jakten, koden och Dela min position under fliken Jakt');
  // ---- Carl: gäst utan konto ----
  const C = await mkPage(browser, 'carl', '#j-' + hunt.code);
  await C.fill('#gName', 'Carl Gäst'); await C.click('[data-j="login-guest"]'); await W(C, 900);
  await waitFor(async () => await C.evaluate(g => !!(__fk.cloud.groups[g] && __fk.cloud.groups[g].meta), gids()[0]), 5000);   // jaktlaget har kommit fram
  await team(C, 'jakt');
  check(data.groups[gid].guests && data.groups[gid].guests['anon-carl'] && data.groups[gid].guests['anon-carl'].expires === hunt.expires, 'Carl gick med som gäst, åtkomsten slutar när jakten slutar');
  // Gästens områden och nålar hämtas efter att gästposten finns: vänta på dem (högst 5 s) i stället för en fast tid
  await waitFor(async () => (await st(C)).pins.filter(p => p.areaId === aid).length >= 6, 5000);
  let sc = await st(C);
  const cShared = sc.pins.filter(p => p.areaId === aid).length, cOther = sc.pins.filter(p => p.areaId === aid2).length;
  if(cShared !== 6) console.log('DBG carl', JSON.stringify({denied:C.denied || 0, errs:C.errs, areas:sc.areas.map(a => a.id), subs:subs.filter(x => x.page === C).map(x => x.path)}));
  check(cShared === 6 && cOther === 0, `gästen ser jaktens område (${cShared} nålar) men inte det andra delade området (${cOther})`);
  check((sc.areas.find(a => a.id === aid) || {}).border === data.groups[gid].areas[aid].border, 'gästen ser gränsen för jaktens område');
  // Jaktkortet ritas när jakten har kommit fram, oberoende av nålarna ovan: vänta på det (högst 5 s)
  await waitFor(async () => (await C.innerText('#paneJakt')).includes('Vildsvin'), 5000);
  const txtC = await C.innerText('#paneJakt');
  if(!(txtC.includes('Rådjur') && txtC.includes('Vildsvin') && !txtC.includes(hunt.code) && !txtC.includes('Medlemmar'))) console.log('DBG txtC', JSON.stringify(txtC), hunt.code, JSON.stringify(C.errs));
  check(txtC.includes('Rådjur') && txtC.includes('Vildsvin') && !txtC.includes(hunt.code) && !txtC.includes('Medlemmar'), 'gästen ser jaktbart vilt men inte kod eller medlemslista');
  const g1 = await C.evaluate(([g, a]) => Promise.all(['members', 'hunts', 'guests', 'pins/' + a, 'pins', 'areas'].map(p => firebase.database().ref('groups/' + g + '/' + p).get().then(() => 'ok', () => 'denied'))), [gid, aid2]);
  check(g1.every(x => x === 'denied'), 'gästen nekas läsa medlemmar, alla jakter, andra gäster och övriga områden');
  const g2 = await C.evaluate(([g, a]) => firebase.database().ref('groups/' + g + '/pins/' + a + '/zz').set({lat:1, lng:1, typeId:'t'}).then(() => 'ok', () => 'denied'), [gid, aid]);
  check(g2 === 'denied', 'gästen kan inte skriva nålar');
  // ---- Jaktplan ----
  await B.evaluate(([g, a]) => firebase.database().ref('groups/' + g + '/pins/' + a + '/pass1').set({name:'Pass 1 – bäcken', note:'', typeId:'t-pass', lat:58.7228, lng:14.6045, created:1, updated:1, by:'bob'}), [gid, aid]); await W(B, 500);
  const passIds = Object.entries(data.groups[gid].pins[aid]).filter(([, p]) => p.typeId === 't-pass').map(([k]) => k);
  const plan2 = () => ((data.groups[gid].huntPlan || {})[hid] || {});
  await team(B, 'jakt'); await team(C, 'jakt');
  check(await B.locator('[data-j="plan"]').count() === 1 && await A.locator('[data-j="plan"]').count() === 1 && await C.locator('[data-j="plan"]').count() === 0, 'jaktledare och admin kan planera jakten, gästen kan inte');
  await B.click('[data-j="plan"]'); await W(B, 300);
  // Jakttorn är också platser för en skytt: de finns i planen och kan få en skytt, i listan och på kartan
  { const towers = Object.entries(data.groups[gid].pins[aid]).filter(([, p]) => p.typeId === 't-torn').map(([k, p]) => ({id:k, name:p.name}));
    const body = await B.innerText('#planBody'), st = k => ((plan2().stands || {})[k] || {});
    check(towers.length === 2 && await B.locator('#planBody select[data-pl="who"]').count() === passIds.length + towers.length && towers.every(t => body.includes(t.name)) && body.toUpperCase().includes('PASS OCH JAKTTORN'),
      `planen listar jaktens pass och jakttorn (${towers.map(t => t.name)})`);
    await B.selectOption(`select[data-pl="who"][data-p="${towers[0].id}"]`, 'u:alice'); await W(B, 500);
    check(st(towers[0].id).uid === 'alice', 'en skytt kan placeras i ett jakttorn från listan');
    await B.click('#planBody [data-pl="pmap"]'); await W(B, 500);
    await B.click(`.pm-icon[title^="${towers[1].name}:"]`); await W(B, 200); await B.click('.modal [data-pm="u:alice"]'); await W(B, 500);
    check(st(towers[1].id).uid === 'alice' && !st(towers[0].id).uid && (await B.innerText('#planMapBar')).includes('av 4 pass'), 'och på kartan, där hon flyttas från det andra tornet');
    // Rensa, och gör om tornen till vanliga nålar: resten av planeringstesterna räknar med jaktens två pass
    await B.evaluate(([g, h, ts]) => firebase.database().ref(`groups/${g}/huntPlan/${h}`).remove(), [gid, hid, towers.map(t => t.id)]);
    await B.evaluate(([g, a, ts]) => Promise.all(ts.map(t => firebase.database().ref(`groups/${g}/pins/${a}/${t}/typeId`).set('t-kamera'))), [gid, aid, towers.map(t => t.id)]); await W(B, 600);
    await B.click('#pmDone'); await W(B, 400); }
  check(await B.locator('#planBody select[data-pl="who"]').count() === passIds.length && passIds.length === 2, `planen listar jaktens ${passIds.length} pass`);
  const pA = passIds.find(k => k === 'pass1'), pB = passIds.find(k => k !== 'pass1');
  const opts = await B.locator(`select[data-pl="who"][data-p="${pA}"] option`).allInnerTexts();
  check(opts.some(o => o.includes('Carl Gäst (gäst)')) && opts.some(o => o.includes('Alice')) && opts.includes('Annat namn …'), `man kan välja medlemmar, jaktens gäster eller skriva ett namn: ${opts.join(' | ')}`);
  await B.selectOption(`select[data-pl="who"][data-p="${pA}"]`, 'u:anon-carl'); await W(B, 400);
  const plan = () => ((data.groups[gid].huntPlan || {})[hid] || {});
  check((plan().stands || {})[pA] && plan().stands[pA].who === 'Carl Gäst' && plan().stands[pA].uid === 'anon-carl', 'Carl tilldelas Pass 1');
  await B.selectOption(`select[data-pl="who"][data-p="${pB}"]`, '__name'); await W(B, 100);
  await B.fill('#planBody input[data-pl="who-name"]', 'Kalle utan app'); await B.press('#planBody input[data-pl="who-name"]', 'Tab'); await W(B, 400);
  check(plan().stands[pB] && plan().stands[pB].who === 'Kalle utan app' && !plan().stands[pB].uid, 'ett pass kan få ett eget namn för någon utan appen');
  // Placera skyttar på kartan: tryck på ett pass och välj vem som står där
  { const pn = k => data.groups[gid].pins[aid][k].name, icon = k => `.pm-icon[title^="${pn(k)}:"]`, st = k => (plan().stands || {})[k] || {};
    // Ett ledigt pass ser ut som en vanlig nål: ingen ring och ingen etikett, bara en osynlig tryckyta
    const isFree = k => B.evaluate(sel => { const e = document.querySelector(sel); return !!e && e.classList.contains('free') && !e.querySelector('.pm-ring') && !e.querySelector('.pm-lbl') && e.getBoundingClientRect().width >= 40; }, icon(k));
    const pick = async (k, sel) => { await B.click(icon(k)); await W(B, 200); await B.click(`.modal ${sel}`); await W(B, 500); };
    await B.click('#planBody [data-pl="pmap"]'); await W(B, 500);
    const bar = await B.innerText('#planMapBar');
    check(!(await B.isVisible('#planBody')) && await B.isVisible('#planMapBar') && bar.includes('2 av 2 pass') && await B.locator('.pm-icon').count() === 2 && (await B.innerText(icon(pA))).includes('Carl Gäst') && (await B.innerText(icon(pB))).includes('Kalle utan app'),
      `Placera skyttar på kartan visar kartan med jaktens pass och vem som står där (${bar.split('\n')[1]})`);
    await B.screenshot({path:shot('b_placera_karta.png')});
    await B.click(icon(pB)); await W(B, 200);
    await B.screenshot({path:shot('b_placera_valj.png')});
    const list = await B.innerText('.modal');
    check(list.includes(pn(pB)) && list.includes('Alice Test') && list.includes('Carl Gäst (gäst)') && list.includes('står på ' + pn(pA)) && list.includes('Ingen (ledigt)'), 'ett tryck på ett pass visar deltagarna och var de redan står');
    await B.click('.modal [data-pm="u:alice"]');
    await waitFor(async () => st(pB).uid === 'alice' && (await B.innerText(icon(pB))).includes('Alice Test'), 3000);
    check(st(pB).who === 'Alice Test' && st(pB).uid === 'alice' && (await B.innerText(icon(pB))).includes('Alice Test') && (await B.innerText('#toast')).includes('Alice Test står på'), 'Alice placeras på passet från kartan');
    await pick(pA, '[data-pm="u:alice"]');
    await waitFor(async () => st(pA).uid === 'alice' && !st(pB).uid && await isFree(pB), 3000);
    check(st(pA).uid === 'alice' && !st(pB).who && !st(pB).uid && await isFree(pB) && (await B.innerText('#planMapBar')).includes('1 av 2 pass'), 'placeras samma person på ett annat pass flyttas hen, och det gamla passet blir ledigt');
    await pick(pA, '[data-pm=""]');
    await waitFor(async () => !st(pA).uid && await isFree(pA), 3000);
    check(!st(pA).who && !st(pA).uid && await isFree(pA) && await isFree(pB) && (await B.innerText('#planMapBar')).includes('0 av 2 pass'), 'Ingen gör passet ledigt, och ett ledigt pass ser ut som en vanlig nål');
    await pick(pA, '[data-pm="u:anon-carl"]');
    await waitFor(async () => st(pA).uid === 'anon-carl', 3000);
    await B.click(icon(pB)); await W(B, 200); await B.fill('#pmName', 'Kalle utan app'); await B.click('#pmForm button');
    await waitFor(async () => st(pB).who === 'Kalle utan app', 3000);
    check(st(pA).uid === 'anon-carl' && st(pB).who === 'Kalle utan app' && !st(pB).uid, 'Carl och ett eget namn placeras från kartan');
    // Den gröna ringen ligger runt nålens huvud, även när nålarna har en annan stil eller storlek (Kartlager → Nålarnas utseende)
    const pmOff = k => B.evaluate(([k, sel]) => { let m = null; __fk.map.eachLayer(l => { if(l.pinId === k) m = l; });
      const c = __fk.map.getContainer().getBoundingClientRect(), pt = __fk.map.latLngToContainerPoint(m.getLatLng()), r = document.querySelector(sel).getBoundingClientRect();
      return [r.left + r.width / 2 - c.left - pt.x, r.top + r.height / 2 - c.top - pt.y]; }, [k, icon(k)]);
    const near = (o, y) => Math.abs(o[0]) <= 1 && Math.abs(o[1] - y) <= 1;
    const o1 = await pmOff(pA); await B.evaluate(() => __fk.setPinLook({style:'ring', size:1.4})); await W(B, 200);
    const o2 = await pmOff(pA); await B.evaluate(() => __fk.setPinLook({style:'fill', size:1})); await W(B, 200);
    check(near(o1, -24.5) && near(o2, 0) && await B.locator('.pm-icon').count() === 2, `ringen runt ett upptaget pass följer nålens stil (fylld ${o1}, ring ${o2})`);
    await B.click('#pmDone'); await W(B, 300);
    check(!(await B.isVisible('#planMapBar')) && await B.locator('.pm-icon').count() === 0 && await B.isVisible('#planBody'), 'Klar går tillbaka till planeringen'); }
  await B.click(`[data-pl="dirs"][data-p="${pA}"]`); await W(B, 200);
  check(await B.locator('.rose .rose-w').count() === 16, 'kompassrosen har 16 riktningar');
  // Passgrannen visas i sin riktning, med avstånd, och om riktningen mot den är spärrad
  const nbI = await B.evaluate(([g, h, a]) => { const x = __fk.passNeighbors(__fk.cloud.groups[g], h, __fk.pinById(a))[0]; return x && {name:x.p.name, id:x.p.id, m:x.d, deg:Math.round(x.b), i:x.i, who:x.who}; }, [gid, hid, pA]);
  const nbP = data.groups[gid].pins[aid][pB], nbM = await B.evaluate(([a, b]) => { const m = __fk.distM(a, b), x = __fk.bearingDeg(a, b), D = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSV', 'SV', 'VSV', 'V', 'VNV', 'NV', 'NNV']; return {m, d:__fk.fmtDist(m), deg:Math.round(x), dir:D[Math.round(x / 22.5) % 16]}; }, [data.groups[gid].pins[aid][pA], nbP]);
  Object.assign(nbI, {d:nbM.d, dir:nbM.dir});
  let nbT = await B.innerText('#roseNb');
  check(nbI.id === pB && Math.abs(nbI.m - nbM.m) < 1 && Math.abs(nbI.deg - nbM.deg) <= 1 && nbI.m <= 1500 && nbT.includes(nbP.name) && nbT.includes('(Kalle utan app)') && nbT.includes(`${nbI.d} mot ${nbI.dir} (${nbI.deg}°)`) && nbT.includes('inte spärrad') && await B.locator('.rose-nb.open').count() === 1 && (await B.textContent('.rose-nb .d')) === nbI.d, `passgrannen visas med namn, vem som står där, avstånd och riktning: ${nbT}`);
  await B.click(`.rose-w[data-i="${nbI.i}"]`); nbT = await B.innerText('#roseNb');
  check(nbT.includes('Riktningen är spärrad') && await B.locator('.rose-nb.open').count() === 0 && await B.locator('.rose-nb').count() === 1, 'när riktningen mot grannen spärras syns det direkt');
  await B.click(`.rose-w[data-i="${nbI.i}"]`);
  for(const i of [15, 0, 1]) await B.click(`.rose-w[data-i="${i}"]`);
  check((await B.innerText('#roseTxt')).includes('NNV, N, NNO'), `valda riktningar visas: ${await B.innerText('#roseTxt')}`);
  await B.screenshot({path:shot('b_rose.png')});
  await B.click('#roseOk'); await W(B, 400);
  check(plan().stands[pA].no === (1 | 2 | 32768) && await B.isVisible('#planBody'), `förbjudna riktningar sparas (${plan().stands[pA].no}) och planen öppnas igen`);
  check(JSON.stringify(await B.evaluate(n => __fk.maskRuns(n), plan().stands[pA].no)) === '[[15,3]]', 'riktningarna över norr ritas som en sammanhängande sektor');
  // såt
  await B.click('[data-pl="drive-draw"]'); await W(B, 300);
  check(await B.isVisible('#drawbar') && !(await B.isVisible('#planBody')), 'Rita såt: ritläget öppnas');
  await B.evaluate(() => [[58.7240, 14.6000], [58.7245, 14.6150], [58.7200, 14.6150], [58.7195, 14.6010]].forEach(p => __fk.map.fire('click', {latlng:L.latLng(p[0], p[1])}))); await W(B, 200);
  await B.click('#drawOk'); await W(B, 500);
  const drives = () => Object.values(plan().drives || {});
  check(drives().length === 1 && drives()[0].name === 'Såt 1' && drives()[0].ring.split(';').length === 4 && await B.isVisible('#planBody'), 'såten sparas med namn och fyra hörn, och planen öppnas igen');
  await B.fill('#planBody input[data-pl="dname"]', 'Mossen'); await B.press('#planBody input[data-pl="dname"]', 'Tab'); await W(B, 400);
  check(drives()[0].name === 'Mossen', 'såten kan byta namn');
  // väg för hundförare
  await B.click('[data-pl="route-draw"][data-k="hund"]'); await W(B, 300);
  await B.evaluate(() => [[58.7238, 14.6020], [58.7215, 14.6080], [58.7205, 14.6140]].forEach(p => __fk.map.fire('click', {latlng:L.latLng(p[0], p[1])}))); await W(B, 200);
  await B.click('#drawOk'); await W(B, 500);
  const rid = Object.keys(plan().routes || {})[0];
  check(rid && plan().routes[rid].kind === 'hund' && plan().routes[rid].pts.split(';').length === 3, 'hundförarens väg sparas');
  await B.selectOption(`select[data-pl="rwho"][data-r="${rid}"]`, 'u:alice'); await W(B, 400);
  check(plan().routes[rid].uid === 'alice' && plan().routes[rid].pts.split(';').length === 3, 'Alice blir hundförare, vägen ligger kvar');
  await B.click('[data-pl="route-draw"][data-k="drev"]'); await W(B, 300);
  await B.evaluate(() => [[58.7242, 14.6140], [58.7198, 14.6145]].forEach(p => __fk.map.fire('click', {latlng:L.latLng(p[0], p[1])}))); await W(B, 200);
  await B.click('#drawCancel'); await W(B, 300);
  check(Object.keys(plan().routes).length === 1 && await B.isVisible('#planBody'), 'Avbryt sparar ingen väg och går tillbaka till planen');
  await B.screenshot({path:shot('b_plan.png')});
  await B.click('#plClose'); await W(B, 300);
  // det deltagarna ser
  const cnt = (P, cls) => P.evaluate(c => document.querySelectorAll('path.' + c).length, cls);
  await W(C, 300);
  check(await cnt(C, 'plan-nofire') === 1 && await cnt(C, 'plan-drive') === 1 && await cnt(C, 'plan-route') === 1, 'gästen ser den förbjudna sektorn, såten och vägen på kartan');
  const ctxt = await C.innerText('#paneJakt');
  check(ctxt.includes('Ditt pass: Pass 1 – bäcken') && ctxt.includes('Skjut inte mot NNV, N, NNO') && ctxt.includes('Kalle utan app'), 'gästen ser sitt pass, förbjudna riktningar och vem som står var');
  check(await C.locator('.plan-lbl.who.me').count() === 1 && await C.locator('.plan-lbl.who').count() === 2, 'gästens namn är markerat vid hans pass på kartan');
  check((await A.innerText('#paneJakt')).includes('Du går som hundförare'), 'Alice ser att hon går som hundförare');
  // Under jakten syns bara pass där någon står, och de jaktledaren har valt att visa. Under planeringen syns alla.
  { const P3 = 'pass3', onMap = (P, k) => P.evaluate(k => { let m = false; __fk.map.eachLayer(l => { if(l.pinId === k) m = true; }); return m; }, k);
    await B.evaluate(([g, a, k]) => firebase.database().ref('groups/' + g + '/pins/' + a + '/' + k).set({name:'Pass 3 – ledigt', note:'', typeId:'t-pass', lat:58.7232, lng:14.6110, created:1, updated:1, by:'bob'}), [gid, aid, P3]);
    await waitFor(async () => await C.evaluate(k => !!__fk.pinById(k), P3), 3000);
    await W(C, 300);
    check(await C.evaluate(k => !!__fk.pinById(k), P3) && !(await onMap(C, P3)) && !(await onMap(B, P3)) && await onMap(C, pA) && await onMap(C, pB), 'ett ledigt pass döljs för alla när jakten pågår, passen där någon står syns');
    check(await C.evaluate(([g, h]) => { const x = __fk.cloud.groups[g].hunts[h], s = x.starts; x.starts = Date.now() + 3600000; const n = __fk.huntHiddenPasses().size; x.starts = s; return n; }, [gid, hid]) === 0, 'under planeringen, innan jakten startar, döljs inget pass');
    await B.evaluate(([g, h]) => __fk.openPlan(__fk.cloud.groups[g], h), [gid, hid]); await W(B, 300);
    check(await B.locator(`#planBody input[data-pl="show"][data-p="${P3}"]`).count() === 1 && !(await B.isChecked(`#planBody input[data-pl="show"][data-p="${P3}"]`)) && (await B.innerText('#planBody')).includes('När jakten startar syns bara pass där någon står'), 'planen har Visa under jakten för varje pass, och förklarar det');
    await B.click('#planBody [data-pl="pmap"]'); await W(B, 500);
    check(await onMap(B, P3), 'i Placera skyttar på kartan syns alla pass, även lediga');
    await B.click('#pmDone'); await W(B, 400);
    check(await B.isVisible('#planBody') && await onMap(B, P3) && !(await onMap(C, P3)), 'tillbaka i planen syns alla pass för jaktledaren, men inte för de andra i jakten');
    // Vänta tills ändringen nått alla (högst 5 s), i stället för en fast väntan som kan bli för kort på en långsam dator
    const showState = async () => ({db:(plan().show || {})[P3] === true, b:await B.isChecked(`#planBody input[data-pl="show"][data-p="${P3}"]`), mapB:await onMap(B, P3), mapC:await onMap(C, P3)});
    const showWait = async want => { let s = await showState(); for(let i = 0; i < 25 && !(s.db === want && s.mapC === want); i++){ await W(B, 200); s = await showState(); } return s; };
    await B.check(`#planBody input[data-pl="show"][data-p="${P3}"]`);
    { const s = await showWait(true); check(s.db && s.b && s.mapB && s.mapC, `jaktledaren väljer att visa ett ledigt pass: det syns för alla i jakten (${JSON.stringify(s)})`); }
    await B.uncheck(`#planBody input[data-pl="show"][data-p="${P3}"]`);
    { const s = await showWait(false); check(!s.db && !s.b && s.mapB && !s.mapC, `ur kryssat döljs passet igen för de andra, jaktledaren som planerar ser det fortfarande (${JSON.stringify(s)})`); }
    // Ritar man om en såt från planen syns alla pass också
    await B.click('#planBody [data-pl="drive-draw"]:not([data-d])'); await W(B, 300);
    check(!(await B.isVisible('#planBody')) && await B.isVisible('#drawbar') && await onMap(B, P3), 'när jaktledaren ritar en såt under jakten syns alla pass');
    await B.click('#drawCancel'); await W(B, 300);
    check(await B.isVisible('#planBody') && await onMap(B, P3), 'Avbryt går tillbaka till planen, passen syns fortfarande');
    await B.click('#plClose'); await W(B, 300);
    check(!(await onMap(B, P3)), 'när planen stängs döljs det lediga passet igen');
    check(await C.evaluate(([g, h, k]) => firebase.database().ref(`groups/${g}/huntPlan/${h}/show/${k}`).set(true).then(() => 'ok', () => 'denied'), [gid, hid, P3]) === 'denied', 'gästen kan inte välja vilka pass som syns');
    // Jaktplan avstängd under Kartlager: alla pass syns
    const planLayerOn = on => C.evaluate(on => { const e = document.getElementById('popPlan'); e.checked = on; e.dispatchEvent(new Event('change', {bubbles:true})); }, on);
    await planLayerOn(false); await W(C, 200);
    check(await onMap(C, P3), 'med Jaktplan avstängd under Kartlager syns alla pass');
    await planLayerOn(true); await W(C, 200);
    check(!(await onMap(C, P3)), 'och med Jaktplan påslagen döljs de lediga igen');
    // Söker man fram ett dolt pass får man veta varför det inte syns
    await C.evaluate(k => __fk.gotoPin(k), P3); await W(C, 600);
    check((await C.innerText('#toast')).includes('döljs under jakten'), 'söker man fram ett dolt pass får man veta varför det inte syns');
    await B.evaluate(([g, a, k]) => firebase.database().ref('groups/' + g + '/pins/' + a + '/' + k).remove(), [gid, aid, P3]); await W(B, 500); }
  const sec = await C.evaluate(() => { let r = null; __fk.map.eachLayer(l => { if(l instanceof L.Polygon && l.options.className === 'plan-nofire') r = l.getLatLngs()[0].map(p => [p.lat, p.lng]); }); return r; });
  const pp = data.groups[gid].pins[aid][pA], north = sec && sec.reduce((m, p) => Math.max(m, p[0]), -90);
  check(sec && Math.abs(sec[0][0] - pp.lat) < 1e-9 && Math.abs(north - pp.lat - 150 / 111320) < 2e-6, 'sektorn utgår från passet och pekar mot norr, 150 m lång');
  await C.evaluate(() => __fk.map.setView([58.7225, 14.607], 16, {animate:false})); await W(C, 400); await C.screenshot({path:shot('c_plan.png')});
  const cw2 = await C.evaluate(([g, h]) => Promise.all([
    firebase.database().ref('groups/' + g + '/huntPlan/' + h + '/stands/x').set({who:'Carl'}).then(() => 'ok', () => 'denied'),
    firebase.database().ref('groups/' + g + '/huntPlan/' + h).get().then(() => 'ok', () => 'denied'),
    firebase.database().ref('groups/' + g + '/huntPlan').get().then(() => 'ok', () => 'denied')]), [gid, hid]);
  check(cw2.join() === 'denied,ok,denied', `gästen kan läsa sin jakts plan men inte ändra den eller läsa andra jakters (${cw2})`);
  // Kompassen på Carls pass: röda fält för förbjudna riktningar, varning när telefonen pekar dit
  const pa = data.groups[gid].pins[aid][pA];
  await C.click('#btnLocate'); await W(C, 500);
  await C.evaluate(([la, ln]) => __fk.showMe(la, ln, 5), [pa.lat, pa.lng]); await W(C, 300);
  const head = h => C.evaluate(v => { const e = new Event('deviceorientation'); Object.defineProperty(e, 'webkitCompassHeading', {value: v}); window.dispatchEvent(e); }, h).then(() => W(C, 250));
  await C.evaluate(() => { window.__vib = 0; navigator.vibrate = () => { window.__vib++; return true; }; });
  await head(90);
  check(await C.locator('#cmpNo path').count() === 1 && !(await C.evaluate(() => document.getElementById('compassBtn').classList.contains('nofire'))), 'kompassen visar ett rött fält för de förbjudna riktningarna, ingen varning mot öster');
  await head(5);
  check(await C.evaluate(() => document.getElementById('compassBtn').classList.contains('nofire')) && (await C.innerText('#compassTxt')).startsWith('Förbjuden riktning'), `varning när telefonen pekar mot norr: ${await C.innerText('#compassTxt')}`);
  await head(340);
  check(await C.evaluate(() => document.getElementById('compassBtn').classList.contains('nofire')), 'varning också mot NNV');
  check(await C.evaluate(() => window.__vib) === 0, 'telefonen vibrerar inte vid förbjuden riktning');
  await head(320);
  check(!(await C.evaluate(() => document.getElementById('compassBtn').classList.contains('nofire'))), 'ingen varning mot NV, som är tillåtet');
  await C.screenshot({path:shot('c_compass.png'), clip:{x:380, y:0, width:200, height:150}});
  await C.evaluate(([la, ln]) => __fk.showMe(la - 0.01, ln, 5), [pa.lat, pa.lng]); await head(5);
  check(await C.locator('#cmpNo path').count() === 0 && !(await C.evaluate(() => document.getElementById('compassBtn').classList.contains('nofire'))), 'mer än 300 m från passet: inga röda fält och ingen varning');
  await C.evaluate(() => __fk.showMe(58.72, 14.61, 12));
  // ---- Skjutriktningar sparade på passet (gäller i alla jakter), jaktens egna, och popupen med bild och karta ----
  await B.evaluate(([g, h]) => __fk.openPlan(__fk.cloud.groups[g], h), [gid, hid]); await W(B, 300);
  await B.click(`[data-pl="dirs"][data-p="${pB}"]`); await W(B, 200);
  check((await B.innerText('#roseBase')).includes('inga sparade') && await B.locator('#roseKeep').count() === 1, 'jaktledaren kan spara skjutriktningarna på passet');
  await B.click('.rose-w[data-i="8"]'); await B.check('#roseKeep'); await B.click('#roseOk'); await W(B, 800);
  check(data.groups[gid].pins[aid][pB].no === 256 && !('no' in ((plan().stands || {})[pB] || {})), `riktningen sparas på passet hos laget, inte i jakten (${data.groups[gid].pins[aid][pB].no})`);
  await W(C, 400);
  check(await cnt(C, 'plan-nofire') === 2, 'gästen ser också sektorn som är sparad på passet');
  await B.click(`[data-pl="dirs"][data-p="${pB}"]`); await W(B, 200);
  check(await B.locator('.rose-w.on').count() === 1 && (await B.innerText('#roseBase')).includes('ej mot S'), 'jaktens riktningar börjar från passets');
  await B.click('.rose-w[data-i="8"]'); await B.click('.rose-w[data-i="4"]');
  check((await B.innerText('#roseMode')).includes('bara den här jakten'), 'det syns att ändringen bara gäller den här jakten');
  await B.click('#roseOk'); await W(B, 800);
  check(plan().stands[pB].no === 16 && data.groups[gid].pins[aid][pB].no === 256 && (await B.innerText('#planBody')).includes('Ej mot O (ändrat för jakten)'), 'jaktens riktning sparas i jakten och passet är oförändrat');
  await B.click('#plClose'); await W(B, 300);
  // Bild på passet: väljs i nålens formulär, krymps till JPEG och delas med laget
  await B.evaluate(p => __fk.openPinForm({id:p}), pB); await W(B, 300);
  check(await B.isVisible('#pfDirs') && await B.locator('#pfRose .rose-w.on').count() === 1 && (await B.innerText('#pfRoseTxt')).includes('S.'), 'nålens formulär visar passets egna riktningar');
  await B.setInputFiles('#pfPhotoFile', path.join(__dirname, 'tile_osm.png')); await W(B, 800);
  check(await B.isVisible('#pfPhotoImg') && (await B.getAttribute('#pfPhotoImg', 'src')).startsWith('data:image/jpeg;base64,') && await B.isVisible('#pfPhotoDel'), 'bilden krymps till JPEG och visas i formuläret');
  await B.click('#pinForm button[type=submit]'); await W(B, 1000);
  const phB = (((data.groups[gid].photos || {})[aid] || {})[pB]) || {};
  check(typeof phB.d === 'string' && phB.d.startsWith('data:image/jpeg;base64,') && phB.d.length <= 400000 && phB.t === data.groups[gid].pins[aid][pB].ph && phB.by === 'bob', 'bilden sparas hos laget, och nålen har bildens tid');
  await W(C, 400);
  await C.evaluate(p => { let m = null; __fk.map.eachLayer(l => { if(l.pinId === p) m = l; }); m.openPopup(); }, pB); await W(C, 900);
  const ppNo = await C.innerText('.leaflet-popup .pp-no');
  check(ppNo.includes('Skjut inte mot O') && ppNo.includes('ändrat för') && await C.locator('.leaflet-popup .pp-map .leaflet-tile-pane').count() === 1, `passets popup har jaktens förbjudna riktning och en liten karta: ${ppNo}`);
  check(await C.evaluate(() => { let n = 0; __fk.ppMini.map.eachLayer(l => { if(l instanceof L.Polygon) n++; }); return n; }) === 1, 'den lilla kartan har en röd sektor');
  check(await C.locator('.leaflet-popup .pp-photo.ok').count() === 1 && (await C.getAttribute('.leaflet-popup .pp-photo img', 'src')).startsWith('data:image/jpeg;base64,'), 'gästen ser passets bild i popupen');
  await C.screenshot({path:shot('c_popup.png')});
  await C.click('.leaflet-popup .pp-photo'); await W(C, 300);
  check(await C.isVisible('.photo-full'), 'ett tryck på bilden visar den större');
  await C.click('#phClose'); await W(C, 700);
  check(await C.evaluate(() => !__fk.ppMini.map), 'den lilla kartan tas bort när popupen stängs');
  // Som passet: jakten följer passet igen. Rensa och spara på passet: passet har inga riktningar.
  await B.evaluate(([g, h]) => __fk.openPlan(__fk.cloud.groups[g], h), [gid, hid]); await W(B, 300);
  await B.click(`[data-pl="dirs"][data-p="${pB}"]`); await W(B, 200); await B.click('#roseReset'); await B.click('#roseOk'); await W(B, 800);
  check(!('no' in (plan().stands[pB] || {})) && plan().stands[pB].who === 'Kalle utan app', 'Som passet tar bort jaktens egna riktningar');
  await B.click(`[data-pl="dirs"][data-p="${pB}"]`); await W(B, 200); await B.click('#roseClear'); await B.check('#roseKeep'); await B.click('#roseOk'); await W(B, 800);
  check(!('no' in data.groups[gid].pins[aid][pB]) && !('no' in (plan().stands[pB] || {})), 'riktningarna kan tas bort från passet');
  await B.click('#plClose'); await W(B, 300);
  await B.evaluate(p => __fk.openPinForm({id:p}), pB); await W(B, 600);
  check(await B.isVisible('#pfPhotoImg'), 'bilden visas när nålen ändras igen');
  await B.click('#pfPhotoDel'); await B.click('#pinForm button[type=submit]'); await W(B, 900);
  check(!(((data.groups[gid].photos || {})[aid] || {})[pB]) && !('ph' in data.groups[gid].pins[aid][pB]), 'bilden tas bort hos laget');
  // ---- Incheckning på passet ----
  const chk = () => (((data.groups[gid].huntCheck || {})[hid] || {})['anon-carl']) || null;
  await B.evaluate(() => { window.__toasts = []; const t = document.getElementById('toast'); new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, {childList:true, characterData:true, subtree:true}); });
  // Flytta både telefonens (låtsade) GPS och positionen i appen, så att GPS-mätningarna i sparläget ger samma plats
  const at = async (dLat) => { await C.context().setGeolocation({latitude:pa.lat + dLat, longitude:pa.lng, accuracy:5}); await C.evaluate(([la, ln]) => __fk.showMe(la, ln, 5), [pa.lat + dLat, pa.lng]); await W(C, 900); };
  await C.evaluate(() => { window.__ct = []; const t = document.getElementById('toast'); new MutationObserver(() => window.__ct.push(t.textContent)).observe(t, {childList:true, characterData:true, subtree:true}); });
  await at(0.01);   // drygt en kilometer bort
  check(!chk() || chk().in === false, 'långt från passet är Carl inte incheckad');
  check(await C.locator(`[data-j="check-in"][data-h="${hid}"]`).count() === 1 && (await C.innerText('#paneJakt')).includes('Du checkas in automatiskt inom 40 m'), 'Carl har knappen Jag är på passet');
  await at(0.0002); await W(B, 500);   // cirka 22 m
  check(chk() && chk().in === true && chk().pid === pA && chk().name === 'Carl Gäst', 'inom 40 m checkas Carl in automatiskt på sitt pass');
  const bt = await B.evaluate(() => window.__toasts);
  check(bt.some(t => t.includes('Carl Gäst är på plats på Pass 1 – bäcken')) && bt.some(t => t.includes('Alla 1 pass är bemannade')), `jaktledaren får besked: ${JSON.stringify(bt)}`);
  const bj = await B.innerText('#paneJakt');
  check(bj.includes('✓ på plats') && bj.includes('1 av 1 på plats') && await B.locator('.plan-lbl.who.in').count() === 1, 'jaktkortet och kartan visar att passet är bemannat');
  await B.evaluate(() => { const c = document.querySelector('.plan-list'); if(c) c.scrollIntoView(); __fk.map.setView([58.7225, 14.606], 16, {animate:false}); }); await W(B, 400); await B.screenshot({path:shot('b_checkin.png')});
  await C.evaluate(() => { const c = document.querySelector('.check-row'); if(c) c.scrollIntoView(); }); await C.screenshot({path:shot('c_checkin.png'), clip:{x:0, y:0, width:380, height:900}});
  check((await C.innerText('#paneJakt')).includes('✓ Incheckad') && await C.locator(`[data-j="check-out"][data-h="${hid}"]`).count() === 1, 'Carl ser att han är incheckad, och kan säga att han lämnar passet');
  // Sparläge på passet: incheckad och ingen beröring på en stund ger glesare GPS och sändning
  await head(90);   // kompassen pekar åt ett tillåtet håll (mot en förbjuden riktning ska det vara full fart)
  await C.evaluate(() => { __fk.power.touch = 0; __fk.compass.badT = 0; __fk.powerUpdate(); }); await W(C, 300);
  const pw1 = await C.evaluate(() => ({on:__fk.power.on, reason:__fk.power.reason, gps:__fk.gpsMode(), chip:!document.getElementById('powerChip').hidden}));
  check(pw1.on && pw1.reason === 'pass' && pw1.gps.timer && !pw1.gps.watch && pw1.chip, `incheckad på passet går appen i sparläge: GPS var 30:e sekund (${JSON.stringify(pw1)})`);
  // Kompassen darrar kring gränsen till en förbjuden riktning: varningen och sparläget slår inte av och på (det flimrade)
  { const noA = (plan().stands[pA] || {}).no;
    await B.evaluate(([g, h, p]) => firebase.database().ref(`groups/${g}/huntPlan/${h}/stands/${p}/no`).set(32), [gid, hid, pA]); await W(C, 800);   // ÖSO förbjudet (101,25–123,75°)
    await C.evaluate(() => { __fk.power.touch = 0; __fk.compass.badT = 0; __fk.powerUpdate();
      window.__fl = {chip:0, nofire:0, gps:0}; const chip = document.getElementById('powerChip'), btn = document.getElementById('compassBtn');
      let ch = chip.hidden, nf = btn.classList.contains('nofire');
      new MutationObserver(() => { if(chip.hidden !== ch){ ch = chip.hidden; window.__fl.chip++; } }).observe(chip, {attributes:true});
      new MutationObserver(() => { const v = btn.classList.contains('nofire'); if(v !== nf){ nf = v; window.__fl.nofire++; } }).observe(btn, {attributes:true});
      const g = navigator.geolocation, gp = g.getCurrentPosition.bind(g), wp = g.watchPosition.bind(g);
      window.__geo = {gp, wp}; g.getCurrentPosition = (...a) => { window.__fl.gps++; return gp(...a); }; g.watchPosition = (...a) => { window.__fl.gps++; return wp(...a); }; });
    check(await C.evaluate(() => __fk.power.on), 'sparläge på passet när telefonen pekar åt ett tillåtet håll');
    for(let i = 0; i < 30; i++) await C.evaluate(v => { const e = new Event('deviceorientation'); Object.defineProperty(e, 'webkitCompassHeading', {value: v}); window.dispatchEvent(e); }, i % 2 ? 98 : 104).then(() => C.waitForTimeout(120));
    const fl = await C.evaluate(() => Object.assign({power:__fk.power.on, nofireNow:document.getElementById('compassBtn').classList.contains('nofire')}, window.__fl));
    check(fl.chip <= 1 && fl.nofire === 1 && fl.gps <= 1 && !fl.power && fl.nofireNow, `kompassen darrar kring en förbjuden riktning: varningen blinkar inte, och sparläget och GPS:en startas inte om hela tiden (${JSON.stringify(fl)})`);
    await head(90); await C.evaluate(() => __fk.powerUpdate());
    check(!(await C.evaluate(() => document.getElementById('compassBtn').classList.contains('nofire'))) && !(await C.evaluate(() => __fk.power.on)), 'tydligt utanför den förbjudna riktningen släpper varningen, men det är full fart en stund till');
    await C.evaluate(() => { __fk.compass.badT = Date.now() - 16000; __fk.powerUpdate(); });
    check(await C.evaluate(() => __fk.power.on), 'efter en stund åt ett tillåtet håll blir det sparläge igen');
    await C.evaluate(() => { navigator.geolocation.getCurrentPosition = window.__geo.gp; navigator.geolocation.watchPosition = window.__geo.wp; });
    await B.evaluate(([g, h, p, v]) => firebase.database().ref(`groups/${g}/huntPlan/${h}/stands/${p}/no`).set(v == null ? null : v), [gid, hid, pA, noA]); await W(C, 600);
    await C.evaluate(() => { __fk.power.touch = 0; __fk.compass.badT = 0; __fk.powerUpdate(); }); }
  await C.mouse.click(700, 450); await W(C, 300);
  const pw2 = await C.evaluate(() => ({on:__fk.power.on, gps:__fk.gpsMode()}));
  check(!pw2.on && pw2.gps.watch && !pw2.gps.timer, 'ett tryck på skärmen ger full fart direkt');
  await C.evaluate(() => { __fk.power.touch = 0; __fk.powerUpdate(); });
  await at(0.0006);   // cirka 67 m: inom glappet
  check(chk().in === true, 'mellan 40 och 100 m är man fortfarande incheckad (GPS:en får hoppa)');
  await at(0.0015);   // cirka 167 m
  for(let i = 0; i < 4 && chk().in !== false; i++) await at(0.0015);   // nästa GPS-position, om den förra skrivningen fortfarande pågick
  await waitFor(async () => (await B.innerText('#paneJakt')).includes('lämnade'), 3000);
  check(chk().in === false && (await B.innerText('#paneJakt')).includes('lämnade'), 'längre bort än 100 m checkas Carl ut, och jaktledaren ser när han lämnade');
  await waitFor(async () => { const x = await C.evaluate(() => ({on:__fk.power.on, gps:__fk.gpsMode()})); return !x.on && x.gps.watch; }, 5000);
  const pw3 = await C.evaluate(() => ({on:__fk.power.on, gps:__fk.gpsMode()}));
  check(!pw3.on && pw3.gps.watch, 'när Carl lämnar passet blir det full fart igen');
  check(!(await C.evaluate(() => window.__ct)).some(t => t.includes('Kunde inte läsa')) && await C.evaluate(() => __fk.cloud.sharing), 'ett tillfälligt GPS-fel stänger inte av delningen');
  await C.click(`[data-j="check-in"][data-h="${hid}"]`); await W(C, 700);
  check(chk().in === true, 'Carl kan checka in för hand');
  await C.click(`[data-j="check-out"][data-h="${hid}"]`); await W(C, 700);
  await at(0.0002);
  check(chk().in === false, 'har Carl själv sagt att han lämnar passet checkas han inte in automatiskt igen direkt');
  await at(0.01); await at(0.0002);
  check(chk().in === true, 'efter att ha varit borta från passet gäller den automatiska incheckningen igen');
  const cw3 = await C.evaluate(([g, h, p]) => firebase.database().ref(`groups/${g}/huntCheck/${h}/anon-carl`).set({pid:p, in:true, t:Date.now(), name:'Carl'}).then(() => 'ok', () => 'denied'), [gid, hid, pB]);
  const aw3 = await A.evaluate(([g, h, p]) => firebase.database().ref(`groups/${g}/huntCheck/${h}/anon-carl`).set({pid:p, in:false, t:Date.now(), name:'Carl'}).then(() => 'ok', () => 'denied'), [gid, hid, pA]);
  check(cw3 === 'denied' && aw3 === 'denied', `man kan bara checka in på sitt eget pass, och bara sig själv (${cw3}, ${aw3})`);
  // Pass per såt: Carl står på passet i såten som pågår (inte i jaktens grundfördelning). Incheckningen skickar såten med.
  {
    const pl0 = JSON.parse(JSON.stringify(data.groups[gid].huntPlan[hid])), st0 = pl0.stands[pA], ring = `${pa.lat - 0.002},${pa.lng - 0.002};${pa.lat + 0.002},${pa.lng - 0.002};${pa.lat},${pa.lng + 0.003}`;
    const w = await B.evaluate(([g, h, p, r, s]) => Promise.all([
      firebase.database().ref(`groups/${g}/huntPlan/${h}/drives/dx`).set({name:'Såt X', ring:r, ord:0, pass:{[p]:{who:'Carl Gäst', uid:'anon-carl'}}}),
      firebase.database().ref(`groups/${g}/huntPlan/${h}/cur`).set({did:'dx', on:true, t:Date.now()}),
      firebase.database().ref(`groups/${g}/huntPlan/${h}/stands/${p}`).set(s.no == null ? null : {no:s.no})]).then(() => 'ok', e => 'fel ' + e), [gid, hid, pA, ring, st0]);
    await W(C, 600); await at(0.01); await at(0.0002);
    await waitFor(async () => chk() && chk().in, 5000);   // en långsam dator: vänta på svaret, högst 5 s
    check(w === 'ok' && chk() && chk().in === true && chk().pid === pA && chk().did === 'dx', `med pass per såt checkas Carl in på passet i såten, med såten angiven (${w}, ${JSON.stringify(chk())})`);
    // Nekas en incheckning försöker appen inte igen vid varje position (det gav en loop som fick skärmen att blinka)
    await B.evaluate(([g, h, p]) => Promise.all([firebase.database().ref(`groups/${g}/huntPlan/${h}/drives/dx/pass/${p}/uid`).set('bob'), firebase.database().ref(`groups/${g}/huntCheck/${h}`).remove()]), [gid, hid, pA]); await W(C, 600);
    await C.evaluate(([g, h, p]) => { localStorage.setItem('jk.diag', '1'); __fk.diagStart(); __fk.cloud.groups[g].huntPlan[h].drives.dx.pass[p].uid = 'anon-carl'; }, [gid, hid, pA]);
    for(let i = 0; i < 10; i++) await C.evaluate(([la, ln]) => __fk.showMe(la, ln, 5), [pa.lat + 0.0002 + i * 1e-6, pa.lng]).then(() => W(C, 150));
    await W(C, 500);
    const dg = await C.evaluate(() => Object.assign({}, window.__diag.c));
    check(dg['checkar in (skrivs)'] === 1 && dg['incheckning nekas'] === 1 && !chk(), `en nekad incheckning görs inte om vid varje position (${JSON.stringify(dg)})`);
    // Men ändrar jaktledaren planen prövas den direkt igen, utan att vänta ut pausen
    await B.evaluate(([g, h, p]) => firebase.database().ref(`groups/${g}/huntPlan/${h}/drives/dx/pass/${p}`).set({who:'Carl Gäst', uid:'anon-carl', ok:true}), [gid, hid, pA]);
    await waitFor(async () => chk() && chk().in, 5000);
    check(chk() && chk().in === true && chk().did === 'dx', `när jaktledaren ändrar planen prövas en nekad incheckning direkt igen (${JSON.stringify(chk())})`);
    // En position som kommer medan en skrivning pågår prövas när skrivningen är klar (förut hoppades den över)
    const seesIn = () => C.evaluate(([g, h]) => !!(((__fk.cloud.groups[g].huntCheck || {})[h] || {})['anon-carl'] || {}).in, [gid, hid]);
    await waitFor(async () => await seesIn(), 5000);   // Carls telefon ser sin incheckning
    await C.evaluate(() => { const orig = window.__fbOrig = window.__fbWrite; window.__fbHeld = []; window.__fbWrite = (...a) => new Promise(r => window.__fbHeld.push({p:String(a[2]), go:() => orig(...a).then(r)})); });   // skrivningar hålls kvar, som med dåligt nät
    await C.evaluate(([la, ln]) => __fk.showMe(la, ln, 5), [pa.lat + 0.01, pa.lng]); await W(C, 200);   // utcheckningen väntar på nätet
    const held = await C.evaluate(() => window.__fbHeld.filter(x => x.p.includes('huntCheck')).length);
    await C.evaluate(([la, ln]) => __fk.showMe(la, ln, 5), [pa.lat + 0.0002, pa.lng]); await W(C, 200);   // tillbaka på passet medan den väntar
    const held2 = await C.evaluate(() => window.__fbHeld.filter(x => x.p.includes('huntCheck')).length);
    const tOn = Date.now(); await C.evaluate(() => { window.__fbWrite = window.__fbOrig; window.__fbHeld.splice(0).forEach(x => x.go()); });
    await waitFor(async () => chk() && chk().t > tOn, 5000);   // utcheckningen skrevs före tOn, en ny incheckning efter
    check(held === 1 && held2 === 1 && chk() && chk().in === true && chk().t > tOn, `en position som kom medan utcheckningen skrevs prövas efteråt: Carl är incheckad igen (${held}, ${held2}, ${JSON.stringify(chk())})`);
    await B.evaluate(([g, h, p, s, d, c]) => Promise.all([firebase.database().ref(`groups/${g}/huntPlan/${h}/drives`).set(d || null), firebase.database().ref(`groups/${g}/huntPlan/${h}/cur`).set(c || null),
      firebase.database().ref(`groups/${g}/huntPlan/${h}/stands/${p}`).set(s)]), [gid, hid, pA, st0, pl0.drives, pl0.cur]);
    await C.evaluate(() => { localStorage.removeItem('jk.diag'); __fk.diagStart(); for(const k of Object.keys(__fk.checkState.fail)) delete __fk.checkState.fail[k]; }); await W(C, 600); }
  // Knappen på kartan: Checka ut när man är incheckad (två tryck), Checka in när man är nära sitt pass, borta när man är långt bort
  { await at(0.0002);
    await waitFor(async () => chk() && chk().in, 5000);
    const chip = async () => ({vis:await C.isVisible('#checkChip'), txt:await C.evaluate(() => document.getElementById('checkChip').textContent)});
    const c1 = await chip();
    check(chk() && chk().in && c1.vis && c1.txt.includes('Checka ut'), `incheckad visar kartan knappen Checka ut (${JSON.stringify(c1)})`);
    await C.click('#checkChip'); await W(C, 300);
    const c2 = await chip();
    check(chk().in && c2.txt.includes('Tryck igen'), `första trycket checkar inte ut, det ber om ett till (${c2.txt})`);
    await C.click('#checkChip'); await W(C, 800);
    const c3 = await chip();
    check(chk().in === false && c3.vis && c3.txt.includes('Checka in på Pass 1'), `andra trycket checkar ut, och knappen blir Checka in på passet (${JSON.stringify(c3)})`);
    await C.click('#checkChip'); await W(C, 800);
    check(chk().in === true && (await chip()).txt.includes('Checka ut'), 'Checka in på kartan checkar in');
    await at(0.01);
    await waitFor(async () => chk().in === false && !(await C.isVisible('#checkChip')), 5000);   // utcheckningen skrivs över nätet
    check(chk().in === false && !(await C.isVisible('#checkChip')), `långt från passet checkas man ut och knappen försvinner (${JSON.stringify(chk())})`);
    await at(0.0002); }
  // Samlingsplats efter såten: väljs i planen, och när såten bryts kallas alla dit och chatten säger var
  { const pl0 = JSON.parse(JSON.stringify(data.groups[gid].huntPlan[hid])), ring = `${pa.lat - 0.002},${pa.lng - 0.002};${pa.lat + 0.002},${pa.lng - 0.002};${pa.lat},${pa.lng + 0.003}`;
    await B.evaluate(([g, h, r, la, ln]) => Promise.all([
      firebase.database().ref(`groups/${g}/huntPlan/${h}/drives/dm`).set({name:'Såt M', ring:r, ord:0}),
      firebase.database().ref(`groups/${g}/huntPlan/${h}/meets/mb`).set({name:'Boden', lat:la, lng:ln}),
      firebase.database().ref(`groups/${g}/huntPlan/${h}/cur`).set({did:'dm', on:true, t:Date.now()})]), [gid, hid, ring, pa.lat + 0.003, pa.lng]); await W(B, 600);
    await B.evaluate(([g, h]) => __fk.openPlan(__fk.cloud.groups[g], h), [gid, hid]); await W(B, 400);
    await B.selectOption('#planBody select[data-pl="dmeet"][data-d="dm"]', 'mb'); await W(B, 500);
    check((data.groups[gid].huntPlan[hid].drives.dm || {}).meet === 'mb', 'jaktledaren väljer samlingsplats efter såten i planen');
    await B.click('#plClose'); await W(B, 200);
    await team(B, 'jakt'); await W(B, 300);
    await B.click(`[data-j="drive-stop"][data-h="${hid}"]`); await W(B, 150); await B.click(`[data-j="drive-stop"][data-h="${hid}"]`); await W(B, 1200);
    const call = data.groups[gid].huntPlan[hid].call || {};
    await team(C, 'chat'); await W(C, 600);
    const ct = await C.innerText('#paneJakt');
    check(call.mid === 'mb' && call.name === 'Boden' && !data.groups[gid].huntPlan[hid].cur.on && ct.includes('Såten är bruten, patron ur. Samling vid Boden.'), `när såten bryts kallas alla till samlingsplatsen, och chatten säger det (${JSON.stringify(call)})`);
    await team(C, 'jakt'); await W(C, 300);
    { const jt = await C.innerText('#paneJakt'), nav = await C.evaluate(() => [...document.querySelectorAll('#paneJakt .drive-msg.call a')].map(a => a.textContent.trim() + ' ' + a.getAttribute('href').slice(0, 40)));
      check(/Återsamling vid\s+Boden/.test(jt) && nav.some(t => t.startsWith('Navigera')), `jaktkortet visar återsamlingen med Navigera (${JSON.stringify(nav)})`); }
    // Städa: planen som förut, och meddelandet tas bort (testerna av chatten nedan börjar med en tom chatt)
    await B.evaluate(([g, h, p]) => Promise.all(['drives', 'cur', 'call', 'meets'].map(k => firebase.database().ref(`groups/${g}/huntPlan/${h}/${k}`).set(p[k] || null)).concat([firebase.database().ref(`groups/${g}/huntMsg/${h}`).remove()])), [gid, hid, pl0]); await W(C, 600);
    for(const P of [A, B, C]) await P.evaluate(() => { const m = __fk.msgPlain(); for(const k of Object.keys(m)) delete m[k]; }); }
  // Nästa såt: jaktledaren väljer vilken såt som helst, även en bruten, i jaktkortet eller i planen
  { const pl0 = JSON.parse(JSON.stringify(data.groups[gid].huntPlan[hid])), ring = `${pa.lat - 0.002},${pa.lng - 0.002};${pa.lat + 0.002},${pa.lng - 0.002};${pa.lat},${pa.lng + 0.003}`, P = () => data.groups[gid].huntPlan[hid];
    await B.evaluate(([g, h, r]) => Promise.all([
      firebase.database().ref(`groups/${g}/huntPlan/${h}/drives`).set({n1:{name:'Såt Ett', ring:r, ord:0, done:Date.now() - 60000}, n2:{name:'Såt Två', ring:r, ord:1}, n3:{name:'Såt Tre', ring:r, ord:2}, n4:{name:'Såt Fyra', ring:r, ord:3}}),
      firebase.database().ref(`groups/${g}/huntPlan/${h}/cur`).set(null)]), [gid, hid, ring]); await W(B, 600);
    await team(B, 'jakt'); await W(B, 300);
    const sel = `#paneJakt select[data-j="drive-next"][data-h="${hid}"]`, nextLbl = async P => P.evaluate(h => { const r = [...document.querySelectorAll('#paneJakt .drive-li')].find(e => e.textContent.includes('nästa')); return r ? r.textContent : ''; }, hid);
    check(await B.locator(sel).count() === 1 && await B.inputValue(sel) === 'n2' && (await B.locator(`${sel} option`).allTextContents()).join('|') === '1. Såt Ett (bruten)|2. Såt Två|3. Såt Tre|4. Såt Fyra', 'utan val är nästa såt den första som inte är bruten, och alla såtar går att välja');
    check(await C.locator(sel).count() === 0, 'gästen kan inte välja nästa såt');
    // Valet sparas i molnet och ska sedan synas hos alla. Vänta på det i stället för en fast tid (CI kan vara långsam).
    const nextShown = async (id, name) => { const r = {saved:P().next === id, start:(await B.innerText(`[data-j="drive-start"][data-h="${hid}"]`)).includes(name), guest:(await nextLbl(C)).includes(name)}; return r; };
    const nextOk = async (id, name, keys) => { await waitFor(async () => { const r = await nextShown(id, name); return keys.every(k => r[k]); }, 5000); return nextShown(id, name); };
    await B.selectOption(sel, 'n4');
    { const r = await nextOk('n4', 'Såt Fyra', ['saved', 'start', 'guest']); check(r.saved && r.start && r.guest, `jaktledaren väljer såt 4 som nästa: Starta gäller den och alla ser att den är nästa ${JSON.stringify(r)}`); }
    await B.locator(sel).scrollIntoViewIfNeeded(); await B.screenshot({path:shot('b_next_drive.png')});
    await B.selectOption(sel, 'n1');
    { const r = await nextOk('n1', 'Såt Ett', ['saved', 'start']); check(r.saved && r.start, `en bruten såt kan bli nästa igen ${JSON.stringify(r)}`); }
    await B.click(`[data-j="drive-start"][data-h="${hid}"]`); await W(B, 800);
    check(P().cur.on && P().cur.did === 'n1' && !P().next && !P().drives.n1.done && await B.inputValue(sel) === 'n2' && !(await B.locator(`${sel} option[value="n1"]`).count()), 'när såten startar tas valet bort, och nästa blir den första som inte är bruten');
    await B.selectOption(sel, 'n3'); await W(B, 600);
    check(P().next === 'n3' && P().cur.on && P().cur.did === 'n1', 'nästa såt kan väljas medan en såt pågår, utan att den som pågår ändras');
    // Jaktkortet på mobilen, med de fällbara delarna stängda som från början: det viktigaste för den pågående jakten överst
    { const BF = B, folds = sec => BF.evaluate(o => { const h = __fk.hcOpen; Object.keys(h).forEach(k => delete h[k]); Object.assign(h, o); localStorage.setItem('jk.hc', JSON.stringify(h)); __fk.renderAll(); }, sec);
      await BF.setViewportSize({width:390, height:844}); await folds({}); await team(BF, 'jakt'); await W(BF, 400);
      await BF.evaluate(() => __fk.setSheet('full', true)); await W(BF, 300);
      const card = `#hc-${gid}-${hid}`, vis = s => BF.isVisible(`${card} ${s}`);
      const secs = await BF.evaluate(c => [...document.querySelectorAll(c + ' details.hc-sec')].map(d => d.dataset.sec + ':' + d.open), card);
      check(secs.join() === 'plan:false,del:false,obs:false,info:false,gst:false', `jaktkortet har fällbara delar för såtar och pass, deltagare, observationer, skjutljus och vilt, och gäster, stängda från början (${secs})`);
      const top = await BF.locator(`${card} .hc-top`).innerText();
      check(top.includes('Såt Ett') && top.includes('pågår') && await vis('[data-j="drive-stop"]') && await vis('select[data-j="drive-next"]') && await vis('[data-j="team-sub"][data-s="chat"]') && await vis('[data-j="plan"]') && await vis('[data-j="hunt-end"]'),
        `överst syns såten som pågår, Bryt såten, Nästa såt, Chatt, Planera och Avsluta (${JSON.stringify(top)})`);
      check(!(await vis('.drive-list')) && !(await vis('.rsvp-list')) && !(await vis('.codebox')) && !(await vis('.sunbox')) && !(await vis('.obs-row')), 'såtlistan, deltagarna, jaktkoden, skjutljuset och observationerna ligger i stängda delar');
      const sum = await BF.evaluate(c => Object.fromEntries([...document.querySelectorAll(c + ' details.hc-sec')].map(d => [d.dataset.sec, d.querySelector('summary').innerText])), card);
      check(/pass tillsatta/.test(sum.plan) && /deltar/.test(sum.del) && /Skjutljus \d\d\.\d\d–\d\d\.\d\d/.test(sum.info) && sum.info.includes('Rådjur') && sum.gst.includes(hunt.code) && /fällt|observation|inga ännu/.test(sum.obs),
        `rubrikerna sammanfattar delarna (${JSON.stringify(sum)})`);
      const h0 = await BF.evaluate(c => document.querySelector(c).getBoundingClientRect().height, card);
      await BF.locator(card).screenshot({path:shot('m_jaktkort.png')});
      await BF.click(`${card} details.hc-sec[data-sec="del"] > summary`); await W(BF, 300);
      check(await vis('.rsvp-list') && JSON.parse(await BF.evaluate(() => localStorage.getItem('jk.hc'))).del === true, 'ett tryck på Deltagare öppnar delen, och valet sparas på enheten');
      await BF.evaluate(() => __fk.renderAll()); await team(BF, 'jakt'); await W(BF, 300);
      check(await vis('.rsvp-list') && !(await vis('.drive-list')), 'delen är öppen även när panelen ritas om');
      await BF.evaluate(c => document.querySelectorAll(c + ' details.hc-sec').forEach(d => { d.open = true; }), card); await W(BF, 300);
      const h1 = await BF.evaluate(c => document.querySelector(c).getBoundingClientRect().height, card);
      check(h1 > h0 * 2 && await vis('.drive-list') && await vis('.codebox') && await vis('.sunbox'), `med alla delar öppna syns allt som förut (kortet ${Math.round(h0)} px stängt, ${Math.round(h1)} px öppet)`);
      await BF.locator(card).screenshot({path:shot('m_jaktkort_open.png')});
      check(await BF.evaluate(() => document.documentElement.scrollWidth) <= 390, 'mobil: jaktkortet utan sidscroll');
      await folds({'*':true}); await BF.setViewportSize({width:1280, height:900}); await W(BF, 300); }
    await B.click(`[data-j="drive-stop"][data-h="${hid}"]`); await W(B, 150); await B.click(`[data-j="drive-stop"][data-h="${hid}"]`); await W(B, 800);
    check(!P().cur.on && (await B.innerText(`[data-j="drive-start"][data-h="${hid}"]`)).includes('Såt Tre'), 'när såten bryts är den valda såten nästa');
    // I planen: Gör till nästa såt
    await B.evaluate(([g, h]) => __fk.openPlan(__fk.cloud.groups[g], h), [gid, hid]); await W(B, 400);
    check(await B.locator('#planBody details.drive-box.next[data-d="n3"]').count() === 1 && await B.locator('#planBody [data-pl="drive-next"][data-d="n3"]').count() === 0, 'planen visar den valda såten som nästa');
    await B.evaluate(() => { const d = document.querySelector('#planBody details.drive-box[data-d="n2"]'); d.open = true; }); await W(B, 200);
    await B.click('#planBody [data-pl="drive-next"][data-d="n2"]'); await W(B, 600);
    check(P().next === 'n2' && await B.locator('#planBody details.drive-box.next[data-d="n2"]').count() === 1, 'Gör till nästa såt i planen');
    await B.click('#plClose'); await W(B, 200);
    await B.evaluate(([g, h, p]) => Promise.all(['drives', 'cur', 'call', 'next'].map(k => firebase.database().ref(`groups/${g}/huntPlan/${h}/${k}`).set(p[k] || null)).concat([firebase.database().ref(`groups/${g}/huntMsg/${h}`).remove()])), [gid, hid, pl0]); await W(C, 600);
    for(const P of [A, B, C]) await P.evaluate(() => { const m = __fk.msgPlain(); for(const k of Object.keys(m)) delete m[k]; }); }
  // Jaktledaren på kartan: nästa såt och återsamling i passets ruta, och såtens namn går att trycka på
  { const pl0 = JSON.parse(JSON.stringify(data.groups[gid].huntPlan[hid])), P = () => data.groups[gid].huntPlan[hid];
    const sq = (la, ln, r) => `${la - r},${ln - r};${la + r},${ln - r};${la + r},${ln + r};${la - r},${ln + r}`;
    await B.evaluate(([g, h, d]) => Promise.all([
      firebase.database().ref(`groups/${g}/huntPlan/${h}/drives`).set(d),
      ...['cur', 'call', 'next', 'meets'].map(k => firebase.database().ref(`groups/${g}/huntPlan/${h}/${k}`).set(null))]), [gid, hid, {
      k1:{name:'Såt Norr', ring:sq(pa.lat, pa.lng, 0.002), ord:0, pass:{[pA]:{who:'Kalle utan app'}}}, k2:{name:'Såt Syd', ring:sq(pa.lat - 0.001, pa.lng + 0.001, 0.002), ord:1}, k3:{name:'Såt Långt bort', ring:sq(pa.lat + 0.02, pa.lng, 0.001), ord:2}}]); await W(B, 700);
    const popPin = async Q => { await Q.evaluate(() => __fk.map.closePopup()); await Q.evaluate(k => __fk.gotoPin(k), pA); await waitFor(async () => await Q.locator('.leaflet-popup .pp').count(), 3000); await W(Q, 150); };
    await popPin(B);
    const pk = async () => B.evaluate(() => [...document.querySelectorAll('.leaflet-popup [data-pk]')].map(b => b.dataset.pk + (b.dataset.d ? ':' + b.dataset.d : '')).join(','));
    check(await pk() === 'next:k2,call,meet:k1', `jaktledaren får i passets ruta: nästa såt bland såtarna där passet ligger, återsamling här och samling efter såten (${await pk()})`);
    await B.screenshot({path:shot('b_pass_lead.png')});
    await popPin(C);
    check(await C.locator('.leaflet-popup .pp-lead').count() === 0, 'gästen får inga jaktledarval i passets ruta');
    await C.evaluate(() => __fk.map.closePopup());
    await B.click('.leaflet-popup [data-pk="next"][data-d="k2"]'); await W(B, 600);
    check(P().next === 'k2', 'Nästa såt i passets ruta gör den såten till nästa');
    await popPin(B);
    await B.click('.leaflet-popup [data-pk="call"]'); await waitFor(() => P().call, 4000);   // två skrivningar efter varandra: samlingsplatsen, sedan kallelsen
    const pinName = await B.evaluate(k => __fk.pinById(k).name, pA), ms = Object.entries(P().meets || {});
    check(ms.length === 1 && ms[0][1].name === pinName && Math.abs(ms[0][1].lat - pa.lat) < 1e-9 && P().call && P().call.mid === ms[0][0] && P().call.name === pinName, `Återsamling här skapar en samlingsplats vid passet och kallar alla dit (${JSON.stringify(P().call)})`);
    await popPin(B);
    await B.click('.leaflet-popup [data-pk="meet"][data-d="k2"]'); await W(B, 600);
    check(P().drives.k2.meet === ms[0][0] && Object.keys(P().meets).length === 1, 'Samling här efter såten väljer passet som samlingsplats efter nästa såt, utan att skapa en till');
    // Såtens namn på kartan
    const lbl = (Q, t) => Q.evaluate(t => { let r = null; __fk.planLayer().eachLayer(l => { const e = l.getElement && l.getElement(); if(e && e.classList.contains('plan-lbl') && e.textContent.includes(t)) r = {tap:e.classList.contains('leaflet-interactive')}; }); return r; }, t);
    const tapLbl = (Q, t) => Q.evaluate(t => { __fk.planLayer().eachLayer(l => { const e = l.getElement && l.getElement(); if(e && e.classList.contains('plan-lbl') && e.textContent.includes(t)) l.fire('click', {latlng:l.getLatLng()}); }); }, t);
    // Planlagret byggs inte om när inget i planen har ändrats, men direkt när planen ändras
    { const mark = () => B.evaluate(() => { let n = 0, all = 0; __fk.planLayer().eachLayer(l => { all++; if(l._jk) n++; l._jk = 1; }); return [n, all]; });
      const [, all0] = await mark(); await B.evaluate(() => __fk.renderAll()); await W(B, 100);
      const [kept] = await mark();
      await B.evaluate(([g, h]) => firebase.database().ref(`groups/${g}/huntPlan/${h}/show/zz`).set(true), [gid, hid]); await W(B, 400);
      const [kept2] = await mark();
      await B.evaluate(([g, h]) => firebase.database().ref(`groups/${g}/huntPlan/${h}/show/zz`).remove(), [gid, hid]); await W(B, 400);
      check(all0 > 0 && kept === all0 && kept2 === 0, `planen på kartan ritas bara om när planen ändras (${all0} lager, ${kept} kvar efter omritning, ${kept2} kvar efter ändring)`); }
    check((await lbl(B, 'Såt Syd') || {}).tap && !((await lbl(C, 'Såt Syd')) || {tap:true}).tap, 'såtens namn på kartan går att trycka på för jaktledaren, inte för gästen');
    await tapLbl(B, 'Såt Syd'); await W(B, 300);
    check(await B.locator('.leaflet-popup .drive-pp [data-dk="start"]').count() === 1 && await B.locator('.leaflet-popup .drive-pp [data-dk="next"]').count() === 0 && await B.inputValue('.leaflet-popup select[data-dk="meet"]') === ms[0][0], 'såtens ruta har Starta såten och visar samlingsplatsen efter den');
    await B.screenshot({path:shot('b_drive_pop.png')});
    await B.click('.leaflet-popup [data-dk="start"]'); await W(B, 800);
    check(P().cur && P().cur.on && P().cur.did === 'k2' && !P().next, 'Starta såten i såtens ruta på kartan');
    await tapLbl(B, 'Såt Långt bort'); await W(B, 300);
    check(await B.locator('.leaflet-popup .drive-pp [data-dk="start"]').count() === 0 && await B.locator('.leaflet-popup .drive-pp [data-dk="next"]').count() === 1, 'medan en såt pågår kan en annan bara göras till nästa, inte startas');
    await B.click('.leaflet-popup [data-dk="next"]'); await W(B, 600);
    check(P().next === 'k3', 'Gör till nästa såt i såtens ruta');
    const callT = (P().call || {}).t || 0;   // när såten startade togs den förra återsamlingen bort
    await tapLbl(B, 'Såt Syd'); await W(B, 300);
    await B.click('.leaflet-popup [data-dk="stop"]'); await W(B, 150); await B.click('.leaflet-popup [data-dk="stop"]'); await W(B, 900);
    check(!P().cur.on && P().call && P().call.mid === ms[0][0] && P().call.t > callT, 'Bryt såten i såtens ruta, och alla kallas till samlingsplatsen');
    // Placera skyttar: alla jaktens pass med full styrka, även utanför den valda såten
    await B.evaluate(([g, h]) => __fk.planMapStart(__fk.cloud.groups[g], h, 'k3'), [gid, hid]); await W(B, 600);
    check(await B.evaluate(k => { const e = __fk.map.getContainer(); const m = __fk.findMarker(k); return e.classList.contains('drive-focus') && !!m && m.getElement().classList.contains('pin-in'); }, pA), 'i Placera skyttar syns passen med full styrka även utanför den valda såten');
    await B.evaluate(() => { const t = __fk.state().types.find(x => x.id === 't-pass'); t.visible = false; __fk.renderAll(); }); await W(B, 400);
    check(await B.locator('.pm-icon.lone').count() >= 1 && (await B.locator('.pm-icon.lone .pm-lbl').allInnerTexts()).length >= 1, 'är passnålarna avslagna under Kartlager syns de lediga passen ändå i Placera skyttar');
    await B.evaluate(() => { const t = __fk.state().types.find(x => x.id === 't-pass'); t.visible = true; __fk.renderAll(); }); await W(B, 300);
    await B.evaluate(() => __fk.planMapStop(false)); await W(B, 300);
    await B.evaluate(([g, h, p]) => Promise.all(['drives', 'cur', 'call', 'next', 'meets'].map(k => firebase.database().ref(`groups/${g}/huntPlan/${h}/${k}`).set(p[k] || null)).concat([firebase.database().ref(`groups/${g}/huntMsg/${h}`).remove()])), [gid, hid, pl0]); await W(C, 600);
    for(const Q of [A, B, C]) await Q.evaluate(() => { __fk.map.closePopup(); const m = __fk.msgPlain(); for(const k of Object.keys(m)) delete m[k]; }); }
  await C.context().setGeolocation({latitude:58.72, longitude:14.61, accuracy:12});
  await C.evaluate(() => __fk.showMe(58.72, 14.61, 12)); await W(C, 600);
  // ---- Jag deltar: positionen delas automatiskt ----
  const hp = () => decPos(gid, hid, (data.groups[gid].huntPos || {})[hid]);   // avkrypterade
  await W(C, 900);
  check(hp()['anon-carl'] && await C.isChecked('#shareToggle') && (await C.innerText('#paneJakt')).includes('delas automatiskt'), 'gästen som gått med via jaktkoden delar sin position automatiskt under jakten');
  await team(A, 'jakt');
  check(!(await A.isChecked('#shareToggle')) && !hp().alice && (await A.innerText('#paneJakt')).includes('Carl Gäst (gäst)'), 'Alice har inte svarat och delar inte, men ser att gästen deltar');
  await A.evaluate(() => { window.__toasts = []; const t = document.getElementById('toast'); new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, {childList:true, characterData:true, subtree:true}); });
  await A.click(`[data-j="rsvp"][data-h="${hid}"]`); await W(A, 900);
  const rs = () => ((data.groups[gid].huntRsvp || {})[hid] || {});
  check(rs().alice && rs().alice.name === 'Alice Test' && await A.isChecked('#shareToggle') && hp().alice, 'Alice trycker Jag deltar: svaret sparas och positionen delas direkt eftersom jakten pågår');
  await waitFor(async () => await A.evaluate(() => window.__toasts.length), 3000);   // vänta på aviseringen
  await W(A, 1200);   // och en stund till, om en andra skulle komma
  { const ts = await A.evaluate(() => window.__toasts); check(ts.length === 1 && ts[0].startsWith('Du deltar'), `bara en avisering när man trycker Jag deltar under jakten: ${JSON.stringify(ts)}`); }
  check((await B.innerText('#paneJakt')).toUpperCase().includes('DELTAR (2)') && (await B.innerText('#paneJakt')).includes('Alice Test, Carl Gäst (gäst)'), 'jaktledaren ser vilka som deltar');
  const rw = await C.evaluate(([g, h]) => firebase.database().ref('groups/' + g + '/huntRsvp/' + h + '/bob').set({name:'Bob', t:Date.now()}).then(() => 'ok', () => 'denied'), [gid, hid]);
  const rw2 = await B.evaluate(([g, h]) => firebase.database().ref('groups/' + g + '/huntRsvp/' + h + '/alice').set({name:'Fejk', t:Date.now()}).then(() => 'ok', () => 'denied'), [gid, hid]);
  check(rw === 'denied' && rw2 === 'denied', 'man kan bara svara för sig själv');
  // ---- Telefonnummer: delas med deltagarna i jakter man deltar i ----
  await go(A, 'konto');
  check(await A.isVisible('#phNum') && (await A.inputValue('#phNum')) === '070-999 88 77' && !(await A.isChecked('#phShare')), 'Mitt konto har fält för telefonnummer (med det flyttade numret) och val för att dela det');
  await A.fill('#phNum', 'ring mig'); await A.check('#phShare', {force:true}); await A.click('[data-j="phone-save"]'); await W(A, 300);
  const aPh = async () => JSON.parse(await A.evaluate(() => localStorage.getItem('jk.phone.alice')) || '{}');
  check((await aPh()).phone === '070-999 88 77' && (await A.innerText('#toast')).includes('siffror'), 'ett ogiltigt nummer sparas inte');
  await A.fill('#phNum', '070-111 22 33'); await A.click('[data-j="phone-save"]'); await W(A, 700);
  const php = () => ((data.groups[gid].huntPhone || {})[hid] || {});
  check((await aPh()).phone === '070-111 22 33' && (await aPh()).share === true && !(data.profiles || {}).alice && php().alice && php().alice.phone === '070-111 22 33' && php().alice.name === 'Alice Test', 'Alice sparar och delar sitt nummer: det sparas bara på enheten och läggs i jakten hon deltar i');
  await go(C, 'konto'); await C.fill('#phNum', '+46 70 444 55 66'); await C.check('#phShare', {force:true}); await C.click('[data-j="phone-save"]'); await W(C, 700);
  check(php()['anon-carl'] && php()['anon-carl'].phone === '+46 70 444 55 66', 'gästen Carl delar sitt nummer i jakten');
  await team(A, 'jakt'); await W(A, 300);
  check(await A.locator('.rsvp-list a.tel[href="tel:+46704445566"]').count() === 1 && (await A.innerText('.rsvp-list')).includes('+46 70 444 55 66'), 'Alice ser Carls nummer i deltagarlistan och kan ringa');
  await team(B, 'jakt'); await W(B, 300);
  const bPh = await B.evaluate(([g, h]) => firebase.database().ref(`groups/${g}/huntPhone/${h}`).get().then(() => 'ok', () => 'denied'), [gid, hid]);
  check(bPh === 'ok' && await B.locator('.rsvp-list a.tel').count() === 2, `jaktledaren Bob ser deltagarnas nummer (${bPh})`);
  await C.evaluate(() => __fk.map.closePopup()); await C.locator('.pos-icon').first().click(); await W(C, 300);
  check((await C.getAttribute('.leaflet-popup a[data-tel]', 'href')) === 'tel:0701112233', 'Carl kan ringa Alice från hennes position på kartan');
  await C.evaluate(() => __fk.map.closePopup());
  await go(A, 'konto'); await A.uncheck('#phShare', {force:true}); await A.click('[data-j="phone-save"]'); await W(A, 700);
  check((await aPh()).share === false && !php().alice && php()['anon-carl'], 'slutar Alice dela tas numret bort ur jakten');
  await A.check('#phShare', {force:true}); await A.click('[data-j="phone-save"]'); await W(A, 700);
  check(php().alice && php().alice.phone === '070-111 22 33', 'delar hon igen läggs det tillbaka');
  await team(A, 'jakt'); await team(C, 'jakt');   // tillbaka till jakten, som testerna nedan utgår från
  // ---- Ändra en pågående jakt utan att bryta den ----
  await team(B, 'jakt');
  check(await B.locator(`[data-j="hunt-edit"][data-h="${hid}"]`).count() === 1 && await C.locator('[data-j="hunt-edit"]').count() === 0, 'jaktledaren kan ändra jakten, gästen kan inte');
  const hunt0 = JSON.parse(JSON.stringify(data.groups[gid].hunts[hid]));
  await B.click(`[data-j="hunt-edit"][data-h="${hid}"]`); await W(B, 300);
  check(await B.isDisabled('#hfDay') && await B.isDisabled('#hfStart') && (await B.inputValue('#hfName')) === hunt0.name && await B.isChecked('#hfVilt [data-vilt="radjur"]'), 'formuläret är ifyllt, och datum och start ligger fast medan jakten pågår');
  const newEnd = new Date(hunt0.expires - 60000), hhmm = String(newEnd.getHours()).padStart(2, '0') + ':' + String(newEnd.getMinutes()).padStart(2, '0');
  await B.fill('#hfName', 'Älgjakt, eftermiddag'); await B.fill('#hfEnd', hhmm);
  const hasAlg = await B.locator('#hfVilt [data-vilt="alg"]').count();
  if(hasAlg) await B.check('#hfVilt [data-vilt="alg"]');
  await B.click('#hfOk'); await W(B, 700);
  const hunt1 = data.groups[gid].hunts[hid], newExp = hunt1.expires;
  check(hunt1.name === 'Älgjakt, eftermiddag' && hunt1.code === hunt0.code && hunt1.starts === hunt0.starts && hunt1.created === hunt0.created && newExp === new Date(newEnd.getFullYear(), newEnd.getMonth(), newEnd.getDate(), newEnd.getHours(), newEnd.getMinutes(), 59).getTime(), 'jakten har nytt namn och ny sluttid, men samma kod och start');
  check(!hasAlg || (hunt1.species.alg && hunt1.species.radjur), 'nytt vilt läggs till, det gamla finns kvar');
  check(data.huntCodes[hunt0.code].expires === newExp && data.groups[gid].guests['anon-carl'].expires === newExp, 'jaktkoden och gästens åtkomst följer den nya sluttiden');
  check(hp()['anon-carl'] && ((data.groups[gid].huntPlan || {})[hid] || {}).stands && rs().alice, 'positioner, plan och svar finns kvar efter ändringen');
  await waitFor(async () => (await C.innerText('#paneJakt')).includes('Älgjakt, eftermiddag'), 4000);
  check((await C.innerText('#paneJakt')).includes('Älgjakt, eftermiddag') && await C.isChecked('#shareToggle'), 'gästen ser det nya namnet och delar fortfarande sin position');
  // ---- Krypterade meddelanden ----
  await W(A, 400); await W(B, 400); await W(C, 400);
  const keys = () => data.groups[gid].msgKeys || {};
  const carlKey = Object.values(keys()['anon-carl'] || {})[0];
  check(Object.keys(keys().alice || {}).length === 1 && Object.keys(keys().bob || {}).length === 1 && carlKey && carlKey.hid === hid && carlKey.name === 'Carl Gäst', 'varje deltagare har publicerat sin nyckel, gästens är märkt med jakten');
  const msgs = () => Object.values(((data.groups[gid].huntMsg || {})[hid]) || {});
  await team(B, 'jakt');
  check((await B.locator('#subTabs .stab').allInnerTexts()).join() === 'JAKT,CHATT,OMRÅDEN,MEDLEMMAR,STATISTIK' && await B.isVisible('#btnBell'), `under en pågående jakt har laget fliken Chatt i stället för Planera, och klockan syns (${(await B.locator('#subTabs .stab').allInnerTexts()).join()})`);
  check(await B.locator(`#hc-${gid}-${hid} [data-j="plan"]`).count() === 1, 'planeringen nås med knappen Planera i jakten');
  await team(B, 'chat');
  await B.click(`[data-j="msg-new"][data-h="${hid}"]`); await W(B, 200);
  const opts2 = await B.locator('#msgPeople .checkline').allInnerTexts();
  check(opts2.length === 2 && opts2.some(o => o.includes('Alice Test')) && opts2.some(o => o.includes('Carl Gäst (gäst)')) && await B.isChecked('#msgAll'), `mottagare: alla i jakten, eller valda (${opts2.join(' | ')})`);
  await B.uncheck('#msgAll'); await B.check('[data-to="anon-carl"]'); await B.fill('#msgText', 'Hej Carl, du står på pass 1'); await B.click('#msgSend'); await W(B, 900);
  const m1 = msgs()[0];
  check(msgs().length === 1 && m1.from === 'bob' && m1.to && m1.to['anon-carl'] && !m1.all && Object.keys(m1.keys).length === 2, 'meddelandet till Carl sparas med en nyckel till Carl och en till Bob');
  check(!JSON.stringify(data).includes('Hej Carl') && !JSON.stringify(data).includes('pass 1'), 'texten finns inte i klartext någonstans i databasen');
  await W(C, 600);
  check((await C.locator('#subTabs .stab').allInnerTexts()).map(t => t.replace(/\d+$/, '')).join() === 'JAKT,CHATT' && (await C.innerText('#sub-chat')).includes('1') && await C.isVisible('#btnBell.on') && (await C.innerText('#btnBell')).trim() === '1', 'gästen har flikarna Jakt och Chatt, och ser en markering för ett oläst meddelande på fliken och på klockan');
  await C.click('#btnBell'); await W(C, 300);
  check((await C.getAttribute('#sub-chat', 'aria-selected')) === 'true' && (await C.innerText('#paneJakt')).includes('Hej Carl, du står på pass 1'), 'klockan öppnar chatten, och Carl kan läsa meddelandet till honom');
  check(!(await C.isVisible('#btnBell.on')) && !(await C.innerText('#sub-chat')).includes('1'), 'när chatten är öppen är meddelandet läst och markeringarna borta');
  check(!(await A.innerText('#paneJakt')).includes('Hej Carl') && (await A.evaluate(() => Object.values(__fk.msgPlain()).filter(Boolean).filter(p => p.text).length)) === 0, 'Alice ser inte meddelandet, och kan inte låsa upp det');
  await B.click(`[data-j="msg-new"][data-h="${hid}"]`); await W(B, 200);
  await B.fill('#msgText', 'Samling vid bilarna 15.00'); await B.click('#msgSend'); await W(B, 900);
  await W(A, 600);
  check((await A.innerText('#toast')).includes('Meddelande från Bob Test: Samling vid bilarna'), `mottagaren får en avisering: ${await A.innerText('#toast')}`);
  await team(A, 'jakt'); await W(A, 200);
  check(await A.isVisible('#btnBell.on') && (await A.innerText('#sub-chat')).includes('1') && (await A.innerText(`#hc-${gid}-${hid}`)).includes('Chatt (1 olästa)'), 'Alice ser markeringen på klockan, på fliken Chatt och i jakten');
  await team(A, 'chat'); await W(A, 200);
  check((await A.innerText('#paneJakt')).includes('Samling vid bilarna 15.00') && (await C.innerText('#paneJakt')).includes('Samling vid bilarna 15.00') && msgs().some(m => m.all) && !(await A.isVisible('#btnBell.on')), 'meddelande till alla: Alice och Carl kan läsa det, och det är läst när chatten visas');
  check((await A.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('jk.msgRead.alice') || '{}')).length)) >= 1, 'vilka meddelanden som är lästa sparas på enheten');
  await C.click(`[data-j="msg-reply"][data-h="${hid}"][data-u="bob"] >> nth=0`); await W(C, 200);
  check(!(await C.isChecked('#msgAll')) && await C.isChecked('[data-to="bob"]'), 'Svara väljer avsändaren som mottagare');
  check((await C.innerText('#msgForm')).toLowerCase().includes('svarar på') && (await C.innerText('#msgForm .msg-q')).includes('Hej Carl, du står på pass 1'), 'svarsformuläret visar meddelandet man svarar på');
  await C.fill('#msgText', 'Uppfattat, jag går dit nu'); await C.click('#msgSend'); await W(C, 900); await W(B, 500);
  { const mids = Object.entries(data.groups[gid].huntMsg[hid]), first = mids.find(([, m]) => m.from === 'bob' && m.to && m.to['anon-carl']), rep = mids.find(([, m]) => m.from === 'anon-carl');
    check(rep && first && rep[1].re === first[0] && !JSON.stringify(rep[1]).includes('Hej Carl'), 'svaret sparas med en hänvisning till meddelandet, utan dess text');
    const q = await B.innerText(`#msg-${rep[0]} .msg-q`);
    check(q.includes('Du') && q.includes('Hej Carl, du står på pass 1'), `Bob ser vilket meddelande Carl svarade på (${q.replace(/\n/g, ' ')})`);
    await B.click(`#msg-${rep[0]} .msg-q`); await W(B, 200);
    check(await B.locator(`#msg-${first[0]}.flash`).count() === 1, 'ett tryck på citatet visar meddelandet det svarar på'); }
  check((await B.innerText('#paneJakt')).includes('Uppfattat, jag går dit nu') && !(await A.innerText('#paneJakt')).includes('Uppfattat'), 'gästens svar når Bob men inte Alice');
  await A.screenshot({path:shot('a_msg.png')}); await C.screenshot({path:shot('c_msg.png')});
  // Gamla enheters nycklar: Bobs egen gamla nyckel tas bort, och ingen krypterar till Alices gamla
  const old = Date.now() - 100 * 864e5, okKey = Object.values(keys().bob)[0].k;
  await B.evaluate(([g, k, t]) => firebase.database().ref(`groups/${g}/msgKeys/bob/dgammal`).set({k, name:'Bob Test', t}), [gid, okKey, old]);
  await A.evaluate(([g, k, t]) => firebase.database().ref(`groups/${g}/msgKeys/alice/dgammal`).set({k, name:'Alice Test', t}), [gid, okKey, old]); await W(B, 900);
  const aliceDevs = await B.evaluate(([g, h]) => __fk.msgPeopleFor(g, h).find(p => p.uid === 'alice').devices.length, [gid, hid]);
  check(!(keys().bob || {}).dgammal && aliceDevs === 1, `Bobs app tar bort hans gamla enhets nyckel och krypterar inte till Alices gamla (${aliceDevs} enhet)`);
  // En öppen nålruta hos Bob stängs inte när Carl skickar ett meddelande
  await B.evaluate(() => __fk.map.setView([58.72, 14.6], 15, {animate:false})); await W(B, 300);
  await B.evaluate(() => { let m = null; __fk.map.eachLayer(l => { if(l.pinId && !m) m = l; }); m.openPopup(); }); await W(B, 300);
  const popBefore = await B.locator('.leaflet-popup').count();
  await C.click(`[data-j="msg-new"][data-h="${hid}"]`); await W(C, 200); await C.fill('#msgText', 'Jag ser en räv'); await C.click('#msgSend'); await W(C, 900); await W(B, 600);
  check(popBefore === 1 && await B.locator('.leaflet-popup').count() === 1 && (await B.innerText('#paneJakt')).includes('Jag ser en räv'), 'Bobs öppna nålruta ligger kvar när ett nytt meddelande kommer');
  await B.evaluate(() => __fk.map.closePopup());
  // Försök att lura systemet
  const fake = await A.evaluate(([g, h, m]) => Promise.all([
    firebase.database().ref(`groups/${g}/huntMsg/${h}/mfake1`).set(Object.assign({}, m, {from:'bob', t:Date.now()})).then(() => 'ok', () => 'denied'),
    firebase.database().ref(`groups/${g}/huntMsg/${h}/${m.mid}`).set(Object.assign({}, m, {from:'alice'})).then(() => 'ok', () => 'denied')]),
    [gid, hid, Object.assign({mid:Object.keys(data.groups[gid].huntMsg[hid])[0]}, msgs()[0])]);
  check(fake.join() === 'denied,denied', `man kan inte skriva i någon annans namn eller ändra ett meddelande (${fake})`);
  // Alice kopierar Bobs krypterade meddelande till alla och skickar det som sitt eget: det går inte att läsa som Alices
  const allMsg = msgs().find(m => m.all), copy = Object.assign({}, allMsg, {from:'alice', name:'Alice Test', t:Date.now()});
  delete copy.mid;
  const cp = await A.evaluate(([g, h, m]) => firebase.database().ref(`groups/${g}/huntMsg/${h}/mcopy1`).set(m).then(() => 'ok', () => 'denied'), [gid, hid, copy]); await W(C, 700);
  const ctx2 = await C.innerText('#paneJakt');
  check(cp === 'ok' && ctx2.includes('Kunde inte bekräfta avsändaren'), 'ett kopierat meddelande avslöjas: avsändaren kan inte bekräftas');
  // Chatten på telefonen: skrivfältet syns längst ned medan listan rullar, och Skicka går till alla
  await C.setViewportSize({width:390, height:844}); await W(C, 300);
  await team(C, 'chat'); await C.evaluate(() => __fk.setSheet('half')); await W(C, 500);
  { const r = await C.evaluate(() => { const b = document.querySelector('.chat-bar').getBoundingClientRect(), p = document.getElementById('pBody').getBoundingClientRect(); return {barTop:b.top, bar:b.bottom, bodyTop:p.top, body:p.bottom}; });
    check(r.bar <= r.body + 1 && r.barTop >= r.bodyTop && r.bar > r.body - 40, `skrivfältet syns längst ned i chatten på telefonen (${JSON.stringify(r)})`); }
  await C.evaluate(() => { document.getElementById('pBody').scrollTop = 0; }); await W(C, 100);
  { const r = await C.evaluate(() => { const b = document.querySelector('.chat-bar').getBoundingClientRect(), p = document.getElementById('pBody').getBoundingClientRect(); return {bar:b.bottom, body:p.bottom}; });
    check(r.bar <= r.body + 1 && r.bar > r.body - 40, `skrivfältet ligger kvar längst ned när man rullar upp i chatten (${JSON.stringify(r)})`); }
  await C.screenshot({path:shot('c_chat_mobil.png')});
  { const ta = `#chatText-${gid}-${hid}`, h0 = await C.evaluate(t => document.querySelector(t).offsetHeight, ta);
    await C.fill(ta, 'rad 1\nrad 2\nrad 3'); await W(C, 100); const h1 = await C.evaluate(t => document.querySelector(t).offsetHeight, ta);
    check(h0 <= 46 && h1 > h0 && h1 <= 122, `skrivfältet är en rad högt och växer med texten (${h0} → ${h1} px)`); }
  // Telefonens navigeringsknappar: appen får kantmåttet från Capacitor, och panel, skrivfält och knappar hamnar ovanför
  await C.evaluate(() => { document.documentElement.style.setProperty('--safe-area-inset-bottom', '48px'); document.documentElement.style.setProperty('--safe-area-inset-top', '30px'); }); await W(C, 500);
  { const r = await C.evaluate(() => { const R = s => document.querySelector(s).getBoundingClientRect(); return {bar:R('.chat-bar').bottom, body:R('#pBody').bottom, panel:R('#panel').top, fab:R('#btnAdd').bottom, ctrls:R('.ctrls').top, h:innerHeight}; });
    check(r.bar <= r.h - 48 + 1 && r.body <= r.h - 48 + 1 && r.bar > r.body - 40 && r.fab <= r.panel && r.ctrls >= 30, `med navigeringsknappar längst ned ligger skrivfältet, panelens innehåll och knapparna ovanför dem (${JSON.stringify(r)})`); }
  await C.evaluate(() => __fk.setSheet('half')); await W(C, 500);
  { const r = await C.evaluate(() => { const f = document.getElementById('btnAdd').getBoundingClientRect(), p = document.getElementById('panel').getBoundingClientRect();
      const vis = [...document.querySelectorAll('.ctrls .ctrl')].filter(b => b.offsetParent), bad = vis.filter(b => { const r = b.getBoundingClientRect(); return r.bottom > p.top || r.left < 0 || (r.bottom > f.top && r.top < f.bottom && r.right > f.left && r.left < f.right); });
      return {n:vis.length, sos:vis.some(b => b.id === 'btnSos'), bad:bad.map(b => b.id)}; });
    check(r.n >= 8 && r.sos && !r.bad.length, `kartknapparna, även SOS, syns ovanför plusknappen och panelen när panelen är halvöppen (${JSON.stringify(r)})`); }
  await C.screenshot({path:shot('c_chat_navknappar.png')});
  await C.evaluate(() => { document.documentElement.style.removeProperty('--safe-area-inset-bottom'); document.documentElement.style.removeProperty('--safe-area-inset-top'); }); await W(C, 300);
  await C.fill(`#chatText-${gid}-${hid}`, 'Jag är på plats'); await C.click('.chat-bar [data-j="chat-send"]'); await W(C, 900); await W(A, 600);
  check(msgs().some(m => m.all && m.from === 'anon-carl') && (await A.innerText('#paneJakt')).includes('Jag är på plats') && (await C.inputValue(`#chatText-${gid}-${hid}`)) === '', 'Skicka i chatten går till alla i jakten, och fältet töms');
  // Medan Carl skriver ritas chatten om (nytt meddelande, omritning): skrivfältet byts inte ut, så tangentbordet tappar inget
  { const ta = `#chatText-${gid}-${hid}`;
    await C.click(ta); await C.keyboard.type('Hej'); await C.evaluate(t => { const e = document.querySelector(t); window.__ta = e; e.setSelectionRange(1, 1); }, ta);
    await B.click(`[data-j="msg-new"][data-h="${hid}"]`); await W(B, 200); await B.fill('#msgText', 'Vi går om fem minuter'); await B.click('#msgSend'); await W(B, 900); await W(C, 700);
    await C.evaluate(() => { for(let i = 0; i < 5; i++) __fk.renderAll(); }); await W(C, 200);
    const r = await C.evaluate(t => { const e = window.__ta; return {same:document.querySelector(t) === e, live:e.isConnected, focus:document.activeElement === e, v:e.value, s:e.selectionStart, n:document.querySelectorAll('#paneJakt .chat-bar').length}; }, ta);
    check(r.same && r.live && r.focus && r.v === 'Hej' && r.s === 1 && r.n === 1 && (await C.innerText('#paneJakt')).includes('Vi går om fem minuter'), `skrivfältet ligger kvar med text, markör och fokus när chatten ritas om, och det nya meddelandet syns (${JSON.stringify(r)})`);
    await C.keyboard.type('X');
    check((await C.inputValue(ta)) === 'HXej', 'man kan fortsätta skriva där markören stod');
    await C.fill(ta, ''); await C.evaluate(() => document.activeElement.blur()); }
  // Panelen ritas inte om i onödan, och inte medan ett finger ligger på skärmen (då byttes knappen ut under fingret)
  await team(C, 'jakt'); await W(C, 300);
  { const same = await C.evaluate(() => { const b = document.querySelector('#paneJakt button'); __fk.renderAll(); __fk.renderAll(); return !!b && b.isConnected; });
    check(same, 'är innehållet oförändrat byts panelens knappar inte ut när allt ritas om');
    await C.evaluate(([g, h]) => { window.__btn = document.querySelector('#paneJakt button'); window.dispatchEvent(new PointerEvent('pointerdown'));
      const x = __fk.cloud.groups[g].hunts[h]; window.__oldName = x.name; x.name = x.name + ' (ändrad)'; __fk.scheduleRender(); }, [gid, hid]); await W(C, 500);
    const held = await C.evaluate(() => window.__btn.isConnected && !document.getElementById('paneJakt').innerText.includes('(ändrad)'));
    await C.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup'))); await W(C, 400);
    const after = await C.evaluate(([g, h]) => { const r = !window.__btn.isConnected && document.getElementById('paneJakt').innerText.includes('(ändrad)'); __fk.cloud.groups[g].hunts[h].name = window.__oldName; __fk.renderAll(); return r; }, [gid, hid]);
    check(held && after, `medan fingret ligger på skärmen väntar omritningen, och när det lyfts ritas panelen om (${held}, ${after})`); }
  await team(C, 'chat'); await W(C, 300);
  // ---- Meshtastic: meddelanden, position och nödlarm via Meshtastic-appen ----
  await C.evaluate(() => { window.__mesh = []; document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a'); if(a && a.href.startsWith('meshtastic:')){ e.preventDefault(); window.__mesh.push(a.href); } }, true);
    window.__toasts = []; const t = document.getElementById('toast'); new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, {childList:true, characterData:true, subtree:true}); });
  const meshLast = async () => { const u = await C.evaluate(() => window.__mesh[window.__mesh.length - 1] || ''); if(!u) return null; const q = new URL(u.replace('meshtastic://', 'https://')); return {host:q.host, path:q.pathname, key:q.searchParams.get('contactKey'), text:q.searchParams.get('message'), n:await C.evaluate(() => window.__mesh.length)}; };
  await C.evaluate(() => __fk.setTab('konto')); await W(C, 200);
  check(!(await C.isVisible('#meshOn')) && !(await C.evaluate(() => !!document.querySelector('.mesh-tg'))), 'på en dator finns inget Meshtastic-val (det kräver Android)');
  await C.evaluate(() => { __fk.MESH.force = true; __fk.renderAll(); }); await W(C, 200);
  check(await C.isVisible('#meshOn') && !(await C.isChecked('#meshOn')) && !(await C.isVisible('#meshCh')), 'Mitt konto har valet Jag har en Meshtastic-radio, avslaget från början');
  await C.check('#meshOn'); await W(C, 200);
  check(await C.isVisible('#meshCh') && (await st(C)).settings.mesh.on === true, 'med Meshtastic påslaget kan man välja kanal, och valet sparas');
  await C.selectOption('#meshCh', '2'); await W(C, 150);
  check((await st(C)).settings.mesh.ch === 2, 'kanalen sparas');
  await team(C, 'chat'); await W(C, 200);
  check(await C.isVisible('.chat-bar .mesh-tg') && (await C.getAttribute('.chat-bar .mesh-tg', 'aria-pressed')) === 'false' && await C.isVisible('.chat-bar [data-j="msg-new"]'), 'chatten har knappen för Meshtastic, och skickar via internet tills man väljer den');
  await C.click('.chat-bar .mesh-tg'); await W(C, 200);
  { const ta = `#chatText-${gid}-${hid}`;
    check((await C.getAttribute('.chat-bar .mesh-tg', 'aria-pressed')) === 'true' && (await C.getAttribute(ta, 'placeholder')).includes('Meshtastic, kanal 2') && (await C.getAttribute(ta, 'maxlength')) === '200' && await C.isVisible('.chat-bar [data-j="mesh-pos"]') && !(await C.isVisible('.chat-bar [data-j="msg-new"]')) && (await st(C)).settings.mesh.via === 'mesh', 'via Meshtastic: fältet säger kanal 2, högst 200 tecken, och knappen för mottagare blir Skicka min position');
    await C.screenshot({path:shot('c_chat_meshtastic.png')});
    const n0 = msgs().length;
    await C.fill(ta, 'Älg på väg mot pass 3 🦌'); await C.click('.chat-bar [data-j="chat-send"]'); await W(C, 500);
    const u = await meshLast();
    check(u && u.host === 'meshtastic' && u.path === '/messages' && u.key === '2^all' && u.text === 'Älg på väg mot pass 3 🦌' && msgs().length === n0 && (await C.inputValue(ta)) === '', `Skicka öppnar Meshtastic-appen med texten i kanal 2, skickar inget via internet och tömmer fältet (${JSON.stringify(u)})`);
    await C.fill(ta, 'ö'.repeat(110)); await C.click('.chat-bar [data-j="chat-send"]'); await W(C, 300);
    check((await meshLast()).n === 1 && (await C.evaluate(() => window.__toasts)).some(t => t.includes('För långt för Meshtastic') && t.includes('220')) && (await C.inputValue(ta)).length === 110, 'en text över 200 byte (å, ä, ö räknas som två) skickas inte, och fältet behåller texten');
    await C.fill(ta, ''); }
  await C.evaluate(() => __fk.showMe(58.72, 14.61, 8)); await C.click('.chat-bar [data-j="mesh-pos"]'); await W(C, 300);
  { const u = await meshLast();
    check(u.n === 2 && u.key === '2^all' && u.text.startsWith('Position Carl') && /58\.72000, 14\.61000 \(±\d+ m\)/.test(u.text) && /SWEREF N \d{7} E \d{6}/.test(u.text) && u.text.includes('https://maps.google.com/?q=58.72000,14.61000') && await C.evaluate(t => __fk.utf8Len(t) <= 200, u.text), `Skicka min position öppnar Meshtastic med koordinater, SWEREF 99 TM och kartlänk (${u.text})`); }
  check(await C.evaluate(() => { const s = __fk.meshFit('å'.repeat(150)); return __fk.utf8Len(s) <= 200 && s.endsWith('…') && __fk.meshFit('🦌'.repeat(60)).length % 2 === 1; }), 'för lång text kortas till 200 byte utan att klippa mitt i ett tecken');
  // Formuläret Nytt meddelande: välj internet eller Meshtastic
  await C.click('.chat-bar .mesh-tg'); await W(C, 200);
  await C.click('.chat-bar [data-j="msg-new"]'); await W(C, 200);
  check(await C.isChecked('input[name="msgVia"][value="net"]') && !(await C.isDisabled('#msgAll')), 'Nytt meddelande har valet Skicka via, med internet förvalt när chatten skickar via internet');
  await C.check('input[name="msgVia"][value="mesh"]'); await W(C, 100);
  check(await C.isDisabled('#msgAll') && (await C.getAttribute('#msgText', 'maxlength')) === '200' && (await C.innerText('#msgNote')).includes('200 byte') && (await st(C)).settings.mesh.via === 'mesh', 'via Meshtastic går det till alla på kanalen: mottagarna kan inte väljas och texten är högst 200 byte');
  { const n0 = msgs().length;
    await C.fill('#msgText', 'Samling vid bilarna'); await C.click('#msgSend'); await W(C, 400);
    const u = await meshLast();
    check(u.n === 3 && u.text === 'Samling vid bilarna' && msgs().length === n0 && !(await C.isVisible('#msgForm')), 'formuläret öppnar Meshtastic med texten och stängs'); }
  // Nödlarm: välj jaktlaget (internet), Meshtastic eller båda
  await C.click('#btnSos'); await W(C, 200);
  check(await C.isChecked('#sosNet') && await C.isChecked('#sosMesh') && (await C.innerText('.modal')).includes('Meshtastic, kanal 2'), 'nödlarmet går som standard både till jaktlaget och via Meshtastic');
  await C.uncheck('#sosNet'); await C.click('#sosSend'); await W(C, 500);
  { const u = await meshLast(), s = (data.groups[gid].sos || {})['anon-carl'];
    check(u.n === 4 && u.text.startsWith('SOS! Carl') && u.text.includes('58.72000, 14.61000') && u.text.includes('Ring 112') && !s && await C.isVisible('#sosBar') && (await C.innerText('#sosBar')).includes('via Meshtastic'), `bara Meshtastic: appen öppnas med SOS och position, inget larm via internet, och raden visar att larmet är skickat (${u.text})`); }
  await C.click('#sosBar [data-sos="ok"]'); await W(C, 200);
  check(await C.isChecked('#sosOkMesh'), 'Jag är OK frågar om ”Jag är OK” också ska skickas via Meshtastic');
  await C.click('#sosOk'); await W(C, 300);
  { const u = await meshLast(); check(u.n === 5 && u.text.startsWith('OK: Carl') && !(await C.isVisible('#sosBar')) && !(await C.evaluate(() => document.getElementById('btnSos').classList.contains('on'))), 'Jag är OK skickar OK via Meshtastic och tar bort raden'); }
  await C.evaluate(() => { const s = __fk.state().settings; s.mesh = {on:false, ch:0, via:'net'}; __fk.MESH.force = false; __fk.renderAll(); }); await W(C, 200);
  check(!(await C.isVisible('.chat-bar .mesh-tg')), 'stängs Meshtastic av försvinner valet i chatten');
  check(!C.errs.length, `inga JS-fel med Meshtastic: ${C.errs.slice(0, 3)}`);
  await C.setViewportSize({width:1280, height:900}); await W(C, 300);
  await team(B, 'jakt'); await team(C, 'jakt');
  // ---- Positioner ----
  { const st = await A.evaluate(() => ({sh:__fk.cloud.sharing, auto:__fk.cloud.autoShared, vis:!document.getElementById('btnPocket').hidden}));
    check(st.sh && st.auto && st.vis, `Alice delar redan automatiskt (hon deltar), och då finns Fickläge-knappen på kartan (${JSON.stringify(st)})`); }
  await team(A, 'jakt'); await A.locator('#shareToggle').check({force:true}); await W(A, 900);
  check(hp().alice && Math.abs(hp().alice.lat - 58.72) < 1e-6 && !data.groups[gid].positions, 'Alice delar sin position i den pågående jakten');
  // Krypterat: databasen har bara e (chiffertext), k (nyckelns id) och t. Nyckeln finns bara krypterad till enheterna.
  { const raw = data.groups[gid].huntPos[hid].alice, hk = (data.groups[gid].huntKey || {})[hid] || {}, j = JSON.stringify(data.groups[gid].huntPos[hid]) + JSON.stringify(data.groups[gid].huntTrail || {});
    check(Object.keys(raw).sort().join() === 'e,k,t' && raw.k === hk.kid && !/58\.72|14\.61|Alice|Carl/.test(j), 'positioner och spår ligger krypterade i databasen, utan koordinater eller namn i klartext');
    const devs = Object.values(hk.w || {}).reduce((n, d) => n + Object.keys(d || {}).length, 0);
    check(/^[0-9a-f]{16}$/.test(hk.kid || '') && devs >= 3 && Object.values(hk.w || {}).every(d => Object.values(d).every(x => x.k === hk.kid && x.w.length > 40)), `jaktens nyckel har lämnats över, krypterad, till deltagarnas enheter (${devs})`);
    // När halsbanden har nyckeln låses den: jaktledaren kan inte längre byta den (nödnyckeln används inte)
    await B.evaluate(([g, h]) => __fk.hkLock(__fk.cloud.groups[g], h), [gid, hid]); await W(B, 300);
    const rot = await B.evaluate(([g, h, k]) => firebase.database().ref(`groups/${g}/huntKey/${h}`).update({kid:'fedcba9876543210', prev:k}).then(() => 'ok', () => 'denied'), [gid, hid, hk.kid]);
    check(((data.groups[gid].huntKey || {})[hid] || {}).lock === true && rot === 'denied' && data.groups[gid].huntKey[hid].kid === hk.kid, 'när halsbanden har jaktens nyckel låses den, och jaktledaren kan inte byta den'); }
  // ---- Frågan om positionen får delas via mobilnätet ----
  { const Q = await mkPage(browser, 'alice', undefined, {ask4g:true});
    await go(Q, 'konto'); await Q.click('[data-j="login-google"]');
    await waitFor(async () => await Q.evaluate(() => !!document.getElementById('share4gYes')), 8000);
    const ask = await Q.evaluate(() => { const m = document.querySelector('.modal'); return m ? m.innerText : ''; });
    check(ask.includes('Dela din position via mobilnätet?') && ask.includes('bara de som är med i jakten kan läsa den') && ask.includes('Ja, dela') && !(await Q.evaluate(() => __fk.cloud.sharing)), 'jägaren får frågan om att dela via mobilnätet när jakten startar, och inget delas innan hen svarat');
    await Q.click('#share4gNo'); await W(Q, 600);
    const n1 = await Q.evaluate(() => ({sh:__fk.cloud.sharing, v:localStorage.getItem('jk.share4g'), c:document.getElementById('popShare4g').checked, note:document.getElementById('share4gNote').textContent, modal:!!document.querySelector('.modal')}));
    check(!n1.sh && n1.v === 'no' && !n1.c && n1.note.includes('Delas inte') && !n1.modal, `svarar hen nej delas positionen inte, svaret sparas och syns under Inställningar (${JSON.stringify(n1)})`);
    await Q.evaluate(() => { const c = document.getElementById('popShare4g'); c.checked = true; c.dispatchEvent(new Event('change', {bubbles:true})); }); await W(Q, 900);
    const n2 = await Q.evaluate(() => ({sh:__fk.cloud.sharing, v:localStorage.getItem('jk.share4g'), note:document.getElementById('share4gNote').textContent}));
    check(n2.sh && n2.v === 'yes' && n2.note.includes('Delas när en jakt'), `slår hen på valet under Inställningar börjar positionen delas (${JSON.stringify(n2)})`);
    await Q.evaluate(() => __fk.stopSharing(true));
    for(let i = subs.length - 1; i >= 0; i--) if(subs[i].page === Q) subs.splice(i, 1);
    check(!Q.errs.length, 'frågan om mobilnätet: inga JS-fel ' + Q.errs.join(' | '));
    await Q.context().close(); }
  check(await B.locator('.pos-icon').count() === 2 && await C.locator('.pos-icon').count() === 1 && await A.locator('.pos-icon').count() === 1, 'Bob ser Alice och Carl, Carl ser Alice, Alice ser Carl men inte sig själv');
  await C.locator('#shareToggle').check({force:true}); await W(C, 900);
  check(await A.locator('.pos-icon').count() === 1 && (await A.innerText('#posCount')).startsWith('1 person'), 'gästens position syns för laget');
  // Webben (till exempel iPhone): varning, fickläge och återstart
  check(await A.isVisible('#paneJakt .share-warn') && (await A.innerText('#paneJakt .share-warn')).includes('Lås inte telefonen') && await A.isVisible('#paneJakt [data-j="pocket"]'), 'på webben varnar sidan för att låsa telefonen och erbjuder Fickläge');
  await A.click('#paneJakt [data-j="pocket"]'); await W(A, 200);
  check(await A.isVisible('#pocket') && (await A.innerText('#pkStatus')).includes('Positionen delas') && (await A.evaluate(() => getComputedStyle(document.getElementById('pocket')).backgroundColor)) === 'rgb(0, 0, 0)', 'Fickläge visar en svart skärm som säger att positionen delas');
  await A.mouse.click(640, 300); await A.mouse.dblclick(640, 450); await W(A, 100);
  check(await A.evaluate(() => __fk.pocket.on), 'tryck på skärmen låser inte upp fickläget');
  { const t0 = hp().alice.t;
    await A.evaluate(() => { __fk.cloud.lastSent = 0; __fk.gpsPos({coords:{latitude:58.72, longitude:14.61, accuracy:12}}); }); await W(A, 700);
    check(hp().alice.t > t0 && Math.abs(hp().alice.lat - 58.72) < 1e-6, 'i fickläget skickas positionen som vanligt'); }
  // Webben: står man still skickas positionen var 20:e sekund i stället för var 8:e. Rör man sig skickas den direkt igen.
  { const pos = (lat, back) => A.evaluate(([la, b]) => { __fk.cloud.lastSent = Date.now() - b; __fk.gpsPos({coords:{latitude:la, longitude:14.61, accuracy:12}}); return Date.now() - __fk.cloud.lastSent < 1000; }, [lat, back]);
    const base = await A.evaluate(() => ({save:__fk.power.on || __fk.checkedIn(), nat:__fk.NAT.on}));
    await A.evaluate(() => Object.assign(__fk.still, {at:{lat:58.72, lng:14.61}, t:Date.now() - 31000, on:false}));
    const s1 = await pos(58.72001, 9000), on1 = await A.evaluate(() => __fk.still.on);
    const s2 = await pos(58.72002, 20500), s3 = await pos(58.72060, 9000), on3 = await A.evaluate(() => __fk.still.on);
    check(!base.save && !base.nat && on1 && !s1 && s2 && s3 && !on3, `webben: stilla skickas positionen var 20:e sekund, i rörelse var 8:e (${JSON.stringify({base, on1, s1, s2, s3, on3})})`);
    await pos(58.72061, 9000);
    check(!(await A.evaluate(() => __fk.still.on)), 'webben: efter en förflyttning räknas man inte som stilla förrän efter 30 s'); }
  { const k = await A.locator('#pkKnob').boundingBox(), tr = await A.locator('#pkSlide').boundingBox(), y = k.y + k.height / 2;
    await A.mouse.move(k.x + k.width / 2, y); await A.mouse.down(); await A.mouse.move(k.x + tr.width / 2, y, {steps:5}); await A.mouse.up(); await W(A, 150);
    const half = await A.evaluate(() => __fk.pocket.on);
    await A.mouse.move(k.x + k.width / 2, y); await A.mouse.down(); await A.mouse.move(tr.x + tr.width + 30, y, {steps:8}); await A.mouse.up(); await W(A, 300);
    check(half && !(await A.evaluate(() => __fk.pocket.on)) && !(await A.isVisible('#pocket')) && await A.locator('.pos-icon').count() === 1, 'fickläget låses upp först när knappen dras hela vägen åt höger, och kartan ritas igen'); }
  // Fickläge direkt från kartan (månen bland kartknapparna) medan man delar
  await A.evaluate(() => __fk.setSheet('peek')); await W(A, 200);
  check(await A.isVisible('#btnPocket'), 'medan man delar sin position finns Fickläge också som knapp på kartan');
  await A.click('#btnPocket'); await W(A, 200);
  check(await A.evaluate(() => __fk.pocket.on) && await A.isVisible('#pocket'), 'knappen på kartan slår på fickläget');
  await A.evaluate(() => __fk.pocketOff()); await W(A, 200);
  { const t0 = hp().alice.t;
    await A.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => true}); document.dispatchEvent(new Event('visibilitychange')); __fk.webHide.t = Date.now() - 3 * 60000; });
    await A.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => false}); document.dispatchEvent(new Event('visibilitychange')); });
    const back = await A.innerText('#toast');
    await A.context().setGeolocation({latitude:58.72001, longitude:14.61, accuracy:12}); await W(A, 1200);   // den låtsade GPS:en svarar bara när platsen ändras
    check(back.includes('Positionen delades inte på 3 min') && hp().alice.t > t0 && Math.abs(hp().alice.lat - 58.72001) < 1e-7, `när sidan syns igen skickas positionen direkt, och man får veta hur länge den inte delades (${back})`);
    await A.evaluate(() => { __fk.cloud.lastSent = 0; }); await A.context().setGeolocation({latitude:58.72, longitude:14.61, accuracy:12}); await W(A, 1000); }
  // Visa och följ en deltagare på kartan
  await team(B, 'jakt'); await W(B, 300);
  { const chips = await B.locator('#posChips .pos-chip').allInnerTexts();
    check(chips.length === 2 && chips[0].includes('Alice Test') && chips[1].includes('Carl Gäst'), `under Dela min position finns en knapp per person som delar (${chips.map(c => c.split('\n')[0])})`); }
  const ctrB = () => B.evaluate(() => { const c = __fk.map.getCenter(); return [c.lat, c.lng, __fk.map.getZoom()]; });
  const viewB = await ctrB();   // återställs efteråt: testerna nedan lägger observationer där kartan är centrerad
  await B.evaluate(() => __fk.map.setView([58.5, 14.3], 12, {animate:false})); await W(B, 100);
  await B.click('#posChips .pos-chip[data-u="anon-carl"]'); await W(B, 900);
  { const c = await ctrB(), cp = hp()['anon-carl'];
    check(Math.abs(c[0] - cp.lat) < 1e-4 && Math.abs(c[1] - cp.lng) < 1e-4 && c[2] >= 16 && await B.isVisible('.leaflet-popup [data-follow]'), `knappen centrerar kartan på Carl och öppnar hans ruta (${c})`); }
  // Rutan ska vara kvar när positioner kommer in (förut ritades alla markörer om, och rutan stängdes)
  await B.evaluate(([g, h]) => { const P = __fk.cloud.groups[g].huntPos[h]; for(const u of ['alice', 'anon-carl']) if(P[u]) P[u] = Object.assign({}, P[u], {lat:P[u].lat + 0.00001, t:Date.now()}); __fk.renderPositions(); }, [gid, hid]); await W(B, 300);
  check(await B.isVisible('.leaflet-popup [data-follow]') && await B.evaluate(() => __fk.posMarkers()['anon-carl'].isPopupOpen()), 'rutan för Carl är kvar när nya positioner kommer in');
  await B.click('.leaflet-popup [data-follow]'); await W(B, 400);
  check(await B.isVisible('#followChip') && (await B.innerText('#followChip')).includes('Följer Carl Gäst') && await B.locator('#posChips .pos-chip.on[data-u="anon-carl"]').count() === 1, 'Följ visar att kartan följer Carl');
  await B.evaluate(([g, h]) => { const G = __fk.cloud.groups[g]; G.huntPos[h]['anon-carl'] = Object.assign({}, G.huntPos[h]['anon-carl'], {lat:58.7305, lng:14.6205, t:Date.now()}); __fk.renderPositions(); }, [gid, hid]); await W(B, 700);
  { const c = await ctrB(); check(Math.abs(c[0] - 58.7305) < 1e-4 && Math.abs(c[1] - 14.6205) < 1e-4, `kartan följer med när Carl flyttar sig (${c})`); }
  await B.evaluate(() => __fk.map.fire('dragstart')); await W(B, 200);
  check(!(await B.isVisible('#followChip')) && (await B.evaluate(() => __fk.follow.uid)) === null, 'drar man i kartan slutar den följa');
  await B.click('#posChips .pos-chip[data-u="alice"]'); await W(B, 900); await B.click('.leaflet-popup [data-follow]'); await W(B, 300);
  await B.click('#followChip'); await W(B, 200);
  check(!(await B.isVisible('#followChip')) && (await B.evaluate(() => __fk.follow.uid)) === null, 'Sluta i etiketten slutar följa');
  await B.evaluate(v => { __fk.map.closePopup(); __fk.map.setView([v[0], v[1]], v[2], {animate:false}); }, viewB); await W(B, 200);
  // Inte hörd av på 5 minuter: "senast sedd" på kartan, i listan och i rutan. Efter 95 minuter ligger markören kvar
  // (den tas bort först när delningen stoppas eller jakten slutar). Allt i ett synkront steg, så att en ny position
  // från servern (som ritar om kartan) inte hinner emellan.
  { const r = await B.evaluate(([g, h]) => {
      const G = __fk.cloud.groups[g], old = G.huntPos[h]['anon-carl'];
      const q = s => { const e = document.querySelector(s); return e ? e.innerText : ''; };
      const look = min => {
        G.huntPos[h]['anon-carl'] = Object.assign({}, old, {t:Date.now() - min * 60000}); __fk.renderPositions();
        const out = {lost:document.querySelectorAll('.pos-icon.lost').length, ok:document.querySelectorAll('.pos-icon:not(.lost)').length, name:q('.pos-icon.lost .pos-name'), chip:q('#posChips .pos-chip.lost'), cnt:q('#posCount')};
        const m = __fk.posMarkers()['anon-carl']; if(m){ m.openPopup(); out.pop = q('.leaflet-popup'); m.closePopup(); }
        return out; };
      const r = {a:look(7), b:look(95)};
      G.huntPos[h]['anon-carl'] = old; __fk.renderPositions();
      return r; }, [gid, hid]);
    const {a, b} = r;
    check(a.lost === 1 && a.ok === 1 && a.name.includes('sedd för 7 min sedan') && a.chip.includes('senast sedd för 7 min sedan') && a.cnt.includes('En har inte hörts av') && a.pop.includes('Senast sedd för 7 min sedan (kl. '),
      `den som inte hörts av på 5 minuter visas som senast sedd på kartan, i listan och i rutan (${a.name} | ${a.chip.replace('\n', ' ')} | ${a.cnt})`);
    check(b.lost === 1 && b.name.includes('sedd för 1 h 35 min sedan') && b.chip.includes('senast sedd för 1 h 35 min sedan') && (b.pop || '').includes('Senast sedd för 1 h 35 min sedan'),
      `efter 95 minuter ligger markören kvar som senast sedd (${b.name} | ${b.chip.replace('\n', ' ')})`); }
  await B.evaluate(v => { __fk.map.closePopup(); __fk.map.setView([v[0], v[1]], v[2], {animate:false}); }, viewB); await W(B, 200);
  // ---- Spår ----
  const tr = () => (((data.groups[gid].huntTrail || {})[hid] || {}).alice || {});
  check(Object.keys(tr()).length >= 1, 'Alices spårpunkt sparas i jakten');
  // Äldre punkter läggs direkt i databasen (reglerna tar bara emot en ny punkt i taget, se regeltesterna)
  { const now = Date.now(), P = (lat, lng, t) => posEnc(gid, hid, 'alice', t, {lat, lng}, 'trail'); Object.assign(data.groups[gid].huntTrail[hid].alice, {o1:P(58.7150, 14.5950, now - 20 * 60000), o2:P(58.7155, 14.5955, now - 19 * 60000), o3:P(58.7180, 14.5980, now - 10 * 60000), o4:P(58.7185, 14.5985, now - 9 * 60000)}); await pump(); } await W(B, 600);
  const aliceColor = await B.evaluate(() => __fk.personColor('alice'));
  const lines = (P, c) => P.evaluate(c => { let n = 0; __fk.map.eachLayer(l => { if(l instanceof L.Polyline && !(l instanceof L.Polygon) && l.options.color === c) n++; }); return n; }, c);
  const minLat = (P, c) => P.evaluate(c => { let m = 99; __fk.map.eachLayer(l => { if(l instanceof L.Polyline && !(l instanceof L.Polygon) && l.options.color === c) l.getLatLngs().forEach(p => { m = Math.min(m, p.lat); }); }); return m; }, c);
  const bobPin = await B.evaluate(() => getComputedStyle(document.querySelector('.pos-dot')).backgroundColor);
  check(await lines(B, aliceColor) === 3 && Math.abs(await minLat(B, aliceColor) - 58.715) < 1e-6 && bobPin !== 'rgb(26, 115, 232)', 'Bob ser Alices spår i hennes färg (standard 30 min), uppdelat vid glapp i tid');
  const setMin = (P, v) => P.evaluate(v => { const r = document.getElementById('trailMin'); r.value = v; r.dispatchEvent(new Event('input', {bubbles:true})); r.dispatchEvent(new Event('change', {bubbles:true})); }, v);
  await setMin(B, 0); await W(B, 300);
  check(await lines(B, aliceColor) === 0 && (await B.innerText('#trailMinTxt')) === 'Av', 'reglaget på Av döljer spåren');
  await setMin(B, 5); await W(B, 300);
  check(await minLat(B, aliceColor) > 58.719, 'med 5 minuter syns inte punkter som är 10 och 20 minuter gamla');
  await setMin(B, 15); await W(B, 300);
  check(await lines(B, aliceColor) === 2 && Math.abs(await minLat(B, aliceColor) - 58.718) < 1e-6 && (await B.innerText('#trailMinTxt')) === '15 min' && (await st(B)).settings.trailMin === 15, 'med 15 minuter syns spåret från 10 minuter sedan, och valet sparas');
  const forged = await B.evaluate(([g, h]) => firebase.database().ref('groups/' + g + '/huntTrail/' + h + '/alice').push({e:'A'.repeat(60), k:'0123456789abcdef', t:Date.now()}).then(() => 'ok', () => 'denied'), [gid, hid]);
  check(forged === 'denied', 'man kan inte skriva i någon annans spår');
  // ---- Viltobservationer ----
  check(await B.isVisible('#btnObs') && await C.isVisible('#btnObs'), 'kikaren syns under pågående jakt, även för gästen');
  await B.click('#btnObs'); await W(B, 200); await B.click('[data-obs-kind="obs"]'); await W(B, 400); await B.click('#placeOk'); await W(B, 300);
  check(await B.isVisible('#obForm') && (await B.innerText('#obSp')).includes('Rådjur'), 'observationsformuläret öppnas med jaktens vilt');
  await B.selectOption('#obSp', 'Rådjur'); await B.fill('#obN', '2'); await B.fill('#obNote', 'Get och kid'); await B.click('#obForm button[type=submit]'); await W(B, 700);
  const obs = () => Object.values(((data.groups[gid].huntObs || {})[hid]) || {});
  check(obs().length === 1 && obs()[0].sp === 'Rådjur' && obs()[0].n === 2 && obs()[0].by === 'bob' && obs()[0].note === 'Get och kid', 'Bobs observation sparas i jakten');
  await W(C, 400);
  check(await A.locator('.obs-icon').count() === 1 && await C.locator('.obs-icon').count() === 1, 'Alice och gästen Carl ser observationen på kartan');
  check((await A.innerText('#paneJakt')).includes('Get och kid'), 'observationen listas i jaktkortet');
  const bobOid = Object.keys(data.groups[gid].huntObs[hid])[0];
  const cw = await C.evaluate(([g, h, o]) => Promise.all([
    firebase.database().ref('groups/' + g + '/huntObs/' + h).push({sp:'Vildsvin', n:1, lat:58.722, lng:14.61, t:Date.now(), by:'anon-carl', name:'Carl'}).then(() => 'ok', () => 'denied'),
    firebase.database().ref('groups/' + g + '/huntObs/' + h + '/' + o).remove().then(() => 'ok', () => 'denied'),
    firebase.database().ref('groups/' + g + '/huntObs/' + h).push({sp:'Älg', n:1, lat:58.72, lng:14.6, t:Date.now(), by:'bob'}).then(() => 'ok', () => 'denied')]), [gid, hid, bobOid]);
  check(cw.join() === 'ok,denied,denied', `gästen kan lägga in egna observationer men inte ta bort andras eller skriva i någon annans namn (${cw})`);
  await W(A, 400);
  check(await A.locator('.obs-icon').count() === 2, 'Alice ser båda observationerna');
  // ---- Fällt vilt: under samma knapp som viltobservation ----
  await B.click('#btnObs'); await W(B, 200);
  const menu = await B.locator('#obsMenu [data-obs-kind]').allInnerTexts();
  check(await B.isVisible('#obsMenu') && menu.length === 2 && menu[0].includes('Viltobservation') && menu[1].includes('Fällt vilt'), `kikaren ger ett val: ${menu.join(' | ')}`);
  await B.click('[data-obs-kind="kill"]'); await W(B, 400);
  check((await B.innerText('#placeOk')) === 'Viltet fälldes här', 'placeringen säger var viltet fälldes');
  await B.click('#placeOk'); await W(B, 300);
  check((await B.innerText('#obForm')).includes('Kön') && await B.inputValue('#obShooter') === 'Bob Test', 'formuläret för fällt vilt har kön, ålder och skytt (Bob som standard)');
  await B.selectOption('#obSp', 'Rådjur'); await B.selectOption('#obSex', 'f'); await B.selectOption('#obAge', 'ad');
  await B.click('#obForm button[type=submit]'); await W(B, 700);
  const killE = Object.entries(data.groups[gid].huntObs[hid]).find(([, o]) => o.kind === 'kill');
  check(killE && killE[1].sp === 'Rådjur' && killE[1].sex === 'f' && killE[1].age === 'ad' && killE[1].shooter === 'Bob Test' && killE[1].by === 'bob', 'fällt vilt sparas med art, kön, ålder och skytt');
  await W(A, 500);
  const at2 = await A.innerText('#paneJakt');
  check(at2.includes('Rådjur 1') && at2.toUpperCase().includes('FÄLLT VILT (1)') && at2.includes('hona, vuxen, skytt Bob Test') && await A.locator('.obs-icon .obs-dot.kill').count() === 1, 'jaktkortet och kartan visar fällt vilt för sig');
  const vrOk = async (P, sel) => { const l = P.locator(sel + ' a[data-vr]'); return await l.count() === 1 && await l.getAttribute('href') === 'https://viltrapport.se/' && await l.getAttribute('target') === '_blank' && (await l.getAttribute('rel')).includes('noopener') && (await l.innerText()).includes('Öppna Viltrapport'); };
  await A.locator('.obs-icon .obs-dot.kill').click(); await W(A, 300);
  check(await vrOk(A, '#paneJakt') && await vrOk(A, '.leaflet-popup'), 'fällt vilt har knappen Öppna Viltrapport i jaktkortet och på kartan');
  await A.evaluate(() => __fk.map.closePopup());
  const kw = await C.evaluate(([g, h]) => firebase.database().ref(`groups/${g}/huntObs/${h}`).push({sp:'Älg', n:1, lat:58.72, lng:14.61, t:Date.now(), by:'anon-carl', kind:'kill', sex:'x'}).then(() => 'ok', () => 'denied'), [gid, hid]);
  check(kw === 'denied', 'fällt vilt tar bara emot giltiga värden för kön och ålder');
  await B.evaluate(([g, h, o]) => firebase.database().ref(`groups/${g}/huntObs/${h}/${o}`).remove(), [gid, hid, killE[0]]); await W(A, 500);
  check(!data.groups[gid].huntObs[hid][killE[0]] && await A.locator('.obs-icon .obs-dot.kill').count() === 0, 'den som registrerat fällt vilt kan ta bort det');
  // ---- Appen på Android (låtsad Capacitor): position med släckt skärm, inloggning och aviseringar ----
  check(!(await A.evaluate(() => __fk.NAT.on)) && (await A.evaluate(() => window.__od)) === 0, 'på webben är appläget av, och positionen ligger kvar när anslutningen bryts, så att laget ser att man inte hörts av');
  const BN = await mkPage(browser, 'bob', '', {native:true, appCheck:'baked'});
  const nat = (pl, m) => BN.evaluate(([a, b]) => window.__nat.calls.filter(c => c.plugin === a && (!b || c.method === b)), [pl, m]);
  check(await BN.evaluate(() => __fk.NAT.on) && (await nat('LocalNotifications', 'createChannel')).map(c => c.opts.id).join() === 'sos,jakt,msg,upd', 'appen känns igen, och kanaler för nödlarm, jaktstart, meddelanden och ny version skapas');
  await go(BN, 'konto'); await BN.click('[data-j="login-google"]'); await W(BN, 700);
  const updNs = (await nat('LocalNotifications', 'schedule')).flatMap(c => c.opts.notifications).filter(n => n.title === 'Ny version av Hayabusa Hunting: 1.6');   // aviserades när appen startade
  check((await BN.evaluate(() => __fk.cloud.user && __fk.cloud.user.uid)) === 'bob' && (await BN.evaluate(() => window.__popup)) === 0 && (await nat('FirebaseAuthentication', 'signInWithGoogle'))[0].opts.skipNativeAuth === true, 'i appen loggar man in med Google i telefonens eget system, utan popup');
  // Introduktionen i appen: aviseringarna beskrivs efter läget (inte svarat, nekat, tillåtna)
  { const intro = () => BN.innerText('#paneIntro'), set = v => BN.evaluate(v => { __fk.NAT.notif = v; __fk.renderAll(); __fk.setTab('intro'); }, v);
    await go(BN, 'intro');
    check((await intro()).includes('Tryck på knappen och välj Tillåt när telefonen frågar') && await BN.isVisible('#paneIntro [data-in="notif"]'), 'introduktionen i appen: utan svar finns knappen Tillåt aviseringar');
    await set('denied'); await W(BN, 200);
    const t = await intro();
    check(t.includes('Du har nekat aviseringar') && t.includes('Inställningar → Appar → Hayabusa Hunting → Aviseringar') && (await BN.innerText('#paneIntro [data-in="notif"]')) === 'Fråga igen', `nekade: introduktionen visar vägen i telefonens inställningar (${t.slice(t.indexOf('Aviseringar'), t.indexOf('Aviseringar') + 160)})`);
    await BN.click('#paneIntro [data-in="notif"]'); await W(BN, 300);
    const t2 = await intro();
    check((await BN.evaluate(() => __fk.NAT.notif)) === 'granted' && t2.includes('✓ Tillåtna') && t2.includes('Vill du stänga av dem: Inställningar → Appar → Hayabusa Hunting → Aviseringar') && !(await BN.isVisible('#paneIntro [data-in="notif"]')),
      'knappen i introduktionen frågar telefonen, och sedan står det att aviseringarna är tillåtna och var de stängs av');
    await BN.evaluate(() => { window.__nat.perm = 'prompt'; }); await set('prompt'); await go(BN, 'konto'); }
  check(await BN.isVisible('#paneKonto [data-j="notif"]'), 'Mitt konto erbjuder Tillåt aviseringar i appen');
  await BN.click('#paneKonto [data-j="notif"]'); await W(BN, 300);
  check(!(await BN.isVisible('#paneKonto [data-j="notif"]')) && (await BN.evaluate(() => __fk.NAT.notif)) === 'granted', 'aviseringarna tillåts, och knappen försvinner');
  await team(BN, 'jakt'); await BN.locator('#shareToggle').check({force:true}); await W(BN, 400);
  const watch = (await nat('JaktGps', 'start'))[0];
  check(watch && watch.opts.title === 'Hayabusa Hunting delar din position' && watch.opts.interval === 10000 && !(await nat('BackgroundGeolocation', 'addWatcher')).length && (await BN.evaluate(() => window.__nat.wake)) === 0 && (await BN.innerText('#paneJakt')).includes('även med släckt skärm'), 'delningen använder appens egen GPS i bakgrunden, var 10:e sekund, med en fast avisering och utan att hålla skärmen tänd');
  await BN.evaluate(() => window.__natEmit(58.7215, 14.6115, 6)); await W(BN, 700);
  const bp = () => hp().bob || {}, btr = () => Object.values(decTrail(gid, hid, 'bob', ((data.groups[gid].huntTrail || {})[hid] || {}).bob));
  const puts = await BN.evaluate(() => window.__nat.http.filter(h => h.method === 'PUT').map(h => h.url)), dbUrl = await BN.evaluate(() => __fk.cloud.cfg.databaseURL.replace(/\/+$/, ''));
  check(bp().lat === 58.7215 && bp().acc === 6 && bp().name === 'Bob Test' && btr().length === 1 && puts.length && puts[0].startsWith(`${dbUrl}/groups/${gid}/huntPos/${hid}/bob.json?auth=`), 'positionen och spåret skickas till Firebase REST med telefonens egen HTTP');
  { const ac = await BN.evaluate(() => window.__appCheck), rest = await BN.evaluate(() => window.__nat.http.filter(h => h.url.includes('.firebasedatabase.app/')).map(h => (h.headers || {})['X-Firebase-AppCheck']));
    const baked = (fs.readFileSync(path.join(__dirname, '..', 'src', 'cloud.js'), 'utf8').match(/const APPCHECK_KEY = '([^']*)'/) || [])[1];
    check(/^6L[\w-]{38}$/.test(baked || '') && ac && ac.key === baked && ac.kind === 'enterprise' && ac.auto === true && rest.length && rest.every(t => /^h\.[\w+/-]+\.ac$/.test(t || '')), `App Check: appens inbyggda reCAPTCHA Enterprise-nyckel startar App Check, och appens egna anrop till databasen har med token (${ac && ac.key})`);
    check(!(await A.evaluate(() => window.__appCheck)), 'App Check: utan nyckel startas det inte'); }
  // App Check får aldrig stoppa positionen (släckt skärm): svarar förnyelsen inte, eller misslyckas den, används den senaste token som gäller
  { const lastAc = () => BN.evaluate(() => { const h = window.__nat.http.filter(x => x.method === 'PUT' && x.url.includes('/huntPos/')); return h.length ? {n:h.length, ac:(h[h.length - 1].headers || {})['X-Firebase-AppCheck'] || ''} : {n:0, ac:''}; });
    // Väntar tills anropet har gått iväg och positionen har skrivits i (den låtsade) databasen. lastSent = 0: appen skickar annars högst var 10:e sekund.
    const sendPos = async (lat, ms) => { const n0 = (await lastAc()).n; await BN.evaluate(l => { __fk.cloud.lastSent = 0; window.__natEmit(l, 14.6115, 6); }, lat); await waitFor(async () => (await lastAc()).n > n0 && bp().lat === lat, ms || 8000); return lastAc(); };
    const good = (await sendPos(58.7216)).ac, n0 = await BN.evaluate(() => window.__acCalls);
    check(/^h\.[\w+/-]+\.ac$/.test(good), `App Check: positionen skickas med en giltig token (${good})`);
    await BN.evaluate(() => { window.__acMode = 'hang'; });
    // Appen väntar AC_WAIT (4 s) på App Check. Gränsen här är den plus marginal för en långsam testmaskin: det som prövas är att
    // positionen inte fastnar.
    const t0 = Date.now(), hang = await sendPos(58.7217, 13000), dt = Date.now() - t0;
    check(hang.ac === good && dt < 12000 && bp().lat === 58.7217, `App Check svarar inte: positionen skickas ändå efter några sekunder, med den senaste token som gäller (${dt} ms, ${JSON.stringify({ac:hang.ac, good, lat:bp().lat})})`);
    await BN.evaluate(() => { window.__acMode = 'fail'; });
    const fail = await sendPos(58.7218);
    check(fail.ac === good && bp().lat === 58.7218, `App Check misslyckas (Firebase svarar med en ogiltig token och error): den ogiltiga skickas inte, utan den senaste som gäller ${JSON.stringify({ac:fail.ac, lat:bp().lat})}`);
    await BN.evaluate(() => { window.__acMode = 'ok'; document.dispatchEvent(new Event('visibilitychange')); }); await W(BN, 300);
    check(await BN.evaluate(() => window.__acCalls) > n0, 'när sidan syns igen frågar appen efter en token direkt (Firebase förnyar den om den snart går ut)');
    await BN.evaluate(() => { window.__acTtl = 20; window.__acCur = null; }); await sendPos(58.7219);
    await BN.evaluate(() => { window.__acMode = 'fail'; });
    const old = await sendPos(58.7220);
    check(old.ac === '' && bp().lat === 58.7220, `en token som snart går ut används inte: då skickas anropet utan (Firebase avgör) ${JSON.stringify({ac:old.ac, lat:bp().lat})}`);
    await BN.evaluate(() => { window.__acMode = 'ok'; window.__acTtl = 0; window.__acCur = null; }); await sendPos(58.7215); }
  check((await BN.evaluate(() => window.__od)) === 0 && !(await BN.isVisible('.share-warn')) && !(await BN.locator('[data-j="pocket"]').count()) && !(await BN.isVisible('#btnPocket')), 'i appen tas positionen inte bort när anslutningen bryts, och appen behöver varken varning eller fickläge');
  check(await A.locator('.pos-icon').count() === 2, 'Alice ser Bobs position från appen');
  // Skärmen släckt och ID-token nästan slut: den förnyas med telefonens egen HTTP
  await BN.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => true}); window.__tokLife = 60; __fk.natTok.exp = 0; __fk.cloud.lastSent = 0; window.__natEmit(58.7225, 14.6125, 5); }); await W(BN, 700);
  const ref = await BN.evaluate(() => window.__nat.http.filter(h => h.url.startsWith('https://securetoken.googleapis.com/')));
  check(ref.length === 1 && ref[0].data.refresh_token === 'rt-bob' && ref[0].data.grant_type === 'refresh_token' && ref[0].headers.Referer.includes('jaktkartan.html') && bp().lat === 58.7225, 'med släckt skärm förnyas inloggningen med telefonens HTTP (med Referer för API-nyckeln), och positionen kommer fram');
  // Appens egen GPS med släckt skärm: varje mätning skickas när man rör sig. Incheckad på passet mäts och skickas
  // positionen varje minut, eller direkt när man har rört sig mer än 40 m.
  { // Sändningarna går i en kö (en i taget): vänta tills den är tom innan något räknas
    const idle = async () => { await waitFor(async () => !(await BN.evaluate(() => __fk.natQ.busy)), 4000); };
    await idle();
    const puts = () => BN.evaluate(() => window.__nat.http.filter(h => h.method === 'PUT').length), p0 = await puts();
    const ivs = async () => (await nat('JaktGps', 'setInterval')).map(c => c.opts.interval);
    const emit = (lat, back) => BN.evaluate(([la, b]) => { if(b) __fk.cloud.lastSent = Date.now() - b; window.__natEmit(la, 14.61252, 5); }, [lat, back || 0]).then(() => W(BN, 300)).then(idle);
    await emit(58.72252, 9000);
    const p1 = await puts();
    check(p1 === p0 + 1 && bp().lat === 58.72252, `med appens egen GPS skickas varje mätning när man rör sig, även med släckt skärm (${p0}, ${p1})`);
    await BN.evaluate(([g, h]) => { const G = __fk.cloud.groups[g]; G.huntCheck = G.huntCheck || {}; G.huntCheck[h] = Object.assign({}, G.huntCheck[h], {bob:{pid:'x', in:true, t:Date.now()}}); }, [gid, hid]);
    await emit(58.72270, 9000);   // 20 m
    const p2 = await puts(), iv2 = await ivs();
    check(await BN.evaluate(() => __fk.checkedIn()) && iv2[iv2.length - 1] === 60000 && p2 === p1, `incheckad på passet mäter telefonen varje minut, och 20 m skickas inte direkt (${iv2}, ${p1}, ${p2})`);
    await emit(58.72300);   // 53 m från den senast skickade
    const p3 = await puts();
    check(p3 === p2 + 1 && bp().lat === 58.723, `en förflyttning på mer än 40 m skickas direkt (${p2}, ${p3})`);
    await BN.evaluate(([g, h]) => { delete __fk.cloud.groups[g].huntCheck[h].bob; }, [gid, hid]);
    await emit(58.72301, 9000);
    const iv4 = await ivs();
    check(!(await BN.evaluate(() => __fk.checkedIn())) && iv4[iv4.length - 1] === 10000 && iv4.length === 2 && (await puts()) === p3 + 1, `utcheckad mäter telefonen var 10:e sekund igen (${iv4})`); 
    // Står man still (inom 25 m i 30 s) mäter telefonen var 20:e sekund, och varje mätning skickas. Första mätningen
    // som visar att man rör sig ger var 10:e sekund igen.
    await emit(58.72302, 9000);
    const iv5 = await ivs();
    check(iv5.length === 2 && !(await BN.evaluate(() => __fk.still.on)), `efter några sekunder på samma plats mäts fortfarande var 10:e sekund (${iv5})`);
    await BN.evaluate(() => { __fk.still.t -= 31000; }); await emit(58.72305, 9000);
    const iv6 = await ivs(), p6 = await puts();
    check(await BN.evaluate(() => __fk.still.on) && iv6[iv6.length - 1] === 20000 && iv6.length === 3 && p6 === p3 + 3, `står man still i 30 s mäter telefonen var 20:e sekund (${iv6})`);
    await emit(58.72306, 19500);
    check((await puts()) === p6 + 1, 'stillastående skickas varje mätning (var 20:e sekund), även om den kommer lite före 20 s');
    await BN.evaluate(([g, h]) => { const G = __fk.cloud.groups[g]; G.huntCheck[h] = Object.assign({}, G.huntCheck[h], {bob:{pid:'x', in:true, t:Date.now()}}); }, [gid, hid]);
    await emit(58.72307, 9000);
    const iv7 = await ivs();
    check(iv7[iv7.length - 1] === 60000, `incheckad på passet är det fortfarande varje minut, även när man står still (${iv7})`);
    await BN.evaluate(([g, h]) => { delete __fk.cloud.groups[g].huntCheck[h].bob; }, [gid, hid]);
    await emit(58.72308, 9000);
    const iv8 = await ivs();
    check(iv8[iv8.length - 1] === 20000, `utcheckad och still: var 20:e sekund (${iv8})`);
    await emit(58.72350, 9000);   // 55 m
    const iv9 = await ivs();
    check(!(await BN.evaluate(() => __fk.still.on)) && iv9[iv9.length - 1] === 10000 && iv9.length === iv8.length + 1, `rör man sig går telefonen tillbaka till var 10:e sekund direkt (${iv9})`);
    await BN.evaluate(() => { __fk.still.t -= 31000; }); await emit(58.72351, 9000);
    check((await ivs()).pop() === 20000, 'stilla igen: var 20:e sekund');
    await BN.evaluate(() => __fk.natGpsStart()); await W(BN, 200);
    check((await nat('JaktGps', 'start')).pop().opts.interval === 10000 && !(await BN.evaluate(() => __fk.still.on)), 'startas GPS-tjänsten om börjar den på var 10:e sekund'); }
  // Meddelande när appen ligger i bakgrunden: avisering i telefonen
  await W(BN, 500); await team(C, 'chat'); await C.click(`[data-j="msg-new"][data-h="${hid}"]`); await W(C, 200);
  await C.fill('#msgText', 'Vildsvin mot pass 3'); await C.click('#msgSend'); await W(C, 900); await W(BN, 900); await team(C, 'jakt');
  { const ns = (await nat('LocalNotifications', 'schedule')).flatMap(c => c.opts.notifications);
    check(ns.some(n => n.title === 'Meddelande från Carl Gäst' && n.body === 'Vildsvin mot pass 3' && n.channelId === 'msg'), `appen i bakgrunden visar meddelandet som en avisering i telefonen (${ns.map(n => n.title)})`); }
  // Nödlarm när appen ligger i bakgrunden: avisering i telefonen (kontrolleras under Nödläge nedan)
  // ---- Nödläge ----
  check(await A.isVisible('#btnSos') && await B.isVisible('#btnSos') && await C.isVisible('#btnSos'), 'alla i jaktlaget, även gästen, har knappen SOS');
  await C.click('#btnSos'); await W(C, 200);
  check(await C.isVisible('#sosSend') && (await C.innerText('.modal')).includes('Ring 112'), 'SOS frågar först, och visar Ring 112');
  const sos = () => (data.groups[gid].sos || {})['anon-carl'];
  // Carl har svarat nej till att dela positionen via mobilnätet: nödlarmet går ändå till molnet (Q25)
  const c4g = await C.evaluate(() => { const v = localStorage.getItem('jk.share4g'); localStorage.setItem('jk.share4g', 'no'); return v; });
  await C.click('#sosSend');
  await waitFor(async () => sos(), 10000);   // appen försöker först få en färsk position (högst 8 s)
  await W(A, 800);
  check(sos() && sos().name === 'Carl Gäst' && Math.abs(sos().lat - 58.72) < 1e-6 && Math.abs(sos().lng - 14.61) < 1e-6, 'nödlarmet sparas med namn och position, även när Carl valt bort delning via mobilnätet');
  await C.evaluate(v => { if(v === null) localStorage.removeItem('jk.share4g'); else localStorage.setItem('jk.share4g', v); }, c4g);
  for(const [n, P] of [['Alice', A], ['Bob', B]]){
    const t = await P.isVisible('#sosAlert') ? await P.innerText('#sosAlert') : '';
    const href = await P.isVisible('#sosNav') ? await P.getAttribute('#sosNav', 'href') : '';
    check(t.includes('Carl Gäst') && t.includes('Vill du navigera') && href.includes('destination=58.72') && await P.locator('.sos-icon').count() === 1, `${n} får larmet, med frågan om att navigera till Carl och en markering på kartan`);
  }
  { const ns = (await nat('LocalNotifications', 'schedule')).flatMap(c => c.opts.notifications);
    check(ns.some(n => n.title === 'Nödlarm: Carl Gäst behöver hjälp' && n.channelId === 'sos' && !n.schedule), `appen i bakgrunden visar nödlarmet som en avisering i telefonen (${ns.map(n => n.title)})`); }
  // Påminnelse när en jakt man deltar i startar: schemaläggs i telefonen, och tas bort om man avböjer
  const remAt = Date.now() + 3 * 3600000;
  await BN.evaluate(([g, at]) => { const G = __fk.cloud.groups[g]; G.hunts.hx = {name:'Testjakt', starts:at, expires:at + 3600000, day:'2026-11-23'}; G.huntRsvp.hx = {bob:{name:'Bob Test', t:Date.now()}}; __fk.renderAll(); }, [gid, remAt]); await W(BN, 200);
  const rem = (await nat('LocalNotifications', 'schedule')).flatMap(c => c.opts.notifications).find(n => n.title === 'Jakten börjar: Testjakt');
  check(rem && rem.schedule.at === new Date(remAt).toISOString() && rem.channelId === 'jakt' && rem.body.includes('Älglaget'), 'en jakt man deltar i får en påminnelse i telefonen när den startar');
  await BN.evaluate(g => { __fk.cloud.groups[g].huntRsvp.hx = {bob:{name:'Bob Test', t:Date.now(), no:true}}; __fk.renderAll(); }, gid); await W(BN, 200);
  const canc = (await nat('LocalNotifications', 'cancel')).flatMap(c => c.opts.notifications).map(n => n.id);
  check(rem && canc.includes(rem.id), 'avböjer man tas påminnelsen bort');
  await BN.evaluate(g => { delete __fk.cloud.groups[g].hunts.hx; delete __fk.cloud.groups[g].huntRsvp.hx; }, gid);
  // Ny inbjudan: avisering i telefonen (en gång), siffra på klockan och vid Kalender; svarar man tas aviseringen bort
  await BN.evaluate(([g, at]) => { const G = __fk.cloud.groups[g]; G.hunts.hy = {name:'Drevjakt i Tiveden', by:'alice', starts:at, expires:at + 3600000, day:'2026-12-05', manual:true, invited:{bob:true}}; __fk.huntInvitesCheck(); __fk.huntInvitesCheck(); }, [gid, remAt]); await W(BN, 200);
  { const ns = (await nat('LocalNotifications', 'schedule')).flatMap(c => c.opts.notifications).filter(n => n.title === 'Inbjudan: Drevjakt i Tiveden');
    const bell = await BN.evaluate(() => ({n:document.querySelector('#btnBell .bell-n').textContent, vis:!document.getElementById('btnBell').hidden, lbl:document.getElementById('btnBell').getAttribute('aria-label'), cal:document.getElementById('tab-kalender').innerText}));
    check(ns.length === 1 && ns[0].channelId === 'jakt' && ns[0].body.includes('Älglaget') && ns[0].body.includes('5 dec') && bell.vis && /inbjud/.test(bell.lbl) && /\d/.test(bell.cal), `en ny inbjudan aviseras en gång i telefonen, och klockan och Kalender i menyn visar den (${ns.length}, ${JSON.stringify(bell)})`); }
  await BN.evaluate(g => { __fk.cloud.groups[g].huntRsvp.hy = {bob:{name:'Bob Test', t:Date.now()}}; __fk.huntInvitesCheck(); }, gid); await W(BN, 200);
  { const canc = (await nat('LocalNotifications', 'cancel')).flatMap(c => c.opts.notifications).map(n => n.id), id = await BN.evaluate(g => __fk.natId('inv/' + g + '/hy'), gid);
    check(canc.includes(id) && !(await BN.evaluate(() => __fk.calInvites().some(x => x.hid === 'hy'))), 'svarar man på inbjudan tas aviseringen i telefonen bort'); }
  await BN.evaluate(g => { delete __fk.cloud.groups[g].hunts.hy; delete __fk.cloud.groups[g].huntRsvp.hy; __fk.huntInvitesCheck(); }, gid);
  // Export i appen: filen skrivs i appens cache och öppnas i Androids Dela-meny (webbvyn kan inte ladda ned filer)
  if(await BN.isVisible('#sosClose')) await BN.click('#sosClose');   // nödlarmet från testet ovan
  await go(BN, 'data'); await BN.click('[data-act="export-json"]'); await W(BN, 300);
  { const wf = (await nat('Filesystem', 'writeFile'))[0], sh = (await nat('Share', 'share'))[0]; let j = null; try { j = JSON.parse(wf.opts.data); } catch(e){}
    check(wf && /^export\/hayabusa-hunting-\d{4}-\d\d-\d\d\.json$/.test(wf.opts.path) && wf.opts.directory === 'CACHE' && wf.opts.encoding === 'utf8' && j && j.app === 'Hayabusa Hunting' && Array.isArray(j.pins)
      && sh && sh.opts.files.length === 1 && sh.opts.files[0] === 'file:///data/user/0/app/cache/' + wf.opts.path, 'Exportera allt i appen sparar säkerhetskopian och öppnar Dela-menyn'); }
  // Kalenderfil i appen: via Dela-menyn, där man väljer telefonens kalender
  await BN.evaluate(() => __fk.openCal()); await W(BN, 200); await BN.click('#calBox [data-c="ics"]'); await W(BN, 300);
  { const wf = (await nat('Filesystem', 'writeFile')).pop(), sh = (await nat('Share', 'share')).pop();
    check(wf && /^export\/hayabusa-hunting-jakter-[\d-]+\.ics$/.test(wf.opts.path) && wf.opts.data.startsWith('BEGIN:VCALENDAR') && wf.opts.data.includes('BEGIN:VEVENT') && sh && sh.opts.files[0] === 'file:///data/user/0/app/cache/' + wf.opts.path && (await BN.innerText('#toast')).includes('Dela-menyn'), 'i appen öppnas kalenderfilen i Dela-menyn, där man väljer telefonens kalender'); }
  await go(BN, 'data');
  await BN.evaluate(() => { window.Capacitor.PluginHeaders = window.Capacitor.PluginHeaders.filter(p => p.name !== 'Filesystem' && p.name !== 'Share'); window.__nat.calls = []; });
  await BN.click('[data-act="export-json"]'); await W(BN, 300);
  check((await BN.innerText('#toast')).includes('nyare version av appen') && !(await nat('Filesystem')).length, 'en äldre app utan export ber om en nyare version i stället för att inte göra något');
  // Ny version av appen från GitHub Releases: raden visas, första gången måste appen få installera, sedan laddas den ned
  check(await BN.isVisible('#appUpdBar') && (await BN.innerText('#appUpdBar')).includes('Ny version av appen: 1.6') && ghCalls.length >= 1 && ghCalls.every(c => c.native && c.url.endsWith('/repos/Marc-soder/Jaktkartan/releases/latest')), `appen ser att version 1.6 finns på GitHub (${JSON.stringify(ghCalls)})`);
  check(!(await A.isVisible('#appUpdBar')) && !(await A.evaluate(() => __fk.NAT.app)), 'webbsidan söker inte efter appversioner');
  { const ns = updNs.concat((await nat('LocalNotifications', 'schedule')).flatMap(c => c.opts.notifications).filter(n => n.title === 'Ny version av Hayabusa Hunting: 1.6'));
    const b = await BN.evaluate(() => ({lbl:document.getElementById('btnBell').getAttribute('aria-label'), vis:!document.getElementById('btnBell').hidden, konto:document.getElementById('tab-konto').innerText}));
    check(ns.length === 1 && ns[0].channelId === 'upd' && b.vis && b.lbl.includes('ny version av appen') && /Mitt konto\s*1/.test(b.konto), `en ny version aviseras som andra nyheter: i telefonen (en gång), på klockan och vid Mitt konto (${ns.length}, ${JSON.stringify(b)})`); }
  await BN.evaluate(() => __fk.natUpdAsk()); await W(BN, 200);
  check((await BN.innerText('.modal')).includes('Version 1.6 finns. Du har 1.4') && await BN.isVisible('#natUpdYes'), 'klockan frågar om appen ska uppdateras nu');
  await BN.click('#natUpdLater'); await W(BN, 150);
  await go(BN, 'konto');
  check((await BN.innerText('#paneKonto')).includes('Appen för Android, version 1.4. Version 1.6 finns.'), 'Mitt konto visar appens version och att en ny finns');
  await BN.click('#appUpdBar [data-natupd]'); await W(BN, 200);
  check(await BN.isVisible('#natUpdSet') && !(await nat('AppUpdate', 'install')).length, 'första gången förklaras att Hayabusa Hunting måste få installera uppdateringar');
  await BN.click('#natUpdSet'); await W(BN, 200);
  check((await nat('AppUpdate', 'openInstallSettings')).length === 1, 'Öppna inställningar öppnar Androids inställning för appen');
  await BN.click('#appUpdBar [data-natupd]'); await W(BN, 400);
  { const ins = (await nat('AppUpdate', 'install'))[0], bars = await BN.evaluate(() => window.__nat.installBar);
    check(ins && ins.opts.url === 'https://github.com/Marc-soder/Jaktkartan/releases/download/app-1.6/Hayabusa-Hunting-1.6.apk' && bars[0].includes('40 %') && (await BN.innerText('#toast')).includes('Androids ruta')
      && !(await BN.evaluate(() => Object.keys(window.__nat.lis).length)), `Uppdatera laddar ned APK-filen med förlopp och öppnar Androids installerare (${bars})`); }
  // Den nya versionen är installerad: när appen syns igen försvinner raden
  await BN.evaluate(() => { window.__nat.ver = 6; localStorage.removeItem('jk.natUpd'); Object.defineProperty(document, 'hidden', {configurable:true, get:() => false}); document.dispatchEvent(new Event('visibilitychange')); }); await W(BN, 400);
  await BN.click('#paneKonto [data-j="app-check"]'); await W(BN, 400);
  check(!(await BN.isVisible('#appUpdBar')) && (await BN.innerText('#paneKonto')).includes('version 1.6.') && (await BN.innerText('#toast')).includes('Appen är uppdaterad'), 'efter uppdateringen försvinner raden, och Sök efter uppdatering säger att appen är uppdaterad');
  { const canc = (await nat('LocalNotifications', 'cancel')).flatMap(c => c.opts.notifications).map(n => n.id), id = await BN.evaluate(() => __fk.natId('upd/6'));
    check(canc.includes(id) && !(await BN.evaluate(() => document.getElementById('btnBell').getAttribute('aria-label'))).includes('ny version') && (await BN.evaluate(() => document.getElementById('tab-konto').innerText)).trim() === 'Mitt konto', 'efter uppdateringen tas aviseringen och siffrorna bort'); }
  // Delningen startade medan appen låg i bakgrunden: Android vägrar, och positionen startas när appen syns igen
  { const n0 = (await nat('JaktGps', 'start')).length;
    await BN.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => true}); window.__natErr('BACKGROUND'); }); await W(BN, 200);
    const mid = (await nat('JaktGps', 'start')).length;
    await BN.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => false}); document.dispatchEvent(new Event('visibilitychange')); }); await W(BN, 300);
    check(mid === n0 && (await nat('JaktGps', 'start')).length === n0 + 1 && await BN.evaluate(() => __fk.cloud.sharing), 'kan positionen inte starta i bakgrunden startas den när appen syns igen'); }
  const watch2 = (await nat('JaktGps', 'start')).pop();
  // Nekad platsåtkomst: delningen stoppas och telefonens inställningar öppnas
  await BN.evaluate(() => window.__natErr('NOT_AUTHORIZED')); await W(BN, 600);
  check(!(await BN.evaluate(() => __fk.cloud.sharing)) && (await nat('JaktGps', 'openSettings')).length === 1 && (await nat('JaktGps', 'stop')).some(c => c.opts.id === watch2.id) && !hp().bob, 'nekas platsåtkomst stoppas delningen, positionen tas bort och inställningarna öppnas');
  // Spela in mitt spår i appen: telefonens egen GPS-tjänst, som fortsätter med släckt skärm, utan att positionen delas
  { await BN.evaluate(() => { __fk.trail.own = []; window.__nat.http = []; });
    const n0 = (await nat('JaktGps', 'start')).length, wake0 = await BN.evaluate(() => window.__nat.wake);
    const rec = on => BN.evaluate(v => { const c = document.getElementById('popTrailRec'); c.checked = v; c.dispatchEvent(new Event('change')); }, on).then(() => W(BN, 300));
    await rec(true);
    const st = await nat('JaktGps', 'start'), w = st[st.length - 1];
    check(st.length === n0 + 1 && w.opts.title === 'Hayabusa Hunting spelar in ditt spår' && w.opts.interval === 10000 && !(await BN.evaluate(() => __fk.cloud.sharing)) && (await BN.evaluate(() => window.__nat.wake)) === wake0
      && (await BN.evaluate(() => document.getElementById('trailNote').textContent)).includes('även med släckt skärm'), 'Spela in mitt spår använder appens egen GPS med en egen avisering, utan att dela positionen eller hålla skärmen tänd');
    await BN.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => true}); window.__natEmit(58.7300, 14.6200, 5); }); await W(BN, 300);
    await BN.evaluate(() => window.__natEmit(58.7310, 14.6200, 5)); await W(BN, 300);
    const own = await BN.evaluate(() => __fk.trail.own.map(p => [p.lat, p.lng])), sent = await BN.evaluate(() => window.__nat.http.filter(h => h.method === 'PUT').length);
    check(JSON.stringify(own) === '[[58.73,14.62],[58.731,14.62]]' && sent === 0, `med släckt skärm sparas spåret i telefonen, och inget skickas (${JSON.stringify(own)}, ${sent})`);
    await BN.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => false}); });
    await rec(false);
    check((await nat('JaktGps', 'stop')).some(c => c.opts.id === w.id) && !(await BN.evaluate(() => __fk.trail.nat)), 'när inspelningen stoppas stoppas GPS-tjänsten');
    // Spelar man in när delningen stoppas fortsätter GPS-tjänsten för spåret
    await rec(true);
    const w2 = (await nat('JaktGps', 'start')).pop();
    await BN.evaluate(() => { __fk.cloud.sharing = true; }); await BN.evaluate(() => __fk.gpsPos({coords:{latitude:58.7320, longitude:14.62, accuracy:5}}));
    await BN.evaluate(() => __fk.stopSharing(true)); await BN.evaluate(() => window.__natEmit(58.7330, 14.62, 5)); await W(BN, 200);
    check(!(await nat('JaktGps', 'stop')).some(c => c.opts.id === w2.id) && (await BN.evaluate(() => __fk.trail.own.length)) === 4, 'spåret fortsätter att spelas in oberoende av delningen');
    await rec(false); }
  // Äldre app utan JaktGps: BackgroundGeolocation, som mäter varje sekund
  await BN.evaluate(() => { window.Capacitor.PluginHeaders = window.Capacitor.PluginHeaders.filter(p => p.name !== 'JaktGps'); __fk.cloud.sharing = true; __fk.natGpsStart(); }); await W(BN, 200);
  { const w = (await nat('BackgroundGeolocation', 'addWatcher')).pop();
    check(w && w.opts.distanceFilter === 0 && w.opts.backgroundTitle === 'Hayabusa Hunting delar din position' && !(await BN.evaluate(() => __fk.NAT.gps)), 'en äldre app utan egen GPS använder BackgroundGeolocation som tidigare'); }
  check(!BN.errs.length, `inga JS-fel i appen: ${BN.errs.slice(0, 3)}`);
  for(let i = subs.length - 1; i >= 0; i--) if(subs[i].page === BN) subs.splice(i, 1);
  await BN.context().close();
  check((await A.getAttribute('#sosTel', 'href')) === 'tel:+46704445566' && (await A.innerText('#sosTel')).includes('Ring Carl Gäst'), 'nödlarmet har knappen Ring Carl, eftersom han delar sitt nummer');
  await A.screenshot({path:shot('a_sos.png')});
  check(await C.isVisible('#sosBar') && await C.evaluate(() => document.getElementById('btnSos').classList.contains('on')), 'Carl ser att hans larm är aktivt');
  await A.click('#sosClose'); await B.click('#sosClose'); await W(A, 200);
  const sw1 = await A.evaluate(g => Promise.all([
    firebase.database().ref(`groups/${g}/sos/bob`).set({t:Date.now(), name:'Bob'}).then(() => 'ok', () => 'denied'),
    firebase.database().ref(`groups/${g}/sos/alice`).set({t:Date.now(), name:'Alice', extra:1}).then(() => 'ok', () => 'denied')]), gid);
  check(sw1.join() === 'denied,denied', `man kan bara larma för sig själv, utan extra fält (${sw1})`);
  await A.evaluate(() => { window.__toasts = []; });
  await C.click('#sosBar [data-sos="ok"]'); await W(C, 200); await C.click('#sosOk'); await W(C, 800); await W(A, 500);
  check(!sos() && (await A.evaluate(() => window.__toasts)).some(t => t.includes('Carl Gäst har avbrutit nödlarmet')) && await A.locator('.sos-icon').count() === 0 && !(await C.isVisible('#sosBar')), 'Carl avbryter: larmet tas bort och laget får besked');
  await A.evaluate(() => { const o = document.querySelector('.obs-icon'); if(o) o.scrollIntoView(); }); await A.screenshot({path:shot('a_obs.png')});
  await A.locator('#shareToggle').uncheck({force:true}); await W(A, 500);
  check(!hp().alice && !Object.keys(tr()).length && await B.locator('.pos-icon').count() === 1, 'Alice slutar dela: hennes position och spår tas bort');
  check(await A.locator('#btnPocket[hidden]').count() === 1, 'när Alice slutar dela försvinner Fickläge-knappen från kartan');
  await W(A, 600);
  check(!(await A.isChecked('#shareToggle')) && !hp().alice, 'stänger man av själv startas delningen inte igen automatiskt under samma jakt');
  // ---- Såtar som minijakter: pass per såt, lotta pass, starta och bryta, återsamling ----
  const PLN = () => (data.groups[gid].huntPlan || {})[hid] || {};
  const dM = Object.keys(PLN().drives || {})[0];
  await team(B, 'jakt'); await B.click(`[data-j="plan"][data-h="${hid}"]`); await W(B, 400);
  check(await B.locator('#planBody [data-pl="easy"]').count() === 2 && await B.locator('#planBody .gear-row').count() >= 3, 'planeringen har passens egenskaper och deltagarnas utrustning');
  await B.check(`#planBody [data-pl="easy"][data-p="${pA}"]`); await W(B, 700);
  await B.selectOption(`#planBody [data-pl="ammo"][data-p="${pB}"]`, 'kula'); await W(B, 700);
  check(data.groups[gid].pins[aid][pA].easy === true && data.groups[gid].pins[aid][pB].ammo === 'kula' && !data.groups[gid].pins[aid][pB].easy, 'lättillgängligt och kula sparas på passen i laget');
  await B.selectOption('#planBody .gear-row[data-u="alice"] [data-pl="gun"]', 'hagel'); await W(B, 500);
  await B.check('#planBody .gear-row[data-u="alice"] [data-pl="geasy"]'); await W(B, 600);
  { const ga = (data.groups[gid].gear || {}).alice || {}; check(ga.name === 'Alice Test' && ga.gun === 'hagel' && ga.easy === true, 'jaktledaren för in att Alice har hagel och behöver ett lättillgängligt pass'); }
  check(await C.evaluate(g => firebase.database().ref('groups/' + g + '/gear').get().then(() => 'ok', () => 'denied'), gid) === 'denied', 'gästen kan inte läsa deltagarnas utrustning');
  // en till såt, och ordningen
  await B.click('#planBody [data-pl="drive-draw"]:not([data-d])'); await W(B, 300);
  await B.evaluate(() => [[58.7180, 14.6000], [58.7185, 14.6150], [58.7150, 14.6150], [58.7145, 14.6010]].forEach(p => __fk.map.fire('click', {latlng:L.latLng(p[0], p[1])}))); await W(B, 200);
  await B.click('#drawOk'); await W(B, 700);
  const d2 = Object.keys(PLN().drives).find(k => k !== dM), dNames = () => B.evaluate(([g, h]) => __fk.driveList(__fk.cloud.groups[g].huntPlan[h]).map(([, d]) => d.name).join(','), [gid, hid]);
  const openBox = d => B.evaluate(d => { const x = document.querySelector(`details.drive-box[data-d="${d}"]`); if(x) x.open = true; }, d).then(() => W(B, 100));
  check(d2 && PLN().drives[d2].name === 'Såt 2' && PLN().drives[d2].ord === PLN().drives[dM].ord + 1 && await dNames() === 'Mossen,Såt 2', `en ny såt hamnar sist: ${await dNames()} ${JSON.stringify(PLN().drives[d2] && {n:PLN().drives[d2].name, o:PLN().drives[d2].ord})}`);
  await openBox(d2); await B.click(`#planBody [data-pl="up"][data-d="${d2}"]`); await W(B, 600);
  check(await dNames() === 'Såt 2,Mossen', 'jaktledaren flyttar upp en såt');
  await openBox(dM); await B.click(`#planBody [data-pl="up"][data-d="${dM}"]`); await W(B, 600);
  check(await dNames() === 'Mossen,Såt 2' && PLN().drives[dM].ord === 0 && PLN().drives[d2].ord === 1, 'och tillbaka: ordningen sparas');
  // pass i såten, med varning när passet inte passar
  await B.evaluate(d => { const x = document.querySelector(`details.drive-box[data-d="${d}"]`); if(x) x.open = true; }, dM); await W(B, 100);
  await B.selectOption(`#planBody [data-pl="dwho"][data-d="${dM}"][data-p="${pB}"]`, 'u:alice'); await W(B, 300);
  { const wt = await B.innerText('.modal'); check(wt.includes('Alice Test behöver ett lättillgängligt pass') && wt.includes('har bara hagel') && await B.isVisible('#pwOk'), `varning när Alice placeras på ett kulpass som inte är lättillgängligt: ${wt.split('\n').slice(0, 3).join(' | ')}`); }
  await B.click('#pwNo'); await W(B, 500);
  check(!((PLN().drives[dM].pass || {})[pB]) && await B.isVisible('#planBody'), 'Avbryt: Alice placeras inte, och planeringen öppnas igen');
  await B.evaluate(d => { const x = document.querySelector(`details.drive-box[data-d="${d}"]`); if(x) x.open = true; }, dM); await W(B, 100);
  await B.selectOption(`#planBody [data-pl="dwho"][data-d="${dM}"][data-p="${pB}"]`, 'u:alice'); await W(B, 300); await B.click('#pwOk'); await W(B, 700);
  { const x = PLN().drives[dM].pass[pB]; check(x && x.uid === 'alice' && x.ok === true && (await B.innerText('#planBody')).includes('Godkänd avvikelse'), 'Placera ändå: Alice står på passet, och avvikelsen syns som godkänd'); }
  await B.selectOption(`#planBody [data-pl="dwho"][data-d="${dM}"][data-p="${pA}"]`, 'u:anon-carl'); await W(B, 700);
  check(PLN().drives[dM].pass[pA].uid === 'anon-carl' && !(await B.isVisible('#pwOk')), 'Carl placeras utan varning (ingen utrustning angiven)');
  // Placera på kartan i en såt: såten väljs nederst, varningen kommer som i listan, och andra såtar påverkas inte
  await B.evaluate(d => { const x = document.querySelector(`details.drive-box[data-d="${d}"]`); if(x) x.open = true; }, d2); await W(B, 100);
  await B.click(`#planBody [data-pl="pmap"][data-d="${d2}"]`); await W(B, 500);
  { const icon = k => `.pm-icon[title^="${data.groups[gid].pins[aid][k].name}:"]`, dp = d => (PLN().drives[d].pass || {});
    check(await B.inputValue('#pmScope') === d2 && (await B.innerText('#planMapBar')).includes('0 av 2 pass'), 'i en såt väljs såten nederst, och kartan visar såtens pass');
    await B.click(icon(pB)); await W(B, 200); await B.click('.modal [data-pm="u:alice"]'); await W(B, 300);
    const warn = await B.isVisible('#pwOk') && (await B.innerText('.modal')).includes('lättillgängligt');
    await B.click('#pwOk'); await W(B, 600);
    check(warn && (dp(d2)[pB] || {}).uid === 'alice' && dp(d2)[pB].ok === true && dp(dM)[pB].uid === 'alice' && dp(dM)[pA].uid === 'anon-carl', 'från kartan kommer samma varning, Placera ändå sparar i den valda såten, och den andra såten är oförändrad');
    await B.selectOption('#pmScope', dM); await W(B, 300);
    check((await B.innerText('#planMapBar')).includes('2 av 2 pass') && (await B.innerText(icon(pA))).includes('Carl Gäst'), 'byter man såt visar kartan den såtens pass');
    await B.selectOption('#pmScope', d2); await W(B, 300);
    await B.click(icon(pB)); await W(B, 200); await B.click('.modal [data-pm=""]'); await W(B, 600);
    check(!(dp(d2)[pB] || {}).uid, 'passet i såt 2 är ledigt igen');
    await B.click('#pmDone'); await W(B, 300); }
  // lotta pass i såt 2
  check(JSON.stringify(await B.evaluate(() => { const g = {gear:{u1:{name:'U1', gun:'both', easy:true}, u2:{name:'U2', gun:'kula'}}}, ps = [{id:'p1', name:'P1'}, {id:'p2', name:'P2', easy:true}, {id:'p3', name:'P3', ammo:'hagel'}], us = [{uid:'u2', name:'U2'}, {uid:'u1', name:'U1'}, {uid:'u3', name:'U3'}];
    const ok = []; for(let i = 0; i < 40; i++){ const r = __fk.lottery(g, ps, us).out; ok.push(r.p2.uid === 'u1' && r.p3.uid === 'u3' && r.p1.uid === 'u2'); } return [...new Set(ok)]; })) === '[true]', 'lottningen ger alltid den som behöver lättillgängligt pass ett sådant, och kula-skytten inte hagelpasset');
  await B.evaluate(d => { const x = document.querySelector(`details.drive-box[data-d="${d}"]`); if(x) x.open = true; }, d2); await W(B, 100);
  await B.click(`#planBody [data-pl="lot"][data-d="${d2}"]`); await W(B, 300);
  const lotPeople = await B.evaluate(() => [...document.querySelectorAll('[data-lu]')].filter(c => c.checked).map(c => c.dataset.lu));
  check(await B.locator('[data-lp]').count() === 2 && lotPeople.includes('alice') && lotPeople.includes('anon-carl'), `lottningen föreslår alla pass och de som deltar (${lotPeople})`);
  await B.click('#lotOk'); await W(B, 800);
  await openBox(d2); await B.evaluate(d => document.querySelector(`details.drive-box[data-d="${d}"]`).scrollIntoView(), d2); await B.screenshot({path:shot('b_plan_drives.png')});
  { const ps = PLN().drives[d2].pass || {}; check(ps[pA] && ps[pA].uid === 'alice' && ps[pB] && lotPeople.includes(ps[pB].uid) && ps[pB].uid !== 'alice', `passen i såt 2 är lottade, och Alice fick det lättillgängliga passet (${JSON.stringify(ps)})`); }
  // Passöversikt: vilket pass varje deltagare har i varje såt
  { const pn = k => data.groups[gid].pins[aid][k].name, ps2 = PLN().drives[d2].pass;
    const r = await B.evaluate(() => { const t = document.querySelector('#planBody .pmx'); if(!t) return null;
      return {head:[...t.querySelectorAll('thead th')].map(x => x.innerText.replace(/\s+/g, ' ').trim()), rows:[...t.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(x => x.innerText.trim())), free:[...t.querySelectorAll('tfoot td')].map(x => x.innerText.trim())}; });
    const alice = r && r.rows.find(x => x[0] === 'Alice Test'), carl = r && r.rows.find(x => x[0] === 'Carl Gäst');
    const carl2 = Object.entries(ps2).find(([, v]) => v.uid === 'anon-carl');
    check(r && r.head.length === 3 && r.head[1].includes('Mossen') && r.head[2].includes('Såt 2') && alice && alice[1] === pn(pB) && alice[2] === pn(pA) && carl && carl[1] === pn(pA) && carl[2] === (carl2 ? pn(carl2[0]) : '–') && r.free.join() === '0,0',
      `passöversikten visar vilket pass varje deltagare har i varje såt (${JSON.stringify(r)})`); }
  await B.click('#plClose'); await W(B, 300);
  await team(B, 'jakt'); await W(B, 300);
  check(await B.locator(`#hc-${gid}-${hid} .pmx-box .pmx`).count() === 1 && await C.locator('.pmx').count() === 0, 'jaktledaren ser passöversikten i jaktkortet, gästen gör det inte');
  // Alla i jakten kan trycka på jakten och se passen i varje såt, och bläddra mellan såtarna
  { const pn = k => data.groups[gid].pins[aid][k].name, before = JSON.stringify(PLN());
    const carl2 = Object.entries(PLN().drives[d2].pass).find(([, v]) => v.uid === 'anon-carl');
    await team(C, 'jakt'); await W(C, 200);
    await C.click(`#hc-${gid}-${hid} .card-t`); await W(C, 300);
    let it = await C.innerText('#huntInfo');
    check(await C.isVisible('#huntInfo') && await C.locator('#huntInfo .hi-tab').count() === 2 && (await C.innerText('#huntInfo .hi-tab.on')).includes('Mossen') && it.includes('Såt 1 av 2') && it.includes('nästa'),
      `gästen trycker på jakten: jakten visas med såtarna som flikar, och nästa såt är vald (${it.split('\n').slice(0, 8).join(' | ')})`);
    check(it.includes(`Du står på ${pn(pA)} i Mossen`) && await C.locator('#huntInfo .hi-row.me').count() === 1 && (await C.innerText('#huntInfo .hi-row.me')).includes('(du)') && (await C.innerText(`#huntInfo .hi-row[data-p="${pB}"]`)).includes('Alice Test'),
      'gästen ser sitt eget pass markerat, och vilka pass de andra har i såten');
    check(await C.isDisabled('#huntInfo [data-hi="prev"]') && !(await C.isDisabled('#huntInfo [data-hi="next"]')) && await C.locator('#huntInfo [data-hi="plan"]').count() === 0, 'i första såten går det bara att bläddra framåt, och gästen kan inte planera');
    await C.click('#huntInfo [data-hi="next"]'); await W(C, 200);
    it = await C.innerText('#huntInfo');
    check((await C.innerText('#huntInfo .hi-title b')).trim().endsWith('Såt 2') && it.includes('Såt 2 av 2') && (await C.innerText('#huntInfo .hi-tab.on')).includes('Såt 2') && (await C.innerText(`#huntInfo .hi-row[data-p="${pA}"]`)).includes('Alice Test') && await C.isDisabled('#huntInfo [data-hi="next"]')
      && (carl2 ? it.includes(`Du står på ${pn(carl2[0])} i Såt 2`) : it.includes('Du har inget pass i Såt 2')), 'pilen bläddrar till nästa såt, med den såtens pass');
    await C.click(`#huntInfo .hi-tab[data-d="${dM}"]`); await W(C, 200);
    check((await C.innerText('#huntInfo .hi-tab.on')).includes('Mossen') && (await C.innerText('#huntInfo')).includes(`Du står på ${pn(pA)}`), 'fliken väljer såten direkt');
    { const bg = await C.evaluate(() => [...document.querySelectorAll('#huntInfo .hi-tab')].map(t => getComputedStyle(t.querySelector('.dn')).backgroundColor + '|' + getComputedStyle(t).borderTopColor));
      check(bg.length === 2 && bg[0] !== bg[1], `såtarna har olika färger i flikarna (${bg.join(' ; ')})`); }
    await C.screenshot({path:shot('c_jaktinfo.png')});
    // På kartan: samma såt, ens eget pass markerat, pilar för att byta såt, och inget går att ändra
    await C.click('#huntInfo [data-hi="map"]'); await W(C, 500);
    const bar = await C.innerText('#planMapBar'), icon = k => `.pm-icon[title^="${pn(k)}:"]`;
    check(!(await C.isVisible('#huntInfo')) && await C.isVisible('#planMapBar') && bar.includes('Mossen') && bar.includes('Såt 1 av 2') && bar.includes('2 av 2 pass') && await C.locator('#pmScope').count() === 0 && await C.locator('.pm-icon').count() === 2
      && await C.locator(`${icon(pA)}.me`).count() === 1 && (await C.innerText(icon(pB))).includes('Alice Test') && await C.evaluate(() => document.getElementById('map').classList.contains('drive-focus')),
      `Visa såten på kartan: såten är tydlig, passen har namnen och gästens eget pass är markerat (${bar.split('\n').slice(0, 3).join(' | ')})`);
    { const m = await C.evaluate(() => ({stroke:[...document.querySelectorAll('path.plan-drive')].map(e => e.getAttribute('stroke')), lbl:[...document.querySelectorAll('.plan-lbl.drive span')].map(e => e.innerText.split('.')[0] + ':' + getComputedStyle(e).borderTopColor)}));
      check(m.stroke.includes('#15803d') && m.stroke.includes('#1d4ed8') && m.lbl.length === 2 && m.lbl[0].split(':')[1] !== m.lbl[1].split(':')[1], `på kartan har såt 1 och såt 2 olika färger, även etiketterna (${JSON.stringify(m)})`); }
    await C.screenshot({path:shot('c_jaktinfo_karta.png')});
    await C.click(icon(pB)); await W(C, 200);
    check((await C.innerText('.modal')).includes('Alice Test står här i Mossen') && await C.locator('.modal [data-pm]').count() === 0 && await C.locator('.modal a[href*="google.com/maps/dir"]').count() === 1, 'ett tryck på ett pass visar vem som står där och Navigera, men inget att ändra');
    await C.click('#vpClose'); await W(C, 200);
    await C.click('#planMapBar [data-pmd="next"]'); await W(C, 400);
    check((await C.innerText('#planMapBar')).includes('Såt 2 av 2') && (await C.innerText(icon(pA))).includes('Alice Test'), 'pilen på kartan byter till nästa såt');
    await C.click('#pmDone'); await W(C, 400);
    check(!(await C.isVisible('#planMapBar')) && await C.isVisible('#huntInfo') && (await C.innerText('#huntInfo .hi-tab.on')).includes('Såt 2') && await C.locator('.pm-icon').count() === 0, 'Tillbaka visar jakten igen, i den såt man tittade på');
    await C.click('#hiClose'); await W(C, 200);
    check(JSON.stringify(PLN()) === before, 'att titta ändrar inget i planen');
    // Jaktledaren når planeringen härifrån
    await team(B, 'jakt'); await W(B, 200);
    await B.click(`#hc-${gid}-${hid} [data-j="hunt-info"].btn`); await W(B, 300);
    check(await B.isVisible('#huntInfo') && await B.locator('#huntInfo [data-hi="plan"]').count() === 1, 'jaktledaren öppnar jakten med Pass och såtar, och kan gå till planeringen');
    await B.click('#hiClose'); await W(B, 200); }
  // under jakten: Carl ser sitt pass i nästa såt, jaktledaren startar såten
  await W(C, 400); await team(C, 'jakt');
  check((await C.innerText('#paneJakt')).includes('Ditt pass i nästa såt, Mossen: Pass 1 – bäcken'), 'Carl ser sitt pass i nästa såt');
  check(await B.locator(`[data-j="drive-start"][data-h="${hid}"]`).count() === 1 && await C.locator('[data-j="drive-start"]').count() === 0, 'jaktledaren kan starta såten, gästen kan inte');
  await B.click(`[data-j="drive-start"][data-h="${hid}"]`); await W(B, 1200); await W(C, 600);
  check(PLN().cur && PLN().cur.did === dM && PLN().cur.on === true && (await C.innerText('#driveBar')).includes('Mossen har startat') && (await C.innerText('#driveBar')).includes('Ditt pass: Pass 1 – bäcken'), `Mossen startar: Carl får besked överst med sitt pass (${await C.innerText('#driveBar')})`);
  await team(C, 'chat'); check((await C.innerText('#paneJakt')).includes('Mossen har startat. Gå till era pass.'), 'starten skickas i chatten'); await team(C, 'jakt');
  await C.screenshot({path:shot('c_drive_start.png')});
  { const f = await C.evaluate(() => { const c = document.getElementById('map'), out = document.querySelector('.pin-icon:not(.pin-in)');
      return {cls:c.classList.contains('drive-focus'), emph:document.querySelectorAll('.leaflet-planTop-pane .plan-drive.emph').length, mask:document.querySelectorAll('.leaflet-planMask-pane .plan-mask').length, lbl:(document.querySelector('.plan-lbl.drive.emph') || {}).innerText || '', dim:out ? +getComputedStyle(out).opacity : 1}; });
    check(f.cls && f.emph === 1 && f.mask === 1 && f.lbl.includes('Mossen') && f.lbl.includes('pågår') && f.dim < 0.5, `medan såten pågår är den tydlig, kartan utanför mörkare och nålar utanför blekare (${JSON.stringify(f)})`); }
  await B.click(`[data-j="drive-stop"][data-h="${hid}"]`); await W(B, 100); await B.click(`[data-j="drive-stop"][data-h="${hid}"]`); await W(B, 1200); await W(C, 600); await W(A, 400);
  check(PLN().cur.on === false && PLN().drives[dM].done > 0 && (await C.innerText('#driveBar')).includes('Såten är bruten, patron ur.'), 'jaktledaren bryter såten efter en bekräftelse: alla får besked överst');
  check(!(await C.evaluate(() => document.getElementById('map').classList.contains('drive-focus'))) && await C.locator('.plan-mask').count() === 0 && await C.locator('.plan-drive.emph').count() === 0, 'när såten är bruten ritas kartan som vanligt igen');
  check((await C.innerText('#paneJakt')).includes('Såten är bruten, patron ur.') && (await A.innerText('#paneJakt')).includes('Såten är bruten, patron ur.'), 'Såten är bruten, patron ur. skickas i chatten till alla');
  // samlingsplats och återsamling
  await B.click(`[data-j="plan"][data-h="${hid}"]`); await W(B, 300);
  await B.click('#planBody [data-pl="meet-add"]'); await W(B, 400);
  // I första hand en kartnål i jaktens område: parkering, stuga och liknande överst
  { const rows = await B.locator('.mt-pin').allInnerTexts(), lbl = (await B.innerText('.mt-list')).toLowerCase();
    check(rows.length >= 3 && lbl.startsWith('förslag') && /Jaktstugan|Bommen/.test(rows[0]) && await B.isVisible('#mtNew'), `Lägg till samlingsplats visar kartnålarna, med förslag överst, och Ny position på kartan (${rows.slice(0, 3).map(r => r.split('\n')[0])})`); }
  const pinPick = (await st(B)).pins.find(p => p.name === 'Jaktstugan (ny)');
  await B.click(`.mt-pin[data-pid="${pinPick.id}"]`); await W(B, 800);
  { const mm = Object.values(PLN().meets || {}).find(m => m.name === 'Jaktstugan (ny)');
    check(mm && Math.abs(mm.lat - pinPick.lat) < 1e-6 && Math.abs(mm.lng - pinPick.lng) < 1e-6 && await B.isVisible('#planBody'), 'en vald kartnål blir samlingsplats med nålens namn och position'); }
  await B.click('#planBody [data-pl="meet-add"]'); await W(B, 400);
  check(await B.isDisabled(`.mt-pin[data-pid="${pinPick.id}"]`) && (await B.innerText(`.mt-pin[data-pid="${pinPick.id}"]`)).includes('redan samlingsplats'), 'en nål som redan är samlingsplats kan inte väljas igen');
  await B.click('#mtNew'); await W(B, 400);
  check(await B.isVisible('#placebar') && (await B.innerText('#placeOk')) === 'Samlingsplats här', 'Ny position på kartan placeras med korset');
  await B.click('#placeOk'); await W(B, 300); await B.fill('#mtName', 'boden'); await B.click('#mtForm button[type=submit]'); await W(B, 800);
  const mid = Object.keys(PLN().meets || {}).find(k => PLN().meets[k].name === 'boden'), meet = mid && PLN().meets[mid];
  check(meet && meet.name === 'boden' && typeof meet.lat === 'number' && await B.isVisible('#planBody'), 'samlingsplatsen boden är sparad i planen');
  await B.click('#plClose'); await W(B, 300);
  await B.click(`[data-j="drive-call"][data-h="${hid}"][data-m="${mid}"]`); await W(B, 1200); await W(C, 600);
  { const bar = await C.innerText('#driveBar'), href = await C.getAttribute('#driveNav', 'href');
    check(PLN().call && PLN().call.name === 'boden' && bar.includes('Återsamling vid boden') && href.includes('google.com/maps/dir') && href.includes('destination=' + meet.lat.toFixed(6)), `återsamling vid boden: alla får en hänvisning att navigera dit (${bar})`); }
  await team(C, 'chat'); check((await C.innerText('#paneJakt')).includes('Återsamling vid boden.') && await C.locator('.meet-icon.on').count() === 1, 'återsamlingen skickas i chatten och syns på kartan'); await team(C, 'jakt');
  await C.screenshot({path:shot('c_drive_call.png')});
  await B.evaluate(([g, h]) => document.getElementById(`hc-${g}-${h}`).querySelector('.drive-list').scrollIntoView(), [gid, hid]); await B.screenshot({path:shot('b_drive_card.png')});
  await C.click('#driveBar [data-db="x"]'); await W(C, 200);
  check(await C.isHidden('#driveBar'), 'raden överst går att stänga');
  // nästa såt: hundföraren och passkyttarna får det som gäller i såt 2
  check((await B.innerText(`[data-j="drive-start"][data-h="${hid}"]`)).includes('Starta Såt 2'), 'nästa såt i ordningen är Såt 2');
  await B.click(`[data-j="drive-start"][data-h="${hid}"]`); await W(B, 1200); await W(C, 600);
  const carlPass2 = Object.entries(PLN().drives[d2].pass).find(([, x]) => x.uid === 'anon-carl');
  check(PLN().cur.did === d2 && !PLN().call && (await C.isVisible('#driveBar')) && (carlPass2 ? (await C.innerText('#driveBar')).includes('Ditt pass: ' + data.groups[gid].pins[aid][carlPass2[0]].name) : true), 'Såt 2 startar: återsamlingen tas bort och Carl får sitt nya pass');
  check(JSON.stringify(Object.keys(await C.evaluate(([g, h]) => __fk.planStands(__fk.cloud.groups[g].huntPlan[h]), [gid, hid])).sort()) === JSON.stringify(Object.keys(PLN().drives[d2].pass).concat(Object.keys(PLN().stands || {}).filter(k => PLN().stands[k].no)).filter((v, i, a) => a.indexOf(v) === i).sort()), 'passen som gäller är såt 2:s');
  check(await C.evaluate(([g, h]) => firebase.database().ref(`groups/${g}/huntPlan/${h}/cur`).set({did:'x', on:true, t:Date.now()}).then(() => 'ok', () => 'denied'), [gid, hid]) === 'denied', 'gästen kan inte starta eller bryta en såt');
  await B.click(`[data-j="drive-stop"][data-h="${hid}"]`); await W(B, 100); await B.click(`[data-j="drive-stop"][data-h="${hid}"]`); await W(B, 900);
  check(PLN().drives[d2].done > 0 && !(await B.locator(`[data-j="drive-start"][data-h="${hid}"]`).count()), 'när alla såtar är brutna finns ingen nästa såt');
  // Kommande jakt: delningen startar själv när jakten startar och slutar när den är slut
  const h2 = 'h2kvall', t2 = Date.now();
  await B.evaluate(() => { __fk.cloud.cleanAfter = 6000; });   // i appen: en timme efter sluttiden
  await B.evaluate(([g, h, t]) => firebase.database().ref().update({[`groups/${g}/hunts/${h}`]: {name:'Kvällsjakt', day:'2026-11-14', starts:t + 20000, expires:t + 31000, code:'KVALL234', by:'bob', created:t, areas:{}, species:{}}, 'huntCodes/KVALL234': {gid:g, hid:h, expires:t + 31000}}), [gid, h2, t2]); await W(A, 500);
  check((await A.innerText('#paneJakt')).includes('Kvällsjakt') && (await A.innerText('#paneJakt')).includes('startar automatiskt'), 'Alice ser den kommande jakten under fliken Jakt');
  { const k0 = (data.groups[gid].huntKey || {})[h2] || {}, left = t2 + 20000 - Date.now();
    check(/^[0-9a-f]{16}$/.test(k0.kid || '') && (k0.w || {}).bob && left > 0, `jaktledaren Bobs app skapar kvällsjaktens nyckel när jakten planeras (${left} ms före start)`); }
  await team(A, 'plan');
  check((await A.innerText('#paneJakt')).includes('Kvällsjakt') && (await A.innerText('#paneJakt')).includes('KOMMANDE'), 'och med kort och svarsknappar under Planera');
  await A.click(`[data-j="rsvp"][data-h="${h2}"]`); await W(A, 600); await team(A, 'jakt');
  const hp2 = () => decPos(gid, h2, (data.groups[gid].huntPos || {})[h2]);
  check(((data.groups[gid].huntRsvp || {})[h2] || {}).alice && !(await A.isChecked('#shareToggle')) && !hp2().alice, 'Alice deltar i kvällsjakten, men inget delas innan den startar');
  // Jaktens nyckel skapas redan när jakten är planerad, och Alice får den före start (D57)
  await waitFor(async () => !!((((data.groups[gid].huntKey || {})[h2] || {}).w || {}).alice), 5000);
  { const k2 = (data.groups[gid].huntKey || {})[h2] || {}, left = t2 + 20000 - Date.now();
    check(k2.kid && (k2.w || {}).bob && (k2.w || {}).alice && left > 0, `kvällsjaktens nyckel skapas när den är planerad och lämnas över till Alice före start (${JSON.stringify(Object.keys(k2.w || {}))}, ${left} ms före start)`); }
  await A.waitForTimeout(Math.max(0, t2 + 20000 - Date.now()) + 1800);
  // Den första i jakten skapar jaktens nyckel, och positionen skickas när den finns (några sekunder)
  await waitFor(async () => !!hp2().alice, 7000);
  { const dbg = {tog:await A.isChecked('#shareToggle'), kid:(((data.groups[gid].huntKey || {})[h2]) || {}).kid || null, raw:!!((data.groups[gid].huntPos || {})[h2] || {}).alice, key:!!KEYS[gid + '/' + h2], old:!!hp().alice, hk:await A.evaluate(() => __fk.hkState()), sh:await A.evaluate(g => __fk.shareHuntsOf(g), gid), why:await A.evaluate(([g, h]) => __fk.hkWhy(g, h), [gid, h2]), pos:await A.evaluate(() => !!__fk.myPosNow()), sharing:await A.evaluate(() => __fk.cloud.sharing), w:Object.keys(((((data.groups[gid].huntKey || {})[h2]) || {}).w) || {}), mk:Object.keys(data.groups[gid].msgKeys || {})};
    check(dbg.tog && hp2().alice && !dbg.old, `när kvällsjakten startar delas Alices position automatiskt, bara i den jakten ${JSON.stringify(dbg)}`); }
  await A.waitForTimeout(Math.max(0, t2 + 31000 - Date.now()) + 1800);
  check(!(await A.isChecked('#shareToggle')) && (await A.evaluate(() => __fk.cloud.sharing)) === false, 'när kvällsjakten är slut slutar delningen av sig själv');
  await team(B, 'jakt');
  check(!!data.groups[gid].hunts[h2] && (await B.innerText('#paneJakt')).includes('Flyttas till tidigare jakter'), 'en jakt som passerat sluttiden finns kvar en stund, med besked om när den flyttas till tidigare jakter');
  await B.waitForTimeout(Math.max(0, t2 + 31000 + 6000 - Date.now()) + 2500);
  check(!data.groups[gid].hunts[h2] && !(data.groups[gid].huntRsvp || {})[h2] && !(data.groups[gid].huntPos || {})[h2] && !(data.huntCodes || {})['KVALL234'], 'kvällsjakten städas bort av sig själv efter sluttiden, med kod, svar och positioner');
  await B.evaluate(() => { __fk.cloud.cleanAfter = 3600000; });
  // Ingen jaktledare öppnar appen: en vanlig medlem tar bort jaktens delade data en timme efter sluttiden
  { await B.evaluate(() => { __fk.cloud.cleanAfter = 1e12; });   // Bob (jaktledare) städar inte den här gången
    data.groups[gid].members.alice.role = 'editor'; await pump(); await W(A, 300);
    const h9 = 'h9gammal', t9 = Date.now() - 3600000 - 70000;
    data.groups[gid].hunts[h9] = {name:'Gammal jakt', day:'2026-11-01', expires:t9, code:'GAMMAL99', by:'bob', created:t9 - 3600000};
    for(const k of ['huntPos', 'huntTrail', 'huntKey', 'huntMsg', 'huntCheck', 'huntPhone', 'huntObs']) (data.groups[gid][k] = data.groups[gid][k] || {})[h9] = {bob:{x:1}};
    await pump(); await W(A, 900);
    const left = ['huntPos', 'huntTrail', 'huntKey', 'huntMsg', 'huntCheck', 'huntPhone'].filter(k => (data.groups[gid][k] || {})[h9]);
    check(!left.length && !!data.groups[gid].hunts[h9] && !!data.groups[gid].huntObs[h9], `en vanlig medlem tar bort en avslutad jakts positioner, spår, meddelanden, incheckningar och telefonnummer; jakten och observationerna lämnas åt jaktledaren ${left}`);
    delete data.groups[gid].hunts[h9]; delete data.groups[gid].huntObs[h9]; data.groups[gid].members.alice.role = 'admin'; await pump();
    await B.evaluate(() => { __fk.cloud.cleanAfter = 3600000; }); await W(A, 300); }
  // ---- Planera i förväg: kalender, inbjudan, avböj, automatisk start och start för hand ----
  check(await A.evaluate(() => [[2026, 0, 1], [2027, 0, 1], [2026, 10, 16], [2026, 11, 28]].map(([y, m, d]) => __fk.isoWeek(new Date(y, m, d))).join()) === '1,53,47,53', 'kalendern räknar veckonummer rätt');
  const futD = new Date(); futD.setDate(futD.getDate() + 40);
  const futISO = `${futD.getFullYear()}-${String(futD.getMonth() + 1).padStart(2, '0')}-${String(futD.getDate()).padStart(2, '0')}`;
  const MONS = ['jan','feb','mar','apr','maj','jun','jul','aug','sep','okt','nov','dec'];
  await team(B, 'plan'); await B.click(`[data-j="hunt-new"][data-g="${gid}"]`); await W(B, 200);
  check(await B.isChecked('input[name=hfMode][value=manual]') && await B.isDisabled('#hfStart'), 'en ny jakt startas för hand som standard, utan starttid');
  await B.fill('#hfDay', futISO); await B.dispatchEvent('#hfDay', 'change'); await B.fill('#hfEnd', '23:58');
  check((await B.inputValue('#hfName')) === `Jakt ${futD.getDate()} ${MONS[futD.getMonth()]} ${futD.getFullYear()}`, `namnet följer det valda datumet: ${await B.inputValue('#hfName')}`);
  await B.click('#hfOk'); await W(B, 700);
  { const t = await A.innerText('#toast'), cal = await A.evaluate(() => document.getElementById('tab-kalender').innerText);
    check(t.includes('Du är inbjuden till') && t.includes('Älglaget') && /\d/.test(cal) && await A.isVisible('#btnBell.on'), `Alice får en rad om inbjudan, och klockan och Kalender i menyn visar den (${t} | ${cal})`); }
  check(!(await B.innerText('#toast')).includes('Du är inbjuden'), 'den som planerar jakten får ingen inbjudan till den');
  const h3 = Object.keys(data.groups[gid].hunts).find(k => data.groups[gid].hunts[k].day === futISO), H3 = () => data.groups[gid].hunts[h3];
  check(h3 && H3().manual && H3().expires === new Date(futD.getFullYear(), futD.getMonth(), futD.getDate(), 23, 58, 59).getTime() && H3().starts === H3().expires - 1000 && data.huntCodes[H3().code].hid === h3, 'jakten planeras för ett datum långt fram, med jaktkod');
  check(await A.evaluate(([g, h]) => firebase.database().ref('groups/' + g + '/huntPos/' + h + '/alice').set({e:'A'.repeat(60), k:'0123456789abcdef', t:Date.now()}).then(() => 'ok', () => 'denied'), [gid, h3]) === 'denied', 'den planerade jakten tar inte emot positioner');
  await go(A, 'jakt');
  check((await A.innerText('#paneJakt')).includes('Du har en inbjudan att svara på') && await A.locator(`#paneJakt .cal-row.me-invite [data-j="hunt-info"][data-h="${h3}"]`).count() >= 1, 'Alice ser inbjudan till den planerade jakten i Jakt-fliken');
  await A.click('[data-j="cal"]'); await W(A, 300);
  check(await A.isVisible('#calBox') && await A.locator('.cal-day.today').count() === 1 && await A.locator('.cal-grid .cal-wk').count() >= 5, 'kalendern öppnas med dagens datum markerat och veckonummer');
  for(let i = 0; i < 3 && !(await A.locator(`.cal-day[data-d="${futISO}"]`).count()); i++){ await A.click('[data-c="next"]'); await W(A, 100); }
  check(await A.locator(`.cal-day[data-d="${futISO}"] .cdot.invite`).count() === 1, 'dagen för den planerade jakten har en markering för inbjudan');
  await A.click(`.cal-day[data-d="${futISO}"]`); await W(A, 200);
  { const ct = await A.innerText('#calBox'); check(ct.includes(H3().name) && ct.includes('Startas av jaktledaren') && ct.toUpperCase().includes('INBJUDAN') && await A.locator('#calBox [data-c="plan"]').count() === 1, `dagen visar jakten, att den startas för hand och att Alice är inbjuden: ${ct.split('\n').slice(-8).join(' | ')}`); }
  // Trycker man på jakten i kalendern visas jakten: när, vilt och pass
  await A.click(`#calBox .cal-name[data-h="${h3}"]`); await W(A, 300);
  { const it = await A.innerText('#huntInfo'); check(await A.isVisible('#huntInfo') && it.includes(H3().name) && it.includes('startas av jaktledaren') && it.toLowerCase().includes('jaktbart vilt') && await A.locator('#huntInfo [data-hi="team"]').count() === 1, `ett tryck på jakten i kalendern visar jakten (${it.split('\n').slice(0, 3).join(' | ')})`); }
  await A.click('#hiClose'); await W(A, 200);
  await A.evaluate(() => __fk.openCal()); await W(A, 300);
  for(let i = 0; i < 3 && !(await A.locator(`.cal-day[data-d="${futISO}"]`).count()); i++){ await A.click('[data-c="next"]'); await W(A, 100); }
  await A.click(`.cal-day[data-d="${futISO}"]`); await W(A, 200);
  await A.click(`#calBox [data-c="rsvp-no"][data-h="${h3}"]`); await W(A, 600);
  const rs3 = () => ((data.groups[gid].huntRsvp || {})[h3] || {}).alice;
  check(rs3() && rs3().no === true && (await A.innerText('#calBox')).toUpperCase().includes('DU HAR AVBÖJT') && await A.locator(`.cal-day[data-d="${futISO}"] .cdot.no`).count() === 1, 'Alice avböjer i kalendern: svaret sparas och syns');
  await W(B, 300);
  check((await B.innerText(`#hc-${gid}-${h3}`)).includes('Avböjt: Alice Test'), 'jaktledaren ser vem som har avböjt');
  await A.click(`#calBox [data-c="rsvp"][data-h="${h3}"]`); await W(A, 600);
  check(rs3() && !rs3().no && (await A.innerText('#calBox')).toUpperCase().includes('DU DELTAR') && !(await A.evaluate(() => __fk.cloud.sharing)), 'Alice ångrar sig och deltar, men inget delas innan jakten startar');
  // Kalenderfil till telefonens kalender: alla kommande jakter, och en enskild jakt
  { const [dl] = await Promise.all([A.waitForEvent('download'), A.click('#calBox [data-c="ics"]')]);
    const txt = require('fs').readFileSync(await dl.path(), 'utf8'), lines = txt.split('\r\n');
    const ev = txt.split('BEGIN:VEVENT').slice(1).find(e => e.includes(`UID:${gid}-${h3}@jaktkartan`)) || '';
    check(/^hayabusa-hunting-jakter-\d{4}-\d\d-\d\d\.ics$/.test(dl.suggestedFilename()) && txt.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n') && txt.endsWith('END:VCALENDAR\r\n')
      && ev.includes(`DTSTART;VALUE=DATE:${futISO.replace(/-/g, '')}`) && ev.includes('SUMMARY:' + H3().name) && ev.includes('STATUS:CONFIRMED') && ev.includes('Du deltar')
      && lines.every(l => Buffer.byteLength(l) <= 75) && !/[^\r]\n/.test(txt) && !txt.includes(H3().code) && !/LOCATION|GEO/.test(txt) && (await A.innerText('#toast')).includes('Kalenderfilen'),
      `Exportera kalenderfil ger en .ics med jakten som heldag (startas för hand), utan jaktkod och plats (${dl.suggestedFilename()})`); }
  { const [dl] = await Promise.all([A.waitForEvent('download'), A.click(`#calBox [data-c="ics1"][data-h="${h3}"]`)]);
    const txt = require('fs').readFileSync(await dl.path(), 'utf8');
    check(dl.suggestedFilename() === `jakt-${futISO}.ics` && txt.split('BEGIN:VEVENT').length === 2 && txt.includes(`UID:${gid}-${h3}@jaktkartan`), 'Till telefonens kalender ger en fil med bara den jakten'); }
  // Google Kalender: en länk som öppnar en ny händelse med jakten ifylld
  { const l = A.locator(`#calBox .cal-row:has([data-c="ics1"][data-h="${h3}"]) a[data-gcal]`), href = await l.getAttribute('href'), u = new URL(href), q = u.searchParams;
    const [y, m, d] = futISO.split('-').map(Number), nx = new Date(y, m - 1, d + 1), nxs = `${nx.getFullYear()}${String(nx.getMonth() + 1).padStart(2, '0')}${String(nx.getDate()).padStart(2, '0')}`;
    check(u.origin + u.pathname === 'https://calendar.google.com/calendar/render' && q.get('action') === 'TEMPLATE' && q.get('text') === H3().name && q.get('dates') === futISO.replace(/-/g, '') + '/' + nxs
      && q.get('details').includes('Älglaget') && !href.includes(H3().code) && await l.getAttribute('target') === '_blank' && (await l.getAttribute('rel')).includes('noopener'),
      `Google Kalender öppnar en ny heldagshändelse med jakten ifylld (${q.get('dates')})`);
    const t = await A.evaluate(([g, h]) => { const x = __fk.calHunts().find(y => y.g.id === g && y.hid === h); return __fk.calGcalUrl(Object.assign({}, x, {h:Object.assign({}, x.h, {manual:false, starts:Date.UTC(2027, 0, 3, 7, 30), expires:Date.UTC(2027, 0, 3, 14, 0)})})); }, [gid, h3]);
    check(new URL(t).searchParams.get('dates') === '20270103T073000Z/20270103T140000Z', 'en jakt med starttid får start- och sluttid i Google Kalender'); }
  await A.click(`#calBox [data-c="go"][data-h="${h3}"]`); await W(A, 500);
  check(!(await A.isVisible('#calBox')) && await A.isVisible(`#hc-${gid}-${h3}`) && (await A.getAttribute('#sub-plan', 'aria-selected')) === 'true', 'Visa jakten visar jaktkortet under jaktlagets flik Planera');
  // En gäst går med i den planerade jakten före start: ser jaktmarken, nålarna, planen och vilka som deltar, men inga positioner
  { const G = await mkPage(browser, 'gast', '#j-' + H3().code);
    await G.fill('#gName', 'Greta Gäst'); await G.click('[data-j="login-guest"]'); await W(G, 1200); await team(G, 'jakt'); await W(G, 400);
    // vänta tills gästen är inloggad och jaktens vy med deltagarna är ritad
    for(let i = 0; i < 30 && !(await G.isVisible('[data-j="guest-zoom"]') && /deltar från laget/i.test(await G.innerText('#paneJakt'))); i++){ await W(G, 200); if(i === 10) await team(G, 'jakt'); }
    const sg = await st(G), areaPins = Object.keys(data.groups[gid].pins[aid]).length, txt = await G.innerText('#paneJakt');
    check(data.groups[gid].guests['anon-gast'] && data.groups[gid].guests['anon-gast'].hid === h3 && H3().starts > Date.now(), 'gästen går med i jakten med jaktkoden innan den har startat');
    check(sg.areas.some(a => a.id === aid && a.border) && sg.pins.filter(p => p.areaId === aid).length === areaPins, `före start ser gästen jaktmarkens gräns och alla ${areaPins} nålar i den`);
    check(txt.toLowerCase().includes('deltar från laget (1)') && txt.includes('Alice Test') && txt.includes(H3().name), `före start ser gästen jakten och vilka i laget som deltar (${txt.split('\n').find(l => /deltar från/i.test(l)) || ''})`);
    const view0 = await G.evaluate(() => __fk.map.getBounds().toBBoxString());
    await G.click('[data-j="guest-zoom"]'); await W(G, 700);
    const inView = await G.evaluate(a => { const b = __fk.map.getBounds(), s = __fk.state(); return s.pins.filter(p => p.areaId === a).every(p => b.contains([p.lat, p.lng])) && b.toBBoxString(); }, aid);
    check(inView && inView !== view0, 'Visa jaktmarken på kartan zoomar till jaktmarken så att alla dess nålar syns');
    const rd = await G.evaluate(([g, h]) => Promise.all(['huntPos', 'huntTrail', 'huntObs', 'huntMsg'].map(k => firebase.database().ref(`groups/${g}/${k}/${h}`).get().then(() => 'ok', () => 'denied'))), [gid, h3]);
    check(rd.every(x => x === 'denied') && await G.isDisabled('#shareToggle'), `före start ser gästen inga positioner, spår, observationer eller meddelanden, och kan inte dela sin position (${rd})`);
    check(!G.errs.length, `inga JS-fel för gästen före start: ${G.errs.slice(0, 2)}`);
    const hadKey = !!(data.groups[gid].msgKeys || {})['anon-gast'];
    await G.click('[data-j="guest-leave"]'); await W(G, 600);
    // Nyckeln, gästposten och kontot tas bort efter varandra: vänta tills kontot är borta (högst 5 s)
    let gDel = [];
    for(let i = 0; i < 25; i++){ gDel = await G.evaluate(() => [window.__deleted || 0, !!firebase.auth().currentUser]); if(gDel[0]) break; await W(G, 200); }
    for(let i = subs.length - 1; i >= 0; i--) if(subs[i].page === G) subs.splice(i, 1);
    await G.context().close();
    check(!(data.groups[gid].guests || {})['anon-gast'], 'gästen lämnar jakten');
    check(hadKey && !(data.groups[gid].msgKeys || {})['anon-gast'] && gDel[0] === 1 && !gDel[1], `gästen som lämnat sin sista jakt tar bort sin meddelandenyckel och sitt anonyma konto (${hadKey}, ${gDel})`); }
  // Inbjudna: bara utvalda medlemmar
  await team(B, 'plan'); await B.click(`[data-j="hunt-edit"][data-h="${h3}"]`); await W(B, 300);
  check(await B.isChecked('input[name=hfInv][value=all]') && !(await B.isVisible('#hfMembers')), 'en jakt bjuder från början in hela laget');
  await B.check('input[name=hfInv][value=some]', {force:true}); await W(B, 100);
  const memRows = await B.locator('#hfMembers [data-mem]').count();
  check(await B.isVisible('#hfMembers') && memRows === Object.keys(data.groups[gid].members).length && await B.isChecked('#hfMembers [data-mem="bob"]'), `Utvalda medlemmar visar lagets medlemmar, med en själv förvald (${memRows})`);
  await B.click('#hfNone'); await B.click('#hfOk'); await W(B, 300);
  check(!H3().invited && (await B.innerText('#toast')).includes('minst en medlem'), 'utan någon vald sparas inte jakten');
  await B.check('#hfMembers [data-mem="alice"]', {force:true}); await B.click('#hfOk'); await W(B, 800);
  check(JSON.stringify(H3().invited) === '{"alice":true}' && rs3() && !rs3().no, 'jakten bjuder bara in Alice, och hennes svar finns kvar');
  { const card = (await B.innerText(`#hc-${gid}-${h3}`)).toLowerCase();
    if(!card.includes('du är inte inbjuden')) console.log('DBG card', JSON.stringify(card));
    check(card.includes('du är inte inbjuden') && /inbjudna: 1 av \d+ medlemmar/.test(card) && !(await B.locator(`#hc-${gid}-${h3} [data-j="rsvp"]`).count()), 'Bob ser att han inte är inbjuden, och kan inte svara Jag deltar'); }
  check(await B.evaluate(([g, h]) => firebase.database().ref(`groups/${g}/huntRsvp/${h}/bob`).set({name:'Bob', t:Date.now()}).then(() => 'ok', () => 'denied'), [gid, h3]) === 'denied', 'den som inte är inbjuden kan inte heller svara via databasen');
  await team(A, 'plan'); await W(A, 300);
  check((await A.innerText(`#hc-${gid}-${h3}`)).toLowerCase().includes('du deltar'), 'Alice är inbjuden och deltar');
  await B.click(`[data-j="hunt-edit"][data-h="${h3}"]`); await W(B, 300);
  check(await B.isChecked('input[name=hfInv][value=some]') && await B.isChecked('#hfMembers [data-mem="alice"]') && !(await B.isChecked('#hfMembers [data-mem="bob"]')), 'Ändra jakt visar de inbjudna');
  await B.check('input[name=hfInv][value=all]', {force:true}); await B.click('#hfOk'); await W(B, 800);
  check(!H3().invited, 'Hela laget tar bort urvalet');
  // Fliken Planera: den kommande jaktens såtar är tydliga och resten av kartan nedtonad; i fliken Jakt som vanligt
  await B.evaluate(([g, h, ring]) => firebase.database().ref(`groups/${g}/huntPlan/${h}/drives/dp1`).set({name:'Planerad såt', ring, ord:0}), [gid, h3, PLN().drives[dM].ring]); await W(B, 600);
  const focusB = () => B.evaluate(() => ({on:document.getElementById('map').classList.contains('drive-focus'), emph:document.querySelectorAll('.plan-drive.emph').length, lbl:(document.querySelector('.plan-lbl.drive.emph') || {}).innerText || ''}));
  // Den kommande jaktens skyttar syns på kartan först när man planerar: inte i listan över jaktlag, inte i fliken Jakt
  await B.evaluate(([g, h, p]) => firebase.database().ref(`groups/${g}/huntPlan/${h}/stands/${p}`).set({who:'Planerad skytt'}), [gid, h3, pA]); await W(B, 500);
  const plannedLbl = () => B.evaluate(() => [...document.querySelectorAll('.plan-lbl.who')].some(e => e.innerText.includes('Planerad skytt')));
  await go(B, 'jakt'); await W(B, 300);
  const lblList = await plannedLbl();
  await team(B, 'jakt'); await W(B, 300);
  const lblJakt = await plannedLbl();
  await team(B, 'plan'); await W(B, 400);
  check(!lblList && !lblJakt && await plannedLbl(), `en kommande jakts skyttar syns på kartan bara i fliken Planera (lista ${lblList}, Jakt ${lblJakt})`);
  { const f = await focusB(); check(f.on && f.emph === 1 && f.lbl.includes('Planerad såt'), `i fliken Planera är den kommande jaktens såt tydlig (${JSON.stringify(f)})`); }
  await team(B, 'jakt'); await W(B, 400);
  { const f = await focusB(); check(!f.on && f.emph === 0, `i fliken Jakt ritas såtarna som vanligt när ingen såt pågår (${JSON.stringify(f)})`); }
  await B.evaluate(([g, h]) => firebase.database().ref(`groups/${g}/huntPlan/${h}`).remove(), [gid, h3]); await W(B, 400);
  await team(B, 'plan'); await W(B, 300);
  // automatisk start
  await B.click(`[data-j="hunt-edit"][data-h="${h3}"]`); await W(B, 300);
  check(await B.isChecked('input[name=hfMode][value=manual]') && !(await B.isDisabled('#hfDay')), 'en planerad jakt går att ändra, även datum och start');
  await B.check('input[name=hfMode][value=auto]'); check(!(await B.isDisabled('#hfStart')), 'tiden går att välja när jakten ska starta automatiskt');
  await B.fill('#hfStart', '08:30'); await B.click('#hfOk'); await W(B, 700);
  check(!H3().manual && H3().starts === new Date(futD.getFullYear(), futD.getMonth(), futD.getDate(), 8, 30).getTime() && (await B.innerText(`#hc-${gid}-${h3}`)).includes('startar automatiskt') && (await B.innerText(`#hc-${gid}-${h3}`)).toUpperCase().includes('KOMMANDE'), 'jakten startar automatiskt kl. 08.30 den dagen');
  await A.click(`[data-j="rsvp-no"][data-h="${h3}"]`); await W(A, 500);
  // ---- Väder och vind för den planerade jakten ----
  { const card = () => B.innerText(`#hc-${gid}-${h3}`);
    check((await card()).includes('Väderprognosen för') && (await card()).includes('kommer') && !fcUrls.some(u => u.includes(futISO)), 'en jakt mer än 16 dagar fram: kortet säger när prognosen kommer, och ingen prognos hämtas');
    const tom = new Date(); tom.setDate(tom.getDate() + 1);
    const tomISO = `${tom.getFullYear()}-${String(tom.getMonth() + 1).padStart(2, '0')}-${String(tom.getDate()).padStart(2, '0')}`;
    await B.click(`[data-j="hunt-edit"][data-h="${h3}"]`); await W(B, 300);
    await B.fill('#hfDay', tomISO); await B.dispatchEvent('#hfDay', 'change'); await B.fill('#hfStart', '08:30'); await B.fill('#hfEnd', '16:00'); await B.click('#hfOk'); await W(B, 900);
    const fu = fcUrls.filter(u => u.includes(`start_date=${tomISO}&end_date=${tomISO}`)), q = fu.length ? new URL(fu[0]).searchParams : null;
    check(H3().day === tomISO && fu.length >= 1 && Math.abs(+q.get('latitude') - 58.72) < 0.05 && Math.abs(+q.get('longitude') - 14.6) < 0.05 && q.get('wind_speed_unit') === 'ms' && ['wind_direction_10m', 'wind_gusts_10m', 'weather_code', 'temperature_2m', 'precipitation'].every(v => q.get('hourly').split(',').includes(v)),
      `prognosen för jaktdagen hämtas för jaktens område (${fu.length} anrop, ${q && q.get('latitude')}, ${q && q.get('longitude')})`);
    // Prognosen ritas när svaret har kommit: vänta på den (högst 6 s) i stället för en fast tid, som är för kort på en långsam CI
    let ct = await card(); for(let i = 0; i < 30 && !ct.includes('Väder kl.'); i++){ await W(B, 200); ct = await card(); }
    check(ct.includes('Väder kl. 08–16') && ct.includes('Lätt regn, 1–5 °C, 1,2 mm') && ct.includes('vind från VSV') && ct.includes('byar upp till'), `kortet under Planera sammanfattar vädret under jakttiden (${ct.split('\n').find(l => l.includes('Väder')) || ''})`);
    await B.click(`#hc-${gid}-${h3} details.fc-box summary`); await W(B, 200);
    check(await B.locator(`#hc-${gid}-${h3} .fc-row:not(.fc-head)`).count() === 9 && (await B.innerText(`#hc-${gid}-${h3} .fc-tab`)).includes('1,2 mm'), 'timme för timme från 08 till 16, med nederbörd');
    const fcN = fcUrls.length; await team(B, 'jakt'); await team(B, 'plan'); await W(B, 300);
    check(fcUrls.length === fcN && await B.locator(`#hc-${gid}-${h3} details.fc-box[open]`).count() === 1, 'prognosen hämtas inte igen när fliken ritas om, och rutan är kvar öppen');
    // Planera jakten: prognosen överst, en timme kan väljas och visas på kartan
    await B.click(`#hc-${gid}-${h3} [data-j="plan"]`); await W(B, 400);
    const pb = await B.innerText('#planBody');
    check(pb.toUpperCase().includes('VÄDER OCH VIND') && pb.includes('Solen går upp') && await B.locator('#planBody button.fc-row').count() === 9 && (await B.getAttribute('#planBody button.fc-row.on', 'data-fch')) === '8', 'Planera jakten visar vädret och vinden timme för timme, med första timmen vald');
    await B.click('#planBody button.fc-row[data-fch="10"]'); await W(B, 150);
    check((await B.getAttribute('#planBody button.fc-row.on', 'data-fch')) === '10' && (await B.innerText('#planBody [data-fcmap]')) === 'Visa vinden kl. 10 på kartan', 'en annan timme kan väljas');
    await B.click('#planBody [data-fcmap]'); await W(B, 600);
    let w = await B.evaluate(() => ({cur:__fk.windCur(), fc:__fk.wind.fc, chip:document.getElementById('windChip').innerText, hidden:document.getElementById('windChip').hidden, frames:__fk.wind.frames}));
    check(!(await B.isVisible('.modal')) && (await B.innerText('#planMapBar')).includes('Prognos kl. 10') && w.fc && w.cur.dir === 230 && !w.hidden && w.chip.includes('SV') && w.chip.includes('prognos kl. 10'), `på kartan visar pilarna prognosens vind kl. 10 (${JSON.stringify(w)})`);
    await B.click('#planMapBar [data-fcs="1"]'); await W(B, 300);
    w = await B.evaluate(() => ({cur:__fk.windCur(), chip:document.getElementById('windChip').innerText}));
    check((await B.innerText('#planMapBar')).includes('Prognos kl. 11') && w.cur.dir === 235 && w.chip.includes('prognos kl. 11'), 'pilarna i listen byter timme');
    await B.click('#pmDone'); await W(B, 500);
    w = await B.evaluate(() => ({fc:__fk.wind.fc, chip:document.getElementById('windChip').innerText}));
    check(!w.fc && !w.chip.includes('prognos') && await B.isVisible('#planBody'), `efter Klar visar pilarna vinden just nu igen, och planeringen öppnas (${JSON.stringify(w)})`);
    await B.click('#plClose'); await W(B, 200);
    // Kunde prognosen inte hämtas: det står, och den kan hämtas igen
    fcFail = true; await B.evaluate(() => { for(const k of Object.keys(__fk.fc.cache)) delete __fk.fc.cache[k]; }); await team(B, 'jakt'); await team(B, 'plan'); await W(B, 600);
    check((await card()).includes('kunde inte hämtas') && await B.locator(`#hc-${gid}-${h3} [data-fcr]`).count() === 1, 'kunde prognosen inte hämtas står det, med Försök igen');
    fcFail = false; await B.click(`#hc-${gid}-${h3} [data-fcr]`); await W(B, 600);
    check((await card()).includes('Väder kl. 08–16'), 'Försök igen hämtar prognosen');
    // Beräkningarna
    const calc = await B.evaluate(() => ({d:__fk.fcSum([{dir:350, speed:4, temp:1, pr:0, code:3, gust:6}, {dir:10, speed:4, temp:3, pr:0.4, code:61, gust:9}]),
      man:__fk.fcHours({manual:true, starts:new Date(2030, 0, 2, 23, 58, 58).getTime(), expires:new Date(2030, 0, 2, 23, 58, 59).getTime(), day:'2030-01-02'}), txt:__fk.wmoText(71)}));
    check(Math.min(calc.d.dir, 360 - calc.d.dir) < 1 && calc.d.gust === 9 && calc.d.tmin === 1 && calc.d.tmax === 3 && Math.abs(calc.d.pr - 0.4) < 1e-9 && calc.d.code === 61, `sammanfattningen: vind från 350° och 10° blir nord, inte syd, och vid lika väder visas det sämre (${JSON.stringify(calc.d)})`);
    check(JSON.stringify(calc.man) === '[6,18]' && calc.txt === 'Lätt snöfall', 'en jakt som startas för hand visar dagtid, 06 till 18, och vädret står på svenska');
    // Tillbaka till datumet långt fram, med sluttiden som testerna nedan räknar med
    await B.click(`[data-j="hunt-edit"][data-h="${h3}"]`); await W(B, 300);
    await B.fill('#hfDay', futISO); await B.dispatchEvent('#hfDay', 'change'); await B.fill('#hfStart', '08:30'); await B.fill('#hfEnd', '23:58'); await B.click('#hfOk'); await W(B, 800);
    check(H3().day === futISO && H3().starts === new Date(futD.getFullYear(), futD.getMonth(), futD.getDate(), 8, 30).getTime(), 'jakten flyttas tillbaka'); }
  // start för hand en annan dag: jakten flyttas till i dag
  const exp0 = H3().expires;
  await B.click(`[data-j="hunt-start"][data-h="${h3}"]`); await W(B, 100);
  check((await B.innerText(`[data-j="hunt-start"][data-h="${h3}"]`)) === 'Starta i dag?' && H3().starts > Date.now(), 'en jakt planerad till en annan dag startas först efter en bekräftelse');
  await B.click(`[data-j="hunt-start"][data-h="${h3}"]`); await W(B, 700);
  { const n = new Date(), want = new Date(n.getFullYear(), n.getMonth(), n.getDate(), 23, 58, 59).getTime();
    check(H3().day === `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}` && H3().expires === want && H3().starts <= Date.now() && data.huntCodes[H3().code].expires === want && exp0 !== want, 'jakten startar i dag, med samma sluttid på dagen, och jaktkoden följer med'); }
  await team(B, 'jakt'); await B.click(`[data-j="hunt-end"][data-h="${h3}"]`); await B.click(`[data-j="hunt-end"][data-h="${h3}"]`); await W(B, 900);
  check(!data.groups[gid].hunts[h3] && !(data.groups[gid].huntRsvp || {})[h3], 'den extra jakten är avslutad');
  // Ett fällt vilt i jakten (långt från jaktmarken, så att värmekartans filter nedan inte påverkas)
  const killT = Date.now() - 60000, huntName = data.groups[gid].hunts[hid].name;
  ((data.groups[gid].huntObs = data.groups[gid].huntObs || {})[hid] = data.groups[gid].huntObs[hid] || {}).kx1 = {sp:'Älg', n:1, lat:59.5, lng:15.5, t:killT, by:'bob', name:'Bob', kind:'kill', sex:'m', age:'ad', shooter:'Bob'};
  await pump(); await W(B, 300);
  // ---- Avsluta jakten ----
  await B.click('[data-j="hunt-end"]'); await B.click('[data-j="hunt-end"]'); await W(B, 900);
  check(!data.groups[gid].hunts && !data.huntCodes && !(data.groups[gid].guests || {})['anon-carl'], 'jakten, koden och gästposten är borta');
  check(!data.groups[gid].huntPos && !data.groups[gid].huntTrail && !data.groups[gid].huntKey && !data.groups[gid].huntObs && !data.groups[gid].huntPlan && !data.groups[gid].huntRsvp && !data.groups[gid].huntMsg && !data.groups[gid].huntCheck && !data.groups[gid].huntPhone && !(data.groups[gid].msgKeys || {})['anon-carl'], 'jaktens positioner, spår, observationer, plan, svar, meddelanden, telefonnummer och gästens nyckel raderades när jakten avslutades');
  const arch = Object.entries(data.groups[gid].obsArchive || {}).filter(([k]) => k !== 'kx1').map(([, o]) => o);
  check(arch.length === 2 && arch.every(o => !o.by && !o.name && !o.note && o.hid === hid && o.kind === 'obs') && arch.map(o => o.sp + o.n).sort().join() === 'Rådjur2,Vildsvin1', 'observationerna arkiverades utan namn när jakten avslutades');
  // ---- Statistik över fällt vilt ----
  { const srt = o => JSON.stringify(Object.entries(o || {}).sort());
    check(srt((data.groups[gid].kills || {}).kx1) === srt({sp:'Älg', n:1, t:killT, shooter:'Bob', sex:'m', age:'ad', hid, hunt:huntName}) && data.groups[gid].obsArchive.kx1.kind === 'kill' && !data.groups[gid].obsArchive.kx1.shooter,
      `fällt vilt följer med till lagets statistik med skytt, kön, ålder och jakt, men arkivet får ingen skytt (${srt((data.groups[gid].kills || {}).kx1)})`);
    await team(A, 'stat'); await W(A, 300);
    const sa = await A.innerText('#paneJakt');
    check(sa.includes('1\ndjur fällt') || sa.includes('1 djur fällt'), `statistiken visar antalet för jaktåret (${sa.slice(0, 80).replace(/\n/g, ' ')})`);
    check(sa.includes('Älg') && sa.includes('1 hane') && sa.includes('Bob') && sa.includes(huntName) && await A.locator('[data-j="kill-del"]').count() === 1, 'statistiken visar art, kön, skytt och jakt, och admin kan ta bort');
    await A.screenshot({path:shot('a_stat.png')});
    // ---- Tidigare jakter ----
    const LG = () => (data.groups[gid].huntLog || {})[hid] || {}, lgNames = () => Object.values(LG().people || {}).map(p => p.name + (p.guest ? ' (gäst)' : '')).sort();
    check(LG().name === huntName && /^\d{4}-\d{2}-\d{2}$/.test(LG().day) && LG().ends <= Date.now() && lgNames().includes('Alice Test') && lgNames().includes('Carl Gäst (gäst)') && !!(data.groups[gid].huntLog || {})[h3],
      `den avslutade jakten sparas bland tidigare jakter med namn, dag och deltagare (${lgNames().join(', ')})`);
    check(await A.locator(`#paneJakt [data-j="hlog"][data-h="${hid}"]`).count() === 1 && (await A.innerText('#paneJakt')).toUpperCase().includes('JAKTER'), 'Statistik visar jaktårets jakter');
    await A.click(`#paneJakt [data-j="hlog"][data-h="${hid}"]`); await W(A, 300);
    { const t = await A.innerText('#hlogBox');
      check(t.includes(huntName) && t.includes('Alice Test') && t.includes('Carl Gäst') && t.includes('Älg') && t.includes('skytt Bob') && t.toUpperCase().includes('OBSERVATIONER (2)') && t.includes('Rådjur × 2') && t.includes('Vildsvin'),
        `en tidigare jakt visar deltagare, fällt vilt och observationer (${t.replace(/\n/g, ' ').slice(0, 160)})`); }
    // deltagare läggs till och tas bort
    await A.fill('#hlPerson', 'Kalle utan app'); await A.click('[data-hl="p-add"]'); await W(A, 500);
    const kalle = () => Object.entries(LG().people || {}).find(([, p]) => p.name === 'Kalle utan app');
    check(!!kalle() && (await A.innerText('#hlogBox')).includes('Kalle utan app'), 'jaktledaren lägger till en deltagare i efterhand');
    await A.click(`[data-hl="p-del"][data-p="${kalle()[0]}"]`); await W(A, 500);
    check(!kalle() && lgNames().includes('Alice Test'), 'och tar bort den igen');
    // fällt vilt ändras: skytten rättas, platsen och jakten ligger kvar
    await A.click('[data-hl="k-edit"][data-k="kx1"]'); await W(A, 300);
    check(await A.inputValue('#loShooter') === 'Bob' && await A.inputValue('#loSex') === 'm' && (await A.inputValue('#loSp')) === 'Älg', 'Ändra visar det fällda viltets uppgifter');
    await A.fill('#loShooter', 'Alice Test'); await A.selectOption('#loAge', 'juv'); await A.click('#loForm [type="submit"]'); await W(A, 700);
    { const k = data.groups[gid].kills.kx1, o = data.groups[gid].obsArchive.kx1;
      check(k.shooter === 'Alice Test' && k.age === 'juv' && k.sex === 'm' && k.hid === hid && k.t === killT && o.lat === 59.5 && o.lng === 15.5 && o.hid === hid && o.kind === 'kill' && !o.shooter && await A.isVisible('#hlogBox') && (await A.innerText('#hlogBox')).includes('skytt Alice Test'),
        `skytten och åldern rättas, och platsen, tiden och jakten ligger kvar (${JSON.stringify(k)})`); }
    // en observation läggs till och tas bort
    await A.click('[data-hl="o-add"]'); await W(A, 400);
    check(await A.isVisible('#placebar') && !(await A.isVisible('#hlogBox')), 'Lägg till observation börjar med att välja plats');
    await A.click('#placeOk'); await W(A, 300);
    await A.selectOption('#loSp', '__other'); await A.fill('#loOther', 'Testdjur'); await A.click('#loForm [type="submit"]'); await W(A, 700);
    const td = Object.entries(data.groups[gid].obsArchive).find(([, o]) => o.sp === 'Testdjur');
    check(td && td[1].hid === hid && td[1].kind === 'obs' && (await A.innerText('#hlogBox')).toUpperCase().includes('OBSERVATIONER (3)'), 'observationen sparas i jakten och syns i listan');
    await A.click(`[data-hl="o-del"][data-k="${td[0]}"]`); await A.click(`[data-hl="o-del"][data-k="${td[0]}"]`); await W(A, 600);
    check(!data.groups[gid].obsArchive[td[0]] && (await A.innerText('#hlogBox')).toUpperCase().includes('OBSERVATIONER (2)'), 'observationen tas bort efter bekräftelse');
    // namnet ändras, också på det fällda viltet
    await A.click('.hl-edit summary'); await A.fill('#hlName', 'Drevjakt i Tiveden'); await A.click('[data-hl="save"]'); await W(A, 600);
    check(LG().name === 'Drevjakt i Tiveden' && data.groups[gid].kills.kx1.hunt === 'Drevjakt i Tiveden' && (await A.innerText('#hlogBox')).includes('Drevjakt i Tiveden'), 'jaktens namn ändras, också i statistiken');
    await A.click('[data-hl="close"]'); await W(A, 200);
    // kalendern visar den tidigare jakten på sin dag
    await A.evaluate(d => __fk.openCal(d), LG().day); await W(A, 400);
    check((await A.innerText('#calBox')).includes('Drevjakt i Tiveden') && (await A.innerText('#calBox')).includes('Genomförd') && await A.locator(`#calBox [data-c="hlog"][data-h="${hid}"]`).count() > 0, 'kalendern visar den tidigare jakten på sin dag');
    await A.locator(`#calBox .cal-btns [data-c="hlog"][data-h="${hid}"]`).click(); await W(A, 300);
    check(await A.isVisible('#hlogBox'), 'och öppnar den'); await A.click('[data-hl="close"]'); await W(A, 200);
    // jakter som avslutades innan statistiken fanns: fällt vilt i arkivet förs över till statistiken, och jakten läggs till
    { const oldT = Date.now() - 2 * 86400000;
      data.groups[gid].obsArchive.kold1 = {sp:'Rådjur', n:1, lat:59.5, lng:15.6, t:oldT, hid:'hgammal', kind:'kill'}; await pump(); await W(A, 300);
      await A.evaluate(g => { const G = __fk.cloud.groups[g]; G.backfilled = false; __fk.hlogBackfill(G); }, gid); await W(A, 700);
      // beskedet visas när skrivningen är bekräftad, vilket kan dröja på en långsam dator
      await waitFor(async () => (await A.innerText('#toast')).includes('lades till i statistiken'), 4000);
      const k = (data.groups[gid].kills || {}).kold1, l = (data.groups[gid].huntLog || {}).hgammal, d = new Date(oldT), iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      check(k && k.sp === 'Rådjur' && k.hid === 'hgammal' && k.t === oldT && !k.shooter && l && l.name === 'Jakt' && l.day === iso && (await A.innerText('#toast')).includes('lades till i statistiken'),
        `fällt vilt från en jakt som avslutades innan statistiken fanns förs över, och jakten läggs till (${JSON.stringify(k)} ${JSON.stringify(l)} ${JSON.stringify(await A.innerText('#toast'))})`);
      await A.evaluate(g => __fk.openHuntLog(g, 'hgammal'), gid); await W(A, 300);
      await A.click('[data-hl="del"]'); check((await A.innerText('[data-hl="del"]')).includes('1 registrering'), 'Ta bort jakten säger hur mycket som tas bort');
      await A.click('[data-hl="del"]'); await W(A, 600);
      check(!(data.groups[gid].huntLog || {}).hgammal && !(data.groups[gid].kills || {}).kold1 && !data.groups[gid].obsArchive.kold1 && !(await A.isVisible('#hlogBox')), 'jakten tas bort med sitt fällda vilt och arkiv');
      await A.evaluate(g => { const G = __fk.cloud.groups[g]; G.backfilled = false; __fk.hlogBackfill(G); }, gid); await W(A, 500);
      check(!(data.groups[gid].huntLog || {}).hgammal && !(data.groups[gid].kills || {}).kold1, 'en borttagen jakt kommer inte tillbaka'); }
    await team(A, 'stat');
    data.groups[gid].members.alice.role = 'viewer'; await pump(); await W(A, 400); await team(A, 'stat');
    check((await A.innerText('#paneJakt')).includes('Alice Test') && await A.locator('[data-j="kill-del"]').count() === 0 && await A.locator('[data-j="kill-edit"]').count() === 0, 'en vanlig medlem ser statistiken men kan inte ändra eller ta bort');
    await A.click(`#paneJakt [data-j="hlog"][data-h="${hid}"]`); await W(A, 300);
    { const t = await A.innerText('#hlogBox');
      check(t.includes('Alice Test') && t.includes('Älg') && !t.toUpperCase().includes('OBSERVATIONER (') && t.includes('ser jaktledare och admin') && await A.locator('#hlogBox [data-hl="k-edit"], #hlogBox [data-hl="p-del"], #hlogBox [data-hl="del"], #hlPerson').count() === 0,
        'en vanlig medlem ser deltagare och fällt vilt i en tidigare jakt, men inte observationerna, och kan inte ändra'); }
    await A.click('[data-hl="close"]'); await W(A, 200);
    data.groups[gid].members.alice.role = 'admin'; await pump(); await W(A, 400);
    await team(B, 'stat'); await B.click('[data-j="kill-del"]'); await B.click('[data-j="kill-del"]'); await W(B, 800);
    check(!(data.groups[gid].kills || {}).kx1 && !data.groups[gid].obsArchive.kx1 && (await B.innerText('#paneJakt')).includes('Inget fällt vilt'), 'jaktledaren tar bort ett felaktigt fällt vilt ur både statistiken och arkivet');
    await team(A, 'jakt'); await team(B, 'jakt'); }
  // ---- Värmekarta ----
  await A.click('#btnLayers'); await W(A, 200);
  check(await A.isVisible('#heatBox') && !(await A.isChecked('#popHeat')), 'admin ser värmekartan i lagermenyn, avstängd från början');
  await A.check('#popHeat'); await W(A, 600);
  const heatPx = () => A.evaluate(() => { const c = document.querySelector('canvas.heat-canvas'); if(!c || c.hidden || !c.width) return 0; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for(let i = 3; i < d.length; i += 4) if(d[i]) n++; return n; });
  check((await A.innerText('#heatNote')).includes('3 djur i 2 observationer') && await heatPx() > 100, `värmekartan visar arkivet: ${await A.innerText('#heatNote')}`);
  await A.evaluate(() => __fk.map.setZoom(15, {animate:false})); await W(A, 400); await A.screenshot({path:shot('a_heat.png')});
  await A.selectOption('#heatSp', 'Rådjur'); await W(A, 300);
  check((await A.innerText('#heatNote')).includes('2 djur i 1 observationer') && await A.evaluate(() => __fk.heatPoints().length) === 1, 'filter på art');
  await A.selectOption('#heatPeriod', 'last'); await W(A, 300);
  check(await A.evaluate(() => __fk.heatPoints().length) === 0 && await heatPx() === 0, 'filter på förra jaktåret visar inga');
  await A.selectOption('#heatPeriod', 'season'); await A.selectOption('#heatSp', ''); await A.selectOption('#heatArea', aid); await W(A, 300);
  { // Förväntat antal räknas med barycentriska koordinater (oberoende av appens metod). Punkter på kanten räknas inte.
    const tri = data.groups[gid].areas[aid].border.split(';').map(q => q.split(',').map(Number));
    const inside = o => { const [[y1, x1], [y2, x2], [y3, x3]] = tri, d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
      const a = ((y2 - y3) * (o.lng - x3) + (x3 - x2) * (o.lat - y3)) / d, b = ((y3 - y1) * (o.lng - x3) + (x1 - x3) * (o.lat - y3)) / d, c = 1 - a - b;
      return a > 1e-9 && b > 1e-9 && c > 1e-9; };
    const want = Object.values(data.groups[gid].obsArchive).filter(inside).length, got = await A.evaluate(() => __fk.heatPoints().length);
    check(got === want && want === 1, `filter på jaktmark: ${got} av 2 observationer ligger inom gränsen (väntat ${want})`); }
  await A.selectOption('#heatArea', ''); await A.keyboard.press('Escape'); await W(A, 200);
  // Bob är jaktledare och ser också arkivet, en vanlig medlem skulle inte göra det (se regeltesterna)
  await B.click('#btnLayers'); await W(B, 200);
  check(await B.isVisible('#heatBox'), 'jaktledaren ser värmekartan');
  await B.keyboard.press('Escape');
  // ---- Efterregistrering: en skytt missade att lägga in en observation, jaktledaren lägger in den i efterhand ----
  { await team(B, 'jakt');
    check(await B.isVisible('[data-j="obs-late"]') && await B.isVisible('[data-j="kill-late"]'), 'jaktledaren kan efterregistrera observationer och fällt vilt efter jakten');
    data.groups[gid].members.alice.role = 'viewer'; await pump(); await W(A, 300); await team(A, 'jakt');
    check(!(await A.isVisible('[data-j="obs-late"]')), 'en medlem som inte är jaktledare ser inte efterregistreringen');
    data.groups[gid].members.alice.role = 'admin'; await pump(); await W(A, 300);
    const n0 = Object.keys(data.groups[gid].obsArchive).length;
    await B.click('[data-j="obs-late"]'); await W(B, 400);
    check((await B.innerText('#placeOk')) === 'Viltet sågs här', 'efterregistreringen börjar med var viltet sågs');
    const at = await B.evaluate(() => { const c = __fk.crossLatLng(); return {lat:+c.lat.toFixed(6), lng:+c.lng.toFixed(6)}; });
    await B.click('#placeOk'); await W(B, 300);
    const p2 = v => String(v).padStart(2, '0'), d = new Date(Date.now() - 2 * 3600000), when = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()).getTime();
    const val = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
    // Senare än nu går inte
    const fut = new Date(Date.now() + 2 * 86400000);
    await B.fill('#loT', `${fut.getFullYear()}-${p2(fut.getMonth() + 1)}-${p2(fut.getDate())}T08:00`); await B.click('#loForm [type="submit"]'); await W(B, 400);
    check((await B.innerText('#toast')).includes('senare än nu') && Object.keys(data.groups[gid].obsArchive).length === n0, 'en tid i framtiden sparas inte');
    await B.selectOption('#loSp', 'Älg'); await B.fill('#loN', '2'); await B.fill('#loT', val); await B.click('#loForm [type="submit"]'); await W(B, 800);
    const added = Object.entries(data.groups[gid].obsArchive).filter(([, o]) => o.sp === 'Älg');
    check(added.length === 1 && JSON.stringify(Object.entries(added[0][1]).sort()) === JSON.stringify(Object.entries({sp:'Älg', n:2, lat:at.lat, lng:at.lng, t:when, kind:'obs'}).sort()),
      `observationen sparas i arkivet utan namn, med platsen och tiden man valde (${JSON.stringify(added[0] && added[0][1])})`);
    check((await B.innerText('#toast')).startsWith('Efterregistrerat: Älg × 2') && await B.isVisible('[data-j="late-undo"]'), 'jaktledaren får besked och kan ångra');
    await W(A, 400);
    check((await A.innerText('#heatNote')).includes('5 djur i 3 observationer'), `den syns i värmekartan: ${await A.innerText('#heatNote')}`);
    // Fällt vilt
    await B.click('[data-j="kill-late"]'); await W(B, 400);
    check((await B.innerText('#placeOk')) === 'Viltet fälldes här', 'fällt vilt: placeringen säger var viltet fälldes');
    await B.click('#placeOk'); await B.waitForSelector('#loShooters', {state:'attached', timeout:5000}).catch(() => {});
    check(await B.locator('#loShooters option[value="Bob Test"]').count() === 1, 'skytten kan väljas bland lagets medlemmar');
    await B.selectOption('#loSp', '__other'); await B.fill('#loOther', 'Mårdhund'); await B.selectOption('#loSex', 'f'); await B.selectOption('#loAge', 'juv'); await B.fill('#loShooter', 'Eva Exempel');
    await B.fill('#loT', val); await B.click('#loForm [type="submit"]'); await W(B, 800);
    const kill = Object.entries(data.groups[gid].obsArchive).find(([, o]) => o.sp === 'Mårdhund');
    check(kill && kill[1].kind === 'kill' && kill[1].n === 1 && kill[1].t === when && !kill[1].shooter, 'fällt vilt efterregistreras som fällt i arkivet, även med eget namn på viltet');
    const kk = kill && (data.groups[gid].kills || {})[kill[0]];
    check(kk && JSON.stringify(Object.entries(kk).sort()) === JSON.stringify(Object.entries({sp:'Mårdhund', n:1, t:when, shooter:'Eva Exempel', sex:'f', age:'juv'}).sort()), `och i statistiken med skytt, kön och ålder (${JSON.stringify(kk)})`);
    await team(B, 'stat');
    check((await B.innerText('#paneJakt')).includes('Eva Exempel'), 'skytten syns i statistiken');
    await team(B, 'jakt');
    // Ångra tar bara bort den senaste
    await B.click('[data-j="late-undo"]'); await W(B, 800);
    check(!Object.values(data.groups[gid].obsArchive).some(o => o.sp === 'Mårdhund') && !Object.values(data.groups[gid].kills || {}).some(o => o.sp === 'Mårdhund') && Object.values(data.groups[gid].obsArchive).some(o => o.sp === 'Älg') && !(await B.isVisible('[data-j="late-undo"]')),
      'Ångra tar bort den senaste efterregistreringen');
    delete data.groups[gid].obsArchive[added[0][0]]; await pump(); await W(A, 300); }
  await W(A, 300);
  check(await A.locator('.obs-icon').count() === 0 && !(await A.isVisible('#btnObs')), 'efter jakten syns inga observationer och ingen kikare');
  await W(B, 300); await team(A, 'jakt');
  check(await A.locator('.pos-icon').count() === 0 && await B.locator('.pos-icon').count() === 0 && await A.locator('#shareToggle').isDisabled(), 'efter jakten syns inga positioner och delningen är avstängd');
  sc = await st(C);
  check(sc.pins.filter(p => p.areaId === aid).length === 0 && !(data.userGroups || {})['anon-carl'], 'gästen förlorade åtkomsten och nålarna försvann hos honom');
  const g3 = await C.evaluate(([g, a, h]) => Promise.all(['meta', 'pins/' + a, 'huntPos/' + h].map(p => firebase.database().ref('groups/' + g + '/' + p).get().then(() => 'ok', () => 'denied'))), [gid, aid, hid]);
  check(g3.every(x => x === 'denied'), 'efter avslutad jakt nekas gästen all läsning');
  // ---- Alice tar bort Bob ----
  await team(A, 'med'); await A.click('[data-j="member-del"][data-u="bob"]'); await A.click('[data-j="member-del"][data-u="bob"]'); await W(A, 900);
  sb = await st(B);
  check(!data.groups[gid].members.bob && sb.pins.length === 8 && sb.areas.length === 2, 'borttagen medlem: Bob har bara sina egna 8 nålar kvar');
  // Lokalt sparat innehåller inget delat
  const ls = await A.evaluate(() => JSON.parse(localStorage.getItem('faltkartan.v1')));
  check(ls.areas.every(a => !a.gid) && ls.pins.length === 0, 'delade nålar lagras inte i webbläsarens privata lagring');
  for(const [n, p] of [['Alice', A], ['Bob', B], ['Carl', C]]) check(!p.errs.length, `${n}: inga JS-fel ${p.errs.slice(0, 2)}`);
  for(const [n, p] of [['Alice', A], ['Bob', B], ['Carl', C]]){ const v = await p.evaluate(() => window.__csp || []); check(!v.length, `${n}: sidans Content-Security-Policy stoppade inget ${v.slice(0, 3)}`); }
  // Inskjutna skript (XSS) körs inte: sidans policy släpper bara in sidans egna skript (hash), inte nya eller on…-attribut
  await A.evaluate(() => {
    const s = document.createElement('script'); s.textContent = 'window.__xss1 = 1'; document.body.appendChild(s);
    const d = document.createElement('div'); d.innerHTML = '<img src="data:," onerror="window.__xss2 = 1"><a id="xss3" href="javascript:window.__xss3 = 1">x</a>'; document.body.appendChild(d);
    document.getElementById('xss3').click();
  });
  await W(A, 400);
  const xss = await A.evaluate(() => ({run:[window.__xss1, window.__xss2, window.__xss3].filter(Boolean).length, csp:window.__csp.map(v => v.split(' ')[0])}));
  check(!xss.run && xss.csp.filter(v => v.startsWith('script-src')).length >= 3, `inskjutna skript, onerror och javascript:-länkar stoppas ${JSON.stringify(xss)}`);
  await A.evaluate(() => { window.__csp = []; document.querySelectorAll('#xss3').forEach(a => a.parentNode.remove()); });

  // ---- Jakttider ----
  const V = await mkPage(browser, 'vera');
  const law = (id, lan, md) => V.evaluate(([i, l, d]) => __fk.viltLawful(__fk.VILT.find(v => v.id === i), l, d).map(r => (r.cls || '') + '|' + (r.sub || '')), [id, lan, md]);
  check(JSON.stringify(await law('radjur', 'Södermanland', '11-11')) === '["Alla djur|"]', 'rådjur 11 nov: alla djur');
  check(JSON.stringify(await law('radjur', 'Skåne', '06-01')) === '["Hornbärande|"]' && (await law('radjur', 'Skåne', '07-01')).length === 0, 'rådjur 1 juni: bara hornbärande; 1 juli: inget');
  check((await law('skogshare', 'Skåne', '02-20')).length === 0 && (await law('skogshare', 'Uppsala', '02-20')).length === 1 && (await law('falthare', 'Skåne', '02-29')).length === 1, 'skogshare slutar 15 feb i söder, fälthare 28/29 feb');
  check((await law('rodrav', 'Norrbotten', '04-10')).length === 1 && (await law('rodrav', 'Stockholm', '03-16')).length === 0 && (await law('rodrav', 'Dalarna', '04-10')).join() === '|Älvdalens kommun', 'rödräv: länsvisa slutdatum och Älvdalen');
  check((await law('vildsvin', 'Kalmar', '02-15')).join() === 'Årsunge|' && (await law('vildsvin', 'Kalmar', '04-01')).length === 2, 'vildsvin: februari bara årsunge');
  check((await law('orre', 'Gotland', '09-01')).length === 0 && (await law('orre', 'Skåne', '09-10')).join() === 'Tupp|' && (await law('tjader', 'Jämtland', '12-01')).join() === 'Tupp|' && (await law('tjader', 'Kalmar', '09-15')).join() === 'Höna och tupp|', 'orre och tjäder per län');
  check((await law('jarpe', 'Skåne', '09-01')).length === 0 && (await law('blasgas', 'Halland', '11-01')).length === 0 && (await law('raka', 'Halland', '08-01')).length === 1, 'arter som bara har jakttid i vissa län');
  check((await law('grasand', 'Uppsala', '12-15')).length === 1 && (await law('kricka', 'Uppsala', '12-15')).length === 0 && (await law('gragas', 'Norrbotten', '08-15')).join() === '|utom gränsälvsområdet', 'änder och gäss, gränsälvsområdet');
  check((await law('kraka', 'Stockholm', '06-15')).length === 0 && (await law('kraka', 'Jämtland', '04-20')).length === 1 && (await law('dovhjort', 'Örebro', '11-01')).join() === 'Hind och kalv|', 'kråka och dovhjort');
  await go(V, 'vilt'); await V.selectOption('#viltLan', 'Södermanland'); await V.fill('#viltDay', '2026-11-11'); await V.dispatchEvent('#viltDay', 'change'); await W(V, 200);
  const vt = (await V.innerText('#paneVilt')).toLowerCase();
  { const l = V.locator('#paneVilt a[data-vr]'); check(await l.count() === 1 && await l.getAttribute('href') === 'https://viltrapport.se/' && vt.includes('sparar inga inloggningsuppgifter'), 'Vilt har knappen Öppna Viltrapport, utan sparade inloggningsuppgifter'); }
  check(/rådjur/.test(vt.split('licens eller')[0]) && /älg/.test(vt.split('licens eller')[1].split('inte lovligt')[0]) && !/järpe/.test(vt), 'Vilt-fliken: rådjur lovligt, älg under licens, järpe saknas i Södermanland');
  check(await V.locator('#paneVilt .vname').first().getAttribute('href') === 'https://jagareforbundet.se/jakt/jakttider/jakttid-for-enskilt-djur/?animalId=565', 'artnamn länkar till Jägareförbundets tabell');
  check(viltTxt.includes('Älg') && !viltTxt.includes('Bläsgås') && !viltTxt.includes('Järpe'), 'Ny jakt: bara vilt som är lovligt den dagen kan väljas');
  await V.screenshot({path:shot('v_vilt.png')}); await go(A, 'jakt'); await A.screenshot({path:shot('a_jakt.png')});
  // ---- Ordningen på jaktlagen i menyn ----
  await A.click('[data-j="group-new"]'); await A.fill('#atVal', 'Andra laget'); await A.click('#atForm button[type=submit]'); await W(A, 700);
  const gNew = gids().find(k => k !== gid);
  await go(A, 'jakt');
  const teamRows = () => A.locator('#paneJakt .team-row .tr-name').allInnerTexts();
  const menuTeams = async () => { await A.click('#btnMenu'); await W(A, 150); const t = await A.locator('#drTeams .dr-team span:first-child').allInnerTexts(); await A.click('#drawerClose'); await W(A, 100); return t; };
  check(gNew && (await teamRows()).join() === 'Andra laget,Älglaget' && (await menuTeams()).join() === 'Andra laget,Älglaget' && await A.isDisabled(`[data-j="team-up"][data-g="${gNew}"]`), 'från början står lagen i bokstavsordning, med pilar för att flytta');
  await A.click(`[data-j="team-down"][data-g="${gNew}"]`); await W(A, 300);
  check((await teamRows()).join() === 'Älglaget,Andra laget' && (await menuTeams()).join() === 'Älglaget,Andra laget' && await A.isDisabled(`[data-j="team-up"][data-g="${gid}"]`), 'ett lag flyttas ned: ordningen ändras i listan och i menyn');
  for(let i = subs.length - 1; i >= 0; i--) if(subs[i].page === A) subs.splice(i, 1);
  await A.reload(); await W(A, 700); await go(A, 'konto'); await A.click('[data-j="login-google"]'); await W(A, 700); await go(A, 'jakt');
  check((await teamRows()).join() === 'Älglaget,Andra laget' && (await menuTeams()).join() === 'Älglaget,Andra laget', 'ordningen på lagen finns kvar efter omladdning');
  // mobilvy av Jakt
  const M = await mkPage(browser, 'mia', '', {viewport:{width:390, height:844}, deviceScaleFactor:2, isMobile:true, hasTouch:true});
  await go(M, 'konto'); await W(M, 100); await M.click('[data-j="login-google"]'); await W(M, 300); await go(M, 'jakt');
  // Självregistrering: en ny Google-användare får 30 dagars provperiod (serverns tid) och kan skapa lag
  { const tr = (data.trials || {}).mia || {};
    check(data.owner === 'alice' && Math.abs(tr.start - clock()) < 60000 && tr.name === 'Mia Test' && !(data.trials || {}).alice && await M.locator('[data-j="group-new"]').count() === 1, 'ny användare: provperioden startar vid första inloggningen, ägaren oförändrad och utan provperiod'); }
  await go(M, 'konto'); check(/Provperiod, 30 dagar kvar/.test(await M.innerText('#paneKonto')) && await M.locator('[data-acct]').count() === 0, 'ny användare: Mitt konto visar dagarna kvar, ingen lista över användare'); await go(M, 'jakt');
  // Provperioden är slut: ingen knapp, och databasen nekar
  data.trials.mia.start = clock() - 31 * 864e5; await pump(); await W(M, 300);
  check(await M.locator('[data-j="group-new"]').count() === 0 && (await M.innerText('#paneJakt')).includes('Provperioden är slut'), 'efter provperioden: ingen knapp för att skapa jaktlag');
  const mk = await M.evaluate(() => { const up = {}; up['groups/zz/meta'] = {name:'Z', owner:'mia', created:1}; up['groups/zz/members/mia'] = {role:'admin', name:'M'}; up['userGroups/mia/zz'] = 'member'; return firebase.database().ref().update(up).then(() => 'ok', () => 'denied'); });
  const rsT = await M.evaluate(() => firebase.database().ref('trials/mia/start').set({'.sv':'timestamp'}).then(() => 'ok', () => 'denied'));
  check(mk === 'denied' && !data.groups.zz && rsT === 'denied', 'efter provperioden nekas man skapa jaktlag direkt mot databasen och kan inte starta om provperioden');
  // Ägaren aktiverar mia under Användare i Mitt konto
  await go(A, 'konto'); await W(A, 300);
  check((await A.innerText('#paneKonto')).includes('alltid full behörighet') && /Mia Test[\s\S]*Provperioden slutade/.test(await A.innerText('#paneKonto')), 'ägaren ser listan över användare med status');
  await A.click('[data-acct="edit"][data-u="mia"]'); await W(A, 200);
  await A.selectOption('#acLevel', 'dog'); check(await A.inputValue('#acCollars') === '1', 'hundförare får ett halsband förvalt');
  await A.fill('#acCollars', '2'); await A.click('#acOk'); await W(A, 400);
  { const b = (data.billing || {}).mia || {}; check(b.level === 'dog' && b.collars === 2 && b.until > clock() + 360 * 864e5 && b.until < clock() + 368 * 864e5, 'ägaren aktiverar: hundförare, två halsband, ett år framåt'); }
  await W(M, 300);
  check(await M.locator('[data-j="group-new"]').count() === 1, 'aktiverad användare kan skapa jaktlag igen');
  await go(M, 'konto'); check(/Hundförare, 2 halsband\. Betalt till/.test(await M.innerText('#paneKonto')), 'användaren ser sin nivå och till när det är betalt'); await go(M, 'jakt');
  const mb = await M.evaluate(() => firebase.database().ref('billing/mia').set({level:'dog', until:Date.now() + 1e12}).then(() => 'ok', () => 'denied'));
  check(mb === 'denied', 'användaren kan inte aktivera sig själv');
  await go(A, 'konto'); await A.click('[data-acct="edit"][data-u="mia"]'); await W(A, 200); await A.click('#acDel'); await A.click('#acDel'); await W(A, 400);
  check(!(data.billing || {}).mia && await M.locator('[data-j="group-new"]').count() === 0, 'ägaren tar bort aktiveringen: kan inte skapa lag igen');
  // Testare: ägaren kryssar i Testare under Användare. Då får personen jaktsimulatorn och svampkartan, direkt och utan betalning.
  { const menu = async (P, want) => { await P.click('#btnMenu'); await W(P, 80);
      const ok = await waitFor(async () => (await P.locator('#tab-svamp').isVisible()) === want && (await P.locator('#tab-sim').isVisible()) === want); await P.click('#drawerClose'); return ok; };
    check(await menu(M, false), 'testare: en vanlig användare ser varken svampkartan eller jaktsimulatorn i menyn');
    const self = await M.evaluate(() => firebase.database().ref('testers/mia').set(true).then(() => 'ok', () => 'denied'));
    await A.click('[data-acct="edit"][data-u="mia"]'); await W(A, 200); await A.check('#acTester');
    check(await waitFor(() => (data.testers || {}).mia === true) && !(data.billing || {}).mia && self === 'denied', 'testare: ägarens kryssruta sparas direkt utan att någon betalning skapas, och ingen kan göra sig själv till testare');
    await A.click('#acCancel'); await W(A, 200);
    check(/Mia Test[\s\S]*Testare/.test(await A.innerText('#paneKonto')), 'testare: ägaren ser märket Testare i listan');
    check(await menu(M, true), 'testare: svampkartan och jaktsimulatorn syns direkt i menyn, utan ny inloggning');
    await M.click('#btnMenu'); await W(M, 80); await M.click('#tab-svamp'); await W(M, 200);
    check(await M.isVisible('#svampToggle'), 'testare: svampkartan går att öppna');
    await A.click('[data-acct="edit"][data-u="mia"]'); await W(A, 200); await A.uncheck('#acTester');
    check(await waitFor(() => !(data.testers || {}).mia), 'testare: ägaren tar bort kryset');
    await A.click('#acCancel');
    check(await waitFor(async () => (await M.innerText('#pTitle')) === 'Jakt') && await menu(M, false), 'testare: när rätten tas bort försvinner menyraderna och appen går från svampkartan till Jakt'); }
  // Kravet från ägaren: ägarkontot spärras aldrig, även med utgången provperiod och betalning
  data.trials.alice = {start:clock() - 400 * 864e5}; data.billing = {alice:{level:'normal', until:clock() - 864e5}}; await pump(); await go(A, 'jakt'); await W(A, 300);
  check(await A.locator('[data-j="group-new"]').count() === 1 && !(await A.innerText('#paneJakt')).includes('Provperioden'), 'ägaren kan alltid skapa jaktlag, oavsett provperiod och betalning');
  delete data.trials.alice; delete data.billing; await pump();
  await M.evaluate(() => { document.getElementById('handle').click; });
  await M.locator('#handle').tap(); await W(M, 400); await M.screenshot({path:shot('m_jakt.png')});
  check(await M.evaluate(() => document.documentElement.scrollWidth) <= 390, 'mobil: Jakt-fliken utan sidscroll');
  check(await M.evaluate(() => document.getElementById('heatBox').hidden), 'den som inte är jaktledare eller admin ser ingen värmekarta');
  // ---- Lagens data offline: en kopia i IndexedDB per inloggad användare ----
  { const O = await mkPage(browser, 'alice');
    const drop = () => { for(let i = subs.length - 1; i >= 0; i--) if(subs[i].page === O) subs.splice(i, 1); };
    const idb = () => O.evaluate(() => new Promise(res => { const r = indexedDB.open('jk-team'); r.onerror = () => res(null);
      r.onupgradeneeded = () => { r.transaction.abort(); res(null); };
      r.onsuccess = () => { const db = r.result; if(!db.objectStoreNames.contains('teams')){ db.close(); res(null); return; }
        const q = db.transaction('teams').objectStore('teams').getAll(); q.onsuccess = () => { db.close(); res(q.result); }; q.onerror = () => { db.close(); res(null); }; }; }));
    const rec = async () => ((await idb()) || []).find(x => x.uid === 'alice') || null;
    const until = (f, ms) => waitFor(f, ms || 4000);
    const myPins = async () => (await st(O)).pins.filter(p => p.areaId === aid).map(p => p.id).sort();
    await O.evaluate(() => localStorage.setItem('__fbKeep', '1')); drop(); await O.reload(); await W(O, 500);
    await go(O, 'konto'); await O.click('[data-j="login-google"]'); await W(O, 700);
    check(await until(async () => { const r = await rec(); return r && r.groups[gid] && r.groups[gNew]; }), 'inloggad: lagen sparas i IndexedDB under användaren');
    { const r = await rec(), d = r.groups[gid], G = data.groups[gid];
      const cj = v => JSON.stringify(v == null ? {} : v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, kk) => { o[kk] = x[kk]; return o; }, {}) : x);
      const same = {keys:Object.keys(d).sort().join() === 'areas,huntPlan,hunts,members,meta,pins,types', meta:cj(d.meta) === cj(G.meta), members:cj(d.members) === cj(G.members), areas:cj(d.areas) === cj(G.areas),
        pins:cj(d.pins) === cj(G.pins), types:cj(d.types) === cj(G.types), hunts:cj(d.hunts) === cj(G.hunts), plan:cj(d.huntPlan) === cj(G.huntPlan)};
      check(Object.values(same).every(Boolean) && Object.keys(d.pins[aid] || {}).length >= 2, `kopian har lagets namn, medlemmar, områden, nålar, typer, jakter och jaktplan (${JSON.stringify(same)})`);
      check(!/huntPos|huntTrail|huntKey|huntMsg|huntObs|huntCheck|huntPhone|msgKeys|sos/.test(JSON.stringify(Object.keys(d))) && (await O.evaluate(() => localStorage.getItem('jk.teamUid'))) === 'alice', 'positioner, spår, meddelanden och annan delad jaktdata sparas inte'); }
    // Tas man bort ur ett lag försvinner det ur kopian direkt
    delete data.userGroups.alice[gNew]; await pump(); await W(O, 300);
    check(await until(async () => { const r = await rec(); return r && r.groups[gid] && !r.groups[gNew]; }, 1000), 'ett lag man inte längre är med i tas bort ur kopian direkt');
    data.userGroups.alice[gNew] = 'member'; await pump(); await W(O, 300);
    // Utan täckning: inget svar från databasen. Laget visas från kopian direkt, men går inte att ändra.
    await until(async () => { const r = await rec(); return r && r.groups[gNew]; });
    const pins0 = await myPins(), gone = pins0[0];
    check(pins0.length >= 2, `nålarna i lagets område syns (${pins0.length})`);
    await O.evaluate(() => localStorage.setItem('__fbOffline', '1')); drop(); await O.reload(); await W(O, 900);
    const off = await O.evaluate(g => { const G = __fk.cloud.groups[g]; return {user:__fk.cloud.user && __fk.cloud.user.uid, cached:!!(G && G.cached), live:G && Object.keys(G.live).length, edit:G ? __fk.canEditGroup(G) : null, pos:G && Object.keys(G.huntPos).length, hunts:__fk.calHunts().filter(x => x.g === G).length}; }, gid);
    check(off.user === 'alice' && off.cached && off.live === 0 && JSON.stringify(await myPins()) === JSON.stringify(pins0) && (await st(O)).areas.some(a => a.id === aid && a.gid === gid) && off.hunts === Object.keys(data.groups[gid].hunts || {}).length,
      `utan täckning visas lagets område, nålar och jakter från kopian (${JSON.stringify(off)})`);
    check(off.edit === false && off.pos === 0, 'laget från kopian går inte att ändra förrän molnet har svarat, och inga positioner visas');
    await go(O, 'jakt');
    check((await O.innerText('#paneJakt')).includes('Älglaget') && (await O.innerText('#paneJakt')).includes('Andra laget'), 'lagen syns under Jakt utan täckning');
    // Under tiden tas en nål bort i molnet. Sparar appen något (kartan flyttas) skrivs inget tillbaka.
    delete data.groups[gid].pins[aid][gone];
    await O.evaluate(() => { document.querySelector('#btnZoomIn').click(); }); await W(O, 600);
    check((await O.evaluate(() => window.__fbHeld())) === 0, 'utan täckning köas inga skrivningar från kopian');
    await O.evaluate(() => window.__fbOnline()); await W(O, 900);
    const on = await O.evaluate(g => { const G = __fk.cloud.groups[g]; return {live:__fk.tcLive(G), edit:__fk.canEditGroup(G)}; }, gid);
    check(on.live && on.edit && !(await myPins()).includes(gone) && !data.groups[gid].pins[aid][gone], `när molnet svarar ersätts kopian: den borttagna nålen försvinner och kommer inte tillbaka (${JSON.stringify(on)})`);
    check(await until(async () => { const r = await rec(); return r && r.groups[gid] && !r.groups[gid].pins[aid][gone]; }), 'kopian sparas om med molnets data');
    // Firebase går inte att ladda alls: kopian visas ändå
    await O.route('**/*firebase-app-compat*', r => r.abort()); drop(); await O.reload(); await W(O, 900);
    check((await O.evaluate(() => __fk.cloud.status)) === 'error' && (await st(O)).areas.some(a => a.id === aid) && (await myPins()).length === pins0.length - 1, 'går Firebase inte att ladda visas lagets område och nålar från kopian');
    await O.unroute('**/*firebase-app-compat*'); drop(); await O.reload(); await W(O, 900);
    // Utloggning rensar kopian
    await go(O, 'konto'); await O.click('[data-j="logout"]'); await W(O, 200);
    check(await O.isVisible('#loKeep') && await O.isVisible('#loWipe') && (await O.evaluate(() => __fk.cloud.user && __fk.cloud.user.uid)) === 'alice', 'Logga ut frågar om enheten också ska rensas, och loggar inte ut förrän man valt');
    await O.click('#loKeep'); await W(O, 600);
    check(await until(async () => !(await rec())) && (await O.evaluate(() => localStorage.getItem('jk.teamUid'))) === null && !(await st(O)).areas.some(a => a.gid), 'utloggning rensar kopian och lagets områden');
    await O.evaluate(() => localStorage.setItem('__fbOffline', '1')); drop(); await O.reload(); await W(O, 900);
    check(!(await st(O)).areas.some(a => a.gid) && !(await O.evaluate(() => Object.keys(__fk.cloud.groups).length)), 'efter utloggning visas inget från laget vid start');
    check(!O.errs.length, `offlinekopian: inga JS-fel ${O.errs.slice(0, 2)}`);
    // ---- Logga ut och rensa enheten ----
    await O.evaluate(() => localStorage.removeItem('__fbOffline')); drop(); await O.reload(); await W(O, 500);
    await O.evaluate(() => localStorage.setItem('__fbKeep', '1'));
    await go(O, 'konto'); await O.click('[data-j="login-google"]'); await W(O, 700);
    await until(async () => !!(await rec()));
    await O.evaluate(() => { localStorage.setItem('jk.lm', JSON.stringify({u:'x', p:'y'})); localStorage.setItem('faltkartan.name', 'Alice Test');
      localStorage.setItem('jk.phone.alice', JSON.stringify({phone:'070-111 22 33', share:true})); });
    const before = await O.evaluate(() => localStorage.getItem('faltkartan.fb'));
    await go(O, 'konto'); await O.click('[data-j="logout"]'); await W(O, 200);
    drop(); await Promise.all([O.waitForEvent('load'), O.click('#loWipe')]); await W(O, 900);
    const left = await O.evaluate(() => ({lm:localStorage.getItem('jk.lm'), name:localStorage.getItem('faltkartan.name'), phone:localStorage.getItem('jk.phone.alice'),
      keep:localStorage.getItem('__fbKeep'), wipe:localStorage.getItem('jk.wipe'), cfg:localStorage.getItem('faltkartan.fb'), user:!!__fk.cloud.user}));
    check(!left.lm && !left.name && !left.phone && !left.keep && !left.wipe && !left.user && left.cfg === before && !(await rec()),
      `rensa enheten tar bort Lantmäteriets inloggning, namn, telefonnummer, lagkopian och inloggningen, men behåller Firebase-konfigurationen (${JSON.stringify(left)})`);
    check(!O.errs.length, `rensa enheten: inga JS-fel ${O.errs.slice(0, 2)}`); }
  // ---- Jaktsimulatorn: bara för appens ägare, på appens karta, marken från OpenStreetMap ----
  { const simRunning = (P, ms) => P.evaluate(() => __fk.simE.S.t).then(t0 => waitFor(() => P.evaluate(t => __fk.simE.S.t > t, t0), ms || 5000));
    await M.click('#btnMenu'); await W(M, 100);
    check(await M.locator('#tab-sim').isHidden(), 'jaktsimulator: menyraden syns inte för en vanlig användare');
    await M.click('#drawerClose'); await M.evaluate(() => __fk.setTab('sim'));
    check((await M.innerText('#paneSim')).includes('bara för appens ägare') && await M.locator('.sim-dog').count() === 0 && await M.evaluate(() => !__fk.sim.shown), 'jaktsimulator: en vanlig användare som går dit direkt får ingen simulering');
    await M.evaluate(() => __fk.setTab('jakt'));
    const SO = await mkPage(browser, 'alice'); await go(SO, 'konto'); await SO.click('[data-j="login-google"]');
    await waitFor(() => SO.evaluate(() => __fk.cloud.owner === 'alice' && !!__fk.cloud.user && __fk.cloud.user.uid === 'alice'));
    await SO.evaluate(() => localStorage.removeItem('jk.sim'));
    await SO.click('#btnMenu'); await waitFor(() => SO.locator('#tab-sim').isVisible());
    check(await SO.locator('#tab-sim').isVisible(), 'jaktsimulator: menyraden syns för appens ägare');
    osmUrls.length = 0; await SO.click('#tab-sim');
    check(await waitFor(() => SO.evaluate(() => /Mark från OpenStreetMap \(3 ytor\)/.test(document.querySelector('#simOsm')?.textContent || ''))) && (await SO.innerText('#pTitle')) === 'Jaktsimulator', 'jaktsimulator: öppnas från menyn och hämtar marken från OpenStreetMap');
    { const q = decodeURIComponent((osmUrls[0] || '').split('data=')[1] || ''), m = q.match(/\(([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+)\)/);
      check(osmUrls.length === 1 && m && Math.abs((+m[1] + +m[3]) / 2 - 57.0535) < 1e-3 && Math.abs((+m[2] + +m[4]) / 2 - 14.555) < 1e-3 && Math.abs((+m[3] - +m[1]) * 111320 - 3000) < 5, 'jaktsimulator: Overpass frågas om området 3 × 3 km runt platsen'); }
    { const c = await SO.evaluate(() => { const E = __fk.simE, at = (x, y) => E.S.cg[Math.floor(y / E.CS) * E.NG + Math.floor(x / E.CS)];
        return {spruce:E.S.cover[E.SPRUCE], bog:at(2000, 500), hole:at(2300, 800), lake:at(600, 600), forest:at(1000, 2000), open:at(2500, 2500), bogFrac:E.S.cover[E.BOG]}; });
      check(c.spruce > .47 && c.spruce < .49 && c.forest === 1 && c.lake === 6 && c.bog === 3 && c.hole === 0 && c.open === 0 && Math.abs(c.bogFrac - (1e6 - 4e4) / 9e6) < .01,
        `jaktsimulator: skog, sjö, myr i två delar och hålet i myren hamnar rätt i modellen ${JSON.stringify(c)}`); }
    check(await simRunning(SO), 'jaktsimulator: simuleringen går');
    check(await SO.evaluate(() => { const E = __fk.simE, h = E.HOP_MAX, P = E.P, keep = P.hop;
        const ok = h.pos === 0 && h.hpos === 1 && h.chat === 4 && h.sos === 4 && E.hopFor('pos') === 0 && E.hopFor('hpos') === 1 && E.hopFor('chat') === 4;
        P.hop = 2; const cap = E.hopFor('chat') === 2 && E.hopFor('hpos') === 1 && E.hopFor('sos') === 4; P.hop = keep; return ok && cap; }),
      'jaktsimulator: hopptabellen följer besluten (hund 0, jägare 1, chatt 4, SOS 4) och reglaget är ett tak');
    check(await SO.evaluate(() => { const E = __fk.simE, S = E.S, th = E.P.thr + E.wxa('cov');
        const k = [...S.rsrp.keys()].find(i => S.ov[i] !== 1 && S.ov[i] !== 2 && S.rsrp[i] >= th && S.rsrp[i] < th + 8); if(k === undefined) return 'ingen randruta';
        const x = (k % E.NG + .5) * E.CS, y = (Math.floor(k / E.NG) + .5) * E.CS; let sw = 0, minGap = 1e9;
        for(let id = 1; id <= 20; id++){ let prev = E.has4gT({id, x, y}, 0), last = -1; for(let t = 10; t <= 7200; t += 10){ const v = E.has4gT({id, x, y}, t);
          if(v !== prev){ sw++; if(last >= 0) minGap = Math.min(minGap, t - last); last = t; prev = v; } } }
        return E.G4_HOLD === 300 && sw > 0 && sw <= 20 * 24 && minGap >= 300 ? true : sw + ' byten, kortast ' + minGap + ' s'; }) === true,
      'jaktsimulator: i randzonen för 4G lottas täckningen om högst var 5:e minut per telefon');
    await SO.selectOption('#simSpeed', '600');
    check(await waitFor(() => SO.evaluate(() => document.querySelectorAll('.sim-dog').length === 2 && document.querySelectorAll('.pin-icon .pin-label').length >= 1)),
      'jaktsimulator: hundar och utplacerade pass ritas på kartan med appens markörer');
    check(await SO.evaluate(() => { const E = __fk.simE, d = E.dogs()[0], m = Object.values(__fk.sim.mk).length, ll = __fk.simLL(d.x, d.y), p = __fk.simXY({lat:ll[0], lng:ll[1]});
      return m === E.S.nodes.filter(n => n.kind !== 'xdog' || n.xa).length && Math.abs(p.x - d.x) < .01 && Math.abs(p.y - d.y) < .01; }), 'jaktsimulator: en markör per nod, och omräkningen mellan kartan och modellen stämmer');
    check(await waitFor(() => SO.evaluate(() => __fk.simE.S.t > 600 && /[1-9]/.test(document.querySelector('#simKpi')?.textContent || '') && document.querySelectorAll('#simDogs tbody tr').length === 2), 8000), 'jaktsimulator: mätvärden och hundtabellen fylls i');
    check(await SO.evaluate(() => { const r = __fk.simE.S.recent;
        return !r.some(o => o.type === 'pos' && o.payload.relay && o.node.kind !== 'rep' && o.node.kind !== 'car') && r.every(o => o.type !== 'hpos' || o.payload.hop <= 1); }),
      'jaktsimulator: bara repeatrar och bilar vidaresänder hundpositioner, och jägarpositioner har högst 1 hopp');
    await SO.evaluate(() => { const e = document.querySelector('#sim-dogs'); e.value = '4'; e.dispatchEvent(new Event('change', {bubbles:true})); });
    check(await waitFor(() => SO.evaluate(() => __fk.simE.dogs().length === 4 && document.querySelectorAll('.sim-dog').length === 4 && document.querySelectorAll('#simDogCfg tbody tr').length === 4)), 'jaktsimulator: fler hundar startar om med fyra hundar på kartan');
    // Lagkravet visas överst, och budgetvakten kan stängas av
    check(await waitFor(() => SO.evaluate(() => { const b = document.querySelector('#simLaw'); return !!b && /Inom lagen/.test(b.textContent) && /PTSFS 2025:1, 146 §/.test(b.textContent) && /Budgetvakt: på/.test(b.textContent); })),
      'jaktsimulator: rutan med lagkravet visar sändtid, effekt och budgetvakt');
    await SO.evaluate(() => { const e = document.querySelector('#sim-guard'); e.checked = false; e.dispatchEvent(new Event('change', {bubbles:true})); });
    check(await waitFor(() => SO.evaluate(() => __fk.simE.P.guard === false && /Budgetvakt: AV/.test(document.querySelector('#simLaw').textContent))), 'jaktsimulator: budgetvakten går att stänga av');
    await SO.evaluate(() => { const e = document.querySelector('#sim-guard'); e.checked = true; e.dispatchEvent(new Event('change', {bubbles:true})); });
    check(await waitFor(() => SO.evaluate(() => document.querySelectorAll('#simDogs thead th').length === 13 && /Färsk hos sämsta/.test(document.querySelector('#simDogs').textContent) && /Hundposition färsk/.test(document.querySelector('#simHun').textContent))),
      'jaktsimulator: tabellerna visar andelen färska positioner');
    // Passen hamnar på land, aldrig i sjön (provas med 20 pass och tio slumptal)
    check(await SO.evaluate(() => { const E = __fk.simE, at = q => E.S.cg[Math.floor(q.y / E.CS) * E.NG + Math.floor(q.x / E.CS)], P = E.P, keep = [P.hun, P.seed]; let wet = 0, n = 0;
      for(let sd = 1; sd <= 10; sd++){ P.hun = 20; P.seed = sd; E.reset(); E.S.nodes.filter(q => q.kind === 'post').forEach(q => { n++; if(at(q) === E.WATER) wet++; }); Object.values(E.S.hunt.stands).forEach(q => { n++; if(at(q) === E.WATER) wet++; }); }
      [P.hun, P.seed] = keep; E.reset(); return n >= 400 && wet === 0; }), 'jaktsimulator: passen placeras på land, aldrig i sjön');
    // Främmande hundar korsar marken och ritas med frågetecken
    await SO.evaluate(() => { const e = document.querySelector('#sim-xdog'); e.value = '20'; e.dispatchEvent(new Event('change', {bubbles:true})); });
    check(await waitFor(() => SO.evaluate(() => __fk.simE.P.xdog === 20 && __fk.simE.S.stats.xpass > 0 && document.querySelectorAll('.sim-xdog').length > 0), 8000), 'jaktsimulator: främmande hundar passerar marken och syns på kartan');
    check(await waitFor(() => SO.evaluate(() => __fk.simE.S.stats.xpos.sent > 0 && /Främmande hundar som passerat marken/.test(document.querySelector('#simKpi').textContent)), 8000), 'jaktsimulator: främmande hundar sänder och räknas i mätvärdena');
    // Flytta ett pass: tryck nära passet och sedan dit det ska. Passet låses där också efter omstart, tills Släpp pass.
    await SO.click('[data-sim="mode"][data-m="pin"]');
    { const nm = await SO.evaluate(() => { const E = __fk.simE, p = E.S.nodes.find(q => q.kind === 'post'), a = __fk.simLL(p.x + 10, p.y + 10), b = __fk.simLL(1234, 1777);
        __fk.map.fire('click', {latlng:{lat:a[0], lng:a[1]}}); __fk.map.fire('click', {latlng:{lat:b[0], lng:b[1]}}); return p.name; });
      const ok = q => q && Math.abs(q.x - 1234) < .5 && Math.abs(q.y - 1777) < .5;
      check(await SO.evaluate(nm => { const E = __fk.simE, p = E.S.nodes.find(q => q.name === nm), pin = E.P.pins[nm]; return !!pin && Math.abs(pin.x - 1234) < .5 && Math.abs(pin.y - 1777) < .5 && p.pinned && Math.abs(p.x - 1234) < .5; }, nm), 'jaktsimulator: ett pass flyttas med två tryck och låses där');
      await SO.click('[data-sim="reset"]');
      check(ok(await SO.evaluate(nm => { const p = __fk.simE.S.nodes.find(q => q.name === nm); return {x:p.x, y:p.y}; }, nm)), 'jaktsimulator: det låsta passet står kvar efter omstart');
      await SO.click('[data-sim="pins"]');
      check(await SO.evaluate(() => Object.keys(__fk.simE.P.pins).length === 0 && !__fk.simE.S.nodes.some(q => q.pinned)), 'jaktsimulator: Släpp pass tar bort låsningen'); }
    await SO.click('[data-sim="mode"][data-m="pin"]');
    // Marken: reliefen bygger om höjden men behåller marken från OpenStreetMap och masterna
    { const before = await SO.evaluate(() => ({span:__fk.simE.S.terr.span, masts:__fk.simE.S.masts.length, osm:__fk.simE.S.osm === null ? 0 : 1}));
      await SO.evaluate(() => { const e = document.querySelector('#sim-relief'); e.value = '200'; e.dispatchEvent(new Event('change', {bubbles:true})); });
      check(await waitFor(() => SO.evaluate(b => { const S = __fk.simE.S; return Math.abs(S.terr.span / b.span - 2) < .05 && S.masts.length === b.masts && (S.osm === null ? 0 : 1) === b.osm && /höjdskillnad/.test(document.querySelector('#simTerr').textContent); }, before)),
        `jaktsimulator: reliefen dubblar höjdskillnaderna och behåller marken och masterna ${JSON.stringify(before)}`);
      await SO.evaluate(() => { const e = document.querySelector('#sim-relief'); e.value = '100'; e.dispatchEvent(new Event('change', {bubbles:true})); }); }
    check(await SO.locator('#sim-valDepth').count() === 0, 'jaktsimulator: dalarnas reglage syns bara för förvalet med djupa dalar');
    // Ny plats: tryck på Flytta området och sedan på kartan
    osmUrls.length = 0; await SO.click('[data-sim="mode"][data-m="move"]');
    const mapBox = await SO.locator('#map').boundingBox(); await SO.mouse.click(mapBox.x + mapBox.width * .62, mapBox.y + mapBox.height * .45);
    check(await waitFor(() => osmUrls.length === 1) && await SO.evaluate(() => { const a = JSON.parse(localStorage.getItem('jk.sim')); return a.area === 'smaland' && Array.isArray(a.at.smaland) && Math.abs(a.at.smaland[0] - 57.0535) > 1e-4; }), 'jaktsimulator: området flyttas dit man trycker och platsen sparas på enheten');
    // OpenStreetMap svarar inte: modellens påhittade skog och simuleringen går ändå
    osmFail = true; osmUrls.length = 0; await SO.click('[data-sim="osm"]');
    check(await waitFor(() => SO.evaluate(() => /kunde inte hämtas/.test(document.querySelector('#simOsm')?.textContent || ''))) && await simRunning(SO) && await SO.evaluate(() => __fk.simE.S.osm === null && __fk.simE.S.cover[__fk.simE.WATER] > 0), 'jaktsimulator: utan svar från OpenStreetMap används påhittad skog med sjöar och vattendrag, och simuleringen går');
    check(osmUrls.length === 3 && /overpass-api\.de/.test(osmUrls[0]) && /overpass\.kumi\.systems/.test(osmUrls[1]) && /overpass\.private\.coffee/.test(osmUrls[2]), 'jaktsimulator: alla tre Overpass-servrarna frågas innan påhittad skog används');
    check(await SO.evaluate(() => { const e = __fk.simLogFile().osmFel, n = document.querySelector('#simOsm')?.textContent || '';
        return e.length === 3 && /^overpass-api\.de: svarade med fel 504/.test(e[0]) && /^overpass\.kumi\.systems: /.test(e[1]) && n.includes(e[0]); }),
      'jaktsimulator: felorsaken för varje OpenStreetMap-server visas och sparas i loggfilen');
    // Huvudservern svarar inte men spegeln gör det
    osmFail = 'first'; osmUrls.length = 0; await SO.click('[data-sim="osm"]');
    check(await waitFor(() => SO.evaluate(() => /Mark från OpenStreetMap/.test(document.querySelector('#simOsm')?.textContent || ''))) && osmUrls.length === 2 && /overpass\.kumi\.systems/.test(osmUrls[1])
      && await SO.evaluate(() => /reservserver\. overpass-api\.de: svarade med fel 504/.test(document.querySelector('#simOsm')?.textContent || '') && __fk.simLogFile().osmFel.length === 1),
      'jaktsimulator: svarar inte huvudservern för OpenStreetMap hämtas marken från en spegel');
    osmFail = false;
    await SO.click('[data-sim="area"][data-a="fjall"]');
    check(await waitFor(() => SO.evaluate(() => __fk.simE.S.area === 'fjall' && __fk.map.getBounds().contains([67.9035, 18.555]))), 'jaktsimulator: en annan förvald plats visas på kartan');
    await SO.click('[data-sim="area"][data-a="dalar"]');
    check(await waitFor(() => SO.evaluate(() => __fk.simE.S.area === 'dalar' && __fk.map.getBounds().contains([67.2, 17.7]) && !!document.querySelector('#sim-valDepth') && __fk.simE.S.terr.span > 100)),
      'jaktsimulator: förvalet Fjäll, djupa dalar har djupa dalar och egna reglage');
    // SOS i simuleringen
    await SO.click('[data-sim="sos"]');
    check(await waitFor(() => SO.evaluate(() => /SOS nr 1/.test(document.querySelector('#simSos')?.textContent || ''))), 'jaktsimulator: SOS kan utlösas');
    // Testkörning: 1 h simulerad tid så fort det går. Den går vidare när man lämnar sidan, och kartan blir som vanligt.
    await SO.selectOption('#simSpeed', '0'); await SO.selectOption('#simDur', '1'); await SO.click('[data-sim="reset"]');
    check(await SO.evaluate(() => __fk.sim.speed === 0 && __fk.sim.until === 3600 && __fk.sim.running), 'jaktsimulator: hastigheten Så fort det går och Stanna vid 1 h går att välja');
    await go(SO, 'jakt');
    check(await SO.locator('.sim-dog').count() === 0 && await SO.evaluate(() => !__fk.sim.shown), 'jaktsimulator: försvinner från kartan när man lämnar sidan');
    check(await waitFor(() => SO.evaluate(() => !__fk.sim.running && __fk.simE.S.t >= 3600), 60000) && await SO.evaluate(() => __fk.simE.S.t <= 3600 + __fk.simE.DT),
      'jaktsimulator: körningen går vidare på andra sidor och stannar vid 1 h simulerad tid');
    { const f = await SO.evaluate(() => __fk.simLogFile());
      check(f.sekunder >= 3600 && f.stannaVid === 3600 && f.minutvis.length >= 59 && f.minutvis[0].k.length > 5 && f.logg.some(l => /Testkörningen klar vid 01:00:00/.test(l[2]))
        && f.hundar.length === f.installningar.dogs && f.jagare.length > 0 && f.jagare.every(j => 'chatFelOrdning' in j) && f.platser && f.platser.storlekM === 3000 && f.platser.master.length === f.master && f.platser.master.every(m => isFinite(m.x) && m.hojdM > 0) && Array.isArray(f.platser.repeatrar) && Array.isArray(f.platser.lastaPass) && f.platser.omradetsMitt.length === 2 && f.matvarden.some(m => /^Chat i fel ordning/.test(m[0])) && Array.isArray(f.matvarden) && f.installningar && !('pins' in f.installningar),
        `jaktsimulator: loggfilen har inställningar, mätvärden varje minut, hela loggen och läget vid slutet (${f.minutvis.length} minuter, ${f.logg.length} rader)`); }
    await go(SO, 'sim');
    check(await waitFor(() => SO.evaluate(() => document.querySelector('#simPlay')?.textContent === 'Start' && /Klar vid 01:00:00/.test(document.querySelector('#simRunNote')?.textContent || ''))),
      'jaktsimulator: sidan säger att körningen är klar');
    { const [dl] = await Promise.all([SO.waitForEvent('download', {timeout:15000}), SO.click('[data-sim="log"]')]);
      const txt = require('fs').readFileSync(await dl.path(), 'utf8'), f = JSON.parse(txt);
      check(/^jaktsimulator-[a-z]+-\d{8}-\d{4}\.json$/.test(dl.suggestedFilename()) && f.sekunder >= 3600 && f.logg.length > 0, `jaktsimulator: Spara logg laddar ned loggen som en JSON-fil (${dl.suggestedFilename()})`); }
    // Stanna när jakten är slut (en kort såt så att testet går fort)
    await SO.evaluate(() => { __fk.simE.P.sat = 1; __fk.simE.P.drev = 10; });
    await SO.selectOption('#simDur', '-1'); await SO.click('[data-sim="reset"]');
    check(await waitFor(() => SO.evaluate(() => !__fk.sim.running && __fk.simE.S.hunt.phase === 'klar'), 60000) && await SO.evaluate(() => __fk.simE.S.log.some(l => /Jaktpasset slut/.test(l.msg)) && __fk.simLogFile().stannaVid === 'när jakten är slut'),
      'jaktsimulator: Stanna när jakten är slut stoppar körningen när sista såten är klar');
    await SO.evaluate(() => { __fk.simE.P.sat = 6; __fk.simE.P.drev = 45; });
    // Start och Stopp utan tidsgräns
    await SO.selectOption('#simDur', '0'); await SO.selectOption('#simSpeed', '600'); await SO.click('#simPlay');
    check(await waitFor(() => SO.evaluate(() => __fk.sim.running && __fk.simE.S.t > 3610)), 'jaktsimulator: Start fortsätter körningen');
    await SO.click('#simPlay');
    { const t1 = await SO.evaluate(() => __fk.simE.S.t); await W(SO, 500);
      check(await SO.evaluate(t => !__fk.sim.running && __fk.simE.S.t === t, t1) && (await SO.textContent('#simPlay')) === 'Start', 'jaktsimulator: Stopp stannar körningen'); }
    await go(SO, 'jakt');
    check(!SO.errs.length && !(await SO.evaluate(() => window.__csp)).length, `jaktsimulator: inga JS-fel eller CSP-stopp ${SO.errs.slice(0, 2)}`);
    await SO.context().close(); }
  // ---- Radera mitt konto ----
  { const t0 = Date.now(), DEL = 'Raderad användare', X = 'gdel';
    data.groups[X] = {meta:{name:'Raderlaget', owner:'olle', created:1}, members:{olle:{role:'admin', name:'Olle'}, ada:{role:'admin', name:'Ada'}, kalle:{role:'editor', name:'Kalle'}},
      hunts:{f:{name:'Framtida', day:'2030-01-05', starts:t0 + 86400000, expires:t0 + 2 * 86400000, code:'DELHUNT1', by:'olle', created:1, areas:{}, species:{}}},
      huntRsvp:{f:{kalle:{name:'Kalle', t:1}, ada:{name:'Ada', t:1}}},
      huntLog:{h0:{name:'Gammal', day:'2026-11-02', people:{kalle:{name:'Kalle'}, ada:{name:'Ada'}}}},
      kills:{k1:{sp:'alg', n:1, t:t0 - 86400000, shooter:'Kalle', hid:'h0'}, k2:{sp:'alg', n:1, t:t0 - 86400000, shooter:'Ada', hid:'h0'}},
      gear:{kalle:{name:'Kalle', gun:'kula'}},
      huntPlan:{f:{stands:{p1:{uid:'kalle', who:'Kalle', no:3}, p2:{uid:'ada', who:'Ada'}}, routes:{r1:{kind:'hund', pts:'58.70,14.60;58.71,14.61', uid:'kalle', who:'Kalle'}}}},
      msgKeys:{kalle:{dk:{k:'x'.repeat(60), name:'Kalle', t:1}}}, sos:{}};
    for(const u of ['olle', 'ada', 'kalle']){ data.userGroups[u] = Object.assign({}, data.userGroups[u] || {}, {[X]:'member'}); }
    data.profiles = Object.assign({}, data.profiles, {kalle:{phone:'070-123 45 67', share:true}});
    await pump();
    const K = await mkPage(browser, 'kalle'); await go(K, 'konto'); await K.click('[data-j="login-google"]'); await W(K, 700);
    await K.evaluate(() => { localStorage.setItem('jk.lm', JSON.stringify({u:'a', p:'b'})); localStorage.setItem('faltkartan.name', 'Kalle'); });
    check(await K.isVisible('[data-erase="open"]'), 'konto: Radera mitt konto finns i Mitt konto för den som loggat in med Google');
    await K.click('[data-erase="open"]'); await W(K, 200);
    const txt = await K.innerText('.modal');
    check(txt.includes('Raderlaget') && txt.includes(DEL) && txt.includes('RADERA'), 'konto: rutan visar lagen, vad som händer med namnet och att man skriver RADERA');
    await K.fill('#eraseWord', 'radder'); await K.click('#eraseGo'); await W(K, 300);
    check(await K.evaluate(() => window.__reauth || 0) === 0 && data.groups[X].members.kalle, 'konto: fel ord raderar inget och frågar inte Google');
    await K.evaluate(() => { window.__reauthFail = 'auth/popup-closed-by-user'; }); await K.fill('#eraseWord', 'RADERA'); await K.click('#eraseGo'); await W(K, 500);
    check(await K.evaluate(() => window.__reauth) === 1 && data.groups[X].members.kalle && data.userGroups.kalle && (data.groups[X].msgKeys || {}).kalle && !(await K.evaluate(() => window.__deleted || 0)), 'konto: avbryts den nya inloggningen raderas inget');
    await K.evaluate(() => { window.__reauthFail = null; }); await K.click('#eraseGo');
    check(await waitFor(() => K.evaluate(() => (window.__deleted || 0) === 1), 30000), 'konto: kontot raderas i Firebase efter ny inloggning');
    const G = data.groups[X];
    check(!G.members.kalle && !(data.userGroups || {}).kalle && !(data.profiles || {}).kalle && !((data.trials || {}).kalle || {}).name && !(G.msgKeys || {}).kalle && !((G.huntRsvp || {}).f || {}).kalle && !(G.gear || {}).kalle,
      'konto: medlemskap, lagen, profil, meddelandenycklar, svar och utrustning är borttagna');
    check(G.huntLog.h0.people.kalle.name === DEL && G.huntLog.h0.people.ada.name === 'Ada' && G.kills.k1.shooter === DEL && G.kills.k2.shooter === 'Ada', 'konto: namnet i jaktloggen och som skytt är Raderad användare, de andras namn är kvar');
    check(!G.huntPlan.f.stands.p1.uid && !G.huntPlan.f.stands.p1.who && G.huntPlan.f.stands.p1.no === 3 && G.huntPlan.f.stands.p2.uid === 'ada' && !G.huntPlan.f.routes.r1.who && G.huntPlan.f.routes.r1.pts,
      'konto: namnet är borttaget ur jaktplanen, passen och vägarna finns kvar');
    const loc = await K.evaluate(() => ({lm:localStorage.getItem('jk.lm'), name:localStorage.getItem('faltkartan.name'), tc:localStorage.getItem('jk.teamUid'), st:__fk.cloud.status}));
    check(!loc.lm && !loc.name && !loc.tc && loc.st === 'out' && !(await st(K)).areas.some(a => a.gid === X), `konto: Lantmäteriet-inloggning, namn och lagkopia är borta från enheten (${JSON.stringify(loc)})`);
    check(!K.errs.length, `konto: inga JS-fel ${K.errs.slice(0, 2)}`);
    // Ägaren av ett lag måste lämna över det först
    const O = await mkPage(browser, 'olle'); await go(O, 'konto'); await O.click('[data-j="login-google"]'); await W(O, 700);
    await O.click('[data-erase="open"]'); await W(O, 200);
    check((await O.innerText('.modal')).includes('Gör till ägare') && !(await O.locator('#eraseWord').count()), 'konto: den som äger ett lag får lämna över det först');
    await closeModals(O); await team(O, 'med', X);
    const btn = O.locator('[data-j="owner-set"]'); check(await btn.count() === 1 && (await btn.innerText()).includes('Ada'), 'konto: ägaren ser Gör till ägare vid den andra admin');
    await btn.click(); await W(O, 100); await O.locator('[data-j="owner-set"]').click(); await W(O, 500);
    check(data.groups[X].meta.owner === 'ada' && data.groups[X].members.olle.role === 'admin', 'konto: laget är överlämnat, den förra ägaren är admin');
    await go(O, 'konto'); await O.click('[data-erase="open"]'); await W(O, 200); await O.fill('#eraseWord', 'RADERA'); await O.click('#eraseGo');
    check(await waitFor(() => O.evaluate(() => (window.__deleted || 0) === 1), 30000) && !data.groups[X].members.olle && data.groups[X].meta.owner === 'ada', 'konto: efter överlämningen kan den förra ägaren radera sitt konto');
    check(!O.errs.length, `konto: ägaren, inga JS-fel ${O.errs.slice(0, 2)}`);
    // Appens ägare kan inte radera sitt konto i appen
    const AO = await mkPage(browser, 'alice'); await go(AO, 'konto'); await AO.click('[data-j="login-google"]'); await W(AO, 700);
    await AO.click('[data-erase="open"]'); await W(AO, 200);
    check((await AO.innerText('.modal')).includes('ägare av appen') && !(await AO.locator('#eraseWord').count()), 'konto: appens ägare kan inte radera sitt konto i appen');
    for(const P of [K, O, AO]) await P.context().close(); }
  await browser.close(); server.close();
  console.log(`\n${passes} PASS, ${fails.length} FAIL` + (fails.length ? '\n' + fails.join('\n') : ''));
  process.exitCode = fails.length ? 1 : 0;
})().catch(e => { console.error(e); process.exit(1); });
