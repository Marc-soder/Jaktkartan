/* ---------- Meshtastic-radion direkt i Hayabusa Hunting ----------
   I Android-appen (och i Chrome med Web Bluetooth) ansluter Hayabusa Hunting själv till Meshtastic-radion över Bluetooth,
   på samma sätt som Meshtastic-appen gör. Då skickas och läses meddelandena här, utan att byta app:
   - till alla på en kanal i radion, eller till enskilda radioenheter (direktmeddelanden, som radion krypterar),
   - med kvitto: radion säger till när meddelandet är levererat (direkt) eller har hörts av en annan radio (kanal).
   Meddelandena går bara via radion. De sparas på den här enheten (localStorage jk.meshMsgs), aldrig i molnet,
   och syns i chatten med en egen färg. En radio kan bara vara ansluten till en app i taget: när Hayabusa Hunting är
   ansluten tappar Meshtastic-appen anslutningen, och tvärtom.
   Utan ansluten radio (till exempel på iPhone, där Bluetooth inte finns för webbsidor) fungerar det som förut:
   Meshtastic-appen öppnas med texten ifylld (se mesh.js).

   Protokollet (Meshtastics Bluetooth-gränssnitt, protobufs från github.com/meshtastic/protobufs):
   - tjänsten MR_SVC har tre egenskaper: ToRadio (skriv), FromRadio (läs tills den är tom), FromNum (avisering när
     det finns något att läsa). Varje skrivning och läsning är ett helt protobuf-meddelande, utan ram.
   - Vid anslutning skickas ToRadio.want_config_id. Radion svarar med my_info (mitt nodnummer), node_info (kända
     radioenheter), channel (kanaler) och config_complete_id. Sedan kommer paket (MeshPacket) när något tas emot.
   - En text är en MeshPacket med Data.portnum = TEXT_MESSAGE_APP (1). Kvittot är ett paket med ROUTING_APP (5)
   - och Data.request_id = textens id. Routing.error_reason 0 betyder levererat. */
const MR_SVC = '6ba1b218-15a8-461f-9fa8-5dcae273eafd', MR_TO = 'f75c76d2-129e-4dad-a1dd-7866124401e7',
  MR_FROM = '2c55e69e-4993-11ed-b878-0242ac120002', MR_NUM = 'ed9da18c-a800-4f66-a670-aa7547e34453';
const MR_ALL = 0xffffffff, PORT_TEXT = 1, PORT_POSITION = 3, PORT_NODEINFO = 4, PORT_ROUTING = 5;
const MR_KEEP = 300, MR_ACK_MS = 90000, MR_HB_MS = 240000;
const MR = {st:'off', err:'', tr:null, dev:null, me:0, nodes:{}, chans:{}, cfg:0, reading:false, again:false, retry:null, tries:0, hb:null, msgs:null, user:false};

/* ---------- Protobuf: bara det som behövs ---------- */
function pbVar(n){ const out = []; n = Math.floor(n); while(n > 127){ out.push((n % 128) | 128); n = Math.floor(n / 128); } out.push(n); return out; }
/* fields: [[nummer, typ, värde]] med typ 'v' (heltal), 'f' (fixed32), 's' (text), 'b' (bytes eller ett kodat meddelande) */
function pbEnc(fields){
  const out = [];
  for(const [no, t, v] of fields){
    if(v == null || v === false) continue;
    if(t === 'v'){ out.push(...pbVar(no * 8), ...pbVar(v === true ? 1 : v)); }
    else if(t === 'f'){ const x = v >>> 0; out.push(...pbVar(no * 8 + 5), x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255); }
    else { const b = t === 's' ? new TextEncoder().encode(v) : v; out.push(...pbVar(no * 8 + 2), ...pbVar(b.length)); for(const x of b) out.push(x); }
  }
  return new Uint8Array(out);
}
/* Ger {nummer: [värden]}: heltal och fixed32 som tal, längdfält som Uint8Array. Kastar fel på trasiga data. */
function pbDec(u8){
  const f = {}; let i = 0;
  const vr = () => { let x = 0, m = 1, b; do { if(i >= u8.length) throw new Error('pb'); b = u8[i++]; x += (b & 127) * m; m *= 128; } while(b & 128); return x; };
  while(i < u8.length){
    const key = vr(), no = Math.floor(key / 8), w = key % 8; let v;
    if(w === 0) v = vr();
    else if(w === 5){ if(i + 4 > u8.length) throw new Error('pb'); v = (u8[i] | (u8[i + 1] << 8) | (u8[i + 2] << 16) | (u8[i + 3] << 24)) >>> 0; i += 4; }
    else if(w === 1){ if(i + 8 > u8.length) throw new Error('pb'); v = null; i += 8; }
    else if(w === 2){ const n = vr(); if(i + n > u8.length) throw new Error('pb'); v = u8.subarray(i, i + n); i += n; }
    else throw new Error('pb');
    (f[no] = f[no] || []).push(v);
  }
  return f;
}
const pb1 = (f, no, d) => f[no] ? f[no][0] : d;
const pbStr = b => b ? new TextDecoder().decode(b) : '';
const mrHex = u8 => Array.from(u8, b => b.toString(16).padStart(2, '0')).join('');
const mrUnhex = s => { s = String(s || '').replace(/[^0-9a-f]/gi, ''); const u = new Uint8Array(s.length >> 1); for(let i = 0; i < u.length; i++) u[i] = parseInt(s.substr(i * 2, 2), 16); return u; };
const mrRand = () => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] || 1; };

