# Att göra

## Granskning december 2026: förbättringar

Genomgång av kod, säkerhet, användarvänlighet, effektivitet och energiförbrukning.
Prioritet: **H** = bör fixas snart, **M** = värt att göra, **L** = när tid finns. Bocka av med `[x]`.

### Säkerhet

- [x] **H – Positioner, spår, incheckningar och meddelanden syns för medlemmar som inte deltar.** *Klart: `huntPart` i reglerna.*
  Läsregeln för `huntPos`, `huntTrail`, `huntCheck` och `huntMsg` kräver bara `isMember`. Det betyder att en medlem som inte är
  inbjuden, eller som har svarat att den inte deltar, kan läsa allt medan jakten pågår. Appen lovar att positionerna
  "syns bara för deltagarna".
  Åtgärd: kräv samma villkor som `huntPhone`, alltså jaktledare, eller inbjuden (`invitedOk`) med svaret "Jag deltar",
  eller jaktens gäst. Lägg till regeltester i `tests/test2.js`.
- [x] **H – Positioner och spår saknar storleksgränser i reglerna.** *Klart: högst en spårpunkt per 4 s via `last`.*
  `huntPos/$uid` och `huntTrail/$uid/$pt` kontrollerar bara att `lat`, `lng` och `t` är tal. Det saknas `$other: false`,
  gränser för lat och lng, längdgräns på namnet och (för `huntPos`) `t <= now + 60000`. Antalet spårpunkter per person är obegränsat,
  så en trasig eller illasinnad klient kan fylla databasen.
  Åtgärd: lägg till validering som för `huntObs` och begränsa spåret, till exempel genom att bara tillåta nycklar från de senaste timmarna.
- [x] **M – Nålar, områden och typer saknar storleksgränser.** *Klart.*
  Namn, anteckningar och gränslinjer har ingen maxlängd, och okända fält stoppas inte (`$other`).
  Åtgärd: maxlängd på text, maxantal punkter i en gräns och `$other: false`.
- [x] **M – Jaktdata städas bara när en jaktledare öppnar appen.** *Klart: alla medlemmar städar en timme efter sluttiden.*
  Positioner, spår och meddelanden tas bort tidigast en timme efter jakten (`cloud.cleanAfter`), och bara av en jaktledares klient.
  Öppnar ingen jaktledare appen ligger de kvar. Reglerna stoppar läsning efter jakten, men data ligger kvar i onödan.
  Åtgärd: låt vilken deltagare som helst ta bort en avslutad jakts delade data, eller använd en schemalagd Cloud Function.
- [ ] **M – Ingen Firebase App Check.** *Koden är klar, reCAPTCHA Enterprise-nyckeln ligger i `APPCHECK_KEY` och jaktkoder kräver 8 tecken. Kvar: Kräv i Firebase när nästan alla anrop är verifierade (README, App Check).*
  Konfigurationen är publik och anonym inloggning är på, så vem som helst kan skapa konton och prova jaktkoder.
  Åtgärd: slå på App Check (reCAPTCHA Enterprise på webben, Play Integrity i appen). Höj kravet i reglerna från minst 6 till minst 8 tecken
  för jaktkoder, eftersom appen alltid skapar 8.
- [x] **M – Android-appen har `android:allowBackup="true"`.** *Klart (gäller från nästa app-version).*
  Då följer webbinnehållets lagring med i säkerhetskopior: Firebase-inloggning och Lantmäteriets lösenord.
  Åtgärd: sätt `allowBackup="false"`, eller utelämna webbdatan med `dataExtractionRules`.
- [ ] **M – Appen laddar webbplatsen från GitHub Pages och har tillgång till inbyggda funktioner.** *Kvar för ägaren: tvåfaktorsinloggning, grenskydd som gäller även admin, och miljön `android-signering` för signeringsnyckeln (README, Skydda main och GitHub-kontot; ANDROID.md, steg 3).*
  Den som tar över GitHub-kontot kan köra kod med appens behörigheter (bakgrundsposition, Bluetooth).
  Capacitor släpper redan bara in den egna domänen i appen, så risken ligger i GitHub-kontot och `main`.
  Åtgärd: tvåfaktorsinloggning på GitHub och grenskydd på `main` (kräv PR och grönt CI).
- [x] **L – Ingen Content-Security-Policy, och Firebase-skripten laddas utan SRI.** *Klart: CSP, och Firebase ligger på egen domän (SRI behövs inte). Inbäddade skript tillåts bara med bygg-hash, inte `'unsafe-inline'`.*
  Åtgärd: lägg till en CSP via `<meta>` och `integrity` på skripten från gstatic, eller bunta Firebase i `index.html`.
- [x] **L – Lantmäteriets användarnamn och lösenord sparas i klartext i webbläsaren.** *Delvis: Lantmäteriets öppna karta har ingen separat API-nyckel, så appen säger nu tydligt hur lösenordet sparas, och Android-backupen är av.*
  Åtgärd: använd en separat API-nyckel för kartan i stället för det personliga kontot, och skriv i appen var den sparas.
- [x] **L – Anonyma gästkonton blir kvar i Firebase Auth.** *Gästen tar bort sitt konto när hen lämnar. Kvar för ägaren: automatisk rensning (README).*
  Åtgärd: slå på automatisk rensning av anonyma konton i Firebase-konsolen (Identity Platform), eller städa med en schemalagd funktion.

### Användarvänlighet

- [x] **H – Lagets data finns inte offline.** *Klart: en kopia per användare i IndexedDB visas tills molnet svarar.*
  `save()` sparar bara egna områden och nålar lokalt, och Realtime Database på webben sparar inget mellan sessioner.
  Startar man appen utan täckning i skogen syns inga gränser, pass eller planer från laget.
  Åtgärd: spara en kopia av lagets områden, nålar, typer och jaktplan i IndexedDB och visa den tills molnet svarar.
- [x] **M – Ingen hjälp för nya medlemmar och gäster.** *Klart: Introduktion i sidomenyn, visas av sig själv första gången.*
  Åtgärd: en kort introduktion första gången (dela position, hitta passet, checka in, skicka meddelande) och en hjälpsida i menyn.
- [ ] **M – Små texter och knappar.**
  Omkring 26 ställen använder 10–11 px text, och flera knappar är 30–36 px. Det är svårt att träffa med handskar och läsa i gryningen.
  Åtgärd: minst 12–13 px text och 44 px tryckyta.
- [x] **M – Jaktkortet är mycket långt.** *Klart: fällbara delar, det viktigaste överst.*
  Åtgärd: dela upp det i fällbara delar (Deltagare, Såtar, Meddelanden), och visa det viktigaste för pågående jakt överst.
- [ ] **L – Vindpilarna är på från start.** *Delvis: de ritas tio gånger i sekunden. Fortfarande på från start.*
  De tar plats på kartan och drar batteri. Åtgärd: av från start, eller bara den gula vindrutan utan animerade pilar.
- [x] **L – Inget nattläge eller rödljusläge** för gryning och skymning. *Klart: Inställningar → Nattläge.* Åtgärd: mörkt tema med dämpade, röda färger.
- [ ] **L – Ingen iPhone-app.** På iPhone fungerar bara webben, utan position i bakgrunden.
  Åtgärd: tydlig hjälptext om att hålla skärmen på (wake lock) och fickläge, eller bygg iOS-skalet med Capacitor.

### Effektivitet

- [x] **M – Hela kartan ritas om vid varje molnhändelse.** *Klart: jaktplanen på kartan byggs bara om när det den ritas från har ändrats (nålar, positioner, observationer och linjer jämförde redan).*
  `renderAll` körs vid varje uppdatering, och `renderPlan` tömmer lagret och bygger om allt.
  Åtgärd: jämför en signatur per lager och rita bara om det som ändrats, som positionsmarkörerna redan gör.
- [x] **M – Alla spår ritas om för varje ny punkt.** *Klart: varje persons spår har ett eget lager som bara ritas om när just det spåret ändras. (Firebase skickar redan bara ändringarna över nätet.)*
  `huntTrail/<jakt>` lyssnas på med `value`, så hela jaktens spår laddas och ritas om vid varje ny punkt från någon.
  Åtgärd: lyssna med `child_added` per person och lägg till punkten på befintlig linje.
- [x] **L – Det egna spåret sparas i sin helhet vid varje ny punkt.** *Klart: sparas högst var 30:e sekund, och när appen göms eller stängs.*
  `trailAdd` skriver upp till 5000 punkter som JSON till `localStorage` varje gång. Åtgärd: spara med fördröjning (till exempel var 30:e sekund)
  eller lägg punkterna i IndexedDB.
