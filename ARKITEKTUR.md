# Arkitektur

Karta över koden för den som ska ändra i den. Vad varje fil innehåller står i README:s tabell "Filer"; här står hur
delarna hänger ihop. Uppdatera filen i samma PR när moduler, INJECT-ordningen, Firebase-sökvägar eller lagringsnamn
ändras. `npm run check` misslyckas om en fil i INJECT inte nämns här.

## Bygget (`src/build.py`)

- `src/src.html` är sidan: HTML, CSS och huvudskriptet. Huvudskriptet är **en** IIFE (`(function(){ 'use strict'; … })();`).
- Vid raden `/*INJECT*/` i den IIFE:n klistras filerna i listan `INJECT` in, i den här ordningen:
  `vilt.js`, `native.js`, `cloud.js`, `acct.js`, `loupe.js`, `border.js`, `overlay.js`, `tools.js`, `plan.js`, `wx.js`, `msg.js`,
  `mesh.js`, `meshradio.js`, `lora.js`, `puck.js`, `offmap.js`, `sos.js`, `cal.js`, `hlog.js`, `docs.js`, `erase.js`, `intro.js`, `sim.js`.
- Allt blir ett skript med gemensam namnrymd (IIFE:ns scope, inte `window`). En funktion i en modul kan anropa vilken
  funktion som helst i en annan. Toppnivåkod körs i ordningen ovan, så en `const` från en senare fil finns inte än när en
  tidigare fil kör sin toppnivåkod. Inom funktioner spelar ordningen ingen roll. Därför anropar modulerna varandra
  bara inifrån funktioner; startkoden ligger sist i `src/src.html`, efter alla moduler. Håll det så.
- Platshållare i `src/src.html`:
  - `/*LEAFLET_CSS*/` och `/*LEAFLET_JS*/` ersätts med Leaflet från `node_modules/leaflet`.
  - `/*INJECT*/` ersätts med modulerna. Hela huvudskriptet minifieras sedan med terser (`src/minify.js`).
  - `/*SCRIPT_HASHES*/` i Content-Security-Policy ersätts med SHA-256 för varje inbäddat skript (`csp_hashes`).
  - `/*VERSION*/` i `src/sw.js` ersätts med en hash av `index.html`, så att telefoner hämtar nya versioner.
- `src/rules.js` (Node-modul) blir `database.rules.json`. Firebase SDK kopieras från `src/vendor/firebase/` till
  `firebase/<FB_VER>/`, pdf.js från `node_modules/pdfjs-dist` till `pdfjs/`. `src/sw.js`, `src/manifest.webmanifest`
  och `src/icons/` kopieras till roten (`sw.js` med version). Licenstexterna för Leaflet och Apache-2.0 (Firebase,
  pdf.js) skrivs till `licenses/`, se `TREDJEPART.md`.
- Allt som `npm run build` skriver i roten (`index.html`, `database.rules.json`, `sw.js`, `manifest.webmanifest`,
  `icons/`, `firebase/`, `pdfjs/`, `licenses/`) är incheckat och ska committas när det ändras. Kolla med `git status --short`.
- `npm run check` (`build.py --check`): byggda filer aktuella, alla INJECT-filer nämnda i den här filen, ESLint
  (`src/lint.js`: `no-undef`, `no-unused-vars`, med fel på rätt fil och rad).

## `src/src.html`

- UI: kartan `#map` med knappar (`#btnLayers`, `#btnLocate`, `#btnObs`, `#btnMesh`, `#btnSos`, `#btnMeasure`, `#btnAdd` …),
  lagerpanelen `#layerPop`, verktygsrader (`#drawbar` gränsritning, `#placebar` placera nål, `#measurebar`, `#planMapBar`),
  lådan `#drawer` och bottenpanelen `#panel` med flikarna konto, kalender, jakt, vilt, filter, data, svamp,
  inställningar (`paneInst`) och intro. Svampkartan finns bara för ägaren och testare: läs läget med `svampOn()`
  (inte `state.settings.svampMode`), `svampAllowed()` döljer menyraden, Svamptyp och importen som svampkälla.
