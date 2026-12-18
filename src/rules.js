// Bygger database.rules.json för Firebase Realtime Database.
const G = "'groups/'+$gid";
const me = `root.child(${G}+'/members/'+auth.uid)`;
const signed = 'auth != null';
const isMember = `(${signed} && ${me}.exists())`;
const role = `${me}.child('role').val()`;
const isAdmin = `(${signed} && ${role} === 'admin')`;
const canLead = `(${signed} && (${role} === 'admin' || ${role} === 'leader'))`;
const canEdit = `(${signed} && (${role} === 'admin' || ${role} === 'leader' || ${role} === 'editor'))`;
const guest = `root.child(${G}+'/guests/'+auth.uid)`;
const isGuest = `(${signed} && ${guest}.child('expires').val() > now)`;
const guestArea = `(${isGuest} && root.child(${G}+'/hunts/'+${guest}.child('hid').val()+'/areas/'+$aid).val() === true)`;
const adminOf = g => `root.child('groups/'+${g}+'/members/'+auth.uid+'/role').val() === 'admin'`;
const leadOf = g => `(root.child('groups/'+${g}+'/members/'+auth.uid+'/role').val() === 'admin' || root.child('groups/'+${g}+'/members/'+auth.uid+'/role').val() === 'leader')`;
const owner = `data.parent().parent().child('meta/owner').val()`;
const invite = `root.child('invites/'+newData.child('code').val())`;
const hunt = `root.child(${G}+'/hunts/'+$hid)`;
// Jakten pågår: sluttiden har inte passerat och starttiden (om den finns) har passerat.
// Inbjuden till jakten: jakten har ingen lista (hela laget är inbjudet) eller så står man på listan (invited/<uid>).
const invitedOk = `(!root.child(${G}+'/hunts/'+$hid+'/invited').exists() || root.child(${G}+'/hunts/'+$hid+'/invited/'+auth.uid).val() === true)`;
const huntLive = `(${hunt}.child('expires').val() > now && (!${hunt}.child('starts').exists() || ${hunt}.child('starts').val() <= now))`;
// Jakten finns och har inte slutat: planerad eller pågående. Jaktens nyckel (huntKey) skapas och lämnas över redan när
// jakten planeras, så att halsbanden kan få den före start (beslut D57).
const huntOpen = `(${hunt}.child('expires').val() > now)`;
// Jakten är över sedan en timme (eller borttagen): då får alla lagets medlemmar ta bort jaktens delade data, så att den inte
// ligger kvar tills en jaktledare öppnar appen.
const huntOver = `(!${hunt}.exists() || ${hunt}.child('expires').val() + 3600000 < now)`;
const cleanHunt = `(${canLead} || (${isMember} && ${huntOver})) && !newData.exists()`;
// Jaktens gäst (gick med via jaktkoden till just den här jakten).
const huntGuest = `(${isGuest} && ${guest}.child('hid').val() === $hid)`;
// Jaktens deltagare: jaktledare och admin, medlemmar som är inbjudna och har svarat Jag deltar, och jaktens gäster.
// Bara de läser jaktens positioner, spår, incheckningar, meddelanden och telefonnummer.
const rsvpMe = `root.child(${G}+'/huntRsvp/'+$hid+'/'+auth.uid)`;
const huntPart = `(${canLead} || (${isMember} && ${invitedOk} && ${rsvpMe}.exists() && ${rsvpMe}.child('no').val() !== true) || ${huntGuest})`;
// Nycklar som deltagare själva väljer: bara bokstäver, siffror, - och _. Då kan en nyckel aldrig bära med sig kod in i sidan.
const KEY = v => `(${v}.matches(/^[A-Za-z0-9_-]+$/) && ${v}.length <= 64)`;
const hcode = `root.child('huntCodes/'+newData.child('code').val())`;
// Krypterat värde (base64, minst iv och tagg) och id för jaktens nyckel (16 hextecken).
const ENC = n => `newData.isString() && newData.val().length >= 40 && newData.val().length <= ${n} && newData.val().matches(/^[A-Za-z0-9+\\/=]+$/)`;
const KID = "newData.isString() && newData.val().matches(/^[0-9a-f]{16}$/)";
// Telefonnummer: siffror, mellanslag och bindestreck, gärna med + först (6–20 tecken)
const PHONE = "newData.isString() && newData.val().matches(/^[+]?[0-9][0-9 -]{4,18}[0-9]$/)";
// Databasen som den blir efter skrivningen, sett från groups/$gid/<nod>/$uid (fyra nivåer upp). Används när flera ställen
// skrivs i samma uppdatering: en engångskod måste markeras som använd (invites/<kod>/usedBy) i samma skrivning som man går med.
const newRoot = 'newData.parent().parent().parent().parent()';
// Radera mitt konto: namnet i lagets historik byts mot DELETED, och man tar bort sig själv ur jaktplaner och sin egen jaktdata.
const DELETED = 'Raderad användare';
const ownDelete = `(${signed} && $uid === auth.uid && !newData.exists())`;
// Ta bort sig själv (who och uid) ur ett pass eller en väg i jaktplanen. Allt annat i posten ska vara oförändrat.
const planSelfOut = keys => `(${isMember} && data.child('uid').val() === auth.uid && !newData.child('uid').exists() && !newData.child('who').exists()` +
  keys.map(k => ` && newData.child('${k}').val() === data.child('${k}').val()`).join('') + ')';
const inviteOk = role => `${invite}.child('gid').val() === $gid && ${invite}.child('expires').val() > now && ${role} === ${invite}.child('role').val()` +
  ` && (${invite}.child('once').val() !== true || (!${invite}.child('usedBy').exists() && ${newRoot}.child('invites/'+newData.child('code').val()+'/usedBy').val() === auth.uid))`;

