# Hayabusa Hunting

Appen hette tidigare Jaktkartan. Repot, Firebase-projektet (`jaktkartan-daa0a`) och flera tekniska namn heter fortfarande så.

En karta för jaktlaget, med nålar, områden, gränser, skogsvägar, jakttider och svampställen. Den fungerar på mobil och dator.
Jaktlaget delar data med varandra via Firebase.

**Sidan:** https://marc-soder.github.io/Jaktkartan/

## Så publiceras sidan

GitHub Pages publicerar `index.html` från `main`. När en PR mergas uppdateras sidan automatiskt inom någon minut.
Det går att följa under fliken **Actions** (jobbet "pages build and deployment").

GitHub kör **inte** byggsteget. `index.html` måste alltså vara ombyggd och committad i samma PR som ändringen i `src/`.
CI stoppar en PR där det har glömts.

### Säkerhetsreglerna publiceras inte automatiskt

`database.rules.json` är reglerna för Firebase Realtime Database. När den ändras visar CI en varning i PR:en.
Efter merge klistrar du in den nya filen i Firebase-konsolen under Realtime Database → Regler → Publicera.

## Säkerhet: inställningar utanför koden

Det här görs för hand i Firebase, Google och GitHub. Inget av det kräver en ny version av sidan, utom App Check-nyckeln.

### App Check (stoppar anrop som inte kommer från sidan eller appen)

Firebase-konfigurationen är publik, så vem som helst kan i princip anropa databasen med den. App Check gör att databasen bara
tar emot anrop från sidan på marc-soder.github.io (och Android-appen, som visar samma sida).

1. Google Cloud-konsolen (projektet Jaktkartan) → Security → Fraud Defense (reCAPTCHA) → *Create key*: typ **Web**,
   domänen `marc-soder.github.io`, ingen kryssruteutmaning. Nyckelns ID är publikt. (Vanlig reCAPTCHA v3, "Classic",
   avråder Firebase från.)
2. Firebase-konsolen → App Check → Appar → webbappen → **reCAPTCHA Enterprise**: klistra in nyckelns ID och spara.
   Android-appen visar samma sida och behöver ingen egen registrering.
3. Lägg in nyckelns ID i `APPCHECK_KEY` i `src/cloud.js`, bygg och merga. *Gjort.*
4. Vänta några dagar och titta under App Check → API:er → Realtime Database: nästan alla anrop ska vara *verifierade*.
5. Förläng tokenens livstid: App Check → Apps → webbappen → reCAPTCHA Enterprise → **Token time to live**, till exempel
   1 dag (standard är 1 timme). Android-appen skickar positionen med släckt skärm, och då kan sidan kanske inte förnya
   tokenen (det kräver reCAPTCHA). Appen använder då den senaste token som gäller, så den bör räcka en hel jaktdag.
   Den förnyas varje gång skärmen tänds.
6. Prova en jakt i Android-appen med släckt skärm i mer än en timme, och kontrollera att positionen kommer fram hela tiden.
7. Klicka **Kräv** (Enforce) för Realtime Database. Först då nekas anrop utan App Check. Det går att ångra (*Unenforce*),
   men det tar upp till 15 minuter innan ändringen slår igenom.

Gamla versioner av sidan i telefonernas cache saknar App Check. De uppdateras av sig själva när sidan öppnas med täckning,
men vänta gärna en vecka mellan steg 3 och 7.

### Gamla gästkonton

Gäster loggar in anonymt. En gäst som lämnar sin sista jakt tar bort sitt konto själv, men Firebase kan neka det om
inloggningen är gammal, och den som bara stänger appen blir kvar. Rensa automatiskt: Firebase-konsolen → Authentication →
Inställningar → *Automatisk rensning av anonyma konton* (kräver uppgradering till Identity Platform, som har en gratisnivå;
kontrollera villkoren). Konton som varit anonyma i 30 dagar tas då bort.

### Skydda `main` och GitHub-kontot

Sidan och Android-appen laddar koden från `main`. Den som kan pusha dit, eller tar över GitHub-kontot, kan alltså köra
kod i allas appar: läsa positioner, och läsa Mina dokument när de är upplåsta. Det här är därför det viktigaste skyddet.

1. **Tvåfaktorsinloggning** på GitHub-kontot (Settings → Password and authentication), helst med passkey eller säkerhetsnyckel.
   Spara återställningskoderna på ett säkert ställe.
