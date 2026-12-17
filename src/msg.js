/* ---------- Krypterade meddelanden i jakten ----------
   Varje enhet har ett eget nyckelpar (ECDH P-256). Den privata nyckeln skapas i webbläsaren, kan inte exporteras
   och sparas i IndexedDB. Den publika nyckeln läggs i groups/<lag>/msgKeys/<uid>/<enhet>.
   Ett meddelande krypteras med en slumpad AES-GCM-nyckel. Den nyckeln krypteras i sin tur för varje mottagares enheter
   (och avsändarens egna) med en nyckel som härleds med ECDH + HKDF. Databasen ser alltså bara vem som skrivit till vem,
   aldrig texten. Meddelandena ligger i groups/<lag>/huntMsg/<jakt> och finns bara medan jakten pågår. */
const MSG_MAX = 1000;
const KEY_TTL = 90 * 864e5;   // nycklar från enheter som inte använts på 90 dagar används inte och tas bort
const keyFresh = d => !!d && !!d.k && (d.t || 0) >= Date.now() - KEY_TTL;
var msgKeyP = null;                 // Promise med {did, priv, pubB64}
const msgPlain = {};                // mid -> {text} | {err}
const msgPair = {};                 // publik nyckel (base64) -> härledd AES-nyckel
const msgSeen = {start:Date.now(), told:{}};
const te = new TextEncoder(), td = new TextDecoder();
const b64 = buf => { const a = new Uint8Array(buf); let s = ''; for(let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const msgCryptoOk = () => !!(window.crypto && crypto.subtle && window.indexedDB);

function idbReq(mode, fn){
  return new Promise((res, rej) => {
    const o = indexedDB.open('faltkartan-keys', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('k');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => { const tx = o.result.transaction('k', mode), r = fn(tx.objectStore('k')); tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error); };
  });
}
/* Min nyckel: hämtas från IndexedDB, eller skapas första gången. */
function myMsgKey(){
  if(msgKeyP) return msgKeyP;
  msgKeyP = (async () => {
    let v = null;
    try { v = await idbReq('readonly', s => s.get('me')); } catch(e){}
    if(!v || !v.priv || !v.pubB64){
      const kp = await crypto.subtle.generateKey({name:'ECDH', namedCurve:'P-256'}, false, ['deriveBits']);
      v = {did:'d' + uid().replace(/[^a-z0-9]/gi, ''), priv:kp.privateKey, pubB64:b64(await crypto.subtle.exportKey('raw', kp.publicKey))};
      try { await idbReq('readwrite', s => s.put(v, 'me')); } catch(e){}   // privat läge: nyckeln gäller bara den här sessionen
    }
    return v;
  })();
  msgKeyP.catch(() => { msgKeyP = null; });
  return msgKeyP;
}
/* Gemensam nyckel mellan min privata nyckel och en publik nyckel (samma åt båda hållen). */
async function pairKey(pubB64){
  if(msgPair[pubB64]) return msgPair[pubB64];
  const me = await myMsgKey();
  const pub = await crypto.subtle.importKey('raw', unb64(pubB64), {name:'ECDH', namedCurve:'P-256'}, false, []);
  const bits = await crypto.subtle.deriveBits({name:'ECDH', public:pub}, me.priv, 256);
  const hk = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  msgPair[pubB64] = await crypto.subtle.deriveKey({name:'HKDF', hash:'SHA-256', salt:te.encode('jaktkartan-msg-v1'), info:te.encode('wrap')}, hk, {name:'AES-GCM', length:256}, false, ['encrypt', 'decrypt']);
  return msgPair[pubB64];
}
const aadOf = m => te.encode(`${m.from}|${m.t}`);
/* recips: [{id:'uid~enhet', k:publik nyckel}] */
async function msgEncrypt(text, recips, from, t){
  const me = await myMsgKey();
  const ck = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
  const cKey = await crypto.subtle.importKey('raw', ck, 'AES-GCM', false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:aadOf({from, t})}, cKey, te.encode(text));
  const keys = {};
  for(const r of recips){
    const wk = await pairKey(r.k), wiv = crypto.getRandomValues(new Uint8Array(12));
    const w = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM', iv:wiv, additionalData:te.encode(r.id)}, wk, ck));
    const both = new Uint8Array(12 + w.length); both.set(wiv); both.set(w, 12); keys[r.id] = b64(both);
  }
  return {iv:b64(iv), ct:b64(ct), spk:me.pubB64, keys};
}
/* Avkrypterar om meddelandet har en nyckel till den här enheten. Avsändarens nyckel måste vara en av hens publicerade. */
async function msgDecrypt(g, m){
  const me = await myMsgKey(), id = myUid() + '~' + me.did, w = m.keys && m.keys[id];
  if(!w) return {err:'Skickades innan du öppnade appen på den här enheten.'};
  const own = Object.values((g.msgKeys || {})[m.from] || {}).some(x => x && x.k === m.spk);
  if(!own) return {err:'Kunde inte bekräfta avsändaren.'};
  try {
    const raw = unb64(w), wk = await pairKey(m.spk);
    const ck = await crypto.subtle.decrypt({name:'AES-GCM', iv:raw.slice(0, 12), additionalData:te.encode(id)}, wk, raw.slice(12));
    const cKey = await crypto.subtle.importKey('raw', ck, 'AES-GCM', false, ['decrypt']);
    return {text:td.decode(await crypto.subtle.decrypt({name:'AES-GCM', iv:unb64(m.iv), additionalData:aadOf(m)}, cKey, unb64(m.ct)))};
  } catch(e){ return {err:'Kunde inte låsa upp meddelandet.'}; }
}

/* Publicera min nyckel i laget (och uppdatera namnet). Gäster märker nyckeln med sin jakt. */
async function msgPublish(g){
  // g.leaving: gästen håller på att lämna jakten, och nyckeln ska inte läggas tillbaka (eraseBusy: kontot raderas)
  if(!fb || !cloud.user || !g || g.leaving || eraseBusy || !msgCryptoOk()) return;
  if(g.kind === 'member' ? !(g.members || {})[myUid()] : !(g.guest && g.guest.hid)) return;
  let me; try { me = await myMsgKey(); } catch(e){ return; }
  const cur = ((g.msgKeys || {})[myUid()] || {})[me.did], hid = g.kind === 'guest' ? g.guest.hid : null;
  // Mina gamla enheters nycklar tas bort, så att meddelanden inte krypteras till enheter som inte används
  for(const [did, d] of Object.entries((g.msgKeys || {})[myUid()] || {})) if(did !== me.did && !keyFresh(d)) fb.db.ref(`groups/${g.id}/msgKeys/${myUid()}/${did}`).remove().catch(() => {});
  // Tiden uppdateras högst en gång per dygn: den visar att enheten används
  if(cur && cur.k === me.pubB64 && cur.name === myName() && (cur.hid || null) === hid && Date.now() - (cur.t || 0) < 864e5) return;
  const v = {k:me.pubB64, name:myName(), t:Date.now()}; if(hid) v.hid = hid;
  fb.db.ref(`groups/${g.id}/msgKeys/${myUid()}/${me.did}`).set(v).catch(() => {});
}
/* Vilka jag kan skriva till i jakten: alla med nyckel som är medlemmar eller gäster i just den jakten. */
function msgPeople(g, hid){
  const out = [];
  for(const [u, devs] of Object.entries(g.msgKeys || {})){
    if(!devs || u === myUid()) continue;
    const list = Object.entries(devs).filter(([, d]) => keyFresh(d) && (!d.hid || d.hid === hid));
    if(!list.length) continue;
    if(g.kind === 'member' && !(g.members || {})[u] && !Object.entries(g.guests || {}).some(([gu, v]) => gu === u && v && v.hid === hid)) continue;
    const guest = list.every(([, d]) => d.hid);
    list.sort((a, b) => b[1].t - a[1].t);
    out.push({uid:u, name:(list[0][1].name || 'Deltagare') + (guest ? ' (gäst)' : ''), devices:list.map(([did, d]) => ({id:u + '~' + did, k:d.k}))});
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'sv'));
}
const myDevices = g => Object.entries((g.msgKeys || {})[myUid()] || {}).filter(([, d]) => keyFresh(d)).map(([did, d]) => ({id:myUid() + '~' + did, k:d.k}));

