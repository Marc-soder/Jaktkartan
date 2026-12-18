"""Vindriktning, kryss med avståndsringar och mätning."""
import json, os, sys, math
from playwright.sync_api import sync_playwright
from offline import offline, context
B = os.path.dirname(os.path.abspath(__file__)); APP = 'file://' + os.path.join(os.path.dirname(B), 'index.html')
CHROME = os.environ.get('CHROME_PATH') or None
tile = open(os.path.join(B, 'tile_osm.png'), 'rb').read(); fails = []; meteo = []
def settings(pg):
    """Sidomenyn → Inställningar."""
    if pg.evaluate('__fk.sheet()') == 'min': pg.evaluate("__fk.setSheet('peek', true)"); pg.wait_for_timeout(150)   # bara handtaget syns
    pg.click('#btnMenu'); pg.wait_for_timeout(150); pg.click('#tab-installningar'); pg.wait_for_timeout(250)

def check(c, m):
    print(('PASS ' if c else 'FAIL ') + m)
    if not c: fails.append(m)
def route(r):
    u = r.request.url
    if 'api.open-meteo.com' in u:
        meteo.append(u)
        return r.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'},
                         body=json.dumps({'current': {'time': '2026-11-13T07:00', 'wind_speed_10m': 4.2, 'wind_direction_10m': 225, 'wind_gusts_10m': 7.5}}))
    if offline(r): return
    if u.startswith('file:'): return r.continue_()
    return r.fulfill(status=200, body=tile, content_type='image/png')
lines = lambda pg, c: pg.evaluate("c => { let n=0; __fk.map.eachLayer(l => { if(l instanceof L.Polyline && !(l instanceof L.Polygon) && l.options.color === c) n++; }); return n; }", c)

