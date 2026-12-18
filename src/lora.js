/* ---------- Hundpejlens LoRa-paket: verifiera, avkryptera, återspelning ----------
   Paketen från halsband och puck kommer till appen krypterade, i ramen LORA från pucken (puck.js) och senare via molnet.
   Paketkontraktet är beslutat i specen och i TODO.md ("Egen hundpejl med LoRa", Paket och kryptering):
   - Header 10 byte, little endian: hunt_id (uint16), pkt_type, byte 3 (bit 0–2 hop_limit, bit 3–6 reserverade, bit 7
     reläflagga), node_id (uint32), seq_num (uint16). Sedan krypterad nyttolast och en tagg på 4 byte.
   - K_enc = HMAC-SHA256(HuntKey, "enc") och K_mac = HMAC-SHA256(HuntKey, "mac"), vardera de första 16 byten.
   - AES-128-CTR med IV = hunt_id (2), pkt_type (1), node_id (4), seq_num (2) i samma byteordning som headern och 7 nollor.
     Räknaren är IV:ns sista 4 byte (Web Crypto length 32).
   - Taggen = de 4 första byten av HMAC-SHA256(K_mac, allt före taggen med byte 3 AND 0x78). Reläer ändrar hop_limit
     och reläflaggan, så de ligger utanför taggen. Därför kastas paket med högre hop_limit än typen tillåter.
   - Fönster mot återspelning: högsta seq_num och en bitmask över de 64 närmast lägre, modulo 65 536.
   - Samlingspaket (0x5): antal (1 byte) och poster om plats (1), seq_num (2) och positionens 10 byte, krypterat som ett
     block med den samlande nodens header. Längden är 15 + 13 × antal.
   Kontrollerat mot kompisens testvektorer (D62, version 1, 17 december 2026) i tests/test7.py. */
const LR = {HDR:10, TAG:4, WIN:64, KEEP_MS:6 * 3600000};
const LRT = {DOG:0x1, HUNTER:0x2, CHAT:0x3, ACK:0x4, COLL:0x5, PLACES:0x6, CMD:0x7, SOS:0x8};
/* Högsta hop_limit per pakettyp (D22, D55). Jägarposition 1 (ägarens beslut 14 och 17 december 2026). */
const LR_HOP_MAX = {0x1:0, 0x2:1, 0x3:4, 0x4:4, 0x5:0, 0x6:4, 0x7:4, 0x8:4};
/* Pakettyper med fast längd (SOS beslutat 17 december 2026, D93). Övriga format är inte låsta än: de verifieras och avkrypteras men tolkas inte. */
const LR_LEN = {0x1:24, 0x2:24, 0x4:24, 0x7:24, 0x8:27};   // SOS: position, plats och SOS-nummer (D93)
const lrU16 = (u, i) => u[i] | u[i + 1] << 8;
const lrU32 = (u, i) => (u[i] | u[i + 1] << 8 | u[i + 2] << 16 | u[i + 3] << 24) >>> 0;
const lrI32 = (u, i) => u[i] | u[i + 1] << 8 | u[i + 2] << 16 | u[i + 3] << 24;