/* ---------- Jaktens nyckel: krypterade positioner och spår ----------
   Positioner och spår under en jakt krypteras i telefonen med jaktens nyckel (16 slumpade byte, samma slags HuntKey
   som hundpejlen använder), så att bara jaktens deltagare kan läsa dem. Databasen ser bara vem som skrev och när.
   - Nyckeln skapas när jakten planeras (beslut D57), av den första deltagaren vars app ser jakten, oftast jaktledaren som
     lägger in den. Den kan alltså lämnas över och ges till halsbanden före start. I samma skrivning läggs nyckelns id i
     groups/<lag>/huntKey/<jakt>/kid (kan bara skrivas en gång) och nyckeln, krypterad till den egna enheten, i w/<uid>/<enhet>.
   - Den som har nyckeln lämnar över den till varje deltagares enheter: nyckeln krypteras till enhetens publika
     meddelandenyckel (ECDH + HKDF, som meddelandena, pairKey) och skrivs i w/<uid>/<enhet>. Det görs av alla som har
     nyckeln och appen öppen. Gäster lämnar inte över nyckeln, eftersom de inte ser vilka som deltar.
   - Har en jaktledare väntat på nyckeln i HK_RESCUE_MS skapas en ny (om den som har nyckeln inte är uppkopplad).
     Positioner med den gamla nyckeln går då inte att läsa, men de skickas om inom några sekunder. När halsbanden har
     nyckeln sätts lock (hkLock), och då byts den aldrig: halsbanden kan inte få en ny under jakten.
   Positionen krypteras med AES-GCM och en nyckel härledd ur jaktens nyckel (HKDF). Det extra datat (aad) binder den
   till lag, jakt, person och tid, så att den inte kan flyttas till någon annan. Nyckeln sparas bara i minnet. */
const hk = {};        // 'lag/jakt' -> {kid, key} när vi har nyckeln, annars {wait:tid}
const hkRun = {};     // 'lag/jakt' -> 1 medan hkSync kör, 2 om den ska köras igen
const HK_RESCUE_MS = 90000;
const hexOf = u8 => Array.from(u8, b => b.toString(16).padStart(2, '0')).join('');
const hkKid = async raw => hexOf(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)).slice(0, 8));
async function hkPosKey(raw){
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name:'HKDF', hash:'SHA-256', salt:te.encode('jaktkartan-pos-v1'), info:te.encode('pos')}, base, {name:'AES-GCM', length:128}, false, ['encrypt', 'decrypt']);
}
const hkAad = (gid, hid, u, did, kid) => te.encode(`hk|${gid}|${hid}|${u}~${did}|${kid}`);
async function hkWrap(raw, kid, gid, hid, u, did, pub){
  const wk = await pairKey(pub), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:hkAad(gid, hid, u, did, kid)}, wk, raw));
  const both = new Uint8Array(12 + ct.length); both.set(iv); both.set(ct, 12); return b64(both);
}
/* Jaktens deltagare och deras enheter, som huntPart i src/rules.js: jaktledare och admin, inbjudna medlemmar som svarat
   Jag deltar, och jaktens gäster. Bara enheter med en färsk nyckel. Bara för lagets medlemmar (gäster ser inte listan). */