/* ToRadio */
const mrWantConfig = id => pbEnc([[3, 'v', id]]);
const mrHeartbeat = () => pbEnc([[7, 'b', new Uint8Array(0)]]);
function mrTextPacket(to, ch, text, id){
  const data = pbEnc([[1, 'v', PORT_TEXT], [2, 's', text]]);
  // Som Meshtastics egen webbklient: avsändare, mottagare, kanal, id och begäran om kvitto. Antalet hopp sätter radion.
  return pbEnc([[1, 'b', pbEnc([[1, 'f', MR.me || null], [2, 'f', to], [3, 'v', ch || 0], [4, 'b', data], [6, 'f', id], [10, 'v', true]])]]);
}

/* ---------- Bluetooth: i appen (insticksprogrammet BluetoothLe) eller i webbläsaren (Web Bluetooth) ---------- */
const mrCanBt = () => (typeof NAT !== 'undefined' && NAT.has('BluetoothLe')) || !!(navigator.bluetooth && navigator.bluetooth.requestDevice) || !!window.__meshBt;
function mrTransport(){
  if(window.__meshBt) return window.__meshBt();   // testerna
  if(typeof NAT !== 'undefined' && NAT.has('BluetoothLe')) return mrNative();
  return mrWeb();
}
function mrNative(){
  let id = null, lis = [], dead = false;
  const ch = c => ({deviceId:id, service:MR_SVC, characteristic:c});
  const init = () => NAT.call('BluetoothLe', 'initialize', {androidNeverForLocation:true});
  return {
    async pick(){ await init(); const d = await NAT.call('BluetoothLe', 'requestDevice', {services:[MR_SVC]}); return {id:d.deviceId, name:d.name || ''}; },
    async open(dev, onNum, onLost){
      id = dev.id; await init();
      lis.push(['disconnected|' + id, NAT.listen('BluetoothLe', 'addListener', {eventName:'disconnected|' + id}, () => { if(!dead) onLost(); })]);
      await NAT.call('BluetoothLe', 'connect', {deviceId:id, timeout:15000});
      const ev = `notification|${id}|${MR_SVC}|${MR_NUM}`;
      lis.push([ev, NAT.listen('BluetoothLe', 'addListener', {eventName:ev}, () => { if(!dead) onNum(); })]);
      await NAT.call('BluetoothLe', 'startNotifications', ch(MR_NUM));
    },
    write: u8 => NAT.call('BluetoothLe', 'write', Object.assign(ch(MR_TO), {value:mrHex(u8)})),
    read: () => NAT.call('BluetoothLe', 'read', ch(MR_FROM)).then(r => mrUnhex(r && r.value)),
    close(){
      dead = true;
      for(const [ev, cid] of lis) if(cid) NAT.call('BluetoothLe', 'removeListener', {callbackId:cid, eventName:ev}).catch(() => {});
      lis = [];
      if(id) NAT.call('BluetoothLe', 'disconnect', {deviceId:id}).catch(() => {});
    }
  };
}
function mrWeb(){
  let dev = null, to = null, from = null, num = null, dead = false, onN = null, onL = null;
  return {
    async pick(){ dev = await navigator.bluetooth.requestDevice({filters:[{services:[MR_SVC]}]}); return {id:dev.id, name:dev.name || ''}; },
    async open(d, onNum, onLost){
      if(!dev || dev.id !== d.id){
        const all = navigator.bluetooth.getDevices ? await navigator.bluetooth.getDevices() : [];
        dev = all.find(x => x.id === d.id); if(!dev) throw new Error('Radion behöver väljas igen.');
      }
      onL = () => { if(!dead) onLost(); }; dev.addEventListener('gattserverdisconnected', onL);
      const s = await (await dev.gatt.connect()).getPrimaryService(MR_SVC);
      to = await s.getCharacteristic(MR_TO); from = await s.getCharacteristic(MR_FROM); num = await s.getCharacteristic(MR_NUM);
      onN = () => { if(!dead) onNum(); };
      await num.startNotifications(); num.addEventListener('characteristicvaluechanged', onN);
    },
    write: u8 => to.writeValue(u8),
    read: () => from.readValue().then(v => new Uint8Array(v.buffer, v.byteOffset, v.byteLength)),
    close(){ dead = true; try { if(num) num.removeEventListener('characteristicvaluechanged', onN); if(dev){ dev.removeEventListener('gattserverdisconnected', onL); if(dev.gatt.connected) dev.gatt.disconnect(); } } catch(e){} }
  };
}

