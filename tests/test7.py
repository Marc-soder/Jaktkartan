"""Meshtastic-radion direkt i Hayabusa Hunting (src/meshradio.js), mot en låtsasradio i en låtsad Android-app.

Låtsasradion talar Meshtastics Bluetooth-protokoll: protobuf-meddelanden till ToRadio, läsningar från FromRadio tills
den är tom, och en avisering på FromNum när det finns något att läsa. Den har en egen, oberoende protobuf-kod, så att
testet prövar Hayabusa Huntings kodning mot protokollet och inte mot sig själv. Allt är påhittat: namn och nodnummer."""
import os, sys
from playwright.sync_api import sync_playwright
from offline import offline, context

B = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(B)
APP = 'file://' + os.path.join(ROOT, 'index.html')
CHROME = os.environ.get('CHROME_PATH') or None
SHOTS = os.path.join(B, 'shots'); os.makedirs(SHOTS, exist_ok=True)
tile = open(os.path.join(B, 'tile_osm.png'), 'rb').read()
fails = []


def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond: fails.append(msg)


def route(r):
    if offline(r):
        return
    u = r.request.url
    if u.startswith('file:'):
        return r.continue_()
    return r.fulfill(status=200, body=tile, content_type='image/png')


# Låtsad Capacitor med insticksprogrammet BluetoothLe och en låtsasradio bakom.
RADIO = r"""
(() => {
  const ALL = 0xffffffff, SVC = '6ba1b218-15a8-461f-9fa8-5dcae273eafd', TO = 'f75c76d2-129e-4dad-a1dd-7866124401e7',
    FROM = '2c55e69e-4993-11ed-b878-0242ac120002', NUM = 'ed9da18c-a800-4f66-a670-aa7547e34453', DEV = 'C0:FF:EE:00:00:01';
  /* Egen protobuf: e = [[fält, 'v'|'f'|'b'|'s', värde]] */
  const vint = n => { const o = []; n = Number(n); while(n >= 128){ o.push(n % 128 + 128); n = Math.floor(n / 128); } o.push(n); return o; };
  const enc = fs => { const o = []; for(const [no, t, v] of fs){
    if(t === 'v') o.push(...vint(no * 8), ...vint(v));
    else if(t === 'f') o.push(...vint(no * 8 + 5), v % 256, Math.floor(v / 256) % 256, Math.floor(v / 65536) % 256, Math.floor(v / 16777216) % 256);
    else { const b = t === 's' ? Array.from(new TextEncoder().encode(v)) : Array.from(v); o.push(...vint(no * 8 + 2), ...vint(b.length), ...b); } }
    return o; };
  const dec = a => { const f = {}; let i = 0; const rv = () => { let x = 0, m = 1, b; do { b = a[i++]; x += (b % 128) * m; m *= 128; } while(b >= 128); return x; };
    while(i < a.length){ const k = rv(), no = Math.floor(k / 8), w = k % 8; let v;
      if(w === 0) v = rv(); else if(w === 5){ v = a[i] + a[i + 1] * 256 + a[i + 2] * 65536 + a[i + 3] * 16777216; i += 4; }
      else if(w === 2){ const n = rv(); v = a.slice(i, i + n); i += n; } else throw new Error('wire ' + w);
      (f[no] = f[no] || []).push(v); }
    return f; };
  const hex = a => a.map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  const unhex = s => { const o = []; for(let i = 0; i < s.length; i += 2) o.push(parseInt(s.substr(i, 2), 16)); return o; };
  const R = window.__radio = {me:0x1a2b3c4d, q:[], sent:[], log:[], conn:false, ack:0, ackFrom:null, lis:{}, n:0, cfgs:0,
    nodes:[{num:0x2a2a0001, long:'Älgpasset', short:'ÄLG1', heard:1700000000, ch:0, pos:[58.7215, 14.6075, Math.floor(Date.now() / 1000) - 7200]}, {num:0xbada5502, long:'Bobs radio', short:'BOB2', heard:1700000500, ch:0}],
    chans:[{i:0, name:'', role:1}, {i:1, name:'Jaktlag', role:2}, {i:2, name:'', role:0}]};
  const from = fs => R.q.push(enc(fs));
  const notify = () => { for(const l of Object.values(R.lis)) if(l.ev === `notification|${DEV}|${SVC}|${NUM}`) l.cb({value:'01000000'}); };
  const packet = (fromN, toN, ch, port, payload, id, extra) => from([[2, 'b', enc([[1, 'f', fromN], [2, 'f', toN], [3, 'v', ch], [4, 'b', enc([[1, 'v', port], [2, 'b', payload]].concat(extra || []))], [6, 'f', id], [7, 'f', Math.floor(Date.now() / 1000)]])]]);
  R.rx = (fromN, toN, ch, text, id) => { packet(fromN, toN, ch, 1, Array.from(new TextEncoder().encode(text)), id || (++R.n + 5000)); notify(); };
  /* Position: latitude_i och longitude_i (sfixed32, grader * 10^7), time, precision_bits */
  const posEnc = (lat, lng, t, bits) => enc([[1, 'f', (Math.round(lat * 1e7) >>> 0)], [2, 'f', (Math.round(lng * 1e7) >>> 0)], [4, 'f', t], [23, 'v', bits]]);
  R.pos = (fromN, lat, lng, bits) => { packet(fromN, ALL, 0, 3, posEnc(lat, lng, Math.floor(Date.now() / 1000), bits), ++R.n + 7000); notify(); };
  R.drop = () => { R.conn = false; for(const l of Object.values(R.lis)) if(l.ev === 'disconnected|' + DEV) l.cb({}); };
  R.dec = dec;
  function write(bytes){
    const t = dec(bytes); R.log.push(t);
    if(t[3]){ R.cfgs++; const id = t[3][0];
      from([[3, 'b', enc([[1, 'v', R.me]])]]);
      // Påhittade positioner i Tiveden. Min egen radio har också en position, men den ska inte visas som en annan radio.
      from([[4, 'b', enc([[1, 'v', R.me], [2, 'b', enc([[1, 's', '!1a2b3c4d'], [2, 's', 'Min radio'], [3, 's', 'MIN1']])], [3, 'b', posEnc(58.72, 14.61, Math.floor(Date.now() / 1000), 32)]])]]);
      for(const n of R.nodes) from([[4, 'b', enc([[1, 'v', n.num], [2, 'b', enc([[1, 's', '!' + n.num.toString(16)], [2, 's', n.long], [3, 's', n.short]])]].concat(n.pos ? [[3, 'b', posEnc(n.pos[0], n.pos[1], n.pos[2], 32)]] : []).concat([[5, 'f', n.heard], [7, 'v', n.ch]]))]]);
      for(const c of R.chans) from([[10, 'b', enc([[1, 'v', c.i], [2, 'b', enc([[3, 's', c.name]])], [3, 'v', c.role]])]]);
      from([[7, 'v', id]]);
    }
    if(t[1]){ const p = dec(t[1][0]), d = dec(p[4][0]);
      const s = {from:(p[1] || [0])[0], to:p[2][0], ch:(p[3] || [0])[0], port:d[1][0], text:new TextDecoder().decode(new Uint8Array(d[2][0])), id:p[6][0], ack:!!(p[10] && p[10][0])};
      R.sent.push(s);
      // Kvitto: Routing.error_reason i Data.request_id. Från mottagaren vid direktmeddelande, annars från en radio som hörde det.
      if(s.ack && R.ack !== null) packet(s.to === ALL ? R.me : R.relay ? R.nodes[0].num : s.to, R.me, 0, 5, enc([[3, 'v', R.ack]]), ++R.n, [[6, 'f', s.id]]);
    }
  }
  window.__nat = {calls:[]};
  window.Capacitor = {
    isNativePlatform: () => true, getPlatform: () => 'android',
    PluginHeaders: ['BluetoothLe', 'LocalNotifications'].map(name => ({name, methods:[]})),
    nativeCallback(plugin, method, opts, cb){ const id = 'l' + (++R.n); window.__nat.calls.push({plugin, method, opts}); if(method === 'addListener') R.lis[id] = {ev:opts.eventName, cb}; return id; },
    nativePromise(plugin, method, opts){
      window.__nat.calls.push({plugin, method, opts});
      if(plugin === 'LocalNotifications' && method === 'checkPermissions') return Promise.resolve({display:'granted'});
      if(plugin !== 'BluetoothLe') return Promise.resolve({});
      if(method === 'removeListener'){ delete R.lis[opts.callbackId]; return Promise.resolve({}); }
      if(method === 'requestDevice') return Promise.resolve({deviceId:DEV, name:'Meshtastic_3c4d'});
      if(method === 'connect'){ R.conn = true; return Promise.resolve({}); }
      if(method === 'disconnect'){ R.conn = false; return Promise.resolve({}); }
      const ok = opts.deviceId === DEV && opts.service === SVC;
      if(method === 'startNotifications') return ok && opts.characteristic === NUM && R.conn ? Promise.resolve({}) : Promise.reject(new Error('fel egenskap'));
      if(method === 'write'){ if(!ok || opts.characteristic !== TO || !R.conn) return Promise.reject(new Error('inte ansluten')); write(unhex(opts.value)); return Promise.resolve({}); }
      if(method === 'read'){ if(!ok || opts.characteristic !== FROM || !R.conn) return Promise.reject(new Error('inte ansluten')); const b = R.q.shift(); return Promise.resolve({value:b ? hex(b) : ''}); }
      return Promise.resolve({});
    }
  };
})();
"""