function hkPeople(g, hid){
  if(g.kind !== 'member') return [];
  const h = (g.hunts || {})[hid] || {}, out = [];
  for(const [u, devs] of Object.entries(g.msgKeys || {})){
    if(!devs) continue;
    const m = (g.members || {})[u], r = ((g.huntRsvp || {})[hid] || {})[u], gu = (g.guests || {})[u];
    const ok = (m && (m.role === 'admin' || m.role === 'leader')) || (m && (!h.invited || h.invited[u] === true) && r && !r.no) || (gu && gu.hid === hid && gu.expires > Date.now());
    if(!ok) continue;
    for(const [did, d] of Object.entries(devs)) if(keyFresh(d) && (!d.hid || d.hid === hid)) out.push({uid:u, did, k:d.k});
  }
  return out;
}
/* Skapar, hämtar och lämnar över jaktens nyckel. Körs när nyckelposten, lagets nycklar eller deltagarna ändras. */
function hkSync(g, hid){
  const id = g.id + '/' + hid;
  if(hkRun[id]){ hkRun[id] = 2; return; }
  hkRun[id] = 1;
  // Utan uppkoppling blir en skrivning aldrig klar: släpp efter 20 s så att nästa försök inte fastnar bakom den
  Promise.race([hkStep(g, hid), new Promise(r => setTimeout(r, 20000))]).catch(() => {}).then(() => { const again = hkRun[id] === 2; delete hkRun[id]; if(again) hkSync(g, hid); });
}
const hkWhyLog = {};   // felsökning: varför hkStep avbröts senast
async function hkStep(g, hid){
  const id = g.id + '/' + hid;
  hkWhyLog[id] = 'start';
  if(!fb || !cloud.user || !msgCryptoOk() || !myKeyHunts(g).includes(hid)){ hkWhyLog[id] = 'notlive'; return; }
  const d = (g.huntKey || {})[hid]; if(d === undefined){ hkWhyLog[id] = 'undef'; return; }   // nyckelposten är inte läst än
  hkWhyLog[id] = 'mykey';
  const me = await myMsgKey(), w = (d && d.w) || {}, kid = d && d.kid;
  if(!((g.msgKeys || {})[myUid()] || {})[me.did]){ hkWhyLog[id] = 'nopub'; return; }   // min enhets nyckel är inte publicerad än (msgPublish)
  hkWhyLog[id] = kid ? 'have-kid' : 'create';
  let cur = hk[id];
  if(cur && cur.kid && cur.kid !== kid) cur = hk[id] = null;   // nyckeln har bytts
  const base = `groups/${g.id}/huntKey/${hid}`;
  const create = async prev => {
    const raw = crypto.getRandomValues(new Uint8Array(16)), nk = await hkKid(raw);
    const upd = {kid:nk, [`w/${myUid()}/${me.did}`]:{k:nk, by:myUid(), spk:me.pubB64, w:await hkWrap(raw, nk, g.id, hid, myUid(), me.did, me.pubB64)}};
    if(prev) upd.prev = prev;   // byte av nyckel (bara jaktledare): det gamla id:t måste anges
    await fb.db.ref(base).update(upd);
    hk[id] = {kid:nk, key:await hkPosKey(raw), raw};
    hkWhyLog[id] = 'created';
    hkReady(g, hid);
  };
  if(!kid){ await create(); return; }
  if(!cur || !cur.key){
    const mine = (w[myUid()] || {})[me.did];
    if(mine && mine.k === kid && Object.values((g.msgKeys || {})[mine.by] || {}).some(x => x && x.k === mine.spk)){
      try {
        const raw0 = unb64(mine.w), wk = await pairKey(mine.spk);
        const raw = new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM', iv:raw0.slice(0, 12), additionalData:hkAad(g.id, hid, myUid(), me.did, kid)}, wk, raw0.slice(12)));
        if(await hkKid(raw) === kid){ cur = hk[id] = {kid, key:await hkPosKey(raw), raw}; hkReady(g, hid); }
      } catch(e){}
    }
    if(!cur || !cur.key){
      if(!cur) cur = hk[id] = {wait:Date.now()};
      // Ingen har lämnat över nyckeln: en jaktledare skapar en ny
      hkWhyLog[id] = 'nowrap:' + (mine ? (mine.k === kid) + '/' + Object.values((g.msgKeys || {})[mine.by] || {}).some(x => x && x.k === mine.spk) : 'none');
      if(g.kind === 'member' && canLeadGroup(g) && !(d && d.lock) && Date.now() - cur.wait > HK_RESCUE_MS){ hk[id] = null; await create(kid); }
      return;
    }
  }
  // Lämna över nyckeln till deltagarnas enheter som saknar den
  const sets = [];
  for(const p of hkPeople(g, hid)){
    const x = (w[p.uid] || {})[p.did]; if(x && x.k === kid) continue;
    const v = {k:kid, by:myUid(), spk:me.pubB64, w:await hkWrap(cur.raw, kid, g.id, hid, p.uid, p.did, p.k)};
    sets.push(fb.db.ref(`${base}/w/${p.uid}/${p.did}`).set(v).catch(() => {}));   // nekas om någon annan hann före
  }
  await Promise.all(sets);
}
/* Nyckeln har kommit: visa jaktens positioner, och skicka min egen direkt i stället för att vänta på nästa mätning. */
function hkReady(g, hid){
  const c = hk[g.id + '/' + hid]; if(window.__hkNote && c) window.__hkNote(g.id + '/' + hid, hexOf(c.raw), c.kid);   // bara i testerna
  posRefresh(g, hid);
  if(cloud.sharing && myPos){ cloud.lastSent = Date.now(); sendPos(); }
  scheduleRender();
}
const hkSyncAll = () => { for(const g of Object.values(cloud.groups)) for(const hid of myKeyHunts(g)) hkSync(g, hid); };
// Var 15:e sekund: nya deltagare och enheter får nyckeln, och en jaktledare som väntat för länge skapar en ny
setInterval(hkSyncAll, 15000);
const hkHave = (g, hid) => !!(hk[g.id + '/' + hid] || {}).key;
/* Halsbanden har fått jaktens nyckel: lås den, så att ingen jaktledare byter den (reglerna nekar byte efter lock).
   Anropas när pucken har konfigurerats (steg 4 i TODO.md). */
