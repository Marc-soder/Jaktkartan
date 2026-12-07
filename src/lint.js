/* ESLint för sidans skript. Anropas av `python3 src/build.py --check` (npm run check).

   Sidans skript är ett enda skript i src/src.html där filerna i build.py:s INJECT läggs in vid INJECT-markeringen,
   så de delar namnrymd. Därför lintas allt som ett skript, och varje fel visas med rätt fil och rad.
   Indata (stdin, JSON): [{file, line, code}, ...] i den ordning de sätts ihop; line = första radens nummer i filen.
   Dessutom lintas src/sw.js (service worker) och src/rules.js (Node) var för sig. */
const { ESLint } = require('eslint');
const globals = require('globals');
const fs = require('fs'), path = require('path');

const RULES = {
  'no-undef': 'error',
  'no-unused-vars': ['error', {vars: 'all', args: 'none', caughtErrors: 'none', ignoreRestSiblings: true}],
};
// Bibliotek som laddas av sidan: Leaflet inbyggt, Firebase och pdf.js vid behov, Capacitor i appen
const PAGE_GLOBALS = {L: 'readonly', firebase: 'readonly', pdfjsLib: 'readonly', Capacitor: 'readonly'};

function config(globalsObj, sourceType){
  return {overrideConfigFile: true, overrideConfig: [{
    languageOptions: {ecmaVersion: 2023, sourceType, globals: globalsObj},
    linterOptions: {reportUnusedDisableDirectives: 'error'},
    rules: RULES,
  }]};
}

async function main(){
  const segs = JSON.parse(fs.readFileSync(0, 'utf8'));
  // Sätt ihop och kom ihåg var varje del börjar, för att kunna peka ut fil och rad
  let code = '', at = 1; const map = [];
  for(const s of segs){ map.push({file: s.file, from: at, line: s.line}); code += s.code + '\n'; at += s.code.split('\n').length; }
  const where = n => { let m = map[0]; for(const x of map) if(x.from <= n) m = x; return `${m.file}:${n - m.from + m.line}`; };
  const out = [];
  const page = await new ESLint(config({...globals.browser, ...PAGE_GLOBALS}, 'script')).lintText(code);
  for(const r of page) for(const m of r.messages) out.push(`${m.line ? where(m.line) : 'src.html'}:${m.column || 0}  ${m.message}  (${m.ruleId || 'parse'})`);
  const src = path.join(__dirname);
  const sw = await new ESLint(config({...globals.serviceworker}, 'script')).lintText(fs.readFileSync(path.join(src, 'sw.js'), 'utf8'));
  for(const r of sw) for(const m of r.messages) out.push(`src/sw.js:${m.line}:${m.column}  ${m.message}  (${m.ruleId || 'parse'})`);
  const rules = await new ESLint(config({...globals.node}, 'commonjs')).lintText(fs.readFileSync(path.join(src, 'rules.js'), 'utf8'));
  for(const r of rules) for(const m of r.messages) out.push(`src/rules.js:${m.line}:${m.column}  ${m.message}  (${m.ruleId || 'parse'})`);
  if(out.length){ console.log(out.join('\n')); console.log(`ESLint: ${out.length} fel.`); process.exit(1); }
  console.log('ESLint: inga fel.');
}
main().catch(e => { console.error(e); process.exit(2); });