// Självregistrering: provperiod per person från första Google-inloggningen, sedan betalt (billing) som ägaren sätter.
// Appens ägare behöver varken provperiod eller betalning och kan aldrig spärras.
const TRIAL_MS = 30 * 86400000;
const appOwner = `root.child('owner').val() === auth.uid`;
const google = `auth.token.firebase.sign_in_provider !== 'anonymous'`;
// Värden som saknas jämförs inte (null > tal är ett fel i reglerna), därför isNumber() först.
const paidUntil = `root.child('billing/'+auth.uid+'/until')`, trialStart = `root.child('trials/'+auth.uid+'/start')`;
const mayCreate = `(${appOwner} || root.child('creators/'+auth.uid).val() === true || (${paidUntil}.isNumber() && ${paidUntil}.val() > now) || (${trialStart}.isNumber() && ${trialStart}.val() > now - ${TRIAL_MS}))`;

const rules = { rules: {
  '.read': false, '.write': false,
  owner: { '.read': signed, '.write': `${signed} && !data.exists() && newData.val() === auth.uid && auth.token.firebase.sign_in_provider !== 'anonymous'` },
  creators: { '.read': `${signed} && ${appOwner}`, '$uid': { '.read': `${signed} && (auth.uid === $uid || root.child('owner').val() === auth.uid)`, '.write': `${signed} && root.child('owner').val() === auth.uid`, '.validate': 'newData.isBoolean()' } },
  // Testare: får jaktsimulatorn och svampkartan i appen. Bara ägaren sätter och tar bort, egen och ägaren läser.
  testers: { '.read': `${signed} && ${appOwner}`, '$uid': { '.read': `${signed} && (auth.uid === $uid || ${appOwner})`, '.write': `${signed} && ${appOwner}`, '.validate': 'newData.isBoolean()' } },
  // Provperiod: start sätts en gång till serverns tid och kan varken ändras eller tas bort. Namnet visas för ägaren.
  trials: { '.read': `${signed} && ${appOwner}`, '$uid': {
    '.read': `${signed} && auth.uid === $uid`,
    start: {'.write': `${signed} && auth.uid === $uid && ${google} && !data.exists() && newData.exists()`, '.validate': 'newData.val() === now'},
    name: {'.write': `${signed} && auth.uid === $uid && ${google}`, '.validate': 'newData.isString() && newData.val().length > 0 && newData.val().length <= 80'},
    '$other': {'.validate': false}
  } },
  // Betalning per användare. Bara ägaren skriver (för hand nu, senare Stripes webhook via servern). Man läser sin egen.
  billing: { '.read': `${signed} && ${appOwner}`, '$uid': {
    '.read': `${signed} && auth.uid === $uid`, '.write': `${signed} && ${appOwner}`,
    '.validate': `newData.hasChildren(['level','until'])`,
    level: {'.validate': `newData.val() === 'normal' || newData.val() === 'dog'`},
    collars: {'.validate': 'newData.isNumber() && newData.val() >= 0 && newData.val() <= 20 && newData.val() % 1 === 0'},
    until: {'.validate': 'newData.isNumber()'},
    t: {'.validate': 'newData.isNumber()'},
    '$other': {'.validate': false}
  } },
  // Egen profil (telefonnummer och om det ska delas). Bara man själv läser och skriver.
  // Telefonnumret sparas numera bara på enheten. Äldre versioner lade det här; appen läser det en gång, flyttar det
  // till enheten och raderar det. Därför går det bara att läsa och radera sin egen post, inte skriva något nytt.
  profiles: { '$uid': {
    '.read': `${signed} && auth.uid === $uid`, '.write': `${signed} && auth.uid === $uid && !newData.exists()`
  } },
  userGroups: { '$uid': { '.read': `${signed} && auth.uid === $uid`, '.write': `${signed} && auth.uid === $uid` } },
  // Inbjudningar till ett jaktlag. Admin skapar och återkallar. once: engångskod, approve: admin godkänner den som går med.
  invites: { '$code': {
    '.read': signed,
    '.write': `${signed} && ((!data.exists() && ${adminOf("newData.child('gid').val()")}) || (data.exists() && !newData.exists() && ${adminOf("data.child('gid').val()")}))`,
    '.validate': `$code.length >= 8 && newData.hasChildren(['gid','role','expires']) && newData.child('expires').isNumber() && (newData.child('role').val() === 'leader' || newData.child('role').val() === 'editor' || newData.child('role').val() === 'viewer')`,
    gid: {'.validate': 'newData.isString()'}, role: {'.validate': true}, expires: {'.validate': true}, by: {'.validate': 'newData.isString()'},
    once: {'.validate': 'newData.isBoolean()'}, approve: {'.validate': 'newData.isBoolean()'},
    team: {'.validate': 'newData.isString() && newData.val().length <= 80'},
    // En engångskod markeras som använd av den som går med, i samma skrivning som medlemskapet eller förfrågan.
    usedBy: {
      '.write': `${signed} && !data.exists() && newData.val() === auth.uid && data.parent().child('once').val() === true && data.parent().child('expires').val() > now` +
        ` && (newData.parent().parent().parent().child('groups/'+data.parent().child('gid').val()+'/members/'+auth.uid+'/code').val() === $code` +
        ` || newData.parent().parent().parent().child('groups/'+data.parent().child('gid').val()+'/requests/'+auth.uid+'/code').val() === $code)`,
      '.validate': 'newData.isString()'
    },
    '$other': {'.validate': false}
  } },
  huntCodes: { '$code': {
    '.read': signed,
    // Jaktledaren skapar och tar bort koden, och kan ändra sluttiden när jakten ändras (men inte flytta koden till en annan jakt).
    '.write': `${signed} && ((!data.exists() && ${leadOf("newData.child('gid').val()")}) || (data.exists() && !newData.exists() && ${leadOf("data.child('gid').val()")}) || (data.exists() && newData.exists() && ${leadOf("data.child('gid').val()")} && newData.child('gid').val() === data.child('gid').val() && newData.child('hid').val() === data.child('hid').val()))`,
    '.validate': `$code.length >= 8 && newData.hasChildren(['gid','hid','expires']) && newData.child('expires').isNumber()`
  } },
  groups: { '$gid': {
    '.write': `${signed} && data.child('meta/owner').val() === auth.uid && !newData.exists()`,
    meta: {
      '.read': `${isMember} || ${isGuest}`,
      '.write': `${signed} && ((!data.exists() && newData.child('owner').val() === auth.uid && ${mayCreate}) || (${isAdmin} && newData.child('owner').val() === data.child('owner').val())` +
        // Ägaren lämnar över laget till en annan admin (krävs innan ägaren kan radera sitt konto)
        ` || (data.child('owner').val() === auth.uid && newData.child('owner').val() !== auth.uid && root.child(${G}+'/members/'+newData.child('owner').val()+'/role').val() === 'admin' && newData.child('name').val() === data.child('name').val()))`,
      '.validate': `newData.hasChildren(['name','owner']) && newData.child('name').isString() && newData.child('name').val().length <= 80`
    },
    members: {
      '.read': isMember,
      '$uid': {
        '.write': `${signed} && (` +
          `(${isAdmin} && ($uid !== ${owner} || newData.child('role').val() === 'admin'))` +
          ` || ($uid === auth.uid && !data.exists() && !${owner.replace(".child('meta/owner').val()", ".child('meta').exists()")} && newData.parent().parent().child('meta/owner').val() === auth.uid && newData.child('role').val() === 'admin')` +
          ` || ($uid === auth.uid && !data.exists() && newData.exists() && ${invite}.child('approve').val() !== true && ${inviteOk("newData.child('role').val()")})` +
          ` || ($uid === auth.uid && data.exists() && $uid !== ${owner} && (!newData.exists() || newData.child('role').val() === data.child('role').val()))` +
          ` || ($uid === auth.uid && data.exists() && $uid === ${owner} && newData.child('role').val() === 'admin')` +
          `)`,
        '.validate': `newData.hasChildren(['role','name']) && newData.child('name').isString() && newData.child('name').val().length <= 60 && (newData.child('role').val() === 'admin' || newData.child('role').val() === 'leader' || newData.child('role').val() === 'editor' || newData.child('role').val() === 'viewer')`
      }
    },
    // Förfrågningar från den som gått med med en kod som kräver godkännande. Admin ser dem och godkänner (skriver
    // medlemmen) eller nekar (tar bort förfrågan). Den som frågar ser sin egen förfrågan och kan dra tillbaka den.
    requests: {
      '.read': isAdmin,
      '$uid': {
        '.read': `${signed} && auth.uid === $uid`,
        '.write': `${signed} && ((${isAdmin} && !newData.exists()) || ($uid === auth.uid && !newData.exists())` +
          ` || ($uid === auth.uid && !data.exists() && newData.exists() && !${me}.exists() && ${invite}.child('approve').val() === true && ${inviteOk("newData.child('role').val()")}))`,
        '.validate': `newData.hasChildren(['name','role','code','t']) && newData.child('name').isString() && newData.child('name').val().length <= 60 && (newData.child('role').val() === 'leader' || newData.child('role').val() === 'editor' || newData.child('role').val() === 'viewer') && newData.child('code').isString() && newData.child('t').isNumber()`,
        name: {'.validate': true}, role: {'.validate': true}, code: {'.validate': true}, t: {'.validate': true},
        team: {'.validate': 'newData.isString() && newData.val().length <= 80'},
        '$other': {'.validate': false}
      }
    },
    // Lagets inbjudningar, så att admin kan se och återkalla dem (koderna i invites går inte att lista).
    inviteList: {
      '.read': isAdmin,
      '$code': {
        '.write': isAdmin,
        '.validate': `${KEY('$code')} && newData.hasChildren(['role','expires','t']) && newData.child('expires').isNumber() && newData.child('t').isNumber()`,
        role: {'.validate': "newData.val() === 'leader' || newData.val() === 'editor' || newData.val() === 'viewer'"},
        expires: {'.validate': true}, t: {'.validate': true},
        once: {'.validate': 'newData.isBoolean()'}, approve: {'.validate': 'newData.isBoolean()'},
        to: {'.validate': 'newData.isString() && newData.val().length <= 40'},
        '$other': {'.validate': false}
      }
    },
    areas: {
      '.read': isMember,
      '$aid': { '.read': guestArea, '.write': canEdit, '.validate': `${KEY('$aid')} && newData.child('name').isString() && newData.child('name').val().length <= 80`,
        name: {'.validate': true},
        updated: {'.validate': 'newData.isNumber()'},
        // Gränsen som text (ringar "lat,lng;lat,lng|..."), och vägar, stigar och bäckar: {k, p, n}
        border: {'.validate': 'newData.isString() && newData.val().length <= 1000000'},
        lines: {'$lid': {
          '.validate': `${KEY('$lid')} && newData.hasChildren(['k','p'])`,
          k: {'.validate': "newData.val() === 'road' || newData.val() === 'path' || newData.val() === 'stream'"},
          p: {'.validate': 'newData.isString() && newData.val().length <= 500000'},
          n: {'.validate': 'newData.isString() && newData.val().length <= 80'},
          '$other': {'.validate': false}
        }},
        // Egen text på kartan: t text, var den står, s storlek i pixlar, c färg och o synlighet (0,1–1)
        texts: {'$xid': {
          '.validate': `${KEY('$xid')} && newData.hasChildren(['t','lat','lng'])`,
          t: {'.validate': 'newData.isString() && newData.val().length >= 1 && newData.val().length <= 80'},
          lat: {'.validate': 'newData.isNumber() && newData.val() >= -90 && newData.val() <= 90'},
          lng: {'.validate': 'newData.isNumber() && newData.val() >= -180 && newData.val() <= 180'},
          s: {'.validate': 'newData.isNumber() && newData.val() >= 10 && newData.val() <= 72'},
          c: {'.validate': 'newData.isString() && newData.val().matches(/^#[0-9a-f]{6}$/)'},
          o: {'.validate': 'newData.isNumber() && newData.val() >= 0.1 && newData.val() <= 1'},
          '$other': {'.validate': false}
        }},
        '$other': {'.validate': false} }
    },
    pins: {
      '.read': isMember,
      '$aid': { '.read': guestArea, '.write': canEdit, '.validate': KEY('$aid'),
        '$pid': { '.validate': `${KEY('$pid')} && newData.hasChildren(['lat','lng','typeId'])`,
          lat: {'.validate': 'newData.isNumber() && newData.val() >= -90 && newData.val() <= 90'},
          lng: {'.validate': 'newData.isNumber() && newData.val() >= -180 && newData.val() <= 180'},
          typeId: {'.validate': `newData.isString() && ${KEY('newData.val()')}`},
          name: {'.validate': 'newData.isString() && newData.val().length <= 200'},
          note: {'.validate': 'newData.isString() && newData.val().length <= 5000'},
          created: {'.validate': 'newData.isNumber()'}, updated: {'.validate': 'newData.isNumber()'},
          by: {'.validate': 'newData.isString() && newData.val().length <= 128'},
          easy: {'.validate': 'newData.isBoolean()'},
          ammo: {'.validate': "newData.val() === 'hagel' || newData.val() === 'kula'"},
          // Passets förbjudna skjutriktningar (bitmask, 16 riktningar) och när nålens bild sparades
          no: {'.validate': 'newData.isNumber() && newData.val() >= 1 && newData.val() <= 65535 && newData.val() % 1 === 0'},
          ph: {'.validate': 'newData.isNumber() && newData.val() > 0'},
          '$other': {'.validate': false} } }
    },
    // En bild per nål, som JPEG i en data-URL (appen krymper bilden innan den sparas). Läses och skrivs som nålarna.
    photos: {
      '.read': isMember,
      '$aid': { '.read': guestArea, '.write': canEdit, '.validate': KEY('$aid'),
        '$pid': {
          '.validate': `${KEY('$pid')} && newData.hasChildren(['d','t'])`,
          d: {'.validate': "newData.isString() && newData.val().beginsWith('data:image/jpeg;base64,') && newData.val().length <= 400000"},
          t: {'.validate': 'newData.isNumber() && newData.val() > 0'},
          by: {'.validate': 'newData.isString() && newData.val().length <= 128'},
          '$other': {'.validate': false}
        } }
    },
    types: { '.read': `${isMember} || ${isGuest}`, '$tid': { '.write': canEdit, '.validate': `${KEY('$tid')} && newData.hasChildren(['name','color'])`,
      name: {'.validate': 'newData.isString() && newData.val().length <= 80'},
      color: {'.validate': 'newData.isString() && newData.val().length <= 32'},
      icon: {'.validate': 'newData.isString() && newData.val().length <= 32'},
      text: {'.validate': 'newData.isString() && newData.val().length <= 8'},
      svamp: {'.validate': 'newData.isBoolean()'},
      updated: {'.validate': 'newData.isNumber()'},
      '$other': {'.validate': false} } },
    hunts: {
      '.read': isMember,
      '$hid': {
        '.read': `${isGuest} && ${guest}.child('hid').val() === $hid`,
        '.write': canLead,
        '.validate': `${KEY('$hid')} && newData.hasChildren(['name','expires','code']) && newData.child('expires').isNumber() && (!newData.child('starts').exists() || (newData.child('starts').isNumber() && newData.child('starts').val() < newData.child('expires').val()))`,
        // Jaktens nummer i halsbandens paket (hunt_id, 2 byte). Ändras inte när det väl finns, eftersom halsbanden har det.
        n: {'.validate': 'newData.isNumber() && newData.val() % 1 === 0 && newData.val() >= 1 && newData.val() <= 65535 && (!data.exists() || newData.val() === data.val())'},
        // Utvalda medlemmar som bjuds in. Saknas listan är hela laget inbjudet.
        invited: { '$uid': { '.validate': `${KEY('$uid')} && newData.val() === true` } }
      }
    },
    guests: {
      '.read': isMember,
      '$uid': {
        '.read': `${signed} && auth.uid === $uid`,
        '.write': `${canLead} || (${signed} && $uid === auth.uid && (!newData.exists() || (${hcode}.child('gid').val() === $gid && ${hcode}.child('hid').val() === newData.child('hid').val() && ${hcode}.child('expires').val() > now && newData.child('expires').val() === ${hcode}.child('expires').val())))`,
        '.validate': `newData.hasChildren(['hid','code','name','expires']) && newData.child('name').isString() && newData.child('name').val().length <= 60`
      }
    },
    // Positioner finns bara per jakt och kan bara läsas och skrivas medan jakten pågår. Bara jaktens deltagare (huntPart) läser.
    huntPos: {
      '$hid': {
        '.read': `${huntPart} && ${huntLive}`,
        '.write': cleanHunt,
        '$uid': {
          '.write': `(${signed} && $uid === auth.uid && ${huntLive} && ((${me}.exists() && ${invitedOk}) || (${isGuest} && ${guest}.child('hid').val() === $hid))) || ${ownDelete}`,
          // Krypterad med jaktens nyckel (huntKey): e = iv och chiffertext (base64), k = nyckelns id, t = när.
          '.validate': `newData.hasChildren(['e','k','t'])`,
          e: {'.validate': ENC(400)},
          k: {'.validate': KID},
          t: {'.validate': 'newData.isNumber() && newData.val() <= now + 60000'},
          '$other': {'.validate': false}
        }
      }
    },
    // Viltobservationer per jakt. Alla deltagare (medlemmar och jaktens gäster) ser och lägger till under pågående jakt.
    // Man ändrar och tar bort sina egna. Jaktledare och admin kan ta bort alla.
    huntObs: {
      '$hid': {
        // Jaktledare och admin får läsa även efter jaktens slut, så att observationerna kan arkiveras när jakten tas bort.
        '.read': `((${isMember} || (${isGuest} && ${guest}.child('hid').val() === $hid)) && ${huntLive}) || ${canLead}`,
        '.write': `${canLead} && !newData.exists()`,
        '$oid': {
          '.write': `${signed} && ${huntLive} && (${me}.exists() || (${isGuest} && ${guest}.child('hid').val() === $hid)) && (newData.exists() ? (newData.child('by').val() === auth.uid && (!data.exists() || data.child('by').val() === auth.uid)) : (data.child('by').val() === auth.uid || ${canLead}))`,
          '.validate': `${KEY('$oid')} && newData.hasChildren(['sp','n','lat','lng','t','by']) && newData.child('sp').isString() && newData.child('sp').val().length >= 1 && newData.child('sp').val().length <= 40 && newData.child('n').isNumber() && newData.child('n').val() >= 1 && newData.child('n').val() <= 999 && newData.child('lat').isNumber() && newData.child('lng').isNumber() && newData.child('t').isNumber() && newData.child('t').val() <= now + 60000 && (!newData.child('note').exists() || (newData.child('note').isString() && newData.child('note').val().length <= 200)) && (!newData.child('name').exists() || (newData.child('name').isString() && newData.child('name').val().length <= 60))`,
          // Fällt vilt: kind 'kill' med kön, ålder och skytt. En vanlig observation har kind 'obs' eller inget kind.
          kind: {'.validate': "newData.val() === 'obs' || newData.val() === 'kill'"},
          sex: {'.validate': "newData.val() === 'm' || newData.val() === 'f' || newData.val() === 'u'"},
          age: {'.validate': "newData.val() === 'ad' || newData.val() === 'juv' || newData.val() === 'u'"},
          shooter: {'.validate': 'newData.isString() && newData.val().length <= 60'}
        }
      }
    },
    // Deltagarnas utrustning för planeringen: vapen (hagel, kula eller båda) och om de behöver ett lättillgängligt pass.
    // Bara jaktledare och admin läser och skriver.
    gear: {
      '.read': canLead,
      '$uid': {
        '.write': `${canLead} || ${ownDelete}`,
        '.validate': `${KEY('$uid')} && newData.hasChildren(['name'])`,
        name: {'.validate': 'newData.isString() && newData.val().length <= 60'},
        gun: {'.validate': "newData.val() === 'hagel' || newData.val() === 'kula' || newData.val() === 'both'"},
        easy: {'.validate': 'newData.isBoolean()'},
        '$other': {'.validate': false}
      }
    },
    // Arkiv med tidigare viltobservationer för värmekartan. Utan namn: bara art, antal, plats, tid och jakt.
    // Bara jaktledare och admin läser och skriver (arkiveringen sker när en jakt avslutas eller tas bort).
    obsArchive: {
      '.read': canLead,
      '$oid': {
        '.write': canLead,
        '.validate': `${KEY('$oid')} && newData.hasChildren(['sp','n','lat','lng','t']) && newData.child('sp').isString() && newData.child('sp').val().length >= 1 && newData.child('sp').val().length <= 40 && newData.child('n').isNumber() && newData.child('n').val() >= 1 && newData.child('n').val() <= 999 && newData.child('lat').isNumber() && newData.child('lng').isNumber() && newData.child('t').isNumber() && newData.child('t').val() <= now + 60000`,
        sp: {'.validate': true}, n: {'.validate': true}, lat: {'.validate': true}, lng: {'.validate': true}, t: {'.validate': true},
        hid: {'.validate': 'newData.isString() && newData.val().length <= 40'},
        kind: {'.validate': "newData.val() === 'obs' || newData.val() === 'kill'"},
        '$other': {'.validate': false}
      }
    },
    // Fällt vilt för lagets statistik: art, antal, tid, skytt, kön, ålder och jakten. Ingen plats: den finns bara i obsArchive,
    // som bara jaktledare och admin läser. Alla medlemmar läser listan. Jaktledare och admin skriver: när en jakt avslutas,
    // när fällt vilt efterregistreras och när något rättas. Nyckeln är densamma som i obsArchive.
    kills: {
      '.read': isMember,
      '$kid': {
        '.write': canLead,
        '.validate': `${KEY('$kid')} && newData.hasChildren(['sp','n','t']) && newData.child('sp').isString() && newData.child('sp').val().length >= 1 && newData.child('sp').val().length <= 40 && newData.child('n').isNumber() && newData.child('n').val() >= 1 && newData.child('n').val() <= 999 && newData.child('n').val() % 1 === 0 && newData.child('t').isNumber() && newData.child('t').val() <= now + 60000`,
        sp: {'.validate': true}, n: {'.validate': true}, t: {'.validate': true},
        // Den som raderar sitt konto byter sitt namn (lagets namn på medlemmen) som skytt mot DELETED
        shooter: {'.write': `${isMember} && data.val() === ${me}.child('name').val() && newData.val() === '${DELETED}'`,
          '.validate': 'newData.isString() && newData.val().length >= 1 && newData.val().length <= 60'},
        sex: {'.validate': "newData.val() === 'm' || newData.val() === 'f' || newData.val() === 'u'"},
        age: {'.validate': "newData.val() === 'ad' || newData.val() === 'juv' || newData.val() === 'u'"},
        hid: {'.validate': 'newData.isString() && newData.val().length <= 40'},
        hunt: {'.validate': 'newData.isString() && newData.val().length <= 60'},
        '$other': {'.validate': false}
      }
    },
    // Tidigare jakter: namn, dag, start- och sluttid och vilka som deltog. Sparas när jakten avslutas, så att laget kan gå
    // tillbaka och se vilka som var med. Observationerna finns i obsArchive och fällt vilt i kills (samma hid).
    // Alla medlemmar läser. Jaktledare och admin skriver: när jakten avslutas, och när något rättas i efterhand.
    huntLog: {
      '.read': isMember,
      '$hid': {
        '.write': canLead,
        '.validate': `${KEY('$hid')} && newData.hasChildren(['name','day'])`,
        name: {'.validate': 'newData.isString() && newData.val().length >= 1 && newData.val().length <= 80'},
        day: {'.validate': "newData.isString() && newData.val().matches(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)"},
        starts: {'.validate': 'newData.isNumber()'},
        ends: {'.validate': 'newData.isNumber()'},
        people: {'$pk': {
          // Den som raderar sitt konto byter sitt namn i deltagarlistan mot DELETED
          '.write': `${isMember} && $pk === auth.uid && data.exists() && newData.child('name').val() === '${DELETED}' && newData.child('guest').val() === data.child('guest').val()`,
          '.validate': `${KEY('$pk')} && newData.hasChildren(['name'])`,
          name: {'.validate': 'newData.isString() && newData.val().length >= 1 && newData.val().length <= 60'},
          guest: {'.validate': 'newData.isBoolean()'},
          '$other': {'.validate': false}
        }},
        '$other': {'.validate': false}
      }
    },
    // Plan för en jakt: vem som står på vilket pass, förbjudna skjutriktningar per pass, såtar och vägar för
    // hundförare och drevkarlar. Görs innan jakten startar, så den kan läsas även före start: av lagets medlemmar
    // och av jaktens gäster. Bara jaktledare och admin ändrar den. Tas bort när jakten avslutas.
    huntPlan: {
      '.read': isMember,
      '$hid': {
        '.read': `${isGuest} && ${guest}.child('hid').val() === $hid`,
        '.write': `${canLead} && (${hunt}.exists() || !newData.exists())`,
        // Pass för hela jakten (när jakten inte är uppdelad i såtar) och förbjudna skjutriktningar (gäller i alla såtar).
        // ok: jaktledaren har godkänt placeringen trots en varning (lättillgängligt pass, hagel eller kula).
        stands: { '$pid': {
          '.write': planSelfOut(['no', 'ok']),
          '.validate': KEY('$pid'),
          who: {'.validate': 'newData.isString() && newData.val().length <= 60'},
          uid: {'.validate': 'newData.isString() && newData.val().length <= 128'},
          no: {'.validate': 'newData.isNumber() && newData.val() >= 0 && newData.val() <= 65535 && newData.val() % 1 === 0'},
          ok: {'.validate': 'newData.isBoolean()'},
          '$other': {'.validate': false}
        } },
        // Pass som alltid syns under jakten, även när ingen står där (lediga pass döljs annars när jakten pågår).
        show: { '$pid': {'.validate': `${KEY('$pid')} && newData.val() === true`} },
        // Såtar: en i taget, i ordningen ord. Varje såt har egna pass. done = när såten bröts.
        drives: { '$did': {
          '.validate': `${KEY('$did')} && newData.hasChildren(['name','ring'])`,
          name: {'.validate': 'newData.isString() && newData.val().length <= 60'},
          ring: {'.validate': 'newData.isString() && newData.val().length <= 20000'},
          ord: {'.validate': 'newData.isNumber() && newData.val() >= 0 && newData.val() <= 1000'},
          done: {'.validate': 'newData.isNumber() && newData.val() <= now + 60000'},
          // Samlingsplatsen efter såten: alla kallas dit när såten bryts
          meet: {'.validate': KEY('newData.val()')},
          pass: { '$pid': {
            '.write': planSelfOut(['ok']),
            '.validate': KEY('$pid'),
            who: {'.validate': 'newData.isString() && newData.val().length <= 60'},
            uid: {'.validate': 'newData.isString() && newData.val().length <= 128'},
            ok: {'.validate': 'newData.isBoolean()'},
            '$other': {'.validate': false}
          } },
          '$other': {'.validate': false}
        } },
        routes: { '$rid': {
          '.write': planSelfOut(['kind', 'pts', 'drive']),
          '.validate': `${KEY('$rid')} && newData.hasChildren(['kind','pts'])`,
          kind: {'.validate': "newData.val() === 'hund' || newData.val() === 'drev'"},
          who: {'.validate': 'newData.isString() && newData.val().length <= 60'},
          uid: {'.validate': 'newData.isString() && newData.val().length <= 128'},
          pts: {'.validate': 'newData.isString() && newData.val().length <= 20000'},
          drive: {'.validate': KEY('newData.val()')},
          '$other': {'.validate': false}
        } },
        // Samlingsplatser som jaktledaren kan kalla till
        meets: { '$mid': {
          '.validate': `${KEY('$mid')} && newData.hasChildren(['name','lat','lng'])`,
          name: {'.validate': 'newData.isString() && newData.val().length <= 60'},
          lat: {'.validate': 'newData.isNumber() && newData.val() >= -90 && newData.val() <= 90'},
          lng: {'.validate': 'newData.isNumber() && newData.val() >= -180 && newData.val() <= 180'},
          '$other': {'.validate': false}
        } },
        // Pågående eller senast brutna såt
        cur: {
          '.validate': "newData.hasChildren(['did','on','t'])",
          did: {'.validate': KEY('newData.val()')},
          on: {'.validate': 'newData.isBoolean()'},
          t: {'.validate': 'newData.isNumber() && newData.val() <= now + 60000'},
          '$other': {'.validate': false}
        },
        // Nästa såt, vald av jaktledaren (vilken såt som helst, även en bruten). Tas bort när en såt startar.
        next: {'.validate': KEY('newData.val()')},
        // Återsamling: en kopia av samlingsplatsen, så att den finns kvar även om platsen ändras
        call: {
          '.validate': "newData.hasChildren(['name','lat','lng','t'])",
          mid: {'.validate': KEY('newData.val()')},
          name: {'.validate': 'newData.isString() && newData.val().length <= 60'},
          lat: {'.validate': 'newData.isNumber() && newData.val() >= -90 && newData.val() <= 90'},
          lng: {'.validate': 'newData.isNumber() && newData.val() >= -180 && newData.val() <= 180'},
          t: {'.validate': 'newData.isNumber() && newData.val() <= now + 60000'},
          '$other': {'.validate': false}
        },
        '$other': {'.validate': false}
      }
    },
    // Vilka medlemmar som deltar i en jakt ("Jag deltar"). Hos den som deltar delas positionen automatiskt
    // medan jakten pågår. Laget ser vilka som deltar. Man svarar bara för sig själv. Tas bort när jakten avslutas.
    // Telefonnummer per jakt. Den som deltar och valt att dela lägger in sitt nummer. Bara jaktens deltagare
    // (medlemmar som svarat Jag deltar, och jaktens gäster) och jaktledare ser numren, och bara medan jakten pågår.
    huntPhone: {
      '$hid': {
        '.read': `${huntLive} && ${huntPart}`,
        '.write': cleanHunt,
        '$uid': {
          '.write': `${signed} && $uid === auth.uid && (!newData.exists() || (${hunt}.child('expires').val() > now && (${me}.exists() || (${isGuest} && ${guest}.child('hid').val() === $hid))))`,
          '.validate': `newData.hasChildren(['name','phone','t'])`,
          name: {'.validate': 'newData.isString() && newData.val().length <= 60'},
          phone: {'.validate': PHONE},
          t: {'.validate': 'newData.isNumber() && newData.val() <= now + 60000'},
          '$other': {'.validate': false}
        }
      }
    },
    huntRsvp: {
      '.read': isMember,
      '$hid': {
        // Jaktens gäster ser vilka som deltar, även före start, så att de vet vilka de ska träffa
        '.read': `${isGuest} && ${guest}.child('hid').val() === $hid`,
        '.write': `${canLead} && !newData.exists()`,
        '$uid': {
          '.write': `${signed} && (($uid === auth.uid && ${me}.exists() && ((${hunt}.exists() && ${invitedOk}) || !newData.exists())) || (${canLead} && !newData.exists()))`,
          '.validate': `newData.hasChildren(['name','t'])`,
          name: {'.validate': 'newData.isString() && newData.val().length <= 60'},
          t: {'.validate': 'newData.isNumber() && newData.val() <= now + 60000'},
          // Avböjt: {name, t, no:true}. Utan no betyder svaret att man deltar.
          no: {'.validate': 'newData.isBoolean()'},
          '$other': {'.validate': false}
        }
      }
    },
    // Publika nycklar för krypterade meddelanden, en per enhet: msgKeys/<uid>/<enhet> = {k, name, t, hid?}.
    // Lagets medlemmar och gäster läser dem (för att kunna kryptera till varandra). Var och en skriver bara sina egna.
    // En gäst märker sin nyckel med sin jakt. Jaktledare och admin kan ta bort nycklar (gästernas, när jakten avslutas).
    msgKeys: {
      '.read': `${isMember} || ${isGuest}`,
      '$uid': {
        '.write': `${signed} && (($uid === auth.uid && (${me}.exists() || ${isGuest})) || (${canLead} && !newData.exists()))`,
        '$did': {
          '.validate': `${KEY('$did')} && newData.hasChildren(['k','name','t']) && ($uid !== auth.uid || ${me}.exists() || newData.child('hid').val() === ${guest}.child('hid').val())`,
          k: {'.validate': 'newData.isString() && newData.val().length >= 40 && newData.val().length <= 200'},
          name: {'.validate': 'newData.isString() && newData.val().length <= 60'},
          t: {'.validate': 'newData.isNumber() && newData.val() <= now + 60000'},
          hid: {'.validate': 'newData.isString() && newData.val().length <= 40'},
          '$other': {'.validate': false}
        }
      }
    },
    // Krypterade meddelanden per jakt. Bara jaktens deltagare läser och skriver, och bara medan jakten pågår.
    // Innehållet är krypterat i webbläsaren till mottagarnas nycklar: databasen ser bara vem som skrivit till vem.
    // Ett meddelande kan inte ändras. Avsändaren tar bort sina egna, jaktledare och admin alla. Raderas när jakten avslutas.
    huntMsg: {
      '$hid': {
        '.read': `${huntPart} && ${huntLive}`,
        '.write': cleanHunt,
        '$mid': {
          '.write': `${signed} && ${huntLive} && (newData.exists() ? (${huntPart} && !data.exists() && newData.child('from').val() === auth.uid) : (data.child('from').val() === auth.uid || ${canLead}))`,
          '.validate': `${KEY('$mid')} && newData.hasChildren(['from','name','t','iv','ct','spk','keys']) && (newData.child('all').val() === true || newData.hasChild('to'))`,
          from: {'.validate': 'newData.isString()'},
          name: {'.validate': 'newData.isString() && newData.val().length <= 60'},
          t: {'.validate': 'newData.isNumber() && newData.val() <= now + 60000'},
          iv: {'.validate': 'newData.isString() && newData.val().length <= 40'},
          ct: {'.validate': 'newData.isString() && newData.val().length <= 8000'},
          spk: {'.validate': 'newData.isString() && newData.val().length <= 200'},
          all: {'.validate': 'newData.isBoolean()'},
          to: {'$uid': {'.validate': 'newData.val() === true'}},
          keys: {'$k': {'.validate': 'newData.isString() && newData.val().length <= 200'}},
          // Svar: vilket meddelande det svarar på (bara id:t, texten citeras från mottagarens egen kopia)
          re: {'.validate': `newData.isString() && ${KEY('newData.val()')}`},
          '$other': {'.validate': false}
        }
      }
    },
    // Incheckning på passet: huntCheck/<jakt>/<uid> = {pid, in, t, name}. Som positionerna: bara jaktens deltagare,
    // bara medan jakten pågår. Man checkar bara in sig själv, och bara på det pass man är tilldelad i jaktplanen:
    // för hela jakten (stands), eller i en såt när jakten har pass per såt (did = såten, drives/<did>/pass).
    huntCheck: {
      '$hid': {
        '.read': `${huntPart} && ${huntLive}`,
        '.write': cleanHunt,
        '$uid': {
          '.write': `(${signed} && $uid === auth.uid && ${huntLive} && ${huntPart}) || ${ownDelete}`,
          '.validate': `newData.hasChildren(['pid','in','t','name'])`,
          pid: {'.validate': `newData.isString() && newData.val().matches(/^[A-Za-z0-9_-]+$/) && newData.val().length <= 64 && (root.child(${G}+'/huntPlan/'+$hid+'/stands/'+newData.val()+'/uid').val() === auth.uid || (newData.parent().child('did').isString() && root.child(${G}+'/huntPlan/'+$hid+'/drives/'+newData.parent().child('did').val()+'/pass/'+newData.val()+'/uid').val() === auth.uid))`},
          did: {'.validate': `newData.isString() && ${KEY('newData.val()')}`},
          in: {'.validate': 'newData.isBoolean()'},
          t: {'.validate': 'newData.isNumber() && newData.val() <= now + 60000'},
          name: {'.validate': 'newData.isString() && newData.val().length <= 60'},
          '$other': {'.validate': false}
        }
      }
    },
    // Nödlarm: sos/<uid> = {t, name, lat, lng, acc}. Hela laget (medlemmar och giltiga gäster) läser, så att alla får larmet.
    // Man larmar bara för sig själv. Jaktledare och admin kan ta bort gamla larm.
    sos: {
      '.read': `${isMember} || ${isGuest}`,
      '$uid': {
        '.write': `${signed} && (($uid === auth.uid && (${me}.exists() || ${isGuest})) || (${canLead} && !newData.exists()))`,
        '.validate': `newData.hasChildren(['t','name'])`,
        t: {'.validate': 'newData.isNumber() && newData.val() <= now + 60000'},
        name: {'.validate': 'newData.isString() && newData.val().length <= 60'},
        lat: {'.validate': 'newData.isNumber() && newData.val() >= -90 && newData.val() <= 90'},
        lng: {'.validate': 'newData.isNumber() && newData.val() >= -180 && newData.val() <= 180'},
        acc: {'.validate': 'newData.isNumber() && newData.val() >= 0 && newData.val() <= 100000'},
        '$other': {'.validate': false}
      }
    },
    // Jaktens nyckel, som positioner och spår krypteras med. kid = nyckelns id: den första deltagaren som öppnar appen under
    // jakten skapar nyckeln och skriver id:t (en gång). Jaktledare och admin får byta nyckel, om den som har den inte hörs av.
    // w/<uid>/<enhet> = nyckeln krypterad till den enhetens publika meddelandenyckel (msgKeys), av en deltagare som har den.
    // En sådan post skrivs en gång per nyckel: den kan bara skrivas över med en ny nyckels id. Databasen ser aldrig nyckeln.
    huntKey: {
      '$hid': {
        '.read': `${huntPart} && ${huntOpen}`,
        '.write': cleanHunt,
        // Ett byte måste ange det gamla id:t i prev. Då kan två som skapar nyckeln samtidigt inte skriva över varandra.
        kid: {
          '.write': `${signed} && ${huntOpen} && ${huntPart} && newData.exists() && (!data.exists() || (${canLead} && !data.parent().child('lock').exists() && newData.parent().child('prev').val() === data.val()))`,
          '.validate': KID
        },
        prev: {'.write': `${signed} && ${huntOpen} && ${canLead} && !data.parent().child('lock').exists()`, '.validate': KID},
        // Halsbanden har fått nyckeln (sätts när pucken har konfigurerats): då kan nyckeln inte bytas, inte ens av en jaktledare.
        lock: {'.write': `${signed} && ${huntOpen} && ${huntPart} && !data.exists() && data.parent().child('kid').exists()`, '.validate': 'newData.val() === true'},
        w: {
          '$uid': {
            // Radera mitt konto (erase.js): man tar bort nyckeln som är krypterad till ens egna enheter
            '.write': ownDelete,
            '$did': {
              '.write': `${signed} && ${huntOpen} && ${huntPart} && newData.exists() && (!data.exists() || data.child('k').val() !== newData.child('k').val())`,
              '.validate': `${KEY('$did')} && newData.hasChildren(['k','by','spk','w']) && root.child(${G}+'/msgKeys/'+$uid+'/'+$did).exists() && newData.child('k').val() === newData.parent().parent().parent().child('kid').val()`,
              k: {'.validate': KID},
              by: {'.validate': 'newData.val() === auth.uid'},
              spk: {'.validate': 'newData.isString() && newData.val().length <= 200'},
              w: {'.validate': ENC(200)},
              '$other': {'.validate': false}
            }
          }
        },
        '$other': {'.validate': false}
      }
    },
    // Spår (tidigare positioner) per jakt, med samma åtkomst som positionerna. Varje punkt skrivs tillsammans med last = {k, t}
    // (nyckeln och tiden för den senaste punkten): en ny punkt måste vara den som last pekar på och komma minst 4 sekunder
    // efter den förra, och tiden får vara högst en timme gammal. Då blir det högst en punkt per skrivning och 4 sekunder,
    // så ingen kan fylla databasen.
    huntTrail: {
      '$hid': {
        '.read': `${huntPart} && ${huntLive}`,
        '.write': cleanHunt,
        '$uid': {
          '.write': `(${signed} && $uid === auth.uid && ${huntLive} && ((${me}.exists() && ${invitedOk}) || (${isGuest} && ${guest}.child('hid').val() === $hid))) || ${ownDelete}`,
          last: {
            '.validate': `newData.hasChildren(['k','t']) && newData.child('k').val() !== 'last' && newData.parent().child(newData.child('k').val()).child('t').val() === newData.child('t').val()`,
            k: {'.validate': `newData.isString() && ${KEY('newData.val()')}`},
            t: {'.validate': 'newData.isNumber()'},
            '$other': {'.validate': false}
          },
          '$pt': {
            '.validate': `${KEY('$pt')} && newData.hasChildren(['e','k','t']) && newData.parent().child('last/k').val() === $pt && newData.parent().child('last/t').val() === newData.child('t').val() && (!data.parent().child('last/t').exists() || newData.child('t').val() >= data.parent().child('last/t').val() + 4000)`,
            e: {'.validate': ENC(200)},
            k: {'.validate': KID},
            t: {'.validate': 'newData.isNumber() && newData.val() <= now + 60000 && newData.val() >= now - 3600000'},
            '$other': {'.validate': false}
          }
        }
      }
    }
  } }
} };
module.exports = rules;
if (require.main === module) { require('fs').writeFileSync(process.argv[2] || 'database.rules.json', JSON.stringify(rules, null, 2)); console.log('ok'); }