/* ---------- Anslutningen ----------
   Radion man valt sparas på enheten (state.settings.mesh.dev = {id, name}). I appen ansluter Hayabusa Hunting till den igen
   när appen startar och när anslutningen bryts (efter 5, 15, 30 och sedan var 60:e sekund), tills man kopplar från. */
const mrDev = () => meshCfg().dev || null;
const mrOn = () => MR.st === 'on';
function mrStatusText(){
  const d = mrDev();
  if(MR.st === 'on') return `Ansluten till ${d && d.name ? d.name : 'radion'}${MR.me ? ` (${mrNodeName(MR.me)})` : ''}.`;
  if(MR.st === 'connecting') return `Ansluter till ${d && d.name ? d.name : 'radion'} …`;
  if(MR.st === 'config') return 'Hämtar kanaler och radioenheter från radion …';
  if(d) return `Inte ansluten till ${d.name || 'radion'}${MR.err ? ': ' + MR.err : ''}.${MR.retry ? ' Försöker igen strax.' : ''}`;
  return 'Ingen radio är vald.';
}
async function mrPick(){
  if(!mrCanBt()){ toast('Bluetooth finns inte här. Använd Android-appen eller Chrome på Android.', 6000); return; }
  try {
    const tr = mrTransport(), dev = await tr.pick();
    meshSet({dev}); mrConnect(tr);
  } catch(e){ if(!/cancel|avbr|No device/i.test(String(e && e.message || e))) toast('Kunde inte välja radion: ' + (e && e.message || e), 6000); }
}
async function mrConnect(tr){
  const dev = mrDev(); if(!dev) return;
  mrClose(true);
  MR.tr = tr || mrTransport(); MR.st = 'connecting'; MR.err = ''; mrPaint();
  const me = MR.tr;
  try {
    await me.open(dev, () => mrDrain(), () => mrLost('anslutningen bröts'));
    if(MR.tr !== me) return;
    MR.st = 'config'; MR.cfg = mrRand(); MR.nodes = {}; MR.chans = {}; mrPaint();
    await mrWrite(mrWantConfig(MR.cfg));
    clearInterval(MR.hb); MR.hb = setInterval(() => { if(mrOn()) mrWrite(mrHeartbeat()).catch(() => {}); }, MR_HB_MS);
  } catch(e){ if(MR.tr === me) mrLost(String(e && e.message || e).slice(0, 80)); }
}
function mrLost(why){
  const was = MR.st;
  mrClose(true); MR.err = why || ''; MR.st = 'off';
  if(was === 'on') toast('Anslutningen till Meshtastic-radion bröts. Hayabusa Hunting försöker ansluta igen.', 6000);
  // Återanslut av sig själv bara i appen. I webbläsaren måste man trycka Anslut (Web Bluetooth kräver ett tryck).
  if(mrDev() && meshOn() && typeof NAT !== 'undefined' && NAT.has('BluetoothLe')){
    const wait = [5, 15, 30][MR.tries] || 60; MR.tries++;
    MR.retry = setTimeout(() => { MR.retry = null; mrConnect(); }, wait * 1000);
  }
  mrPaint();
}
function mrClose(keepDev){
  clearTimeout(MR.retry); MR.retry = null; clearInterval(MR.hb); MR.hb = null;
  if(MR.tr){ try { MR.tr.close(); } catch(e){} MR.tr = null; }
  MR.st = 'off'; MR.reading = false;
  if(!keepDev){ MR.tries = 0; meshSet({dev:null}); }
}
function mrForget(){ mrClose(false); MR.err = ''; mrPaint(); toast('Radion är frånkopplad. Meshtastic-appen kan ansluta till den igen.', 5000); }
function mrWrite(u8){ if(!MR.tr) return Promise.reject(new Error('Ingen radio')); return MR.tr.write(u8).then(() => { mrDrain(); }); }
/* Läser FromRadio tills radion inte har mer. En avisering under läsningen ger ett varv till. */
async function mrDrain(){
  if(!MR.tr) return;
  if(MR.reading){ MR.again = true; return; }
  MR.reading = true; const tr = MR.tr;
  try {
    do {
      MR.again = false;
      for(let n = 0; n < 1000 && MR.tr === tr; n++){ const b = await tr.read(); if(!b || !b.length) break; try { mrFrom(b); } catch(e){} }
    } while(MR.again && MR.tr === tr);
  } catch(e){ if(MR.tr === tr) mrLost('kunde inte läsa från radion'); }
  finally { if(MR.tr === tr) MR.reading = false; }
}

