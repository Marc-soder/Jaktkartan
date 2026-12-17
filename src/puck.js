/* ---------- Puck för hundpejlen (Bluetooth) ----------
   Pucken är Hayabusa Huntings egen LoRa-radio för hundpejlen. Telefonen pratar med den över Bluetooth (BLE), i appen med
   insticksprogrammet BluetoothLe och i Chrome med Web Bluetooth. Gränssnittet är beslutat i specen ("Hundpejl: rättningar
   av specen", avsnittet Bluetooth-gränssnitt mellan app och puck, och D26, D44, D45 i TODO.md):
   - En egen tjänst med tre fält: RX (appen skriver), TX (pucken aviserar) och INFO (appen läser).
   - Alla fält kräver krypterad länk med parkoppling och 6-siffrig PIN (LE Secure Connections). Systemet frågar efter
     PIN:en första gången. Jaktens nyckel skickas bara över den krypterade länken.
   - Ramar: byte 0 = längd (typ + innehåll), byte 1 = typ, sedan innehållet. Tal är little-endian. Får en skrivning inte
     plats delas ramen i bitar, och mottagaren sätter ihop dem med längden i byte 0.
   - INFO, 8 byte: version (major, minor, patch), node_id (uint32), batteri 0–100 % (beslut 17 december 2026).
   - Från pucken: LORA (0x81) = RSSI (int8), SNR (int8) och paketet som det kom över LoRa, fortfarande krypterat.
     STATUS (0x82) = batteri, sändningstid senaste timmen i promille av gränsen (uint16) och om en jakt är satt.
     ACK (0x83) = vilken typ som besvaras och resultat (0 ok, 1 fel format, 2 ingen jakt, 3 budget slut).
   Paketen i LORA verifieras och avkrypteras i lora.js (lrRecv). Hundarna på kartan kommer senare (steg 2 i TODO.md).
   Inställningen sparas bara på enheten: state.settings.puck = {on, dev}. */
const PK_SVC = '14b30000-612a-4e30-9fb4-f9284d4a877b', PK_RX = '14b30001-612a-4e30-9fb4-f9284d4a877b',
  PK_TX = '14b30002-612a-4e30-9fb4-f9284d4a877b', PK_INFO = '14b30003-612a-4e30-9fb4-f9284d4a877b';
const PKT = {SET_HUNT:0x01, CLEAR_HUNT:0x02, CHAT:0x03, MY_POS:0x04, UPLINK:0x05, CMD:0x06, CMD_STOP:0x07, PLACES:0x08, LORA:0x81, STATUS:0x82, ACK:0x83};
const PK_ACK_MS = 5000, PK_PART_MS = 2000, PK_LORA_KEEP = 200;
const PK = {st:'off', tr:null, err:'', info:null, status:null, buf:[], bufT:0, chunk:20, tries:0, retry:null, wait:{}, lora:[], n:0, q:Promise.resolve()};
const pkCfg = () => Object.assign({on:false, dev:null}, state.settings.puck || {});
function pkSet(v){ state.settings.puck = Object.assign(pkCfg(), v); save(); }
const pkOn = () => PK.st === 'on';
const pkCanBt = () => (typeof NAT !== 'undefined' && NAT.has('BluetoothLe')) || !!(navigator.bluetooth && navigator.bluetooth.requestDevice) || !!window.__puckBt;
const pkU32 = (u, i) => (u[i] | u[i + 1] << 8 | u[i + 2] << 16 | u[i + 3] << 24) >>> 0;
const pkI8 = b => b > 127 ? b - 256 : b;

