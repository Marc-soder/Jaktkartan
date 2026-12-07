import json, os, sys
from playwright.sync_api import sync_playwright
from offline import offline, context
B=os.path.dirname(os.path.abspath(__file__)); APP='file://'+os.path.join(os.path.dirname(B),'index.html')
CHROME=os.environ.get('CHROME_PATH') or None
os.makedirs(os.path.join(B,'shots'),exist_ok=True)
tile=open(os.path.join(B,'tile_osm.png'),'rb').read(); fails=[]; over=[]

def nav(pg, tab):
    """Sidomenyn: öppna menyn och välj en sida."""
    pg.click('#btnMenu'); pg.wait_for_timeout(100); pg.click(f'#tab-{tab}'); pg.wait_for_timeout(100)

def check(c,m):
    print(('PASS ' if c else 'FAIL ')+m); (None if c else fails.append(m))
def route(r):
    u=r.request.url
    if u.startswith('file:'): return r.continue_()
    if 'overpass-api.de' in u:
        over.append(u)
        return r.fulfill(status=200,content_type='application/json',headers={'Access-Control-Allow-Origin':'*'},body=json.dumps({'elements':[
          {'type':'way','id':1,'tags':{'highway':'track'},'geometry':[{'lat':58.72,'lon':14.60},{'lat':58.721,'lon':14.61}]},
          {'type':'way','id':2,'tags':{'highway':'path'},'geometry':[{'lat':58.71,'lon':14.60},{'lat':58.711,'lon':14.61},{'lat':58.712,'lon':14.62}]},
          {'type':'node','id':3,'lat':59,'lon':17}]}))
    if offline(r): return
    return r.fulfill(status=200,body=tile,content_type='image/png')