- Kartlager: `BASES` (osm, topo, lm via `lmLayer` i `offmap.js`, sat), `pinLayer`, `extLayer`, `gbifLayer`, `densityLayer`.
- Data: `state` (`types`, `areas`, `pins`, `settings`), sparas av `save()` i localStorage och synkas via `cloudSync`.
- Viktiga funktioner som modulerna använder: `state`, `map`, `save`, `renderAll`, `renderMarkers`, `toast`, `esc`, `h`,
  `uid`, `openModal`/`closeModal`, `confirmClick`, `setSheet`, `setTab`, `nav`, `isDesktop`, `distM`, `fmtDist`,
  `fmtLatLng`, `fmtSweref`, `toSweref99TM`, `navUrl`, `typeById`, `areaById`, `pinById`, `startPlacing`/`endPlacing`,
  `placing`, `crossLatLng`, `setBase`, `showMe`, `openTeam`, `gotoPin`.
- Start: ingen DOMContentLoaded. Efter `/*INJECT*/` körs startblocket: `setBase`, `readHash` (cloud), `renderAll`,
  `roadsUpdate` (border), `setTab` (intro via `introFirst`), `cloudInit` (cloud), service workern vid `load`.
  `window.__fk` är en krok för testerna.

## Moduler (i INJECT-ordning)

Format: egna viktiga funktioner → vad den använder från andra filer.

- `vilt.js` jakttider och soltider: `VILT`, `viltRows`, `viltLawful`, `sunTimes`, `renderVilt`, `todayISO`, `MON`, `hm`
  → `state`, `map`, `esc`, `save`.
- `native.js` Android (Capacitor), gör inget i webbläsare: `NAT`, `natInit`, `natNotify`, `natGpsStart`/`natGpsStop`,
  `natRest`, `natPutPos`, `natShareFile` → cloud (`cloud`, `fb`, `gpsPos`, `trail`, `renderJakt`, `appCheckToken`),
  tools (`powerOn`, `diagHit`), sos (`mySos`), msg (`msgBell`), plan (`checkedIn`).
- `cloud.js` kärnan (Firebase, lag, jakter, positioner): `fb`, `cloud`, `lsGet`/`lsSet`, `myUid`/`myName`, `canLeadGroup`,
  `cloudInit`, `onAuth`, `subGroup` (alla `on()`-lyssnare för ett lag), `cloudSync`, `tcOpen`/`tcSave` (lagcache),
  `syncHuntPos`, `sendPos`, `startSharing`, `renderPositions`, `renderObs`, `createGroup`, `joinByCode`, `openInvite`,
  `openHuntForm`, `startHunt`, `endHunt` (arkiverar och raderar jaktdata), `rsvpSet`, `renderKonto`, `renderJakt`
  → src.html, native (`NAT`, `natPutPos`), vilt, plan (`planOnData`, `openPlan`), msg (`msgOnData`, `msgPublish`),
  sos (`sosOnData`), hlog (`hlogRec`, `hlogBackfill`), cal (`huntInvitesCheck`, `calAgendaHtml`), mesh (`meshSendPos`).
- `acct.js` provperiod och betalning per användare: `acct`, `acctStart`/`acctStop` (från `onAuth`), `acctEnsure`
  (skriver `trials/$uid` en gång, från provperiodens och ägarens lyssnare), `acctCanCreate` (används av `canCreate`),
  `acctKontoHtml`, `acctNoCreateNote`, ägarens lista `acctAdminHtml` och `acctEdit` (där ägaren också kryssar i Testare),
  `acctIsTester` (ägaren eller `testers/$uid` = true; styr jaktsimulatorn och svampkartan) → cloud (`cloud`, `fb`, `myName`,
  `scheduleRender`, `fail`), cal (`isoOf`), vilt (`MON`). Appens ägare har alltid full behörighet här och i reglerna.
- `loupe.js` förstoringsglas: `loupeShow`, `loupeHide`, `loupeDrag`, `dragHandle` → border (`drawing`, `areaRings`),
  overlay (`shots`, `shotLayersFor`), src.html (`BASES`).
- `border.js` gränser, linjer, kartext, ritning, gränsfiler, skogsvägar: `parseBorder`, `areaRings`, `areaHa`,
  `renderBorders`, `startDrawing`/`endDrawing`, `parseBorderFile`, `roadsUpdate` → src.html (`startPlacing`, `setSheet`,
  `toSweref99TM`), cloud (`canEditArea`), loupe, tools (`inRing`). Nät: overpass-api.de.
- `overlay.js` skärmdumpar på kartan: `idbPut`/`idbGet`, `loadShots`, `ShotLayer`, `startCalibration`, `startAdjust`
  → loupe, border (`startDrawing`), src.html (`crossLatLng`), cloud (`canEditArea`).