/* ---------- Ramar ---------- */
function pkFrame(type, payload){
  const p = payload || new Uint8Array(0);
  if(p.length > 254) throw new Error('Ramen är för lång');
  const f = new Uint8Array(2 + p.length); f[0] = 1 + p.length; f[1] = type; f.set(p, 2); return f;
}
function pkChunks(f, size){ const out = []; for(let i = 0; i < f.length; i += size) out.push(f.slice(i, i + size)); return out; }
/* Bitar från pucken: sätts ihop till hela ramar med längden i byte 0. En halv ram som blivit liggande kastas. */
function pkFeed(u8){
  if(PK.buf.length && Date.now() - PK.bufT > PK_PART_MS) PK.buf = [];
  PK.bufT = Date.now();
  for(const b of u8) PK.buf.push(b);
  while(PK.buf.length){
    const n = PK.buf[0];
    if(n < 1){ PK.buf = []; break; }
    if(PK.buf.length < n + 1) break;
    const f = PK.buf.splice(0, n + 1);
    try { pkIn(f[1], new Uint8Array(f.slice(2))); } catch(e){}
  }
}
const pkInfoDec = u => u.length < 8 ? null : {ver:`${u[0]}.${u[1]}.${u[2]}`, node:pkU32(u, 3), batt:Math.min(100, u[7])};
function pkIn(type, p){
  if(type === PKT.STATUS && p.length >= 4){ PK.status = {batt:Math.min(100, p[0]), air:p[1] | p[2] << 8, hunt:!!p[3], t:Date.now()}; pkPaint(); }
  else if(type === PKT.ACK && p.length >= 2){ const w = PK.wait[p[0]]; if(w){ delete PK.wait[p[0]]; clearTimeout(w.timer); w.res(p[1]); } }
  else if(type === PKT.LORA && p.length >= 3){
    PK.n++; PK.lora.push({rssi:pkI8(p[0]), snr:pkI8(p[1]), pkt:p.slice(2), t:Date.now()});
    if(PK.lora.length > PK_LORA_KEEP) PK.lora.splice(0, PK.lora.length - PK_LORA_KEEP);
    lrRecv(p.slice(2), {rssi:pkI8(p[0]), snr:pkI8(p[1]), src:'puck'}).catch(() => {});   // lora.js
  }
}
/* Skickar en ram och väntar på pucken ACK: ger resultatkoden (0 = ok). En ram i taget, så att bitarna inte blandas. */
function pkSend(type, payload){
  const run = async () => {
    if(!PK.tr || !pkOn()) throw new Error('Pucken är inte ansluten');
    const got = new Promise((res, rej) => { PK.wait[type] = {res, timer:setTimeout(() => { delete PK.wait[type]; rej(new Error('Pucken svarade inte')); }, PK_ACK_MS)}; });
    for(const c of pkChunks(pkFrame(type, payload), PK.chunk)) await PK.tr.write(c);
    return got;
  };
  const p = PK.q.then(run, run); PK.q = p.catch(() => {}); return p;
}