with sync_playwright() as p:
    br=p.chromium.launch(executable_path=CHROME)
    for name,vp in (('desktop',dict(viewport={'width':1280,'height':820})),('mobil',dict(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,device_scale_factor=2))):
        ctx=context(br, **vp); ctx.route('**/*',route); pg=ctx.new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.goto(APP); pg.wait_for_timeout(1200)
        ha=pg.evaluate('__fk.areaHa([[59.00,17.00],[59.00,17.01],[59.01,17.01],[59.01,17.00]])')
        check(63.0<ha<64.8, f'{name}: areal för 0,01° ruta vid 59°N = {ha:.2f} ha (väntat ca 63,9)')
        nav(pg, 'filter'); pg.wait_for_timeout(300)
        pg.locator('#paneFilter [data-act="area-edit"]').first.click(); pg.wait_for_timeout(200)
        check('Ingen gräns' in pg.inner_text('#paneArea'), f'{name}: området saknar gräns från början')
        pg.click('#afDraw'); pg.wait_for_timeout(500)
        check(pg.is_visible('#drawbar') and not pg.is_visible('#btnAdd') and pg.is_disabled('#drawOk'), f'{name}: ritläge öppet, Klar avstängd')
        box=pg.locator('#map').bounding_box(); W,H=box['width'],box['height']
        top = 0.12 if name=='desktop' else 0.10
        pts=[(0.25,top),(0.6,top),(0.6,0.3),(0.3,0.36),(0.2,0.25)]
        tap = (lambda x,y: pg.touchscreen.tap(x,y)) if name=='mobil' else (lambda x,y: pg.mouse.click(x,y))
        for fx,fy in pts: tap(box['x']+W*fx, box['y']+H*fy); pg.wait_for_timeout(350)
        check('5 punkter' in pg.inner_text('#drawText') and ' ha' in pg.inner_text('#drawText'), f'{name}: fem hörn ritade: {pg.inner_text("#drawText")}')
        pg.click('#drawUndo'); pg.wait_for_timeout(100)
        check('4 punkter' in pg.inner_text('#drawText'), f'{name}: Ångra tar bort senaste punkten')
        if name=='desktop':
            pg.mouse.click(box['x']+W*0.5, box['y']+H*0.5, button='right'); pg.wait_for_timeout(200)
            check(not pg.is_visible('#pinForm'), 'desktop: högerklick i ritläge öppnar inte nålformulär')
        pg.click('#drawOk'); pg.wait_for_timeout(400)
        st=pg.evaluate('__fk.state()'); a=[x for x in st['areas'] if x.get('border')]
        check(len(a)==1 and len(a[0]['border'].split(';'))==4 and not pg.is_visible('#drawbar') and pg.is_visible('#btnAdd'), f'{name}: gränsen sparad med 4 punkter, ritläge stängt')
        n=pg.evaluate('(() => { let n=0; __fk.map.eachLayer(l => { if(l instanceof L.Polygon && l.options.className !== "wind-sector") n++; }); return n; })()')
        check(n==2, f'{name}: gränsen ritas på kartan ({n} lager)')
        aid=a[0]['id']
        # zooma till området
        pg.evaluate('__fk.map.setView([62, 15], 6, {animate:false})'); pg.wait_for_timeout(300)
        pg.evaluate(f'__fk.zoomToArea("{aid}")'); pg.wait_for_timeout(900)
        inb=pg.evaluate(f'(() => {{ const b=__fk.map.getBounds(), a=__fk.state().areas.find(x => x.id==="{aid}"); return a.border.split(";").every(p => b.contains(p.split(",").map(Number))); }})()')
        check(inb and pg.evaluate('__fk.map.getZoom()') >= 12, f'{name}: Zooma till området visar hela gränsen')
        pg.evaluate('__fk.map.setView([62, 15], 6, {animate:false})'); pg.wait_for_timeout(300)
        nav(pg, 'filter'); pg.wait_for_timeout(400); pg.click(f'[data-act="area-zoom"][data-id="{aid}"]'); pg.wait_for_timeout(1000)
        inb=pg.evaluate(f'(() => {{ const b=__fk.map.getBounds(), a=__fk.state().areas.find(x => x.id==="{aid}"); return a.border.split(";").every(p => b.contains(p.split(",").map(Number))); }})()')
        check(inb, f'{name}: zoomknappen under Filter zoomar till området')
        # dölj området -> gränsen försvinner
        nav(pg, 'filter'); pg.wait_for_timeout(500); pg.evaluate(f'document.getElementById("ar-{aid}").click()'); pg.wait_for_timeout(200)
        n=pg.evaluate('(() => { let n=0; __fk.map.eachLayer(l => { if(l instanceof L.Polygon && l.options.className !== "wind-sector") n++; }); return n; })()')
        check(n==0, f'{name}: släckt område döljer gränsen')
        pg.evaluate(f'document.getElementById("ar-{aid}").click()')
        # avbryt ändrar inget
        # redigera en befintlig gräns: lägga till och ta bort punkter mitt i
        orig=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]['border'].split(';')
        pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200); pg.click('[data-ring-edit="0"]'); pg.wait_for_timeout(500)
        check(pg.locator('.drag-handle.border').count()==4 and pg.locator('.drag-handle.mid').count()==4 and pg.is_disabled('#drawUndo') and pg.is_hidden('#drawDel'), f'{name}: befintlig gräns laddas med 4 punkter och 4 plus mellan dem')
        P0=pg.evaluate('__fk.drawingPts()')
        pg.locator('.drag-handle.mid').nth(1).click(); pg.wait_for_timeout(300)
        P1=pg.evaluate('__fk.drawingPts()')
        mid=[(P0[1][0]+P0[2][0])/2, (P0[1][1]+P0[2][1])/2]
        check(len(P1)==5 and abs(P1[2][0]-mid[0]) < 1e-4 and abs(P1[2][1]-mid[1]) < 1e-4 and P1[1]==P0[1] and P1[3]==P0[2], f'{name}: tryck på + lägger in en punkt mellan punkt 2 och 3')
        # dra ett + till en ny plats
        mb=pg.locator('.drag-handle.mid').nth(0).bounding_box(); mx, my = mb['x']+mb['width']/2, mb['y']+mb['height']/2
        pg.mouse.move(mx, my); pg.mouse.down(); pg.mouse.move(mx+10, my-10, steps=4); pg.mouse.move(mx+20, my-30, steps=5); vis=pg.is_visible('.loupe'); pg.mouse.up(); pg.wait_for_timeout(300)
        P2=pg.evaluate('__fk.drawingPts()')
        dm=[(P1[0][0]+P1[1][0])/2, (P1[0][1]+P1[1][1])/2]
        check(len(P2)==6 and P2[0]==P1[0] and P2[2]==P1[1] and abs(P2[1][0]-dm[0]) > 1e-5 and vis, f'{name}: dra ett + lägger in en punkt där man släpper, med förstoringsglas')
        # markera och ta bort en punkt
        pg.locator('.drag-handle.border').nth(3).click(); pg.wait_for_timeout(200)
        check(pg.locator('.drag-handle.border.sel').count()==1 and pg.is_visible('#drawDel') and 'markerad' in pg.inner_text('#drawText'), f'{name}: tryck på en punkt markerar den')
        pg.click('#drawDel'); pg.wait_for_timeout(200)
        P3=pg.evaluate('__fk.drawingPts()')
        check(len(P3)==5 and P3==P2[:3]+P2[4:] and pg.is_hidden('#drawDel'), f'{name}: Ta bort punkt tar bort just den punkten')
        pg.click('#drawUndo'); pg.wait_for_timeout(150)
        check(pg.evaluate('__fk.drawingPts()')==P2, f'{name}: Ångra tar tillbaka den borttagna punkten')
        pg.click('#drawUndo'); pg.click('#drawUndo'); pg.wait_for_timeout(150)
        check(pg.evaluate('__fk.drawingPts()')==P0 and pg.is_disabled('#drawUndo'), f'{name}: Ångra flera gånger går tillbaka till den sparade gränsen')
        # en markerad punkt avmarkeras av ett tryck i kartan, som inte lägger till någon punkt
        pg.locator('.drag-handle.border').nth(0).click(); pg.wait_for_timeout(150)
        tap(box['x']+W*0.45, box['y']+H*0.6); pg.wait_for_timeout(250)
        check(pg.locator('.drag-handle.border.sel').count()==0 and len(pg.evaluate('__fk.drawingPts()'))==4, f'{name}: tryck i kartan tar bort markeringen utan att lägga till en punkt')
        pg.locator('.drag-handle.mid').nth(2).click(); pg.wait_for_timeout(200)
        pg.click('#drawCancel'); pg.wait_for_timeout(200)
        check([x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]['border'].split(';')==orig, f'{name}: Avbryt lämnar gränsen orörd')
        pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200); pg.click('[data-ring-edit="0"]'); pg.wait_for_timeout(400)
        pg.locator('.drag-handle.mid').nth(0).click(); pg.wait_for_timeout(200); pg.click('#drawOk'); pg.wait_for_timeout(300)
        nb=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]['border'].split(';')
        check(len(nb)==5 and nb[0]==orig[0] and nb[2:]==orig[1:], f'{name}: Klar sparar gränsen med den inlagda punkten, resten oförändrad')
        pg.evaluate(f'(() => {{ const a=__fk.state().areas.find(x => x.id === "{aid}"); a.border="{";".join(orig)}"; __fk.renderAll(); }})()')
        # import från KML
        pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200)
        with pg.expect_file_chooser() as fc: pg.click('#afImport')
        fc.value.set_files(os.path.join(B,'fixtures/border.kml')); pg.wait_for_timeout(500)
        b=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]['border']
        kml='59.00000,17.00000;59.00000,17.01000;59.01000,17.01000;59.01000,17.00000'
        check(b==";".join(orig)+'|'+kml, f'{name}: KML-yta importerad som en ny gränsdel, den gamla finns kvar: {b[-60:]}')
        # flera gränsdelar i samma område
        n=pg.evaluate('(() => { let n=0; __fk.map.eachLayer(l => { if(l instanceof L.Polygon && l.options.className !== "wind-sector") n++; }); return n; })()')
        check(n==4, f'{name}: båda gränsdelarna ritas på kartan ({n} lager)')
        pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200)
        txt=pg.inner_text('#paneArea')
        check(pg.locator('[data-ring-edit]').count()==2 and 'Del 1' in txt and 'Del 2' in txt and 'Totalt' in txt and 'Rita en till del' in txt, f'{name}: områdesformuläret listar två delar och totalen')
        pg.click('[data-ring-edit="1"]'); pg.wait_for_timeout(400)
        check(pg.evaluate('__fk.drawingPts()')==[[59,17],[59,17.01],[59.01,17.01],[59.01,17]] and pg.evaluate('(() => { let n=0; __fk.map.eachLayer(l => { if(l instanceof L.Polygon && l.options.className !== "wind-sector") n++; }); return n; })()')==3, f'{name}: Ändra del 2 laddar just den delen, del 1 syns kvar')
        pg.locator('.drag-handle.mid').nth(0).click(); pg.wait_for_timeout(200); pg.click('#drawOk'); pg.wait_for_timeout(300)
        rs=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]['border'].split('|')
        check(len(rs)==2 and rs[0]==";".join(orig) and len(rs[1].split(';'))==5, f'{name}: ändringen sparas i del 2, del 1 orörd')
        pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200); pg.click('#afDraw'); pg.wait_for_timeout(400)
        check(pg.evaluate('__fk.drawingPts()')==[], f'{name}: Rita en till del börjar med en tom del')
        for fx,fy in ((0.7,0.6),(0.8,0.6),(0.8,0.7)): tap(box['x']+W*fx, box['y']+H*fy); pg.wait_for_timeout(250)
        pg.click('#drawOk'); pg.wait_for_timeout(300)
        rs=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]['border'].split('|')
        check(len(rs)==3 and rs[0]==";".join(orig) and 'delar' in pg.inner_text('#toast'), f'{name}: en tredje del läggs till: {pg.inner_text("#toast")}')
        pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200); pg.click('[data-ring-del="0"]'); pg.click('[data-ring-del="0"]'); pg.wait_for_timeout(300)
        rs=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]['border'].split('|')
        check(len(rs)==2 and len(rs[0].split(';'))==5, f'{name}: en enskild del kan tas bort')
        pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200); pg.click('[data-ring-del="1"]'); pg.click('[data-ring-del="1"]'); pg.wait_for_timeout(300)
        r1=pg.evaluate('''__fk.parseRing('{"type":"Feature","geometry":{"type":"Polygon","coordinates":[[[17,59],[17.01,59],[17.01,59.01],[17,59]]]}}').length''')
        r2=pg.evaluate('''__fk.parseRing('<gpx><trk><trkseg><trkpt lat="59" lon="17"/><trkpt lat="59.01" lon="17"/><trkpt lat="59.01" lon="17.01"/></trkseg></trk></gpx>').length''')
        check(r1==3 and r2==3, f'{name}: GeoJSON-polygon (utan den upprepade slutpunkten) och GPX-spår tolkas ({r1}, {r2})')
        # ta bort gräns
        pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200); pg.click('[data-ring-del="0"]'); pg.click('[data-ring-del="0"]'); pg.wait_for_timeout(300)
        check(not [x for x in pg.evaluate('__fk.state().areas') if x.get('border')], f'{name}: gränsen borttagen efter bekräftelse')
        # ---- Import av fastighetsgränser: alla ytor i filen, och SWEREF 99 (påhittade fastigheter i Tiveden) ----
        if name == 'desktop':
            pf = pg.evaluate("""(() => {
              const sq = (la, lo, d) => [[lo, la], [lo + d, la], [lo + d, la + d / 2], [lo, la + d / 2], [lo, la]];
              const geo = {type:'FeatureCollection', features:[
                {type:'Feature', properties:{beteckning:'PÅHITTAD 9:99'}, geometry:{type:'MultiPolygon', coordinates:[[sq(58.700, 14.550, .01)], [sq(58.710, 14.570, .01)]]}},
                {type:'Feature', properties:{beteckning:'PÅHITTAD 9:98'}, geometry:{type:'Polygon', coordinates:[sq(58.720, 14.590, .02), sq(58.722, 14.595, .002)]}}]};
              const tm = (c, z, ne) => { const s = __fk.toSweref99TM(c[1], c[0], z); return ne ? [s.N, s.E] : [s.E, s.N]; };
              const conv = (z, ne) => Object.assign({}, geo, {features:geo.features.map(f => Object.assign({}, f, {geometry:{type:f.geometry.type,
                coordinates:f.geometry.type === 'Polygon' ? f.geometry.coordinates.map(r => r.map(c => tm(c, z, ne))) : f.geometry.coordinates.map(pl => pl.map(r => r.map(c => tm(c, z, ne))))}}))});
              const crs = z => ({type:'name', properties:{name:'urn:ogc:def:crs:EPSG::' + z}});
              const P = o => __fk.parseBorderFile(JSON.stringify(o)), err = o => { try { P(o); return ''; } catch(e){ return e.message; } };
              const w = P(geo), t = P(Object.assign(conv(3006), {crs:crs(3006)})), bare = P(conv(3006)), ne = P(conv(3006, true)), z9 = P(Object.assign(conv(3009), {crs:crs(3009)}));
              const diff = (a, b) => Math.max(...a.rings.flat().map((p, i) => { const q = b.rings.flat()[i]; return Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])); }));
              const latlng = P(JSON.parse(JSON.stringify(geo).replace(/\[(14\.\d+),(58\.\d+)\]/g, '[$2,$1]')));
              const kml = __fk.parseBorderFile('<kml><Document><Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>14.55,58.70 14.56,58.70 14.56,58.705 14.55,58.70</coordinates></LinearRing></outerBoundaryIs><innerBoundaryIs><LinearRing><coordinates>14.552,58.701 14.553,58.701 14.553,58.702 14.552,58.701</coordinates></LinearRing></innerBoundaryIs></Polygon></Placemark><Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>14.57,58.71 14.58,58.71 14.58,58.715 14.57,58.71</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>');
              const gpx = __fk.parseBorderFile('<gpx><trk><trkseg><trkpt lat="58.70" lon="14.55"/><trkpt lat="58.70" lon="14.56"/></trkseg><trkseg><trkpt lat="58.705" lon="14.56"/><trkpt lat="58.705" lon="14.55"/></trkseg></trk></gpx>');
              const line = []; for(let i = 0; i <= 40; i++) line.push([58.70, 14.55 + i * .00025]); for(let i = 1; i <= 40; i++) line.push([58.70 + i * .000125, 14.56]); line.push([58.705, 14.55]);
              return {w:[w.rings.length, w.holes, w.crs], t:[t.rings.length, t.crs], dT:diff(w, t), dBare:diff(w, bare), bare:bare.crs, dNe:diff(w, ne), d9:diff(w, z9), z9:z9.crs, dLL:diff(w, latlng),
                e3857:err(Object.assign(conv(3006), {crs:crs(3857)})), eLocal:err(conv(3009)), eJunk:err({type:'Polygon', coordinates:[[[1e9, 5], [1e9, 6], [1e9 + 1, 7], [1e9, 5]]]}),
                kml:[kml.rings.length, kml.holes], gpx:[gpx.rings.length, gpx.rings[0].length], simp:__fk.simplifyRing(line, 1).length,
                tmFile:JSON.stringify(Object.assign(conv(3006), {crs:crs(3006)}))};
            })()""")
            check(pf['w'] == [3, 1, 'WGS 84'], f'{name}: alla ytor i en GeoJSON-fil läses, även delarna i en MultiPolygon ({pf["w"]})')
            check(pf['t'] == [3, 'SWEREF 99 TM'] and pf['dT'] < 1e-7, f'{name}: GeoJSON i SWEREF 99 TM räknas om till samma platser (fel {pf["dT"]:.1e}°)')
            check(pf['bare'] == 'SWEREF 99 TM' and pf['dBare'] < 1e-7 and pf['dNe'] < 1e-7, f'{name}: SWEREF 99 TM känns igen utan angivet koordinatsystem, även med N före E')
            check(pf['z9'] == 'SWEREF 99 (EPSG:3009)' and pf['d9'] < 1e-7, f'{name}: lokal zon SWEREF 99 15 00 (EPSG:3009) räknas om')
            check(pf['dLL'] < 1e-9, f'{name}: latitud och longitud i fel ordning rättas')
            check('EPSG:3857' in pf['e3857'] and 'lokal SWEREF 99-zon' in pf['eLocal'] and 'ser inte ut som' in pf['eJunk'], f'{name}: okänt koordinatsystem ger en förklaring ({pf["e3857"][:40]} / {pf["eLocal"][:40]})')
            check(pf['kml'] == [2, 1] and pf['gpx'] == [1, 4], f'{name}: alla ytor i KML läses, och ett GPX-spår med pauser blir en del ({pf["kml"]}, {pf["gpx"]})')
            check(pf['simp'] == 4, f'{name}: punkter på raka sträckor tas bort ({pf["simp"]} kvar av 82)')
            # Hela vägen genom formuläret: en fil i SWEREF 99 TM med två fastigheter, tre ytor
            pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200)
            with pg.expect_file_chooser() as fc: pg.click('#afImport')
            fc.value.set_files({'name': 'fastigheter.geojson', 'mimeType': 'application/geo+json', 'buffer': pf['tmFile'].encode()}); pg.wait_for_timeout(600)
            ar = [x for x in pg.evaluate('__fk.state().areas') if x['id'] == aid][0]; tt = pg.inner_text('#toast')
            check(len(ar.get('border', '').split('|')) == 3 and '3 gränsdelar' in tt and 'SWEREF 99 TM' in tt and 'hål' in tt, f'{name}: importen ger tre gränsdelar och säger att filen räknats om: {tt}')
            check('PÅHITTAD' not in json.dumps(pg.evaluate('__fk.state()')) and ar['border'].startswith('58.70000,14.55000;'), f'{name}: bara gränserna sparas, inte fastighetsbeteckningarna')
            many = json.dumps({'type': 'FeatureCollection', 'features': [{'type': 'Feature', 'geometry': {'type': 'Polygon', 'coordinates': [[[14.5 + i * .001, 58.7], [14.5005 + i * .001, 58.7], [14.5005 + i * .001, 58.7005], [14.5 + i * .001, 58.7]]]}} for i in range(201)]})
            pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200)
            with pg.expect_file_chooser() as fc: pg.click('#afImport')
            fc.value.set_files({'name': 'kommunen.geojson', 'mimeType': 'application/geo+json', 'buffer': many.encode()}); pg.wait_for_timeout(500)
            check([x for x in pg.evaluate('__fk.state().areas') if x['id'] == aid][0]['border'] == ar['border'] and '201 ytor' in pg.inner_text('#toast'), f'{name}: en fil med för många ytor importeras inte: {pg.inner_text("#toast")}')
            with pg.expect_file_chooser() as fc: pg.click('#afImport')
            fc.value.set_files({'name': 'webbkarta.geojson', 'mimeType': 'application/geo+json', 'buffer': pf['tmFile'].replace('EPSG::3006', 'EPSG::3857').encode()}); pg.wait_for_timeout(500)
            check('EPSG:3857' in pg.inner_text('#toast'), f'{name}: fel koordinatsystem förklaras i appen: {pg.inner_text("#toast")}')
            pg.evaluate(f'(() => {{ const a = __fk.state().areas.find(x => x.id === "{aid}"); delete a.border; __fk.renderAll(); }})()'); pg.evaluate('__fk.map.closePopup()')
            pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
        # egna vägar och stigar
        pg.click('#btnLayers'); pg.wait_for_timeout(200); pg.click('#popDrawLine'); pg.wait_for_timeout(300)
        check(pg.is_visible('#lfForm') and pg.is_hidden('#layerPop'), f'{name}: Rita egen väg öppnar formuläret')
        pg.check('input[name=lfKind][value=path]'); pg.fill('#lfName', 'Stigen till tornet'); pg.select_option('#lfArea', aid)
        pg.click('#lfForm button[type=submit]'); pg.wait_for_timeout(400)
        check(pg.is_visible('#drawbar') and pg.is_disabled('#drawOk') and 'stig' in pg.inner_text('#drawText'), f'{name}: ritläge för stig öppet')
        for fx,fy in ((0.3,0.3),(0.45,0.35),(0.6,0.32)): tap(box['x']+W*fx, box['y']+H*fy); pg.wait_for_timeout(300)
        check('3 punkter' in pg.inner_text('#drawText') and not pg.is_disabled('#drawOk'), f'{name}: tre punkter längs stigen: {pg.inner_text("#drawText")}')
        pg.click('#drawOk'); pg.wait_for_timeout(400)
        ar=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]; ls=list((ar.get('lines') or {}).values())
        check(len(ls)==1 and ls[0]['k']=='path' and ls[0]['n']=='Stigen till tornet' and len(ls[0]['p'].split(';'))==3 and not pg.is_visible('#drawbar'), f'{name}: stigen sparad i området')
        nl=pg.evaluate("(() => { let n=0; __fk.map.eachLayer(l => { if(l instanceof L.Polyline && !(l instanceof L.Polygon) && l.options.color === '#7a2e8f') n++; }); return n; })()")
        check(nl==1, f'{name}: stigen ritas på kartan ({nl})')
        pg.evaluate("(() => { let p=null; __fk.map.eachLayer(l => { if(!p && l instanceof L.Polyline && !(l instanceof L.Polygon) && l.options.color === '#7a2e8f') p=l; }); p.openPopup(p.getLatLngs()[1]); })()"); pg.wait_for_timeout(300)
        check('Stigen till tornet' in pg.inner_text('.leaflet-popup') and ' m' in pg.inner_text('.leaflet-popup'), f'{name}: stigens popup visar namn och längd')
        pg.click('.leaflet-popup [data-l="del"]'); pg.click('.leaflet-popup [data-l="del"]'); pg.wait_for_timeout(300)
        ar=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]
        check(not ar.get('lines'), f'{name}: stigen borttagen efter bekräftelse')
        # egen bäck: samma sätt som vägar och stigar, blå linje
        pg.click('#btnLayers'); pg.wait_for_timeout(200); pg.click('#popDrawLine'); pg.wait_for_timeout(300)
        kinds=pg.eval_on_selector_all('input[name=lfKind]', 'els => els.map(e => e.value)')
        check(kinds==['road','path','stream'] and 'Bäck' in pg.inner_text('#lfForm'), f'{name}: formuläret har väg, stig och bäck: {kinds}')
        pg.check('input[name=lfKind][value=stream]'); pg.fill('#lfName', 'Kvarnbäcken'); pg.select_option('#lfArea', aid)
        pg.click('#lfForm button[type=submit]'); pg.wait_for_timeout(400)
        check(pg.is_visible('#drawbar') and 'längs bäcken' in pg.inner_text('#drawText'), f'{name}: ritläge för bäck öppet: {pg.inner_text("#drawText")}')
        for fx,fy in ((0.3,0.5),(0.42,0.55),(0.55,0.5),(0.65,0.58)): tap(box['x']+W*fx, box['y']+H*fy); pg.wait_for_timeout(300)
        check(pg.locator('.drag-handle.stream').count()==4, f'{name}: bäckens punkter är blå')
        pg.click('#drawOk'); pg.wait_for_timeout(400)
        ar=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]; ls=list((ar.get('lines') or {}).values())
        check(len(ls)==1 and ls[0]['k']=='stream' and ls[0]['n']=='Kvarnbäcken' and len(ls[0]['p'].split(';'))==4, f'{name}: bäcken sparad i området')
        nl=pg.evaluate("(() => { let n=0; __fk.map.eachLayer(l => { if(l instanceof L.Polyline && !(l instanceof L.Polygon) && l.options.color === '#1f6fb2') n++; }); return n; })()")
        check(nl==1, f'{name}: bäcken ritas blå på kartan ({nl})')
        pg.evaluate("(() => { let p=null; __fk.map.eachLayer(l => { if(!p && l instanceof L.Polyline && !(l instanceof L.Polygon) && l.options.color === '#1f6fb2') p=l; }); p.openPopup(p.getLatLngs()[1]); })()"); pg.wait_for_timeout(300)
        pt=pg.inner_text('.leaflet-popup')
        check('Kvarnbäcken' in pt and 'Bäck ·' in pt, f'{name}: bäckens popup visar namn och typ: {pt}')
        pg.click('.leaflet-popup [data-l="edit"]'); pg.wait_for_timeout(300)
        check(pg.is_checked('input[name=lfKind][value=stream]'), f'{name}: Ändra visar att det är en bäck')
        pg.click('#lfCancel'); pg.wait_for_timeout(200)
        pg.evaluate(f'(() => {{ const a=__fk.state().areas.find(x => x.id === "{aid}"); delete a.lines; __fk.renderAll(); }})()')
        # namn på jaktmarker och egen text på kartan
        pg.evaluate(f'(() => {{ const c = __fk.map.getCenter(), a = __fk.state().areas.find(x => x.id === "{aid}"); window.__ob = a.border || null; const r = [[c.lat-.004,c.lng-.008],[c.lat-.004,c.lng+.008],[c.lat+.004,c.lng+.008],[c.lat+.004,c.lng-.008]]; a.border = r.map(p => p[0].toFixed(5)+","+p[1].toFixed(5)).join(";"); a.visible = true; __fk.renderAll(); }})()'); pg.wait_for_timeout(300)
        aname=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]['name']
        check(pg.locator('.map-text.area-name').count()==0, f'{name}: områdesnamnen är av från början')
        pg.click('#btnLayers'); pg.wait_for_timeout(200); pg.check('#popAreaNames'); pg.wait_for_timeout(300)
        nm=pg.eval_on_selector_all('.map-text.area-name span', 'els => els.map(e => e.textContent)')
        check(aname in nm and pg.evaluate('__fk.state().settings.areaNames') is True, f'{name}: Namn på jaktmarker visar områdets namn på kartan, och valet sparas ({nm})')
        inside=pg.evaluate(f'(() => {{ const a = __fk.state().areas.find(x => x.id === "{aid}"), r = a.border.split(";").map(p => p.split(",").map(Number)); let ok = false; __fk.map.eachLayer(l => {{ if(l.options && l.options.icon && /area-name/.test(l.options.icon.options.className) && l.getElement().textContent === a.name){{ const p = l.getLatLng(); ok = p.lat > r[0][0] && p.lat < r[2][0] && p.lng > r[0][1] && p.lng < r[1][1]; }} }}); return ok; }})()')
        check(inside, f'{name}: namnet står mitt i gränsen')
        # en C-formad gräns: tyngdpunkten ligger utanför, namnet ska ändå hamna innanför
        cpt=pg.evaluate('(() => { const r = [[0,0],[0,10],[2,10],[2,2],[8,2],[8,10],[10,10],[10,0]]; const p = __fk.ringLabelPt(r); return {p, inside: p[1] > 0 && p[1] < 2 && p[0] > 0 && p[0] < 10}; })()')
        check(cpt['inside'], f'{name}: i en böjd gräns hamnar namnet ändå innanför ({cpt["p"]})')
        pg.uncheck('#popAreaNames'); pg.wait_for_timeout(300)
        check(pg.locator('.map-text.area-name').count()==0 and pg.evaluate('__fk.state().settings.areaNames') is False, f'{name}: områdesnamnen går att stänga av')
        pg.click('#popAddText'); pg.wait_for_timeout(400)
        check(pg.is_hidden('#layerPop') and pg.is_visible('#placebar') and pg.inner_text('#placeOk')=='Texten ska stå här', f'{name}: Skriv text på kartan börjar med att välja plats')
        c0=pg.evaluate('__fk.crossLatLng ? __fk.crossLatLng() : null')
        pg.click('#placeOk'); pg.wait_for_timeout(400)
        check(pg.is_visible('#txForm') and pg.is_visible('#txPrev'), f'{name}: formuläret för text öppnas')
        pg.click('#txForm button[type=submit]'); pg.wait_for_timeout(300)
        check(pg.is_visible('#txForm') and 'Skriv en text' in pg.inner_text('#toast'), f'{name}: en tom text sparas inte')
        pg.fill('#txT', 'Gamla tallen')
        pg.evaluate("(() => { const s = document.getElementById('txS'); s.value = 30; s.dispatchEvent(new Event('input', {bubbles:true})); const o = document.getElementById('txO'); o.value = 50; o.dispatchEvent(new Event('input', {bubbles:true})); })()")
        pg.click('.tx-col:has(input[value="#c81e1e"]) i'); pg.wait_for_timeout(150)
        pv=pg.evaluate("(() => { const s = getComputedStyle(document.querySelector('#txPrev span')); return {f:s.fontSize, c:s.color, o:s.opacity, t:document.querySelector('#txPrev span').textContent, st:document.getElementById('txSTxt').textContent, ot:document.getElementById('txOTxt').textContent}; })()")
        check(pv=={'f':'30px','c':'rgb(200, 30, 30)','o':'0.5','t':'Gamla tallen','st':'30 px','ot':'50 %'}, f'{name}: förhandsvisningen visar storlek, färg och synlighet ({pv})')
        pg.select_option('#txArea', aid); pg.click('#txForm button[type=submit]'); pg.wait_for_timeout(400)
        ar=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]; tx=list((ar.get('texts') or {}).items())
        ok=len(tx)==1 and {k:tx[0][1][k] for k in ('t','s','c','o')}=={'t':'Gamla tallen','s':30,'c':'#c81e1e','o':0.5} and (c0 is None or (abs(tx[0][1]['lat']-c0['lat'])<1e-5 and abs(tx[0][1]['lng']-c0['lng'])<1e-5))
        check(ok and pg.is_hidden('#txForm'), f'{name}: texten sparas i området med storlek, färg och synlighet ({tx})')
        xid=tx[0][0] if tx else ''
        ms=pg.evaluate("(() => { const e = document.querySelector('.map-text.user-text span'); if(!e) return null; const s = getComputedStyle(e); return {t:e.textContent, f:s.fontSize, c:s.color, o:s.opacity}; })()")
        check(ms=={'t':'Gamla tallen','f':'30px','c':'rgb(200, 30, 30)','o':'0.5'}, f'{name}: texten står på kartan i rätt storlek, färg och synlighet ({ms})')
        pg.click('.map-text.user-text span'); pg.wait_for_timeout(300)
        pt=pg.inner_text('.leaflet-popup') if pg.locator('.leaflet-popup').count() else ''
        check('Gamla tallen' in pt and 'Text på kartan' in pt, f'{name}: ett tryck på texten visar den med Ändra, Flytta och Ta bort ({pt})')
        pg.click('.leaflet-popup [data-x="edit"]'); pg.wait_for_timeout(300)
        fv=pg.evaluate("({t:document.getElementById('txT').value, s:document.getElementById('txS').value, o:document.getElementById('txO').value, c:(document.querySelector('input[name=txC]:checked')||{}).value})")
        check(fv=={'t':'Gamla tallen','s':'30','o':'50','c':'#c81e1e'}, f'{name}: Ändra visar textens värden ({fv})')
        pg.evaluate("(() => { const s = document.getElementById('txS'); s.value = 14; s.dispatchEvent(new Event('input', {bubbles:true})); })()")
        pg.click('.tx-col:has(input[value="#ffffff"]) i'); pg.fill('#txT', 'Gamla tallen 2'); pg.click('#txForm button[type=submit]'); pg.wait_for_timeout(400)
        x=((([a for a in pg.evaluate('__fk.state().areas') if a['id']==aid][0].get('texts')) or {}).get(xid)) or {}
        ms=pg.evaluate("(() => { const e = document.querySelector('.map-text.user-text span'); const s = getComputedStyle(e); return {t:e.textContent, f:s.fontSize, c:s.color, sh:s.textShadow.includes('rgba(0, 0, 0')}; })()")
        check(x.get('t')=='Gamla tallen 2' and x.get('s')==14 and x.get('c')=='#ffffff' and ms=={'t':'Gamla tallen 2','f':'14px','c':'rgb(255, 255, 255)','sh':True}, f'{name}: ändringen sparas, och vit text får mörk kant ({x}, {ms})')
        # flytta texten
        pg.evaluate("__fk.map.closePopup()"); pg.click('.map-text.user-text span'); pg.wait_for_timeout(300)
        pg.click('.leaflet-popup [data-x="move"]'); pg.wait_for_timeout(400)
        check(pg.is_visible('#placebar') and pg.inner_text('#placeOk')=='Flytta hit', f'{name}: Flytta väljer ny plats med korset')
        pg.evaluate('__fk.map.panBy([60, 40], {animate:false})'); pg.wait_for_timeout(300)
        pg.click('#placeOk'); pg.wait_for_timeout(400)
        y=((([a for a in pg.evaluate('__fk.state().areas') if a['id']==aid][0].get('texts')) or {}).get(xid)) or {}
        check(y.get('t')=='Gamla tallen 2' and (abs(y.get('lat',0)-x.get('lat',0))>1e-5 or abs(y.get('lng',0)-x.get('lng',0))>1e-5), f'{name}: texten flyttades')
        # nästa text får samma utseende som den senaste
        pg.click('#btnLayers'); pg.wait_for_timeout(200); pg.click('#popAddText'); pg.wait_for_timeout(400); pg.click('#placeOk'); pg.wait_for_timeout(400)
        fv=pg.evaluate("({s:document.getElementById('txS').value, o:document.getElementById('txO').value, c:(document.querySelector('input[name=txC]:checked')||{}).value})")
        check(fv=={'s':'14','o':'50','c':'#ffffff'}, f'{name}: en ny text får samma utseende som den senaste ({fv})')
        pg.click('#txCancel'); pg.wait_for_timeout(200)
        # dold jaktmark: texten syns inte
        pg.evaluate(f'(() => {{ __fk.state().areas.find(x => x.id === "{aid}").visible = false; __fk.renderAll(); }})()'); pg.wait_for_timeout(300)
        check(pg.locator('.map-text.user-text').count()==0, f'{name}: texten döljs med området')
        pg.evaluate(f'(() => {{ __fk.state().areas.find(x => x.id === "{aid}").visible = true; __fk.renderAll(); }})()'); pg.wait_for_timeout(300)
        pg.click('.map-text.user-text span'); pg.wait_for_timeout(300)
        pg.click('.leaflet-popup [data-x="del"]'); pg.click('.leaflet-popup [data-x="del"]'); pg.wait_for_timeout(300)
        ar=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]
        check(not ar.get('texts') and pg.locator('.map-text.user-text').count()==0, f'{name}: texten tas bort efter bekräftelse')
        pg.evaluate(f'(() => {{ const a=__fk.state().areas.find(x => x.id === "{aid}"); if(window.__ob) a.border = window.__ob; else delete a.border; __fk.renderAll(); }})()')
        # eget spår
        pg.evaluate("__fk.trail.own.length = 0")
        pg.evaluate("(() => { const t = __fk.trail.own; t.push({lat:58.71, lng:14.59, t:Date.now() - 50 * 60000}, {lat:58.711, lng:14.591, t:Date.now() - 49 * 60000}); __fk.showMe(58.7115, 14.5915, 10); })()"); pg.wait_for_timeout(200)
        check(len(pg.evaluate('__fk.trail.own'))==2, f'{name}: när Spela in mitt spår är av sparas inget spår')
        pg.evaluate("(() => { __fk.trail.nat = true; __fk.showMe(58.712, 14.592, 10); __fk.showMe(58.713, 14.594, 10); __fk.trail.nat = false; })()"); pg.wait_for_timeout(400)
        own=lambda: pg.evaluate("(() => { let n=0; __fk.map.eachLayer(l => { if(l instanceof L.Polyline && !(l instanceof L.Polygon) && l.options.color === '#1a73e8') n++; }); return n; })()")
        check(own()==1 and len(pg.evaluate('__fk.trail.own'))==4, f'{name}: eget spår visas, de senaste 30 minuterna ({own()} linje)')
        # spåret ritas bara om när det ändras, och sparas med fördröjning
        mark="(() => { let n=0; __fk.map.eachLayer(l => { if(l instanceof L.Polyline && !(l instanceof L.Polygon) && l.options.color === '#1a73e8'){ if(l._jk) n++; l._jk = 1; } }); return n; })()"
        pg.evaluate(mark); pg.evaluate('__fk.renderTrails()'); pg.wait_for_timeout(300)
        check(pg.evaluate(mark)==1, f'{name}: oförändrat spår ritas inte om')
        saved=lambda: len(pg.evaluate("JSON.parse(localStorage.getItem('faltkartan.trail') || '[]')"))
        s0=saved()
        pg.evaluate("(() => { __fk.trail.nat = true; __fk.showMe(58.714, 14.596, 10); __fk.trail.nat = false; })()"); pg.wait_for_timeout(400)
        check(pg.evaluate(mark)==0 and own()==1, f'{name}: en ny punkt ritar om det egna spåret')
        check(saved()==s0 and len(pg.evaluate('__fk.trail.own'))==5, f'{name}: en ny punkt skrivs inte direkt till lagringen ({s0} sparade)')
        pg.evaluate("window.dispatchEvent(new Event('pagehide'))")
        check(saved()==5, f'{name}: spåret sparas när sidan stängs ({saved()})')
        pg.click('#btnLayers'); pg.wait_for_timeout(200)
        pg.evaluate("(() => { const r = document.getElementById('trailMin'); r.value = 60; r.dispatchEvent(new Event('input', {bubbles:true})); r.dispatchEvent(new Event('change', {bubbles:true})); })()"); pg.wait_for_timeout(400)
        check(own()==2 and pg.inner_text('#trailMinTxt')=='1 h', f'{name}: med 1 h syns även den äldre sträckan, som ett eget stycke efter glappet ({own()})')
        pg.evaluate("(() => { const r = document.getElementById('trailMin'); r.value = 0; r.dispatchEvent(new Event('input', {bubbles:true})); })()"); pg.wait_for_timeout(400)
        check(own()==0 and pg.inner_text('#trailMinTxt')=='Av', f'{name}: reglaget på Av döljer spåret')
        pg.keyboard.press('Escape')
        # skärmdump ovanpå kartan
        shotn=lambda: pg.evaluate("[...document.querySelectorAll('img.shot-img')].filter(i => !i.closest('.loupe')).length")
        pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200)
        with pg.expect_file_chooser() as fc: pg.click('#afShot')
        fc.value.set_files(os.path.join(B,'tile_osm.png')); pg.wait_for_timeout(600)
        check(pg.is_visible('#ovImg') and pg.is_disabled('#ovNext'), f'{name}: skärmdumpen visas för att välja punkt 1')
        def img_click(u, v):
            bb=pg.locator('#ovImg').bounding_box(); pg.locator('#ovImg').click(position={'x':u/256*bb['width'], 'y':v/256*bb['height']}); pg.wait_for_timeout(150)
        img_click(32, 32); pg.click('#ovNext'); pg.wait_for_timeout(400)
        check(pg.is_visible('#ovbar') and 'korset' in pg.inner_text('#ovbar') and pg.locator('#map .crosshair:not([hidden])').count()==1, f'{name}: steg 1 i kartan med kors')
        check(pg.is_visible('.loupe'), f'{name}: förstoringsglas visas över korset')
        pg.evaluate('__fk.map.fire("contextmenu", {latlng: __fk.map.getCenter()})'); pg.wait_for_timeout(300)
        check(not pg.is_visible('#pinForm'), f'{name}: långt tryck i kartan under inpassningen öppnar inte nålformuläret')
        lz=pg.evaluate('__fk.loupe.map.getZoom() - __fk.map.getZoom()')
        check(abs(lz - 1.0) < 0.01, f'{name}: förstoringsglaset visar 2 gånger större (zoom +{lz:.3f})')
        A=(box['x']+W*0.3, box['y']+H*0.25); Bp=(box['x']+W*0.65, box['y']+H*0.4)
        cl=lambda P: pg.evaluate(f"(() => {{ const r=__fk.map.getContainer().getBoundingClientRect(); const ll=__fk.map.containerPointToLatLng([{P[0]}-r.left, {P[1]}-r.top]); return {{lat:ll.lat, lng:ll.lng}}; }})()")
        llA=cl(A); llB=cl(Bp)
        tap(*A); pg.wait_for_timeout(900)
        c=pg.evaluate('__fk.crossLatLng()')
        check(abs(c['lat']-llA['lat']) < 2e-4 and abs(c['lng']-llA['lng']) < 2e-4, f'{name}: tryck i kartan flyttar korset dit')
        lc=pg.evaluate('__fk.loupe.map.getCenter()')
        check(abs(lc['lat']-c['lat']) < 1e-6 and abs(lc['lng']-c['lng']) < 1e-6, f'{name}: förstoringsglaset följer korset')
        pg.evaluate(f"__fk.panToCross([{llA['lat']}, {llA['lng']}])")
        pg.click('#ovMapOk'); pg.wait_for_timeout(300)
        check(pg.is_visible('#ovImg') and pg.locator('.shot-mark.first').count()==1 and not pg.is_visible('.loupe'), f'{name}: punkt 2 väljs i bilden, punkt 1 är markerad')
        img_click(224, 160); pg.click('#ovNext'); pg.wait_for_timeout(300)
        check(pg.locator('.drag-handle.shot.first').count()==1, f'{name}: den första punkten går att dra under steg 2')
        pg.evaluate(f"__fk.panToCross([{llB['lat']}, {llB['lng']}])")
        pg.click('#ovMapOk'); pg.wait_for_timeout(900)
        sh=lambda: pg.evaluate('__fk.shots()[0]')
        check(shotn()==1 and pg.is_visible('#ovDrawBorder') and len(pg.evaluate('__fk.shots()'))==1, f'{name}: bilden ligger på kartan')
        g1=pg.evaluate('__fk.shotImgToLatLng(__fk.shots()[0], 32, 32)'); g2=pg.evaluate('__fk.shotImgToLatLng(__fk.shots()[0], 224, 160)')
        e1=max(abs(g1['lat']-llA['lat']), abs(g1['lng']-llA['lng'])); e2=max(abs(g2['lat']-llB['lat']), abs(g2['lng']-llB['lng']))
        check(e1 < 2e-4 and e2 < 2e-4 and pg.locator('#map .crosshair:not([hidden])').count()==0, f'{name}: bildens punkter hamnar där de pekades ut i kartan (fel {e1:.1e}, {e2:.1e} grader)')
        ok=pg.evaluate("""(() => { const img=[...document.querySelectorAll('img.shot-img')].find(i => !i.closest('.loupe')), r=img.getBoundingClientRect(), m=__fk.map, c=m.getContainer().getBoundingClientRect(), s=__fk.shots()[0];
          const pts=[[0,0],[256,0],[256,256],[0,256]].map(([u,v]) => m.latLngToContainerPoint(__fk.shotImgToLatLng(s,u,v)));
          const xs=pts.map(p=>p.x+c.left), ys=pts.map(p=>p.y+c.top);
          return Math.abs(Math.min(...xs)-r.left) < 3 && Math.abs(Math.max(...xs)-r.right) < 3 && Math.abs(Math.min(...ys)-r.top) < 3 && Math.abs(Math.max(...ys)-r.bottom) < 3; })()""")
        check(ok, f'{name}: bilden ritas med rätt skala och vridning på skärmen')
        third=pg.evaluate("""(() => { const s=__fk.shots()[0], m=__fk.map, save=s.pts.map(p => p.ll);
          const th=0.35, sc=1.7, T=(u,v) => L.point(sc*(Math.cos(th)*u - Math.sin(th)*v) + 100, sc*(Math.sin(th)*u + Math.cos(th)*v) + 50);
          s.pts[0].ll=m.layerPointToLatLng(T(s.pts[0].u, s.pts[0].v)); s.pts[1].ll=m.layerPointToLatLng(T(s.pts[1].u, s.pts[1].v));
          const got=__fk.shotImgToLatLng(s, 200, 40), want=m.layerPointToLatLng(T(200, 40));
          s.pts.forEach((p, i) => { p.ll=save[i]; });
          return Math.max(Math.abs(got.lat-want.lat), Math.abs(got.lng-want.lng)); })()""")
        check(third < 1e-9, f'{name}: en tredje punkt hamnar rätt vid känd vridning och skala (fel {third:.1e})')
        # rita gräns med bilden under, bilden ligger kvar efteråt
        pg.click('#ovDrawBorder'); pg.wait_for_timeout(300); pg.select_option('#obArea', aid); pg.click('#obGo'); pg.wait_for_timeout(300)
        check(pg.is_visible('#drawbar') and pg.is_hidden('#ovbar') and shotn()==1, f'{name}: ritläge med bilden kvar under')
        for fx,fy in ((0.3,0.25),(0.65,0.25),(0.65,0.4)): tap(box['x']+W*fx, box['y']+H*fy); pg.wait_for_timeout(250)
        check(pg.locator('.drag-handle.border').count()==3 and pg.is_visible('.loupe'), f'{name}: tre dragbara hörn, förstoringsglaset visas när en punkt läggs till')
        lb=pg.evaluate("(() => { const e=document.querySelector('.loupe'), r=e.getBoundingClientRect(), s=getComputedStyle(e); return {x:r.left, y:r.top, w:r.width, h:r.height, rad:s.borderTopLeftRadius, right:e.classList.contains('right'), vw:innerWidth, comp:getComputedStyle(document.querySelector('.compass')).visibility, tag:e.querySelector('.loupe-tag').textContent}; })()")
        corner = (lb['x'] < 400 and lb['y'] < 80) if not lb['right'] else (lb['x'] + lb['w'] > lb['vw'] - 140 and lb['y'] < 80)
        check(abs(lb['w'] - lb['h']) < 1 and lb['rad'] != '50%' and corner and lb['tag'] == '2×' and lb['comp'] == 'hidden', f'{name}: förstoringsglaset är fyrkantigt, uppe i hörnet, 2×, och kompassen döljs ({lb})')
        # dra ett hörn: punkten flyttas och förstoringsglaset visas under dragningen
        hb=pg.locator('.drag-handle.border').nth(1).bounding_box(); hx, hy = hb['x']+hb['width']/2, hb['y']+hb['height']/2
        before=pg.evaluate('__fk.drawingPts()[1]')
        pg.mouse.move(hx, hy); pg.mouse.down(); pg.mouse.move(hx+15, hy+10, steps=4); pg.mouse.move(hx+40, hy+30, steps=6); pg.wait_for_timeout(100)
        mid_loupe=pg.is_visible('.loupe')
        pg.mouse.up(); pg.wait_for_timeout(200)
        after=pg.evaluate('__fk.drawingPts()[1]')
        check(mid_loupe and (abs(after[0]-before[0]) > 1e-5 or abs(after[1]-before[1]) > 1e-5) and len(pg.evaluate('__fk.drawingPts()'))==3, f'{name}: ett hörn kan dras till rätt plats, med förstoringsglas')
        pg.click('#drawOk'); pg.wait_for_timeout(400)
        ar=[x for x in pg.evaluate('__fk.state().areas') if x['id']==aid][0]
        check(len((ar.get('border') or '').split(';'))==3 and shotn()==1 and pg.is_visible('#btnAdd'), f'{name}: gränsen sparad, bilden ligger kvar och + syns')
        # lägga ut pass med bilden kvar, med förstoringsglas över korset
        pg.click('#btnAdd'); pg.wait_for_timeout(400)
        check(pg.is_visible('#placebar') and not pg.is_visible('.loupe') and shotn()==1 and pg.evaluate("getComputedStyle(document.querySelector('.compass')).visibility") != 'hidden', f'{name}: lägga ut pass med bilden kvar, utan förstoringsglas')
        pg.click('#placeCancel'); pg.wait_for_timeout(200)
        check(not pg.is_visible('.loupe'), f'{name}: förstoringsglaset försvinner när man avbryter')
        # lista, släck och tänd
        pg.click('#btnLayers'); pg.wait_for_timeout(200)
        check(pg.locator('[data-shot-vis]').count()==1, f'{name}: skärmdumpen finns i lagermenyn')
        pg.uncheck('[data-shot-vis]'); pg.wait_for_timeout(200)
        check(shotn()==0, f'{name}: skärmdumpen kan släckas tillfälligt')
        pg.check('[data-shot-vis]'); pg.wait_for_timeout(200)
        check(shotn()==1, f'{name}: och tändas igen')
        # justera: dra mitten flyttar hela bilden, dra en punkt skalar och vrider
        pg.click('[data-shot-edit]'); pg.wait_for_timeout(300); pg.click('#seAdjust'); pg.wait_for_timeout(400)
        check(pg.locator('.drag-handle.shot').count()==3, f'{name}: två punkter och ett mitthandtag att dra')
        p0=sh()['pts']
        mb=pg.locator('.drag-handle.shot.move').bounding_box(); mx, my = mb['x']+mb['width']/2, mb['y']+mb['height']/2
        pg.mouse.move(mx, my); pg.mouse.down(); pg.mouse.move(mx+20, my, steps=4); pg.mouse.move(mx+50, my+20, steps=6); pg.mouse.up(); pg.wait_for_timeout(300)
        p1=sh()['pts']
        d0=(p1[0]['ll']['lat']-p0[0]['ll']['lat'], p1[0]['ll']['lng']-p0[0]['ll']['lng']); d1=(p1[1]['ll']['lat']-p0[1]['ll']['lat'], p1[1]['ll']['lng']-p0[1]['ll']['lng'])
        check(abs(d0[1]) > 1e-5 and abs(d0[0]-d1[0]) < 1e-6 and abs(d0[1]-d1[1]) < 1e-6, f'{name}: mitthandtaget flyttar hela bilden lika mycket')
        hb=pg.locator('.drag-handle.shot.first').bounding_box(); hx, hy = hb['x']+hb['width']/2, hb['y']+hb['height']/2
        pg.mouse.move(hx, hy); pg.mouse.down(); pg.mouse.move(hx-15, hy-10, steps=4); pg.mouse.move(hx-40, hy-30, steps=6); vis=pg.is_visible('.loupe'); pg.mouse.up(); pg.wait_for_timeout(300)
        p2=sh()['pts']
        check(vis and abs(p2[0]['ll']['lng']-p1[0]['ll']['lng']) > 1e-5 and p2[1]['ll']==p1[1]['ll'], f'{name}: en punkt kan dras för att skala och vrida, med förstoringsglas')
        pg.click('#ovAdjDone'); pg.wait_for_timeout(200)
        check(pg.locator('.drag-handle.shot').count()==0 and pg.is_visible('#btnAdd'), f'{name}: justeringen avslutas')
        # finns kvar efter omladdning
        pg.reload(); pg.wait_for_timeout(1500)
        check(len(pg.evaluate('__fk.shots()'))==1 and shotn()==1 and pg.evaluate('__fk.shots()[0].pts')==p2, f'{name}: skärmdumpen och dess läge finns kvar efter omladdning')
        # ta bort
        pg.click('#btnLayers'); pg.wait_for_timeout(200); pg.click('[data-shot-edit]'); pg.wait_for_timeout(300); pg.click('#seDel'); pg.click('#seDel'); pg.wait_for_timeout(300)
        check(len(pg.evaluate('__fk.shots()'))==0 and shotn()==0, f'{name}: skärmdumpen tas bort')
        pg.reload(); pg.wait_for_timeout(1200)
        check(len(pg.evaluate('__fk.shots()'))==0, f'{name}: borttagen även efter omladdning')
        box=pg.locator('#map').bounding_box(); W,H=box['width'],box['height']
        # flytta gräns, väg och nålar till ett annat område
        other=[x for x in pg.evaluate('__fk.state().areas') if x['id']!=aid][0]['id']
        pg.evaluate(f"""(() => {{ const a=__fk.state().areas.find(x => x.id === "{aid}"); a.lines={{'l-9':{{k:'road', p:'58.72,14.60;58.721,14.601'}}}}; }})()""")
        npins=len([p for p in pg.evaluate('__fk.state().pins') if p['areaId']==aid])
        pg.evaluate(f'__fk.openAreaForm("{aid}")'); pg.wait_for_timeout(200)
        pg.click('#afMoveBox summary'); pg.select_option('#afMoveTo', other); pg.click('#afMove'); pg.wait_for_timeout(300)
        st=pg.evaluate('__fk.state()'); src=[x for x in st['areas'] if x['id']==aid][0]; dst=[x for x in st['areas'] if x['id']==other][0]
        check(not src.get('border') and not src.get('lines') and dst.get('border') and 'l-9' in (dst.get('lines') or {}) and len([p for p in st['pins'] if p['areaId']==other]) >= npins and not [p for p in st['pins'] if p['areaId']==aid], f'{name}: gräns, väg och {npins} nålar flyttade till ett annat område')
        check('Flyttade' in pg.inner_text('#toast'), f'{name}: bekräftelse visas: {pg.inner_text("#toast")}')
        pg.evaluate(f'(() => {{ const a=__fk.state().areas.find(x => x.id === "{other}"); delete a.border; delete a.lines; __fk.renderAll(); }})()')
        # skogsvägar
        over.clear(); pg.evaluate('__fk.map.setView([58.715,14.61],14)'); pg.wait_for_timeout(700)
        check(len(over)==0, f'{name}: inga vägar hämtas när lagret är av')
        pg.click('#btnLayers'); pg.check('#popRoads'); pg.wait_for_timeout(900)
        nl=pg.evaluate('(() => { let n=0; __fk.map.eachLayer(l => { if(l instanceof L.Polyline && !(l instanceof L.Polygon)) n++; }); return n; })()')
        check(len(over)==1 and 'highway' in over[0] and nl==4 and '2 vägar' in pg.inner_text('#roadNote'), f'{name}: skogsvägar hämtade och ritade ({nl} linjer): {pg.inner_text("#roadNote")}')
        pg.keyboard.press('Escape'); pg.evaluate('__fk.map.panBy([40,0])'); pg.wait_for_timeout(900)
        check(len(over)==1, f'{name}: liten förflyttning hämtar inte om')
        pg.evaluate('__fk.map.setZoom(10)'); pg.wait_for_timeout(1200)
        nl=pg.evaluate('(() => { let n=0; __fk.map.eachLayer(l => { if(l instanceof L.Polyline && !(l instanceof L.Polygon)) n++; }); return n; })()')
        check(nl==0 and len(over)==1, f'{name}: utzoomat rensas vägarna utan nytt anrop')
        check(not errs, f'{name}: inga JS-fel {errs[:2]}')
        ctx.close()
    # skärmbild
    ctx=context(br, viewport={'width':390,'height':844},is_mobile=True,has_touch=True,device_scale_factor=2); ctx.route('**/*',route); pg=ctx.new_page(); pg.goto(APP); pg.wait_for_timeout(1000)
    aid=pg.evaluate('__fk.state().areas[0].id'); pg.evaluate(f'__fk.startDrawing("{aid}")'); pg.wait_for_timeout(300)
    for x,y in ((80,160),(300,150),(310,380),(120,420)): pg.touchscreen.tap(x,y); pg.wait_for_timeout(300)
    pg.screenshot(path=os.path.join(B,'shots/m_draw.png')); br.close()
print('\n'+('ALLA OK' if not fails else f'{len(fails)} FEL: '+'; '.join(fails)))
sys.exit(1 if fails else 0)
