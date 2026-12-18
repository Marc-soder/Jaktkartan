import json, re, sys, os, urllib.parse
from playwright.sync_api import sync_playwright
from offline import offline, context

B = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(B)
APP = 'file://' + os.path.join(ROOT, 'index.html')
CHROME = os.environ.get('CHROME_PATH') or None
SHOTS = os.path.join(B, 'shots'); os.makedirs(SHOTS, exist_ok=True)
tile = {k: open(os.path.join(B, f'tile_{k}.png'), 'rb').read() for k in ('osm', 'sat', 'dens')}
calls = {'match': 0, 'occ': [], 'density': 0}
fails = []


def nav(pg, tab):
    """Sidomenyn: öppna menyn och välj en sida."""
    pg.click('#btnMenu'); pg.wait_for_timeout(100); pg.click(f'#tab-{tab}'); pg.wait_for_timeout(100)

def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond: fails.append(msg)

def swipe(cdp, x, y, dy, steps=10, dx=0):
    """Ett riktigt fingerdrag (touchstart, touchmove, touchend), så att webbläsaren också kan rulla."""
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
    for i in range(1, steps + 1):
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x + dx * i / steps, 'y': y + dy * i / steps}]})
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})

def route(r):
    u = r.request.url
    if offline(r):
        return
    if 'tile.openstreetmap.org' in u or 'opentopomap' in u:
        return r.fulfill(status=200, body=tile['osm'], content_type='image/png')
    if 'arcgisonline' in u:
        return r.fulfill(status=200, body=tile['sat'], content_type='image/png')
    if 'api.gbif.org/v2/map' in u:
        calls['density'] += 1
        return r.fulfill(status=200, body=tile['dens'], content_type='image/png')
    if 'api.gbif.org/v1/species/match' in u:
        calls['match'] += 1
        name = urllib.parse.parse_qs(urllib.parse.urlparse(u).query).get('name', [''])[0]
        return r.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'},
                         body=json.dumps({'usageKey': 1000 + len(name), 'matchType': 'EXACT', 'scientificName': name}))
    if 'api.gbif.org/v1/occurrence/search' in u:
        q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        calls['occ'].append(q)
        s, n = map(float, q['decimalLatitude'][0].split(','))
        w, e = map(float, q['decimalLongitude'][0].split(','))
        off = int(q['offset'][0]); total = 1000
        res = []
        for i in range(off, min(off + 300, total)):
            res.append({'key': 5000000 + i * 7 + int(q['taxonKey'][0]), 'decimalLatitude': s + (n - s) * ((i * 37) % 100) / 100,
                        'decimalLongitude': w + (e - w) * ((i * 53) % 100) / 100, 'eventDate': '2021-08-1%dT00:00:00' % (i % 10),
                        'coordinateUncertaintyInMeters': 50, 'locality': 'Testskogen', 'datasetName': 'Artportalen (Swedish Species Observation System)'})
        return r.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'},
                         body=json.dumps({'count': total, 'offset': off, 'limit': 300, 'endOfRecords': off + 300 >= total, 'results': res}))
    if u.startswith('file:') or u.startswith('data:'):
        return r.continue_()
    return r.fulfill(status=404, body='')  # inga riktiga nätverksanrop i testerna