/* ---------- Bluetooth: i appen (BluetoothLe) eller i webbläsaren (Web Bluetooth) ---------- */
function pkTransport(){
  if(window.__puckBt) return window.__puckBt();   // testerna
  if(typeof NAT !== 'undefined' && NAT.has('BluetoothLe')) return pkNative();
  return pkWeb();
}
function pkNative(){
  let id = null, lis = [], dead = false;
  const ch = c => ({deviceId:id, service:PK_SVC, characteristic:c});
  const init = () => NAT.call('BluetoothLe', 'initialize', {androidNeverForLocation:true});
  return {
    async pick(){ await init(); const d = await NAT.call('BluetoothLe', 'requestDevice', {services:[PK_SVC]}); return {id:d.deviceId, name:d.name || ''}; },
    async open(dev, onData, onLost){
      id = dev.id; await init();
      lis.push(['disconnected|' + id, NAT.listen('BluetoothLe', 'addListener', {eventName:'disconnected|' + id}, () => { if(!dead) onLost(); })]);
      await NAT.call('BluetoothLe', 'connect', {deviceId:id, timeout:15000});
      // Parkoppling med PIN: Android frågar efter den första gången. Utan parkoppling nekar pucken alla fält.
      const b = await NAT.call('BluetoothLe', 'isBonded', {deviceId:id}).catch(() => null);
      if(!(b && b.value)) await NAT.call('BluetoothLe', 'createBond', {deviceId:id, timeout:60000});
      const m = await NAT.call('BluetoothLe', 'getMtu', {deviceId:id}).catch(() => null);
      const ev = `notification|${id}|${PK_SVC}|${PK_TX}`;
      lis.push([ev, NAT.listen('BluetoothLe', 'addListener', {eventName:ev}, r => { if(!dead) onData(mrUnhex(r && r.value)); })]);
      await NAT.call('BluetoothLe', 'startNotifications', ch(PK_TX));
      const info = await NAT.call('BluetoothLe', 'read', ch(PK_INFO));
      return {info:mrUnhex(info && info.value), mtu:m && m.value};
    },
    write: u8 => NAT.call('BluetoothLe', 'write', Object.assign(ch(PK_RX), {value:mrHex(u8)})),
    close(){
      dead = true;
      for(const [ev, cid] of lis) if(cid) NAT.call('BluetoothLe', 'removeListener', {callbackId:cid, eventName:ev}).catch(() => {});
      lis = [];
      if(id) NAT.call('BluetoothLe', 'disconnect', {deviceId:id}).catch(() => {});
    }
  };
}
function pkWeb(){
  let dev = null, rx = null, tx = null, dead = false, onD = null, onL = null;
  return {
    async pick(){ dev = await navigator.bluetooth.requestDevice({filters:[{services:[PK_SVC]}]}); return {id:dev.id, name:dev.name || ''}; },
    async open(d, onData, onLost){
      if(!dev || dev.id !== d.id){
        const all = navigator.bluetooth.getDevices ? await navigator.bluetooth.getDevices() : [];
        dev = all.find(x => x.id === d.id); if(!dev) throw new Error('Pucken behöver väljas igen.');
      }
      onL = () => { if(!dead) onLost(); }; dev.addEventListener('gattserverdisconnected', onL);
      // I Chrome sköter systemet parkopplingen med PIN när ett krypterat fält läses första gången.
      const s = await (await dev.gatt.connect()).getPrimaryService(PK_SVC);
      rx = await s.getCharacteristic(PK_RX); tx = await s.getCharacteristic(PK_TX);
      const v = await (await s.getCharacteristic(PK_INFO)).readValue();
      onD = e => { if(!dead){ const x = e.target.value; onData(new Uint8Array(x.buffer, x.byteOffset, x.byteLength)); } };
      await tx.startNotifications(); tx.addEventListener('characteristicvaluechanged', onD);
      return {info:new Uint8Array(v.buffer, v.byteOffset, v.byteLength), mtu:null};
    },
    write: u8 => rx.writeValue(u8),
    close(){ dead = true; try { if(tx) tx.removeEventListener('characteristicvaluechanged', onD); if(dev){ dev.removeEventListener('gattserverdisconnected', onL); if(dev.gatt.connected) dev.gatt.disconnect(); } } catch(e){} }
  };
}

/* ---------- Anslutningen ----------
   Pucken man valt sparas på enheten. I appen ansluter Hayabusa Hunting till den igen när appen startar och när
   anslutningen bryts (efter 5, 15, 30 och sedan var 60:e sekund), tills man kopplar från. */
