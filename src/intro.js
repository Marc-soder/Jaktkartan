/* ---------- Introduktion ----------
   Sidomenyn → Introduktion. Visas av sig själv första gången appen startas på enheten (INTRO_KEY i localStorage),
   utom när appen öppnas med en inbjudningslänk (då visas Mitt konto med koden, och introduktionen nästa gång).
   Kort om inställningarna som behövs och hur appen används. Texten ska stämma med koden: ändras ett flöde, ändra här också.
   Status (✓) visas för det som sidan kan se: inloggning, aviseringar och kontot hos Lantmäteriet. */
const INTRO_KEY = 'jk.intro';
// Testerna sätter window.__jkIntroSeen i stället för att skriva i localStorage när sidan laddas (se tests/offline.py).
function introFirst(){ if(window.__jkIntroSeen || lsGet(INTRO_KEY)) return false; lsSet(INTRO_KEY, '1'); return true; }
/* Aviseringar: 'ok' (tillåtna), 'ask' (telefonen eller webbläsaren kan fråga: knappen Tillåt aviseringar fungerar),
   'off' (nekade: webbläsaren frågar aldrig igen, och Android högst en gång till, så det ändras i inställningarna)
   eller 'none' (webbläsaren saknar aviseringar, till exempel Safari på iPhone när sidan inte ligger på hemskärmen). */