function hkLock(g, hid){
  const d = (g.huntKey || {})[hid]; if(!fb || !d || !d.kid || d.lock) return Promise.resolve();
  return fb.db.ref(`groups/${g.id}/huntKey/${hid}/lock`).set(true);
}
/* Krypterar en position eller spårpunkt. Ger {e, k} eller null om jaktens nyckel saknas. */
const posAad = (gid, hid, u, t, kind, kid) => te.encode(`${kind}|${gid}|${hid}|${u}|${t}|${kid}`);
async function posSeal(g, hid, t, obj, kind){
  const c = hk[g.id + '/' + hid]; if(!c || !c.key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:posAad(g.id, hid, myUid(), t, kind, c.kid)}, c.key, te.encode(JSON.stringify(obj))));
  const both = new Uint8Array(12 + ct.length); both.set(iv); both.set(ct, 12);
  return {e:b64(both), k:c.kid};
}
/* Avkrypterade värden sparas per chiffertext, så att samma post inte avkrypteras igen vid varje uppdatering. */
let posPlain = new Map();
async function posOpen(g, hid, u, v, kind){
  if(!v || typeof v.e !== 'string' || typeof v.t !== 'number') return null;
  const c = hk[g.id + '/' + hid]; if(!c || !c.key || v.k !== c.kid) return null;
  const ck = kind + '|' + u + '|' + v.e;
  if(posPlain.has(ck)) return posPlain.get(ck);
  let out = null;
  try {
    const raw = unb64(v.e);
    const o = JSON.parse(td.decode(await crypto.subtle.decrypt({name:'AES-GCM', iv:raw.slice(0, 12), additionalData:posAad(g.id, hid, u, v.t, kind, c.kid)}, c.key, raw.slice(12))));
    if(o && typeof o.lat === 'number' && typeof o.lng === 'number' && Math.abs(o.lat) <= 90 && Math.abs(o.lng) <= 180) out = Object.assign({}, o, {t:v.t});
  } catch(e){}
  if(posPlain.size > 20000) posPlain = new Map();
  posPlain.set(ck, out);
  return out;
}
/* Avkrypterar jaktens positioner (g.huntPosEnc) och spår (g.huntTrailEnc) till g.huntPos och g.huntTrail, i samma
   form som förut ({uid: {lat, lng, acc, t, name}} och {uid: {punkt: {lat, lng, t}}}), som resten av appen läser. */
const posGen = {};
async function posRefresh(g, hid){
  const id = g.id + '/' + hid, n = posGen[id] = (posGen[id] || 0) + 1;
  const enc = (g.huntPosEnc || {})[hid], tenc = (g.huntTrailEnc || {})[hid];
  const pos = {}, tr = {};
  for(const [u, v] of Object.entries(enc || {})){ const o = await posOpen(g, hid, u, v, 'pos'); if(o) pos[u] = o; }
  for(const [u, list] of Object.entries(tenc || {})){
    if(!list) continue; const pts = {};
    for(const [k, v] of Object.entries(list)){ if(k === 'last') continue; const o = await posOpen(g, hid, u, v, 'trail'); if(o) pts[k] = {lat:o.lat, lng:o.lng, t:o.t}; }
    tr[u] = pts;
  }
  if(posGen[id] !== n) return;   // en nyare uppdatering har kommit under tiden
  if(enc !== undefined && g.posRefs[hid]){ g.huntPos[hid] = pos; renderPositions(); }
  if(tenc !== undefined && g.trailRefs[hid]){ g.huntTrail[hid] = tr; renderTrails(); }
  scheduleRender();
}