- `tools.js` vind, avståndsringar, mätning, diagnos, kompass, värmekarta, foton: `windFetch`, `windRender`,
  `startMeasure`, `diagHit`, `powerUpdate`, `heatRender`, `photoUpload`, `dirName` → plan (`myStands`, `myNoFireMask`),
  wx (`fc`), overlay (`idbPut`), cloud (`canEditPin`). Nät: api.open-meteo.com.
- `plan.js` jaktplan (såtar, pass, vägar, lottning, incheckning, skjutriktningar): `planOf`, `planRef`, `renderPlan`,
  `openPlan`, `lottery`, `checkSet`, `planMapStart`, `driveStart` → cloud (`huntLive`, `canLeadGroup`, `myUid`, `fail`),
  border (`parseBorder`), tools (`isStandType`, `DIR16`), src.html (`pinById`, `renderMarkers`, `navUrl`).
- `wx.js` väderprognos per jakt: `fcLoad`, `fcGet`, `fcHours`, `fcPaint`, `fcMapWind` → plan (`planMapRender`,
  `planPasses`), tools (`windRender`), vilt (`sunTimes`), cloud (`huntDay`). Nät: api.open-meteo.com.
- `msg.js` krypterade meddelanden: `myMsgKey`, `msgEncrypt`/`msgDecrypt`, `msgPublish`, `msgSend`, `chatSend`,
  `msgOnData`, `msgBell` → cloud (`myLiveHunts`, `scheduleRender`), cal (`calInvites`), mesh, meshradio (`mrOn`).
  Jaktens nyckel och krypterade positioner: `hkSync` (skapar, hämtar och lämnar över nyckeln), `posSeal` (krypterar),
  `posRefresh` (avkrypterar `g.huntPosEnc`/`g.huntTrailEnc` till `g.huntPos`/`g.huntTrail`) → cloud (`inHunt`, `sendPos`,
  `renderPositions`, `renderTrails`, `canLeadGroup`).
- `mesh.js` Meshtastic via länk eller radio: `meshCfg`, `meshOn`, `meshSendPos`, `meshSendText` → meshradio (`mrSend`),
  cloud (`renderJakt`), sos (`renderSos`), msg (`msgBell`).
- `meshradio.js` Bluetooth till radion: `pbEnc`/`pbDec`, `mrConnect`, `mrSend`, `mrPacket`, `mrMapRender` → mesh,
  native (`NAT`, `natNotify`), cloud (`renderPositions`), tools (`diagHit`).
- `lora.js` Hundpejlens LoRa-paket: `lrOpen` (tagg, hop_limit, AES-CTR), `lrSeal`, `lrPos`, `lrColl`, `lrAccept`
  (fönster mot återspelning), `lrRecv` (paket från pucken till `LRX.dogs`/`LRX.hunters`, i minnet) → cloud
  (`cloud.groups`, `myKeyHunts`, hunt_id `n`), msg (`hk[...].raw`). Testas mot kompisens testvektorer i `tests/test7.py`.
- `puck.js` Bluetooth till hundpejlens puck: `pkConnect`, `pkFeed` (ramar i bitar), `pkSend` (väntar på ACK),
  `pkKontoHtml` → meshradio (`mrHex`, `mrUnhex`), native (`NAT`), cloud (`scheduleRender`). Inställning
  `state.settings.puck = {on, dev}`. Tester i `tests/test7.py`.
- `offmap.js` Lantmäteriets karta offline: `lmCred`, `lmTile`, `lmLayer`, `lmDownload`, `openOffline` → src.html
  (`setBase`), border (`areaRings`), cloud (`fail`). Nät: maps.lantmateriet.se.
- `sos.js` nödlarm: `sosSend`, `sosCancel`, `sosOnData`, `renderSos` → cloud (`phoneOf`, `canLeadGroup`), mesh
  (`meshSosText`), meshradio (`mrSend`), src.html (`navUrl`, `showMe`).
- `cal.js` kalender: `calHunts`, `calInvites`, `huntInvitesCheck`, `calAgendaHtml`, `openCal`, `calExport`
  → cloud (`huntState`, `rsvpSet`, `openHuntForm`, `startHunt`), plan (`openPlan`), hlog (`calPast`, `openHuntLog`).
- `hlog.js` tidigare jakter: `hlogRec`, `hlogBackfill`, `hlogHtml`, `openHuntLog`, `killEdit` → cloud (`killRec`,
  `seasonOf`, `memberNames`, `openLateObsForm`), cal (`dayLabel`, `isoOf`), vilt (`todayISO`).
