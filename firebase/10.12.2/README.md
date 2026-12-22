# Firebase JS SDK 10.12.2 (compat)

Filerna kommer oförändrade från npm-paketet `firebase@10.12.2` (samma byggen som Googles CDN, `app-compat-cdn`).
De ligger här i stället för att laddas från www.gstatic.com, så att sidan bara kör skript från sin egen domän.
`src/build.py` kopierar dem till `firebase/10.12.2/`.

Licens: Apache-2.0, © Google LLC. https://github.com/firebase/firebase-js-sdk/blob/main/LICENSE

Uppdatera: `npm pack firebase@<version>`, kopiera `firebase-{app,auth,database,app-check}-compat.js` hit och ändra `FB_VER` i `src/cloud.js`.