/* Meddelanden som rör mig: jag skrev dem eller de är skickade till mig. */
function msgMine(g, hid){
  const me = myUid();
  return Object.entries((g.huntMsg || {})[hid] || {}).filter(([, m]) => m && (m.from === me || m.all || (m.to && m.to[me]))).sort((a, b) => a[1].t - b[1].t);
}
const msgToText = (g, hid, m) => m.all ? 'alla' : Object.keys(m.to || {}).map(u => u === myUid() ? 'dig' : ((msgPeople(g, hid).find(p => p.uid === u) || {}).name || 'deltagare')).join(', ');
function msgHtml(g, hid, chat){
  if(!msgCryptoOk()){   // utan kryptering: bara meddelandena via Meshtastic-radion
    const mi = chat ? mrChatItems(Date.now() - 864e5) : [];
    return `<div class="lbl">Meddelanden</div><p class="note" style="margin-top:0">Den här webbläsaren kan inte kryptera meddelanden.</p>${mi.length ? `<div class="msg-list">${mi.map(x => x.h).join('')}</div>` : ''}`;
  }
  const list = msgMine(g, hid).slice(chat ? -100 : -30);
  // I chatten blandas meddelandena via Meshtastic-radion in efter tid, sedan jakten började (högst ett dygn bakåt)
  const h0 = (g.hunts || {})[hid] || {}, mesh = chat ? mrChatItems(Math.max(h0.starts || 0, Date.now() - 864e5)) : [];
  let h = chat ? '' : `<div class="lbl">Meddelanden</div>`;
  if(!list.length && !mesh.length) h += '<p class="note" style="margin-top:0">Inga meddelanden ännu. De är krypterade: bara mottagarna kan läsa dem.</p>';
  else h += `<div class="msg-list">${list.map(([mid, m]) => {
    const p = msgPlain[mid], mine = m.from === myUid();
    if(!p) msgLoad(g, mid, m);
    return {t:m.t, h:`<div class="msg${mine ? ' me' : ''}${msgFlash.mid === mid && Date.now() < msgFlash.until ? ' flash' : ''}" id="msg-${esc(mid)}"><div class="msg-h"><b>${esc(mine ? 'Du' : m.name || 'Deltagare')}</b> till ${esc(msgToText(g, hid, m))} <span class="muted">· ${esc(fmtClock(m.t))}</span></div>
      ${m.re ? msgQuote(g, hid, m.re) : ''}<div class="msg-t">${p ? (p.text != null ? esc(p.text) : `<span class="muted">${esc(p.err)}</span>`) : '<span class="muted">Låser upp …</span>'}</div>
      ${!mine ? `<button class="linkbtn" type="button" data-j="msg-reply" data-g="${esc(g.id)}" data-h="${esc(hid)}" data-u="${esc(m.from)}" data-m="${esc(mid)}">Svara</button>` : ''}</div>`}; }).concat(mesh).sort((a, b) => a.t - b.t).map(x => x.h).join('')}</div>`;
  if(chat) return h;
  h += `<div class="btnrow" style="margin-top:6px"><button class="btn sm primary" type="button" data-j="msg-new" data-g="${esc(g.id)}" data-h="${esc(hid)}">Nytt meddelande</button></div>`;
  return h;
}
/* Skrivfältet längst ned i chatten: Skicka går till alla i jakten. Knappen bredvid väljer mottagare.
   Med Meshtastic påslaget väljer knappen med antennen om texten skickas via internet eller via Meshtastic. Via
   Meshtastic går den till alla på kanalen, och knappen för mottagare blir en knapp som skickar min position. */