/* Nycklarna härleds en gång per HuntKey. */
const lrKeyCache = new Map();
function lrKeys(raw){
  const id = Array.from(raw, b => b.toString(16).padStart(2, '0')).join('');
  if(!lrKeyCache.has(id)) lrKeyCache.set(id, (async () => {
    const hk = await crypto.subtle.importKey('raw', raw, {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
    const sub = async s => new Uint8Array(await crypto.subtle.sign('HMAC', hk, new TextEncoder().encode(s))).slice(0, 16);
    const kEnc = await sub('enc'), kMac = await sub('mac');
    return {
      enc:await crypto.subtle.importKey('raw', kEnc, 'AES-CTR', false, ['encrypt']),
      mac:await crypto.subtle.importKey('raw', kMac, {name:'HMAC', hash:'SHA-256'}, false, ['sign'])
    };
  })());
  return lrKeyCache.get(id);
}
function lrHead(p){
  if(!p || p.length < LR.HDR + LR.TAG) return null;
  return {hunt:lrU16(p, 0), type:p[2], hop:p[3] & 7, relay:p[3] >> 7, node:lrU32(p, 4), seq:lrU16(p, 8)};
}
const lrIv = p => { const iv = new Uint8Array(16); iv.set(p.slice(0, 3)); iv.set(p.slice(4, 10), 3); return iv; };
async function lrTag(keys, body){
  const b = Uint8Array.from(body); b[3] &= 0x78;
  return new Uint8Array(await crypto.subtle.sign('HMAC', keys.mac, b)).slice(0, LR.TAG);
}
/* Kontrollerar formen utan nyckel: känd typ, rätt längd och tillåtet hop_limit. Ger headern eller null. */
function lrCheck(p){
  const h = lrHead(p); if(!h) return null;
  if(!(h.type in LR_HOP_MAX) || h.hop > LR_HOP_MAX[h.type]) return null;
  if(LR_LEN[h.type] && p.length !== LR_LEN[h.type]) return null;
  if(h.type === LRT.COLL){ const n = p.length - 15; if(n < 13 || n % 13) return null; }
  return h;
}
/* Verifierar taggen och avkrypterar. Ger {h, pt} eller null om paketet inte hör till nyckeln eller är fel. */
async function lrOpen(raw, p){
  const h = lrCheck(p); if(!h) return null;
  const keys = await lrKeys(raw);
  const body = p.slice(0, p.length - LR.TAG), tag = p.slice(p.length - LR.TAG);
  const want = await lrTag(keys, body);
  let diff = 0; for(let i = 0; i < LR.TAG; i++) diff |= want[i] ^ tag[i];
  if(diff) return null;
  const pt = new Uint8Array(await crypto.subtle.encrypt({name:'AES-CTR', counter:lrIv(p), length:32}, keys.enc, body.slice(LR.HDR)));
  if(h.type === LRT.COLL && pt[0] * 13 + 1 !== pt.length) return null;
  return {h, pt};
}
/* Bygger ett paket (för tester och för den kommande bryggan från molnet). hop = hela byte 3. */
async function lrSeal(raw, hunt, type, hop, node, seq, pt){
  const keys = await lrKeys(raw);
  const body = new Uint8Array(LR.HDR + pt.length);
  body[0] = hunt & 255; body[1] = hunt >> 8; body[2] = type; body[3] = hop;
  for(let i = 0; i < 4; i++) body[4 + i] = node >>> (8 * i) & 255;
  body[8] = seq & 255; body[9] = seq >> 8 & 255;
  body.set(new Uint8Array(await crypto.subtle.encrypt({name:'AES-CTR', counter:lrIv(body), length:32}, keys.enc, pt)), LR.HDR);
  const out = new Uint8Array(body.length + LR.TAG); out.set(body); out.set(await lrTag(keys, body), body.length);
  return out;
}
/* Positionens 10 byte. Hund: byte 8 bit 0–5 hastighet, bit 6–7 skall (0 tills vidare). Jägare: bit 6 täckningsbit
   (1 = svag eller ingen täckning), bit 7 "inte till molnet". Byte 9: bit 0–6 batteri, bit 7 GPS-fix. */
function lrPos(u, type){
  if(!u || u.length < 10) return null;
  const o = {lat:lrI32(u, 0) / 1e7, lng:lrI32(u, 4) / 1e7, speed:u[8] & 63, batt:Math.min(100, u[9] & 127), fix:!!(u[9] & 128)};
  if(type === LRT.HUNTER){ o.weak = !!(u[8] & 64); o.noCloud = !!(u[8] & 128); }
  else o.bark = u[8] >> 6;
  if(Math.abs(o.lat) > 90 || Math.abs(o.lng) > 180) return null;
  return o;
}
/* Samlingspaketets poster: [{slot, seq, pos}]. */
function lrColl(pt){
  const out = []; if(!pt || !pt.length || pt[0] * 13 + 1 !== pt.length) return out;
  for(let i = 0; i < pt[0]; i++){
    const o = 1 + 13 * i, pos = lrPos(pt.slice(o + 3, o + 13), LRT.DOG);
    if(pos) out.push({slot:pt[o], seq:lrU16(pt, o + 1), pos});
  }
  return out;
}

/* ---------- Fönster mot återspelning ----------
   Ett fönster per avsändare och pakettyp (IV:n innehåller typen, så en nod kan numrera typerna var för sig). Hundens
   position i ett samlingspaket räknas mot hundens eget fönster, så samma position via två vägar visas bara en gång.
   Samma fönster används för paket från LoRa och från molnet. */
function lrWin(){ return {have:false, high:0, mask:0n}; }
function lrAccept(w, seq){
  seq &= 0xFFFF;
  if(!w.have){ w.have = true; w.high = seq; w.mask = 0n; return true; }
  const d = (seq - w.high) & 0xFFFF;
  if(d >= 1 && d <= 0x7FFF){
    w.mask = d <= LR.WIN ? ((w.mask << BigInt(d)) | (1n << BigInt(d - 1))) & ((1n << 64n) - 1n) : 0n;
    w.high = seq; return true;
  }
  const back = (w.high - seq) & 0xFFFF;
  if(!back || back > LR.WIN) return false;
  const bit = 1n << BigInt(back - 1);
  if(w.mask & bit) return false;
  w.mask |= bit; return true;
}

/* ---------- Mottagna paket ----------
   LRX.wins: fönstren, nyckel 'lag/jakt|typ|nod'. LRX.dogs: senaste position per hund, nyckel 'lag/jakt|nod' (eller
   'lag/jakt|plats N' för poster i samlingspaket tills manifestet med platserna finns, steg 4 i TODO.md).
   Hundarna visas inte på kartan än. Hur det ska se ut bestäms med ägaren först. */
const LRX = {wins:{}, dogs:{}, hunters:{}, n:0, bad:0};
/* Jakter som paketet kan höra till: öppna jakter med samma hunt_id där vi har nyckeln. Taggen avgör vilken. */
function lrHunts(huntId){
  const out = [];
  if(typeof cloud === 'undefined' || typeof hk === 'undefined') return out;
  for(const g of Object.values(cloud.groups || {})) for(const hid of myKeyHunts(g)){
    const h = (g.hunts || {})[hid], c = hk[g.id + '/' + hid];
    if(h && h.n === huntId && c && c.raw) out.push({gid:g.id, hid, raw:c.raw});
  }
  return out;
}
function lrFresh(key, type, node, seq){
  const k = key + '|' + type + '|' + node;
  return lrAccept(LRX.wins[k] || (LRX.wins[k] = lrWin()), seq);
}
function lrDog(key, id, seq, pos, meta){
  const k = key + '|' + id;
  LRX.dogs[k] = Object.assign({id, seq, t:Date.now()}, pos, meta);
}
/* Tar emot ett paket (från pucken: rssi och snr följer med). Ger det som hände: 'dog', 'coll', 'hunter', 'other',
   'replay' eller null om inget nyckel passade. */
async function lrRecv(p, meta){
  lrPrune();
  const h = lrCheck(p); if(!h) { LRX.bad++; return null; }
  for(const c of lrHunts(h.hunt)){
    const r = await lrOpen(c.raw, p); if(!r) continue;
    const key = c.gid + '/' + c.hid, m = Object.assign({relay:h.relay, hop:h.hop}, meta || {});
    if(!lrFresh(key, h.type, h.node, h.seq)) return 'replay';
    LRX.n++;
    if(h.type === LRT.DOG){ const pos = lrPos(r.pt, LRT.DOG); if(pos) lrDog(key, h.node, h.seq, pos, m); return 'dog'; }
    if(h.type === LRT.COLL){
      for(const e of lrColl(r.pt)) if(lrFresh(key, LRT.DOG, 'plats ' + e.slot, e.seq)) lrDog(key, 'plats ' + e.slot, e.seq, e.pos, Object.assign({}, m, {via:h.node}));
      return 'coll';
    }
    if(h.type === LRT.HUNTER){ const pos = lrPos(r.pt, LRT.HUNTER); if(pos) LRX.hunters[key + '|' + h.node] = Object.assign({id:h.node, seq:h.seq, t:Date.now()}, pos, m); return 'hunter'; }
    return 'other';
  }
  LRX.bad++; return null;
}
/* Glömmer det som hör till jakter som inte längre är öppna, och hundar som varit tysta länge. */
function lrPrune(){
  const now = Date.now();
  for(const k of Object.keys(LRX.dogs)) if(now - LRX.dogs[k].t > LR.KEEP_MS) delete LRX.dogs[k];
  for(const k of Object.keys(LRX.hunters)) if(now - LRX.hunters[k].t > LR.KEEP_MS) delete LRX.hunters[k];
}