2. GitHub → Settings → Branches → Add branch ruleset (eller *Branch protection rule*) för `main`:
   - *Require a pull request before merging* (godkännanden behövs inte om du är ensam)
   - *Require status checks to pass*: välj **Bygg och testa**
   - *Block force pushes* och *Restrict deletions*
   - Låt regeln gälla även administratörer: i en ruleset, lägg inte till dig i *Bypass list*; i en äldre
     *Branch protection rule*, kryssa i *Do not allow bypassing the above settings*. I dag gäller kravet på grönt CI bara
     andra än administratörer, så du kan pusha förbi testerna.
3. Signeringsnyckeln för Android-appen ligger i miljön `android-signering`, som kräver ditt godkännande (ANDROID.md, steg 3).
4. Ditt GitHub-konto → Settings → Applications → Claude → **Configure**: ge appen tillgång bara till de repon den behöver.

### Bara sidans egna skript körs

Sidans Content-Security-Policy tillåter bara de inbäddade skript som bygget har räknat fram en SHA-256 för, plus filerna
i `firebase/` och `pdfjs/`. Skulle ett fel släppa in text som tolkas som HTML (XSS), körs varken `<script>`, `onerror="…"`
eller `javascript:`-länkar. `tests/test2.js` kontrollerar det. Skriv därför aldrig `onclick="…"` och liknande i HTML: använd
`addEventListener`.

## Filer

| Fil / mapp | Innehåll |
|---|---|
| `index.html` | Den färdiga sidan, byggd från `src/`. Ändra inte direkt. |
| `database.rules.json` | Säkerhetsregler för Firebase, byggda från `src/rules.js`. Ändra inte direkt. |
| `src/src.html` | Sidans HTML, CSS och huvudsakliga JavaScript. |
| `src/vilt.js` | Jakttider per art och län. |
| `src/cloud.js` | Jaktlag, inbjudningar, gäster, positioner, spår och synk mot Firebase. En kopia av lagens områden, nålar, typer, jakter och jaktplaner sparas i IndexedDB per inloggad användare och visas vid start, även utan täckning, tills molnet svarar. Kopian rensas vid utloggning. |
| `src/acct.js` | Provperiod (30 dagar från första Google-inloggningen) och betalning per användare. Ägaren aktiverar användare under Användare i Mitt konto. |
| `src/border.js` | Gränser för jaktmarken, skogsvägar och egna vägar, stigar och bäckar. |
| `src/loupe.js` | Förstoringsglas som visas när man placerar eller drar en punkt. |
| `src/tools.js` | Vindriktning, kryss med avståndsringar och mätning av avstånd. |
| `src/overlay.js` | Skärmdumpar ovanpå kartan, som hjälp att rita gränser och lägga ut pass. Sparas bara i webbläsaren. |
| `src/plan.js` | Jaktplan: vem som står på vilket pass, förbjudna skjutriktningar, såtar och vägar för hundförare och drevkarlar. |
| `src/msg.js` | Krypterade meddelanden mellan jaktens deltagare. |
| `src/wx.js` | Väder och vind för planerade jakter: prognosen för jaktdagen från Open-Meteo, timme för timme under jakttiden, på jaktens kort och i Planera jakten. Under Placera skyttar visar vindpilarna prognosens vind för vald timme. |
| `src/offmap.js` | Kartor offline: Lantmäteriets Topografiska webbkarta som bakgrund, och nedladdning av ett område (zoomnivå 8–15) till IndexedDB. Kräver ett eget konto hos Lantmäteriet, som bara sparas på enheten. |
| `src/mesh.js` | Skicka meddelanden, nödlarm och min position via Meshtastic. Utan ansluten radio öppnas Meshtastic-appen med texten ifylld i vald kanal (Meshtastic-appen har inget gränssnitt för andra appar sedan version 2.8.0). |
| `src/meshradio.js` | Ansluter direkt till Meshtastic-radion över Bluetooth (Android-appen och Chrome med Web Bluetooth): skickar till en kanal eller till valda radioenheter, tar emot meddelanden och kvitton, och visar radioenheternas positioner på kartan. Meddelandena visas i chatten med egen färg och sparas bara på enheten. |
| `src/sw.js`, `src/manifest.webmanifest`, `src/icons/` | Offline och installation på hemskärmen. Byggs till roten (`sw.js` får en version från `index.html`). Ändra inte i roten. |
| `src/cal.js` | Kalendern: planerade jakter och inbjudningar för varje användare. |
| `src/hlog.js` | Tidigare jakter: sparas när jakten avslutas och syns i kalendern och under Statistik, med deltagare, observationer och fällt vilt. Jaktledare och admin kan ändra, lägga till och ta bort i efterhand. |
| `src/docs.js` | Mina dokument: jaktkort, jägarexamensbevis och vapenlicenser (bild, JPG, PNG eller PDF), krypterade och sparade bara på enheten. |
| `src/vendor/firebase/`, `firebase/<version>/` | Firebase JS SDK (compat, Apache-2.0). Byggs till `firebase/<version>/` och laddas från sidans egen domän, så att sidan bara kör egna skript (se Content-Security-Policy i `src/src.html`). |
| `pdfjs/` | PDF-läsaren pdf.js (Mozilla, Apache-2.0) för Mina dokument. Byggs från `node_modules/pdfjs-dist` av `npm run build`. Ändra inte här. |
| `TREDJEPART.md`, `licenses/` | Kod från andra som ingår (Leaflet, Firebase, pdf.js, Capacitor) och deras licenser. `licenses/` byggs av `npm run build`. |
| `src/erase.js` | Radera mitt konto: tar bort allt om användaren i molnet, byter namnet i lagens historik mot Raderad användare och raderar kontot. |
| `src/intro.js` | Introduktionen: inställningar som behövs och hur appen används. Visas första gången appen startas, och finns i menyn. |
| `src/sos.js` | Nödlarm till jaktlaget, med navigering till den som larmar. |
| `src/native.js` | Kopplingen till Android-appen: position med släckt skärm, inloggning med Google och aviseringar. Gör ingenting i en vanlig webbläsare. |
| `android/`, `app/www/`, `capacitor.config.json` | Android-appen, ett tunt skal (Capacitor) som öppnar sidan. Se [ANDROID.md](ANDROID.md). |
| `design/ikon.svg`, `design/ikoner.js` | Appsymbolen och skriptet som ritar alla ikoner och startbilder från den (`node design/ikoner.js`). |
| `src/rules.js` | Säkerhetsreglerna för Firebase. |
| `src/build.py` | Bygger `index.html` och `database.rules.json`. |
| `TODO.md` | Saker som väntar, med beskrivning av hur de kan byggas. |
| `ARKITEKTUR.md` | Hur koden hänger ihop: bygget, modulerna, Firebase-sökvägarna, lokal lagring och vilken testsvit som gäller. `npm run check` kräver att varje modul nämns där. |
| `CLAUDE.md`, `.claude/settings.json` | Instruktioner och inställningar för Claude Code (bland annat filer som inte ska läsas). |
| `tests/` | Webbläsartester med Playwright, och testfiler. |