function pkStatusText(){
  const d = pkCfg().dev, nm = d && d.name ? d.name : 'pucken';
  if(PK.st === 'on'){
    const i = PK.info, s = PK.status, b = s ? s.batt : i ? i.batt : null;
    return `Ansluten till ${nm}${i ? `, version ${i.ver}` : ''}${b != null ? `, batteri ${b} %` : ''}.${s ? ` Sändningstid senaste timmen: ${Math.round(s.air / 10)} % av gränsen.` : ''}`;
  }
  if(PK.st === 'connecting') return `Ansluter till ${nm} …`;
  if(d) return `Inte ansluten till ${nm}${PK.err ? ': ' + PK.err : ''}.${PK.retry ? ' Försöker igen strax.' : ''}`;
  return 'Ingen puck är vald.';
}
async function pkPick(){
  if(!pkCanBt()){ toast('Bluetooth finns inte här. Använd Android-appen eller Chrome på Android.', 6000); return; }
  try {
    const tr = pkTransport(), dev = await tr.pick();
    pkSet({dev}); pkConnect(tr);
  } catch(e){ if(!/cancel|avbr|No device/i.test(String(e && e.message || e))) toast('Kunde inte välja pucken: ' + (e && e.message || e), 6000); }
}
async function pkConnect(tr){
  const dev = pkCfg().dev; if(!dev) return;
  pkClose(true);
  PK.tr = tr || pkTransport(); PK.st = 'connecting'; PK.err = ''; pkPaint();
  const me = PK.tr;
  try {
    const r = await me.open(dev, u8 => pkFeed(u8), () => pkLost('anslutningen bröts'));
    if(PK.tr !== me) return;
    PK.info = pkInfoDec(r.info || new Uint8Array(0));
    if(!PK.info) throw new Error('pucken svarade inte som en Hayabusa-puck');
    PK.chunk = Math.max(20, Math.min(244, (r.mtu || 23) - 3));
    PK.st = 'on'; PK.tries = 0; pkPaint();
  } catch(e){ if(PK.tr === me) pkLost(/bond|pair|auth|insufficient/i.test(String(e && e.message || e)) ? 'parkopplingen med PIN gick inte igenom' : String(e && e.message || e).slice(0, 80)); }
}
function pkLost(why){
  const was = PK.st;
  pkClose(true); PK.err = why || ''; PK.st = 'off';
  if(was === 'on') toast('Anslutningen till pucken bröts. Hayabusa Hunting försöker ansluta igen.', 6000);
  if(pkCfg().dev && pkCfg().on && typeof NAT !== 'undefined' && NAT.has('BluetoothLe')){
    const wait = [5, 15, 30][PK.tries] || 60; PK.tries++;
    PK.retry = setTimeout(() => { PK.retry = null; pkConnect(); }, wait * 1000);
  }
  pkPaint();
}
function pkClose(keepDev){
  clearTimeout(PK.retry); PK.retry = null;
  for(const [t, w] of Object.entries(PK.wait)){ clearTimeout(w.timer); delete PK.wait[t]; }
  if(PK.tr){ try { PK.tr.close(); } catch(e){} PK.tr = null; }
  PK.st = 'off'; PK.buf = []; PK.status = null;
  if(!keepDev){ PK.tries = 0; PK.info = null; pkSet({dev:null}); }
}
function pkForget(){ pkClose(false); PK.err = ''; pkPaint(); toast('Pucken är frånkopplad.', 4000); }
function pkPaint(){ const el = document.getElementById('pkKontoSt'); if(el) el.textContent = pkStatusText(); scheduleRender(); }   // knapparna följer med i nästa ritning
setTimeout(() => { if(pkCfg().on && pkCfg().dev && typeof NAT !== 'undefined' && NAT.has('BluetoothLe')) pkConnect(); }, 0);

/* Inställningen under Mitt konto, under Meshtastic */
function pkKontoHtml(){
  if(!pkCanBt()) return '';
  const c = pkCfg(), on = pkOn(), busy = PK.st === 'connecting';
  return `<h3 class="sec">Hundpejl</h3>
    <label class="checkline"><input type="checkbox" id="pkOn"${c.on ? ' checked' : ''}><span>Jag har en Hayabusa-puck<br><span class="small muted">Pucken tar emot hundarnas positioner över radio. Provversion: hundarna visas inte på kartan än.</span></span></label>
    ${c.on ? `<div class="lbl">Pucken</div><p class="small" id="pkKontoSt" style="margin:2px 0 6px">${esc(pkStatusText())}</p>
    <div class="btnrow">${!on && !busy ? `<button class="btn sm primary" type="button" data-pk="conn">${c.dev ? 'Anslut' : 'Anslut pucken'}</button>` : ''}${c.dev ? `<button class="btn sm" type="button" data-pk="pick">Välj en annan puck</button><button class="btn sm" type="button" data-pk="off">Koppla från</button>` : ''}</div>
    <p class="note" style="margin-top:4px">Första gången frågar telefonen efter puckens PIN-kod (6 siffror, på etiketten). Anslutningen är krypterad.</p>` : ''}`;
}
$('#paneKonto').addEventListener('change', e => {
  if(e.target.id !== 'pkOn') return;
  pkSet({on:e.target.checked});
  if(!e.target.checked) pkClose(true); else if(pkCfg().dev && typeof NAT !== 'undefined' && NAT.has('BluetoothLe')) pkConnect();
  scheduleRender();
});
$('#paneKonto').addEventListener('click', e => {
  const b = e.target.closest('[data-pk]'); if(!b) return;
  const a = b.dataset.pk;
  if(a === 'conn'){ if(pkCfg().dev && (typeof NAT !== 'undefined' && NAT.has('BluetoothLe') || window.__puckBt || (navigator.bluetooth && navigator.bluetooth.getDevices))) pkConnect(); else pkPick(); }
  else if(a === 'pick') pkPick();
  else if(a === 'off') pkForget();
});