- `docs.js` Mina dokument (AES-GCM, bara på enheten): `docsUnlock`, `docsLock`, `docsSave`, `docsPdf`, `openDocs`
  → msg (`te`), vilt (`todayISO`), cloud (`fmtDay`). pdf.js laddas från `pdfjs/`.
- `erase.js` Radera mitt konto: `eraseKontoHtml` (i Mitt konto), `eraseOpen`, `eraseSteps` (skrivningarna per lag), `eraseDelete`,
  `eraseLocalClear`, `eraseBusy` → cloud (`cloud`, `fb`, `teamGroups`, `stopSharing`, `tcClear`, `NAMEKEY`, `TRAIL_KEY`,
  `phoneKey`; `guestAccountDone` och `phoneSync` läser `eraseBusy`), acct (`acctEnsure` läser `eraseBusy`; `trials/$uid/name`
  tas bort), native (`NAT`, `natLogout`, `natRemindersClear`), offmap (`LMKEY`),
  msg (`msgKeyP`, `idbReq`). Spärrat för appens ägare och för den som äger ett lag (lämna över med Gör till ägare i cloud).
- `intro.js` introduktionen: `introFirst`, `renderIntro` → native (`natNotifPerm`), offmap (`openOffline`), plan (`CHECK_IN`).
- `sim.js` Jaktsimulatorn, bara för appens ägare (menyraden `#tab-sim`, sidan `#paneSim`). `simE` är Ulfs modell (hoppgräns per pakettyp i `HOP_MAX`, repeatrar och bilar undantagna för hundposition)
  (används med tillstånd, se `TREDJEPART.md`) i en egen closure: terräng, radio, rörelse och LoRa-protokollet i meter i ett
  område om 3 × 3 km, och lagkravet (`law`), främmande hundar och att flytta pass (`moveNode`, låsta pass i `P.pins`). Resten ritar på appens karta (`sim.layer`) och bygger panelen: `simShow` (från `showPane`, ritar bara medan sidan är öppen),
  `simTick` (räknar tio gånger i sekunden även på andra sidor, stannar vid `sim.until` eller när jakten är slut, `simReached`), `simLogFile`/`simSaveLog` (loggfilen, via `download`), `simNavSync` (från `drawerOpen`), `simLoad`, `simOsmGrid` (marktyp per ruta ur Overpass-svaret),
  `simDraw`, `simUi` → acct (`acctIsTester`: ägaren och testare), src.html (`map`, `nav`, `setTab`, `pinSvg`, `pinGeom`, `pinLook`, `typeById`,
  `setSheet`, `toast`, `download`). Rör inga data i molnet. Platserna i `SIM_PLACES` är allmänna skogs- och fjällområden, ingen jaktmark.
  Nät: Overpass i tur och ordning (`SIM_OVERPASS`: overpass-api.de, overpass.kumi.systems, overpass.private.coffee). Tester i `tests/test2.js` (Jaktsimulatorn).

Utanför INJECT: `src/sw.js` (service worker, cacharna `jk-app-<version>`, `jk-libs-v1`, `jk-tiles-v1`),
`src/rules.js`, `src/lint.js`, `src/minify.js`.

## Firebase (Realtime Database, regler i `src/rules.js`)

Roller i `groups/$gid/members/$uid/role`: admin > leader (jaktledare) > editor > viewer. Gäster ligger i `guests/$uid`
med `expires` och `hid`. "Pågår" = jaktens `starts` ≤ nu < `expires`.