- [x] **L – Stor sida.** *Klart: sidans skript minifieras i bygget (terser) och reglerna hämtas bara när man kopierar dem: 1 004 kB blev 709 kB (286 kB komprimerad blev 218 kB). Det modulära Firebase-SDK:t är inte infört.* `index.html` är omkring 955 kB (274 kB komprimerad), inte minifierad, med reglerna inbäddade (44 kB).
  Firebase compat-SDK 10.12.2 är tungt. Åtgärd: minifiera i bygget, hämta reglerna bara i Diagnostik, och byt till det modulära SDK:t.

### Energispar

- [x] **M – Vindanimationen drar batteri.** *Klart: tio bilder i sekunden för alla.* Den ritar 30 bilder i sekunden hela tiden som den visas. Sparläget sänker till 10,
  men slår bara till under 20 % batteri eller när man är incheckad på passet.
  Åtgärd: 10 bilder i sekunden som standard (rörelsen är långsam) och av från start (se ovan).
- [x] **M – GPS:en går lika tätt när man står still.** *Klart: positionen skickas var 20:e sekund när man står still, och appens GPS-tjänst frågar lika sällan.*
  Android-tjänsten frågar var 10:e sekund när man inte är incheckad (60 s när man är incheckad). På webben körs `watchPosition`
  med hög noggrannhet hela tiden medan positionen delas.
  Åtgärd: anpassa intervallet efter rörelse (till exempel 30–60 s när man stått still några minuter), och använd lägre noggrannhet då.
- [x] **L – Kompassen stängs aldrig av.** *Klart: lyssnarna tas bort när appen ligger i bakgrunden eller skärmen är släckt.* Lyssnarna på `deviceorientation` läggs till men tas aldrig bort.
  Åtgärd: stäng av dem när kompassen inte visas, eller när skärmen är släckt och appen ligger i bakgrunden.

### Kod och tester

- [x] **M – Ingen lintning.** Omkring 10 000 rader delar samma globala namnrymd.
  Åtgärd: ESLint med `no-undef` och `no-unused-vars` i `npm run check`. *Gjort: `src/lint.js` lintar sidans skript som ett skript och visar fel med fil och rad. Sju oanvända funktioner och variabler är borttagna.*
- [x] **M – Testerna är nära tidsgränsen i CI.** Alla sviter körs efter varandra i ett jobb med 20 minuters gräns.
  Åtgärd: kör sviterna som parallella jobb (matris) i `.github/workflows/ci.yml`. *Gjort: ett jobb per svit, och **Bygg och testa** samlar resultatet.*
- [ ] **L – Många fasta väntetider (`W()`) i testerna.** De gör sviterna långsamma och ibland ostabila.
  Åtgärd: en `waitFor`-hjälpare som väntar på ett villkor. *Delvis: `waitFor` finns i `tests/test2.js` och har ersatt de egna vänteslingorna. Omkring 480 fasta `W()` är kvar; byt dem när testerna runt omkring ändras.*
- [ ] **L – `tests/test2.js` är ett enda långt scenario.** Ett fel tidigt följer med till många senare tester.
  Åtgärd: dela upp det i fristående delar som var och en sätter upp sitt läge. *Delvis: regeltesterna (128 st) är en egen svit, `tests/test8.js`. Webbläsardelarna bygger på varandras läge och är kvar i test2.*

## Konton och betalning per användare (steg 1 klart)

Målet är att vem som helst ska kunna skapa ett jaktlag, och att varje användare betalar för sig, så att appen kan säljas.
Bakgrund och kostnader: ägarens Claude Doc om konton och betalning (december 2026), uppdaterat 2026-12-16 till
betalning per användare. Besluten nedan gäller.

### Beslut (ägaren, 2026-12-14)
- **Betalning per användare och år, via Stripe på webben.** Ungefärliga priser: vanlig användare 200–300 kr/år,
  hundförare 900 kr/år inklusive ett halsband, extra halsband 600–700 kr/år. En Cloud Function tar emot Stripes
  webhook och skriver `billing/$uid` (nivå, antal halsband, `until`).
- **Halsband: licens per halsband.** Avgiften låser upp ett halsband i appen; hårdvaran säljs separat
  (egen försäljning med garanti och CE-märkning, inte en del av abonnemanget).
- **Provperiod: 30 dagar per person.** Den startar vid första inloggningen med Google och kan inte startas om.
- **Obetald användare = som gäst:** kan bjudas in till en jakt, dela position, se jaktens karta och larma SOS,
  men ser inte lagets karta mellan jakter och kan inte skapa lag, leda eller ändra. Gäster är gratis.
- **Alla som har provperiod eller har betalat kan skapa lag, utan gräns för antal.** Laget i sig kostar inget.
- **Lag där ingen har betalat tas bort efter 12 månader**, räknat från att sista betalningen gick ut, efter en
  varning (schemalagd Cloud Function, steg 3 eller senare).
- Android-appen säljer inget och länkar inte till köp, så Google Play Billing behövs inte. Kontrollera Googles regler
  för EES innan appen läggs i Play.

### Steg (i ordning)
1. **Klart (december 2026, `acct.js`):** Självregistrering och provperiod (regler, ingen server): `trials/$uid/start`
   sätts till serverns tid vid första inloggningen och går inte att ändra, `billing/$uid` skrivs bara av ägaren
   (senare servern), ägaren aktiverar användare för hand under Användare i Mitt konto. `creators/$uid` finns kvar och
   betyder aktiverad utan slutdatum. Efter provperioden kan man inte skapa nya lag; befintliga lag påverkas inte än.
   **Krav (ägaren, 2026-12-14): appens ägare (`owner`) spärras aldrig av provperiod eller betalning och behåller
   adminbehörigheten.** Gäller alla senare steg; testas i `tests/test8.js` och `tests/test2.js`.
2. Spärr per användare efter respit (14 dagar): obetald blir som gäst (se Beslut). SOS, läsa och exportera egna data, gå ur lag och ta bort konto fungerar
   alltid, och en pågående jakt får gå klart. Alla befintliga användare får `billing` först. Regler efter merge.
3. Blaze, mappen `functions/`, tester utan nät och utan Firebase-emulatorn, GitHub Action som deployar funktioner och regler.
   Ägaren beslutade 2026-12-14 att vänta med Blaze.
4. SOS-push: `pushTokens/$uid/$token`, funktion på `groups/$gid/sos/$uid`, FCM med hög prioritet,
   `@capacitor/push-notifications` och en notiskanal med larmljud (ny Android-version).
5. Stripe: Checkout med nivåerna vanlig och hundförare, antal extra halsband, kundportal, webhook. Låtsassvar i testerna.
6. Senare: Google Play utan köp i appen.

### Öppna frågor (fråga ägaren en i taget)
- Exakta priser, inklusive moms.
- Vad som gäller för en gästhund vars förare inte har betalat (kompisens D61, se Egen hundpejl med LoRa).
- En ny provperiod efter att man raderat kontot: Firebase ger samma Google-konto ett nytt uid, så `trials/$uid` stoppar
  inte det. Att stoppa det kräver något som sparas efter raderingen (t.ex. en hash av e-postadressen), alltså persondata.
- För ägaren: företag med F-skatt, integritetspolicy och villkor, Blaze med budgetvarning, Stripe-konto.

## Egen hundpejl med LoRa (steg 1 klart)

Halsband och puck med egen firmware (byggs av ägaren och en kompis, inte i det här repot). Appen tar emot paketen från
pucken via Bluetooth och delar dem via molnet. Specen och besluten (D1–D71, frågor Q1–Q27) ligger i kompisens delade
dokument "Hayabusa Hunting System: systembeskrivning och beslutsunderlag", inte i repot. Där gäller senare beslut före
tidigare. Nedan det som rör appen, läget 2026-12-17, med kompisens beslutsnummer inom parentes.

### Paket och kryptering
- Header 10 byte, little endian: hunt_id (2 byte, klartext), pkt_type, byte 3 (bit 0–2 hop_limit, bit 3–6 reserverade
  och 0, bit 7 reläflagga), node_id (4 byte), seq_num (2 byte). Sedan krypterad nyttolast och 4 byte tagg. Position,
  jägarposition, kvittens och kommando är 24 byte (D12, D36).
- Pakettyper: 0x1 hundposition, 0x2 jägarposition, 0x3 chatt, 0x4 kvittens, 0x5 samlingspaket, 0x6 platstabell,
  0x7 kommando, 0x8 SOS (D55).
- K_enc = HMAC-SHA256(HuntKey, "enc") och K_mac = HMAC-SHA256(HuntKey, "mac"), vardera trunkerad till 16 byte.
  AES-128-CTR med IV = hunt_id, pkt_type, node_id, seq_num och nollor. Taggen är de 4 första byten av HMAC-SHA256 med
  K_mac över allt före taggen, med bit 0–2 och 7 i byte 3 nollade (D28, D36). Fönster mot återspelning per nod: högsta
  seq_num och en bitmask över de 64 närmast lägre, samma filter för paket från LoRa och molnet.