function chatBarHtml(g, hid){
  if(!msgCryptoOk() && !meshOn()) return '';
  const id = `chatText-${g.id}-${hid}`, mesh = meshVia() || !msgCryptoOk();
  const ph = mesh ? (mrOn() ? `Skriv via radion till ${mrToText(mrTo())}` : `Skriv via Meshtastic, ${meshChName(meshCfg().ch)}`) : 'Skriv till alla i jakten';
  return `${mesh ? mrBarHtml() : ''}<div class="chat-bar${mesh ? ' mesh' : ''}">${meshToggleHtml()}<textarea class="input" id="${esc(id)}" rows="1" maxlength="${mesh ? MESH_MAX : MSG_MAX}" placeholder="${esc(ph)}" aria-label="${esc(mesh ? 'Meddelande via Meshtastic' : 'Meddelande till alla i jakten')}">${esc(chatDraft[id] || '')}</textarea>
    <button class="btn sm primary" type="button" data-j="chat-send" data-g="${esc(g.id)}" data-h="${esc(hid)}">Skicka</button>
    ${mesh ? `<button class="iconbtn" type="button" data-j="mesh-pos" title="Skicka min position via Meshtastic" aria-label="Skicka min position via Meshtastic">${PIN_ICON}</button>`
    : `<button class="iconbtn" type="button" data-j="msg-new" data-g="${esc(g.id)}" data-h="${esc(hid)}" title="Välj mottagare" aria-label="Skriv till valda mottagare"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><path d="M3 19.5c.6-3.3 3-5.2 6-5.2s5.4 1.9 6 5.2"/><circle cx="17" cy="9" r="2.4"/><path d="M16.5 14.2c2.3.2 4 1.8 4.5 4.3"/></svg></button>`}</div>`;
}
async function chatSend(g, hid, b){
  const ta = document.getElementById(`chatText-${g.id}-${hid}`), text = ta ? ta.value.trim().slice(0, MSG_MAX) : '';
  if(!text){ toast('Skriv ett meddelande.'); if(ta) ta.focus(); return; }
  // Via Meshtastic: direkt via den anslutna radion, annars öppnas Meshtastic-appen direkt i trycket med texten ifylld
  if(meshVia() || !msgCryptoOk()){
    if(!meshSendText(text)) return;
    const id = `chatText-${g.id}-${hid}`; ta.value = ''; delete chatDraft[id]; chatGrow(ta);
    return;
  }
  b.disabled = true;
  try {
    const r = await msgSend(g, hid, text, msgPeople(g, hid), true);
    const id = `chatText-${g.id}-${hid}`, t2 = document.getElementById(id); if(t2) t2.value = ''; delete chatDraft[id];
    chatStick = 'send'; scheduleRender();
    if(r === 'queued') toast('Ingen täckning: meddelandet skickas när täckningen kommer tillbaka. Håll appen öppen.', 6000);
  } catch(e){ toast('Kunde inte skicka meddelandet. Kontrollera nätverket.', 5000); }
  finally { b.disabled = false; }
}
/* Chatten rullar till det senaste meddelandet när den öppnas, och när något nytt kommer om man redan är längst ned. */
let chatStick = true;
// Det man håller på att skriva finns kvar när chatten ritas om (till exempel när ett nytt meddelande kommer)
const chatDraft = {};
/* Skrivfältet växer med texten, upp till några rader */
function chatGrow(ta){ ta.style.height = ''; if(ta.scrollHeight > ta.clientHeight) ta.style.height = Math.min(ta.scrollHeight + 2, 120) + 'px'; }
document.addEventListener('input', e => { if(e.target.id && e.target.id.startsWith('chatText-')){ chatDraft[e.target.id] = e.target.value; chatGrow(e.target); } });
/* Olästa meddelanden: de som kommit till mig och inte visats i Chatt-fliken. Vilka som är lästa sparas på enheten. */
let msgRead = null;
function msgReadMap(){
  if(!msgRead || msgRead.uid !== myUid()){ let v = {}; try { v = JSON.parse(lsGet('jk.msgRead.' + myUid()) || '{}') || {}; } catch(e){} msgRead = {uid:myUid(), m:v}; }
  return msgRead.m;
}
function msgUnread(g){
  if(!g || !msgCryptoOk() || !cloud.user) return 0;
  const r = msgReadMap(), me = myUid(); let n = 0;
  for(const hid of myLiveHunts(g)) for(const [mid, m] of msgMine(g, hid)) if(m.from !== me && !r[mid] && msgPlain[mid] && msgPlain[mid].text != null) n++;
  return n;
}
const msgUnreadAll = () => Object.values(cloud.groups).reduce((n, g) => n + msgUnread(g), 0);
const chatOpen = g => nav.tab === 'jakt' && nav.team === g.id && nav.sub === 'chat' && !!teamTabs(g).chat && !document.hidden;
function msgMarkRead(g){
  const r = msgReadMap(), me = myUid(); let ch = false;
  const mr = mrMarkRead();   // chatten visar även meddelandena via radion
  for(const hid of myLiveHunts(g)) for(const [mid, m] of msgMine(g, hid)) if(m.from !== me && !r[mid] && msgPlain[mid] && msgPlain[mid].text != null){ r[mid] = Date.now(); ch = true; }
  if(!ch){ if(mr){ msgBell(); meshRender(); } return mr; }
  const lim = Date.now() - 3 * 864e5; for(const k of Object.keys(r)) if(r[k] < lim) delete r[k];
  lsSet('jk.msgRead.' + me, JSON.stringify(r));
  msgBell(); if(typeof renderNav === 'function') renderNav();
  return true;
}
/* Klockan högst upp: syns under pågående jakter, när det finns inbjudningar att svara på och när en ny version av
   appen finns. Siffran är olästa meddelanden, obesvarade inbjudningar och en ny version. Ett tryck öppnar i den
   ordningen: chatten, kalendern, frågan om att uppdatera. Kalender och Mitt konto i menyn har egna siffror. */
const menuBadge = (id, label, n, what) => { const el = document.getElementById(id); if(el) el.innerHTML = label + (n ? `<span class="badge" aria-label="${esc(what)}">${n > 9 ? '9+' : n}</span>` : ''); };
function msgBell(){
  const b = document.getElementById('btnBell'); if(!b || typeof cloud === 'undefined') return;
  const inv = cloud.user && cloud.status === 'in' && typeof calInvites === 'function' ? calInvites().length : 0;
  const upd = typeof NAT !== 'undefined' && NAT.upd ? 1 : 0;
  const n = (cloud.user ? msgUnreadAll() : 0) + mrUnread(), live = !!cloud.user && msgCryptoOk() && Object.values(cloud.groups).some(g => myLiveHunts(g).length);
  const all = n + inv + upd;
  b.hidden = !live && !inv && !upd && !n; b.classList.toggle('on', all > 0);
  b.querySelector('.bell-n').textContent = all ? (all > 9 ? '9+' : String(all)) : '';
  b.setAttribute('aria-label', [n ? `${n} olästa meddelanden` : '', inv ? `${inv} ${inv === 1 ? 'inbjudan' : 'inbjudningar'} att svara på` : '', upd ? 'ny version av appen' : ''].filter(Boolean).join(', ') || 'Meddelanden');
  menuBadge('tab-kalender', 'Kalender', inv, `${inv} obesvarade inbjudningar`);
  menuBadge('tab-konto', 'Mitt konto', upd, 'Ny version av appen');
}
function msgBellOpen(){
  const gs = Object.values(cloud.groups).filter(g => myLiveHunts(g).length);
  const inv = typeof calInvites === 'function' ? calInvites() : [];
  const g = gs.find(x => msgUnread(x)) || (mrUnread() ? gs[0] : null) || (inv.length || (typeof NAT !== 'undefined' && NAT.upd) ? null : gs[0]);
  if(g){ openTeam(g.id, 'chat'); if(!isDesktop()) setSheet('full'); return; }
  if(mrUnread()){ openMeshBox(); return; }   // meddelanden via radion utan pågående jakt
  if(inv.length){ openCal(inv[0].day); return; }
  if(typeof NAT !== 'undefined' && NAT.upd) natUpdAsk();
}
/* Avisering i telefonen när appen ligger i bakgrunden: i appen via telefonens egna aviseringar, på webben via
   service workern (om aviseringar är tillåtna). */
