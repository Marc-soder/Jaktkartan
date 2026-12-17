"""Bygger index.html och database.rules.json från filerna i src/.

Körs från repots rot efter `npm ci`:
    python3 src/build.py            # skriver index.html, database.rules.json, sw.js, manifest.webmanifest och icons/
    python3 src/build.py --check    # bygger i minnet, kontrollerar att filerna i repot är aktuella, att ARKITEKTUR.md nämner
                                    # varje fil i INJECT, och kör ESLint (src/lint.js)
"""
import hashlib, json, os, subprocess, sys

SRC = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(SRC)
LEAFLET = os.path.join(ROOT, 'node_modules', 'leaflet', 'dist')


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


# Filerna som läggs in i sidans skript (vid /*INJECT*/), i den här ordningen. De delar samma globala namnrymd.
INJECT = ['vilt.js', 'native.js', 'cloud.js', 'acct.js', 'loupe.js', 'border.js', 'overlay.js', 'tools.js', 'plan.js', 'wx.js', 'msg.js',
          'mesh.js', 'meshradio.js', 'lora.js', 'puck.js', 'offmap.js', 'sos.js', 'cal.js', 'hlog.js', 'docs.js', 'erase.js', 'intro.js', 'sim.js']


def parts():
    """(filnamn, kod) för varje fil i INJECT."""
    return [(name, read(os.path.join(SRC, name))) for name in INJECT]


def rules_json():
    return subprocess.check_output(['node', '-e', 'process.stdout.write(JSON.stringify(require(process.argv[1]), null, 2))',
                                    os.path.join(SRC, 'rules.js')]).decode('utf-8')


def build():
    src = read(os.path.join(SRC, 'src.html'))
    css = read(os.path.join(LEAFLET, 'leaflet.css'))
    js = read(os.path.join(LEAFLET, 'leaflet.js')).replace('//# sourceMappingURL=leaflet.js.map', '')
    rules = rules_json()
    inj = '\n'.join(code for _, code in parts())
    for k in ('/*LEAFLET_CSS*/', '/*LEAFLET_JS*/', '/*INJECT*/'):
        assert src.count(k) == 1, k
    assert '</script' not in inj
    # Sidans skript (det med /*INJECT*/) minifieras med terser (src/minify.js). Reglerna ligger bredvid i database.rules.json.
    at = src.index('/*INJECT*/')
    a = src.rindex('<script>\n', 0, at) + len('<script>\n'); b = src.index('\n</script>', at)
    main = minify(src[a:b].replace('/*INJECT*/', inj))
    assert '</script' not in main
    html = (src[:a] + main + src[b:]).replace('/*LEAFLET_CSS*/', css).replace('/*LEAFLET_JS*/', js.replace('</script', '<\\/script'))
    return csp_hashes(html), rules


def script_hashes(html):
    """SHA-256 (base64) för innehållet i varje inbäddat <script> i sidan, så som webbläsaren räknar för CSP."""
    import base64, re
    out = []
    for m in re.finditer(r'<script(\s[^>]*)?>(.*?)</script>', html, re.S):
        if m.group(1) and 'src=' in m.group(1):
            continue
        out.append("'sha256-" + base64.b64encode(hashlib.sha256(m.group(2).encode('utf-8')).digest()).decode('ascii') + "'")
    return out


def csp_hashes(html):
    """Skriver in hasharna för sidans egna skript i Content-Security-Policy (vid SCRIPT_HASHES), i stället för 'unsafe-inline'."""
    assert html.count('/*SCRIPT_HASHES*/') == 1, 'SCRIPT_HASHES'
    hashes = script_hashes(html)
    assert hashes, 'inga skript'
    out = html.replace('/*SCRIPT_HASHES*/', ' '.join(hashes))
    assert script_hashes(out) == hashes
    return out


def minify(code):
    return subprocess.run(['node', os.path.join(SRC, 'minify.js')], input=code.encode('utf-8'), capture_output=True, check=True).stdout.decode('utf-8')