- Jägarpositionens byte 8: bit 0–5 hastighet, bit 6 täckningsbit (1 = svag eller ingen täckning, D52), bit 7 "inte till
  molnet" (D56). Byte 9: bit 0–6 batteri, det lägsta av telefonens och puckens (D59), bit 7 GPS-fix.

### Radio och intervall
- Profil R (SF10) är standard och T (SF9) väljs per jakt i manifestet. Ägaren godtog det 2026-12-16 (Q13), och
  fälttestet avgör (D32).
- Hund i rörelse: ny position när den flyttat 25 m, aldrig oftare än var 15:e s (D37). I T gäller 15 s upp till 8 hundar
  och 20 s för 9–14, och från 15 hundar styr budgetvakten (D54). Fler än 8 hundar kräver T. Golven prövas i fält.
- Stilla hund: var 30:e s. Har den inte flyttat sig mer än 25 m på 5 minuter går sändningen ner till var 60:e s, aldrig
  glesare (ägarens svar på D53, 2026-12-17). Förslag i D53: sista paketet före pausen har hastighet 0, så att appen kan
  visa "stilla" i stället för "tyst".
- Kopplad hund: var 60:e s, räknas inte i jakten och reläar inte (D15).
- Jägare över LoRa: var 30:e s vid rörelse, var 180:e s annars, aldrig tätare än antal jägare × 6 s. Pucken tillämpar
  golvet, och appen skickar MY_POS vid ny position och UPLINK med täckningen (D25, D48). Tätare via 4G.
- Pucken lyssnar efter trafik (CAD) före varje sändning utanför tidsluckorna i version 1 (ägarens svar på Q27). RUI3 har
  CAD i P2P (`AT+CAD=1`, CAD-parameter i `api.lorawan.psend`), men det är inte testat på RAK4631.

### Täckning, moln och samtycke
- Täckningsbiten sätts efter två misslyckade uppladdningar i rad (eller inget svar inom 10 s) och nollas efter två
  lyckade i rad. Signalstyrkan (RSRP) används inte i version 1 (D63). Chatt, kvittens och jägarpositioner reläas i LoRa
  bara när någon deltagare saknar täckning. Hundpositioner och kommandon går alltid över LoRa (D41).
- Positioner delas alltid över LoRa. Den som svarat nej till mobilnätet (`jk.share4g`) sätter "inte till molnet" och
  täckningsbiten hela tiden, och ingen telefon laddar upp sådana paket (D56).
- Firebase: paketen sparas krypterade (base64) per jakt, nod och seq_num, och en post skrivs bara en gång. Bara jaktens
  deltagare läser och skriver, bara medan jakten pågår inklusive övertid, och allt raderas när jakten avslutas
  (D47, D65). Molnet har ingen nyckel.
- Hundens spår sparas preliminärt i ett år som en egen krypterad post när jakten avslutas, med en nyckel som finns kvar.
  Bara hundens spår sparas, och hundföraren kan radera det (ägarens svar på Q19, D64). Se Dataskydd nedan.

### Bluetooth mellan app och puck
- Parkoppling med 6-siffrig PIN (LE Secure Connections) för både puck och halsband. Jaktens nyckel går bara över den
  krypterade länken, och textkommandot AUTH:<PIN> utgår (D23, D49).
- Typade ramar ([längd][typ][innehåll]), delade i bitar om 20 byte om MTU inte räcker (D26). Ramar med LoRa-paket bär
  RSSI och SNR (D45).
- Nya ramar: CMD (0x06, kommandopaketets 10 byte), CMD_STOP (0x07), SET_HUNT med en byte för profil R eller T, och
  PLACES (0x08, platstabellen) (D44).
- MY_POS (0x04) får en byte hastighet och en byte batteri och fix. UPLINK (0x05) får samma betydelse som täckningsbiten,
  alltså 1 = svag eller ingen täckning, omvänt mot den tidigare betydelsen 1 = laddar upp via 4G (D59). Bit 7 "inte till
  molnet" (D56) följer med från appen i MY_POS eller UPLINK, eftersom pucken bygger paketet själv (ägarens svar på Q24).

### Kommandon, kopplad hund och återkallelse
- Kommandopaketet 0x7: kommando (1 kopplad, 2 tillbaka i jakten, 3 återkallelse), hundens node_id, intervall och ett
  kommandonummer på 2 byte som appen slumpar (D34).
- Kopplad: knapparna är låsta tills de 3 senaste positionspaketen tagits emot direkt (reläflagga 0) med RSSI och SNR över
  en inställbar gräns, och appen visar länkkvaliteten (D45). Hundföraren får alltid markera sin egen hund som kopplad,
  med varning om kontakten är dålig (D14).
- Återkallelse: hundförarens app lägger kommandot i jakten i Firebase med kommandonumret, och alla telefoner med puck kan
  brygga det. Pucken med bäst senast uppmätta signal till hunden sänder först (D39, D40). Den app som först tar emot
  hundens position med jaktintervall skriver kontakt i en post som bara kan skrivas en gång, och alla appar som ser
  posten skickar CMD_STOP med kommandonumret till sin puck (D63).
- "Antas strömlös": har en person 5 % batteri eller lägre och blir tyst görs en sista sökning i ca 10 minuter. Sedan
  markeras personen med senast kända position och tid, och jaktledaren får en notis i appen (D42, D63). Push till en
  stängd app kommer med Blaze.

### Chatt, SOS, prioritet och licens
- Chatt (D58, D66, D67, ägarens svar på Q23 2026-12-17): tecken i ISO 8859-15 med 1 byte per tecken och gräns 30–160
  tecken. Meddelande-id på 3 byte: författarens plats (1 byte) och ett löpnummer per författare (2 byte). Dubbletter tas
  bort på plats och löpnummer, inte på node_id i headern, eftersom en puck som bryggar från molnet sänder med eget node_id.
  Alla deltagare får en plats i manifestet, även de utan puck. Meddelanden delas inte i flera paket i version 1 (sex delar
  med 30 tecken tar 3,45 s i R, ett paket med 160 tecken 1,64 s): gränsen gäller hela meddelandet, appen visar hur många
  tecken som ryms över LoRa, och ett längre meddelande går bara via molnet, med en varning. Pucken räknar ut gränsen och
  skickar den till appen.
- Tidsstämpel på 2 byte, sekunder sedan jaktens start, satt av författarens telefon och jämförd modulo 65 536. Loggen
  sorteras på tiden (lika tid: plats, sedan löpnummer), ett sent meddelande läggs på rätt plats och märks "kom sent".
  Chatten sparas en gång i Firebase per plats och löpnummer, och appen bygger om loggen därifrån när täckningen kommer
  tillbaka. Inget "svarar på" i version 1.
- Hur appens nuvarande chatt (`huntMsg`, krypterad per enhet, upp till 1 000 tecken) förs över till LoRa-chatten är inte
  bestämt.
- SOS (D55, ägarens svar på Q25 2026-12-17): pakettyp 0x8, hop_limit 4 och hög prioritet, reläas alltid oavsett
  täckningsbiten. Nyttolast: jägarpositionen (10 byte), avsändarens plats (1 byte) och ett SOS-nummer (2 byte), alltså
  27 byte och 412 ms i R. Namnet slås upp i manifestet. Upprepas var 30:e s tills en person trycker "Sett" i appen, och
  kvittensen bär SOS-numret. SOS via Meshtastic (`src/mesh.js`) behålls i version 1: appen skickar SOS på alla vägar den
  har (molnet, pucken, Meshtastic). SOS går till molnet även för den som valt bort molnet, som i dag (`src/sos.js`).
- Puckens ordning, högst först: kvittens och STOP, SOS, kommando 0x7, samlingspaket, egen position, andras
  jägarpositioner, chatt (ägarens svar på Q21, 2026-12-17, ändrar D60 och ägarens ordning från 14 december).
- Licensen kontrolleras bara i appen i version 1: appen ger jaktnyckel och manifest till betalande, och halsbandet har
  ingen licenslogik (D61). Öppet: vad som gäller för en gästhund vars förare inte har betalat.

### Steg
1. Klart: jägarnas positioner och spår krypteras med jaktens nyckel (`huntKey`, se `ARKITEKTUR.md`), och frågan ja/nej
   om mobilnätet (`jk.share4g`, Inställningar). Jaktens nyckel är 16 byte, samma slags HuntKey som halsbandet ska använda.