// Kommer man tillbaka till appen med chatten öppen räknas meddelandena som lästa
document.addEventListener('visibilitychange', () => { if(!document.hidden && typeof cloud !== 'undefined' && nav.team && cloud.groups[nav.team] && chatOpen(cloud.groups[nav.team])) msgMarkRead(cloud.groups[nav.team]); });
function msgSysNotify(mid, title, body){
  if(typeof NAT !== 'undefined' && NAT.on){ natNotify('msg/' + mid, title, body, 'msg'); return; }
  try {
    if(window.Notification && Notification.permission === 'granted' && navigator.serviceWorker) navigator.serviceWorker.getRegistration().then(r => {
      const opt = {body, tag:'msg-' + mid, icon:'icons/icon-192.png'};
      if(r) r.showNotification(title, opt); else new Notification(title, opt);
    }).catch(() => {});
  } catch(e){}
}
/* Citatet i ett svar: avsändare och början av meddelandet det svarar på. Texten kommer från min egen upplåsta kopia,
   så den som inte fick det ursprungliga meddelandet ser bara att det är ett svar. Ett tryck visar meddelandet. */
function msgQuote(g, hid, re){
  const o = ((g.huntMsg || {})[hid] || {})[re], p = msgPlain[re];
  if(o && p === undefined && msgMine(g, hid).some(([k]) => k === re)) msgLoad(g, re, o);
  const who = o ? (o.from === myUid() ? 'Du' : o.name || 'Deltagare') : '';
  const text = p && p.text != null ? p.text.slice(0, 120) + (p.text.length > 120 ? '…' : '') : '';
  if(!o || !text) return `<div class="msg-q muted">Svar på ett meddelande${o ? '' : ' som inte finns kvar'}</div>`;
  return `<button class="msg-q" type="button" data-j="msg-goto" data-g="${esc(g.id)}" data-m="${esc(re)}"><b>${esc(who)}</b>${esc(text)}</button>`;
}
// Markeringen ligger kvar även om chatten ritas om medan den visas
const msgFlash = {mid:null, until:0};
function msgGoto(mid){
  const el = document.getElementById('msg-' + mid); if(!el) return;
  msgFlash.mid = mid; msgFlash.until = Date.now() + 1600;
  el.scrollIntoView({block:'center', behavior:'smooth'}); el.classList.add('flash');
  setTimeout(() => { if(msgFlash.mid === mid){ msgFlash.mid = null; const e2 = document.getElementById('msg-' + mid); if(e2) e2.classList.remove('flash'); } }, 1650);
}
function msgLoad(g, mid, m){
  if(msgPlain[mid]) return;
  msgPlain[mid] = null;
  msgDecrypt(g, m).then(r => {
    msgPlain[mid] = r; scheduleRender();
    // Nytt meddelande till mig: säg till, i appen och i telefonen om appen ligger i bakgrunden
    if(r.text != null && m.from !== myUid() && m.t >= msgSeen.start - 5000 && !msgSeen.told[mid]){
      msgSeen.told[mid] = true;
      const title = `Meddelande från ${m.name || 'deltagare'}`, short = r.text.slice(0, 140) + (r.text.length > 140 ? '…' : '');
      if(document.hidden) msgSysNotify(mid, title, short);
      if(chatOpen(g)){ msgMarkRead(g); return; }
      toast(`${title}: ${r.text.slice(0, 80)}${r.text.length > 80 ? '…' : ''}`, 6000);
      try { if(navigator.vibrate) navigator.vibrate([150, 80, 150]); } catch(e){}
      if(!(nav.tab === 'jakt' && nav.team === g.id)){ $('#tab-jakt').classList.add('has-news'); if($('#drawer').hidden) $('#btnMenu').classList.add('has-news'); }
    }
  }).catch(() => { msgPlain[mid] = {err:'Kunde inte låsa upp meddelandet.'}; scheduleRender(); });
}
/* Nya meddelanden: lås upp dem direkt så att man får besked även om Jakt-fliken inte är öppen. */
function msgOnData(g, hid){ for(const [mid, m] of msgMine(g, hid)) if(!(mid in msgPlain)) msgLoad(g, mid, m); }