with sync_playwright() as p:
    br = p.chromium.launch(executable_path=CHROME)
    for name, vp in (('desktop', dict(viewport={'width': 1280, 'height': 820})), ('mobil', dict(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True))):
        ctx = context(br, **vp); ctx.route('**/*', route); pg = ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(APP); pg.wait_for_timeout(1200)
        pg.evaluate('__fk.map.setView([58.72, 14.61], 15, {animate:false})'); pg.wait_for_timeout(3000)
        check(pg.is_visible('#compassBtn') == (name == 'mobil') and (name == 'desktop' or pg.inner_text('#compassTxt') in ('Kompass', 'Väntar …')), f'{name}: kompassen syns på telefon redan innan den fått en riktning, inte på dator')

        # ---- Vind ----
        check(pg.is_visible('#windChip') and len(meteo) >= 1, f'{name}: vinden är påslagen från början')
        if name == 'mobil':
            # Appen ritar ända ned bakom Androids navigeringsfält (iPhone: listen nertill). Panelen blir då högre (--sab),
            # och vind, plusknapp och placering ska fortfarande ligga ovanför den.
            js = "(() => { const b = id => document.getElementById(id).getBoundingClientRect(), p = b('panel'); return {top:p.top, h:p.height, bottom:p.bottom, vh:innerHeight, wind:b('windChip').bottom, fab:b('btnAdd').bottom}; })()"
            ra = {}
            for sab in ('0px', '48px'):
                pg.evaluate(f"document.documentElement.style.setProperty('--sab', '{sab}'); __fk.setSheet('peek', true)"); pg.wait_for_timeout(400)
                ra[sab] = r = pg.evaluate(js)
                check(r['wind'] <= r['top'] - 4 and r['fab'] <= r['top'] - 4 and abs(r['bottom'] - r['vh']) < 1, f'{name}: med {sab} nedre kant ligger vind och plusknapp ovanför panelen ({r})')
            check(abs(ra['48px']['h'] - ra['0px']['h'] - 48) < 1, f'{name}: panelen blir lika mycket högre som den nedre kanten ({ra})')
            pg.evaluate("document.documentElement.style.removeProperty('--sab'); __fk.setSheet('peek', true)"); pg.wait_for_timeout(300)
        check(pg.locator('path.wind-sector').count() == 0, f'{name}: inget gult vindområde, bara pilar')
        pg.click('#btnLayers'); pg.wait_for_timeout(200)
        check(pg.is_checked('#popWind'), f'{name}: Vindriktning är ibockad från början')
        pg.uncheck('#popWind'); pg.wait_for_timeout(300)
        check(not pg.is_visible('#windChip') and pg.evaluate('__fk.state().settings.wind') is False, f'{name}: vinden går att stänga av och valet sparas')
        meteo.clear(); pg.evaluate('__fk.wind.data = null')
        pg.check('#popWind'); pg.wait_for_timeout(800)
        chip = pg.inner_text('#windChip')
        check(len(meteo) == 1 and 'current=wind_speed_10m,wind_direction_10m,wind_gusts_10m' in meteo[0] and 'wind_speed_unit=ms' in meteo[0], f'{name}: vinden hämtas från Open-Meteo i m/s')
        check(pg.is_visible('#windChip') and 'SV' in chip and '4,2 m/s' in chip and 'byar 7,5' in chip, f'{name}: vindetiketten visar riktning, styrka och byar: {chip}')
        check('Vind från SV' in pg.inner_text('#windNote'), f'{name}: lagermenyn visar vinden: {pg.inner_text("#windNote")}')
        lp = pg.evaluate("(() => { const p = document.getElementById('layerPop'), r = p.getBoundingClientRect(); p.scrollTop = 9999; return {bottom:r.bottom, vh:innerHeight, scroll:p.scrollTop, over:p.scrollHeight > p.clientHeight}; })()")
        check(lp['bottom'] <= lp['vh'] and (not lp['over'] or lp['scroll'] > 0), f'{name}: lagermenyn får plats på skärmen och går att scrolla ({lp})')
        pg.keyboard.press('Escape')
        pg.evaluate('__fk.map.panBy([150, 90], {animate:false})'); pg.wait_for_timeout(200)
        check(pg.locator('path.wind-sector').count() == 0, f'{name}: när kartan flyttas utan position dyker inget gult område upp')
        # pilarna rör sig
        f0 = pg.evaluate('__fk.wind.frames || 0'); h0 = pg.evaluate("(() => { const c = document.querySelector('canvas.wind-arrows'); return c.toDataURL().length + ':' + c.toDataURL().slice(-200); })()")
        pg.wait_for_timeout(600)
        f1 = pg.evaluate('__fk.wind.frames || 0'); h1 = pg.evaluate("(() => { const c = document.querySelector('canvas.wind-arrows'); return c.toDataURL().length + ':' + c.toDataURL().slice(-200); })()")
        check(4 <= f1 - f0 <= 8 and h0 != h1, f'{name}: pilarna ritas om tio gånger i sekunden och rör sig ({f1 - f0} bilder på 0,6 s)')
        # Medan kartlagermenyn är öppen står pilarna still (annars flimrar menyn på en del telefoner)
        pg.click('#btnLayers'); pg.wait_for_timeout(300)
        f2 = pg.evaluate('__fk.wind.frames || 0'); pg.wait_for_timeout(700); f3 = pg.evaluate('__fk.wind.frames || 0')
        pg.keyboard.press('Escape'); pg.wait_for_timeout(800); f4 = pg.evaluate('__fk.wind.frames || 0')
        check(f3 == f2 and f4 - f3 >= 4, f'{name}: medan kartlagermenyn är öppen står pilarna still, sedan rör de sig igen ({f3 - f2} och {f4 - f3} bilder)')
        px = pg.evaluate("""(() => { const c = document.querySelector('canvas.wind-arrows'), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data;
            let n = 0, a = 0; for(let i = 3; i < d.length; i += 4){ if(d[i]){ n++; a = Math.max(a, d[i]); } } return {n, a, blue: d.findIndex((v, i) => i % 4 === 2 && v > 150 && d[i + 1] > 0)}; })()""")
        op = pg.evaluate("getComputedStyle(document.querySelector('canvas.wind-arrows')).opacity")
        check(px['n'] > 200 and 0.4 <= float(op) <= 0.7, f'{name}: blå pilar ritas, lite genomskinliga (genomskinlighet {op})')
        quads = pg.evaluate("""(() => { const c = document.querySelector('canvas.wind-arrows'), g = c.getContext('2d'), w = c.width, h = c.height;
            return [[0, 0], [w / 2, 0], [0, h / 2], [w / 2, h / 2]].map(([x, y]) => { const d = g.getImageData(x, y, w / 2, h / 2).data; let n = 0; for(let i = 3; i < d.length; i += 4) if(d[i]) n++; return n; }); })()""")
        check(min(quads) > 50, f'{name}: pilarna täcker hela kartan (pixlar per fjärdedel {quads})')
        # inget gult område, inte heller med känd position: pilarna räcker
        pg.evaluate('__fk.showMe(58.7200, 14.6000, 8)'); pg.wait_for_timeout(300)
        check(pg.locator('path.wind-sector').count() == 0 and not pg.evaluate("document.querySelector('canvas.wind-arrows').hidden"), f'{name}: med känd position visas bara de blå pilarna, inget gult område')
        pg.click('#btnLayers'); pg.wait_for_timeout(200); pg.uncheck('#popWind'); pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
        check(not pg.is_visible('#windChip') and pg.locator('path.wind-sector').count() == 0 and pg.evaluate("document.querySelector('canvas.wind-arrows').hidden"), f'{name}: vinden går att stänga av')

        # ---- Riktningen jag tittar åt ----
        pg.evaluate('__fk.showMe(58.7200, 14.6000, 8)'); pg.wait_for_timeout(200)
        check(pg.locator('.me-icon .me-cone').count() == 1 and not pg.is_visible('.me-icon .me-cone'), f'{name}: ingen riktningspil innan kompassen ger något')
        pg.evaluate('__fk.startCompass()')
        pg.evaluate("window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', {alpha: 90, beta: 0, gamma: 0, absolute: true}))"); pg.wait_for_timeout(200)
        rot = pg.evaluate("document.querySelector('.me-icon .me-cone').style.transform")
        check(pg.is_visible('.me-icon .me-cone') and rot == 'rotate(270deg)', f'{name}: Android-kompass (alpha 90) ger en pil mot väster: {rot}')
        pg.evaluate("(() => { const e = new Event('deviceorientation'); Object.defineProperty(e, 'webkitCompassHeading', {value: 45}); window.dispatchEvent(e); })()"); pg.wait_for_timeout(200)
        rot = pg.evaluate("document.querySelector('.me-icon .me-cone').style.transform")
        check(rot == 'rotate(45deg)', f'{name}: iPhone-kompass (45°) ger en pil mot nordost: {rot}')
        pg.evaluate('__fk.showMe(58.7201, 14.6001, 8)'); pg.wait_for_timeout(150)
        check(pg.evaluate("document.querySelector('.me-icon .me-cone').style.transform") == 'rotate(45deg)', f'{name}: pilen ligger kvar när positionen uppdateras')
        # ---- Kompassen uppe till vänster ----
        r0 = pg.evaluate('__fk.compassState().rot')
        pg.evaluate("window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', {alpha: 90, beta: 0, gamma: 0, absolute: true}))"); pg.wait_for_timeout(200)
        cs = pg.evaluate('__fk.compassState()'); txt = pg.inner_text('#compassTxt'); r1 = cs['rot']
        check(pg.is_visible('#compassBtn') and txt == 'V 270°' and round((-cs['rot']) % 360) == 90 and abs(r1 - r0) <= 180, f'{name}: kompassen visar att telefonen pekar mot väster: {txt}, rosen vriden {(-cs["rot"]) % 360:.0f}°')
        pg.evaluate("(() => { const e = new Event('deviceorientation'); Object.defineProperty(e, 'webkitCompassHeading', {value: 10}); window.dispatchEvent(e); })()"); pg.wait_for_timeout(200)
        cs = pg.evaluate('__fk.compassState()')
        check(pg.inner_text('#compassTxt') == 'N 10°' and abs(cs['rot'] - r1 - 100) < 1e-6, f'{name}: från väster till norr vrids rosen kortaste vägen, 100° medurs (rot {r1} -> {cs["rot"]})')
        # i bakgrunden lyssnar kompassen inte
        hide=lambda h: pg.evaluate(f"(() => {{ Object.defineProperty(document, 'hidden', {{configurable:true, get:() => {'true' if h else 'false'}}}); document.dispatchEvent(new Event('visibilitychange')); }})()")
        hide(True)
        pg.evaluate("window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', {alpha: 90, beta: 0, gamma: 0, absolute: true}))"); pg.wait_for_timeout(200)
        check(pg.evaluate('__fk.compass.listening') is False and pg.inner_text('#compassTxt') == 'N 10°', f'{name}: i bakgrunden tar kompassen inte emot riktningar')
        hide(False)
        pg.evaluate("window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', {alpha: 90, beta: 0, gamma: 0, absolute: true}))"); pg.wait_for_timeout(200)
        check(pg.evaluate('__fk.compass.listening') is True and pg.inner_text('#compassTxt') == 'V 270°', f'{name}: när appen syns igen lyssnar kompassen igen')
        pg.click('#btnLayers'); pg.wait_for_timeout(200)
        pg.evaluate("window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', {alpha: 180, beta: 0, gamma: 0, absolute: true}))"); pg.wait_for_timeout(200)
        still = pg.inner_text('#compassTxt')
        pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
        pg.evaluate("window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', {alpha: 180, beta: 0, gamma: 0, absolute: true}))"); pg.wait_for_timeout(200)
        check(still == 'V 270°' and pg.inner_text('#compassTxt') == 'S 180°', f'{name}: medan kartlagermenyn är öppen står kompassen still, sedan vrider den sig igen ({still} → {pg.inner_text("#compassTxt")})')
        pg.evaluate("(() => { delete document.hidden; })()")
        # ---- Nattläge ----
        sh0 = pg.evaluate('__fk.sheet()'); settings(pg)
        check(pg.locator('#paneInst #popNight').is_visible() and pg.inner_text('#pTitle') == 'Inställningar', f'{name}: Nattläge finns under Inställningar')
        pg.check('#popNight'); pg.wait_for_timeout(200)
        pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
        night = pg.evaluate("(() => ({theme: document.documentElement.dataset.theme, blend: getComputedStyle(document.body, '::after').mixBlendMode, bg: getComputedStyle(document.body, '::after').backgroundColor, pe: getComputedStyle(document.body, '::after').pointerEvents, saved: JSON.parse(localStorage.getItem('faltkartan.v1')).settings.night}))()")
        check(night == {'theme': 'night', 'blend': 'multiply', 'bg': 'rgb(255, 0, 0)', 'pe': 'none', 'saved': True}, f'{name}: nattläget gör allt rött och mörkt, och sparas ({night})')
        os.makedirs(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shots'), exist_ok=True)
        pg.screenshot(path=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shots', f'night_{name}.png'))
        settings(pg)
        pg.uncheck('#popNight'); pg.wait_for_timeout(200)
        pg.evaluate(f"__fk.setTab('jakt'); __fk.setSheet('{sh0}', true)"); pg.wait_for_timeout(300)
        check(pg.evaluate("document.documentElement.dataset.theme") is None and pg.evaluate("getComputedStyle(document.body, '::after').mixBlendMode") == 'normal', f'{name}: nattläget går att stänga av')
        db = pg.locator('#compassBtn').bounding_box(); cb = pg.locator('#btnLayers').bounding_box()
        check(db['x'] + db['width'] < cb['x'] and db['y'] < 40, f'{name}: kompassen ligger uppe till vänster, fri från knapparna {db}')
        os.makedirs(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shots'), exist_ok=True)
        pg.screenshot(path=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shots', f'compass_{name}.png'))
        if name == 'mobil':
            pg.evaluate("__fk.setSheet('full', true)"); pg.wait_for_timeout(300)
            check(not pg.is_visible('#compassBtn'), 'mobil: kompassen döljs när panelen är utdragen, så att den inte krockar med vinden')
            pg.evaluate("__fk.setSheet('peek', true)"); pg.wait_for_timeout(300)
            check(pg.is_visible('#compassBtn'), 'mobil: kompassen kommer tillbaka när panelen fälls ned')
        pg.click('#btnLayers'); pg.wait_for_timeout(200)
        check(pg.is_checked('#popCompass'), f'{name}: Kompass är påslagen i lagermenyn')
        pg.uncheck('#popCompass'); pg.wait_for_timeout(100)
        check(not pg.is_visible('#compassBtn'), f'{name}: kompassen går att stänga av')
        pg.check('#popCompass'); pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
        check(pg.is_visible('#compassBtn'), f'{name}: och slå på igen')

        # ---- Kryss med avståndsringar (utan känd position) ----
        pg.evaluate('__fk.forgetMe()')
        check(pg.locator('path.me-ring').count() == 0, f'{name}: inga ringar runt mig utan känd position')
        pg.evaluate('__fk.map.panBy([60, 40], {animate:false})'); pg.wait_for_timeout(200)
        check(pg.is_visible('.pancross .pc-x') and pg.locator('.pc-ring').count() == 3, f'{name}: krysset med tre avståndsringar visas när kartan flyttas')
        mb = pg.locator('#map').bounding_box(); xb = pg.locator('.pc-x').bounding_box()
        check(abs(xb['x'] + xb['width'] / 2 - (mb['x'] + mb['width'] / 2)) < 2 and abs(xb['y'] + xb['height'] / 2 - (mb['y'] + mb['height'] / 2)) < 2, f'{name}: krysset sitter mitt på kartan')
        rl = pg.locator('.pc-rl').all_inner_texts()
        # ringarnas radie ska stämma med kartans skala: avståndet till en punkt på ringen = etiketten
        ok = pg.evaluate("""(() => { const r = document.querySelectorAll('.pc-ring')[0], b = r.getBoundingClientRect(), c = __fk.map.getContainer().getBoundingClientRect();
            const ctr = __fk.map.containerPointToLatLng([b.left + b.width / 2 - c.left, b.top + b.height / 2 - c.top]), edge = __fk.map.containerPointToLatLng([b.right - c.left, b.top + b.height / 2 - c.top]);
            return __fk.distM(ctr, edge); })()""")
        lab = rl[0].replace(' ', ' ')
        want = float(lab.split()[0].replace(',', '.')) * (1000 if 'km' in lab else 1)
        check(abs(ok - want) / want < 0.03, f'{name}: första ringen är {lab} (uppmätt {ok:.0f} m)')
        check(not pg.is_visible('.pc-label') and pg.evaluate('__fk.panLine()') is None, f'{name}: utan position ingen linje och inget avstånd från dig')
        pg.wait_for_timeout(3000)
        # ---- Med känd position: linje från mig till krysset i stället för ringar ----
        pg.evaluate('__fk.map.setView([58.7200, 14.6000], 16, {animate:false})')
        pg.evaluate('__fk.showMe(58.7200, 14.6000, 8)'); pg.wait_for_timeout(200)
        pg.evaluate('__fk.map.panBy([70, -90], {animate:false})'); pg.wait_for_timeout(200)
        check(pg.is_visible('.pancross .pc-x') and pg.locator('.pc-ring').count() == 0, f'{name}: med känd position visas krysset utan avståndsringar')
        ln = pg.evaluate("(() => { const l = __fk.panLine(); if(!l) return null; const p = l.getLatLngs(), c = __fk.crossLatLng(); return {a:[p[0].lat, p[0].lng], b:[p[1].lat - c.lat, p[1].lng - c.lng], dash:l.options.dashArray, w:l.options.weight, vis:!!l._path && l._path.isConnected}; })()")
        check(ln is not None and ln['a'] == [58.72, 14.6] and max(abs(ln['b'][0]), abs(ln['b'][1])) < 1e-9 and ln['vis'], f'{name}: linjen går från min position till krysset {ln}')
        check(ln is not None and ln['dash'] and ln['w'] <= 2, f'{name}: linjen är tunn och streckad {ln and (ln["dash"], ln["w"])}')
        lbl = pg.inner_text('.pc-label').replace('\u00a0', ' '); dist = pg.evaluate('__fk.distM({lat:58.72, lng:14.60}, __fk.crossLatLng())')
        check(lbl.startswith(f'{round(dist)} m från dig'), f'{name}: avståndet visas i hela meter: {lbl} (exakt {dist:.1f} m)')
        fd = [pg.evaluate('m => __fk.fmtDist(m).replace(/\u00a0/g, " ")', m) for m in (7.4, 347.6, 1234.2, 9999.4, 12345)]
        check(fd == ['7 m', '348 m', '1 234 m', '9 999 m', '12,3 km'], f'{name}: avstånd avrundas till hela meter {fd}')
        pg.wait_for_timeout(3000)
        check(not pg.is_visible('.pancross .pc-x') and pg.evaluate('__fk.panLine()') is None, f'{name}: krysset och linjen försvinner en stund efter att kartan stannat')
        # ---- Avståndsringar runt min position, hela tiden ----
        r16 = pg.evaluate('__fk.meRings()')
        check(len(r16) >= 2 and max(r16) <= 500 and pg.locator('path.me-ring').count() == len(r16), f'{name}: ringar runt min position ligger kvar när krysset försvunnit {r16}')
        ring = pg.evaluate("""(() => { const p = document.querySelector('path.me-ring').getBoundingClientRect(), c = __fk.map.getContainer().getBoundingClientRect();
            const ctr = __fk.map.containerPointToLatLng([p.left + p.width / 2 - c.left, p.top + p.height / 2 - c.top]), edge = __fk.map.containerPointToLatLng([p.right - c.left, p.top + p.height / 2 - c.top]);
            return {d: __fk.distM({lat:58.72, lng:14.60}, ctr), r: __fk.distM(ctr, edge)}; })()""")
        check(ring['d'] < 3 and abs(ring['r'] - r16[0]) / r16[0] < 0.05, f'{name}: första ringen ligger runt min position med rätt radie {ring} (väntat {r16[0]} m)')
        labels = [t.replace(' ', ' ') for t in pg.locator('.me-rl').all_inner_texts()]
        check(labels == [f'{r} m' for r in r16], f'{name}: ringarna har avstånd utskrivet {labels}')
        pg.evaluate('__fk.map.setZoom(18, {animate:false})'); pg.wait_for_timeout(200)
        r18 = pg.evaluate('__fk.meRings()')
        pg.evaluate('__fk.map.setZoom(13, {animate:false})'); pg.wait_for_timeout(200)
        r13 = pg.evaluate('__fk.meRings()')
        check(max(r18) < max(r16) and r18[0] < r16[0] and r13 and max(r13) == 500 and r13[0] >= r16[0], f'{name}: ringarna anpassas efter zoomen, högst 500 m: z18 {r18}, z16 {r16}, z13 {r13}')
        mx = max(max(pg.evaluate(f'__fk.meRingRadii(58.72, {z})') or [0]) for z in range(8, 20))
        check(mx <= 500, f'{name}: ingen ring längre än 500 m på någon zoomnivå ({mx} m)')
        pg.evaluate('__fk.map.setZoom(16, {animate:false})'); pg.wait_for_timeout(200)
        pg.click('#btnLayers'); pg.wait_for_timeout(200)
        check(pg.is_checked('#popMeRings'), f'{name}: Avståndsringar runt mig är påslaget från början')
        pg.uncheck('#popMeRings'); pg.wait_for_timeout(100)
        check(pg.locator('path.me-ring').count() == 0 and pg.evaluate('__fk.meRings()') == [], f'{name}: ringarna går att stänga av i lagermenyn')
        pg.check('#popMeRings'); pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
        check(pg.locator('path.me-ring').count() > 0, f'{name}: och slå på igen')
        pg.click('#btnAdd'); pg.wait_for_timeout(400); pg.evaluate('__fk.map.panBy([30, 0], {animate:false})'); pg.wait_for_timeout(200)
        check(not pg.is_visible('.pancross .pc-x'), f'{name}: inget extra kryss när man placerar en nål')
        pg.click('#placeCancel'); pg.wait_for_timeout(300)

        # ---- Mäta ----
        pg.click('#btnMeasure'); pg.wait_for_timeout(500)
        check(pg.is_visible('#measurebar') and pg.is_visible('.pancross .pc-x') and pg.get_attribute('#btnMeasure', 'aria-pressed') == 'true' and pg.is_disabled('#mUndo'), f'{name}: mätläget öppnas med kryss')
        cp = pg.evaluate('__fk.crossPoint()'); mb = pg.locator('#map').bounding_box(); xb = pg.locator('.pc-x').bounding_box(); bb = pg.locator('#measurebar').bounding_box()
        check(abs(xb['y'] + xb['height'] / 2 - (mb['y'] + cp['y'])) < 2 and xb['y'] + xb['height'] < bb['y'], f'{name}: i mätläget ligger krysset ovanför mätfältet')
        a = pg.evaluate('__fk.crossLatLng()'); pg.click('#mAdd'); pg.wait_for_timeout(150)
        pg.evaluate('__fk.map.panBy([120, -80], {animate:false})'); pg.wait_for_timeout(200)
        c = pg.evaluate('__fk.crossLatLng()'); d1 = pg.evaluate('([a, b]) => __fk.distM(a, b)', [a, c])
        txt = pg.inner_text('#measureText').replace(' ', ' ')
        check(lines(pg, '#d9520e') >= 2, f'{name}: linje från punkten till krysset')
        want = pg.evaluate("m => __fk.fmtDist(m).replace(/\\u00a0/g, ' ')", d1)
        check(want in txt, f'{name}: avståndet till krysset visas: {txt.splitlines()[0]} (väntat {want})')
        pg.click('#mAdd'); pg.wait_for_timeout(150)
        pg.evaluate('__fk.map.panBy([-60, 100], {animate:false})'); pg.wait_for_timeout(200)
        m = pg.evaluate('__fk.measure().pts.map(p => ({lat:p.lat, lng:p.lng}))'); e = pg.evaluate('__fk.crossLatLng()')
        tot = pg.evaluate('([a, b]) => __fk.distM(a, b)', [m[0], m[1]])
        check(len(m) == 2 and abs(tot - d1) < 0.5 and 'mellan punkterna' in pg.inner_text('#measureText'), f'{name}: två punkter, avståndet mellan dem {tot:.0f} m')
        pg.click('#mUndo'); pg.wait_for_timeout(100)
        check(len(pg.evaluate('__fk.measure().pts')) == 1, f'{name}: Ångra tar bort den senaste punkten')
        pg.wait_for_timeout(3000)
        check(pg.is_visible('.pancross .pc-x'), f'{name}: krysset ligger kvar i mätläget')
        pg.evaluate('__fk.map.fire("contextmenu", {latlng: __fk.map.getCenter()})'); pg.wait_for_timeout(200)
        check(not pg.is_visible('#pinForm'), f'{name}: långt tryck i mätläget öppnar inte nålformuläret')
        pg.click('#mClose'); pg.wait_for_timeout(300)
        check(pg.is_hidden('#measurebar') and pg.evaluate('__fk.measure()') is None and lines(pg, '#d9520e') == 0 and not pg.is_visible('.pancross .pc-x'), f'{name}: Klar stänger mätningen och tar bort linjen')
        check(not errs, f'{name}: inga JS-fel {errs[:2]}')
        ctx.close()
    # ---- Sparläge vid lågt batteri (där webbläsaren berättar batterinivån, t.ex. Android) ----
    ctx = context(br, viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True); ctx.route('**/*', route)
    ctx.add_init_script("navigator.getBattery = () => Promise.resolve({level: 0.15, charging: false, addEventListener(){}})")
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(APP); pg.wait_for_timeout(2500)
    fps = lambda: (lambda f0: (pg.wait_for_timeout(1000), pg.evaluate('__fk.wind.frames || 0') - f0)[1])(pg.evaluate('__fk.wind.frames || 0'))
    full = fps()
    check(7 <= full <= 11, f'mobil: utan sparläge ritas vindpilarna om tio gånger i sekunden ({full}/s)')
    pg.evaluate('__fk.power.touch = 0; __fk.powerUpdate()'); pg.wait_for_timeout(200)
    check(pg.evaluate('__fk.power.on') and pg.evaluate('__fk.power.reason') == 'battery' and 'lågt batteri' in pg.inner_text('#powerChip'), 'mobil: under 20 % batteri går appen i sparläge och visar det')
    slow = fps()
    check(7 <= slow <= 11, f'mobil: i sparläget ritas vindpilarna också om tio gånger i sekunden ({slow}/s mot {full}/s)')
    pg.mouse.click(200, 400); pg.wait_for_timeout(200)
    check(not pg.evaluate('__fk.power.on') and pg.is_hidden('#powerChip'), 'mobil: ett tryck på skärmen ger full fart en stund')
    pg.evaluate('__fk.power.touch = 0; __fk.state().settings.powerSave = false; __fk.powerUpdate()')
    check(not pg.evaluate('__fk.power.on'), 'mobil: sparläget går att stänga av i inställningarna')
    check(not errs, f'sparläge: inga JS-fel {errs[:2]}')
    ctx.close()
    # ---- Nålarnas utseende: stil, storlek och synlighet (Inställningar) ----
    ctx = context(br, viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True); ctx.route('**/*', route)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(APP); pg.wait_for_timeout(1500)
    pg.evaluate("__fk.setSheet('min', true); __fk.map.setView([58.7183, 14.6100], 14, {animate:false})"); pg.wait_for_timeout(600)
    # Var nålens svg ligger i förhållande till platsen (bildpunkter på kartan), för den första synliga nålen
    geo = """(() => { let m = null; __fk.map.eachLayer(l => { if(!m && l.pinId && l.getElement()) m = l; });
      const el = m.getElement(), svg = el.querySelector('svg'), r = svg.getBoundingClientRect(), b = el.getBoundingClientRect(), c = __fk.map.getContainer().getBoundingClientRect(),
            pt = __fk.map.latLngToContainerPoint(m.getLatLng());
      return {cls:svg.getAttribute('class'), w:r.width, h:r.height, cx:r.left + r.width / 2 - c.left - pt.x, top:r.top - c.top - pt.y, bottom:r.bottom - c.top - pt.y,
              boxW:b.width, op:getComputedStyle(svg).opacity, n:document.querySelectorAll('.pin-icon').length}; })()"""
    g = pg.evaluate(geo); n0 = g['n']
    check(g['cls'] == 'pin-svg ps-fill' and g['w'] == 30 and g['h'] == 40 and abs(g['cx']) <= 1 and abs(g['bottom'] - 1) <= 1 and pg.evaluate('__fk.state().settings.pinLook') is None,
          f'nålar: från början fyllda nålar, 30×40, spetsen på platsen ({g})')
    settings(pg)
    check(pg.locator('#pinLooks .pin-look').count() == 4 and pg.locator('#pinLooks input:checked').get_attribute('value') == 'fill' and pg.input_value('#pinSize') == '100' and pg.input_value('#pinOp') == '100' and pg.is_disabled('#pinLookReset'),
          'nålar: Inställningar har fyra stilar, storlek 100 % och synlighet 100 %')
    pg.locator('#pinLooks .pin-look', has_text='Ihålig').click(); pg.wait_for_timeout(200)
    g = pg.evaluate(geo)
    check(g['cls'] == 'pin-svg ps-hollow' and pg.evaluate("document.querySelector('.pin-icon .ps-hollow path:nth-of-type(2)').getAttribute('fill')") == 'none' and abs(g['bottom'] - 1) <= 1 and g['n'] == n0,
          'nålar: Ihålig nål ritar bara kanten, med spetsen kvar på platsen')
    pg.locator('#pinLooks .pin-look', has_text='Ring').click(); pg.wait_for_timeout(200)
    g = pg.evaluate(geo)
    check(g['cls'] == 'pin-svg ps-ring' and g['w'] == 30 and abs(g['cx']) <= 1 and abs(g['top'] + 15) <= 1 and abs(g['bottom'] - 15) <= 1 and pg.evaluate('__fk.state().settings.pinLook.style') == 'ring',
          f'nålar: Ring ligger mitt på platsen ({g})')
    pg.fill('#pinSize', '150'); pg.wait_for_timeout(200)
    g = pg.evaluate(geo)
    check(g['w'] == 45 and abs(g['cx']) <= 1 and abs(g['top'] + 22.5) <= 1 and pg.inner_text('#pinSizeTxt') == '150 %', f'nålar: storlek 150 % ger en ring på 45 px, fortfarande mitt på platsen ({g["w"]})')
    pg.fill('#pinOp', '50'); pg.wait_for_timeout(200)
    g = pg.evaluate(geo)
    check(g['op'] == '0.5' and pg.evaluate("getComputedStyle(document.querySelector('.pin-label')).opacity") == '1' and pg.inner_text('#pinOpTxt') == '50 %',
          'nålar: synlighet 50 % gör nålarna halvt genomskinliga men inte namnen')
    pg.locator('#pinLooks .pin-look', has_text='Liten prick').click(); pg.wait_for_timeout(200)
    g = pg.evaluate(geo)
    check(g['cls'] == 'pin-svg ps-dot' and g['w'] == 24 and g['boxW'] == 26 and abs(g['cx']) <= 1 and g['op'] == '0.5', f'nålar: liten prick 24 px med en tryckyta på 26 px ({g})')
    check(pg.evaluate("getComputedStyle(__fk.map.getContainer()).getPropertyValue('--pin-top').trim()") == '12px' and pg.evaluate('__fk.pinGeom().head') == 0,
          'nålar: skyttarnas namn i jaktplanen läggs ovanför pricken (--pin-top)')
    pg.evaluate("__fk.map.closePopup(); __fk.setSheet('min', true)"); pg.wait_for_timeout(300)
    pg.locator('.pin-icon').first.click(); pg.wait_for_timeout(300)
    check(pg.is_visible('.leaflet-popup .pp'), 'nålar: ett tryck på en prick öppnar nålen')
    pg.reload(); pg.wait_for_timeout(1500)
    g = pg.evaluate(geo)
    check(g['cls'] == 'pin-svg ps-dot' and g['w'] == 24 and g['op'] == '0.5' and pg.evaluate('__fk.state().settings.pinLook') == {'style': 'dot', 'size': 1.5, 'op': 0.5},
          'nålar: utseendet finns kvar efter omladdning')
    pg.evaluate("__fk.setPinLook({style:'fill', size:1})")
    check(pg.evaluate('__fk.pinGeom().head') == 24.5 and pg.evaluate("getComputedStyle(__fk.map.getContainer()).getPropertyValue('--pin-top').trim()") == '39px', 'nålar: fylld nål i 100 % har samma mått som förut')
    settings(pg)
    pg.click('#pinLookReset'); pg.wait_for_timeout(200)
    g = pg.evaluate(geo)
    check(g['cls'] == 'pin-svg ps-fill' and g['w'] == 30 and g['op'] == '1' and pg.evaluate('__fk.state().settings.pinLook') is None and pg.is_disabled('#pinLookReset'),
          'nålar: Återställ ger fyllda nålar i full storlek och synlighet')
    check(pg.evaluate("__fk.setPinLook({style:'ring', size:9, op:0}), __fk.pinLook()") == {'style': 'ring', 'size': 1.6, 'op': 1}
          and pg.evaluate("__fk.state().settings.pinLook = {style:'x', size:'a', op:0.1}, __fk.pinLook()") == {'style': 'fill', 'size': 1, 'op': 0.3},
          'nålar: ogiltiga värden begränsas till 60–160 % och 30–100 %')
    # ---- Namnen på nålarna: bakgrund och synlighet ----
    pg.evaluate("__fk.map.setView([58.7183, 14.6100], 15, {animate:false})"); pg.wait_for_timeout(400)
    lbl = "(() => { const e = document.querySelector('.pin-label'), c = getComputedStyle(e); return {show:c.display, bg:c.backgroundColor, sh:c.boxShadow, ts:c.textShadow, op:c.opacity}; })()"
    l = pg.evaluate(lbl)
    check(l['show'] == 'block' and l['bg'] == 'rgba(255, 255, 255, 0.88)' and l['sh'] != 'none' and l['op'] == '1' and pg.evaluate('__fk.state().settings.lblLook') is None, f'namn: från början med vit bakgrund och fullt synliga ({l})')
    if not pg.is_visible('#paneInst'): settings(pg)
    check(pg.locator('#lblLooks .pin-look').count() == 3 and pg.locator('#lblLooks input:checked').get_attribute('value') == 'full' and pg.input_value('#lblOp') == '100', 'namn: Inställningar har Hel, Tonad och Ingen bakgrund, och synlighet 100 %')
    pg.locator('#lblLooks .pin-look', has_text='Tonad').click(); pg.wait_for_timeout(200)
    l = pg.evaluate(lbl)
    check(l['bg'] == 'rgba(255, 255, 255, 0.5)' and l['sh'] == 'none' and not pg.is_disabled('#pinLookReset'), f'namn: tonad bakgrund ({l})')
    pg.locator('#lblLooks .pin-look', has_text='Ingen').click(); pg.wait_for_timeout(200)
    l = pg.evaluate(lbl)
    check(l['bg'] == 'rgba(0, 0, 0, 0)' and l['sh'] == 'none' and l['ts'] != 'none', f'namn: utan bakgrund, med en ljus kant runt texten ({l})')
    pg.fill('#lblOp', '50'); pg.wait_for_timeout(200)
    l = pg.evaluate(lbl)
    check(l['op'] == '0.5' and pg.inner_text('#lblOpTxt') == '50 %' and pg.evaluate("getComputedStyle(document.querySelector('.pin-icon svg')).opacity") == '1', 'namn: synlighet 50 % tonar ned namnen men inte nålarna')
    check(pg.evaluate("document.querySelector('#lblLooks .lbl-demo.lbl-none').style.opacity") == '0.5', 'namn: förhandsvisningen i Inställningar visar valet')
    pg.reload(); pg.wait_for_timeout(1500); pg.evaluate("__fk.setSheet('min', true); __fk.map.setView([58.7183, 14.6100], 15, {animate:false})"); pg.wait_for_timeout(400)
    l = pg.evaluate(lbl)
    check(l['bg'] == 'rgba(0, 0, 0, 0)' and l['op'] == '0.5' and pg.evaluate('__fk.state().settings.lblLook') == {'bg': 'none', 'op': 0.5}, f'namn: valet finns kvar efter omladdning ({l})')
    check(pg.evaluate("__fk.setLblLook({bg:'x', op:7}), __fk.lblLook()") == {'bg': 'full', 'op': 1} and pg.evaluate('__fk.state().settings.lblLook') is None, 'namn: ogiltiga värden ger hel bakgrund och 100 %, och då sparas inget')
    pg.evaluate("__fk.setLblLook({bg:'dim', op:0.7})")
    settings(pg); pg.click('#pinLookReset'); pg.wait_for_timeout(200)
    l = pg.evaluate(lbl)
    check(l['bg'] == 'rgba(255, 255, 255, 0.88)' and l['op'] == '1' and pg.evaluate('__fk.state().settings.lblLook') is None and pg.is_disabled('#pinLookReset'), 'namn: Återställ ger namnen vit bakgrund igen')
    check(not errs, f'nålar: inga JS-fel {errs[:2]}')
    ctx.close()
    # ---- Inställningar, Svampkartan och tangentbordet ----
    ctx = context(br, viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True); ctx.route('**/*', route)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(APP); pg.wait_for_timeout(1500)
    pg.click('#btnLayers'); pg.wait_for_timeout(200)
    moved = ['popPlan', 'popNight', 'popPower', 'popDiag', 'popTrailRec', 'pinLooks', 'lblLooks', 'pinSize', 'pinOp', 'lblOp', 'pinLookReset']
    check(pg.evaluate(f"{moved}.every(id => document.querySelector('#paneInst #' + id) && !document.querySelector('#layerPop #' + id))")
          and pg.locator('#layerPop #popSvamp').count() == 0 and pg.locator('#layerPop #trailMin').count() == 1 and pg.locator('#layerPop #popWind').count() == 1,
          'Kartlager har bara kartlagren: jaktplan, nattläge, spår, sparläge, nålarnas utseende och felsökning ligger under Inställningar, svampkartan har ingen ruta')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    pg.evaluate('(() => { __fk.acct.tester = true; __fk.renderAll(); })()')   # svampkartan finns bara för ägaren och testare
    pg.click('#btnMenu'); pg.wait_for_timeout(150)
    check(pg.inner_text('#tab-svamp') == 'Svampkartan' and pg.inner_text('#tab-installningar') == 'Inställningar', 'sidomenyn har Svampkartan och Inställningar')
    pg.click('#tab-svamp'); pg.wait_for_timeout(250)
    check(pg.inner_text('#pTitle') == 'Svampkartan' and pg.is_visible('#svampToggle'), 'Svampkartan slås på och av i sin egen flik')
    settings(pg)
    pg.check('#popPower'); pg.wait_for_timeout(100); pg.uncheck('#popPower'); pg.wait_for_timeout(100)
    check(pg.evaluate('__fk.state().settings.powerSave') is False, 'Sparläge på passet fungerar från Inställningar')
    pg.locator('#pinLooks .pin-look', has_text='Ring').click(); pg.wait_for_timeout(200)
    check(pg.evaluate('__fk.state().settings.pinLook.style') == 'ring', 'Nålarnas utseende fungerar från Inställningar')
    pg.click('#pinLookReset'); pg.wait_for_timeout(200)
    # Tangentbordet: bara höjden ändras medan man skriver. Då ska panelen, knapparna och kartan stå still.
    lay = """(() => { const m = __fk.map, c = m.getCenter(), p = document.getElementById('panel'), r = p.getBoundingClientRect();
      return {mh: m.getSize().y, lat: +c.lat.toFixed(6), ph: p.style.height, sh: getComputedStyle(document.documentElement).getPropertyValue('--sheet-h').trim(),
              cs: document.documentElement.style.getPropertyValue('--cs'), top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight}; })()"""
    pg.evaluate("__fk.setTab('filter'); __fk.setSheet('full', true)"); pg.wait_for_timeout(400)
    l0 = pg.evaluate(lay)
    pg.focus('#listSearch'); pg.wait_for_timeout(100)
    pg.set_viewport_size({'width': 390, 'height': 500}); pg.wait_for_timeout(500)
    l1 = pg.evaluate(lay)
    check(l1['vh'] == 500 and (l1['mh'], l1['lat'], l1['ph'], l1['sh'], l1['cs']) == (l0['mh'], l0['lat'], l0['ph'], l0['sh'], l0['cs']),
          f'tangentbordet öppnas: kartan, panelen och knapparna räknas inte om ({l0} → {l1})')
    check(l1['top'] >= 0 and l1['bottom'] == 500 and pg.locator('#listSearch').is_visible(), f'tangentbordet öppnas: panelen hålls inom skärmen och sökfältet syns ({l1})')
    pg.set_viewport_size({'width': 390, 'height': 844}); pg.wait_for_timeout(500)
    pg.evaluate('document.activeElement.blur()'); pg.wait_for_timeout(1800)
    l2 = pg.evaluate(lay)
    check(l2 == l0, f'tangentbordet stängs: allt är som innan ({l2})')
    # Ändras höjden av något annat än tangentbordet räknas allt om som förut
    pg.set_viewport_size({'width': 390, 'height': 700}); pg.wait_for_timeout(500)
    l3 = pg.evaluate(lay)
    check(l3['mh'] == 700 and l3['ph'] != l0['ph'], f'utan tangentbord räknas kartan och panelen om när höjden ändras ({l3})')
    pg.focus('#listSearch'); pg.wait_for_timeout(100)
    pg.set_viewport_size({'width': 700, 'height': 390}); pg.wait_for_timeout(500)
    check(pg.evaluate(lay)['mh'] == 390, 'vrids telefonen medan man skriver räknas allt om')
    pg.set_viewport_size({'width': 700, 'height': 300}); pg.wait_for_timeout(500)
    check(pg.evaluate(lay)['mh'] == 390, 'medan man skriver: höjden ändras utan omritning')
    pg.evaluate('document.activeElement.blur()'); pg.wait_for_timeout(1900)
    check(pg.evaluate(lay)['mh'] == 300, 'slutar man skriva och höjden är en annan räknas allt om')
    # Kronvilt och Dovvilt, också för observationer som sparades med de gamla namnen
    names = pg.evaluate("__fk.VILT.filter(v => ['kronhjort', 'dovhjort'].includes(v.id)).map(v => v.name).sort().join()")
    old = pg.evaluate("__fk.heat.data = {x:{a:{sp:'Kronhjort', n:1, lat:1, lng:1, t:Date.now()}, b:{sp:'Dovhjort', n:2, lat:1, lng:1, t:Date.now()}}}, __fk.heatPoints().map(o => o.sp).sort().join()")
    pg.evaluate("__fk.heat.data = {}")
    check(names == 'Dovvilt,Kronvilt' and old == 'Dovvilt,Kronvilt', f'kronhjort och dovhjort heter Kronvilt och Dovvilt, också i värmekartan för gamla observationer ({names}; {old})')
    check(not errs, f'inställningar och tangentbord: inga JS-fel {errs[:2]}')
    ctx.close()
    br.close()
print('\n' + ('ALLA OK' if not fails else f'{len(fails)} FEL: ' + '; '.join(fails)))
sys.exit(1 if fails else 0)
