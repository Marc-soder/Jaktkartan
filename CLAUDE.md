# Instruktioner för Claude

Hayabusa Hunting (tidigare Jaktkartan) är en webbapp för jaktlag. Sidan publiceras med GitHub Pages från `main`, och delad data ligger i Firebase.
Svara ägaren på svenska.

## Nya sessioner
- Varje session börjar utan minne av tidigare chattar. Det som följer med är det som finns i repot på `main`:
  den här filen (läses in automatiskt), `ARKITEKTUR.md` och `TODO.md`.
- Innan du ändrar kod: läs `ARKITEKTUR.md`. Fortsätter du något påbörjat: läs bara det avsnittet i `TODO.md`
  (grep efter rubriken). Fråga inte ägaren om sådant som står i filerna.
- Beslut som framtida sessioner behöver skrivs in i samma PR, inte bara i chatten: arbetssätt och regler i `CLAUDE.md`,
  kodstruktur i `ARKITEKTUR.md`, ej klart arbete och nästa steg i `TODO.md`.
- Skriv sökvägarna inom backticks, inte som @-import, eftersom en import laddas i varje session.

## Ägaren jobbar från telefonen
- Korta svar i punktform, inga mellanrapporter.
- Fråga bara när ett beslut krävs: en fråga i taget, med ja/nej eller numrerade alternativ.
- Små PR:er med kort beskrivning: vad, varför, hur testat.
- Är nästa uppgift orelaterad till den förra: påminn i en rad om att en ny session eller /clear blir billigare.

## Spara tokens
- Läs eller sök aldrig i byggda filer och tredjepartskod: `index.html` (minifierad, 700+ KB), `database.rules.json`,
  `package-lock.json`, `pdfjs/`, `firebase/`, `src/vendor/`, `android/`. Ändra i `src/` och läs där.
  `.claude/settings.json` nekar läsning av de största; `npm run build` skriver dem ändå.
- Sök med `grep -rn <mönster> src tests`, aldrig `grep -r .`. Kör `git diff -- src tests '*.md'` eller `git diff --stat`,
  aldrig `git diff` utan sökväg.
- Under arbetet: kör bara den testsvit som berör ändringen (tabellen i `ARKITEKTUR.md`) och visa bara slutet, t.ex.
  `npm run test:cloud 2>&1 | tail -n 40`. Slutraden säger ALLA OK, N FEL eller X PASS, Y FAIL. Före push: hela `npm test`.
- Uppdatera `ARKITEKTUR.md` i samma PR när moduler, INJECT-ordningen, Firebase-sökvägar eller lagringsnamn ändras.

## Arbetssätt med PR
- **Öppna en PR automatiskt** när en ändring är klar och alla tester går igenom. Fråga inte först.
- Är PR:en från samma gren fortfarande öppen: **lägg till nya ändringar på samma gren**, så uppdateras den öppna PR:en.
- Är den mergad: börja nästa ändring från senaste `main`, i en ny PR.
- **Merga aldrig själv.** Ägaren mergar när CI är grönt.
- Bevaka PR:en efter att den öppnats, och rätta själv om CI blir rött.

## Innan en ändring pushas
1. Ändra i `src/`, inte i `index.html` eller `database.rules.json` direkt.
2. `npm run build` bygger om `index.html` och `database.rules.json`. Båda ska committas. Committa även övriga filer
   som bygget ändrar i roten (`git status --short`, se `ARKITEKTUR.md`).
3. `npm run check` och `npm test` ska gå igenom. Lägg till tester för nya funktioner.
   Se README för hur testerna körs. I en molnsession: sätt `CHROME_PATH` till den förinstallerade Chromium
   (`export CHROME_PATH=/opt/pw-browsers/chromium`).
4. Testerna ska gå utan nätverk. Nya externa tjänster behöver ett låtsassvar i testerna (se `tests/offline.py`).
5. I testerna: vänta på resultatet med `waitFor(villkor, ms)`, inte med en fast väntetid efter ett klick eller en skrivning.
   CI och molnsessioner är långsamma, och fasta väntetider gör att test faller ibland.

## Säkerhetsregler för Firebase
- Reglerna skrivs i `src/rules.js`. Lägg till regeltester i `tests/test8.js` (reglerna direkt) när de ändras, och i `tests/test2.js` när appen påverkas.
- Firebase uppdateras **inte** automatiskt. När `database.rules.json` ändras: säg tydligt till ägaren att reglerna
  måste klistras in i Firebase-konsolen (Realtime Database → Regler → Publicera), och om det ska ske före eller efter merge.
  Tumregel: före merge om reglerna bara tillåter mer (nya sökvägar), efter merge om de stramar åt något som appen på `main` gör.
- Delad data under en jakt (positioner, spår, observationer) ligger per jakt och får bara gå att läsa och skriva medan jakten pågår.
  Undantag: jaktens nyckel (`huntKey`) finns från planering till sluttid, så att halsbanden kan få den före start (D57).

## Repot är publikt
- Lägg aldrig in personliga uppgifter: e-postadresser, riktiga koordinater för jaktmarker, pass eller torn,
  fastighetsbeteckningar, inloggningsuppgifter eller nycklar. Firebase-konfigurationen i `src/cloud.js` är inte hemlig.
- Exempeldata och testdata ska ligga på påhittade platser (exempelnålarna ligger i Tiveden).
- Skärmdumpar och kartdata som ägaren delar i chatten används bara i chatten, aldrig i repot.