with sync_playwright() as p:
    br = p.chromium.launch(executable_path=CHROME, args=['--allow-file-access-from-files'])
    # ---------- Desktop ----------
    ctx = context(br, viewport={'width': 1280, 'height': 820}, accept_downloads=True, color_scheme='light')
    ctx.route('**/*', route)
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    pg.goto(APP); pg.wait_for_timeout(1200)
    n0 = pg.locator('.pin-icon').count()
    check(n0 == 8, f'8 exempelnålar på kartan (fick {n0})')
    check(pg.inner_text('#pTitle') == 'Jakt' and pg.is_visible('#paneJakt') and pg.locator('.pin-row').count() == 0, f'appen startar i Jakt, utan en lista över alla nålar ({pg.inner_text("#pTitle")})')
    check('8 nålar' in pg.inner_text('#pStat'), 'statusrad visar 8 nålar')
    pg.screenshot(path=f'{SHOTS}/d1_start.png')

    # Sidomenyn: bakgrunden tonas in med menyn (ingen blinkning), utan animation om man valt minskade animationer
    pg.click('#btnMenu'); pg.wait_for_timeout(30)
    an = pg.evaluate("() => { const b = document.getElementById('drawerBack'), d = document.getElementById('drawer'); return {back:getComputedStyle(b).animationName, drawer:getComputedStyle(d).animationName, op:+getComputedStyle(b).opacity}; }")
    check(an['back'] == 'scrimin' and an['drawer'] == 'drawerin' and an['op'] < 1, f'menyns bakgrund tonas in samtidigt som menyn glider in ({an})')
    pg.click('#drawerClose'); pg.wait_for_timeout(100)
    pg.emulate_media(reduced_motion='reduce'); pg.click('#btnMenu'); pg.wait_for_timeout(30)
    an = pg.evaluate("() => getComputedStyle(document.getElementById('drawerBack')).animationName + ',' + getComputedStyle(document.getElementById('drawer')).animationName")
    check(an == 'none,none', f'med minskade animationer öppnas menyn utan animation ({an})')
    pg.click('#drawerClose'); pg.wait_for_timeout(100); pg.emulate_media(reduced_motion='no-preference')

    # Namn på nålarna
    lab = lambda: pg.evaluate("[...document.querySelectorAll('.pin-label')].filter(e => e.offsetParent !== null).map(e => e.textContent)")
    pg.evaluate('__fk.map.setView([58.7205, 14.61], 15, {animate:false})'); pg.wait_for_timeout(400)
    check('Tornet vid mossen' in lab(), f'namnen syns under nålarna när man zoomat in ({len(lab())} st)')
    pg.evaluate('__fk.map.setZoom(12, {animate:false})'); pg.wait_for_timeout(400)
    check(lab() == [], 'namnen döljs när man zoomat ut')
    pg.evaluate('__fk.map.setZoom(15, {animate:false})'); pg.wait_for_timeout(300)
    pg.click('#btnLayers'); pg.wait_for_timeout(200)
    check(pg.is_checked('#popLabels'), 'Namn på nålar är påslaget från början')
    pg.uncheck('#popLabels'); pg.wait_for_timeout(200)
    check(lab() == [] and pg.evaluate('__fk.state().settings.pinLabels') is False, 'namnen går att stänga av, och valet sparas')
    pg.check('#popLabels'); pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    check('Tornet vid mossen' in lab(), 'och slås på igen')

    # Områdesfilter
    nav(pg, 'filter')
    pg.click('label[for="ar-a-ex-svamp"]', force=True) if False else pg.locator('#paneFilter .frow:nth-child(2) input[data-act="area-toggle"]').click()
    pg.wait_for_timeout(200)
    check(pg.locator('.pin-icon').count() == 5, f'släcka Svampskogen ger 5 nålar (fick {pg.locator(".pin-icon").count()})')
    pg.locator('input[data-act="type-toggle"][data-id="t-pass"]').click(); pg.wait_for_timeout(150)
    check(pg.locator('.pin-icon').count() == 4, 'släcka typen Pass ger 4 nålar')
    pg.click('[data-act="areas-all"]'); pg.locator('input[data-act="type-toggle"][data-id="t-pass"]').click(); pg.wait_for_timeout(150)
    check(pg.locator('.pin-icon').count() == 8, 'Visa alla områden + Pass på igen ger 8')

    # Nytt område
    pg.fill('#areaName', 'Hemmaskogen'); pg.click('#areaAdd button[type=submit]'); pg.wait_for_timeout(150)
    check(any(a['name'] == 'Hemmaskogen' for a in pg.evaluate('__fk.state().areas')), 'nytt område skapat')

    # Ny typ med egen text-symbol
    pg.click('[data-act="type-new"]'); pg.wait_for_timeout(150)
    icons = pg.eval_on_selector_all('#tfIcons .icon-opt', 'els => els.map(e => e.dataset.i)')
    check(all(k in icons for k in ('bridge', 'cube', 'gate', 'passfan', 'stool', 'hunter', 'cartridge', 'crosshair')), f'symbolerna bro, saltsten, grind och fyra pass-symboler finns att välja ({len(icons)} symboler)')
    pg.fill('#tfName', 'Saltsten'); pg.click('.color-opt[data-c="#0f766e"]'); pg.click('.icon-opt[data-i="text"]'); pg.fill('#tfText', 'S')
    pg.screenshot(path=f'{SHOTS}/d2_typeform.png')
    pg.click('#tfForm button[type=submit]'); pg.wait_for_timeout(150)
    t = [t for t in pg.evaluate('__fk.state().types') if t['name'] == 'Saltsten']
    check(len(t) == 1 and t[0]['icon'] == 'text' and t[0]['text'] == 'S' and t[0]['color'] == '#0f766e', 'typ Saltsten sparad med text S och färg')

    # Ny nål via placering
    pg.evaluate('__fk.map.setView([58.72,14.61],14)'); pg.wait_for_timeout(300)
    pg.click('#btnAdd'); pg.wait_for_timeout(350)
    check(pg.is_visible('#placebar') and pg.is_visible('.crosshair'), 'placeringsläge visar kors och knappar')
    check('SWEREF' in pg.inner_text('#placeCoords'), 'placering visar SWEREF-koordinater')
    cp = pg.evaluate('__fk.crossPoint()'); mh = pg.evaluate('__fk.map.getContainer().clientHeight')
    pb = pg.locator('#placebar').bounding_box(); cb = pg.locator('.crosshair').bounding_box(); mb = pg.locator('#map').bounding_box()
    mw = pg.evaluate('__fk.map.getContainer().clientWidth')
    check(abs(cp['y'] - mh / 2) <= 1 and abs(cp['x'] - mw / 2) <= 1 and cb['y'] + cb['height'] < pb['y'] and abs(cb['y'] + cb['height'] / 2 - (mb['y'] + cp['y'])) < 2, f'korset ligger mitt på kartan, ovanför knappfältet (y {cp["y"]} av {mh})')
    c0 = pg.evaluate('__fk.map.getCenter()'); cl0 = pg.evaluate('__fk.crossLatLng()')
    check(abs(c0['lat'] - cl0['lat']) < 1e-9 and abs(c0['lng'] - cl0['lng']) < 1e-9, 'nålen placeras i kartans mitt, samma punkt som krysset med ringar')
    cross_ll = pg.evaluate('__fk.crossLatLng()')
    pg.click('#placeOk'); pg.wait_for_timeout(200)
    pg.fill('#pfName', 'Saltstenen vid bäcken')
    pg.select_option('#pfType', label='Saltsten')
    pg.select_option('#pfArea', label='Hemmaskogen')
    pg.fill('#pfNote', 'Fylld i maj')
    pg.screenshot(path=f'{SHOTS}/d3_pinform.png')
    pg.click('#pinForm button[type=submit]'); pg.wait_for_timeout(250)
    st = pg.evaluate('__fk.state()')
    newp = [x for x in st['pins'] if x['name'] == 'Saltstenen vid bäcken']
    check(len(newp) == 1 and abs(newp[0]['lat'] - cross_ll['lat']) < 1e-6 and abs(newp[0]['lng'] - cross_ll['lng']) < 1e-6, 'ny nål sparad där korset stod')
    check(pg.locator('.pin-icon').count() == 9, 'nio nålar på kartan')

    # Högerklick (långt tryck på mobil) skapar ingen nål, det gör man med +
    box = pg.locator('#map').bounding_box()
    pg.mouse.click(box['x'] + box['width'] * 0.3, box['y'] + box['height'] * 0.4, button='right'); pg.wait_for_timeout(250)
    check(not pg.is_visible('#pinForm'), 'högerklick i kartan öppnar inte nålformuläret')
    pg.evaluate('__fk.map.fire("contextmenu", {latlng: __fk.map.getCenter()})'); pg.wait_for_timeout(200)
    check(not pg.is_visible('#pinForm'), 'långt tryck i kartan öppnar inte nålformuläret')
    # Ny nål via + och ny typ från formuläret
    pg.click('#btnAdd'); pg.wait_for_timeout(350); pg.click('#placeOk'); pg.wait_for_timeout(250)
    check(pg.is_visible('#pinForm'), '+ och Lägg nålen här öppnar nålformuläret')
    pg.fill('#pfName', 'Utkasttest')
    pg.select_option('#pfType', '__new'); pg.wait_for_timeout(200)
    pg.fill('#tfName', 'Gömsle'); pg.click('.icon-opt[data-i="tent"]'); pg.click('#tfForm button[type=submit]'); pg.wait_for_timeout(250)
    check(pg.is_visible('#pinForm') and pg.input_value('#pfName') == 'Utkasttest', 'utkast behålls efter ny typ')
    sel = pg.eval_on_selector('#pfType', 'e => e.options[e.selectedIndex].text')
    check(sel.startswith('Gömsle'), f'nya typen förvald (fick {sel})')
    pg.click('#pinForm button[type=submit]'); pg.wait_for_timeout(200)

    # Redigera befintlig nål -> ny typ i redigering behåller namn
    pid = newp[0]['id']
    pg.evaluate(f'__fk.openPinForm({{id:"{pid}"}})'); pg.wait_for_timeout(150)
    pg.fill('#pfName', 'Saltsten omdöpt'); pg.select_option('#pfType', '__new'); pg.wait_for_timeout(150)
    pg.fill('#tfName', 'Foderautomat'); pg.click('#tfForm button[type=submit]'); pg.wait_for_timeout(200)
    check(pg.input_value('#pfName') == 'Saltsten omdöpt', 'redigering: namn behålls efter ny typ')
    pg.click('#pinForm button[type=submit]'); pg.wait_for_timeout(200)
    p2 = [x for x in pg.evaluate('__fk.state().pins') if x['id'] == pid][0]
    ft = [t for t in pg.evaluate('__fk.state().types') if t['name'] == 'Foderautomat'][0]
    check(p2['name'] == 'Saltsten omdöpt' and p2['typeId'] == ft['id'], 'redigerad nål fick nytt namn och typ')

    # Ingen egen flik Nålar: sökningen ligger överst i Sök och filter
    check(pg.locator('#tab-list').count() == 0 and pg.locator('#paneList').count() == 0 and pg.inner_text('#tab-filter') == 'Sök och filter', 'menyn har ingen flik Nålar, och Filter heter Sök och filter')
    nav(pg, 'filter'); pg.wait_for_timeout(150)
    check(pg.is_visible('#listSearch') and pg.locator('#paneFilter .pin-row').count() == 0 and 'Områden'.upper() in pg.inner_text('#paneFilter').upper(), 'Sök och filter börjar med sökrutan, utan en lista över alla nålar, och har kvar områdena och typerna')

    # Sökning: klick på rad öppnar popup, navigeringslänk rätt
    pg.fill('#listSearch', 'torn'); pg.wait_for_timeout(150)
    check(pg.locator('.pin-row').count() == 1, f'sök "torn" ger 1 rad (fick {pg.locator(".pin-row").count()})')
    check(pg.evaluate('document.activeElement.id') == 'listSearch', 'sökfältet behåller fokus')
    href = pg.locator('.pin-row .navbtn').first.get_attribute('href')
    check(href.startswith('https://www.google.com/maps/dir/?api=1&destination='), f'navigeringslänk: {href}')
    pg.locator('.pin-row .main').first.click(); pg.wait_for_timeout(800)
    check(pg.locator('.leaflet-popup .pp').count() == 1, 'klick på en träff öppnar popup')
    check('SWEREF 99 TM N' in pg.inner_text('.leaflet-popup .pp'), 'popup visar SWEREF')
    pg.screenshot(path=f'{SHOTS}/d4_popup.png')
    pg.fill('#listSearch', 'e'); pg.select_option('#listSort', 'area'); pg.wait_for_timeout(150)
    gn = pg.locator('#findBox .group .gname').all_inner_texts()
    check([g.lower() for g in gn[:2]] == ['exempel: jaktmarken', 'exempel: svampskogen'], f'träffarna sorterade per område: {gn}')
    pg.fill('#listSearch', ''); pg.select_option('#listSort', 'dist'); pg.wait_for_timeout(150)
    nv = pg.evaluate("__fk.state().pins.filter(__fk.pinVisible).length")
    check(pg.locator('#findBox .pin-row').count() == min(15, nv) and 'positionsknappen' in pg.inner_text('#findBox'), f'Närmast utan sökord visar de närmaste nålarna ({pg.locator("#findBox .pin-row").count()} av {nv})')
    pg.select_option('#listSort', 'type'); pg.wait_for_timeout(100)
    # Nålar utan område finns inte under något område: de listas här
    pg.evaluate("(() => { const s = __fk.state(); s.pins.push({id:'na1', name:'Saltsten vid vägen', typeId:s.types[0].id, lat:58.71, lng:14.6, note:'', created:1, updated:1}); __fk.renderAll(); })()"); pg.wait_for_timeout(150)
    check('NÅLAR UTAN OMRÅDE' in pg.inner_text('#findBox').upper() and pg.locator('#findBox .pin-row').count() == 1 and 'Saltsten vid vägen' in pg.inner_text('#findBox .pin-row'), f'nålar utan område listas under sökrutan ({pg.locator("#findBox .pin-row").count()} {pg.evaluate("__fk.state().pins.filter(p => !p.areaId).map(p => p.name)")})')
    pg.evaluate("(() => { const s = __fk.state(); s.pins = s.pins.filter(p => p.id !== 'na1'); __fk.renderAll(); })()")

    # Visa alla (används efter import och vid start; knappen är borttagen)
    pg.evaluate('__fk.map.setView([62,15],5)'); pg.wait_for_timeout(200)
    check(pg.locator('#btnFit').count() == 0, 'knappen Visa alla nålar är borttagen')
    pg.evaluate('__fk.fitAll()'); pg.wait_for_timeout(600)
    z = pg.evaluate('__fk.map.getZoom()')
    inb = pg.evaluate('(() => { const b = __fk.map.getBounds(); return __fk.state().pins.every(p => b.contains([p.lat,p.lng])); })()')
    check(z >= 12 and inb, f'Visa alla zoomar till nålarna (zoom {z}, alla inom vy: {inb})')

    # Satellit
    pg.click('#btnLayers'); pg.check('input[name=base][value=sat]'); pg.wait_for_timeout(400)
    check(pg.locator('img.leaflet-tile[src*="World_Imagery"]').count() > 0, 'satellitlager laddat')
    check(pg.locator('img.leaflet-tile[src*="World_Boundaries"]').count() > 0, 'ortnamn ovanpå satellit')
    pg.screenshot(path=f'{SHOTS}/d5_sat.png')
    pg.check('input[name=base][value=osm]'); pg.keyboard.press('Escape'); pg.wait_for_timeout(200)

    # Svampkartan och jaktsimulatorn finns bara för appens ägare och testare (acct.tester sätts annars från Firebase)
    n_all = pg.locator('.pin-icon').count()
    pg.click('#btnMenu'); pg.wait_for_timeout(100)
    check(pg.locator('#tab-svamp').is_hidden() and pg.locator('#tab-sim').is_hidden() and pg.locator('#tab-filter').is_visible(), 'svampkartan och jaktsimulatorn syns inte i menyn för den som inte är testare')
    pg.click('#drawerClose'); pg.wait_for_timeout(100)
    pg.evaluate('(() => { __fk.acct.tester = true; __fk.renderAll(); })()')
    # Svampkarta
    nav(pg, 'svamp'); pg.locator('#svampToggle').check(force=True); pg.wait_for_timeout(500)
    st = pg.evaluate('__fk.state()')
    svids = {t['id'] for t in st['types'] if t['svamp']}
    exp = sum(1 for x in st['pins'] if x['typeId'] in svids)
    check(pg.locator('.pin-icon').count() == exp == 3, f'svampkarta visar bara svampnålar ({pg.locator(".pin-icon").count()} av {exp})')
    check(pg.is_visible('#modeChip'), 'svampkarta-märke synligt')
    pg.evaluate('(() => { __fk.acct.tester = false; __fk.renderAll(); })()')
    check(pg.locator('.pin-icon').count() == n_all and pg.is_hidden('#modeChip') and pg.inner_text('#pTitle') == 'Jakt' and pg.evaluate('__fk.state().settings.svampMode') is True,
          f'tas testaren bort stängs svampkartan, alla {n_all} nålar syns och appen går till Jakt, men inställningen finns kvar')
    pg.evaluate('(() => { __fk.acct.tester = true; __fk.renderAll(); })()'); nav(pg, 'svamp')
    check(pg.locator('.pin-icon').count() == exp and pg.is_visible('#modeChip'), 'blir man testare igen är svampkartan på som förut')
    check(calls['density'] > 0, f'GBIF-översiktslager hämtades ({calls["density"]} rutor)')
    pg.evaluate('__fk.map.setView([58.715,14.61],12)'); pg.wait_for_timeout(300)
    pg.click('#gbifLoad')
    # wait_for_function kör eval i sidan, som sidans Content-Security-Policy stoppar: vänta med evaluate i stället
    for _ in range(80):
        if pg.evaluate('!__fk.gbif.busy && __fk.gbif.status.includes("fynd")'): break
        pg.wait_for_timeout(100)
    status = pg.inner_text('#gbifStatus')
    check('2 700 fynd visas av 3 000' in status.replace(chr(160), ' '), f'GBIF status: {status}')
    occ = calls['occ']
    check(len(occ) == 9 and all(q.get('taxonKey') and q['year'][0].startswith('2000,') and q['hasCoordinate'] == ['true'] for q in occ), f'{len(occ)} sidor med taxonKey, år och koordinatfilter')
    check(sorted({q['offset'][0] for q in occ}) == ['0', '300', '600'], 'paginering 0/300/600, max 900 per art')
    ncirc = pg.evaluate('(() => { let n = 0; __fk.map.eachLayer(l => { if(l instanceof L.CircleMarker && !(l instanceof L.Circle)) n++; }); return n; })()')
    check(ncirc == 2700, f'2700 fyndpunkter ritade (fick {ncirc})')
    pg.screenshot(path=f'{SHOTS}/d6_svamp.png')
    # Klicka på en fyndpunkt -> popup
    pt = pg.evaluate('(() => { let c = null; __fk.map.eachLayer(l => { if(!c && l instanceof L.CircleMarker && !(l instanceof L.Circle)) c = l; }); const p = __fk.map.latLngToContainerPoint(c.getLatLng()); c.openPopup(); return [p.x,p.y]; })()')
    pg.wait_for_timeout(300)
    txt = pg.inner_text('.leaflet-popup .pp')
    check('Fynddatum 2021-08' in txt and '±50 m' in txt, 'fyndpopup visar datum och osäkerhet')
    pg.click('.leaflet-popup [data-act=copy]'); pg.wait_for_timeout(200)
    check(pg.is_visible('#pinForm'), 'Spara som egen öppnar nålformulär')
    pg.keyboard.press('Escape')

    # Import: KML som svampkälla
    with pg.expect_file_chooser() as fc:
        pg.click('[data-act="import-ext"]')
    fc.value.set_files(os.path.join(B, 'fixtures/test.kml')); pg.wait_for_timeout(300)
    check('2 punkter' in pg.inner_text('.modal h2'), 'KML: 2 punkter hittade')
    check(pg.is_checked('input[name=im][value=ext]'), 'KML via svampfliken förvalt som svampkälla')
    pg.click('#imOk'); pg.wait_for_timeout(300)
    ext = pg.evaluate('__fk.state().external')
    check(len(ext) == 1 and ext[0]['points'][0]['name'] == 'Kantarell kompis' and ext[0]['points'][0]['note'] == 'Bra ställe', 'KML importerad med namn och rensad beskrivning')
    # GPX som egna nålar
    with pg.expect_file_chooser() as fc:
        nav(pg, 'data'); pg.click('[data-act="import"]')
    fc.value.set_files(os.path.join(B, 'fixtures/test.gpx')); pg.wait_for_timeout(300)
    pg.check('input[name=im][value=pins]'); pg.select_option('#imType', label='Saltsten'); pg.select_option('#imArea', '__new'); pg.fill('#imAreaNew', 'Saltstenar')
    pg.click('#imOk'); pg.wait_for_timeout(300)
    st = pg.evaluate('__fk.state()')
    sa = [a for a in st['areas'] if a['name'] == 'Saltstenar']
    check(len(sa) == 1 and sum(1 for x in st['pins'] if x['areaId'] == sa[0]['id']) == 2, 'GPX importerad som 2 nålar i nytt område')
    # CSV med semikolon och decimalkomma
    with pg.expect_file_chooser() as fc:
        pg.click('[data-act="import"]')
    fc.value.set_files(os.path.join(B, 'fixtures/test.csv')); pg.wait_for_timeout(300)
    check('2 punkter' in pg.inner_text('.modal h2'), 'CSV med ; och decimalkomma: 2 punkter')
    pg.click('#imCancel')
    pts = pg.evaluate('__fk.parseCSV(\'Namn;Latitud;Longitud\\n"Tratt; norra";58,7044;14,6011\')')
    check(pts and pts[0]['name'] == 'Tratt; norra' and abs(pts[0]['lat'] - 58.7044) < 1e-9, 'CSV med citattecken tolkas rätt')
    with pg.expect_file_chooser() as fc:
        pg.click('[data-act="import"]')
    fc.value.set_files(os.path.join(B, 'fixtures/test.geojson')); pg.wait_for_timeout(300)
    check('1 punkt' in pg.inner_text('.modal h2'), 'GeoJSON: bara punkten importeras')
    pg.click('#imCancel')

    # Export
    with pg.expect_download() as dl:
        pg.click('[data-act="export-gpx"]')
    gpx = open(dl.value.path(), encoding='utf-8').read()
    check(gpx.count('<wpt') == 3 and '<gpx version="1.1"' in gpx, f'GPX-export i svampläge har 3 svamp-waypoints (fick {gpx.count("<wpt")})')
    with pg.expect_download() as dl:
        pg.click('[data-act="export-json"]')
    backup = json.load(open(dl.value.path(), encoding='utf-8'))
    check(len(backup['pins']) == len(pg.evaluate('__fk.state().pins')) and len(backup['external']) == 1, 'JSON-säkerhetskopia komplett')
    bpath = dl.value.path()

    # Rensa exempel + persistens
    pg.click('#paneData [data-act="clear-ex"]'); pg.wait_for_timeout(300)
    st = pg.evaluate('__fk.state()')
    check(not any(x.get('example') for x in st['pins']) and not any(a.get('example') for a in st['areas']), 'exempel rensade')
    left = len(st['pins'])
    pg.wait_for_timeout(400); pg.reload(); pg.wait_for_timeout(1000)
    check(len(pg.evaluate('__fk.state().pins')) == left and pg.evaluate('__fk.state().settings.svampMode') is True, 'data och svampläge kvar efter omladdning')
    # Återställ från backup (ersätt)
    with pg.expect_file_chooser() as fc:
        nav(pg, 'data'); pg.click('[data-act="import"]')
    fc.value.set_files(bpath); pg.wait_for_timeout(300)
    pg.check('input[name=bm][value=replace]'); pg.click('#biOk'); pg.wait_for_timeout(300)
    check(len(pg.evaluate('__fk.state().pins')) == len(backup['pins']), 'säkerhetskopia återställd')
    # Ta bort nål med tvåstegsbekräftelse
    pg.evaluate(f'__fk.openPinForm({{id:"{pid}"}})'); pg.wait_for_timeout(150)
    pg.click('#pfDel'); check(pg.is_visible('#pinForm'), 'första klick på Ta bort raderar inte')
    pg.click('#pfDel'); pg.wait_for_timeout(200)
    check(not any(x['id'] == pid for x in pg.evaluate('__fk.state().pins')), 'andra klick raderar nålen')
    # Numrera om pass och torn från söder till norr, i samma nummerserie (påhittade platser i Tiveden)
    rest = pg.evaluate("['Pass 3 – kalhygget','Pass 12','3. Bäcken','Pass vid ån','Granpasset','pass nr 4: Myren','','Torn 2: Mossen','Jakttorn 5','Tornet vid mossen'].map(__fk.passRest)")
    check(rest == ['kalhygget', '', 'Bäcken', 'vid ån', 'Granpasset', 'Myren', '', 'Mossen', '', 'Tornet vid mossen'], f'beskrivningen efter numret tas fram, för pass och torn {rest}')
    pg.evaluate("""(() => { const s = __fk.state(), now = Date.now();
      s.areas.push({id:'a-rn', name:'Testmarken', visible:true}, {id:'a-rn2', name:'Andra marken', visible:true});
      const P = (id, name, area, lat, lng, typeId) => s.pins.push({id, name, typeId:typeId || 't-pass', areaId:area, lat, lng, note:'', created:now, updated:now});
      P('rn1', 'Granpasset', 'a-rn', 58.73, 14.60); P('rn2', 'Pass 2', 'a-rn', 58.69, 14.61); P('rn3', 'Pass 7 – stora stenen', 'a-rn', 58.70, 14.62);
      P('rn4', '3. Bäcken', 'a-rn', 58.71, 14.58); P('rn5', 'Tornet', 'a-rn', 58.68, 14.60, 't-torn');
      P('rn6', 'Pass 1', 'a-rn2', 58.75, 14.60); P('rn7', 'Pass 2', 'a-rn2', 58.74, 14.60);
      s.settings.svampMode = false; __fk.renderAll(); })()""")
    pg.evaluate("__fk.openAreaForm('a-rn')"); pg.wait_for_timeout(200)
    check(pg.is_visible('#afRenumber') and pg.inner_text('#afRenumber') == 'Numrera om pass och torn', 'knappen Numrera om pass och torn finns i områdets vy')
    pg.click('#afRenumber'); pg.wait_for_timeout(200)
    pg.select_option('#rnArea', 'a-rn'); pg.select_option('#rnDir', 'sn'); pg.wait_for_timeout(100)
    prev = pg.locator('#rnPreview .rn-new').all_inner_texts()
    check(prev == ['1 – Tornet', '2', '3 – stora stenen', '4 – Bäcken', '5 – Granpasset'], f'förhandsvisning söder till norr, tornet i samma nummerserie som passen {prev}')
    nx = pg.evaluate("__fk.renumberNext('a-rn')")   # andra marken har Pass 1 och 2, exempelnålarna Pass 3
    check(nx == 4 and pg.is_visible('#rnNext') and pg.inner_text('#rnNext').endswith(': 4') and not pg.is_visible('#rnContRow'), f'knappen för att fortsätta efter andra jaktmarker föreslår nästa lediga nummer {nx}')
    pg.fill('#rnStart', '10'); pg.wait_for_timeout(100)
    prev = pg.locator('#rnPreview .rn-new').all_inner_texts()
    check(prev == ['10 – Tornet', '11', '12 – stora stenen', '13 – Bäcken', '14 – Granpasset'], f'numreringen kan börja på ett valt nummer {prev}')
    pg.click('#rnNext'); pg.wait_for_timeout(100)
    prev = pg.locator('#rnPreview .rn-new').all_inner_texts()
    check(pg.input_value('#rnStart') == '4' and prev[0] == '4 – Tornet', f'fortsätt efter andra jaktmarker sätter startnumret {prev}')
    pg.fill('#rnStart', '1'); pg.wait_for_timeout(100)
    pg.screenshot(path=f'{SHOTS}/renumber.png')
    pg.click('#rnOk'); pg.wait_for_timeout(300)
    names = pg.evaluate("Object.fromEntries(__fk.state().pins.filter(p => p.id.startsWith('rn')).map(p => [p.id, p.name]))")
    check(names == {'rn1': '5 – Granpasset', 'rn2': '2', 'rn3': '3 – stora stenen', 'rn4': '4 – Bäcken', 'rn5': '1 – Tornet', 'rn6': 'Pass 1', 'rn7': 'Pass 2'},
          f'pass och torn numrerade söder till norr, andra marken orörd {names}')
    pg.click('#paneArea [data-act="renumber-undo"]'); pg.wait_for_timeout(300)
    names = pg.evaluate("Object.fromEntries(__fk.state().pins.filter(p => p.id.startsWith('rn')).map(p => [p.id, p.name]))")
    check(names['rn1'] == 'Granpasset' and names['rn3'] == 'Pass 7 – stora stenen' and names['rn5'] == 'Tornet' and not pg.is_visible('#paneArea [data-act="renumber-undo"]'), f'numreringen kan ångras {names}')
    # Startnumret sparas per jaktmark: andra marken börjar på 16, testmarken behåller 1
    pg.click('#afRenumber'); pg.wait_for_timeout(200)
    pg.select_option('#rnArea', 'a-rn2'); pg.wait_for_timeout(100)
    check(pg.input_value('#rnStart') == '1', 'en jaktmark utan sparat startnummer börjar på 1')
    pg.click('#rnNext'); pg.wait_for_timeout(100)
    check(pg.input_value('#rnStart') == '8', 'fortsätter efter det högsta numret i de andra jaktmarkerna (Pass 7)')
    pg.fill('#rnStart', '16'); pg.wait_for_timeout(100)
    prev = pg.locator('#rnPreview .rn-new').all_inner_texts()
    check(prev == ['16', '17'], f'andra marken numreras från 16 {prev}')
    pg.select_option('#rnArea', 'a-rn'); pg.wait_for_timeout(100)
    check(pg.input_value('#rnStart') == '1', 'testmarken har kvar sitt startnummer')
    pg.select_option('#rnArea', 'a-rn2'); pg.wait_for_timeout(100)
    check(pg.input_value('#rnStart') == '16', 'andra markens startnummer minns medan dialogen är öppen')
    pg.click('#rnOk'); pg.wait_for_timeout(300)
    names = pg.evaluate("Object.fromEntries(__fk.state().pins.filter(p => p.id.startsWith('rn')).map(p => [p.id, p.name]))")
    starts = pg.evaluate("__fk.state().settings.renumber.starts")
    check(names['rn6'] == '17' and names['rn7'] == '16' and names['rn1'] == 'Granpasset' and starts.get('a-rn2') == 16 and starts.get('a-rn') == 1,
          f'andra marken blir 16–17 och testmarken rörs inte, startnumret sparas per jaktmark {names} {starts}')
    pg.evaluate("__fk.openAreaForm('a-rn2')"); pg.wait_for_timeout(200)
    pg.click('#afRenumber'); pg.wait_for_timeout(200)
    check(pg.input_value('#rnStart') == '16', 'startnumret föreslås nästa gång jaktmarken numreras om')
    pg.select_option('#rnArea', '*'); pg.wait_for_timeout(100)
    check(pg.is_visible('#rnContRow') and not pg.is_visible('#rnNext'), 'alla jaktmarker kan numreras löpande')
    pg.click('#rnCancel'); pg.wait_for_timeout(100)
    pg.evaluate("__fk.undoRenumber()"); pg.wait_for_timeout(100)
    check(pg.evaluate("__fk.pinById('rn6').name") == 'Pass 1' and pg.evaluate("__fk.pinById('rn7').name") == 'Pass 2', 'ångra återställer andra marken')
    plan = pg.evaluate("__fk.renumberPlan('*', 'ns').filter(x => x.pin.id.startsWith('rn')).map(x => x.pin.id + '=' + x.name).sort()")
    check(plan == ['rn1=1 – Granpasset', 'rn2=4', 'rn3=3 – stora stenen', 'rn4=2 – Bäcken', 'rn5=5 – Tornet', 'rn6=1', 'rn7=2'], f'alla marker var för sig, norr till söder {plan}')
    # Löpande: jaktmarkerna före testmarken i områdeslistan (bl.a. exempelmarken med ett pass och ett torn) får de första numren
    plan = pg.evaluate("__fk.renumberPlan('*', 'ns', 1, true).filter(x => x.pin.id.startsWith('rn')).map(x => [x.pin.id, x.name])")
    k = min(int(n.split(' ')[0]) for _, n in plan) - 1
    want = [['rn1', f'{k+1} – Granpasset'], ['rn4', f'{k+2} – Bäcken'], ['rn3', f'{k+3} – stora stenen'], ['rn2', f'{k+4}'], ['rn5', f'{k+5} – Tornet'], ['rn6', f'{k+6}'], ['rn7', f'{k+7}']]
    check(k == 2 and plan == want, f'alla marker löpande i områdeslistans ordning, tornen med (börjar efter {k}) {plan}')
    plan = pg.evaluate("__fk.renumberPlan('a-rn2', 'sn', 5).map(x => x.name)")
    check(plan == ['5', '6'], f'startnummer i renumberPlan {plan}')
    nums = pg.evaluate("['3 – Kalhygget','Pass 12','pass nr 4: Myren','Kalhygget','12a','Torn 4 – Mossen','Tornet'].map(__fk.passNum)")
    check(nums == [3, 12, 4, None, 12, 4, None], f'numret i början av namnet på pass och torn {nums}')
    rn = pg.evaluate("[__fk.passName(3, 'Kalhygget'), __fk.passName(3, ''), __fk.passRest('3 – Kalhygget'), __fk.passRest(__fk.passName(7, __fk.passRest('Pass 2 – Kalhygget')))]")
    check(rn == ['3 – Kalhygget', '3', 'Kalhygget', 'Kalhygget'], f'bara numret byts, det korta namnet behålls {rn}')
    txt = pg.inner_text('#paneFilter')
    check('Håll fingret' not in txt and 'högerklicka' not in txt, 'inget tips om långt tryck, som inte längre lägger ut nålar')
    plan = pg.evaluate("__fk.renumberPlan('a-rn', 'wo').map(x => x.pin.id)")
    check(plan == ['rn4', 'rn5', 'rn1', 'rn2', 'rn3'], f'väster till öster, tornet med {plan}')
    # Ett privat pass med förbjudna skjutriktningar och bild (påhittad plats i Tiveden). Bilden sparas i webbläsaren.
    pg.evaluate("__fk.openPinForm({lat:58.705, lng:14.605, typeId:'t-pass', areaId:null})"); pg.wait_for_timeout(200)
    check(pg.is_visible('#pfDirs') and pg.locator('#pfRose .rose-w').count() == 16, 'ett nytt pass har en kompassros för förbjudna skjutriktningar')
    pg.click('#pfRose .rose-w[data-i="0"]'); pg.click('#pfRose .rose-w[data-i="1"]')
    check('N, NNO' in pg.inner_text('#pfRoseTxt'), f'valda riktningar visas i formuläret: {pg.inner_text("#pfRoseTxt")}')
    pg.select_option('#pfType', 't-kamera'); pg.wait_for_timeout(100)
    check(not pg.is_visible('#pfDirs'), 'andra nåltyper har ingen kompassros')
    pg.select_option('#pfType', 't-pass'); pg.wait_for_timeout(100)
    pg.set_input_files('#pfPhotoFile', os.path.join(B, 'tile_osm.png')); pg.wait_for_timeout(700)
    check(pg.is_visible('#pfPhotoImg') and pg.get_attribute('#pfPhotoImg', 'src').startswith('data:image/jpeg;base64,') and pg.inner_text('#pfPhotoAdd') == 'Byt bild', 'bilden krymps till JPEG och visas i formuläret')
    pg.fill('#pfName', '9 – Testpasset'); pg.click('#pinForm button[type=submit]'); pg.wait_for_timeout(400)
    tp = pg.evaluate("(() => { const p = __fk.state().pins.find(x => x.name === '9 – Testpasset'); return p && {id:p.id, no:p.no, ph:p.ph}; })()")
    check(tp and tp['no'] == 3 and isinstance(tp['ph'], (int, float)), f'passet sparas med riktningar och bildens tid {tp}')
    pg.evaluate("__fk.photoMem.clear()")
    d = pg.evaluate("id => __fk.photoGet(__fk.pinById(id))", tp['id'])
    check(isinstance(d, str) and d.startswith('data:image/jpeg;base64,'), 'bilden finns kvar i webbläsaren')
    pg.evaluate("id => { __fk.map.setView([58.705, 14.605], 15, {animate:false}); let m = null; __fk.map.eachLayer(l => { if(l.pinId === id) m = l; }); m.openPopup(); }", tp['id']); pg.wait_for_timeout(700)
    check(pg.locator('.leaflet-popup .pp-photo.ok').count() == 1 and pg.locator('.leaflet-popup .pp-map .leaflet-tile-pane').count() == 1 and 'Skjut inte mot N, NNO' in pg.inner_text('.leaflet-popup .pp-no'), 'popupen visar bilden, riktningarna och en liten karta')
    check(pg.evaluate("(() => { let n = 0; __fk.ppMini.map.eachLayer(l => { if(l instanceof L.Polygon) n++; }); return n; })()") == 1, 'den lilla kartan har en röd sektor för N och NNO')
    pg.screenshot(path=f'{SHOTS}/pin_popup.png')
    pg.evaluate("__fk.map.closePopup()"); pg.wait_for_timeout(700)
    check(pg.evaluate("!__fk.ppMini.map"), 'den lilla kartan tas bort när popupen stängs')
    # En stor bild krymps till högst 1280 pixlar och 400 000 tecken
    big = pg.evaluate("""async () => { const c = document.createElement('canvas'); c.width = 4000; c.height = 3000; const g = c.getContext('2d'), im = g.createImageData(4000, 3000);
        for(let i = 0; i < im.data.length; i++) im.data[i] = (i % 4 === 3) ? 255 : (Math.random() * 256) | 0; g.putImageData(im, 0, 0);
        const blob = await new Promise(r => c.toBlob(r, 'image/png')), d = await __fk.photoShrink(new File([blob], 'stor.png', {type:'image/png'}));
        const img = new Image(); await new Promise(r => { img.onload = r; img.src = d; }); return [d.length, img.naturalWidth, img.naturalHeight, d.slice(0, 23)]; }""")
    check(big[0] <= 400000 and max(big[1], big[2]) <= 1280 and big[3] == 'data:image/jpeg;base64,', f'en stor bild krymps {big}')
    check(pg.evaluate("__fk.photoShrink(new File(['x'], 'a.txt', {type:'text/plain'})).then(() => 'ok', () => 'nej')") == 'nej', 'annat än bilder tas inte emot')
    # Bilden tas bort med nålen
    pg.evaluate("id => __fk.openPinForm({id})", tp['id']); pg.wait_for_timeout(300)
    check(pg.is_visible('#pfPhotoImg') and pg.locator('#pfRose .rose-w.on').count() == 2, 'formuläret visar bilden och riktningarna igen')
    pg.click('#pfDel'); pg.click('#pfDel'); pg.wait_for_timeout(300)
    pg.evaluate("__fk.photoMem.clear()")
    check(pg.evaluate("p => __fk.photoGet(p)", {'id': tp['id'], 'ph': tp['ph']}) is None, 'bilden tas bort ur webbläsaren när nålen tas bort')
    # Min position: mätningen fortsätter efter första svaret, så att en grov position från mobilnätet blir exakt med GPS
    pg.evaluate("""(() => { const g = window.__geo = {cb:null, err:null, n:0, cleared:0};
      Object.defineProperty(navigator, 'geolocation', {configurable:true, value:{
        watchPosition(cb, err){ g.cb = cb; g.err = err; g.n++; return 7; }, clearWatch(){ g.cleared++; g.cb = null; },
        getCurrentPosition(cb){ } }});
      window.__fix = (la, ln, acc) => window.__geo.cb && window.__geo.cb({coords:{latitude:la, longitude:ln, accuracy:acc}}); })()""")
    pg.evaluate("__fk.forgetMe(); __fk.locate(true)")
    pg.evaluate("__fix(58.715, 14.62, 1200)"); pg.wait_for_timeout(100)
    me = lambda: pg.evaluate("(() => { const c = __fk.map; let m = null; c.eachLayer(l => { if(l.options && l.options.icon && l.options.icon.options.className === 'me-icon') m = l.getLatLng(); }); return m && [m.lat, m.lng]; })()")
    check(me() == [58.715, 14.62] and pg.evaluate("__fk.loc.watch") is not None and pg.evaluate("window.__geo.n") == 1, 'första, grova positionen visas och mätningen fortsätter')
    pg.evaluate("__fix(58.705, 14.605, 8)"); pg.wait_for_timeout(100)
    check(me() == [58.705, 14.605], 'när GPS:en får kontakt flyttas positionen till den exakta')
    pg.evaluate("__fix(58.72, 14.63, 900)"); pg.wait_for_timeout(100)
    check(me() == [58.705, 14.605], 'en sämre mätning ersätter inte en färsk exakt position')
    pg.evaluate("__fk.locate(true)")
    check(pg.evaluate("window.__geo.n") == 1, 'ett nytt tryck på Min position startar ingen ny mätning')
    pg.evaluate("Object.defineProperty(document, 'hidden', {configurable:true, get:() => true}); document.dispatchEvent(new Event('visibilitychange'))")
    check(pg.evaluate("window.__geo.cleared") == 1 and pg.evaluate("__fk.loc.watch") is None, 'mätningen vilar när sidan inte syns')
    pg.evaluate("Object.defineProperty(document, 'hidden', {configurable:true, get:() => false}); document.dispatchEvent(new Event('visibilitychange'))")
    check(pg.evaluate("window.__geo.n") == 2 and pg.evaluate("__fk.loc.watch") is not None, 'och fortsätter när sidan syns igen')
    pg.evaluate("__fk.loc.t = 0; __fk.loc.start = Date.now() - 31000; __fix(58.71, 14.61, 2000)"); pg.wait_for_timeout(100)
    check('Positionen är osäker' in pg.inner_text('#toast') and 'exakt plats' in pg.inner_text('#toast'), f'en position som är osäker efter en stund förklaras: {pg.inner_text("#toast")}')
    pg.evaluate("__fk.locStop(); __fk.forgetMe(); delete navigator.geolocation; delete document.hidden")
    check(pg.evaluate("__fk.loc.watch") is None and pg.get_attribute('#btnLocate', 'aria-pressed') == 'false', 'mätningen kan stoppas')
    # Soluppgång och solnedgång, jämfört med kända värden (minuter, svensk tid)
    sv = lambda d, la, ln: pg.evaluate("""([d, la, ln]) => { const s = __fk.sunTimes(d, la, ln); if(s.polar) return s.polar;
        const f = t => new Date(t).toLocaleTimeString('sv-SE', {timeZone:'Europe/Stockholm', hour:'2-digit', minute:'2-digit'}); return [f(s.rise), f(s.set)]; }""", [d, la, ln])
    mins = lambda t: int(t[:2]) * 60 + int(t[3:5])
    st1, st2 = sv('2026-06-21', 59.3293, 18.0686), sv('2026-12-21', 59.3293, 18.0686)
    check(abs(mins(st1[0]) - mins('03:30')) <= 2 and abs(mins(st1[1]) - mins('22:08')) <= 2 and abs(mins(st2[0]) - mins('08:43')) <= 2 and abs(mins(st2[1]) - mins('14:48')) <= 2, f'soluppgång och solnedgång i Stockholm stämmer (midsommar {st1}, vintersolstånd {st2})')
    check(sv('2026-06-21', 67.8558, 20.2253) == 'day' and sv('2026-12-21', 67.8558, 20.2253) == 'night', 'midnattssol och mörkertid i Kiruna')
    nav(pg, 'vilt'); pg.wait_for_timeout(200)
    vt = pg.inner_text('#paneVilt')
    check('Sol upp' in vt and 'Skjutljus' in vt and 'en timme före och efter' in vt, 'Vilt-fliken visar sol och skjutljus')
    # En öppen nålruta ska inte stängas när annat ritas om (t.ex. vid ändringar i molnet)
    # en nål som syns i fönstret (ordningen bland nålarna i sidan ändras när svampkartan slås av och på)
    pg.evaluate("""(() => { __fk.map.closePopup(); const top = document.querySelector('#map').getBoundingClientRect();
      const p = [...document.querySelectorAll('.pin-icon')].find(e => { const r = e.getBoundingClientRect(), y = r.top + r.height / 2, x = r.left + r.width / 2;
        return x > top.left + 20 && x < top.right - 20 && y > top.top + 20 && y < innerHeight / 2; }); if(p) p.dataset.pick = '1'; })()""")
    pg.locator('.pin-icon[data-pick="1"]').click(); pg.wait_for_timeout(300)
    n0 = pg.locator('.leaflet-popup').count(); pg.evaluate('__fk.renderAll()'); pg.wait_for_timeout(200)
    check(n0 == 1 and pg.locator('.leaflet-popup').count() == 1, 'en öppen nålruta ligger kvar när sidan ritas om')
    pg.evaluate("__fk.map.closePopup()")
    # Ett id med citattecken (som en elak deltagare skulle kunna skapa) får inte bli kod i sidan
    pg.evaluate("""(() => { const s = __fk.state(), bad = 'x" onmouseover="window.__pwn=1" y="';
      s.areas.push({id:bad, name:'Elak mark', visible:true});
      s.pins.push({id:bad, name:'Elak nål', typeId:'t-pass', areaId:bad, lat:58.72, lng:14.6, note:'', created:1, updated:1});
      s.types.push({id:bad, name:'Elak typ', color:'#123456', icon:'dot', text:'', visible:true});
      __fk.renderAll(); })()""")
    nav(pg, 'filter'); pg.fill('#listSearch', 'Elak'); pg.wait_for_timeout(150)
    pg.evaluate("document.querySelectorAll('*').forEach(e => e.dispatchEvent(new MouseEvent('mouseover', {bubbles:true})))")
    check(pg.evaluate("document.querySelectorAll('[onmouseover]').length") == 0 and not pg.evaluate("window.__pwn"), 'id:n med citattecken escapas och blir inte kod i sidan')
    pg.fill('#listSearch', '')
    pg.evaluate("(() => { const s = __fk.state(), bad = s.pins.find(p => p.name === 'Elak nål').id; s.pins = s.pins.filter(p => p.id !== bad); s.areas = s.areas.filter(a => a.id !== bad); s.types = s.types.filter(t => t.id !== bad); __fk.renderAll(); })()")
    # Typfilter per område: en typ kan döljas i ett område men synas i ett annat
    pg.evaluate("""(() => { const s = __fk.state(), a = s.areas.find(x => x.name === 'Exempel: Svampskogen');
      s.pins.push({id:'p-extra-pass', name:'Pass i svampskogen', typeId:'t-pass', areaId:a.id, lat:58.716, lng:14.602, note:'', created:1, updated:1}); __fk.renderAll(); })()""")
    pg.wait_for_timeout(200)
    n_all = pg.locator('.pin-icon').count()
    jm = pg.evaluate("__fk.state().areas.find(x => x.name === 'Exempel: Jaktmarken').id")
    nav(pg, 'filter'); pg.click(f'#paneFilter [data-act="area-edit"][data-id="{jm}"]'); pg.wait_for_timeout(300)
    check(pg.locator('#paneArea [data-act="area-type-toggle"]').count() == 5 and 'bara det här området' in pg.inner_text('#paneArea'), 'områdets vy har ett typfilter som bara gäller området')
    pg.uncheck(f'#paneArea [data-act="area-type-toggle"][data-id="t-pass"]', force=True); pg.wait_for_timeout(300)
    vis = pg.evaluate("__fk.state().pins.filter(p => p.typeId === 't-pass').map(p => [p.name, p.areaId, __fk.pinVisible(p)])")
    in_jm = [v for n, ar, v in vis if ar == jm]
    check(in_jm and not any(in_jm) and ['Pass i svampskogen', True] in [[n, v] for n, ar, v in vis] and pg.locator('.pin-icon').count() == n_all - len(in_jm), f'Pass döljs i Jaktmarken men syns i Svampskogen: {vis}')
    check(pg.evaluate("__fk.state().types.find(t => t.id === 't-pass').visible") is not False and pg.evaluate("__fk.state().settings.areaTypes")[jm].get('t-pass') is True, 'typen är inte dold på hela kartan, bara i området')
    pg.click('#pBack'); pg.wait_for_timeout(200)
    check('1 typ dold här' in pg.inner_text('#paneFilter'), 'Filter visar att området har en dold typ')
    pg.reload(); pg.wait_for_timeout(1200)
    check(pg.locator('.pin-icon').count() == n_all - 1, 'typfiltret per område finns kvar efter omladdning')
    nav(pg, 'filter'); pg.click(f'#paneFilter [data-act="area-edit"][data-id="{jm}"]'); pg.wait_for_timeout(300)
    pg.click('#paneArea [data-act="area-types-all"]'); pg.wait_for_timeout(300)
    check(pg.locator('.pin-icon').count() == n_all and not pg.evaluate("(__fk.state().settings.areaTypes || {})['" + jm + "']"), 'Visa alla typer i området tar bort filtret')
    pg.evaluate("(() => { const s = __fk.state(); s.pins = s.pins.filter(p => p.id !== 'p-extra-pass'); __fk.renderAll(); })()")
    check(not errors, f'inga JS-fel på dator: {errors[:3]}')
    ctx.close()

    # ---------- Kartor offline (Lantmäteriet) och Meshtastic utan nät ----------
    lm = {'calls': 0, 'net': True}
    LM_AUTH = 'Basic ' + __import__('base64').b64encode('testare:hemligt'.encode()).decode()
    def lm_route(r):
        u = r.request.url
        if 'maps.lantmateriet.se' in u:
            h = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization', 'Access-Control-Allow-Methods': 'GET, OPTIONS'}
            if r.request.method == 'OPTIONS':
                return r.fulfill(status=204, headers=h)
            if not lm['net']:
                return r.abort('internetdisconnected')
            lm['calls'] += 1
            if r.request.headers.get('authorization') != LM_AUTH:
                return r.fulfill(status=401, body='Unauthorized', content_type='text/html', headers={'WWW-Authenticate': 'Basic realm="x"'})   # utan CORS, som hos Lantmäteriet
            return r.fulfill(status=200, body=tile['osm'], content_type='image/png', headers=h)
        return route(r)
    ctx = context(br, viewport={'width': 1280, 'height': 820}, color_scheme='light')
    ctx.route('**/*', lm_route)
    pg = ctx.new_page(); lerr = []
    pg.on('pageerror', lambda e: lerr.append(str(e)))
    pg.goto(APP); pg.wait_for_timeout(1000)
    pg.evaluate("""window.__toasts = []; new MutationObserver(() => window.__toasts.push(document.getElementById('toast').textContent)).observe(document.getElementById('toast'), {childList:true, characterData:true, subtree:true});
      window.__mesh = []; document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a'); if(a && a.href.startsWith('meshtastic:')){ e.preventDefault(); window.__mesh.push(a.href); } }, true);""")
    pg.click('#btnLayers'); pg.wait_for_timeout(150)
    check(pg.is_visible('#popOffline') and 'Terrängkarta' in pg.inner_text('#baseOpts'), 'Kartlager har Terrängkarta (Lantmäteriet) och knappen Kartor offline')
    pg.click('#popOffline'); pg.wait_for_timeout(200)
    check(pg.is_visible('#lmU') and pg.is_visible('#lmP') and not pg.is_visible('#lmGo'), 'utan inloggning frågar Kartor offline efter användarnamn och lösenord hos Lantmäteriet')
    pg.fill('#lmU', 'testare'); pg.fill('#lmP', 'fel'); pg.click('#lmSave'); pg.wait_for_timeout(600)
    check(any('godtog inte inloggningen' in t for t in pg.evaluate('window.__toasts')) and pg.evaluate('__fk.lmCred()') is None, 'fel lösenord: Lantmäteriet godtar inte inloggningen och den sparas inte')
    pg.fill('#lmP', 'hemligt'); pg.click('#lmSave'); pg.wait_for_timeout(600)
    check(pg.evaluate('__fk.lmCred() && __fk.lmCred().u') == 'testare' and pg.is_visible('#lmGo') and 'testare' in pg.inner_text('.modal'), 'rätt inloggning sparas på enheten och nedladdning visas')
    pg.click('#lmClose')
    # En jaktmark med gräns går att välja, och för stora områden går inte att ladda ned
    pg.evaluate("(() => { const a = __fk.state().areas[0]; a.border = '58.715,14.595;58.725,14.595;58.725,14.615;58.715,14.615'; __fk.map.setView([58.72, 14.60], 9); })()"); pg.wait_for_timeout(300)
    pg.evaluate('__fk.openOffline()'); pg.wait_for_timeout(200)
    opts = pg.eval_on_selector_all('#lmSrc option', 'o => o.map(x => x.textContent)')
    check(opts[0] == 'Det som syns på kartan' and 'Exempel: Jaktmarken' in opts, f'man kan ladda ned det som syns eller en jaktmark ({opts})')
    check(pg.input_value('#lmSrc') != 'view', 'finns en jaktmark med gräns är den förvald')
    pg.select_option('#lmSrc', 'view'); pg.wait_for_timeout(100)
    check(pg.is_disabled('#lmGo') and 'för stort' in pg.inner_text('#lmEst'), 'ett för stort område (hela kartvyn på zoomnivå 9) kan inte laddas ned')
    pg.select_option('#lmSrc', label='Exempel: Jaktmarken'); pg.wait_for_timeout(100)
    n_est = pg.evaluate("(() => { const s = __fk.lmSources().find(x => x.name === 'Exempel: Jaktmarken'); return __fk.lmCount(s.b, 8, 15); })()")
    check(not pg.is_disabled('#lmGo') and pg.input_value('#lmName') == 'Exempel: Jaktmarken' and f'{n_est} kartrutor' in pg.inner_text('#lmEst'), f'jaktmarken: {n_est} rutor för zoomnivå 8–15, med namnet förifyllt')
    c0 = lm['calls']
    pg.click('#lmGo')
    for _ in range(40):
        pg.wait_for_timeout(150)
        if pg.evaluate('(__fk.state().settings.offAreas || []).length'): break
    pg.wait_for_timeout(300)
    oa = pg.evaluate('__fk.state().settings.offAreas')
    check(len(oa) == 1 and oa[0]['tiles'] == n_est and lm['calls'] - c0 == n_est and oa[0]['bytes'] > 0 and 'Exempel: Jaktmarken' in pg.inner_text('#lmList'), f'jaktmarken laddas ned: {lm["calls"] - c0} rutor hämtade med inloggning och sparade ({oa and oa[0]["tiles"]})')
    pg.screenshot(path=f'{SHOTS}/d_kartor_offline.png')
    # Utan nät: kartan visas från de sparade rutorna, och inget hämtas från Lantmäteriet
    lm['net'] = False; c1 = lm['calls']
    pg.click('#lmClose'); pg.evaluate("document.querySelector('input[name=base][value=lm]').click()"); pg.wait_for_timeout(200)
    pg.evaluate('__fk.map.setView([58.72, 14.605], 14)'); pg.wait_for_timeout(1500)
    loaded = pg.evaluate("document.querySelectorAll('.leaflet-tile-loaded').length")
    check(pg.evaluate('__fk.state().settings.base') == 'lm' and loaded >= 4 and lm['calls'] == c1, f'utan nät visas Lantmäteriets karta från de sparade rutorna ({loaded} rutor)')
    pg.evaluate('__fk.map.setView([58.72, 14.605], 17)'); pg.wait_for_timeout(1200)
    check(pg.evaluate("document.querySelectorAll('.leaflet-tile-loaded').length") >= 1, 'på zoomnivå 17 förstoras zoomnivå 15, även utan nät')
    pg.screenshot(path=f'{SHOTS}/d_lantmateriet_offline.png')
    pg.evaluate('__fk.openOffline()'); pg.wait_for_timeout(200)
    pg.click('[data-lm-del]'); pg.click('[data-lm-del]'); pg.wait_for_timeout(600)
    k = pg.evaluate("__fk.lmKeys(__fk.lmSources().find(x => x.name === 'Exempel: Jaktmarken').b, 15, 15)[0]")
    check(pg.evaluate('(__fk.state().settings.offAreas || []).length') == 0 and pg.evaluate(f"__fk.lmGet('{k}').then(v => !v)"), 'Ta bort raderar den nedladdade kartan från telefonen')
    pg.click('#lmClose')
    # Välj på kartan: en ram som man flyttar och zoomar kartan under
    pg.evaluate('__fk.map.setView([58.72, 14.605], 13)'); pg.wait_for_timeout(300)
    pg.evaluate('__fk.openOffline()'); pg.wait_for_timeout(200)
    pg.select_option('#lmSrc', '__pick'); pg.wait_for_timeout(300)
    check(pg.is_visible('#lmFrame') and pg.is_visible('#lmPickBar') and not pg.is_visible('.modal') and 'kartrutor' in pg.inner_text('#lmPickEst'), 'Välj på kartan visar en ram och hur mycket den rymmer')
    fb = pg.evaluate('__fk.lmPickBounds()'); mb = pg.evaluate("(() => { const b = __fk.map.getBounds(); return {s:b.getSouth(), n:b.getNorth(), w:b.getWest(), e:b.getEast()}; })()")
    check(mb['s'] < fb['s'] < fb['n'] < mb['n'] and mb['w'] < fb['w'] < fb['e'] < mb['e'], f'ramen ligger innanför kartvyn ({fb})')
    pg.evaluate('__fk.map.setZoom(8, {animate:false})'); pg.wait_for_timeout(400)
    check(pg.is_disabled('#lmPickOk') and 'För stort' in pg.inner_text('#lmPickEst'), 'zoomar man ut för långt går ramen inte att välja')
    pg.evaluate('__fk.map.setZoom(13, {animate:false})'); pg.wait_for_timeout(400)
    pg.screenshot(path=f'{SHOTS}/d_valj_pa_kartan.png')
    pg.click('#lmPickOk'); pg.wait_for_timeout(300)
    check(not pg.is_visible('#lmFrame') and not pg.is_visible('#lmPickBar') and pg.input_value('#lmSrc') == 'pick' and pg.input_value('#lmName').startswith('Kartutsnitt') and not pg.is_disabled('#lmGo'), 'Välj det här området: tillbaka i Kartor offline med området förvalt')
    pg.click('#lmClose')
    # Meshtastic-knappen på kartan: fungerar utan nät och utan jaktlag (som i flygplansläge)
    check(not pg.is_visible('#btnMesh'), 'utan Meshtastic finns ingen Meshtastic-knapp på kartan')
    pg.evaluate("(() => { __fk.MESH.force = true; __fk.state().settings.mesh = {on:true, ch:1, via:'net'}; __fk.renderAll(); })()"); pg.wait_for_timeout(200)
    check(pg.is_visible('#btnMesh'), 'med Meshtastic påslaget finns knappen på kartan, även utan inloggning och jakt')
    pg.click('#btnMesh'); pg.wait_for_timeout(200)
    check('kanal 1' in pg.inner_text('.modal') and 'flygplansläge' in pg.inner_text('.modal'), 'fönstret säger kanal och att det fungerar i flygplansläge')
    pg.fill('#meshText', 'ö' * 110); pg.wait_for_timeout(100)
    check(pg.inner_text('#meshCount').startswith('220 / 200') and 'over' in pg.get_attribute('#meshCount', 'class'), 'räknaren visar byte och blir röd över 200')
    pg.click('#meshSend'); pg.wait_for_timeout(200)
    check(pg.evaluate('window.__mesh.length') == 0 and pg.is_visible('#meshText'), 'för lång text skickas inte')
    pg.fill('#meshText', 'Samling vid vägen'); pg.click('#meshSend'); pg.wait_for_timeout(200)
    u = pg.evaluate('window.__mesh[0] || ""')
    check(u.startswith('meshtastic://meshtastic/messages?contactKey=1%5Eall&message=') and urllib.parse.unquote(u.split('message=')[1]) == 'Samling vid vägen' and not pg.is_visible('#meshText'), f'Skicka öppnar Meshtastic med texten i kanal 1 ({u[:80]})')
    pg.evaluate('__fk.showMe(58.72, 14.61, 6)'); pg.click('#btnMesh'); pg.wait_for_timeout(150); pg.click('#meshPos'); pg.wait_for_timeout(200)
    u = urllib.parse.unquote(pg.evaluate('window.__mesh[1] || ""'))
    check('58.72000, 14.61000' in u and 'SWEREF' in u, 'Skicka min position fungerar från knappen på kartan')
    check(not lerr, f'kartor offline och Meshtastic: inga JS-fel {lerr[:2]}')
    ctx.close()

    # ---------- Mobil, mörkt läge ----------
    for scheme in ('light', 'dark'):
        ctx = context(br, viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, color_scheme=scheme)
        ctx.route('**/*', route)
        pg = ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(APP); pg.wait_for_timeout(1200)
        sh = pg.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--sheet-h")')
        check(pg.locator('.pin-icon').count() == 8, f'mobil {scheme}: 8 nålar, låda {sh}')
        pg.screenshot(path=f'{SHOTS}/m_{scheme}_peek.png')
        nav(pg, 'filter'); pg.wait_for_timeout(400)
        pg.screenshot(path=f'{SHOTS}/m_{scheme}_list.png')
        sw = pg.evaluate('document.documentElement.scrollWidth')
        check(sw <= 390, f'mobil {scheme}: ingen horisontell scroll ({sw})')
        if scheme == 'light':
            pg.evaluate('(() => { __fk.acct.tester = true; __fk.renderAll(); })()'); nav(pg, 'svamp'); pg.wait_for_timeout(300); pg.screenshot(path=f'{SHOTS}/m_svamp.png')
            nav(pg, 'filter'); pg.wait_for_timeout(300); pg.screenshot(path=f'{SHOTS}/m_filter.png')
            pg.click('#btnAdd'); pg.wait_for_timeout(400); pg.screenshot(path=f'{SHOTS}/m_place.png')
            pg.click('#placeOk'); pg.wait_for_timeout(300); pg.screenshot(path=f'{SHOTS}/m_form.png')
            pg.keyboard.press('Escape')
            # dra lådan
            hb = pg.locator('#handle').bounding_box()
            pg.locator('#handle').tap(); pg.wait_for_timeout(400)
            h1 = pg.evaluate('document.getElementById("panel").getBoundingClientRect().height')
            check(h1 > 300, f'tryck på handtaget fäller ut lådan ({h1:.0f}px)')
            hb = pg.locator('#handle').bounding_box(); x0, y0 = hb['x'] + hb['width'] / 2, hb['y'] + hb['height'] / 2
            pg.evaluate("__fk.setSheet('peek', true)"); pg.wait_for_timeout(350)
            hb = pg.locator('#handle').bounding_box(); y0 = hb['y'] + hb['height'] / 2
            pg.mouse.move(x0, y0); pg.mouse.down(); pg.mouse.move(x0, y0 + 30, steps=5); pg.mouse.move(x0, y0 + 80, steps=5); pg.mouse.up(); pg.wait_for_timeout(400)
            h2 = pg.evaluate('document.getElementById("panel").getBoundingClientRect().height')
            check(pg.evaluate('__fk.sheet()') == 'min' and 40 <= h2 <= 50, f'lådan kan dras ned till bara handtaget ({h2:.0f}px)')
            mn = pg.evaluate("(() => { const h = handle.getBoundingClientRect(); return {h:h.height, head:getComputedStyle(pHead).visibility, tabs:getComputedStyle(subTabs).visibility}; })()")
            check(mn['h'] >= 44 and mn['head'] == 'hidden' and mn['tabs'] == 'hidden', f'i lägsta läget är handtaget ett fingertryck högt, och inget halvt synligt innehåll syns under det ({mn})')
            pg.locator('#handle').tap(); pg.wait_for_timeout(400)
            check(pg.evaluate('__fk.sheet()') == 'peek', 'tryck på handtaget tar fram flikarna igen')
            # med telefonens knapprad (Android): handtaget ligger helt ovanför den och går att dra upp igen
            pg.evaluate("document.documentElement.style.setProperty('--safe-area-inset-bottom', '48px'); __fk.setSheet('min', true)"); pg.wait_for_timeout(400)
            hb = pg.locator('#handle').bounding_box(); ih = pg.evaluate('innerHeight')
            check(hb['height'] >= 44 and hb['y'] + hb['height'] <= ih - 48 + 1, f'lägsta läget: hela handtaget syns ovanför knappraden ({hb["y"]:.0f}–{hb["y"] + hb["height"]:.0f} av {ih - 48})')
            y0 = hb['y'] + hb['height'] / 2
            pg.mouse.move(x0, y0); pg.mouse.down(); pg.mouse.move(x0, y0 - 40, steps=5); pg.mouse.move(x0, y0 - 300, steps=5); pg.mouse.up(); pg.wait_for_timeout(400)
            check(pg.evaluate('__fk.sheet()') in ('half', 'full'), f'från lägsta läget går lådan att dra upp igen ({pg.evaluate("__fk.sheet()")})')
            pg.evaluate("document.documentElement.style.removeProperty('--safe-area-inset-bottom'); __fk.setSheet('peek', true)"); pg.wait_for_timeout(400)
            pg.click('#btnAdd'); pg.wait_for_timeout(500)
            check(pg.evaluate('__fk.sheet()') == 'min' and not pg.is_visible('.loupe'), 'vid placering går lådan ned till handtaget, utan förstoringsglas (det behövs inte för nålar)')
            pg.click('#placeCancel'); pg.wait_for_timeout(400)
            check(pg.evaluate('__fk.sheet()') == 'peek' and not pg.is_visible('.loupe'), 'efter placering kommer flikarna tillbaka')
            # sidan ska aldrig gå att scrolla på telefon, i något lådläge
            for st in ('min', 'peek', 'half', 'full'):
                pg.evaluate(f"__fk.setSheet('{st}', true)"); pg.wait_for_timeout(350)
                dims = pg.evaluate('[document.documentElement.scrollHeight, document.documentElement.scrollWidth, innerHeight, innerWidth]')
                check(dims[0] <= dims[2] and dims[1] <= dims[3], f'mobil, låda {st}: sidan ryms på skärmen {dims}')
            # dra nedåt var som helst i panelen och i rutorna, inte bara i handtaget
            cdp = ctx.new_cdp_session(pg)
            pg.evaluate("__fk.setTab('filter')"); pg.evaluate("__fk.setSheet('half', true)"); pg.wait_for_timeout(350)
            pb = pg.locator('#pBody').bounding_box(); y1 = pg.locator('#findBox .listbar').bounding_box(); y1 = y1['y'] + y1['height'] + 20
            swipe(cdp, 200, y1, 220); pg.wait_for_timeout(400)
            mb = pg.locator('#btnMenu').bounding_box()
            check(pg.evaluate('__fk.sheet()') in ('peek', 'min') and pg.evaluate('pBody.scrollTop') == 0, f'drag nedåt i listan fäller ned panelen ({pg.evaluate("__fk.sheet()")})')
            check(pg.evaluate('__fk.sheet()') == 'peek' and mb and mb['y'] + mb['height'] <= 844 and pg.is_visible('#btnMenu'), 'efter draget syns kartan och menyknappen')
            pg.evaluate("__fk.setSheet('half', true)"); pg.wait_for_timeout(350)
            swipe(cdp, 200, pb['y'] + 200, -150); pg.wait_for_timeout(400)
            st = pg.evaluate('pBody.scrollTop')
            check(pg.evaluate('__fk.sheet()') == 'half' and st > 50, f'drag uppåt rullar listan som vanligt, panelen ligger kvar ({st})')
            swipe(cdp, 200, pb['y'] + 100, 80); pg.wait_for_timeout(400)
            st2 = pg.evaluate('pBody.scrollTop')
            check(pg.evaluate('__fk.sheet()') == 'half' and st2 < st, f'är listan nedrullad rullar draget nedåt först upp listan ({st} -> {st2})')
            pg.evaluate('pBody.scrollTop = 0'); pg.wait_for_timeout(100)
            swipe(cdp, 200, pb['y'] + 100, 120, dx=200); pg.wait_for_timeout(400)
            check(pg.evaluate('__fk.sheet()') == 'half', 'ett drag mest åt sidan fäller inte ned panelen')
            pg.evaluate("__fk.setSheet('full', true)"); pg.wait_for_timeout(350)
            # snabb svepning: händelserna skapas i sidan, så att hastigheten inte beror på hur snabb testmaskinen är
            pg.evaluate("""(() => { const el = document.querySelector('#paneFilter'), r = document.querySelector('#findBox .listbar').getBoundingClientRect(), y = r.bottom + 20;
              const ev = (type, yy) => { const t = yy == null ? [] : [new Touch({identifier:1, target:el, clientX:200, clientY:yy})]; el.dispatchEvent(new TouchEvent(type, {touches:t, targetTouches:t, changedTouches:t.length ? t : [new Touch({identifier:1, target:el, clientX:200, clientY:y + 60})], bubbles:true, cancelable:true})); };
              const wait = ms => { const t0 = performance.now(); while(performance.now() - t0 < ms); };
              ev('touchstart', y); [10, 20, 40, 60].forEach(d => { wait(3); ev('touchmove', y + d); }); wait(3); ev('touchend', null); })()"""); pg.wait_for_timeout(400)
            check(pg.evaluate('__fk.sheet()') == 'half', f'en snabb svepning nedåt går ett läge ned ({pg.evaluate("__fk.sheet()")})')
            pg.evaluate("__fk.setSheet('half', true)"); pg.wait_for_timeout(350)
            fb = pg.locator('#listSearch').bounding_box()
            swipe(cdp, fb['x'] + 20, fb['y'] + fb['height'] / 2, 220); pg.wait_for_timeout(400)
            check(pg.evaluate('__fk.sheet()') == 'half', 'drag som börjar i ett textfält fäller inte ned panelen')
            # rutor (till exempel nålens formulär): dra nedåt för att stänga
            pg.evaluate("__fk.setSheet('peek', true)")
            pg.click('#btnAdd'); pg.wait_for_timeout(400); pg.click('#placeOk'); pg.wait_for_timeout(400)
            hb2 = pg.locator('.modal h2').bounding_box()
            swipe(cdp, 200, hb2['y'] + 5, 40, steps=8); pg.wait_for_timeout(350)
            check(pg.locator('.modal').count() == 1 and pg.evaluate("getComputedStyle(document.querySelector('.modal')).transform") == 'none', 'ett kort drag stänger inte rutan, den glider tillbaka')
            swipe(cdp, 200, hb2['y'] + 5, 260, steps=12); pg.wait_for_timeout(400)
            check(pg.locator('.modal').count() == 0, 'ruta stängs när den dras nedåt')
            pg.click('#btnAdd'); pg.wait_for_timeout(400); pg.click('#placeOk'); pg.wait_for_timeout(400)
            pg.locator('.modal input.input').first.fill('Testnål')
            hb2 = pg.locator('.modal h2').bounding_box()
            swipe(cdp, 200, hb2['y'] + 5, 260, steps=12); pg.wait_for_timeout(400)
            check(pg.locator('.modal').count() == 1 and 'Spara eller Avbryt' in pg.inner_text('#toast'), 'har man skrivit i rutan stängs den inte av ett drag, och man får veta varför')
            pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
            if pg.is_visible('#placeCancel'): pg.click('#placeCancel'); pg.wait_for_timeout(300)
            pg.evaluate("__fk.setSheet('peek', true)"); pg.wait_for_timeout(350)
            pg.evaluate('window.scrollTo(0, 400); document.body.scrollTop = 400; document.documentElement.scrollTop = 400')
            pg.wait_for_timeout(100)
            sc = pg.evaluate('[scrollX, scrollY, document.body.scrollTop, document.documentElement.scrollTop]')
            check(sc == [0, 0, 0, 0], f'mobil: sidan går inte att scrolla {sc}')
            css = pg.evaluate("(() => { const h = getComputedStyle(document.documentElement), b = getComputedStyle(document.body); return [h.overflowY, b.position, b.touchAction, h.overscrollBehaviorY]; })()")
            check(css == ['hidden', 'fixed', 'manipulation', 'none'], f'mobil: html/body är låsta mot scroll och dubbeltryckszoom {css}')
            small = pg.evaluate("""[...document.querySelectorAll('input,select,textarea')].filter(e => !['checkbox','radio','range','file','color','hidden'].includes(e.type) && parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.id || e.className)""")
            check(not small, f'mobil: inga fält under 16 px som får iPhone att zooma in {small}')
        check(not errs, f'mobil {scheme}: inga JS-fel {errs[:2]}')
        ctx.close()
    # Kartknapparna på en liten telefon med statusrad och knapprad: alla i en kolumn när panelen är nedfälld, − alltid under +
    ctx = context(br, viewport={'width': 362, 'height': 732}, device_scale_factor=1, is_mobile=True, has_touch=True)
    ctx.route('**/*', route)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(APP); pg.wait_for_timeout(1200)
    ctrls = """(() => { const R = e => e.getBoundingClientRect(), p = R(panel), f = R(btnAdd), b = [...document.querySelectorAll('.ctrls .ctrl')].filter(e => !e.hidden).map(R), i = R(btnZoomIn), o = R(btnZoomOut);
      return {n:b.length, cols:new Set(b.map(r => Math.round(r.left))).size, cs:parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cs')) || 44, w:Math.round(b[0].width),
        over:b.filter(r => r.bottom > p.top || r.top < 0 || r.left < 0 || (r.bottom > f.top && r.top < f.bottom && r.right > f.left && r.left < f.right)).length,
        zoom:Math.round(o.left) === Math.round(i.left) && o.top > i.bottom && o.top - i.bottom <= 10,
        right:Math.round(i.right) >= Math.max(...b.map(r => Math.round(r.right))) && o.bottom <= f.top && f.top - o.bottom <= 16}; })()"""
    c0 = pg.evaluate(ctrls)
    check(c0['cs'] == 44 and c0['cols'] == 1 and c0['zoom'] and c0['right'], f'med få knappar behåller de full storlek (44 px) i en kolumn {c0}')
    pg.evaluate("""document.documentElement.style.setProperty('--safe-area-inset-bottom', '48px'); document.documentElement.style.setProperty('--safe-area-inset-top', '24px');
      document.querySelectorAll('.ctrls .ctrl').forEach(b => b.hidden = false); dispatchEvent(new Event('resize')); __fk.setSheet('peek', true)""")
    pg.wait_for_timeout(500)
    c1 = pg.evaluate(ctrls)
    check(c1['n'] == 10 and c1['cols'] == 1 and c1['over'] == 0 and 36 <= c1['cs'] < 44 and c1['w'] == c1['cs'] and c1['zoom'] and c1['right'], f'alla tio knappar ryms i en kolumn ovanför plusknappen när panelen är nedfälld, lite mindre, och − ligger under + {c1}')
    pg.screenshot(path=f'{SHOTS}/m_ctrls_peek.png')
    pg.evaluate("__fk.setSheet('half', true)"); pg.wait_for_timeout(500)
    c2 = pg.evaluate(ctrls)
    check(c2['cols'] >= 2 and c2['cs'] == c1['cs'] and c2['zoom'] and c2['right'], f'med panelen halvöppen fortsätter knapparna i fler kolumner, med samma storlek, och + och − ligger kvar i högerkanten ovanför plusknappen {c2}')
    pg.screenshot(path=f'{SHOTS}/m_ctrls_half.png')
    for _ in range(2):
        pg.evaluate("__fk.setSheet('peek', true)"); pg.wait_for_timeout(300)
        pg.evaluate("['btnBell','btnObs','btnMesh','btnSos'].forEach(id => document.getElementById(id).hidden = true)"); pg.wait_for_timeout(300)
    c3 = pg.evaluate(ctrls)
    check(c3['cs'] == 44 and c3['cols'] == 1, f'döljs knappar blir de stora igen {c3}')
    # Felsökning: en ruta som räknar vad appen gör
    pg.evaluate("__fk.setSheet('peek', true)"); nav(pg, 'installningar'); pg.wait_for_timeout(300)
    pg.check('#popDiag'); pg.wait_for_timeout(100); pg.evaluate('__fk.renderAll(); __fk.renderAll()'); pg.wait_for_timeout(1200)
    dg = pg.inner_text('#diagBox') if pg.is_visible('#diagBox') else ''
    check('Felsökning' in dg and 'renderAll: ' in dg and 'sparläge av' in dg and pg.evaluate("localStorage.getItem('jk.diag')") == '1', f'Felsökning visar en ruta som räknar omritningar ({dg[:80]!r})')
    pg.reload(); pg.wait_for_timeout(1200)
    check(pg.is_visible('#diagBox'), 'felsökningen är kvar efter omstart')
    nav(pg, 'installningar'); pg.wait_for_timeout(300); pg.uncheck('#popDiag'); pg.wait_for_timeout(200)
    check(not pg.is_visible('#diagBox') and pg.evaluate("window.__diag") is None, 'och går att stänga av')
    check(not errs, f'kartknapparna: inga JS-fel {errs[:2]}')
    ctx.close()

    # ---------- Introduktionen ----------
    # Första gången appen startas visas introduktionen av sig själv (br.new_context: utan markeringen att den är visad)
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, color_scheme='light')
    ctx.route('**/*', route)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(APP); pg.wait_for_timeout(1200)
    it = pg.inner_text('#paneIntro') if pg.is_visible('#paneIntro') else ''
    check(pg.inner_text('#pTitle') == 'Introduktion' and pg.evaluate("__fk.sheet()") == 'full' and pg.evaluate("localStorage.getItem('jk.intro')") == '1',
          f'första starten: introduktionen visas av sig själv, med panelen uppfälld ({pg.inner_text("#pTitle")})')
    need = ['Inloggning', 'Platsåtkomst', 'Exakt', 'När appen används', 'Tillåt alltid', 'Obegränsad', 'Aviseringar', 'Rörelse och kompass', 'iPhone',
            'Fickläge', 'skärmen', 'Lantmäteriet', 'Kartor offline',
            'Gå med med kod', 'Områden', 'Jag deltar', 'Avböj', 'Dela min position', 'Jag är på passet', '40 m', 'Lämnar passet', 'Chatt', 'SOS', '112',
            'Viltobservation', 'Fällt vilt', 'För jaktledaren', 'Ny jakt', 'såtar', 'skjutriktningar', 'hundförare', 'återsamling', 'Jaktkoden']
    miss = [w for w in need if w.lower() not in it.lower()]
    check(not miss, f'introduktionen tar upp inställningarna och hur appen används (saknas: {miss})')
    check(pg.locator('#paneIntro .in-ok').count() == 0, 'utloggad och utan Lantmäteriet: inget är markerat som klart')
    pg.screenshot(path=f'{SHOTS}/m_intro.png')
    pg.evaluate("document.getElementById('pBody').scrollTop = 99999"); pg.wait_for_timeout(200)
    pg.screenshot(path=f'{SHOTS}/m_intro_end.png')
    # Kom igång: utloggad går den till Mitt konto. Nästa start visas Jakt som vanligt.
    pg.click('#paneIntro [data-in="go"]'); pg.wait_for_timeout(200)
    check(pg.inner_text('#pTitle') == 'Mitt konto' and pg.is_visible('[data-j="login-google"]'), 'Kom igång går till inloggningen när man inte är inloggad')
    pg.reload(); pg.wait_for_timeout(1200)
    check(pg.inner_text('#pTitle') == 'Jakt' and not pg.is_visible('#paneIntro'), 'andra starten: appen startar i Jakt')
    nav(pg, 'intro')
    check(pg.inner_text('#pTitle') == 'Introduktion' and 'Platsåtkomst' in pg.inner_text('#paneIntro'), 'introduktionen finns i sidomenyn')
    pg.evaluate("localStorage.setItem('jk.lm', JSON.stringify({u:'x', p:'y'}))"); nav(pg, 'intro')
    check('Konto inlagt' in pg.inner_text('#paneIntro'), 'med ett konto hos Lantmäteriet är det markerat som klart')
    pg.click('#paneIntro [data-in="offline"]'); pg.wait_for_timeout(300)
    check(pg.is_visible('.modal') and 'Kartor offline' in pg.inner_text('.modal'), 'knappen Kartor offline öppnar fönstret för Lantmäteriets karta')
    pg.evaluate("localStorage.removeItem('jk.lm')")
    # Aviseringar på webben: texten följer webbläsarens läge (inte svarat, nekat, tillåtna, saknas)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200); nav(pg, 'intro')
    # Läget sätts i testet: webbläsarens eget standardläge skiljer sig mellan datorer (i CI är aviseringar nekade)
    def notif_state(v):
        pg.evaluate("v => { if(v === 'none') delete window.Notification; else Object.defineProperty(Notification, 'permission', {configurable:true, get:() => v}); __fk.setTab('intro'); }", v)
        pg.wait_for_timeout(150)
        return pg.inner_text('#paneIntro')
    t = notif_state('default')
    check('välj Tillåt när webbläsaren frågar' in t and pg.is_visible('#paneIntro [data-in="notif"]'), 'webben, utan svar: introduktionen har knappen Tillåt aviseringar')
    t = notif_state('denied')
    check('Du har nekat aviseringar' in t and 'webbläsarens inställningar för sidan' in t and not pg.is_visible('#paneIntro [data-in="notif"]'), 'webben, nekat: ingen knapp (webbläsaren frågar inte igen), utan vägen i webbläsarens inställningar')
    t = notif_state('granted')
    check('✓ Tillåtna' in t and 'Vill du stänga av dem' in t and not pg.is_visible('#paneIntro [data-in="notif"]'), 'webben, tillåtna: markerat som klart, och var de stängs av')
    t = notif_state('none')
    check('kan inte visa aviseringar' in t and 'hemskärmen' in t, 'utan aviseringar i webbläsaren: introduktionen förklarar att iPhone kräver hemskärmen')
    check(not errs, f'introduktionen: inga JS-fel {errs[:2]}')
    ctx.close()
    # Öppnas appen första gången med en inbjudningslänk visas Mitt konto med koden, och introduktionen nästa gång
    ctx = br.new_context(viewport={'width': 1280, 'height': 820}, color_scheme='light')
    ctx.route('**/*', route)
    pg = ctx.new_page()
    pg.goto(APP + '#j-ABC123'); pg.wait_for_timeout(1200)
    check(pg.inner_text('#pTitle') == 'Mitt konto' and pg.evaluate("localStorage.getItem('jk.intro')") is None, 'inbjudningslänken går före introduktionen')
    pg.goto(APP); pg.wait_for_timeout(1200)
    check(pg.inner_text('#pTitle') == 'Introduktion', 'och introduktionen visas nästa gång')
    ctx.close()
    br.close()

print('\n' + ('ALLA TESTER OK' if not fails else f'{len(fails)} FEL: ' + '; '.join(fails)))
sys.exit(1 if fails else 0)