/* ---------- Det radion skickar (FromRadio) ---------- */
function mrFrom(u8){
  diagHit('Meshtastic-paket');
  const f = pbDec(u8);
  if(f[3]){ const mi = pbDec(f[3][0]); MR.me = pb1(mi, 1, 0) >>> 0; }
  if(f[4]) mrNodeInfo(pbDec(f[4][0]));
  if(f[10]){ const c = pbDec(f[10][0]), s = c[2] ? pbDec(c[2][0]) : {}, idx = pb1(c, 1, 0), role = pb1(c, 3, 0);
    if(role) MR.chans[idx] = {name:pbStr(pb1(s, 3)), role}; else delete MR.chans[idx]; }
  if(f[7] && pb1(f, 7) === MR.cfg){
    MR.st = 'on'; MR.tries = 0; MR.err = '';
    toast(`Meshtastic-radion är ansluten${mrDev() && mrDev().name ? ': ' + mrDev().name : ''}.`, 4000);
    if(!MR.chans[meshCfg().ch] && Object.keys(MR.chans).length) meshSet({ch:+Object.keys(MR.chans)[0]});
    mrPaint();
  }
  if(f[2]) mrPacket(pbDec(f[2][0]));
}
function mrNodeInfo(n){
  const num = pb1(n, 1, 0) >>> 0; if(!num) return;
  const u = n[2] ? pbDec(n[2][0]) : {}, old = MR.nodes[num] || {};
  const heard = (pb1(n, 5, 0) || 0) * 1000 || old.heard || 0, pos = n[3] ? mrPosOf(pbDec(n[3][0]), heard) : null;
  MR.nodes[num] = {num, id:pbStr(pb1(u, 1)) || old.id || '', long:pbStr(pb1(u, 2)) || old.long || '', short:pbStr(pb1(u, 3)) || old.short || '',
    heard, ch:pb1(n, 7, 0), pos:pos || old.pos || null};
}
/* Position (protobuf) till {lat, lng, t, acc}. latitude_i och longitude_i är grader gånger 10^7 (sfixed32).
   precision_bits under 32 betyder att kanalen avrundar positionen: 13 bitar är ungefär ±2,9 km, 16 bitar ±360 m. */