def outputs():
    """Alla filer som byggs, som bytes. Service workern får en version från index.html, så att telefoner hämtar nya versioner."""
    html, rules = build()
    out = {'index.html': html.encode('utf-8'), 'database.rules.json': rules.encode('utf-8')}
    version = hashlib.sha1(out['index.html']).hexdigest()[:10]
    sw = read(os.path.join(SRC, 'sw.js'))
    assert sw.count('/*VERSION*/') == 1
    out['sw.js'] = sw.replace('/*VERSION*/', version).encode('utf-8')
    out['manifest.webmanifest'] = open(os.path.join(SRC, 'manifest.webmanifest'), 'rb').read()
    for name in sorted(os.listdir(os.path.join(SRC, 'icons'))):
        out['icons/' + name] = open(os.path.join(SRC, 'icons', name), 'rb').read()
    # Firebase (Apache-2.0) från src/vendor/firebase: laddas från sidans egen domän, inte från www.gstatic.com.
    # Versionen i sökvägen gör att service workerns cache byts när FB_VER i src/cloud.js ändras.
    import re
    fbver = re.search(r"const FB_VER = '([0-9.]+)'", read(os.path.join(SRC, 'cloud.js'))).group(1)
    fbdir = os.path.join(SRC, 'vendor', 'firebase')
    assert ('"' + fbver + '"') in read(os.path.join(fbdir, 'firebase-app-compat.js')), 'FB_VER stämmer inte med src/vendor/firebase'
    for m in ('app', 'auth', 'database', 'app-check'):
        js = read(os.path.join(fbdir, f'firebase-{m}-compat.js'))
        js = re.sub(r'\n//# sourceMappingURL=\S+\s*$', '\n', js)
        out[f'firebase/{fbver}/firebase-{m}-compat.js'] = js.encode('utf-8')
    out[f'firebase/{fbver}/README.md'] = open(os.path.join(fbdir, 'README.md'), 'rb').read()
    # Licenstexter för kod från andra som följer med sidan (se TREDJEPART.md). Leaflet ligger inbyggd i index.html.
    out['licenses/leaflet.txt'] = open(os.path.join(ROOT, 'node_modules', 'leaflet', 'LICENSE'), 'rb').read()
    out['licenses/apache-2.0.txt'] = open(os.path.join(ROOT, 'node_modules', 'pdfjs-dist', 'LICENSE'), 'rb').read()
    assert out['licenses/apache-2.0.txt'].lstrip().startswith(b'Apache License'), 'pdfjs-dist/LICENSE är inte Apache-2.0'
    # PDF-läsaren (pdf.js från Mozilla, Apache-2.0) för Mina dokument. Laddas bara när man väljer en PDF.
    # Filerna heter .js (inte .mjs) så att alla webbservrar skickar dem som JavaScript.
    pdf = os.path.join(ROOT, 'node_modules', 'pdfjs-dist')
    out['pdfjs/pdf.min.js'] = open(os.path.join(pdf, 'legacy', 'build', 'pdf.min.mjs'), 'rb').read()
    out['pdfjs/pdf.worker.min.js'] = open(os.path.join(pdf, 'legacy', 'build', 'pdf.worker.min.mjs'), 'rb').read()
    out['pdfjs/LICENSE'] = open(os.path.join(pdf, 'LICENSE'), 'rb').read()
    for name in ('jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm', 'LICENSE_JBIG2', 'LICENSE_OPENJPEG', 'LICENSE_PDFJS_JBIG2', 'LICENSE_PDFJS_OPENJPEG', 'LICENSE_PDFJS_QCMS'):
        out['pdfjs/wasm/' + name] = open(os.path.join(pdf, 'wasm', name), 'rb').read()
    for name in sorted(os.listdir(os.path.join(pdf, 'standard_fonts'))):
        out['pdfjs/standard_fonts/' + name] = open(os.path.join(pdf, 'standard_fonts', name), 'rb').read()
    return out


def lint():
    """ESLint (no-undef, no-unused-vars) på sidans skript, med varje fel på rätt fil och rad (se src/lint.js)."""
    lines = read(os.path.join(SRC, 'src.html')).split('\n')
    inj = lines.index('/*INJECT*/')
    start = max(i for i in range(inj) if lines[i].strip() == '<script>')
    end = next(i for i in range(inj, len(lines)) if lines[i].strip() == '</script>')
    segs = [{'file': 'src/src.html', 'line': start + 2, 'code': '\n'.join(lines[start + 1:inj])}]
    segs += [{'file': 'src/' + name, 'line': 1, 'code': read(os.path.join(SRC, name))} for name in INJECT]
    segs.append({'file': 'src/src.html', 'line': inj + 2, 'code': '\n'.join(lines[inj + 1:end])})
    r = subprocess.run(['node', os.path.join(SRC, 'lint.js')], input=json.dumps(segs).encode('utf-8'))
    return r.returncode == 0


def arch_missing():
    """Filerna i INJECT som inte nämns (som `fil.js`) i ARKITEKTUR.md, så att kartan över koden hålls aktuell."""
    doc = read(os.path.join(ROOT, 'ARKITEKTUR.md'))
    return [name for name in INJECT if '`' + name + '`' not in doc]


def main():
    targets = {os.path.join(ROOT, k): v for k, v in outputs().items()}
    if '--check' in sys.argv:
        stale = [os.path.relpath(p, ROOT) for p, data in targets.items() if not os.path.exists(p) or open(p, 'rb').read() != data]
        if stale:
            print('Inaktuella filer: ' + ', '.join(stale) + '. Kör `npm run build` och committa resultatet.')
            sys.exit(1)
        print('index.html, database.rules.json och appfilerna stämmer med src/.')
        missing = arch_missing()
        if missing:
            print('Saknas i ARKITEKTUR.md: ' + ', '.join(missing) + '. Beskriv modulen där.')
            sys.exit(1)
        if not lint():
            sys.exit(1)
        return
    for p, data in targets.items():
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'wb') as f:
            f.write(data)
        print(f'{os.path.relpath(p, ROOT)}: {len(data)} byte')


if __name__ == '__main__':
    main()
