# Kod från andra

Hayabusa Huntings egen kod ligger i `src/` (utom `src/vendor/`) och i `android/app/src/main/`. Följande färdiga bibliotek
och verktyg kommer från andra och används enligt sina licenser. Licenstexterna ligger i `licenses/` (byggs av
`npm run build`), i `pdfjs/` och i respektive paket i `node_modules/`.

## Följer med webbsidan

| Del | Var | Licens | Licenstext |
|---|---|---|---|
| Leaflet 1.9.4 (kartan), © Volodymyr Agafonkin, © CloudMade | inbyggd i `index.html` | BSD-2-Clause | `licenses/leaflet.txt` |
| Firebase JS SDK (compat), © Google LLC | `firebase/<version>/` (från `src/vendor/firebase/`) | Apache-2.0 | `licenses/apache-2.0.txt` |
| pdf.js, © Mozilla | `pdfjs/` | Apache-2.0 med flera | `pdfjs/LICENSE`, `pdfjs/wasm/LICENSE_*`, `pdfjs/standard_fonts/LICENSE_*` |

## Kod från personer, med tillstånd

| Del | Var | Villkor |
|---|---|---|
| Jaktsimulatorns modell (terräng, radio, rörelse och LoRa-protokollet), från Ulfs "Hayabusa jaktsimulator" version 17 december 2026 kl. 22.22 | `simE` i `src/sim.js` | Används och ändras med Ulfs skriftliga tillstånd (december 2026) |

## Följer med Android-appen

Hämtas med `npm ci` och byggs in av CI. Licenserna ligger i paketen i `node_modules/`.

| Del | Licens |
|---|---|
| Capacitor (`@capacitor/core`, `android`, `filesystem`, `local-notifications`, `share`), © Drifty Co. | MIT |
| `@capacitor-community/background-geolocation`, `@capacitor-community/bluetooth-le` | MIT |
| `@capacitor-firebase/authentication` | Apache-2.0 |
| Gradle-wrappern (`android/gradlew`, `android/gradle/wrapper/`) och Capacitors projektmall i `android/` | Apache-2.0 respektive MIT |

## Bara verktyg (följer inte med)

ESLint, terser, Playwright och targaryen används för bygge och tester.

## Protokoll och formler

- Jaktsimulatorn hämtar marktyp från OpenStreetMap via Overpass (© OpenStreetMap-bidragsgivare, ODbL). Data visas bara i
  ägarens simulator och sparas inte.

- Meshtastic: `src/meshradio.js` talar Meshtastics Bluetooth-protokoll (fältnummer och UUID:er från
  github.com/meshtastic/protobufs). Ingen kod från Meshtastic är inkopierad; protobuf-kodningen är egen.
- Soltider (`sunTimes` i `src/vilt.js`) och SWEREF 99 (`toSweref99TM` i `src/src.html`) är egna implementationer av
  allmänt publicerade formler (soluppgångsekvationen, Lantmäteriets Gauss–Krüger-formler).