2. Klart 2026-12-17: anslutning, parkoppling med PIN, ramar i bitar, STATUS, ACK och INFO (`src/puck.js`, Mitt konto →
   Hundpejl, tester mot en låtsaspuck i `tests/test7.py`). INFO är 8 byte: version (3 byte), node_id (uint32), batteri
   (ägaren 2026-12-17). LORA-ramarna sparas råa i `PK.lora` (de senaste 200) men används inte än.
   Klart 2026-12-17: LORA-ramarna verifieras och avkrypteras med jaktens nyckel (`src/lora.js`, jakten hittas på
   hunt_id `n`), fönster mot återspelning per avsändare och pakettyp, och hundpositioner, samlingspaket och
   jägarpositioner läggs i `LRX` (bara i minnet). Testat mot kompisens testvektorer version 1 (D62, SOS tillagd 17 december) i `tests/test7.py`.
   Högsta hop_limit per typ: hund 0, jägare 1 (ägaren 2026-12-17, kompisens tabell hade 2), chatt, kvittens,
   platstabell, kommando och SOS 4, samlingspaket 0.
   Kvar: hundarna på kartan med "senast sedd" (hur det ska se ut bestäms med ägaren först). Poster i samlingspaket
   heter "plats N" tills manifestet med platserna finns (steg 4). Chatt och platstabell får vektorer när
   formaten är låsta.