function openMsgForm(g, hid, to, re){
  const people = msgPeople(g, hid), all = !to, orig = re ? ((g.huntMsg || {})[hid] || {})[re] : null;
  if(!orig) re = null;
  openModal(`<h2>${re ? 'Svara' : 'Nytt meddelande'}</h2><form id="msgForm">
    ${re ? `<div class="lbl" style="margin-top:0">Svarar på</div>${msgQuote(g, hid, re).replace('data-j="msg-goto"', 'disabled')}` : ''}
    ${meshOn() ? `<div class="field" id="msgVia"><span>Skicka via</span><label class="checkline"><input type="radio" name="msgVia" value="net"${meshVia() ? '' : ' checked'}><span><b>Internet</b>, krypterat i Hayabusa Hunting</span></label>
      <label class="checkline"><input type="radio" name="msgVia" value="mesh"${meshVia() ? ' checked' : ''}><span><b>Meshtastic</b>, ${esc(meshChName(meshCfg().ch))}<br><span class="small muted">${mrOn() ? `Går via radion till ${esc(mrToText(mrTo()))}.` : 'Går till alla på kanalen. Meshtastic-appen öppnas med texten, och du trycker Skicka där.'}</span></span></label></div>` : ''}
    <label class="checkline"><input type="checkbox" id="msgAll"${all ? ' checked' : ''}><span><b>Alla i jakten</b> (${people.length})</span></label>
    <div class="field" id="msgPeople"><span>Eller välj mottagare</span>${people.length ? people.map(p => `<label class="checkline"><input type="checkbox" data-to="${esc(p.uid)}"${to === p.uid ? ' checked' : ''}${all ? ' disabled' : ''}><span>${esc(p.name)}</span></label>`).join('') : '<span class="small muted">Ingen annan i jakten har öppnat appen ännu.</span>'}</div>
    <label class="field"><span>Meddelande</span><textarea class="input" id="msgText" maxlength="${MSG_MAX}" rows="3" placeholder="Skriv här"></textarea></label>
    <p class="note" style="margin-top:0" id="msgNote">🔒 Krypterat: bara mottagarna kan läsa meddelandet. Deltagare som inte har öppnat Hayabusa Hunting sedan meddelanden infördes finns inte i listan.</p>
    <div class="actions"><button class="btn primary grow" type="submit" id="msgSend">Skicka</button><button class="btn ghost" type="button" id="msgCancel">Avbryt</button></div></form>`, m => {
    const viaMesh = () => !!m.querySelector('input[name="msgVia"][value="mesh"]:checked');
    // Via Meshtastic går meddelandet till alla på kanalen: mottagarna kan inte väljas och texten är kortare
    const viaSync = () => { const mesh = viaMesh(), all = m.querySelector('#msgAll');
      all.disabled = mesh; $$('[data-to]', m).forEach(c => { c.disabled = mesh || all.checked; });
      m.querySelector('#msgText').maxLength = mesh ? MESH_MAX : MSG_MAX;
      m.querySelector('#msgNote').textContent = mesh ? `Högst ${MESH_MAX} byte: å, ä och ö räknas som två. ${mrOn() ? 'Svar syns i chatten.' : 'Svar läses i Meshtastic-appen.'}` : '🔒 Krypterat: bara mottagarna kan läsa meddelandet. Deltagare som inte har öppnat Hayabusa Hunting sedan meddelanden infördes finns inte i listan.'; };
    $$('input[name="msgVia"]', m).forEach(r => r.addEventListener('change', () => { meshSet({via:viaMesh() ? 'mesh' : 'net'}); viaSync(); }));
    viaSync();
    m.querySelector('#msgAll').addEventListener('change', e => $$('[data-to]', m).forEach(c => { c.disabled = e.target.checked; }));
    m.querySelector('#msgCancel').addEventListener('click', closeModal);
    m.querySelector('#msgForm').addEventListener('submit', async e => {
      e.preventDefault();
      const text = m.querySelector('#msgText').value.trim().slice(0, MSG_MAX); if(!text){ toast('Skriv ett meddelande.'); return; }
      if(viaMesh()){ if(meshSendText(text)){ closeModal(); scheduleRender(); } return; }
      const toAll = m.querySelector('#msgAll').checked, chosen = toAll ? people : people.filter(p => m.querySelector(`[data-to="${CSS.escape(p.uid)}"]`).checked);
      if(!chosen.length){ toast('Välj minst en mottagare.'); return; }
      const btn = m.querySelector('#msgSend'); btn.disabled = true;
      try {
        const r = await msgSend(g, hid, text, chosen, toAll, re);
        closeModal();
        if(r === 'queued') toast('Ingen täckning: meddelandet skickas när täckningen kommer tillbaka. Håll appen öppen.', 6000);
        else toast(toAll ? 'Meddelandet är skickat till alla i jakten.' : `Meddelandet är skickat till ${chosen.map(p => p.name).join(', ')}.`);
      } catch(err){ btn.disabled = false; toast('Kunde inte skicka meddelandet. Kontrollera nätverket.', 5000); }
    });
  });
}
async function msgSend(g, hid, text, people, toAll, re){
  const me = await myMsgKey(), t = Date.now(), from = myUid();
  const recips = people.flatMap(p => p.devices).concat(myDevices(g));
  if(!recips.some(r => r.id === from + '~' + me.did)) recips.push({id:from + '~' + me.did, k:me.pubB64});
  const enc = await msgEncrypt(text, recips, from, t);
  const msg = Object.assign({from, name:myName(), t}, enc);
  if(toAll) msg.all = true; else { msg.to = {}; for(const p of people) msg.to[p.uid] = true; }
  if(re) msg.re = re;
  const mid = 'm' + uid().replace(/[^a-z0-9]/gi, '');
  msgPlain[mid] = {text};
  const sent = fb.db.ref(`groups/${g.id}/huntMsg/${hid}/${mid}`).set(msg);
  // Utan täckning lägger Firebase meddelandet i kö och skickar det när täckningen kommer tillbaka (så länge appen är öppen)
  if(!navigator.onLine){ sent.catch(() => toast('Ett meddelande kunde inte skickas.', 5000)); return 'queued'; }
  await sent;
}
$('#tab-jakt').addEventListener('click', () => $('#tab-jakt').classList.remove('has-news'));
$('#drTeams').addEventListener('click', () => $('#tab-jakt').classList.remove('has-news'));
