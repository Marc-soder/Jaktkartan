// Säkerhetsreglerna (src/rules.js) prövade direkt med targaryen, utan webbläsare. Varje del har sin egen testdata.
// Reglerna prövas också genom appen i tests/test2.js (låtsas-Firebase med samma regler).
const targaryen = require('targaryen');
const rules = require('../src/rules.js');
const fails = []; let passes = 0;
const check = (c, msg) => { if(c) passes++; else fails.push(msg); console.log((c ? 'PASS ' : 'FAIL ') + msg); };
const tok = uid => ({uid, token:{firebase:{sign_in_provider:String(uid).startsWith('anon-') ? 'anonymous' : 'google.com'}}});
// Krypterade positioner och spårpunkter: e = iv och chiffertext (base64), k = jaktnyckelns id
const ENC = 'A'.repeat(60), KID = '0123456789abcdef';
const EP = t => ({e:ENC, k:KID, t});
{
  const t0 = Date.now();
  const base = {owner:'o', creators:{c1:true}, groups:{g:{meta:{name:'L', owner:'o'}, members:{o:{role:'admin', name:'O'}, a2:{role:'admin', name:'A2'}, e:{role:'editor', name:'E'}, v:{role:'viewer', name:'V'}},
    areas:{ar:{name:'A'}}, pins:{ar:{p:{lat:1, lng:2, typeId:'t'}}}, hunts:{h:{name:'J', expires:t0 + 1000, code:'HUNTCODE', areas:{ar:true}}, h2:{name:'J2', starts:t0 + 500, expires:t0 + 1000, code:'HUNTCOD2'}}, guests:{gu:{hid:'h', code:'HUNTCODE', name:'G', expires:t0 + 1000}},
      huntRsvp:{h:{e:{name:'E', t:1}, v:{name:'V', t:1}}, h2:{e:{name:'E', t:1}, v:{name:'V', t:1}}},
      huntPos:{h:{e:EP(1)}, h2:{}}, huntTrail:{h:{e:{k1:EP(1)}}}, huntObs:{h:{o1:{sp:'Rådjur', n:1, lat:1, lng:1, t:1, by:'e'}}}, obsArchive:{a1:{sp:'Älg', n:2, lat:1, lng:1, t:1, hid:'h'}}, huntMsg:{h:{m0:{from:'e', name:'E', t:1, iv:'x', ct:'y', spk:'z', keys:{a:'b'}, all:true}}}, huntPlan:{h:{stands:{p:{uid:'e', who:'E'}, p2:{uid:'gu', who:'G'}}, drives:{d1:{name:'S', ring:'1,1;1,2;2,2', pass:{p3:{uid:'e', who:'E'}}}}}}}},
    invites:{INVITECODE1:{gid:'g', role:'editor', expires:t0 + 1000}, OLDINVITE01:{gid:'g', role:'editor', expires:t0 - 1}, ONCECODE01:{gid:'g', role:'editor', expires:t0 + 1000, once:true},
      USEDCODE01:{gid:'g', role:'editor', expires:t0 + 1000, once:true, usedBy:'q'}, APPRCODE1:{gid:'g', role:'viewer', expires:t0 + 1000, approve:true}, APPRONCE01:{gid:'g', role:'viewer', expires:t0 + 1000, approve:true, once:true}}, huntCodes:{HUNTCODE:{gid:'g', hid:'h', expires:t0 + 1000}}};
  base.groups.g.requests = {rq:{name:'R', role:'viewer', code:'APPRCODE1', t:1}}; base.groups.g.inviteList = {INVITECODE1:{role:'editor', expires:t0 + 1000, t:1}};
  const D = (uid, now) => { const d = targaryen.database(rules, base, now || t0).as(uid ? tok(uid) : null);
    return {read: p => d.read(p, now || t0), write: (p, v) => d.write(p, v, undefined, now || t0), update: (p, v) => d.update(p, v, now || t0)}; };
  const m = (role, extra) => Object.assign({role, name:'N'}, extra || {});
  // Telefonnummer per jakt och profil
  const baseP = {owner:'o', profiles:{e:{phone:'070-123 45 67', share:true}}, groups:{g:{meta:{name:'L', owner:'o'}, members:{o:{role:'admin', name:'O'}, a2:{role:'admin', name:'A2'}, l:{role:'leader', name:'L'}, e:{role:'editor', name:'E'}, v:{role:'viewer', name:'V'}, n:{role:'editor', name:'N'}},
    hunts:{h:{name:'J', expires:t0 + 1000, code:'HUNTCODE'}, h2:{name:'J2', starts:t0 + 500, expires:t0 + 1000, code:'HUNTCOD2'}},
    guests:{gu:{hid:'h', code:'HUNTCODE', name:'G', expires:t0 + 1000}},
    huntRsvp:{h:{e:{name:'E', t:1}, v:{name:'V', t:1, no:true}}, h2:{e:{name:'E', t:1}}},
    huntPhone:{h:{e:{name:'E', phone:'070-123 45 67', t:1}}, h2:{e:{name:'E', phone:'070-123 45 67', t:1}}},
    huntPlan:{h:{stands:{p:{uid:'n', who:'N'}, q:{uid:'e', who:'E'}}}}}}};
  const DP = (uid, now) => { const d = targaryen.database(rules, baseP, now || t0).as(uid ? tok(uid) : null);
    return {read: p => d.read(p, now || t0).allowed, write: (p, v) => d.write(p, v, undefined, now || t0).allowed}; };
  const PH = (phone, extra) => Object.assign({name:'N', phone:phone || '+46 70 123 45 67', t:1}, extra || {});
  // Inbjudna till en jakt
  const baseI = {owner:'o', groups:{g:{meta:{name:'L', owner:'o'}, members:{o:{role:'admin', name:'O'}, l:{role:'leader', name:'L'}, e:{role:'editor', name:'E'}, v:{role:'viewer', name:'V'}},
    hunts:{h:{name:'J', expires:t0 + 1000, code:'HUNTCODE'}, hs:{name:'S', expires:t0 + 1000, code:'HUNTCODS', invited:{e:true, l:true}}},
    guests:{gu:{hid:'hs', code:'HUNTCODS', name:'G', expires:t0 + 1000}},
    huntRsvp:{hs:{v:{name:'V', t:1}}}}}};
  const DI = uid => { const d = targaryen.database(rules, baseI, t0).as(uid ? tok(uid) : null); return {write: (p, v) => d.write(p, v, undefined, t0).allowed}; };
  const RI = {name:'N', t:1}, PI = EP(1);
  check(DI('v').write('/groups/g/huntRsvp/h/v', RI) && DI('e').write('/groups/g/huntRsvp/h/e', RI), 'regel: inbjudna: utan lista är hela laget inbjudet, som förut');
  check(DI('e').write('/groups/g/huntRsvp/hs/e', RI) && !DI('v').write('/groups/g/huntRsvp/hs/v', RI) && !DI('o').write('/groups/g/huntRsvp/hs/o', RI), 'regel: inbjudna: bara utvalda medlemmar kan svara Jag deltar');
  check(DI('v').write('/groups/g/huntRsvp/hs/v', null) && DI('l').write('/groups/g/huntRsvp/hs/v', null) && !DI('e').write('/groups/g/huntRsvp/hs/v', null), 'regel: inbjudna: man kan ta bort sitt svar, jaktledaren kan ta bort andras');
  check(DI('e').write('/groups/g/huntPos/hs/e', PI) && !DI('v').write('/groups/g/huntPos/hs/v', PI) && DI('gu').write('/groups/g/huntPos/hs/gu', PI) && DI('v').write('/groups/g/huntPos/h/v', PI), 'regel: inbjudna: bara inbjudna medlemmar och jaktens gäster delar position');
  { const TI = {k1:EP(t0), last:{k:'k1', t:t0}}, dI = u => targaryen.database(rules, baseI, t0).as(tok(u));
    check(dI('e').update('/groups/g/huntTrail/hs/e', TI, t0).allowed && !dI('v').update('/groups/g/huntTrail/hs/v', TI, t0).allowed, 'regel: inbjudna: samma för spåret');
    check(!dI('v').read('/groups/g/huntPos/hs', t0).allowed && !dI('v').read('/groups/g/huntMsg/hs', t0).allowed, 'regel: inbjudna: den som inte är inbjuden läser inte jaktens positioner eller meddelanden, även med ett svar'); }
  check(DI('l').write('/groups/g/hunts/h2', {name:'N', expires:t0 + 1000, code:'HUNTCOD3', invited:{e:true}}) && !DI('l').write('/groups/g/hunts/h2', {name:'N', expires:t0 + 1000, code:'HUNTCOD3', invited:{e:'ja'}}), 'regel: inbjudna: listan sparas med jakten, bara som true');
  check(DP('e').write('/groups/g/huntPhone/h/e', PH()) && DP('gu').write('/groups/g/huntPhone/h/gu', PH('0701234567')), 'regel: telefon: deltagare och jaktens gäst kan dela sitt nummer');
  check(!DP('e').write('/groups/g/huntPhone/h/v', PH()) && !DP('x').write('/groups/g/huntPhone/h/x', PH()) && !DP('gu').write('/groups/g/huntPhone/h2/gu', PH()), 'regel: telefon: bara sitt eget, bara med åtkomst till jakten');
  check(!DP('e').write('/groups/g/huntPhone/h/e', PH('ring mig')) && !DP('e').write('/groups/g/huntPhone/h/e', PH('<script>')) && !DP('e').write('/groups/g/huntPhone/h/e', PH('12')) && !DP('e').write('/groups/g/huntPhone/h/e', PH(undefined, {x:1})), 'regel: telefon: bara giltiga nummer, inga extra fält');
  check(DP('e').read('/groups/g/huntPhone/h') && DP('gu').read('/groups/g/huntPhone/h') && DP('l').read('/groups/g/huntPhone/h') && DP('o').read('/groups/g/huntPhone/h'), 'regel: telefon: deltagare, gäst och jaktledare ser numren under jakten');
  check(!DP('v').read('/groups/g/huntPhone/h') && !DP('n').read('/groups/g/huntPhone/h') && !DP('x').read('/groups/g/huntPhone/h'), 'regel: telefon: den som avböjt, inte svarat eller är utomstående ser inget');
  check(!DP('e').read('/groups/g/huntPhone/h2') && DP('e', t0 + 600).read('/groups/g/huntPhone/h2') && !DP('e', t0 + 2000).read('/groups/g/huntPhone/h'), 'regel: telefon: bara medan jakten pågår');
  check(DP('e').write('/groups/g/huntPhone/h2/e', PH()) && !DP('e', t0 + 2000).write('/groups/g/huntPhone/h/e', PH()) && DP('e', t0 + 2000).write('/groups/g/huntPhone/h/e', null), 'regel: telefon: kan läggas in före jakten, inte efter, men alltid tas bort');
  // Jaktens deltagare: bara de som svarat Jag deltar, jaktens gäster och jaktledare läser jaktens delade data
  const HK = ['huntPos', 'huntTrail', 'huntCheck', 'huntMsg'];
  check(HK.every(k => DP('e').read(`/groups/g/${k}/h`) && DP('gu').read(`/groups/g/${k}/h`) && DP('l').read(`/groups/g/${k}/h`) && DP('o').read(`/groups/g/${k}/h`)), 'regel: deltagare: positioner, spår, incheckningar och meddelanden läses av deltagare, gäst och jaktledare');
  check(HK.every(k => !DP('v').read(`/groups/g/${k}/h`) && !DP('n').read(`/groups/g/${k}/h`) && !DP('x').read(`/groups/g/${k}/h`)), 'regel: deltagare: den som avböjt, inte svarat eller är utomstående läser inget av det');
  const MSN = u => ({from:u, name:'N', t:t0, iv:'x', ct:'y', spk:'z', keys:{a:'b'}, all:true});
  check(DP('e').write('/groups/g/huntMsg/h/m1', MSN('e')) && DP('gu').write('/groups/g/huntMsg/h/m1', MSN('gu')) && !DP('n').write('/groups/g/huntMsg/h/m1', MSN('n')) && !DP('v').write('/groups/g/huntMsg/h/m1', MSN('v')), 'regel: deltagare: bara deltagare skickar meddelanden');
  check(DP('e').write('/groups/g/huntCheck/h/e', {pid:'q', in:true, t:t0, name:'E'}) && !DP('n').write('/groups/g/huntCheck/h/n', {pid:'p', in:true, t:t0, name:'N'}), 'regel: deltagare: den som inte svarat kan inte checka in, inte ens på sitt pass');
  check(DP('o').write('/groups/g/huntPhone/h', null) && !DP('e').write('/groups/g/huntPhone/h', null), 'regel: telefon: jaktledare och admin kan radera jaktens nummer');
  check(DP('e').read('/profiles/e') && DP('e').write('/profiles/e', null) && !DP('o').read('/profiles/e') && !DP('o').write('/profiles/e', null) && !DP('e').write('/profiles/e', {phone:'070-123 45 67', share:true}) && !DP('e').write('/profiles/e/share', false) && !DP('n').write('/profiles/n', {phone:'070-123 45 67'}), 'regel: profil: bara man själv läser och raderar sitt gamla nummer, och inget nytt kan sparas i molnet');
  check(!D(null).read('/groups/g/pins').allowed && !D('x').read('/groups/g/pins').allowed && !D('x').read('/groups/g/meta').allowed, 'regel: utloggad och utomstående kan inte läsa laget');
  check(!D('x').read('/invites').allowed && !D('x').read('/groups').allowed && !D('x').read('/huntCodes').allowed, 'regel: ingen kan lista inbjudningar, jaktkoder eller alla lag');
  check(D('x').write('/groups/g/members/x', m('editor', {code:'INVITECODE1'})).allowed, 'regel: gå med via giltig inbjudan tillåts');
  check(!D('x').write('/groups/g/members/x', m('admin', {code:'INVITECODE1'})).allowed, 'regel: inbjudan ger inte högre roll än den anger');
  check(D('x').update('/', {'groups/g/members/x':m('editor', {code:'ONCECODE01'}), 'invites/ONCECODE01/usedBy':'x'}).allowed, 'regel: engångskod: gå med och markera koden som använd');
  check(!D('x').write('/groups/g/members/x', m('editor', {code:'ONCECODE01'})).allowed, 'regel: engångskod: nekas utan att koden markeras som använd');
  check(!D('x').update('/', {'groups/g/members/x':m('editor', {code:'USEDCODE01'}), 'invites/USEDCODE01/usedBy':'x'}).allowed, 'regel: engångskod: en använd kod nekas');
  check(!D('x').write('/invites/ONCECODE01/usedBy', 'x').allowed, 'regel: engångskod: kan inte förbrukas utan att man går med');
  check(!D('x').update('/', {'groups/g/members/x':m('editor', {code:'ONCECODE01'}), 'invites/ONCECODE01/usedBy':'y'}).allowed, 'regel: engångskod: kan inte markeras som använd av någon annan');
  check(!D('x').update('/', {'groups/g/members/x':m('editor', {code:'INVITECODE1'}), 'invites/ONCECODE01/usedBy':'x'}).allowed, 'regel: engångskod: kan inte förbrukas med en annan kod');
  check(!D('x').write('/groups/g/members/x', m('viewer', {code:'APPRCODE1'})).allowed, 'regel: godkännande: kan inte gå med direkt');
  check(D('x').write('/groups/g/requests/x', {name:'X', role:'viewer', code:'APPRCODE1', t:1}).allowed, 'regel: godkännande: förfrågan tillåts');
  check(!D('x').write('/groups/g/requests/x', {name:'X', role:'leader', code:'APPRCODE1', t:1}).allowed, 'regel: godkännande: förfrågan kan inte begära högre roll');
  check(!D('x').write('/groups/g/requests/x', {name:'X', role:'editor', code:'INVITECODE1', t:1}).allowed, 'regel: godkännande: förfrågan kräver en kod med godkännande');
  check(!D('x').write('/groups/g/requests/y', {name:'X', role:'viewer', code:'APPRCODE1', t:1}).allowed, 'regel: godkännande: bara för sig själv');
  check(!D('x').write('/groups/g/requests/x', {name:'X', role:'viewer', code:'APPRCODE1', t:1, extra:1}).allowed, 'regel: godkännande: inga extra fält');
  check(!D('e').write('/groups/g/requests/e', {name:'E', role:'viewer', code:'APPRCODE1', t:1}).allowed, 'regel: godkännande: den som redan är medlem kan inte fråga');
  check(D('x').update('/', {'groups/g/requests/x':{name:'X', role:'viewer', code:'APPRONCE01', t:1}, 'invites/APPRONCE01/usedBy':'x'}).allowed, 'regel: godkännande med engångskod: förfrågan och markering tillsammans');
  check(!D('x').write('/groups/g/requests/x', {name:'X', role:'viewer', code:'APPRONCE01', t:1}).allowed, 'regel: godkännande med engångskod: nekas utan markering');
  check(D('o').read('/groups/g/requests').allowed && !D('e').read('/groups/g/requests').allowed && D('rq').read('/groups/g/requests/rq').allowed && !D('x').read('/groups/g/requests/rq').allowed, 'regel: förfrågningar: admin ser alla, den som frågat ser sin egen');
  check(D('o').update('/', {'groups/g/members/rq':m('viewer', {code:'APPRCODE1'}), 'groups/g/requests/rq':null}).allowed, 'regel: admin godkänner: medlem och förfrågan bort');
  check(D('o').write('/groups/g/requests/rq', null).allowed && D('rq').write('/groups/g/requests/rq', null).allowed && !D('e').write('/groups/g/requests/rq', null).allowed, 'regel: admin nekar, den som frågat drar tillbaka, andra kan inte ta bort');
  check(!D('rq').write('/groups/g/members/rq', m('viewer', {code:'APPRCODE1'})).allowed, 'regel: den som frågat kan inte godkänna sig själv');
  check(D('o').read('/groups/g/inviteList').allowed && !D('e').read('/groups/g/inviteList').allowed && !D('e').write('/groups/g/inviteList/ABCDEFGH12', {role:'editor', expires:t0 + 1000, t:1}).allowed, 'regel: inbjudningslistan: bara admin');
  check(D('o').update('/', {'invites/NEWCODE001':{gid:'g', role:'viewer', expires:t0 + 1000, by:'o', once:true, approve:true, team:'L'}, 'groups/g/inviteList/NEWCODE001':{role:'viewer', expires:t0 + 1000, t:1, once:true, approve:true, to:'Kalle'}}).allowed, 'regel: admin skapar inbjudan med engångskod, godkännande och mottagare');
  check(!D('o').write('/invites/NEWCODE002', {gid:'g', role:'viewer', expires:t0 + 1000, hack:1}).allowed, 'regel: inbjudan: inga okända fält');
  check(D('o').update('/', {'invites/INVITECODE1':null, 'groups/g/inviteList/INVITECODE1':null}).allowed && !D('e').write('/invites/INVITECODE1', null).allowed, 'regel: admin återkallar en inbjudan, andra kan inte');
  check(!D('x').write('/groups/g/members/x', m('editor', {code:'OLDINVITE01'})).allowed && !D('x').write('/groups/g/members/x', m('editor')).allowed, 'regel: utgången eller saknad inbjudan nekas');
  check(!D('e').write('/groups/g/members/e/role', 'admin').allowed && !D('e').write('/groups/g/members/v/role', 'editor').allowed, 'regel: medlem kan inte ändra roller');
  check(D('a2').write('/groups/g/members/v/role', 'leader').allowed && !D('a2').write('/groups/g/members/o/role', 'viewer').allowed && !D('a2').write('/groups/g/members/o', null).allowed, 'regel: admin ändrar roller men kan inte peta ägaren');
  check(!D('a2').write('/groups/g', null).allowed && D('o').write('/groups/g', null).allowed, 'regel: bara ägaren kan ta bort laget');
  check(D('e').write('/groups/g/pins/ar/n', {lat:1, lng:2, typeId:'t'}).allowed && !D('v').write('/groups/g/pins/ar/n', {lat:1, lng:2, typeId:'t'}).allowed && !D('e').write('/groups/g/pins/ar/n', {lat:'x', lng:2, typeId:'t'}).allowed, 'regel: medlem skriver nål, läsare nekas, ogiltig nål nekas');
  check(!D('e').write('/groups/g/hunts/h2', {name:'J', expires:1, code:'ABCDEFGH'}).allowed && !D('e').write('/huntCodes/NEWCODE1', {gid:'g', hid:'h2', expires:1}).allowed, 'regel: vanlig medlem kan inte skapa jakt');
  const NP = x => Object.assign({lat:1, lng:2, typeId:'t'}, x);
  check(D('e').write('/groups/g/pins/ar/n', NP({no:256, ph:t0})).allowed && D('e').write('/groups/g/pins/ar/n', NP({no:65535})).allowed && [{no:0}, {no:70000}, {no:1.5}, {no:'S'}, {ph:'x'}, {ph:0}].every(x => !D('e').write('/groups/g/pins/ar/n', NP(x)).allowed), 'regel: passets skjutriktningar (heltal 1–65535) och bildens tid på nålen');
  const PIC = {d:'data:image/jpeg;base64,/9j/AAAA', t:t0, by:'e'};
  check(D('e').write('/groups/g/photos/ar/n', PIC).allowed && D('a2').write('/groups/g/photos/ar/n', PIC).allowed && !D('v').write('/groups/g/photos/ar/n', PIC).allowed && !D('gu').write('/groups/g/photos/ar/n', PIC).allowed && !D('x').write('/groups/g/photos/ar/n', PIC).allowed, 'regel: de som får ändra nålar sparar bilder, läsare, gäster och utomstående kan inte');
  check([{d:'data:image/png;base64,AAAA', t:t0}, {d:'data:image/jpeg;base64,' + 'A'.repeat(400000), t:t0}, {d:PIC.d}, {d:PIC.d, t:'nu'}, Object.assign({x:1}, PIC), {d:'<script>', t:t0}].every(x => !D('e').write('/groups/g/photos/ar/n', x).allowed) && !D('e').write('/groups/g/photos/a r/n', PIC).allowed, 'regel: bara JPEG upp till 400 000 tecken, med tid, utan andra fält');
  check(D('v').read('/groups/g/photos/ar').allowed && D('gu').read('/groups/g/photos/ar').allowed && !D('gu').read('/groups/g/photos').allowed && !D('x').read('/groups/g/photos/ar').allowed && !D('gu', t0 + 2000).read('/groups/g/photos/ar').allowed, 'regel: lagets medlemmar och jaktens gäster ser bilderna i jaktens områden, ingen annan');
  check(D('e').write('/groups/g/photos/ar/n', null).allowed && D('e').write('/groups/g/photos/ar', null).allowed && !D('v').write('/groups/g/photos/ar', null).allowed, 'regel: bilder tas bort av den som får ändra nålar');
  check(D('gu').read('/groups/g/pins/ar').allowed && D('gu').read('/groups/g/hunts/h').allowed && !D('gu', t0 + 2000).read('/groups/g/pins/ar').allowed && !D('gu', t0 + 2000).read('/groups/g/meta').allowed, 'regel: gäståtkomst upphör av sig själv när tiden gått ut');
  check(D('y').write('/groups/g/guests/y', {hid:'h', code:'HUNTCODE', name:'Y', expires:t0 + 1000}).allowed && !D('y').write('/groups/g/guests/y', {hid:'h', code:'HUNTCODE', name:'Y', expires:t0 + 9e9}).allowed && !D('y', t0 + 2000).write('/groups/g/guests/y', {hid:'h', code:'HUNTCODE', name:'Y', expires:t0 + 1000}).allowed, 'regel: gäst kan inte förlänga sin tid eller gå med efter sluttid');
  const P = EP(1);
  check(!D('e').write('/groups/g/huntPos/h/v', P).allowed && D('e').write('/groups/g/huntPos/h/e', P).allowed && !D('x').write('/groups/g/huntPos/h/x', P).allowed && D('gu').write('/groups/g/huntPos/h/gu', P).allowed, 'regel: man kan bara skriva sin egen position, och bara med åtkomst');
  // Storleksgränser för lagets nålar, områden och typer
  const PN = x => Object.assign({lat:58.7, lng:14.6, typeId:'t', name:'Pass 1', note:'', created:1, updated:1, by:'e', easy:true, ammo:'kula', no:3, ph:1}, x || {});
  check(D('e').write('/groups/g/pins/ar/p', PN()).allowed && [{name:'x'.repeat(201)}, {note:'x'.repeat(5001)}, {lat:91}, {lng:-181}, {typeId:'a b'}, {ammo:'pil'}, {easy:'ja'}, {x:1}].every(x => !D('e').write('/groups/g/pins/ar/p', PN(x)).allowed), 'regel: nålar: giltiga fält och längder, inga extra fält');
  const AR2 = x => Object.assign({name:'Hemmaskogen', updated:1, border:'1,1;1,2;2,2', lines:{l1:{k:'road', p:'1,1;1,2', n:'Vägen'}}}, x || {});
  check(D('e').write('/groups/g/areas/ar', AR2()).allowed && [{name:'x'.repeat(81)}, {border:5}, {border:'x'.repeat(1000001)}, {lines:{l1:{k:'motorväg', p:'1,1;1,2'}}}, {lines:{l1:{k:'road', p:'1,1', x:1}}}, {color:'#000'}].every(x => !D('e').write('/groups/g/areas/ar', AR2(x)).allowed), 'regel: områden: giltig gräns, vägar och längder, inga extra fält');
  const TX = x => AR2({texts:{x1:Object.assign({t:'Gamla tallen', lat:58.7, lng:14.6, s:20, c:'#c81e1e', o:0.5}, x || {})}});
  check(D('e').write('/groups/g/areas/ar', TX()).allowed && D('e').write('/groups/g/areas/ar', AR2({texts:{x1:{t:'Mossen', lat:58.7, lng:14.6}}})).allowed, 'regel: text på kartan med storlek, färg och synlighet sparas, och utan dem också');
  check([{t:''}, {t:'x'.repeat(81)}, {t:5}, {lat:91}, {lng:'14'}, {s:9}, {s:73}, {c:'red'}, {c:'#C81E1E'}, {c:'#c81e1e;x'}, {o:0}, {o:1.5}, {x:1}].every(x => !D('e').write('/groups/g/areas/ar', TX(x)).allowed)
    && !D('e').write('/groups/g/areas/ar', AR2({texts:{x1:{t:'Utan plats'}}})).allowed && !D('e').write('/groups/g/areas/ar', AR2({texts:{'k%201':{t:'x', lat:1, lng:1}}})).allowed, 'regel: text på kartan: bara giltig text, plats, storlek 10–72, färg #rrggbb och synlighet 0,1–1');
  check(!D('v').write('/groups/g/areas/ar', TX()).allowed, 'regel: en läsare kan inte skriva text på kartan');
  const TY = x => Object.assign({name:'Pass', color:'#d97706', icon:'tower', text:'', svamp:false, updated:1}, x || {});
  check(D('e').write('/groups/g/types/t', TY()).allowed && [{name:'x'.repeat(81)}, {color:'x'.repeat(33)}, {text:'x'.repeat(9)}, {svamp:'nej'}, {visible:true}].every(x => !D('e').write('/groups/g/types/t', TY(x)).allowed), 'regel: typer: giltiga fält och längder, inga extra fält');
  check(!D('a2').write('/huntCodes/SHORT12', {gid:'g', hid:'h2', expires:t0 + 1000}).allowed && D('a2').write('/huntCodes/LONGER12', {gid:'g', hid:'h2', expires:t0 + 1000}).allowed, 'regel: jaktkoder har minst 8 tecken, som appen skapar');
  check(!D('e').write('/groups/g/positions/e', P).allowed && !D('e').read('/groups/g/positions').allowed && !D('e').write('/groups/g/huntPos/nojakt/e', P).allowed, 'regel: positioner utanför en jakt nekas');
  check(D('v').read('/groups/g/huntPos/h').allowed && D('gu').read('/groups/g/huntPos/h').allowed && !D('gu').read('/groups/g/huntPos/h2').allowed && !D('x').read('/groups/g/huntPos/h').allowed, 'regel: lagets medlemmar och jaktens gäster ser positionerna, inte gäster i andra jakter eller utomstående');
  check(!D('v').read('/groups/g/huntPos/h2').allowed && !D('e').write('/groups/g/huntPos/h2/e', P).allowed && D('v', t0 + 600).read('/groups/g/huntPos/h2').allowed && D('e', t0 + 600).write('/groups/g/huntPos/h2/e', P).allowed, 'regel: positioner går inte att se eller dela innan jakten startat');
  check(!D('v', t0 + 2000).read('/groups/g/huntPos/h').allowed && !D('e', t0 + 2000).write('/groups/g/huntPos/h/e', P).allowed, 'regel: positioner går inte att se eller dela efter att jakten slutat');
  check(D('a2').write('/groups/g/huntPos/h', null).allowed && !D('e').write('/groups/g/huntPos/h', null).allowed, 'regel: bara jaktledare och admin kan radera en jakts positioner');
  { const late = t0 + 1000 + 3600000 + 1;
    check(['huntPos', 'huntTrail', 'huntKey', 'huntMsg', 'huntCheck', 'huntPhone'].every(k => D('v', late).write(`/groups/g/${k}/h`, null).allowed && !D('v', late - 2).write(`/groups/g/${k}/h`, null).allowed && !D('gu', late).write(`/groups/g/${k}/h`, null).allowed && !D('x', late).write(`/groups/g/${k}/h`, null).allowed && D('v').write(`/groups/g/${k}/nojakt`, null).allowed), 'regel: städning: en timme efter sluttiden (eller när jakten är borttagen) får alla medlemmar ta bort jaktens delade data, inte gäster eller utomstående');
    check(!D('v', late).write('/groups/g/huntObs/h', null).allowed && !D('v', late).write('/groups/g/hunts/h', null).allowed && !D('v', late).write('/groups/g/huntPos/h', {v:EP(1)}).allowed, 'regel: städning: observationer och själva jakten lämnas åt jaktledaren, och man kan bara ta bort'); }
  check(D('e').write('/groups/g/huntPos/h/e', EP(t0)).allowed && [{e:ENC, t:1}, {k:KID, t:1}, {e:ENC, k:KID}, Object.assign(EP(1), {e:'A'.repeat(39)}), Object.assign(EP(1), {e:'A'.repeat(401)}), Object.assign(EP(1), {e:'A'.repeat(59) + '<'}), Object.assign(EP(1), {k:'0123456789ABCDEF'}), Object.assign(EP(1), {k:'abc'}), EP(t0 + 3600000), Object.assign(EP(1), {x:1})].every(v => !D('e').write('/groups/g/huntPos/h/e', v).allowed), 'regel: position: bara krypterad (e, k, t), med rimlig längd och giltigt nyckel-id, inga extra fält');
  check([{lat:58.7, lng:14.6, acc:5, t:t0, name:'E'}, {lat:1, lng:1, t:1}, Object.assign(EP(1), {lat:1, lng:1})].every(v => !D('e').write('/groups/g/huntPos/h/e', v).allowed), 'regel: position: koordinater i klartext nekas');
  const T = EP(t0), TU = (k, pt) => { pt = pt || T; return {[k]:pt, last:{k, t:pt.t}}; };
  check(D('e').update('/groups/g/huntTrail/h/e', TU('k2')).allowed && D('gu').update('/groups/g/huntTrail/h/gu', TU('k2')).allowed && !D('e').update('/groups/g/huntTrail/h/v', TU('k2')).allowed && !D('x').update('/groups/g/huntTrail/h/x', TU('k2')).allowed, 'regel: spår skrivs bara av personen själv, med åtkomst till jakten');
  check(D('v').read('/groups/g/huntTrail/h').allowed && D('gu').read('/groups/g/huntTrail/h').allowed && !D('x').read('/groups/g/huntTrail/h').allowed && !D('v', t0 + 2000).read('/groups/g/huntTrail/h').allowed && !D('e', t0 + 2000).update('/groups/g/huntTrail/h/e', TU('k2')).allowed && !D('e').update('/groups/g/huntTrail/h2/e', TU('k2')).allowed, 'regel: spår syns och skrivs bara medan jakten pågår');
  // Spårpunkterna: en i taget, minst 4 sekunder isär, med last som pekar på punkten
  { const dE = targaryen.database(rules, base, t0).as(tok('e')), up = (db, v, now) => db.update('/groups/g/huntTrail/h/e', v, now);
    const r1 = up(dE, TU('t1', EP(t0)), t0), d1 = r1.allowed ? r1.newDatabase.as(tok('e')) : dE;
    check(r1.allowed && up(d1, TU('t2', EP(t0 + 4000)), t0 + 500).allowed, 'regel: spår: en ny punkt 4 sekunder efter den förra tas emot');
    check(!up(d1, TU('t2', EP(t0 + 1000)), t0 + 500).allowed && !up(d1, TU('t0', EP(t0 - 60000)), t0).allowed, 'regel: spår: punkter tätare än 4 sekunder, eller äldre än den senaste, nekas');
    check(!up(dE, {a1:T, a2:Object.assign({}, T, {t:t0 + 1}), last:{k:'a2', t:t0 + 1}}, t0).allowed && !up(dE, {a1:T}, t0).allowed && !d1.write('/groups/g/huntTrail/h/e/t9', EP(t0 + 9000), undefined, t0 + 500).allowed, 'regel: spår: bara en punkt per skrivning, och aldrig utan last');
    check(!up(dE, {last:{k:'k1', t:t0}}, t0).allowed && !up(dE, {last:{k:'last', t:t0}}, t0).allowed && !up(dE, TU('t1', EP(t0 - 3700000)), t0).allowed, 'regel: spår: last måste peka på en punkt med samma tid, och punkten får vara högst en timme gammal');
    check(!up(dE, TU('t1', {lat:1, lng:1, t:t0}), t0).allowed && !up(dE, TU('t1', Object.assign(EP(t0), {x:1})), t0).allowed && !up(dE, TU('t1', Object.assign(EP(t0), {e:'A'.repeat(201)})), t0).allowed && !up(dE, TU('t1', {e:ENC, t:t0}), t0).allowed, 'regel: spår: klartext, extra fält, för långa punkter och punkter utan nyckel-id nekas'); }
  // Jaktens nyckel: id:t skrivs en gång av en deltagare, nyckeln lämnas över krypterad till deltagarnas enheter (msgKeys)
  { const KID2 = 'fedcba9876543210', W = (k, by, extra) => Object.assign({k, by, spk:'B'.repeat(88), w:'C'.repeat(80)}, extra || {});
    const bK = JSON.parse(JSON.stringify(base)); bK.groups.g.msgKeys = {v:{dv:{k:'A'.repeat(88), name:'V', t:t0}}, e:{de:{k:'A'.repeat(88), name:'E', t:t0}}};
    const DK = (uid, b, now) => { const d = targaryen.database(rules, b || bK, now || t0).as(uid ? tok(uid) : null);
      return {read: p => d.read(p, now || t0).allowed, write: (p, v) => d.write(p, v, undefined, now || t0).allowed, update: (p, v) => d.update(p, v, now || t0).allowed}; };
    const withKid = JSON.parse(JSON.stringify(bK)); withKid.groups.g.huntKey = {h:{kid:KID, w:{e:{de:W(KID, 'e')}}}};
    check(DK('e').update('/groups/g/huntKey/h', {kid:KID, 'w/e/de':W(KID, 'e')}) && DK('gu').write('/groups/g/huntKey/h/kid', KID) && !DK('x').write('/groups/g/huntKey/h/kid', KID) && !DK('e', null, t0 + 2000).write('/groups/g/huntKey/h/kid', KID), 'regel: jaktnyckel: en deltagare skapar nyckeln medan jakten pågår, inte utomstående');
    check(!DK('e').write('/groups/g/huntKey/h/kid', 'xyz') && !DK('e').write('/groups/g/huntKey/h/kid', KID.toUpperCase()), 'regel: jaktnyckel: id:t är 16 hextecken');
    check(!DK('e', withKid).write('/groups/g/huntKey/h/kid', KID2) && !DK('v', withKid).write('/groups/g/huntKey/h/kid', null) && !DK('a2', withKid).write('/groups/g/huntKey/h/kid', KID2) && DK('a2', withKid).update('/groups/g/huntKey/h', {kid:KID2, prev:KID}) && !DK('a2', withKid).update('/groups/g/huntKey/h', {kid:KID2, prev:KID2}) && !DK('e', withKid).update('/groups/g/huntKey/h', {kid:KID2, prev:KID}), 'regel: jaktnyckel: id:t skrivs bara en gång, men jaktledare och admin kan byta nyckel genom att ange det gamla id:t');
    check(DK('e', withKid).read('/groups/g/huntKey/h') && DK('gu', withKid).read('/groups/g/huntKey/h') && !DK('x', withKid).read('/groups/g/huntKey/h') && !DK('e', withKid, t0 + 2000).read('/groups/g/huntKey/h'), 'regel: jaktnyckel: bara jaktens deltagare läser, och bara medan jakten pågår');
    check(DK('e', withKid).write('/groups/g/huntKey/h/w/v/dv', W(KID, 'e')) && !DK('e', withKid).write('/groups/g/huntKey/h/w/v/dx', W(KID, 'e')) && !DK('e', withKid).write('/groups/g/huntKey/h/w/v/dv', W(KID2, 'e')) && !DK('e', withKid).write('/groups/g/huntKey/h/w/v/dv', W(KID, 'v')) && !DK('x', withKid).write('/groups/g/huntKey/h/w/v/dv', W(KID, 'x')), 'regel: jaktnyckel: en deltagare lämnar över nyckeln till en enhet med publicerad nyckel, med rätt id och i eget namn');
    check(!DK('e', withKid).write('/groups/g/huntKey/h/w/v/dv', W(KID, 'e', {x:1})) && !DK('e', withKid).write('/groups/g/huntKey/h/w/v/dv', W(KID, 'e', {w:'<'.repeat(80)})) && !DK('e', withKid).write('/groups/g/huntKey/h/w/v/dv', {k:KID, by:'e', w:'C'.repeat(80)}), 'regel: jaktnyckel: inga extra fält, och den krypterade nyckeln är base64');
    check(!DK('v', withKid).write('/groups/g/huntKey/h/w/e/de', W(KID, 'v')) && !DK('v', withKid).write('/groups/g/huntKey/h/w/e/de', null) && DK('e', withKid).write('/groups/g/huntKey/h/w/e/de', null) && DK('a2', withKid).update('/groups/g/huntKey/h', {kid:KID2, prev:KID, 'w/e/de':W(KID2, 'a2')}), 'regel: jaktnyckel: en överlämnad nyckel kan inte skrivas över eller tas bort av andra, utom med en ny nyckel (man tar bort sin egen när man raderar kontot)');
    check(DK('a2', withKid).write('/groups/g/huntKey/h', null) && !DK('e', withKid).write('/groups/g/huntKey/h', null) && !DK('e', withKid).write('/groups/g/huntKey/h/x', 1), 'regel: jaktnyckel: bara jaktledare och admin raderar, inga andra fält');
    // Planerad jakt (h2 startar t0 + 500): nyckeln skapas, läses och lämnas över redan före start (D57)
    const plan = JSON.parse(JSON.stringify(bK)); plan.groups.g.huntKey = {h2:{kid:KID, w:{e:{de:W(KID, 'e')}}}};
    check(DK('e').update('/groups/g/huntKey/h2', {kid:KID, 'w/e/de':W(KID, 'e')}) && DK('e', plan).read('/groups/g/huntKey/h2') && DK('e', plan).write('/groups/g/huntKey/h2/w/v/dv', W(KID, 'e')) && !DK('x', plan).read('/groups/g/huntKey/h2') && !DK('e', plan, t0 + 2000).read('/groups/g/huntKey/h2'),
      'regel: jaktnyckel: skapas, läses och lämnas över redan när jakten är planerad, men inte efter sluttiden');
    // Halsbanden har nyckeln (lock): ingen kan byta den, inte ens en jaktledare
    const locked = JSON.parse(JSON.stringify(withKid)); locked.groups.g.huntKey.h.lock = true;
    check(DK('e', withKid).write('/groups/g/huntKey/h/lock', true) && !DK('e').write('/groups/g/huntKey/h/lock', true) && !DK('x', withKid).write('/groups/g/huntKey/h/lock', true) && !DK('e', withKid).write('/groups/g/huntKey/h/lock', false) && !DK('a2', locked).update('/groups/g/huntKey/h', {kid:KID2, prev:KID}) && !DK('a2', locked).write('/groups/g/huntKey/h/lock', null),
      'regel: jaktnyckel: en deltagare låser nyckeln när halsbanden har den, och sedan kan ingen byta den eller ta bort låset'); }
  // Jaktens nummer i halsbandens paket (hunt_id): heltal 1–65535 som inte kan ändras
  { const bn = JSON.parse(JSON.stringify(base)); bn.groups.g.hunts.h.n = 4711;
    const DN = (b, uid) => targaryen.database(rules, b, t0).as(tok(uid || 'a2'));
    const H = n => Object.assign({}, base.groups.g.hunts.h, n === undefined ? {} : {n});
    check(DN(base).write('/groups/g/hunts/h', H(1), undefined, t0).allowed && DN(base).write('/groups/g/hunts/h', H(65535), undefined, t0).allowed && DN(bn).write('/groups/g/hunts/h', H(4711), undefined, t0).allowed,
      'regel: jaktnummer: ett heltal 1–65535 sätts och kan skrivas om med samma värde');
    check(!DN(base).write('/groups/g/hunts/h', H(0), undefined, t0).allowed && !DN(base).write('/groups/g/hunts/h', H(65536), undefined, t0).allowed && !DN(base).write('/groups/g/hunts/h', H(1.5), undefined, t0).allowed && !DN(base).write('/groups/g/hunts/h', H('7'), undefined, t0).allowed && !DN(bn).write('/groups/g/hunts/h', H(4712), undefined, t0).allowed && !DN(bn).write('/groups/g/hunts/h/n', 4712, undefined, t0).allowed,
      'regel: jaktnummer: andra värden nekas, och ett satt nummer kan inte ändras'); }
  const O = u => ({sp:'Älg', n:1, lat:1, lng:1, t:t0, by:u});
  check(D('e').write('/groups/g/huntObs/h/n1', O('e')).allowed && D('v').write('/groups/g/huntObs/h/n1', O('v')).allowed && D('gu').write('/groups/g/huntObs/h/n1', O('gu')).allowed && !D('x').write('/groups/g/huntObs/h/n1', O('x')).allowed, 'regel: alla jaktens deltagare kan lägga in observationer, inte utomstående');
  check(!D('e').write('/groups/g/huntObs/h/n1', O('v')).allowed && !D('v').write('/groups/g/huntObs/h/o1', O('v')).allowed && !D('v').write('/groups/g/huntObs/h/o1', null).allowed, 'regel: man kan inte skriva i någon annans namn eller ändra och ta bort andras observationer');
  check(D('e').write('/groups/g/huntObs/h/o1', Object.assign(O('e'), {n:3})).allowed && D('e').write('/groups/g/huntObs/h/o1', null).allowed && D('a2').write('/groups/g/huntObs/h/o1', null).allowed && D('a2').write('/groups/g/huntObs/h', null).allowed && !D('e').write('/groups/g/huntObs/h', null).allowed, 'regel: egna observationer ändras och tas bort, jaktledare och admin tar bort alla');
  check(!D('e').write('/groups/g/huntObs/h2/n1', O('e')).allowed && !D('e', t0 + 2000).write('/groups/g/huntObs/h/n1', O('e')).allowed && !D('v', t0 + 2000).read('/groups/g/huntObs/h').allowed && D('v').read('/groups/g/huntObs/h').allowed && D('gu').read('/groups/g/huntObs/h').allowed && !D('gu').read('/groups/g/huntObs/h2').allowed && !D('x').read('/groups/g/huntObs/h').allowed, 'regel: observationer finns bara medan jakten pågår och bara för dess deltagare');
  check(!D('e').write('/groups/g/huntObs/h/n1', Object.assign(O('e'), {n:0})).allowed && !D('e').write('/groups/g/huntObs/h/n1', Object.assign(O('e'), {sp:'x'.repeat(41)})).allowed && !D('e').write('/groups/g/huntObs/h/n1', Object.assign(O('e'), {t:t0 + 3600000})).allowed && !D('e').write('/groups/g/huntObs/h/n1', {sp:'Älg', n:1, by:'e'}).allowed, 'regel: ogiltiga observationer nekas');
  const AR = {sp:'Älg', n:1, lat:1, lng:1, t:t0, hid:'h'};
  check(D('a2').read('/groups/g/obsArchive').allowed && !D('e').read('/groups/g/obsArchive').allowed && !D('v').read('/groups/g/obsArchive').allowed && !D('gu').read('/groups/g/obsArchive').allowed && !D('x').read('/groups/g/obsArchive').allowed, 'regel: bara jaktledare och admin läser observationsarkivet');
  check(D('a2').write('/groups/g/obsArchive/a2x', AR).allowed && !D('e').write('/groups/g/obsArchive/a2x', AR).allowed && D('a2').write('/groups/g/obsArchive/a1', null).allowed && !D('e').write('/groups/g/obsArchive/a1', null).allowed, 'regel: bara jaktledare och admin skriver och tar bort i arkivet');
  check(!D('a2').write('/groups/g/obsArchive/a2x', Object.assign({by:'e'}, AR)).allowed && !D('a2').write('/groups/g/obsArchive/a2x', Object.assign({name:'Eva'}, AR)).allowed && !D('a2').write('/groups/g/obsArchive/a2x', Object.assign({note:'x'}, AR)).allowed, 'regel: arkivet tar inte emot namn eller andra uppgifter om personen');
  check(D('a2', t0 + 2000).read('/groups/g/huntObs/h').allowed && !D('e', t0 + 2000).read('/groups/g/huntObs/h').allowed, 'regel: jaktledare och admin kan läsa en avslutad jakts observationer för att arkivera dem');
  // Fällt vilt för lagets statistik
  const KL = {sp:'Älg', n:1, t:t0 - 1000, shooter:'Eva', sex:'m', age:'ad', hid:'h', hunt:'Älgjakt'};
  check(D('a2').read('/groups/g/kills').allowed && D('e').read('/groups/g/kills').allowed && D('v').read('/groups/g/kills').allowed && !D('gu').read('/groups/g/kills').allowed && !D('x').read('/groups/g/kills').allowed && !D(null).read('/groups/g/kills').allowed,
    'regel: alla lagets medlemmar läser fällt vilt, inte jaktens gäster eller andra');
  check(D('a2').write('/groups/g/kills/k1', KL).allowed && D('a2').update('/groups/g', {'kills/k1': KL, 'obsArchive/k1': {sp:'Älg', n:1, lat:1, lng:1, t:t0 - 1000, kind:'kill'}}).allowed && !D('e').write('/groups/g/kills/k1', KL).allowed && !D('v').write('/groups/g/kills/k1', KL).allowed && !D('gu').write('/groups/g/kills/k1', KL).allowed,
    'regel: bara jaktledare och admin lägger in fällt vilt, också tillsammans med arkivet');
  check(D('a2').write('/groups/g/kills/k1', {sp:'Älg', n:2, t:t0}).allowed, 'regel: skytt, kön, ålder och jakt kan utelämnas');
  check(!D('a2').write('/groups/g/kills/k1', Object.assign({}, KL, {lat:1, lng:1})).allowed && !D('a2').write('/groups/g/kills/k1', Object.assign({}, KL, {by:'e'})).allowed && !D('a2').write('/groups/g/kills/k1', Object.assign({}, KL, {sex:'x'})).allowed
    && !D('a2').write('/groups/g/kills/k1', Object.assign({}, KL, {age:'gammal'})).allowed && !D('a2').write('/groups/g/kills/k1', Object.assign({}, KL, {shooter:''})).allowed && !D('a2').write('/groups/g/kills/k1', Object.assign({}, KL, {shooter:'x'.repeat(61)})).allowed
    && !D('a2').write('/groups/g/kills/k1', Object.assign({}, KL, {n:0})).allowed && !D('a2').write('/groups/g/kills/k1', Object.assign({}, KL, {n:1.5})).allowed && !D('a2').write('/groups/g/kills/k1', Object.assign({}, KL, {t:t0 + 3600000})).allowed
    && !D('a2').write('/groups/g/kills/k1', {sp:'Älg', n:1}).allowed && !D('a2').write('/groups/g/kills/k%201', KL).allowed && !D('a2').write('/groups/g/kills/k1', Object.assign({}, KL, {hunt:'x'.repeat(61)})).allowed,
    'regel: fällt vilt har ingen plats och inga andra fält, och kön, ålder, skytt, antal och tid kontrolleras');
  check(D('a2').write('/groups/g/kills/k1', null).allowed && !D('e').write('/groups/g/kills/k1', null).allowed, 'regel: bara jaktledare och admin tar bort fällt vilt');
  // Tidigare jakter
  const HL = {name:'Drevjakt', day:'2026-12-06', starts:t0 - 7200000, ends:t0 - 3600000, people:{e:{name:'E'}, gu:{name:'G', guest:true}, p1:{name:'Kalle'}}};
  check(D('e').read('/groups/g/huntLog').allowed && D('v').read('/groups/g/huntLog').allowed && D('a2').read('/groups/g/huntLog').allowed && !D('gu').read('/groups/g/huntLog').allowed && !D('x').read('/groups/g/huntLog').allowed && !D(null).read('/groups/g/huntLog').allowed,
    'regel: tidigare jakter: alla medlemmar läser, inte gäster eller utomstående');
  check(D('a2').write('/groups/g/huntLog/h9', HL).allowed && D('a2').write('/groups/g/huntLog/h9', {name:'Jakt', day:'2026-12-06'}).allowed && !D('e').write('/groups/g/huntLog/h9', HL).allowed && !D('v').write('/groups/g/huntLog/h9', HL).allowed && D('a2').write('/groups/g/huntLog/h9', null).allowed,
    'regel: tidigare jakter: bara jaktledare och admin skriver och tar bort');
  check([{name:''}, {name:'x'.repeat(81)}, {day:'6 dec'}, {day:'2026-12-6'}, {starts:'x'}, {ends:'x'}, {people:{e:{name:''}}}, {people:{e:{name:'E', role:'admin'}}}, {people:{e:{guest:true}}}, {people:{'k%201':{name:'E'}}}, {lat:1}].every(x => !D('a2').write('/groups/g/huntLog/h9', Object.assign({}, HL, x)).allowed)
    && !D('a2').write('/groups/g/huntLog/h9', {name:'Jakt'}).allowed && !D('a2').write('/groups/g/huntLog/k%201', HL).allowed,
    'regel: tidigare jakter: namn, dag (ÅÅÅÅ-MM-DD), tider och deltagare kontrolleras, inga andra fält och ingen plats');
  check(D('a2').update('/groups/g', {'huntLog/h9': HL, 'kills/k9': KL, 'obsArchive/k9': {sp:'Älg', n:1, lat:1, lng:1, t:t0 - 1000, hid:'h9', kind:'kill'}}).allowed, 'regel: en tidigare jakt sparas tillsammans med fällt vilt och arkiv');
  check(!D('e').update('/groups/g/huntTrail/h/e', TU('k3', EP(t0 + 3600000))).allowed && D('a2').write('/groups/g/huntTrail/h', null).allowed && !D('e').write('/groups/g/huntTrail/h', null).allowed, 'regel: spårpunkter kan inte framtidsdateras, bara jaktledare raderar jaktens spår');
  const PL = {stands:{p:{who:'O', uid:'o', no:3}}, drives:{d1:{name:'Såt 1', ring:'1,1;1,2;2,2'}}, routes:{r1:{kind:'hund', who:'E', pts:'1,1;1,2'}}};
  check(D('a2').write('/groups/g/huntPlan/h2', PL).allowed && D('a2').write('/groups/g/huntPlan/h/stands/p/no', 5).allowed, 'regel: jaktledare och admin planerar, även innan jakten startat');
  check(!D('e').write('/groups/g/huntPlan/h2', PL).allowed && !D('v').write('/groups/g/huntPlan/h/stands/p', {who:'V'}).allowed && !D('gu').write('/groups/g/huntPlan/h/stands/p', {who:'G'}).allowed && !D('x').write('/groups/g/huntPlan/h2', PL).allowed, 'regel: medlemmar, gäster och utomstående kan inte ändra planen');
  check(D('v').read('/groups/g/huntPlan').allowed && D('gu').read('/groups/g/huntPlan/h').allowed && !D('gu').read('/groups/g/huntPlan/h2').allowed && !D('gu').read('/groups/g/huntPlan').allowed && !D('x').read('/groups/g/huntPlan/h').allowed && !D('gu', t0 + 2000).read('/groups/g/huntPlan/h').allowed, 'regel: lagets medlemmar och jaktens gäster läser planen, ingen annan');
  check(!D('a2').write('/groups/g/huntPlan/nojakt', PL).allowed && D('a2').write('/groups/g/huntPlan/nojakt', null).allowed, 'regel: plan kan bara finnas för en jakt som finns');
  const PL2 = {next:'d1', drives:{d1:{name:'Såt 1', ring:'1,1;1,2;2,2', ord:0, done:t0, meet:'m1', pass:{p:{who:'E', uid:'e', ok:true}}}}, routes:{r1:{kind:'hund', pts:'1,1;1,2', drive:'d1'}}, meets:{m1:{name:'Boden', lat:1, lng:2}}, cur:{did:'d1', on:false, t:t0}, call:{mid:'m1', name:'Boden', lat:1, lng:2, t:t0}, stands:{p:{who:'E', uid:'e', ok:true}}};
  check(D('a2').write('/groups/g/huntPlan/h2', PL2).allowed, 'regel: såtar med ordning och pass, samlingsplatser, pågående såt och återsamling');
  const bad2 = [{drives:{d1:{name:'S', ring:'1,1', meet:'m 1'}}}, {next:'d 1'}, {next:5}, {cur:{did:'d1', on:'ja', t:t0}}, {cur:{did:'d 1', on:true, t:t0}}, {call:{name:'B', lat:200, lng:1, t:t0}}, {meets:{m1:{name:'B', lat:1}}}, {drives:{d1:{name:'S', ring:'1,1', pass:{p:{who:'E', x:1}}}}}, {routes:{r:{kind:'hund', pts:'1,1;1,2', drive:'<b>'}}}, {cur:{did:'d1', on:true, t:t0 + 3600000}}];
  check(bad2.every(b => !D('a2').write('/groups/g/huntPlan/h2', b).allowed), 'regel: såtar, samlingsplatser och återsamling tar bara emot rätt fält och typer');
  check(D('a2').write('/groups/g/gear/e', {name:'E', gun:'both', easy:true}).allowed && !D('a2').write('/groups/g/gear/e', {name:'E', gun:'pil'}).allowed && !D('a2').write('/groups/g/gear/e', {name:'E', vikt:80}).allowed, 'regel: utrustning med hagel, kula eller båda och lättillgängligt pass');
  check(!D('e').write('/groups/g/gear/e', {name:'E', gun:'kula'}).allowed && !D('e').read('/groups/g/gear').allowed && !D('gu').read('/groups/g/gear').allowed && D('a2').read('/groups/g/gear').allowed, 'regel: bara jaktledare och admin läser och skriver utrustningen');
  const bad = [{stands:{p:{who:'O', note:'x'}}}, {stands:{p:{no:70000}}}, {stands:{p:{no:1.5}}}, {stands:{p:{who:'x'.repeat(61)}}}, {routes:{r:{kind:'bil', pts:'1,1;1,2'}}}, {routes:{r:{kind:'hund'}}}, {drives:{d:{ring:'1,1;1,2;2,2'}}}, {drives:{d:{name:'S', ring:'1,1;1,2;2,2', by:'x'}}}, {foo:1}];
  check(bad.every(b => !D('a2').write('/groups/g/huntPlan/h2', b).allowed), 'regel: planen tar bara emot kända fält med rätt typ');
  check(D('a2').write('/groups/g/huntPlan/h/show/p', true).allowed && D('a2').write('/groups/g/huntPlan/h/show/p', null).allowed && !D('a2').write('/groups/g/huntPlan/h/show/p', false).allowed && !D('a2').write('/groups/g/huntPlan/h/show/p', 'ja').allowed && !D('a2').write('/groups/g/huntPlan/h/show/' + 'x" onmouseover="alert(1)', true).allowed, 'regel: pass som syns under jakten sparas som true per pass');
  check(!D('e').write('/groups/g/huntPlan/h/show/p', true).allowed && !D('gu').write('/groups/g/huntPlan/h/show/p', true).allowed && !D('x').write('/groups/g/huntPlan/h/show/p', true).allowed, 'regel: bara jaktledare och admin väljer vilka pass som syns');
  check(D('e').write('/groups/g/huntRsvp/h2/e', {name:'E', t:t0}).allowed && D('gu').read('/groups/g/huntRsvp').allowed === false && D('v').read('/groups/g/huntRsvp').allowed, 'regel: medlemmar svarar Jag deltar, och laget ser alla svar');
  check(D('gu').read('/groups/g/huntRsvp/h').allowed && !D('gu').read('/groups/g/huntRsvp/h2').allowed && !D('x').read('/groups/g/huntRsvp/h').allowed && !D('gu', t0 + 2000).read('/groups/g/huntRsvp/h').allowed, 'regel: en gäst ser vilka som deltar i sin egen jakt (även före start), inte i andra jakter, och inte när gäståtkomsten har gått ut');
  check(!D('e').write('/groups/g/huntRsvp/h2/v', {name:'V', t:t0}).allowed && !D('x').write('/groups/g/huntRsvp/h2/x', {name:'X', t:t0}).allowed && !D('e').write('/groups/g/huntRsvp/nojakt/e', {name:'E', t:t0}).allowed && !D('e').write('/groups/g/huntRsvp/h2/e', {name:'E', t:t0, extra:1}).allowed, 'regel: man svarar bara för sig själv, för en jakt som finns, utan extra fält');
  check(D('e').write('/groups/g/huntRsvp/h2/e', {name:'E', t:t0, no:true}).allowed && !D('e').write('/groups/g/huntRsvp/h2/e', {name:'E', t:t0, no:'ja'}).allowed, 'regel: man kan avböja en jakt (no:true)');
  check(D('a2').write('/groups/g/huntRsvp/h2', null).allowed && !D('e').write('/groups/g/huntRsvp/h2', null).allowed, 'regel: bara jaktledare och admin raderar alla svar för en jakt');
  check(D('a2').write('/huntCodes/HUNTCODE', {gid:'g', hid:'h', expires:t0 + 5000}).allowed && !D('a2').write('/huntCodes/HUNTCODE', {gid:'g', hid:'h2', expires:t0 + 5000}).allowed && !D('a2').write('/huntCodes/HUNTCODE', {gid:'n2', hid:'h', expires:t0 + 5000}).allowed && !D('e').write('/huntCodes/HUNTCODE', {gid:'g', hid:'h', expires:t0 + 5000}).allowed, 'regel: jaktledaren kan ändra jaktkodens sluttid, men inte flytta den till en annan jakt, och en vanlig medlem kan inte ändra den');
  const K = (extra) => Object.assign({k:'A'.repeat(88), name:'N', t:t0}, extra || {});
  check(D('e').write('/groups/g/msgKeys/e/d1', K()).allowed && !D('e').write('/groups/g/msgKeys/v/d1', K()).allowed && !D('x').write('/groups/g/msgKeys/x/d1', K()).allowed && !D('e').write('/groups/g/msgKeys/e/d1', K({extra:1})).allowed && !D('e').write('/groups/g/msgKeys/e/d1', K({k:'kort'})).allowed, 'regel: man publicerar bara sin egen nyckel, i rätt form');
  check(D('gu').write('/groups/g/msgKeys/gu/d1', K({hid:'h'})).allowed && !D('gu').write('/groups/g/msgKeys/gu/d1', K({hid:'h2'})).allowed && !D('gu').write('/groups/g/msgKeys/gu/d1', K()).allowed, 'regel: en gäst märker sin nyckel med sin egen jakt');
  check(D('gu').read('/groups/g/msgKeys').allowed && D('v').read('/groups/g/msgKeys').allowed && !D('x').read('/groups/g/msgKeys').allowed && D('a2').write('/groups/g/msgKeys/gu', null).allowed && !D('e').write('/groups/g/msgKeys/gu', null).allowed, 'regel: laget och gästerna läser nycklarna, jaktledaren kan ta bort en gästs nyckel');
  const MS = (u, extra) => Object.assign({from:u, name:'N', t:t0, iv:'x', ct:'y', spk:'z', keys:{a:'b'}, all:true}, extra || {});
  check(D('e').write('/groups/g/huntMsg/h/m1', MS('e')).allowed && D('gu').write('/groups/g/huntMsg/h/m1', MS('gu')).allowed && !D('e').write('/groups/g/huntMsg/h/m1', MS('v')).allowed && !D('x').write('/groups/g/huntMsg/h/m1', MS('x')).allowed, 'regel: jaktens deltagare skriver meddelanden, bara i eget namn');
  check(!D('e').write('/groups/g/huntMsg/h2/m1', MS('e')).allowed && !D('e', t0 + 2000).write('/groups/g/huntMsg/h/m1', MS('e')).allowed && !D('v', t0 + 2000).read('/groups/g/huntMsg/h').allowed && D('v').read('/groups/g/huntMsg/h').allowed && D('gu').read('/groups/g/huntMsg/h').allowed && !D('gu').read('/groups/g/huntMsg/h2').allowed && !D('x').read('/groups/g/huntMsg/h').allowed, 'regel: meddelanden finns bara medan jakten pågår, och bara för jaktens deltagare');
  check(D('e').write('/groups/g/huntMsg/h/m1', MS('e', {re:'m0'})).allowed && !D('e').write('/groups/g/huntMsg/h/m1', MS('e', {re:'<img>'})).allowed && !D('e').write('/groups/g/huntMsg/h/m1', MS('e', {re:5})).allowed, 'regel: ett svar får bara hänvisa med ett giltigt id');
  check(!D('e').write('/groups/g/huntMsg/h/m1', MS('e', {text:'klartext'})).allowed && !D('e').write('/groups/g/huntMsg/h/m1', MS('e', {all:null})).allowed && D('e').write('/groups/g/huntMsg/h/m1', MS('e', {all:null, to:{v:true}})).allowed, 'regel: inga extra fält (ingen klartext), och mottagare måste anges');
  check(!D('e').write('/groups/g/huntMsg/h/m0', MS('e')).allowed && D('e').write('/groups/g/huntMsg/h/m0', null).allowed && !D('v').write('/groups/g/huntMsg/h/m0', null).allowed && D('a2').write('/groups/g/huntMsg/h/m0', null).allowed && D('a2').write('/groups/g/huntMsg/h', null).allowed, 'regel: ett meddelande kan inte ändras, avsändaren och jaktledaren kan ta bort det');
  { const bad = 'x" onmouseover="alert(1)';
    check(!D('e').write('/groups/g/pins/ar/' + bad, {lat:1, lng:2, typeId:'t'}).allowed && !D('e').write('/groups/g/areas/' + bad, {name:'X'}).allowed && !D('e').write('/groups/g/types/' + bad, {name:'X', color:'#000'}).allowed && !D('gu').write('/groups/g/huntObs/h/' + bad, O('gu')).allowed && !D('e').write('/groups/g/huntMsg/h/' + bad, MS('e')).allowed && !D('a2').write('/groups/g/huntPlan/h2/drives/' + bad, {name:'S', ring:'1,1;1,2;2,2'}).allowed && !D('e').write('/groups/g/huntTrail/h/e/' + bad, T).allowed && !D('e').write('/groups/g/msgKeys/e/' + bad, K()).allowed, 'regel: nycklar med andra tecken än bokstäver, siffror, - och _ nekas');
    check(D('e').write('/groups/g/pins/ar/-Nab_c1', {lat:1, lng:2, typeId:'t'}).allowed && D('gu').write('/groups/g/huntObs/h/-Nab_c1', O('gu')).allowed && !D('e').write('/groups/g/pins/ar/' + 'a'.repeat(65), {lat:1, lng:2, typeId:'t'}).allowed, 'regel: vanliga nycklar (även Firebase push-nycklar) godtas, för långa nekas'); }
  const CK = (pid, extra) => Object.assign({pid, in:true, t:t0, name:'N'}, extra || {});
  check(D('e').write('/groups/g/huntCheck/h/e', CK('p')).allowed && D('gu').write('/groups/g/huntCheck/h/gu', CK('p2')).allowed && !D('v').write('/groups/g/huntCheck/h/v', CK('p')).allowed && !D('e').write('/groups/g/huntCheck/h/e', CK('p2')).allowed, 'regel: man checkar bara in på det pass man är tilldelad');
  check(D('e').write('/groups/g/huntCheck/h/e', CK('p3', {did:'d1'})).allowed && !D('e').write('/groups/g/huntCheck/h/e', CK('p3')).allowed && !D('e').write('/groups/g/huntCheck/h/e', CK('p3', {did:'d2'})).allowed && !D('gu').write('/groups/g/huntCheck/h/gu', CK('p3', {did:'d1'})).allowed && !D('e').write('/groups/g/huntCheck/h/e', CK('p3', {did:'d/1'})).allowed && D('e').write('/groups/g/huntCheck/h/e', CK('p', {did:'d1'})).allowed, 'regel: med pass per såt checkar man in på sitt pass i såten (did), inte på någon annans');
  check(!D('e').write('/groups/g/huntCheck/h/v', CK('p')).allowed && !D('x').write('/groups/g/huntCheck/h/x', CK('p')).allowed && !D('e').write('/groups/g/huntCheck/h/e', CK('p', {extra:1})).allowed && !D('e', t0 + 2000).write('/groups/g/huntCheck/h/e', CK('p')).allowed, 'regel: bara sig själv, inga extra fält, och bara medan jakten pågår');
  check(D('v').read('/groups/g/huntCheck/h').allowed && D('gu').read('/groups/g/huntCheck/h').allowed && !D('gu').read('/groups/g/huntCheck/h2').allowed && !D('x').read('/groups/g/huntCheck/h').allowed && !D('v', t0 + 2000).read('/groups/g/huntCheck/h').allowed && D('a2').write('/groups/g/huntCheck/h', null).allowed && !D('e').write('/groups/g/huntCheck/h', null).allowed, 'regel: jaktens deltagare ser incheckningarna medan jakten pågår, jaktledaren raderar dem');
  const SO = extra => Object.assign({t:t0, name:'N', lat:1, lng:2}, extra || {});
  check(D('e').write('/groups/g/sos/e', SO()).allowed && D('gu').write('/groups/g/sos/gu', SO()).allowed && !D('e').write('/groups/g/sos/v', SO()).allowed && !D('x').write('/groups/g/sos/x', SO()).allowed && !D('e').write('/groups/g/sos/e', SO({extra:1})).allowed && !D('e').write('/groups/g/sos/e', SO({lat:200})).allowed, 'regel: nödlarm bara för sig själv, i rätt form');
  check(D('v').read('/groups/g/sos').allowed && D('gu').read('/groups/g/sos').allowed && !D('x').read('/groups/g/sos').allowed && !D('gu', t0 + 2000).read('/groups/g/sos').allowed && D('a2').write('/groups/g/sos/e', null).allowed && !D('e').write('/groups/g/sos/v', null).allowed, 'regel: hela laget och giltiga gäster läser larmen, jaktledaren tar bort gamla');
  check(D('e').write('/groups/g/huntObs/h/k1', Object.assign(O('e'), {kind:'kill', sex:'m', age:'juv', shooter:'E'})).allowed && !D('e').write('/groups/g/huntObs/h/k1', Object.assign(O('e'), {kind:'skott'})).allowed && !D('e').write('/groups/g/huntObs/h/k1', Object.assign(O('e'), {age:'gammal'})).allowed, 'regel: fällt vilt med giltigt kön, ålder och skytt');
  check(!D('x').write('/groups/n2/meta', {name:'N', owner:'x'}).allowed && !D('e').write('/groups/n2/meta', {name:'N', owner:'e'}).allowed && D('o').write('/groups/n2/meta', {name:'N', owner:'o'}).allowed && D('c1').write('/groups/n2/meta', {name:'N', owner:'c1'}).allowed, 'regel: bara ägaren och godkända kan skapa jaktlag');
  check(!D('x').write('/owner', 'x').allowed && !D('o').write('/owner', 'x').allowed && !D('x').write('/creators/x', true).allowed && D('o').write('/creators/x', true).allowed, 'regel: ägarskapet kan inte tas över, bara ägaren godkänner fler');
  { const e0 = targaryen.database(rules, {}, t0); check(e0.as(tok('first')).write('/owner', 'first', undefined, t0).allowed && !e0.as(tok('anon-z')).write('/owner', 'anon-z', undefined, t0).allowed && !e0.as(tok('first')).write('/owner', 'other', undefined, t0).allowed, 'regel: första Google-inloggade blir ägare, inte en gäst och inte åt någon annan'); }
  check(!D('x').write('/groups/new/meta', {name:'N', owner:'o'}).allowed && !D('x').write('/groups/g/meta', {name:'Kapad', owner:'x'}).allowed, 'regel: kan inte skapa lag åt någon annan eller ta över ett lag');
}
// Radera mitt konto: ägaren lämnar över laget, medlemmen byter sitt namn i historiken och tar bort sin egen data
{
  const t0 = Date.now(), DEL = 'Raderad användare';
  const base = {owner:'o', groups:{g:{meta:{name:'L', owner:'o'}, members:{o:{role:'admin', name:'O'}, a2:{role:'admin', name:'A2'}, l:{role:'leader', name:'L'}, k:{role:'editor', name:'Kalle'}, v:{role:'viewer', name:'V'}},
    hunts:{h:{name:'J', expires:t0 - 5000, code:'HUNTCODE'}, f:{name:'F', expires:t0 + 86400000, starts:t0 + 3600000, code:'HUNTCODF'}, l:{name:'P', expires:t0 + 3600000, code:'HUNTCODL'}},
    huntObs:{l:{o1:{sp:'Rådjur', n:1, lat:1, lng:1, t:1, by:'k', name:'Kalle'}, o2:{sp:'Rådjur', n:1, lat:1, lng:1, t:1, by:'v', name:'V'}}},
    huntMsg:{l:{m1:{from:'k', name:'Kalle', t:1, iv:'x', ct:'y', spk:'z', keys:{a:'b'}, all:true}, m2:{from:'v', name:'V', t:1, iv:'x', ct:'y', spk:'z', keys:{a:'b'}, all:true}}},
    huntLog:{h:{name:'J', day:'2026-11-02', people:{k:{name:'Kalle'}, v:{name:'V'}, gu:{name:'G', guest:true}}}},
    kills:{k1:{sp:'Älg', n:1, t:1, shooter:'Kalle'}, k2:{sp:'Älg', n:1, t:1, shooter:'V'}},
    gear:{k:{name:'Kalle', gun:'kula'}, v:{name:'V'}},
    huntPos:{h:{k:{lat:1, lng:1, t:1}, v:{lat:1, lng:1, t:1}}}, huntTrail:{h:{k:{p1:{lat:1, lng:1, t:1}, last:{k:'p1', t:1}}}}, huntCheck:{h:{k:{pid:'p', in:true, t:1, name:'Kalle'}}},
    huntPlan:{f:{stands:{p:{uid:'k', who:'Kalle', no:5}, q:{uid:'v', who:'V'}}, drives:{d:{name:'S', ring:'1,1;1,2;2,2', pass:{p:{uid:'k', who:'Kalle', ok:true}}}}, routes:{r:{kind:'hund', pts:'1,1;2,2', uid:'k', who:'Kalle'}}}}}}};
  const D = uid => { const d = targaryen.database(rules, base, t0).as(tok(uid)); return {write: (p, v) => d.write(p, v, undefined, t0).allowed, update: (p, v) => d.update(p, v, t0).allowed}; };
  // Ägarbyte
  check(D('o').write('/groups/g/meta/owner', 'a2') && !D('o').write('/groups/g/meta/owner', 'l') && !D('o').write('/groups/g/meta/owner', 'x'), 'regel: konto: ägaren kan lämna över laget, bara till en admin i laget');
  check(!D('a2').write('/groups/g/meta/owner', 'a2') && !D('k').write('/groups/g/meta/owner', 'k') && !D('o').write('/groups/g/meta', {name:'Annat', owner:'a2'}), 'regel: konto: ingen annan kan ta över laget, och ägarbytet ändrar inget annat');
  { const d = targaryen.database(rules, base, t0).as(tok('o')), r = d.write('/groups/g/meta/owner', 'a2', undefined, t0);
    const after = targaryen.database(rules, r.newDatabase.snapshot('/').val(), t0);
    check(r.allowed && after.as(tok('o')).write('/groups/g/members/o', null, undefined, t0).allowed && !after.as(tok('a2')).write('/groups/g/members/a2', null, undefined, t0).allowed && !after.as(tok('o')).write('/groups/g', null, undefined, t0).allowed,
      'regel: konto: efter ägarbytet kan den förra ägaren lämna laget, den nya kan inte, och bara den nya kan ta bort laget'); }
  // Namnet i historiken
  check(D('k').write('/groups/g/huntLog/h/people/k/name', DEL) && !D('k').write('/groups/g/huntLog/h/people/k/name', 'Någon') && !D('k').write('/groups/g/huntLog/h/people/v/name', DEL) && !D('k').write('/groups/g/huntLog/h/people/k', null),
    'regel: konto: en medlem byter bara sitt eget namn i jaktloggen, och bara mot Raderad användare');
  check(!D('k').write('/groups/g/huntLog/h/people/k', {name:DEL, guest:true}) && !D('k').write('/groups/g/huntLog/h2/people/k/name', DEL) && !D('k').write('/groups/g/huntLog/h/name', DEL), 'regel: konto: kan inte lägga till sig, ändra gästmärkningen eller annat i jaktloggen');
  check(D('k').write('/groups/g/kills/k1/shooter', DEL) && !D('k').write('/groups/g/kills/k2/shooter', DEL) && !D('k').write('/groups/g/kills/k1/shooter', 'Någon') && !D('k').write('/groups/g/kills/k1', null) && !D('x').write('/groups/g/kills/k1/shooter', DEL),
    'regel: konto: en medlem byter bara skytt med sitt eget namn mot Raderad användare');
  // Egen data
  check(D('k').write('/groups/g/gear/k', null) && !D('k').write('/groups/g/gear/v', null) && !D('k').write('/groups/g/gear/k', {name:'Kalle'}), 'regel: konto: egen utrustningspost kan tas bort, inte ändras');
  check(['huntPos', 'huntTrail', 'huntCheck'].every(n => D('k').write(`/groups/g/${n}/h/k`, null)) && !D('k').write('/groups/g/huntPos/h/v', null) && !D('k').write('/groups/g/huntPos/h/k', {lat:1, lng:1, t:t0}),
    'regel: konto: egen position, spår och incheckning kan tas bort efter jakten, men inte skrivas');
  { const bw = JSON.parse(JSON.stringify(base)); bw.groups.g.huntKey = {l:{kid:'0123456789abcdef', w:{k:{d1:{k:'0123456789abcdef', by:'k', spk:'x', w:'A'.repeat(60)}}, v:{d1:{k:'0123456789abcdef', by:'k', spk:'x', w:'A'.repeat(60)}}}}};
    const Dw = uid => targaryen.database(rules, bw, t0).as(tok(uid));
    check(Dw('k').write('/groups/g/huntKey/l/w/k', null, undefined, t0).allowed && !Dw('k').write('/groups/g/huntKey/l/w/v', null, undefined, t0).allowed && !Dw('x').write('/groups/g/huntKey/l/w/k', null, undefined, t0).allowed,
      'regel: konto: jaktnyckeln som är krypterad till ens egna enheter kan tas bort, inte andras'); }
  // Jaktplanen
  check(D('k').update('/groups/g/huntPlan/f/stands/p', {who:null, uid:null}) && D('k').update('/groups/g/huntPlan/f/drives/d/pass/p', {who:null, uid:null}) && D('k').update('/groups/g/huntPlan/f/routes/r', {who:null, uid:null}),
    'regel: konto: en medlem tar bort sig själv ur pass, såtar och vägar i jaktplanen');
  check(!D('k').update('/groups/g/huntPlan/f/stands/q', {who:null, uid:null}) && !D('k').update('/groups/g/huntPlan/f/stands/p', {who:null, uid:null, no:1}) && !D('k').write('/groups/g/huntPlan/f/stands/p', null) && !D('k').update('/groups/g/huntPlan/f/routes/r', {who:null, uid:null, pts:'1,1;3,3'}) && !D('k').update('/groups/g/huntPlan/f/stands/p', {who:'Annan', uid:null}),
    'regel: konto: bara sig själv, och inget annat i planen ändras');
  // Appen raderar allt i en enda uppdatering: reglerna prövas mot databasen före uppdateringen, så medlemskapet gäller hela vägen
  { const up = {'groups/g/huntLog/h/people/k/name':DEL, 'groups/g/kills/k1/shooter':DEL, 'groups/g/huntPlan/f/stands/p/who':null, 'groups/g/huntPlan/f/stands/p/uid':null,
      'groups/g/gear/k':null, 'groups/g/huntPos/h/k':null, 'groups/g/huntTrail/h/k':null, 'groups/g/huntCheck/h/k':null, 'groups/g/msgKeys/k':null, 'groups/g/sos/k':null, 'groups/g/members/k':null, 'profiles/k':null, 'userGroups/k':null, 'trials/k/name':null};
    const d = targaryen.database(rules, base, t0).as(tok('k')), r = d.update('/', up, t0), bad = Object.assign({}, up, {'groups/g/kills/k2/shooter':DEL});
    check(r.allowed && !r.newDatabase.snapshot('/groups/g/members/k').exists() && r.newDatabase.snapshot('/groups/g/kills/k1/shooter').val() === DEL && !d.update('/', bad, t0).allowed,
      'regel: konto: hela raderingen går i en uppdatering, och nekas en del raderas inget'); }
  { const d = targaryen.database(rules, base, t0).as(tok('k'));
    check(d.update('/groups/g', {'huntObs/l/o1/name':DEL, 'huntMsg/l/m1':null, 'members/k':null}, t0).allowed && !d.update('/groups/g', {'huntObs/l/o2/name':DEL}, t0).allowed && !d.update('/groups/g', {'huntMsg/l/m2':null}, t0).allowed,
      'regel: konto: under en pågående jakt byts namnet på egna observationer och egna meddelanden tas bort, inte andras'); }
}
// Självregistrering, provperiod och betalning per användare
{
  const t0 = Date.now(), DAY = 86400000;
  const baseT = {owner:'o', creators:{c1:true}, trials:{nu:{start:t0 - 29 * DAY, name:'Ny'}, old:{start:t0 - 31 * DAY, name:'Gammal'}, paid:{start:t0 - 100 * DAY}, o:{start:t0 - 400 * DAY}},
    billing:{paid:{level:'normal', until:t0 + DAY}, late:{level:'dog', collars:1, until:t0 - 1}}};
  const T = (uid, base) => { const d = targaryen.database(rules, base || baseT, t0).as(uid ? tok(uid) : null);
    return {read: p => d.read(p, t0).allowed, write: (p, v) => d.write(p, v, undefined, t0).allowed, update: (p, v) => d.update(p, v, t0).allowed}; };
  const meta = u => ({name:'Nytt lag', owner:u});
  const TS = {'.sv':'timestamp'};
  check(T('ny').write('/trials/ny/start', TS) && T('ny').update('/trials/ny', {start:TS, name:'Anna'}) && !T('ny').write('/trials/ny/start', t0 - 10 * DAY) && !T('ny').write('/trials/ny/start', t0 + DAY), 'regel: provperioden startar med serverns tid, inte en egen');
  check(!T('nu').write('/trials/nu/start', TS) && !T('nu').write('/trials/nu/start', null) && !T('nu').write('/trials/nu', null) && !T('o').write('/trials/nu/start', null), 'regel: provperioden kan inte startas om eller tas bort');
  check(!T('anon-z').write('/trials/anon-z/start', TS) && !T('x').write('/trials/y/start', TS) && !T('ny').write('/trials/ny/extra', 1) && T('nu').write('/trials/nu/name', 'Nytt namn') && T('nu').write('/trials/nu/name', null), 'regel: bara egen provperiod, inte som gäst, inga extra fält, eget namn kan ändras och tas bort');
  check(T('nu').read('/trials/nu') && !T('nu').read('/trials/old') && !T('nu').read('/trials') && T('o').read('/trials') && !T('x').read('/billing') && T('o').read('/billing') && T('paid').read('/billing/paid') && !T('paid').read('/billing/late') && T('o').read('/creators') && !T('c1').read('/creators') && T('c1').read('/creators/c1'), 'regel: man läser sin egen provperiod och betalning, ägaren läser alla');
  const B = {level:'dog', collars:2, until:t0 + 365 * DAY, t:t0};
  check(T('o').write('/billing/nu', B) && T('o').write('/billing/nu', {level:'normal', until:t0 + DAY}) && T('o').write('/billing/paid', null) && !T('nu').write('/billing/nu', B) && !T('paid').write('/billing/paid', B) && !T('x').write('/billing/x', B), 'regel: bara ägaren aktiverar, förlänger och tar bort betalning');
  check(!T('o').write('/billing/nu', {level:'guld', until:t0}) && !T('o').write('/billing/nu', {level:'dog'}) && !T('o').write('/billing/nu', Object.assign({}, B, {collars:1.5})) && !T('o').write('/billing/nu', Object.assign({}, B, {collars:-1})) && !T('o').write('/billing/nu', Object.assign({}, B, {x:1})), 'regel: betalning i rätt form (nivå, heltal halsband, until)');
  check(T('nu').write('/groups/n1/meta', meta('nu')) && T('paid').write('/groups/n1/meta', meta('paid')) && T('c1').write('/groups/n1/meta', meta('c1')), 'regel: med provperiod, betalning eller godkänd som skapare kan man skapa lag');
  check(!T('old').write('/groups/n1/meta', meta('old')) && !T('late').write('/groups/n1/meta', meta('late')) && !T('x').write('/groups/n1/meta', meta('x')) && !T('anon-z').write('/groups/n1/meta', meta('anon-z')), 'regel: efter provperioden, utan giltig betalning eller som gäst kan man inte skapa lag');
  check(!T('nu').write('/groups/n1/meta', meta('o')) && !T('old').write('/trials/old/start', TS), 'regel: provperioden skapar inte lag åt andra och kan inte förnyas');
  // Testare: bara ägaren sätter och tar bort, egen och ägaren läser, bara true/false
  const baseTe = Object.assign({}, baseT, {testers:{nu:true}});
  check(T('o', baseTe).write('/testers/x', true) && T('o', baseTe).write('/testers/nu', null) && !T('nu', baseTe).write('/testers/nu', null) && !T('x', baseTe).write('/testers/x', true) && !T(null, baseTe).write('/testers/x', true) && !T('o', baseTe).write('/testers/x', 'ja'),
    'regel: bara ägaren gör någon till testare eller tar bort det, och värdet är true/false');
  check(T('nu', baseTe).read('/testers/nu') && T('x', baseTe).read('/testers/x') && !T('x', baseTe).read('/testers/nu') && !T('nu', baseTe).read('/testers') && T('o', baseTe).read('/testers') && !T(null, baseTe).read('/testers/nu'),
    'regel: man läser bara om man själv är testare, ägaren läser alla');
  // Kravet från ägaren: ägarkontot spärras aldrig. Utan provperiod, med gammal provperiod och med utgången betalning.
  const own = Object.assign({}, baseT, {billing:{o:{level:'normal', until:t0 - 365 * DAY}}});
  const own2 = {owner:'o'};
  check(T('o').write('/groups/n1/meta', meta('o')) && T('o', own).write('/groups/n1/meta', meta('o')) && T('o', own2).write('/groups/n1/meta', meta('o')) && T('o', own2).read('/trials') && T('o', own2).write('/billing/nu', B), 'regel: ägaren kan alltid skapa lag och administrera, oavsett provperiod och betalning');
}
console.log(`\n${passes} PASS, ${fails.length} FAIL` + (fails.length ? '\n' + fails.join('\n') : ''));
process.exitCode = fails.length ? 1 : 0;