| Sökväg | Läsa / skriva i stora drag | Modul |
|---|---|---|
| `owner`, `creators/$uid` | appens ägare; skapare utan slutdatum (ägaren skriver och läser alla) | cloud, acct |
| `trials/$uid` | `start` (serverns tid, en gång, kan inte tas bort), `name`; egen läser, ägaren läser alla | acct |
| `testers/$uid` | `true` = testare (jaktsimulatorn och svampkartan); bara ägaren skriver, egen läser, ägaren läser alla | acct |
| `billing/$uid` | `level` (normal/dog), `collars`, `until`, `t`; bara ägaren skriver, egen läser | acct |
| `profiles/$uid` | bara egen; bara läsa och radera (gammalt telefonnummer, flyttas till enheten) | cloud |
| `userGroups/$uid` | bara egen | cloud |
| `invites/$code` | inloggade läser; lagets admin skapar | cloud |
| `huntCodes/$code` | inloggade läser (koden har eget `expires`); jaktledare skriver | cloud |
| `groups/$gid/meta` | medlem/gäst läser; skapas av ägaren, skapare, betalande och de med provperiod (30 dagar); ägaren lämnar över `owner` till en admin | cloud |
| `…/members`, `requests`, `inviteList` | medlemmar läser; admin skriver (egen anslutning undantagen) | cloud |
| `…/areas`, `pins`, `types` | medlemmar (gäst: jaktens områden) läser; editor skriver | cloud (`cloudSync` av `state`, som src.html och border ändrar); plan läser |
| `…/photos/$aid/$pid` | som pins | tools, cloud |
| `…/hunts/$hid`, `guests` | medlemmar läser; jaktledare skriver; `n` = jaktens nummer i halsbandens paket (hunt_id, 1–65535, ändras aldrig) | cloud (cal, hlog, plan, wx läser `g.hunts`) |
| `…/huntPlan/$hid` | medlemmar och jaktens gäster läser; jaktledare skriver | **plan** skriver (`planRef`), cloud lyssnar och raderar i `endHunt` |
| `…/huntPos`, `huntTrail` | deltagare, bara medan jakten pågår; egen post; krypterade med jaktens nyckel (`{e, k, t}`) | cloud, msg |
| `…/huntKey/$hid` | deltagare från planering till sluttid (`huntOpen`); `kid` skrivs en gång (jaktledare får byta, med det gamla id:t i `prev`, tills `lock` är satt när halsbanden har nyckeln); `w/<uid>/<enhet>` = nyckeln krypterad till enhetens `msgKeys`, egen `w/<uid>` tas bort vid Radera mitt konto | msg, cloud, erase |
| `…/huntPhone`, `huntObs` | deltagare, bara medan jakten pågår; egen post | cloud |
| `…/huntMsg/$hid`, `msgKeys` | deltagare medan jakten pågår; egna nycklar | msg, cloud |
| `…/huntCheck/$hid/$uid` | deltagare medan jakten pågår; bara på eget pass | plan, cloud |
| `…/huntRsvp/$hid/$uid` | medlemmar läser; egen svarspost | cloud |
| `…/sos/$uid` | medlem/gäst läser; egen post; jaktledare raderar | sos, cloud |
| `…/gear/$uid` | jaktledare läser och skriver; egen post tas bort | plan, cloud, erase |
| `…/obsArchive`, `kills`, `huntLog` | jaktledare skriver; obsArchive läses bara av jaktledare; medlem byter eget namn (skytt, deltagare) mot "Raderad användare" | cloud, hlog, tools, erase |

Delad data under en jakt ligger per jakt och får bara läsas och skrivas medan jakten pågår (se CLAUDE.md).
Undantag för Radera mitt konto: egen post i `huntPos`, `huntTrail`, `huntCheck` får alltid tas bort, och en medlem får ta
bort sig själv (`who`, `uid`) ur pass och vägar i `huntPlan`.

## Lokal lagring – namnen får inte bytas

Byter man ett namn tappar användarna sina sparade data. Lägg till nya namn i stället, och skriv in dem här.

- IndexedDB: `'faltkartan-keys'` (msg, meddelandenycklar), `'jaktkartan'` (overlay, skärmdumpar), `'jk-lm'` (offmap,
  kartrutor), `'jk-docs'` (docs, `DOCS_DB`), `'jk-team'` (cloud, `TC_DB`, kopia av lagen per användare).
- localStorage: `faltkartan.v1` (src.html, `STORE`), `faltkartan.fb`, `faltkartan.name`, `faltkartan.trail`,
  `jk.teamUid`, `jk.hc`, `jk.phonePub.<uid>`, `jk.phone.<uid>`, `jk.share4g` (cloud, svaret på frågan om positionen får delas via mobilnätet), `faltkartan.shots` (overlay), `jk.intro` (intro), `jk.lm`
  (offmap, Lantmäteriet-inloggning), `jk.natUpd`, `jk.natUpdSeen`, `jk.natRem` (native), `jk.diag` (tools),
  `jk.meshMsgs`, `jk.meshRead` (meshradio), `jk.docsRemind` (docs), `jk.msgRead.<uid>` (msg), `jk.huntInv.<uid>` (cal),
  `jk.sim` (sim, vald plats i simulatorn).