function introNotif(){
  if(NAT.on) return NAT.notif === 'granted' ? 'ok' : NAT.has('LocalNotifications') ? (NAT.notif === 'denied' ? 'off' : 'ask') : 'none';
  try { if(!window.Notification) return 'none'; const p = Notification.permission; return p === 'granted' ? 'ok' : p === 'denied' ? 'off' : 'ask'; } catch(e){ return 'none'; }
}
function introNotifText(){
  const why = 'Då når nödlarm och meddelanden dig även när appen ligger i bakgrunden.' + (NAT.on ? ' Appen påminner också när en jakt du deltar i startar.' : '');
  const fix = NAT.on ? 'Inställningar → Appar → Hayabusa Hunting → <b>Aviseringar</b>' : 'webbläsarens inställningar för sidan (låset vid adressen) → <b>Aviseringar</b>';
  const st = introNotif();
  if(st === 'ok') return `${why} Vill du stänga av dem: ${fix}.`;
  if(st === 'ask') return `${why} Tryck på knappen och välj <b>Tillåt</b> när ${NAT.on ? 'telefonen' : 'webbläsaren'} frågar.
    <div class="btnrow" style="margin-top:6px"><button class="btn sm" type="button" data-in="notif">Tillåt aviseringar</button></div>`;
  // Android frågar högst två gånger, sedan bara via inställningarna. Webbläsaren frågar aldrig igen efter ett nej.
  if(st === 'off') return `${why} Du har nekat aviseringar. Slå på dem under ${fix}.${NAT.on ? `
    <div class="btnrow" style="margin-top:6px"><button class="btn sm" type="button" data-in="notif">Fråga igen</button></div>` : ''}`;
  return `${why} Den här webbläsaren kan inte visa aviseringar. På <b>iPhone</b> fungerar de bara när sidan är tillagd på hemskärmen (Dela → Lägg till på hemskärmen) och öppnas därifrån.`;
}
function introItem(title, where, body, ok){
  return `<div class="in-item"><div class="in-h"><b>${title}</b>${where ? `<span class="in-where">${where}</span>` : ''}${ok ? `<span class="in-ok">✓ ${ok}</span>` : ''}</div><div class="in-b">${body}</div></div>`;
}
function renderIntro(){
  const pane = $('#paneIntro'); if(!pane) return;
  const inn = cloud.status === 'in' && cloud.user;
  const app = NAT.on;
  const set = [
    introItem('Inloggning', '', 'Menyn → <b>Mitt konto</b> → <b>Logga in med Google</b>. Det behövs för att vara med i ett jaktlag. Har du bara fått en jaktkod går du med som <b>gäst</b>: då gäller åtkomsten bara den jakten.',
      inn ? (cloud.user.isAnonymous ? 'Gäst' : 'Inloggad') : ''),
    introItem('Platsåtkomst', '', 'Tillåt platsen när telefonen frågar. I <b>webbläsaren</b>: Tillåt för sidan. I <b>Android-appen</b>: välj <b>Exakt</b> och <b>När appen används</b>. Det räcker, för appen delar positionen med släckt skärm så länge aviseringen <b>Hayabusa Hunting delar din position</b> syns. <b>Tillåt alltid</b> behövs inte.'),
    introItem('Batteri', 'Android-appen', 'Inställningar → Appar → Hayabusa Hunting → Batteri → <b>Obegränsad</b> (heter ibland Ingen begränsning eller Optimera inte). Annars stänger telefonen appen efter en stund med släckt skärm, och positionen slutar delas. Samsung: Hayabusa Hunting får inte ligga under Appar i viloläge.'),
    introItem('Aviseringar', '', introNotifText(), introNotif() === 'ok' ? 'Tillåtna' : ''),
    introItem('Rörelse och kompass', 'Webbläsaren', 'Kompassen, och varningen när telefonen pekar mot en förbjuden skjutriktning, behöver rörelse och orientering. På <b>iPhone</b> frågar Safari första gången du trycker på kompassen eller positionsknappen: tryck <b>Tillåt</b>. Kommer ingen riktning: tillåt rörelsesensorer för sidan i webbläsarens inställningar.'),
    introItem('Skärmen på och Fickläge', 'Webbläsaren och iPhone', 'I webbläsaren slutar positionen att delas när skärmen släcks eller du byter app. Sidan håller skärmen tänd medan du delar. Lås inte telefonen: tryck <b>Fickläge</b> (månen på kartan), så blir skärmen svart och tål tryck i fickan. Dra åt höger för att låsa upp. Android-appen behöver inte detta.'),
    introItem('Lantmäteriets karta', 'Om du vill', 'Kartlager → <b>Kartor offline</b>. Kräver ett eget, kostnadsfritt konto hos Lantmäteriet (Geotorget), som bara sparas på enheten. Ladda ned jaktmarken, så syns kartan utan täckning.', lmCred() ? 'Konto inlagt' : '')
  ];
  const use = [
    introItem('Gå med i laget', '', 'Menyn → <b>Jakt</b> → <b>Gå med med kod</b>. Koden får du av en admin i laget, som ibland måste godkänna dig först.'),
    introItem('Områden och pass', '', 'Tryck på laget i menyn. Under <b>Områden</b> finns lagets marker. Passen är nålar på kartan: tryck på en nål för att se mer, och navigera dit.'),
    introItem('Svara på jaktinbjudan', '', 'Nya jakter syns under <b>Jakt</b> och i <b>Kalender</b>. Tryck <b>Jag deltar</b> eller <b>Avböj</b>.'),
    introItem('Dela position', '', 'Har du svarat Jag deltar delas positionen av sig själv medan jakten pågår. Reglaget <b>Dela min position</b> finns i lagets flik Jakt. Bara jaktens deltagare ser positionerna.'),
    introItem('Checka in på passet', '', `Du checkas in när du är inom ${CHECK_IN} m från ditt pass, eller trycker <b>Jag är på passet</b>. Går du därifrån: <b>Lämnar passet</b>. Jaktledaren ser vilka som är på plats.`),
    introItem('Meddelanden och SOS', '', 'Fliken <b>Chatt</b> i laget, och klockan på kartan när något är oläst. Meddelandena är krypterade och syns bara för jaktens deltagare. <b>SOS</b> på kartan skickar ett nödlarm med din position till laget. Ring alltid 112 vid fara.'),
    introItem('Observationer och fällt vilt', '', 'Under jakten: tryck på kikaren på kartan och välj <b>Viltobservation</b> eller <b>Fällt vilt</b>. Alla i jakten ser dem i jaktkortet.'),
    introItem('För jaktledaren', '', 'Lagets flik <b>Planera</b> → <b>Ny jakt</b>: dag, vilt, områden och vilka som bjuds in. I planeringen ritar du såtar, väljer pass för varje såt, placerar skyttar på kartan, sätter skjutriktningar och ritar vägar för hundförare och drevkarlar. Under jakten startar och bryter du såtar, väljer nästa såt och kallar till återsamling, direkt i jaktkortet. <b>Jaktkoden</b> ger gäster tillfällig åtkomst.')
  ];
  const html = `<p class="in-lead">Hayabusa Hunting är jaktlagets gemensamma karta: områden, pass, jakter, positioner och meddelanden. Gör inställningarna en gång, så fungerar den som den ska i skogen.</p>
    <h3 class="sec">Inställningar${app ? ' <span class="tag">Android-appen</span>' : ''}</h3>${set.join('')}
    <div class="btnrow"><button class="btn sm" type="button" data-in="konto">Mitt konto</button><button class="btn sm" type="button" data-in="offline">Kartor offline</button></div>
    <h3 class="sec">Så använder du appen</h3>${use.join('')}
    <div class="btnrow" style="margin-top:14px"><button class="btn primary" type="button" data-in="go">Kom igång</button></div>
    <p class="note">Introduktionen finns kvar i menyn.</p>`;
  if(pane._html !== html){ pane.innerHTML = html; pane._html = html; }
}
$('#paneIntro').addEventListener('click', e => {
  const b = e.target.closest('[data-in]'); if(!b) return;
  const k = b.dataset.in;
  if(k === 'konto') setTab('konto');
  else if(k === 'offline') openOffline();
  else if(k === 'notif'){
    if(NAT.on) natNotifPerm().then(renderIntro);
    else { try { Notification.requestPermission().then(() => { renderIntro(); renderJakt(); }); } catch(er){} }
  }
  else setTab(cloud.status === 'in' ? 'jakt' : 'konto');
});