with sync_playwright() as p:
    br = p.chromium.launch(executable_path=CHROME) if CHROME else p.chromium.launch()
    ctx = context(br, viewport={'width': 412, 'height': 860}, color_scheme='light', user_agent='Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36')
    ctx.route('**/*', route)
    ctx.add_init_script(RADIO)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(APP); pg.wait_for_timeout(1000)
    pg.evaluate("""window.__toasts = []; new MutationObserver(() => window.__toasts.push(document.getElementById('toast').textContent)).observe(document.getElementById('toast'), {childList:true, characterData:true, subtree:true});
      window.__mesh = []; document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a'); if(a && a.href.startsWith('meshtastic:')){ e.preventDefault(); window.__mesh.push(a.href); } }, true);""")
    R = lambda js: pg.evaluate('(() => { const R = window.__radio; return ' + js + '; })()')
    W = pg.wait_for_timeout

    # ---------- Protobuf ----------
    rt = pg.evaluate("""(() => { const e = __fk.pbEnc([[2, 'f', 0xffffffff], [3, 'v', 4000000000], [4, 's', 'Åäö'], [5, 'v', true]]), d = __fk.pbDec(e);
      const r = window.__radio.dec(Array.from(e));
      return [d[2][0], d[3][0], new TextDecoder().decode(d[4][0]), d[5][0], r[2][0], r[3][0]]; })()""")
    check(rt == [0xffffffff, 4000000000, 'Åäö', 1, 0xffffffff, 4000000000], f'protobuf: stora tal (fixed32 och varint över 2^31) och text kodas rätt, även enligt en annan avkodare ({rt})')
    bad = pg.evaluate("(() => { try { __fk.pbDec(new Uint8Array([0x0a, 0x05, 1])); return 'ok'; } catch(e){ return 'fel'; } })()")
    check(bad == 'fel', 'protobuf: trasiga data ger ett fel i stället för skräp')

    # ---------- Ansluta under Mitt konto ----------
    pg.click('#btnMenu'); W(100); pg.click('#tab-konto'); W(200)
    pg.check('#meshOn'); W(200)
    check(pg.is_visible('#paneKonto [data-mesh="conn"]') and 'Ingen radio är vald' in pg.inner_text('#paneKonto'), 'med Meshtastic påslaget i appen erbjuder Mitt konto Anslut radion')
    pg.click('#paneKonto [data-mesh="conn"]'); W(600)
    calls = pg.evaluate("window.__nat.calls.filter(c => c.plugin === 'BluetoothLe' && c.method !== 'addListener').map(c => c.method)")
    init = pg.evaluate("window.__nat.calls.find(c => c.plugin === 'BluetoothLe' && c.method === 'initialize').opts")
    st = pg.evaluate("(() => { const M = __fk.MR; return {st:M.st, me:M.me, nodes:Object.keys(M.nodes).length, chans:Object.keys(M.chans).map(Number), dev:__fk.state().settings.mesh.dev}; })()")
    check(st['st'] == 'on' and st['me'] == 0x1a2b3c4d and st['nodes'] == 3 and st['chans'] == [0, 1] and st['dev'] == {'id': 'C0:FF:EE:00:00:01', 'name': 'Meshtastic_3c4d'},
          f'Anslut: radion väljs, ansluts och skickar kanaler och radioenheter. Den avstängda kanalen 2 räknas inte ({st})')
    check(init == {'androidNeverForLocation': True} and calls[:4] == ['initialize', 'requestDevice', 'initialize', 'connect'] and 'startNotifications' in calls and R('R.cfgs') == 1,
          f'Bluetooth utan platsbehörighet, och radion ombeds skicka sin konfiguration en gång ({calls[:6]})')
    kt = pg.inner_text('#paneKonto')
    check('Ansluten till Meshtastic_3c4d (Min radio)' in kt and pg.is_visible('#paneKonto [data-mesh="off"]') and 'kanal 1, Jaktlag' in pg.inner_text('#meshCh'),
          'Mitt konto visar radion som ansluten, knappen Koppla från, och kanalernas namn från radion')
    check(pg.is_visible('#btnMesh') and 'mesh-live' in pg.get_attribute('#btnMesh', 'class'), 'knappen Meshtastic på kartan visar att radion är ansluten')

    # ---------- Skicka till kanalen från knappen på kartan ----------
    pg.evaluate("document.getElementById('btnMesh').click()"); W(200)
    check(pg.is_visible('#meshBox') and 'alla på kanal 0' in pg.inner_text('#meshToBtn') and not pg.is_visible('#meshAppNote'), 'rutan Meshtastic visar mottagaren, och ingen hänvisning till Meshtastic-appen när radion är ansluten')
    pg.fill('#meshText', 'Samling vid vägen kl 14'); pg.click('#meshSend'); W(400)
    s0 = R('R.sent[0]')
    check(s0 and s0['from'] == 0x1a2b3c4d and s0['to'] == 0xffffffff and s0['ch'] == 0 and s0['port'] == 1 and s0['text'] == 'Samling vid vägen kl 14' and s0['ack'] and s0['id'] > 0,
          f'texten går till radion som ett textpaket till alla på kanal 0, med begäran om kvitto ({s0})')
    check(pg.input_value('#meshText') == '' and pg.is_visible('#meshBox') and pg.evaluate('window.__mesh.length') == 0, 'rutan är kvar och tom för nästa meddelande, och Meshtastic-appen öppnas inte')
    m0 = pg.locator('#meshList .msg.mesh.me').last
    check('Samling vid vägen kl 14' in m0.inner_text() and 'hörd av en annan radio' in m0.inner_text() and 'Du' in m0.inner_text(), f'mitt meddelande syns med kvitto: hört av en annan radio ({m0.inner_text()!r})')
    col = pg.evaluate("getComputedStyle(document.querySelector('#meshList .msg.mesh')).borderTopColor")
    check(col == 'rgb(15, 118, 110)', f'meddelanden via radion har en egen färg ({col})')

    # ---------- Direktmeddelande till en vald radioenhet ----------
    pg.click('#meshToBtn'); W(150)
    names = pg.locator('#meshToPick [data-node]').count()
    order = pg.evaluate("Array.from(document.querySelectorAll('#meshToPick .mesh-nodes b'), b => b.textContent)")
    check(names == 2 and order == ['Bobs radio', 'Älgpasset'] and pg.locator('#meshToPick [data-node]:disabled').count() == 2, f'mottagarna är radioenheterna radion känner till, senast hörd först, utan min egen ({order})')
    check(pg.locator('#mrCh option').count() == 2, 'med flera kanaler i radion går kanalen att välja')
    pg.uncheck('#mrAll'); pg.check('#meshToPick [data-node="%d"]' % 0xbada5502); pg.click('#meshToOk'); W(150)
    check(pg.inner_text('#meshToBtn') == 'BOB2', f'mottagaren visas med kortnamnet ({pg.inner_text("#meshToBtn")})')
    pg.fill('#meshText', 'Hej Bob'); pg.click('#meshSend'); W(400)
    s1 = R('R.sent[1]')
    check(s1 and s1['to'] == 0xbada5502 and s1['text'] == 'Hej Bob' and s1['ack'], f'direktmeddelandet går bara till den valda radioenheten ({s1})')
    m1 = pg.locator('#meshList .msg.mesh.me').last.inner_text()
    check('till BOB2' in m1 and 'levererat' in m1, f'mitt direktmeddelande visar mottagaren och Levererat ({m1!r})')
    R('(R.ack = 3, 0)')
    pg.fill('#meshText', 'Hör du mig'); pg.click('#meshSend'); W(400)
    m2 = pg.locator('#meshList .msg.mesh.me').last.inner_text()
    check('inte levererat: ingen svarade' in m2, f'ett direktmeddelande som inte kom fram visas som Inte levererat ({m2!r})')
    R('(R.relay = true, R.ack = 0, 0)')
    pg.fill('#meshText', 'Via en annan'); pg.click('#meshSend'); W(400)
    m3 = pg.locator('#meshList .msg.mesh.me').last.inner_text()
    check('skickat vidare av en annan radio' in m3 and '✓' not in m3, f'kvitto från en annan radio än mottagaren betyder skickat vidare, inte levererat ({m3!r})')
    R('(R.relay = false, R.ack = null, 0)')
    pg.fill('#meshText', 'Utan kvitto'); pg.click('#meshSend'); W(300)
    check('skickas' in pg.locator('#meshList .msg.mesh.me').last.inner_text(), 'innan kvittot kommer står det Skickas')
    pg.evaluate("(() => { const l = __fk.mrMsgs(); l[l.length - 1].st = Object.fromEntries(Object.keys(l[l.length - 1].st).map(k => [k, 'none'])); })()")
    R('(R.ack = 0, 0)')
    pg.fill('#meshText', 'ö' * 101); pg.click('#meshSend'); W(200)
    check(R('R.sent.length') == 5 and pg.input_value('#meshText') == 'ö' * 101, 'för lång text (över 200 byte) skickas inte till radion')

    # ---------- Ta emot ----------
    R("R.rx(0x2a2a0001, 0xffffffff, 0, 'Älg mot pass 3', 9001)"); W(400)
    R("R.rx(0xbada5502, R.me, 0, 'Kommer strax', 9002)"); W(400)
    R("R.rx(0xbada5502, R.me, 0, 'Kommer strax', 9002)"); W(300)            # samma paket igen (radion kan skicka dubbletter)
    R("R.rx(0xbada5502, 0x77777777, 0, 'Till någon annan', 9003)"); W(300)  # till en annan radio
    R("R.rx(R.me, 0xffffffff, 0, 'Mitt eget eko', 9004)"); W(300)
    got = pg.evaluate("Array.from(document.querySelectorAll('#meshList .msg.mesh:not(.me)'), m => m.innerText)")
    check(len(got) == 2 and 'Älgpasset till alla på kanal 0' in got[0] and 'Älg mot pass 3' in got[0] and 'Bobs radio till dig (direkt)' in got[1],
          f'mottagna meddelanden syns med avsändarens namn och om de gick till kanalen eller direkt till mig. Dubbletter, andras och egna eko visas inte ({got})')
    check(pg.evaluate('__fk.mrUnread()') == 0, 'med rutan Meshtastic öppen räknas meddelandena som lästa')
    pg.screenshot(path=os.path.join(SHOTS, 'mesh_radio_box.png'))
    pg.click('#meshClose'); W(150)

    # Olästa: punkt på knappen, siffra i klockan och avisering i telefonen när appen ligger i bakgrunden
    R("R.rx(0x2a2a0001, 0xffffffff, 0, 'Släpper hunden nu', 9005)"); W(400)
    toasts = pg.evaluate('window.__toasts.join(" | ")')
    check(pg.evaluate('__fk.mrUnread()') == 1 and 'mesh-new' in pg.get_attribute('#btnMesh', 'class') and pg.is_visible('#btnBell') and pg.inner_text('#btnBell .bell-n') == '1' and 'Släpper hunden nu' in toasts,
          'ett nytt meddelande via radion syns som en ruta, en punkt på knappen Meshtastic och en siffra i klockan')
    pg.evaluate("Object.defineProperty(document, 'hidden', {configurable:true, get:() => true})")
    R("R.rx(0xbada5502, R.me, 0, 'Var är du?', 9006)"); W(400)
    nots = pg.evaluate("window.__nat.calls.filter(c => c.plugin === 'LocalNotifications' && c.method === 'schedule').flatMap(c => c.opts.notifications)")
    check(any(n['title'] == 'Meshtastic: Bobs radio (direkt till dig)' and n['body'] == 'Var är du?' and n['channelId'] == 'msg' for n in nots), f'med appen i bakgrunden kommer en avisering i telefonen ({nots[-1:]})')
    pg.evaluate("delete document.hidden")
    pg.click('#btnBell'); W(300)
    check(pg.is_visible('#meshBox') and pg.evaluate('__fk.mrUnread()') == 0 and not pg.is_visible('#btnBell'), 'utan pågående jakt öppnar klockan rutan Meshtastic, och då är meddelandena lästa')
    pg.click('#meshClose'); W(150)

    # ---------- Radioenheternas positioner på kartan ----------
    R("R.pos(0xbada5502, 58.7231, 14.6142, 32)"); W(400)
    check(pg.evaluate("__fk.mrMapNodes().length") == 0 and pg.locator('.pos-icon.mesh-node').count() == 0, 'utan en pågående jakt syns inga radioenheter på kartan, precis som jaktlagets positioner')
    # En pågående jakt som man deltar i (som gäst)
    pg.evaluate("""(() => { const now = Date.now(); __fk.cloud.groups.gx = {id:'gx', kind:'guest', meta:{name:'Laget'}, guest:{hid:'h1', name:'Jag'}, hunts:{h1:{name:'Jakt', starts:now - 3600e3, expires:now + 3600e3}},
      members:{}, areas:{}, pins:{}, types:{}, guests:{}, refs:[], areaRefs:{}, posRefs:{}, huntPos:{}, trailRefs:{}, huntTrail:{}, obsRefs:{}, huntObs:{}, huntPlan:{}, phoneRefs:{}, huntPhone:{},
      huntRsvp:{}, msgRefs:{}, huntMsg:{}, msgKeys:{}, checkRefs:{}, huntCheck:{}, sos:{}, disc:{}, live:{}, kills:{}}; __fk.renderPositions(); })()"""); W(300)
    nodes = pg.evaluate("__fk.mrMapNodes().map(n => [n.short, n.pos.lat, n.pos.lng, n.pos.acc]).sort()")
    icons = pg.evaluate("Array.from(document.querySelectorAll('.pos-icon.mesh-node'), e => [e.innerText.replace(/\\s+/g, ' '), e.classList.contains('lost')]).sort()")
    check(nodes == [['BOB2', 58.7231, 14.6142, 0], ['ÄLG1', 58.7215, 14.6075, 0]], f'radioenheternas positioner kommer från radion när den ansluter och från positionspaket i nätet, men inte min egen radio ({nodes})')
    check(len(icons) == 2 and icons[0][0].startswith('BOB2 📡 Bobs radio') and not icons[0][1] and icons[1][0].startswith('ÄLG1 📡 Älgpasset · 2 h') and icons[1][1],
          f'de syns på kartan med kortnamn och namn. En position som är två timmar gammal bleknar och visar åldern ({icons})')
    pg.evaluate("__fk.setSheet('peek'); __fk.map.setView([58.7231, 14.6142], 15)"); W(300)
    pg.evaluate("document.querySelector('.pos-icon.mesh-node:not(.lost)').click()"); W(300)
    pp = pg.inner_text('.leaflet-popup')
    check('Bobs radio' in pp and 'Radioenhet i Meshtastic' in pp and 'ungefärlig' not in pp and pg.locator('.leaflet-popup a.navbtn').count() == 1, f'rutan visar radioenheten, hur gammal positionen är och Navigera ({pp!r})')
    pg.screenshot(path=os.path.join(SHOTS, 'mesh_radio_map.png'))
    pg.click('.leaflet-popup [data-mr-to]'); W(300)
    check(pg.is_visible('#meshBox') and pg.inner_text('#meshToBtn') == 'BOB2', 'Skriv till öppnar rutan Meshtastic med radioenheten som mottagare')
    pg.click('#meshClose'); W(150); pg.evaluate('__fk.MESH.to = null')
    R("R.pos(0x2a2a0001, 58.7302, 14.6201, 13)"); W(400)
    n1 = pg.evaluate("__fk.mrMapNodes().find(n => n.short === 'ÄLG1').pos")
    pg.evaluate("document.querySelectorAll('.pos-icon.mesh-node').forEach(e => { if(e.innerText.includes('ÄLG1')) e.click(); })"); W(300)
    pp = pg.inner_text('.leaflet-popup')
    check(n1['acc'] == 2913 and 'ungefärlig' in pp and pg.locator('.pos-icon.mesh-node.lost').count() == 0, f'en ny position gör markören aktuell igen, och en avrundad position (13 bitar) visas som ungefärlig ({n1["acc"]} m)')
    pg.evaluate('__fk.map.closePopup()')
    pg.click('#btnMenu'); W(100); pg.click('#tab-konto'); W(200)
    pg.uncheck('#meshMap'); W(200)
    off = pg.locator('.pos-icon.mesh-node').count()
    pg.check('#meshMap'); W(200)
    check(off == 0 and pg.locator('.pos-icon.mesh-node').count() == 2, 'radioenheterna på kartan går att stänga av under Mitt konto')

    # När jakten är slut försvinner radioenheterna från kartan
    pg.evaluate("__fk.cloud.groups.gx.hunts.h1.expires = Date.now() - 1000; __fk.renderPositions()"); W(300)
    check(pg.locator('.pos-icon.mesh-node').count() == 0 and pg.evaluate("__fk.mrMapNodes().length") == 0, 'när jakten är slut syns radioenheterna inte längre på kartan')
    pg.evaluate("delete __fk.cloud.groups.gx; __fk.renderPositions()"); W(200)

    # ---------- I chatten under en jakt ----------
    chat = pg.evaluate("""(() => { const g = {id:'g1', hunts:{h1:{name:'Jakt', starts:Date.now() - 3600e3, expires:Date.now() + 3600e3}}, huntMsg:{}};
      __fk.state().settings.mesh.via = 'mesh'; __fk.MESH.to = null;
      const d = document.createElement('div'); d.id = 'chatTest'; d.className = 'chat'; d.innerHTML = __fk.msgHtml(g, 'h1', true) + __fk.chatBarHtml(g, 'h1'); document.getElementById('paneJakt').appendChild(d);
      return {n:d.querySelectorAll('.msg.mesh').length, me:d.querySelectorAll('.msg.mesh.me').length, first:d.querySelector('.msg.mesh').innerText, line:(d.querySelector('.mesh-line') || {}).innerText || '',
        ph:d.querySelector('textarea').placeholder, to:!!d.querySelector('[data-j="mesh-to"]'), badge:getComputedStyle(d.querySelector('.mesh-via')).backgroundColor}; })()""")
    check(chat['n'] == 9 and chat['me'] == 5 and 'Samling vid vägen kl 14' in chat['first'] and '📡 Meshtastic' in chat['first'] and chat['badge'] == 'rgb(15, 118, 110)',
          f'i chatten under en jakt syns meddelandena via radion, färgkodade och märkta Meshtastic ({chat})')
    check('Via radion till' in chat['line'] and 'alla på kanal 0' in chat['line'] and chat['to'] and chat['ph'] == 'Skriv via radion till alla på kanal 0 (primär)',
          f'skrivfältet i chatten säger att det går via radion, och till vilka. Mottagaren går att byta ({chat["line"]!r}, {chat["ph"]!r})')
    pg.evaluate("document.getElementById('chatTest').remove()")

    # ---------- Min position och nödlarm via radion ----------
    pg.evaluate('__fk.showMe(58.72, 14.61, 6)'); W(100)
    pg.evaluate("document.getElementById('btnMesh').click()"); W(150); pg.click('#meshPos'); W(400)
    s = R('R.sent[R.sent.length - 1]')
    check(s['text'].startswith('Position ') and 'SWEREF' in s['text'] and s['to'] == 0xffffffff and pg.evaluate('window.__mesh.length') == 0, f'Skicka min position går via radion ({s["text"][:40]})')
    pg.click('#meshClose'); W(150)
    pg.evaluate("__fk.MESH.to = {nodes:[0xbada5502]}")
    pg.evaluate("document.getElementById('btnSos').click()"); W(200)
    check('Går direkt via radion till alla på kanalen' in pg.inner_text('.modal'), 'nödlarmet säger att det går direkt via radion')
    pg.click('#sosSend'); W(400)
    s = R('R.sent[R.sent.length - 1]')
    check(s['text'].startswith('SOS! ') and s['to'] == 0xffffffff and pg.evaluate('window.__mesh.length') == 0, f'nödlarmet går via radion till alla på kanalen, även när ett direktmeddelande var valt ({s["to"]:#x})')
    pg.evaluate("document.getElementById('btnSos').click()"); W(200); pg.click('#sosOk'); W(400)
    s = R('R.sent[R.sent.length - 1]')
    check(s['text'].startswith('OK: '), 'Jag är OK går också via radion')
    pg.evaluate("__fk.MESH.to = null")

    # ---------- Anslutningen bryts, och appen startar om ----------
    R('R.drop()'); W(300)
    st = pg.evaluate("({st:__fk.MR.st, retry:!!__fk.MR.retry})")
    check(st == {'st': 'off', 'retry': True} and any('bröts' in t for t in pg.evaluate('window.__toasts')), f'när anslutningen bryts sägs det till, och appen försöker igen ({st})')
    pg.evaluate("document.getElementById('btnMesh').click()"); W(150)
    pg.fill('#meshText', 'Utan radio'); pg.click('#meshSend'); W(200)
    u = pg.evaluate('window.__mesh[0] || ""')
    check(u.startswith('meshtastic://meshtastic/messages?contactKey=0%5Eall&message=') and not pg.is_visible('#meshBox'), 'utan ansluten radio öppnas Meshtastic-appen som förut')
    n_msgs = pg.evaluate('__fk.mrMsgs().length')
    pg.reload(); W(1500)
    st = pg.evaluate("({st:__fk.MR.st, n:__fk.mrMsgs().length, cfgs:window.__radio.cfgs, pick:window.__nat.calls.filter(c => c.method === 'requestDevice').length})")
    check(st['st'] == 'on' and st['n'] == n_msgs and st['pick'] == 0, f'när appen startar ansluter den till samma radio igen utan att fråga, och meddelandena finns kvar på enheten ({st})')
    check(pg.evaluate("localStorage.getItem('jk.meshMsgs')").count('Samling vid vägen') == 1, 'meddelandena sparas bara på enheten (localStorage)')

    # ---------- Koppla från ----------
    pg.click('#btnMenu'); W(100); pg.click('#tab-konto'); W(200)
    pg.click('#paneKonto [data-mesh="off"]'); W(300)
    st = pg.evaluate("({st:__fk.MR.st, dev:__fk.state().settings.mesh.dev || null, disc:window.__nat.calls.filter(c => c.method === 'disconnect').length, lis:Object.values(window.__radio.lis).filter(l => l.ev.includes('C0:FF:EE')).length})")
    check(st['st'] == 'off' and st['dev'] is None and st['disc'] >= 1 and st['lis'] == 0 and pg.is_visible('#paneKonto [data-mesh="conn"]'),
          f'Koppla från släpper radion (så att Meshtastic-appen kan ansluta) och glömmer den ({st})')
    check(not errs, f'inga JS-fel {errs[:3]}')
    br.close()

print('\nALLA OK' if not fails else f'\n{len(fails)} FEL')
sys.exit(1 if fails else 0)
