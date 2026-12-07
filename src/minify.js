/* Minifierar sidans skript i bygget (anropas av src/build.py). Läser koden på stdin och skriver den minifierade på stdout.
   Allt ligger i en funktion (IIFE), så även namnen inuti kortas. inline_script: "</script" i strängar skrivs som "<\/script". */
const { minify } = require('terser');
const fs = require('fs');
minify(fs.readFileSync(0, 'utf8'), {ecma: 2020, compress: {passes: 1}, mangle: true, format: {comments: false, inline_script: true}})
  .then(r => process.stdout.write(r.code))
  .catch(e => { console.error(e); process.exit(1); });