3. Hundpaketen i Firebase enligt D47 ovan, och hundens spår som egen post när jakten avslutas (D64).
4. Jaktlänk och QR-kod med HuntKey (efter #), och konfiguration av halsbandet (SET_HUNT med profil).
   Klart 2026-12-17 (D57, Q22): jaktens nyckel skapas när jakten planeras (`huntOpen` i `src/rules.js`, `myKeyHunts` i
   `src/cloud.js`) och kan lämnas över före start. Varje jakt har ett hunt_id `n` (1–65535, slumpat unikt i laget,
   ändras aldrig). `hkLock` (`src/msg.js`) sätter `huntKey/<jakt>/lock` när halsbanden har nyckeln, och då kan ingen byta
   den (nödnyckeln efter `HK_RESCUE_MS` används inte). Kvar: anropa `hkLock` när pucken svarat ACK på SET_HUNT.
   Kvar, byggs när appen vet om hundarna (steg 2–3): övertiden förlänger jakten tills alla hundar är kopplade genom att
   flytta fram `expires` (reglerna och städningen följer med), och jaktledaren kan avsluta manuellt. I dag städas jakten
   1 h efter sluttid (`cloud.cleanAfter`, `src/cloud.js`).
5. Chatt via pucken, kommandon, kopplad hund, återkallelse, SOS, täckningsbit och "inte till molnet", enligt ovan.

### Testmiljö
Kompisens simulator testar protokollogik och belastning, inte räckvidd (D68–D71). Ägaren svarade ja 2026-12-17 (Q26), och
till en gemensam kärna i C för firmware och simulatorn (via WebAssembly). Appen behåller sin JavaScript och testas mot
samma testvektorer (D62).

### Öppet
- Ägarens svar på D53 och Q21–Q27 (2026-12-17) ändrar delar av D53, D55, D59, D60, D66 och D67. Kompisen har inte svarat
  på dem än. Svaren står i ägarens dokument "Hundpejl: rättningar av specen", inte i repot.

Före försäljning av halsband och pucker: egen EU-försäkran (RED) och CE-märkning av hela produkten.

## Jaktsimulatorn (adminverktyg, steg 1 klart)

Ulfs simulator körs i appen för appens ägare (menyraden Jaktsimulator, `src/sim.js`). Beslut (ägaren, 2026-12-17): på appens
karta med appens markörer, ett område om 3 × 3 km per förval som går att flytta, marktyp från OpenStreetMap och höjden från
modellen. Ulf har gett skriftligt tillstånd (se `TREDJEPART.md`).

`simE` följer Ulfs version 17 december 2026 kl. 22.22 (beslut D1–D89): lagkrav per sändare, budgetvakt som går att stänga av,
främmande hundar, andel färska positioner (90 s), relief, detaljstorlek, förvalet Fjäll med djupa dalar och flytta och låsa
pass. Vatten från OpenStreetMap är en egen marktyp, och pass placeras på land. Ulfs påhittade sjöar och vattendrag används
bara när OpenStreetMap inte svarar, så reglagen för dem är inte med. Området är 3 × 3 km: ägaren beslutade 2026-12-18 att inte
ta in Ulfs större mark (upp till 30 × 30 km).

Hoppgränsen följer ägarens hopptabell (2026-12-17) i stället för Ulfs ena reglage: `HOP_MAX` i `simE` ger hundposition 0,
jägarposition 1, chatt 4 och SOS 4, och reglaget Hopp är bara ett tak för försök. Undantag (ägaren 2026-12-18): repeatrar
och bilar vidaresänder en direkt hörd hundposition ett hopp. Det avviker från hopptabellen och behöver stämmas av med Ulf. Kvar att stämma av med Ulf: chatten delar långa meddelanden i upp till 6, men ägaren
svarade i Q23 att meddelanden inte delas i version 1.

Testkörningar (ägaren 2026-12-18): Start och Stopp, Stanna vid 1–24 h simulerad tid och hastigheten Så fort det går.
Simuleringen räknas också när ägaren är på andra sidor i appen, men Android pausar appen när skärmen släcks. Spara logg ger en
JSON-fil (inställningar, mätvärden varje minut, hela loggen och läget vid slutet) som ägaren laddar upp i chatten för analys.
Valet Stanna när jakten är slut stoppar när sista såten är klar. Om huvudservern för Overpass inte svarar frågas två speglar.
Felorsaken per Overpass-server visas på sidan och sparas i loggfilen (`osmFel`, ägaren 2026-12-18), eftersom OpenStreetMap inte
gick att hämta i ägarens två första körningar. "Kom sent" i simulatorn heter nu "i fel ordning": det räknar chattar som är
äldre än ett redan mottaget meddelande, inte långsamma chattar.
Loggfilen har också `platser`: områdets mitt, masternas läge och höjd, repeatrarna och låsta pass (ägaren 2026-12-19).

4G i randzonen (0–8 dB över tröskeln): Ulfs modell lottade om täckningen var 30:e sekund per telefon, vilket gav cirka 280
byten på 8 timmar med 6 jägare. Nu lottas den om var 5:e minut per telefon (`G4_HOLD`, ägaren 2026-12-18 ville ha det
verklighetstroget). 5 minuter är ett antagande: mät i fälttestet hur ofta en telefon som står still byter, och ändra `G4_HOLD`.
Avviker från Ulfs modell och behöver stämmas av med honom.

### Nästa steg (fråga ägaren först)
- Riktig höjd från Lantmäteriets höjddata (kräver beställning på Geotorget).
- Ta in Ulfs nyare versioner av modellen: jämför med `simE` i `src/sim.js`, som är version 17 december 2026 kl. 22.22.
- Saknas jämfört med Ulfs sida: måla 4G-täckning för hand, kanalgrafen, export av scenario, att behålla master vid byte av förval.

## Garmin-pejlar live under jakten (väntar)

Målet är att se hundarnas positioner från Garmins hundpejlar (Alpha eller Astro med halsband) i Jaktkartan medan jakten pågår.

### Varför det inte är enkelt

Garmin har inget öppet API för hundpositioner. Det gäller handenheten, appen Garmin Alpha och Alpha LTE.
Positionerna går från halsbandet till handenheten via radio. Handenheten sänder dem sedan vidare över **ANT+**,
med ANT-profilen *Tracker*, till kompatibla Garmin-klockor. Det är den vägen vi kan använda.

```
Halsband ──radio──> Alpha-handenhet ──ANT+──> Garmin-klocka (Connect IQ-app) ──Bluetooth──> telefon (Garmin Connect) ──mobilnät──> Firebase ──> Jaktkartan
```

### Det här krävs

1. **En Garmin-klocka som tar emot hundarna från handenheten och kan köra Connect IQ-appar.**
   Fenix, Epix och Tactix har haft det. Kontrollera att just den modellen visar hundarna från er Alpha eller Astro i klockan.
   Klockan måste vara nära handenheten (ANT+ når några meter), så samma person bär båda.
2. **En telefon med Garmin Connect** som är parkopplad med klockan och har mobiltäckning.
   Connect IQ-appar når internet via telefonen.
3. **En egen Connect IQ-app**, skriven i Monkey C, som
   - lyssnar på ANT+ Tracker-meddelanden och läser ut varje hunds id, latitud och longitud
   - skickar positionerna med HTTPS POST var 10–30:e sekund, via `Communications.makeWebRequest`
   - har en inställning för jaktens **hundkod** (se nedan) och ett namn per hund.

   Förebild: [DogTracker](https://github.com/mikkosh/DogTracker), en öppen Connect IQ-app som tar emot hundpositioner via ANT+
   och skickar dem till en webbadress. Upphovspersonen skriver att den inte är färdig för riktig användning.
   ANT-profilen *Tracker* beskriver meddelandenas format. Den finns på thisisant.com och kräver konto.
4. **Ändringar i Jaktkartan**
   - En **hundkod** per jakt, till exempel `huntDogKeys/<kod> = {gid, hid, expires}`, skapad av jaktledaren på jaktkortet.
     Den fungerar som jaktkoden för gäster, men är bara till för att skriva hundpositioner.
   - En nod för positionerna: `groups/<lag>/huntDogs/<jakt>/<hund> = {lat, lng, t, name}`.
     Den ska ha samma åtkomst som `huntPos`: bara läsas medan jakten pågår och bara av jaktens deltagare.
     Den raderas när jakten avslutas, tillsammans med resten av jakten.
   - **Hur klockan skriver.** Klockan kan inte logga in med Google. Två alternativ:
     - (a) anonym inloggning via Firebase Auth REST, med hundkoden som bevis, på samma sätt som gäster går med i dag
     - (b) en liten server, till exempel en Cloud Function, som tar emot POST med hundkoden och skriver till databasen.
       Kräver Firebase Blaze-abonnemanget.

     (a) behöver ingen server men kräver mer logik i klockappen. Börja med att pröva (a).
   - Säkerhetsregler och regeltester i `tests/test2.js`, och låtsassvar i testerna. Testerna ska gå utan nätverk.
   - Kartan: hundarna som egna ikoner med namn och färg, spår de senaste minuterna (som spåren för personer),
     och tiden sedan senaste positionen.

### Begränsningar att berätta för laget

- Det fungerar bara när klockan är nära handenheten och telefonen har täckning. Utan täckning visas den senaste positionen.
- Klockans batteri går åt fortare.
- Om Garmin ändrar ANT+-profilen eller Connect IQ kan klockappen sluta fungera.
- Klockappen går inte att testa i CI. Den måste provas med riktiga pejlar.

### Innan arbetet börjar

- Ta reda på vilken handenhet och vilka halsband laget har, och vilken Garmin-klocka som ska användas.
- Kontrollera i klockan att hundarna syns där. Annars fungerar inte den här vägen.

### Andra vägar som undersökts

- **Exportera hundspåren som GPX efter jakten** och importera dem: enkelt och pålitligt, men inte live.
- **inReach (Alpha 200i/300i), MapShare KML-flöde:** visar handenhetens position, inte hundarnas (inte bekräftat),
  uppdateras med några minuters mellanrum och kräver en server som hämtar flödet.
- **Web Bluetooth direkt mot handenheten:** protokollet är inte dokumenterat, och iPhone saknar Web Bluetooth. Går inte.

## Meddelanden via Meshtastic (väntar)

Krypterade meddelanden i appen finns (`src/msg.js`). Målet är att också kunna välja att skicka via Meshtastic
till deltagare som har en Meshtastic-radio, så att meddelandet når fram utan mobiltäckning.
SOS via Meshtastic behålls i version 1, bredvid SOS i den egna hundpejlen (pakettyp 0x8). Ägaren beslutade det
2026-12-17 (Q25), se Egen hundpejl med LoRa.

### Börja utan att bygga något

Meshtastic har egna gratisappar:
- Android (Google Play och F-Droid)
- iPhone, iPad och Mac (App Store)
- en webbklient, client.meshtastic.org, för Chrome och Edge på dator och Android

Laget kan använda dem parallellt med Jaktkartan redan nu, även med iPhone:
1. Var och en kopplar sin radio till sin telefon i Meshtastic-appen via Bluetooth.
2. Skapa en **egen privat kanal** med egen nyckel för jaktlaget och dela den med QR-kod.
   Använd inte den öppna standardkanalen. Allt som skrivs på kanalen kan läsas av alla som har kanalnyckeln.
3. Till en person skickar man ett **direktmeddelande** från nodlistan. Med firmware 2.5 eller nyare kan bara mottagarens radio läsa det.
4. Vissa radioapparater med skärm och knappar eller tangentbord kan skicka färdiga snabbmeddelanden utan telefon,
   till exempel "Klar", "Vilt på väg" eller "Behöver hjälp".

Prova under en jakt och se om räckvidden i terrängen räcker, innan något byggs i Jaktkartan.
En koppling i Jaktkartan ger framför allt två saker: meddelandena på ett ställe med jaktens mottagarlista,
och möjligheten att välja Meshtastic när mobiltäckningen saknas.

### Så fungerar det i Meshtastic

- Sedan firmware 2.5 krypteras **direktmeddelanden** med publika nycklar (x25519 och AES-CCM). Varje radio har ett eget nyckelpar,
  och bara mottagarens radio kan läsa meddelandet. Saknar avsändaren mottagarens publika nyckel skickas inget,
  och avsändaren får felet `PKI_SEND_FAIL_PUBLIC_KEY`.
- Meddelanden på en **kanal** kan läsas av alla som har kanalnyckeln. Ett meddelande "till flera" ska därför skickas som
  ett direktmeddelande till var och en, inte på kanalen.
- Ett meddelande får vara högst cirka 200 tecken.
- Använd aktuell firmware. Flera säkerhetsfel i den första versionen av den publika krypteringen är rättade i senare versioner, se Meshtastics CVE-meddelanden.

### Vad som behöver byggas

1. **Ansluta radion från webbappen** med Web Bluetooth (eller Web Serial/USB) via `@meshtastic/core` och
   `@meshtastic/transport-web-bluetooth`: `new MeshDevice(await TransportWebBluetooth.create())`, `configure()`,
   och sedan `sendText(text, nodnummer, wantAck)` för direktmeddelanden. Inkommande meddelanden kommer via `onMessagePacket`.
   - **Licens:** biblioteken är GPL-3.0. Ägaren valde att vänta med det här. Alternativen:
     - **Göra Jaktkartan GPL-3.0** och bygga in biblioteket. Det är enklast och juridiskt säkrast, och repot är redan publikt.
     - **Hämta biblioteket från ett CDN** när radion ansluts. Det är en juridisk gråzon och kräver nät första gången.
     - **Skriva en egen minimal Bluetooth-koppling** i stället för att använda deras bibliotek. Det föreslogs av Gemini,
       och en självständigt skriven koppling mot ett protokoll är i regel inte en kopia av deras kod.
       Haken är att Meshtastics **protobuf-definitioner** (`.proto`-filerna, och npm-paketet `@meshtastic/protobufs`) också är GPL-3.0.
       Kopierar man dem, eller genererar kod från dem, är man tillbaka i samma fråga. Kodningen måste då skrivas själv,
       med fältnummer och format hämtade ur dokumentationen, och bara för det som behövs: handskakningen
       (`want_config_id`), ett textpaket till en nod (`MeshPacket` med `TEXT_MESSAGE_APP`, `to`, `want_ack`)
       och att läsa inkommande paket. Uppskattningsvis några hundra rader.
       Krypteringen av direktmeddelanden sköts av radion, inte av appen.
       Nackdelar: vi måste själva hålla kopplingen uppdaterad när Meshtastic ändrar protokollet, och den kan bara testas
       mot riktiga radioapparater utanför CI. Gränsen mellan att använda ett gränssnitt och att kopiera kod är juridiskt
       omdiskuterad. Det här är en bedömning, inte juridisk rådgivning.
2. **Koppla deltagare till radio:** varje deltagare sparar sitt nod-id (t.ex. `!a1b2c3d4`) i jakten, antingen automatiskt
   när radion ansluts eller genom att skriva in det. Det behövs en ny nod i reglerna, till exempel `groups/<lag>/meshNodes/<uid>`,
   och regeltester.
3. **Välja väg när man skickar:** "App" eller "Meshtastic" (eller båda). Meshtastic går bara att välja för mottagare som har
   ett nod-id, och bara när avsändarens radio är ansluten. Visa en varning om texten är för lång.
4. **Ta emot:** är mottagarens radio ansluten till Jaktkartan visas meddelandet i appen. Annars läses det i Meshtastic-appen.
   En radio kan ofta bara vara ansluten till en app i taget via Bluetooth.
5. **Tester:** en låtsasradio i testerna (testerna ska gå utan nätverk och utan hårdvara), och skarpa prov med riktiga radioapparater.

### Begränsningar

- En radio kan oftast bara vara ansluten till en app i taget via Bluetooth. Ansluter man den till Jaktkartan
  kan den inte samtidigt vara ansluten i Meshtastic-appen.
- **iPhone:** webbläsare på iPhone har inte Web Bluetooth. Den som skickar via Meshtastic från Jaktkartan behöver Android
  (Chrome) eller en dator. Den som har iPhone kan ta emot genom att skriva in sitt nod-id och läsa i Meshtastic-appen.
- Det går inte att testa i CI mot riktiga radioapparater.

Källor: [Meshtastic: publik nyckelkryptering i 2.5](https://meshtastic.org/blog/introducing-new-public-key-cryptography-in-v2_5/),
[Meshtastic: krypteringens begränsningar](https://meshtastic.org/docs/about/overview/encryption/limitations/),
[@meshtastic/core: MeshDevice.sendText](https://jsr.io/@meshtastic/core/doc/~/MeshDevice.prototype.sendText),
[meshtastic/protobufs (GPL-3.0)](https://www.github.com/meshtastic/protobufs),
[@meshtastic/protobufs på JSR (GPL-3.0-only)](https://jsr.io/@meshtastic/protobufs@2.7.26).

## Spåra positionen med släckt skärm (Android: koden är klar)

Målet är att positionen ska delas under jakten även när skärmen är släckt eller man använder en annan app.

**Läget:** koden för Android är klar och testad med en låtsad telefon: skalet i `android/` och `capacitor.config.json`,
kopplingen i `src/native.js` och bygget i `.github/workflows/android.yml`. Kvar är stegen i **[ANDROID.md](ANDROID.md)**:
signeringsnyckel, Firebase, hemligheter i GitHub, bygge, installation och en provjakt med släckt skärm.
Listorna nedan är underlaget som användes. Det som avviker från dem:
- Positionen skickas alltid med telefonens egen HTTP till Firebase REST i appen (inte via webbdelens Firebase),
  och inloggningen förnyas på samma sätt med släckt skärm.
- Påminnelsen när jakten startar schemaläggs i telefonen när man trycker **Jag deltar**, så den kommer även om appen är stängd.
- `google-services.json` ligger som hemlighet i GitHub i stället för i repot, och bygget kontrollerar att nyckelns SHA-1 finns i den.
- Ingen `ACCESS_BACKGROUND_LOCATION`: delningen startas i appen och fortsätter via tjänsten i förgrunden.

### Varför det inte går i webbappen

En webbsida får bara läsa positionen medan den är öppen och syns. När skärmen släcks, eller man byter app, pausas sidan
och GPS-uppdateringarna slutar. Det gäller Android och iPhone, i alla webbläsare, och även när appen är installerad på
hemskärmen. Service workern har inte tillgång till positionen alls. Därför håller appen i dag skärmen tänd när
positionen delas (Wake Lock), och sparläget minskar förbrukningen så mycket det går.

### Det som krävs: en riktig app

Lägg webbappen i ett tunt skal med **Capacitor**, och använd ett insticksprogram för position i bakgrunden
(till exempel `@capacitor-community/background-geolocation`, MIT-licens). Kartan, jakterna, planen och Firebase-koden kan återanvändas.
Positionsdelningen (`gpsStart`, `gpsPos` och `sendPos` i `src/cloud.js`) byter källa från webbläsarens
geolocation till insticksprogrammet när appen körs i skalet. Webbsidan finns kvar som i dag, till exempel för gäster.

**Hela jaktlaget har Android.** Android byggs därför först, och iPhone tas bara om någon i laget behöver det.

| | Android | iPhone |
|---|---|---|
| Hur | En tjänst i förgrunden med en fast avisering ("Jaktkartan delar din position") | Bakgrundsläget `location`, och en blå markering medan positionen delas |
| Behörigheter | Plats, avisering, förgrundstjänst för plats. "Tillåt alltid" bara om delningen ska starta av sig själv | "När appen används" räcker om delningen startas i appen, annars "Alltid" |
| Hur laget får appen | En APK-fil, Firebase App Distribution eller Google Play | TestFlight eller App Store |
| Kostnad | Gratis (Google Play: 25 USD en gång) | Apple Developer Program, cirka 99 USD per år, och en Mac eller molnbyggen |
| Insats | Måttlig | Större |

### Gemensamt för Android och iPhone

**Projektet**
- [ ] Lägg till `@capacitor/core` och `@capacitor/cli` och en `capacitor.config.json` (app-id, namn, `webDir`).
- [ ] Låt `npm run build` även lägga `index.html`, `manifest.webmanifest` och `icons/` i `webDir`, och kör `npx cap sync`.
- [ ] Appikoner och startskärm från `src/icons/`.
- [ ] Webbkoden känner av appen med `window.Capacitor && Capacitor.isNativePlatform()`. Wake Lock behövs inte i appen.

**Uppdateringar: välj en väg**
- [ ] **A. Webbkoden ligger i appen.** Fungerar utan nät från start, men varje ändring kräver en ny version av appen.
- [ ] **B. Appen laddar sidan från GitHub Pages** (`server.url`). Webbdelen uppdateras som i dag när en PR mergas,
  och bara ändringar i själva skalet kräver en ny app. Service workern cachar sidan som i dag, så appen startar även utan täckning
  om den har öppnats en gång. Rekommenderas för Android när appen inte ligger på Google Play.

**Positionen i bakgrunden**
- [ ] `addWatcher` från insticksprogrammet ger positioner till `gpsPos`, med `backgroundTitle` och `backgroundMessage`
  för aviseringen. `removeWatcher` när delningen stoppas eller jakten slutar.
- [ ] Samma regler som i dag: bara under jakter man deltar i ("Jag deltar"), start och slut, och man kan alltid stoppa.
- [ ] **`onDisconnect().remove()` i `sendPos` måste ändras i appen.** När telefonen kopplar ner i bakgrunden tar Firebase annars
  bort positionen, och man försvinner från kartan för de andra. Låt i stället positionen ligga kvar och visa hur gammal den är,
  och ta bort den när man stoppar delningen eller jakten slutar (det görs redan av `endHunt`).
- [ ] Sparläget gäller även i appen: gles GPS och sändning varje minut när man är incheckad på passet.

**Sändningen när skärmen är släckt (största tekniska risken)**
- [ ] Prova först om Firebase-koden i webbdelen fortsätter skicka med släckt skärm i minst en timme.
- [ ] Räcker inte det: skicka positionen med appens egen HTTP (`CapacitorHttp`) till Firebase REST,
  `PUT https://<databas>/groups/<lag>/huntPos/<jakt>/<uid>.json?auth=<ID-token>`, och spårpunkter med `POST` till `huntTrail`.
  ID-token gäller en timme och måste förnyas. Pausas webbdelen helt behöver även inloggningen ligga i appens egen kod (se nedan).
- [ ] Utan täckning: skicka bara den senaste positionen när nätet kommer tillbaka, inte alla som köats.
- [ ] Alternativ: Transistorsofts betalda `capacitor-background-geolocation` har inbyggd sändning, köhantering och
  batterisnål rörelseavkänning. Android-byggen för release kräver en licens.
- [ ] Reglerna i `src/rules.js` behöver inte ändras: samma sökvägar och samma fält.

**Inloggning**
- [ ] Google blockerar inloggning i popup-fönster inuti appar, så `signInWithPopup` fungerar inte i skalet.
  Använd `@capacitor-firebase/authentication` för inloggning med Google i telefonens eget system, och logga sedan in
  webbdelen med `signInWithCredential`.
- [ ] Anonym inloggning för gäster fungerar som i dag.
- [ ] Firebase-konsolen: lägg till appen i projektet. Är API-nyckeln begränsad till webbadresser behöver appen få använda den.

**Säkerhet (repot är publikt)**
- [ ] Signeringsnycklar och lösenord (`*.jks`, `*.keystore`, `key.properties`, Apples certifikat och profiler) läggs aldrig i repot.
  Lägg dem i `.gitignore` och som hemligheter i GitHub.
- [ ] Spara en säkerhetskopia av Androids signeringsnyckel utanför repot. Tappas den går appen inte att uppdatera,
  och alla måste avinstallera och installera om.
- [ ] `google-services.json` och `GoogleService-Info.plist` innehåller samma sorts uppgifter som konfigurationen i
  `src/cloud.js` och är inte hemliga.

**Tester**
- [ ] CI fortsätter testa webbdelen som i dag. Bygg även appen i CI (`./gradlew assembleDebug`) så att bygget inte går sönder.
- [ ] Delningen i bakgrunden kan inte testas i CI. Prova på riktiga telefoner enligt listan under Android.

### Android (först): exakt vad som krävs

**1. Konton och kostnader**
- [ ] Firebase-projektet finns redan. Lägg till en Android-app i Firebase-konsolen, med ett paketnamn som ni väljer
  (till exempel `se.exempel.jaktkartan`).
- [ ] Ingen avgift om appen sprids som APK-fil eller med Firebase App Distribution. Google Play kostar 25 USD en gång.
- [ ] Google har aviserat att appar på certifierade Android-telefoner från 2027 ska komma från en verifierad utvecklare,
  även när de installeras utanför Google Play. Kontrollera vad som gäller när appen ska spridas.

**2. Verktyg på datorn som bygger**
- [ ] Node.js och npm.
- [ ] Android Studio, eller JDK och Android SDK, i de versioner som aktuell Capacitor kräver.
  Fungerar på Windows, Mac och Linux, och i GitHub Actions.
- [ ] `keytool` (följer med JDK) för att skapa signeringsnyckeln.

**3. Programpaket (npm)**
- [ ] `@capacitor/core` (innehåller `CapacitorHttp`), `@capacitor/cli` och `@capacitor/android`.
- [ ] `@capacitor-community/background-geolocation`: positionen i bakgrunden.
- [ ] `@capacitor/local-notifications`: aviseringen när jakten startar.
- [ ] `@capacitor-firebase/authentication`: inloggning med Google i appen.

**4. Nya filer i repot**
- [ ] `capacitor.config.json` med appens id, namn och `webDir`, och `server.url` om appen ska ladda sidan från GitHub Pages.
- [ ] Mappen `android/` (skapas med `npx cap add android`).
- [ ] `android/app/google-services.json` från Firebase-konsolen. Den är inte hemlig.
- [ ] `.gitignore`: `*.jks`, `*.keystore` och `key.properties`.
- [ ] Ett steg i CI som bygger appen (`./gradlew assembleDebug`).

**5. Behörigheter i `AndroidManifest.xml`** (kontrollera mot insticksprogrammets dokumentation)
- [ ] `ACCESS_FINE_LOCATION` och `ACCESS_COARSE_LOCATION`.
- [ ] `FOREGROUND_SERVICE` och `FOREGROUND_SERVICE_LOCATION` (Android 14 och senare), och tjänsten med `foregroundServiceType="location"`.
- [ ] `POST_NOTIFICATIONS` (Android 13 och senare), för aviseringen som visar att positionen delas.
- [ ] `ACCESS_BACKGROUND_LOCATION` bara om delningen ska kunna starta utan att appen öppnas. Den måste användaren ge
  i inställningarna ("Tillåt alltid"), och Google Play granskar den särskilt.

**6. Ändringar i koden (`src/`)**
- [ ] Känna av när koden körs i appen. Wake Lock behövs inte där.
- [ ] `gpsStart` och `gpsPos` tar positionen från insticksprogrammet i stället för från webbläsaren.
- [ ] `sendPos`: `onDisconnect().remove()` tas bort i appen, annars försvinner man från kartan när skärmen släcks.
- [ ] Vid behov skickar appen positionen själv till Firebase REST, med inloggningen förnyad varje timme.
- [ ] Inloggning med Google i telefonens eget system, som lämnas över till webbdelen med `signInWithCredential`.
- [ ] Android tillåter i regel inte att en förgrundstjänst startas när appen ligger i bakgrunden. Därför: en lokal avisering
  vid jaktens start, "Jakten har börjat. Tryck för att dela din position." Ett tryck öppnar appen och startar delningen,
  som sedan fortsätter med släckt skärm.
- [ ] En instruktion i appen för att undanta Jaktkartan från batterioptimering (se dontkillmyapp.com för respektive märke).

**7. Signering och Firebase**
- [ ] Skapa en signeringsnyckel. Spara en säkerhetskopia utanför repot: tappas den går appen inte att uppdatera,
  och alla måste avinstallera och installera om.
- [ ] Lägg in nyckelns SHA-1-fingeravtryck i Firebase-konsolen. Annars fungerar inte inloggningen med Google.
- [ ] Nyckeln och lösenorden som hemligheter i GitHub, om appen ska byggas i CI.
- [ ] Signerat release-bygge: `./gradlew assembleRelease` (APK) eller `bundleRelease` (Google Play).

**8. Hur laget får appen: välj en väg**
- [ ] **APK från GitHub Releases.** Enklast och gratis. Repot är publikt, så vem som helst kan ladda ner den, men den kräver
  inloggning i laget som i dag. Uppdateringar installeras för hand (med väg B under Uppdateringar gäller det bara skalet).
- [ ] **Firebase App Distribution.** Gratis. Laget bjuds in och får besked när en ny version finns.
- [ ] **Google Play, intern testning.** 25 USD en gång. Upp till 100 testare, och uppdateringar kommer automatiskt.
  Kräver en deklaration om position i bakgrunden om `ACCESS_BACKGROUND_LOCATION` används.
  Publicering för alla kräver för nya personliga konton först ett slutet test med 12 testare i 14 dagar.

**9. På varje telefon i laget**
- [ ] Installera appen. För en APK-fil: tillåt "Installera okända appar". Play Protect kan visa en varning.
- [ ] Tillåt plats (gärna exakt position) och aviseringar.
- [ ] Undanta Jaktkartan från batterioptimering, särskilt på Samsung och Xiaomi.
- [ ] En Android-version som Capacitor stöder.

**10. Prov innan laget använder appen**
- [ ] Skärmen släckt och telefonen i fickan i minst en timme: kommer positionen fram, och hur ofta?
- [ ] Byte till en annan app, och tillbaka.
- [ ] Dålig och ingen täckning: kommer positionen fram när nätet kommer tillbaka?
- [ ] Batteri: förbrukning per timme, jämfört med webbappen med tänd skärm.
- [ ] Minst två märken, helst en Samsung.
- [ ] Omstart av telefonen under jakten, och att delningen slutar när jakten slutar.

### iPhone (senare, om någon i laget behöver det)

**Det som behövs**
- [ ] Apple Developer Program (cirka 99 USD per år).
- [ ] En Mac med Xcode, eller molnbyggen (till exempel macOS i GitHub Actions). Certifikat och profiler som hemligheter i GitHub.

**I appen**
- [ ] `Info.plist`: `UIBackgroundModes` med `location`, och texterna `NSLocationWhenInUseUsageDescription` och
  `NSLocationAlwaysAndWhenInUseUsageDescription` på svenska, som förklarar att positionen bara delas under jakten.
- [ ] Delningen startas i appen, som på Android (en app på iPhone kan inte starta vanlig GPS från bakgrunden).
- [ ] **Logga in med Apple** krävs troligen i App Store när inloggning med Google finns. Det behöver också läggas till i Firebase.
- [ ] Offline: service workers fungerar bara i appens webbvy med App-Bound Domains (högst tio domäner).
  Cachen för kartrutor måste lösas på annat sätt, eller få finnas bara på webben.

**Hur laget får appen**
- [ ] **TestFlight.** Räcker för ett jaktlag. Kräver en kortare granskning, och varje bygge slutar fungera efter 90 dagar.
- [ ] **App Store.** Full granskning. Apple granskar position i bakgrunden noga, och en app som mest är en webbsida kan nekas.

**Prova**
- [ ] Samma prov som för Android (punkt 10), på minst en iPhone.

### Ordning för arbetet (Android)

1. Prototyp: Capacitor och insticksprogrammet, bara positionen till Firebase, en APK som provas en jaktdag med släckt skärm.
2. Bestäm hur positionen skickas (webbdelen eller Firebase REST), och ändra `onDisconnect`.
3. Inloggning med Google i appen.
4. Välj väg för uppdateringar och spridning.
5. Signering och bygge av appen i CI.
6. Provning på lagets telefoner, och sedan spridning till laget.

### Alternativ utan egen app

- **Meshtastic-radio med GPS:** radion sänder själv sin position med jämna mellanrum, utan telefon och utan täckning.
  Se avsnittet om Meshtastic ovan.
- **Tills vidare:** sparläget, mörkt läge och låg ljusstyrka på telefonen.

## Rapportera fällt vilt till Viltrapport (väntar)

Målet: när någon registrerar **Fällt vilt: kronhjort** i Jaktkartan skickas rapporten direkt till Viltrapport, och laget ser
hur mycket av tilldelningen som är kvar. Viltrapport ägs av **WeHunt** (WeHunt Nordic AB), inte av Jägareförbundet.
Rapporter i Viltrapport förs vidare till Viltdata. Slutrapporten för kronhjort görs alltid i länsstyrelsens Älgdata.

### Varför det inte görs nu

- Det finns inget öppet API för Viltrapport (inga utvecklarsidor eller villkor hittades). Utan API skulle appen behöva logga in
  med någons konto och läsa av sidor. Det bryter troligen mot villkoren, kräver att lösenord sparas och går sönder lätt. Gör inte så.
- Jaktkartan har ingen egen server. En API-nyckel får aldrig ligga i appen eller i repot (repot är publikt).

### Innan arbetet börjar

- [ ] **Fråga WeHunts support:**
  - Finns ett API för att rapportera fällt vilt, och för att läsa tilldelning och kvarvarande kvot för ett kronhjortsskötselområde?
  - Hur loggar man in? OAuth för varje jägare, eller en API-nyckel för laget eller skötselområdet?
  - Tillåter API:et anrop från en webbapp (CORS) från `https://marc-soder.github.io`?
  - Finns en testmiljö?
  - Vilka fält är obligatoriska? Till exempel art, kategori (hjort, hind, kalv), kön, ålder, vikt, datum och tid,
    plats (koordinat, i SWEREF 99 TM eller WGS 84), jaktområde eller skötselområde, och skytt.
  - Vilka villkor gäller, och krävs WeHunt Pro?
- [ ] **Kontrollera med skötselområdet och länsstyrelsen** att ert område rapporterar kronhjort i Viltrapport.
  Ett jaktområde får bara använda **ett** rapporteringssystem per jaktår (det som det första djuret rapporterades i),
  annars blir djur dubbelregistrerade. Rapporterar laget via Jaktkartan får ingen rapportera samma djur för hand.
- [ ] Spara API-dokumentationen utanför repot om den inte är offentlig, och lägg aldrig in nycklar eller testkonton i repot.

### Två sätt att bygga det, beroende på API:et

**A. Inloggning för varje jägare (OAuth), utan server.** Bäst om API:et stöder det.
- [ ] Varje jägare kopplar sitt Viltrapport-konto en gång under **Mitt konto** (OAuth med PKCE, inloggningen sker hos WeHunt).
- [ ] Token sparas bara på enheten (som Mina dokument), aldrig i Firebase. Rapporten skickas i jägarens eget namn direkt från telefonen.
- [ ] Kräver att API:et tillåter anrop från Jaktkartans adress (CORS). Ingen kostnad.

**B. En gemensam API-nyckel för laget eller skötselområdet, med en liten server.**
- [ ] Nyckeln läggs som hemlighet i en Firebase-funktion (Cloud Functions). Appen anropar funktionen, funktionen anropar Viltrapport.
- [ ] Funktionen kontrollerar att den som anropar är inloggad och medlem i laget (och gäst i jakten), och att rapporten gäller en pågående jakt.
- [ ] Kräver Firebase betalplan (Blaze) med betalkort kopplat. Kostnaden för den här mängden anrop är troligen noll eller några kronor i månaden.
- [ ] Funktionen och nyckeln ligger utanför den publika koden, eller så läser koden nyckeln från Firebase hemligheter (aldrig från repot).

### Det som behöver byggas i appen

- [ ] **Formuläret för fällt vilt** (`openObsForm` i `src/cloud.js`) får de fält Viltrapport kräver som saknas i dag.
  I dag finns art, antal, kön, ålder, skytt, plats och tid. Troligen behövs kategori enligt tilldelningen (hjort, hind, kalv),
  och kanske vikt och jaktområde.
- [ ] **Skicka till Viltrapport:** efter registreringen visar appen en sammanfattning och knappen **Skicka till Viltrapport**.
  Ett avsiktligt tryck, så att en felregistrering inte skickas av misstag.
- [ ] **Kvittens:** observationen får en markering att den är rapporterad, till exempel `huntObs/<jakt>/<id>/vr = {id, t, by}`,
  så att samma djur inte rapporteras två gånger och laget ser vad som är rapporterat. Regeländring i `src/rules.js`
  och regeltester i `tests/test2.js`. Kvittensen behöver också följa med till arkivet (`obsArchive`) när jakten avslutas.
- [ ] **Utan täckning:** rapporten läggs i kö på enheten och skickas när nätet kommer tillbaka. Appen visar tydligt
  "Väntar på täckning" tills den är mottagen.
- [ ] **Fel:** visa felet från Viltrapport tydligt och låt rapporten ligga kvar så att den kan skickas igen.
- [ ] **Kvarvarande tilldelning:** om API:et kan visa den, hämta den och visa den i jaktlagets flik Jakt
  (till exempel "Kvar: hjort 1, hind 2, kalv 3"). Varna när någon registrerar ett djur i en kategori som är slut.
- [ ] **Tester:** låtsassvar för Viltrapport i `tests/offline.py` (testerna ska gå utan nätverk): mottagen rapport, fel, ingen täckning,
  dubbelrapport som stoppas, och att ingen nyckel finns i `index.html`.

### Utan API (enklare, går att bygga när som helst)

- [x] Knappen **Öppna Viltrapport** under Vilt, i jaktkortets lista över fällt vilt och i rutan för ett fällt vilt på kartan.
  Den öppnar Viltrapport i webbläsaren, som håller inloggningen och kan spara lösenordet. Jaktkartan sparar inga
  inloggningsuppgifter (appen kan inte logga in på en annan webbplats åt användaren utan att hantera lösenordet själv).
- [ ] Knappen kopierar också uppgifterna om det fällda viltet (art, kön, ålder, datum, plats, skytt),
  så att man klistrar in i stället för att skriva av. Ingen nyckel, inget avtal.
- [ ] Jaktledaren kan föra in tilldelningen och vad som är kvar enligt Viltrapport. Appen räknar ned när laget registrerar
  fällt vilt, men vet inte vad andra jaktlag i skötselområdet har skjutit. Stäm av mot Viltrapport före varje jakt.

### Andra vägar som undersökts

- **Direkt till länsstyrelsen (Älgdata, Kronhjortsdata):** inget API för rapportering hittades, och inloggningen sker med BankID,
  som Jaktkartan inte kan använda åt någon. Rapporter i Viltdata och Jaktrapport förs automatiskt över till Älgdata.
  Fråga Älgdata (algdata.se) om ett API finns eller planeras. Byte av rapporteringssystem bestäms av skötselområdet,
  inför ett nytt jaktår.

## Dataskydd (GDPR) inför försäljning (beslutat, ej byggt)

Granskning 2026-12-13 av hur appen hanterar personuppgifter. Den fullständiga rapporten ligger i ägarens projekt, inte i repot.
Ägaren beslutade 2026-12-14:

- **Personuppgiftsansvarig är företaget** som säljer Jaktkartan, för konton, positioner, chatt och lagens data.
  Firebase/Google är biträde. Det behövs integritetspolicy och användarvillkor, men inga personuppgiftsbiträdesavtal med jaktlagen.
- **Radering av konto:** allt om personen raderas, men namnet i lagets historik (`huntLog`, `kills`) byts mot
  "Raderad användare", så att statistiken finns kvar.
- **Lagringstider:** fällt vilt, jaktlogg och observationer (`kills`, `huntLog`, `obsArchive`) i 5 jaktsäsonger.
  Bilder tills nålen tas bort. Konton som inte använts på 24 månader raderas.
- **Egen hundpejl (2026-12-16, ägarens svar på Q11 och Q19):** pejlpaketen raderas när jakten avslutas, efter
  övertiden. Hundens spår sparas preliminärt i ett år som en egen krypterad post, och hundföraren kan radera det.
  Juristen granskar lagringstiden, registerförteckningen, integritetspolicyn och konsekvensbedömningen (DPIA).
- **Minimering (2026-12-14):** värmekartan (`obsArchive`) behåller exakta positioner. Telefonnumret sparas bara på enheten
  och delas per jakt om användaren valt det. Betalningen sparar bara `billing/<uid>/until`; kortuppgifter ligger hos Stripe.

Det som återstår, i ordning:

1. Godkänn Firebase/Google Clouds databehandlingsvillkor i Firebase-konsolen.
2. Integritetspolicy och användarvillkor på svenska, länkade från inloggning, Mitt konto och butikssidan. Låt en jurist granska.
3. *Byggt (`src/erase.js`):* "Radera mitt konto" i Mitt konto för alla, även Google-inloggade. Spärrat för appens ägare
   och för den som äger ett lag (lämnas över med "Gör … till ägare" under Medlemmar, beslut 2026-12-14). Kvar:
   - En webbsida för begäran om radering (krav i Google Play).
   - Gästers namn i `huntLog` byts inte: gästen läser inte jaktloggen, och gästposten har gått ut när loggen skrivs.
     Görs av servern (punkt 4), eller när gästkontot städas.
   - Skytt i `kills` byts bara när texten är exakt medlemmens namn i laget (skytten är fritext).
   - `trials/$uid/start` och `billing/$uid` finns kvar efter radering (start går inte att ta bort enligt reglerna,
     billing för bokföringen). Ett nytt konto med samma Google-konto får ett nytt uid och därmed en ny provperiod.
4. Rensning på servern (Cloud Functions, Blaze): `endHunt` och SOS-rensningen körs i dag bara i en jaktledares app, så
   jaktdata blir kvar om ingen jaktledare öppnar appen. Lägg också till rensning enligt lagringstiderna ovan.
5. Kort text om automatisk positionsdelning vid "Jag deltar" och innan appen ber om plats.
6. Typsnitten från egen domän i stället för Google Fonts. (Klart: "Logga ut och rensa enheten", och telefonnumret
   sparas bara på enheten i `jk.phone.<uid>`, inte längre i `profiles`.)
7. Export av egna molnuppgifter (rätt till dataportabilitet).
8. Konsekvensbedömning (DPIA) för positionsdelningen, registerförteckning och incidentrutin (72 timmar till IMY).