## Bygga och testa lokalt

Kräver Node 22 och Python 3.

```sh
npm ci                                   # Leaflet, Playwright och regeltestaren
pip install -r tests/requirements.txt    # Playwright för Python
npx playwright install chromium
python3 -m playwright install chromium

npm run build    # bygger index.html (skriptet minifierat), database.rules.json, sw.js, manifest.webmanifest och icons/ från src/
npm run check    # kontrollerar att de byggda filerna är aktuella och kör ESLint (src/lint.js)
npm test         # kör alla tester
```

Testerna går utan nätverk. Kartrutor, GBIF, OpenStreetMap och Firebase ersätts med låtsassvar.
`tests/test5.py` startar en lokal webbserver och prövar offlineläget (service workern registreras bara på https, eller lokalt med `?sw=1`).
`tests/test6.py` startar också en lokal webbserver och prövar Mina dokument: kryptering, låsning och att inget skickas till nätet.
`tests/test2.js` prövar jaktlagen i flera webbläsare mot en låtsas-Firebase, där varje läsning och skrivning prövas mot de riktiga säkerhetsreglerna.
`tests/test8.js` prövar säkerhetsreglerna direkt, utan webbläsare (`npm run test:rules`, tar någon sekund).
`tests/test7.py` prövar anslutningen till Meshtastic-radion mot en låtsasradio i en låtsad Android-app.
Skärmbilder hamnar i `tests/shots/`.
Om du vill använda en befintlig Chrome i stället för Playwrights, sätt `CHROME_PATH` till sökvägen.

## CI

`.github/workflows/ci.yml` körs på varje PR och varje push till `main`:

- kontrollerar att `index.html` och `database.rules.json` är byggda från `src/`, och kör ESLint (`no-undef`, `no-unused-vars`)
- kör testsviterna samtidigt, en per jobb (`Test (…)`)
- samlar resultatet i **Bygg och testa**, som grenskyddet kräver
- varnar med en kommentar i PR:en om säkerhetsreglerna ändras

`.github/workflows/android.yml` kontrollbygger Android-appen i PR:er som ändrar den, och bygger den signerade appen
när man startar det för hand. Se [ANDROID.md](ANDROID.md).