- Service workerns cachar (`src/sw.js`): `jk-libs-v1`, `jk-tiles-v1`.
- "Logga ut och rensa enheten" (`clearDevice` i cloud) sätter `jk.wipe` och laddar om. Startblocket överst i `src/src.html`
  raderar då all localStorage utom `faltkartan.fb`, alla IndexedDB-databaser ovan och `jk-tiles-v1`.
  **Ny databas eller cache: lägg till den i den listan.**

## Appens namn

Appen heter **Hayabusa Hunting** (tidigare Jaktkartan). Namnet som användare ser byttes december 2026. Följande heter
fortfarande `jaktkartan` med avsikt och får inte bytas:
- Firebase-projektet `jaktkartan-daa0a` (all delad data) och webbadressen `marc-soder.github.io/Jaktkartan/`.
- Krypteringens HKDF-salter `jaktkartan-msg-v1`, `jaktkartan-pos-v1` (msg) och `DOCS_CHECK` `jaktkartan-docs-v1` (docs):
  byts de går gamla meddelanden, positioner och dokument inte att läsa.
- Lagringsnamnen ovan.
- Android: `appId`/`applicationId` `io.github.marcsoder.jaktkartan` och signeringsnyckeln `jaktkartan` (annars går
  befintliga appar inte att uppdatera).
- Kalenderhändelsernas `UID:…@jaktkartan` (cal), annars blir det dubbletter i kalendrar som redan har jakterna.

Appsymbolen (pilgrimsfalk i störtdyk med brutna vingar och en radiopuls under huvudet, bakgrund `#213D33`) ritas i `design/ikon.svg`. `node design/ikoner.js` gör
alla PNG-ikoner (webb och Android) och startbilderna från den; kör sedan `npm run build`. Aviseringsikonen
`android/.../drawable/ic_stat_jk.xml` är falken från samma motiv (utan ringarna) och ändras för hand.

## Ändrar du X – titta i Y – kör Z

Under arbetet räcker sviten som berör ändringen. Före push: `npm run build`, `npm run check` och hela `npm test`.

| Ändrar du | Titta också i | Kör |
|---|---|---|
| `src/rules.js` | `tests/test8.js`, Firebase-tabellen ovan | `npm run test:rules`, och `test:cloud` om appen påverkas |
| `cloud.js`, `msg.js`, `sos.js`, `cal.js`, `hlog.js`, `native.js` | `tests/test2.js` | `npm run test:cloud` |
| `plan.js`, `wx.js` | `tests/test2.js` (jaktplan, väder) | `npm run test:cloud` |
| `src.html` (nålar, områden, typer, sök, lager, intro), `vilt.js`, `offmap.js`, `intro.js` | `tests/test.py` | `npm run test:app` |
| `border.js`, `loupe.js`, `overlay.js` (ritning, gränsfiler) | `tests/test3.py` | `npm run test:border` |
| `tools.js` (vind, ringar, mätning) | `tests/test4.py` | `npm run test:tools` |
| `src/sw.js`, start utan nät | `tests/test5.py` | `npm run test:offline` |
| `docs.js` | `tests/test6.py` | `npm run test:docs` |
| `mesh.js`, `meshradio.js`, `lora.js`, `puck.js` | `tests/test7.py` | `npm run test:mesh` |
| `sim.js` | `tests/test2.js` (Jaktsimulatorn) | `npm run test:cloud` |
| ny extern tjänst | `tests/offline.py` | alla sviter som laddar sidan |

Slutraden säger `ALLA OK` (test.py: `ALLA TESTER OK`), `N FEL: …` eller `X PASS, Y FAIL` (test2.js, test8.js).
Visa bara slutet: `npm run test:cloud 2>&1 | tail -n 40`.

## Fallgropar

- Ingen `onclick="…"` eller annan inline-händelse i HTML: CSP tillåter bara skript med byggets hashar. Använd
  `addEventListener`. `tests/test2.js` kontrollerar CSP.
- Testerna ska gå utan nätverk. `tests/offline.py` ger låtsassvar för Firebase SDK, Open-Meteo, GitHub och Google Fonts;
  kartrutor ersätts i varje test. En ny extern tjänst behöver ett låtsassvar där (och i `tests/test2.js` vid behov).
- Inga riktiga platser eller personuppgifter i kod, tester eller dokumentation. Testdata ligger i Tiveden eller är påhittad.
- Ändra aldrig byggda filer i roten direkt (listan under Bygget); ändra källan i `src/`.
- En ny global i en modul delar namnrymd med allt annat: välj ett prefix som modulens (`plan…`, `mr…`, `docs…`).
