"""Gemensamt för Python-testerna: svarar på anrop till Firebase och typsnitt utan nätverk."""
import re
# Utloggad låtsas-Firebase. Molnfunktionerna testas på riktigt i test2.js.
FIREBASE_STUB = """
window.firebase = {apps: [], initializeApp(){ this.apps.push(1); },
  auth(){ return {currentUser: null, onAuthStateChanged(cb){ setTimeout(() => cb(null), 0); }}; },
  database(){ const ref = () => ({on(){}, off(){}, get: () => Promise.resolve({val: () => null, exists: () => false})}); return {ref}; }};
"""


def offline(r):
    """Hanterar Firebase och Google Fonts. Returnerar True om anropet är besvarat."""
    u = r.request.url
    if 'gstatic.com/firebasejs' in u or re.search(r'/firebase/[0-9.]+/firebase-', u):   # Firebase ligger på sidans egen domän
        r.fulfill(status=200, content_type='text/javascript', body=FIREBASE_STUB if 'firebase-app-compat' in u else '')
        return True
    if 'api.open-meteo.com' in u:   # vinden är påslagen från början
        r.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'},
                  body='{"current":{"time":"2026-11-13T07:00","wind_speed_10m":3,"wind_direction_10m":270,"wind_gusts_10m":5}}')
        return True
    if 'api.github.com' in u:   # Android-appen söker efter nya versioner (bara i appen, inte på webben)
        r.fulfill(status=404, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body='{}')
        return True
    if 'fonts.googleapis' in u or 'fonts.gstatic' in u:
        r.fulfill(status=200, content_type='text/css', body='')
        return True
    return False


# Introduktionen visas av sig själv första gången appen startas. Testerna börjar som om den redan är visad
# (utom testet av introduktionen i test.py, som använder br.new_context direkt). Det görs med en flagga i window och inte
# i localStorage: ett skript som rör localStorage innan sidan laddats klart kan vid en omladdning läsa in lagringen innan
# det som sidan sparade precis före omladdningen har kommit fram, och då försvinner det.
INTRO_SEEN = "window.__jkIntroSeen = true;"


def context(br, **kw):
    """En ny webbläsarkontext där introduktionen redan är visad."""
    ctx = br.new_context(**kw)
    ctx.add_init_script(INTRO_SEEN)
    return ctx