function mrPosOf(p, t){
  const la = pb1(p, 1), lo = pb1(p, 2); if(la == null || lo == null) return null;
  const lat = (la | 0) / 1e7, lng = (lo | 0) / 1e7;
  if((!lat && !lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const pt = (pb1(p, 4, 0) || 0) * 1000, bits = pb1(p, 23, 0);
  return {lat, lng, t:Math.min(pt && Math.abs(pt - Date.now()) < 7 * 864e5 ? pt : t || Date.now(), Date.now()), acc:bits > 0 && bits < 32 ? Math.round(23300 * Math.pow(2, 10 - bits)) : 0};
}
function mrPacket(p){
  const from = pb1(p, 1, 0) >>> 0, to = pb1(p, 2, 0) >>> 0, ch = pb1(p, 3, 0), id = pb1(p, 6, 0) >>> 0;
  if(!p[4]) return;   // krypterat för någon annan: radion kunde inte läsa det
  const d = pbDec(p[4][0]), port = pb1(d, 1, 0), pay = pb1(d, 2) || new Uint8Array(0);
  if(from && MR.nodes[from]) MR.nodes[from].heard = Date.now();
  if(port === PORT_ROUTING){ mrAck(pb1(d, 6, 0) >>> 0, pb1(pbDec(pay), 3, 0), from); return; }
  if(port === PORT_POSITION && from && from !== MR.me){
    const ps = mrPosOf(pbDec(pay), Date.now()); if(!ps) return;
    ps.t = Date.now();   // tiden i paketet kommer från avsändarens klocka. Det som räknas är när den hördes.
    (MR.nodes[from] = MR.nodes[from] || {num:from, id:'', long:'', short:'', heard:Date.now(), ch}).pos = ps;
    mrMapRender(); return;
  }
  if(port === PORT_NODEINFO && from){ const u = pbDec(pay); mrNodeInfo({1:[from], 2:[pbEnc([[1, 's', pbStr(pb1(u, 1))], [2, 's', pbStr(pb1(u, 2))], [3, 's', pbStr(pb1(u, 3))]])]}); MR.nodes[from].heard = Date.now(); return; }
  if(port !== PORT_TEXT || !from || from === MR.me) return;
  if(to !== MR_ALL && to !== MR.me) return;
  const k = from + '-' + id, list = mrMsgs(); if(list.some(m => m.k === k)) return;
  // t: när radion tog emot det (radion sparar meddelanden medan telefonen inte är ansluten), got: när det kom hit
  const t0 = (pb1(p, 7, 0) || 0) * 1000, m = {k, t:t0 && Math.abs(t0 - Date.now()) < 864e5 ? Math.min(t0, Date.now()) : Date.now(), got:Date.now(), from, name:mrNodeName(from), dm:to !== MR_ALL, ch, text:pbStr(pay).slice(0, 500)};
  list.push(m); mrSave();
  mrIncoming(m);
}
/* Kvitto från radion: error 0 = levererat (direkt) eller hört av en annan radio (kanal). Annat är ett fel.
   Ett direktmeddelande är levererat först när kvittot kommer från mottagaren. Kommer det från en annan radio har det
   bara skickats vidare (som i Meshtastic-appen). */
const MR_ERR = {1:'ingen väg dit', 2:'nekades', 3:'ingen svarade', 4:'radion kan inte sända', 5:'ingen svarade', 6:'kanalen finns inte', 7:'för långt', 8:'inget svar', 9:'radion får inte sända mer just nu', 34:'krypteringen misslyckades', 35:'mottagarens nyckel saknas', 38:'för många meddelanden'};
function mrAck(reqId, err, from){
  if(!reqId) return;
  const m = mrMsgs().find(x => x.mine && x.ids && Object.values(x.ids).includes(reqId)); if(!m) return;
  const dest = Object.keys(m.ids).find(k => m.ids[k] === reqId);
  if(err){ if(m.st[dest] === 'ok') return; m.st[dest] = 'fail'; m.why = MR_ERR[err] || 'fel ' + err; }
  else if(m.to === 'all' || from === +dest) m.st[dest] = 'ok';
  else if(m.st[dest] !== 'ok') m.st[dest] = 'relay';
  mrSave(); mrPaint();
}

/* ---------- Meddelanden på enheten ---------- */
function mrMsgs(){
  if(!MR.msgs){ let v = []; try { v = JSON.parse(lsGet('jk.meshMsgs') || '[]'); } catch(e){} MR.msgs = Array.isArray(v) ? v : []; }
  return MR.msgs;
}
function mrSave(){ const l = mrMsgs(); if(l.length > MR_KEEP) l.splice(0, l.length - MR_KEEP); lsSet('jk.meshMsgs', JSON.stringify(l)); }
const mrHexId = n => '!' + (n >>> 0).toString(16).padStart(8, '0');
function mrNodeName(num){ const n = MR.nodes[num]; return n ? (n.long || n.short || n.id || mrHexId(num)) : mrHexId(num); }
const mrNodeShort = num => { const n = MR.nodes[num]; return n && n.short ? n.short : mrNodeName(num); };
const mrChName = ch => { const c = MR.chans[ch]; return c && c.name ? `kanal ${ch}, ${c.name}` : meshChName(ch); };
/* Radioenheter att skriva till: de radion känner till, senast hörda först (inte min egen). */
const mrNodeList = () => Object.values(MR.nodes).filter(n => n.num !== MR.me).sort((a, b) => (b.heard || 0) - (a.heard || 0) || mrNodeName(a.num).localeCompare(mrNodeName(b.num), 'sv'));
/* Mottagare: {ch} = alla på kanalen, eller {nodes:[nummer]} = enskilda radioenheter. Sparas bara i minnet. */
MESH.to = null;
const mrTo = () => MESH.to && MESH.to.nodes && MESH.to.nodes.length ? MESH.to : {ch:+meshCfg().ch || 0};
const mrToText = to => to.nodes ? to.nodes.map(mrNodeShort).join(', ') : 'alla på ' + mrChName(to.ch);

/* Skickar en text via radion till de valda mottagarna: ett direktmeddelande per radioenhet, eller ett till kanalen.
   Svarar direkt (true eller false). Själva skrivningarna till radion sker efteråt, och statusen syns på meddelandet. */
function mrSend(text, to){
  if(!mrOn()) return false;
  to = to || mrTo();
  const n = utf8Len(text);
  if(n > MESH_MAX){ toast(`För långt för Meshtastic: högst ${MESH_MAX} byte, texten är ${n}. Å, ä, ö räknas som två. Korta texten.`, 7000); return false; }
  const dests = to.nodes ? to.nodes.slice() : [MR_ALL], ch = to.nodes ? 0 : +to.ch || 0;
  const m = {k:'me-' + mrRand(), t:Date.now(), mine:true, to:to.nodes ? to.nodes.slice() : 'all', ch, text, ids:{}, st:{}};
  for(const d of dests){ m.ids[d] = mrRand(); m.st[d] = 'wait'; }
  mrMsgs().push(m); mrSave();
  (async () => {
    try {
      for(const d of dests) await mrWrite(mrTextPacket(d, d === MR_ALL ? ch : ((MR.nodes[d] || {}).ch || 0), text, m.ids[d]));
    } catch(e){ for(const d of dests) if(m.st[d] === 'wait') m.st[d] = 'fail'; m.why = 'radion tog inte emot det'; mrSave(); mrPaint(); }
  })();
  // Kommer inget kvitto inom en och en halv minut visas det på meddelandet
  setTimeout(() => { let c = false; for(const d of dests) if(m.st[d] === 'wait'){ m.st[d] = 'none'; c = true; } if(c){ mrSave(); mrPaint(); } }, MR_ACK_MS);
  chatStick = 'send'; mrPaint();
  return true;
}
function mrStatusOf(m){
  const v = Object.values(m.st || {});
  if(!v.length) return '';
  if(v.some(s => s === 'wait')) return '<span class="mesh-st wait">skickas …</span>';
  if(v.every(s => s === 'ok')) return `<span class="mesh-st ok">✓ ${m.to === 'all' ? 'hörd av en annan radio' : 'levererat'}</span>`;
  if(v.some(s => s === 'fail')) return m.to === 'all' ? '<span class="mesh-st fail">ingen annan radio bekräftade det</span>' : `<span class="mesh-st fail">inte levererat${m.why ? ': ' + esc(m.why) : ''}</span>`;
  if(v.some(s => s === 'relay')) return '<span class="mesh-st none">skickat vidare av en annan radio, mottagaren har inte bekräftat</span>';
  return `<span class="mesh-st none">${m.to === 'all' ? 'skickat, inget kvitto' : 'inget kvitto'}</span>`;
}

/* ---------- Olästa och aviseringar ---------- */
const mrReadT = () => +(lsGet('jk.meshRead') || 0);
const mrUnread = () => meshOn() ? mrMsgs().filter(m => !m.mine && (m.got || m.t) > mrReadT()).length : 0;
function mrMarkRead(){ if(!mrUnread()) return false; lsSet('jk.meshRead', String(Date.now())); return true; }
function mrIncoming(m){
  const who = m.name + (m.dm ? ' (direkt till dig)' : '');
  const open = document.getElementById('meshBox') || (typeof cloud !== 'undefined' && nav.team && cloud.groups[nav.team] && chatOpen(cloud.groups[nav.team]));
  if(document.hidden){ if(typeof natNotify === 'function') natNotify('mesh-' + m.k, 'Meshtastic: ' + who, m.text, 'msg'); }
  else if(!open) toast(`Meshtastic, ${who}: ${m.text}`, 6000);
  mrPaint();
}

/* Ritar om det som visar radion: Mitt konto, chatten, rutan Meshtastic och knappen på kartan. */
function mrPaint(){
  diagHit('Meshtastic ritar om');
  scheduleRender();   // ritar om panelen och behåller det man skriver i chatten
  mrMapRender();
  meshBoxRender();
  meshRender();
}
/* I appen: anslut till den sparade radion när appen startar. */
setTimeout(() => { if(meshOn() && mrDev() && typeof NAT !== 'undefined' && NAT.has('BluetoothLe')) mrConnect(); }, 0);

/* ---------- Meddelandena i chatten och i rutan Meshtastic ----------
   Ett Meshtastic-meddelande har en egen färg (--mesh, blågrön) och en rad som säger att det gick via radion och till vilka.
   Mina egna har en status: skickas, levererat (direkt) eller hört av en annan radio (kanal), inte levererat. */
function mrMsgHtml(m){
  const who = m.mine ? 'Du' : (m.from && MR.nodes[m.from] ? mrNodeName(m.from) : m.name || mrHexId(m.from || 0));
  const to = m.mine ? (m.to === 'all' ? 'alla på ' + mrChName(m.ch) : (m.to || []).map(mrNodeShort).join(', ')) : m.dm ? 'dig (direkt)' : 'alla på ' + mrChName(m.ch);
  return `<div class="msg mesh${m.mine ? ' me' : ''}" data-mk="${esc(m.k)}"><div class="msg-h"><span class="mesh-via">📡 Meshtastic</span> <b>${esc(who)}</b> till ${esc(to)} <span class="muted">· ${esc(fmtClock(m.t))}</span></div>
    <div class="msg-t">${esc(m.text)}</div>${m.mine ? `<div class="mesh-stl">${mrStatusOf(m)}</div>` : ''}</div>`;
}
/* Meddelanden via radion sedan en tidpunkt, som [{t, h}] att blanda med chattens meddelanden. */
function mrChatItems(since){
  if(!meshOn()) return [];
  return mrMsgs().filter(m => m.t >= since).slice(-100).map(m => ({t:m.t, h:mrMsgHtml(m)}));
}
/* Raden ovanför skrivfältet när man skickar via Meshtastic: mottagare, eller en knapp för att ansluta radion. */
function mrBarHtml(){
  if(mrOn()) return `<div class="mesh-line"><span>📡 Via radion till</span> <button class="linkbtn" type="button" data-j="mesh-to">${esc(mrToText(mrTo()))}</button></div>`;
  const busy = MR.st === 'connecting' || MR.st === 'config';
  if(busy) return `<div class="mesh-line muted">📡 ${esc(mrStatusText())}</div>`;
  if(mrCanBt()) return `<div class="mesh-line"><span class="muted">Radion är inte ansluten: Meshtastic-appen öppnas.</span> <button class="linkbtn" type="button" data-j="mesh-conn">Anslut radion</button></div>`;
  return '';
}
function mrConnTap(){ if(mrDev() && (typeof NAT !== 'undefined' && NAT.has('BluetoothLe') || window.__meshBt || (navigator.bluetooth && navigator.bluetooth.getDevices))) mrConnect(); else mrPick(); }

/* Val av mottagare: alla på en kanal, eller enskilda radioenheter som radion känner till. */
function mrToFormHtml(){
  const to = mrTo(), chans = Object.entries(MR.chans), nodes = mrNodeList(), all = !to.nodes;
  return `<label class="checkline"><input type="checkbox" id="mrAll"${all ? ' checked' : ''}><span><b>Alla på kanalen</b></span></label>
    ${chans.length > 1 ? `<label class="field"><span>Kanal</span><select class="input" id="mrCh">${chans.map(([i]) => `<option value="${i}"${+i === +(to.ch != null ? to.ch : meshCfg().ch) ? ' selected' : ''}>${esc(mrChName(+i))}</option>`).join('')}</select></label>` : ''}
    <div class="field"><span>Eller välj radioenheter (direktmeddelande)</span>${nodes.length ? `<div class="mesh-nodes">${nodes.map(n => `<label class="checkline"><input type="checkbox" data-node="${n.num}"${!all && to.nodes.includes(n.num) ? ' checked' : ''}${all ? ' disabled' : ''}><span><b>${esc(mrNodeName(n.num))}</b>${n.short ? ` <span class="muted">${esc(n.short)}</span>` : ''}<br><span class="small muted">${n.heard ? 'Hörd ' + esc(ago(n.heard)) : 'Inte hörd ännu'}</span></span></label>`).join('')}</div>` : '<span class="small muted">Radion känner inte till några andra radioenheter ännu.</span>'}</div>`;
}
function mrToFormWire(root){
  const all = root.querySelector('#mrAll');
  all.addEventListener('change', () => root.querySelectorAll('[data-node]').forEach(c => { c.disabled = all.checked; }));
}
/* Läser valet. Svarar false om inga radioenheter är valda. */
function mrToFormRead(root){
  const all = root.querySelector('#mrAll').checked, sel = root.querySelector('#mrCh');
  if(all){ const ch = sel ? +sel.value : +meshCfg().ch || 0; MESH.to = null; if(ch !== +meshCfg().ch) meshSet({ch}); return true; }
  const nodes = Array.from(root.querySelectorAll('[data-node]:checked'), c => +c.dataset.node);
  if(!nodes.length){ toast('Välj minst en radioenhet, eller Alla på kanalen.'); return false; }
  MESH.to = {nodes}; return true;
}
function openMeshTo(){
  openModal(`<h2>Skicka via radion till</h2><div id="mrToBox">${mrToFormHtml()}</div>
    <p class="note" style="margin-top:0">Ett direktmeddelande krypteras för mottagarens radio och kvitteras när det har kommit fram. Till kanalen går det till alla radioenheter med samma kanal.</p>
    <div class="actions"><button class="btn primary grow" type="button" id="mrToOk">Klar</button></div>`, m => {
    const box = m.querySelector('#mrToBox'); mrToFormWire(box);
    m.querySelector('#mrToOk').addEventListener('click', () => { if(mrToFormRead(box)){ closeModal(); renderJakt(); } });
  });
}

/* Rutan Meshtastic (knappen på kartan): samtalet via radion, mottagare och skrivfält. Fungerar utan jakt och utan nät. */
function meshBoxListHtml(){
  const l = mrMsgs().slice(-60);
  return l.length ? l.map(mrMsgHtml).join('') : '<p class="note" style="margin:0">Inga meddelanden via radion ännu.</p>';
}
function meshBoxRender(){
  const box = document.getElementById('meshBox'); if(!box) return;
  const st = box.querySelector('#meshSt'), list = box.querySelector('#meshList'), to = box.querySelector('#meshToBtn'), cn = box.querySelector('#meshConn');
  if(st) st.textContent = mrStatusText();
  if(cn) cn.hidden = mrOn() || MR.st === 'connecting' || MR.st === 'config' || !mrCanBt();
  if(to){ to.closest('.mesh-line').hidden = !mrOn(); to.textContent = mrToText(mrTo()); }
  const note = box.querySelector('#meshAppNote'); if(note) note.hidden = mrOn();
  if(list){ const end = list.scrollHeight - list.scrollTop - list.clientHeight < 40; list.innerHTML = meshBoxListHtml(); if(end) list.scrollTop = list.scrollHeight; }
  mrMarkRead();
}

/* Under Mitt konto: radion */
function mrKontoHtml(){
  if(!mrCanBt()) return `<p class="note" style="margin-top:4px">Hayabusa Hunting öppnar Meshtastic-appen med texten ifylld. Tryck Skicka där. Svar läses i Meshtastic-appen. I Android-appen kan Hayabusa Hunting i stället ansluta direkt till radion.</p>`;
  const d = mrDev(), on = mrOn(), busy = MR.st === 'connecting' || MR.st === 'config';
  return `<div class="lbl">Radion</div><p class="small" id="mrKontoSt" style="margin:2px 0 6px">${esc(mrStatusText())}</p>
    <div class="btnrow">${!on && !busy ? `<button class="btn sm primary" type="button" data-mesh="conn">${d ? 'Anslut' : 'Anslut radion'}</button>` : ''}${d ? `<button class="btn sm" type="button" data-mesh="pick">Välj en annan radio</button><button class="btn sm ghost" type="button" data-mesh="off">Koppla från</button>` : ''}</div>
    <p class="note" style="margin-top:4px">Med radion ansluten skickas och läses meddelandena här i Hayabusa Hunting, i chatten och med knappen Meshtastic på kartan. De sparas bara på den här enheten. Radion kan bara vara ansluten till en app i taget: när Hayabusa Hunting är ansluten kopplas Meshtastic-appen bort. Tryck Koppla från för att använda Meshtastic-appen igen. Utan ansluten radio öppnas Meshtastic-appen med texten ifylld.</p>`;
}

/* ---------- Radioenheternas positioner på kartan ----------
   Radioenheter med GPS skickar sin position i nätet av sig själva (POSITION_APP), även de som inte har någon telefon.
   Radion lämnar också de senast kända positionerna när Hayabusa Hunting ansluter. De visas som blågröna markörer med
   kortnamnet, så att de inte blandas ihop med jaktlagets positioner i appen. Positioner äldre än ett dygn visas inte.
   Hörd för mer än 30 minuter sedan: markören bleknar och visar hur gammal den är. Kan stängas av under Mitt konto.
   Precis som jaktlagets positioner syns de bara under en pågående jakt som man deltar i (myLiveHunts i cloud.js).
   Positionerna finns bara i minnet, de sparas inte och skickas aldrig till Firebase. */
const MR_POS_MAX = 864e5, MR_POS_OLD = 30 * 60e3;
var mrLayer = null;   // var: renderPositions kan anropa mrMapRender innan den här filen har körts
const mrMapOn = () => meshOn() && meshCfg().map !== false;
const mrHuntOn = () => typeof cloud !== 'undefined' && Object.values(cloud.groups).some(g => myLiveHunts(g).length > 0);
const mrMapNodes = () => mrMapOn() && mrHuntOn() ? Object.values(MR.nodes).filter(n => n.pos && n.num !== MR.me && Date.now() - n.pos.t < MR_POS_MAX) : [];
const mrAgo = t => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 60 ? m + ' min' : Math.round(m / 60) + ' h'; };
function mrMapRender(){
  if(!mrLayer) return;
  if(noDraw()){ renderDirty = true; return; }
  mrLayer.clearLayers();
  for(const n of mrMapNodes()){
    const old = Date.now() - n.pos.t > MR_POS_OLD, name = mrNodeName(n.num), short = n.short || name.slice(0, 4);
    const m = L.marker([n.pos.lat, n.pos.lng], {icon:L.divIcon({className:'pos-icon mesh-node' + (old ? ' lost' : ''), html:`<span class="pos-dot mesh-dot">${esc(Array.from(short).slice(0, 4).join(''))}</span><span class="pos-name">📡 ${esc(name)}${old ? ` · ${mrAgo(n.pos.t)}` : ''}</span>`, iconSize:[32,32], iconAnchor:[16,16], popupAnchor:[0,-14]}), zIndexOffset:old ? 300 : 450});
    m.bindPopup(() => {
      const el = h(`<div class="pp"><h4>📡 ${esc(name)}${n.short ? ` <span class="muted">${esc(n.short)}</span>` : ''}</h4><div class="pnote">Radioenhet i Meshtastic. Position ${esc(ago(n.pos.t))}${n.pos.acc ? `, ungefärlig (±${esc(fmtDist(n.pos.acc))}): kanalen avrundar positionerna` : ''}.${myPos ? `<br>${fmtDist(distM(myPos, n.pos))} bort` : ''}</div>
        <div class="pbtns"><a class="navbtn" href="${navUrl(n.pos.lat, n.pos.lng)}" target="_blank" rel="noopener">${ICON_NAV}Navigera</a><button class="btn sm" type="button" data-mr-to>Skriv till</button></div></div>`);
      el.querySelector('[data-mr-to]').addEventListener('click', () => { MESH.to = {nodes:[n.num]}; map.closePopup(); openMeshBox(); });
      return el; }, {maxWidth:260});
    m.addTo(mrLayer);
  }
}
mrLayer = L.layerGroup().addTo(map);
setInterval(mrMapRender, 60000);   // markörerna bleknar när positionen blir gammal
