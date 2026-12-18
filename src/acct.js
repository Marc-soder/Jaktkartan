/* ---------- Konto: provperiod och betalning per användare ----------
   Provperioden (30 dagar) startar vid första inloggningen med Google: appen skriver trials/<uid>/start med serverns tid,
   och reglerna tillåter det bara en gång. billing/<uid> (nivå, halsband, betalt till) skrivs bara av appens ägare, för
   hand under Användare i Mitt konto (senare av servern när betalning kopplas in).
   Appens ägare får ingen provperiod och har alltid full behörighet, oavsett trials och billing.
   Testare (testers/<uid> = true, sätts av ägaren) får jaktsimulatorn och svampkartan, som annars bara ägaren ser. */
const ACCT_TRIAL_MS = 30 * 864e5;   // samma som TRIAL_MS i src/rules.js
const ACCT_LEVELS = {normal:'Vanlig', dog:'Hundförare'};
const acct = {uid:null, trial:undefined, billing:undefined, tester:false, refs:[], adm:null, admRefs:[], writing:false};

const acctIsOwner = () => !!cloud.user && !cloud.user.isAnonymous && !!cloud.owner && cloud.owner === cloud.user.uid;
/* Ägaren och testare. tester sätts bara från Firebase, efter inloggning med Google (acctStart). */
const acctIsTester = () => acctIsOwner() || acct.tester === true;
const acctPaid = b => !!b && typeof b.until === 'number' && b.until > Date.now();
const acctTrialEnd = t => t && typeof t.start === 'number' ? t.start + ACCT_TRIAL_MS : 0;
const acctDate = t => { const d = new Date(t); return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
const acctDays = ms => Math.max(1, Math.ceil(ms / 864e5));
/* Får skapa jaktlag: ägaren alltid, de ägaren godkänt som skapare, betalande och de som har provperiod kvar. */
function acctCanCreate(){
  if(!cloud.user || cloud.user.isAnonymous) return false;
  return acctIsOwner() || cloud.creator || acctPaid(acct.billing) || acctTrialEnd(acct.trial) > Date.now();
}

function acctStop(){
  acct.refs.concat(acct.admRefs).forEach(r => r.off()); acct.refs = []; acct.admRefs = [];
  acct.uid = null; acct.trial = undefined; acct.billing = undefined; acct.tester = false; acct.adm = null; acct.writing = false;
}
function acctStart(user){
  acctStop();
  if(!user || user.isAnonymous) return;
  acct.uid = user.uid;
  const tr = fb.db.ref('trials/' + user.uid), bi = fb.db.ref('billing/' + user.uid), te = fb.db.ref('testers/' + user.uid);
  acct.refs.push(tr, bi, te);
  tr.on('value', s => { acct.trial = s.val() || null; acctEnsure(); scheduleRender(); }, () => {});
  bi.on('value', s => { acct.billing = s.val() || null; scheduleRender(); }, () => {});
  te.on('value', s => { acct.tester = s.val() === true; scheduleRender(); }, () => {});
}
/* Anropas när provperioden eller ägaren har lästs in. Ägaren måste vara känd först: den första som loggar in blir
   ägare och ska inte få någon provperiod. */
function acctEnsure(){
  const u = cloud.user; if(!u || u.isAnonymous || u.uid !== acct.uid || acct.trial === undefined || !cloud.owner || eraseBusy) return;   // eraseBusy: kontot raderas
  acctAdmin();
  if(acctIsOwner() || acct.writing) return;
  const name = String(myName()).slice(0, 80), up = {};
  if(acct.trial === null) up.start = {'.sv':'timestamp'};
  if(name && (!acct.trial || acct.trial.name !== name)) up.name = name;
  if(!Object.keys(up).length) return;
  acct.writing = true;
  fb.db.ref('trials/' + u.uid).update(up).catch(() => {}).then(() => { acct.writing = false; });
}
/* Ägaren lyssnar på alla användare (provperioder, betalningar, godkända skapare och testare). */
function acctAdmin(){
  if(!acctIsOwner()){ acct.admRefs.forEach(r => r.off()); acct.admRefs = []; acct.adm = null; return; }
  if(acct.admRefs.length) return;
  acct.adm = {trials:{}, billing:{}, creators:{}, testers:{}};
  for(const k of ['trials', 'billing', 'creators', 'testers']){
    const r = fb.db.ref(k); acct.admRefs.push(r);
    r.on('value', s => { if(acct.adm){ acct.adm[k] = s.val() || {}; scheduleRender(); } }, () => {});
  }
}

function acctLevelText(b){ return `${ACCT_LEVELS[b.level] || 'Vanlig'}${b.collars ? `, ${b.collars === 1 ? 'ett halsband' : b.collars + ' halsband'}` : ''}`; }
/* Status för en användare, som text */
function acctStatus(trial, billing, creator){
  const now = Date.now(), end = acctTrialEnd(trial);
  if(creator) return {ok:true, txt:'Aktiverad utan slutdatum'};
  if(acctPaid(billing)) return {ok:true, txt:`${acctLevelText(billing)}. Betalt till ${acctDate(billing.until)}`};
  if(end > now) return {ok:true, trial:true, txt:`Provperiod, ${acctDays(end - now)} dagar kvar (till ${acctDate(end)})`};
  if(billing && billing.until) return {ok:false, txt:`Betalningen gick ut ${acctDate(billing.until)}`};
  if(end) return {ok:false, txt:`Provperioden slutade ${acctDate(end)}`};
  return {ok:false, txt:'Ingen provperiod än'};
}
/* Rutan Ditt konto i Mitt konto */
function acctKontoHtml(){
  const u = cloud.user; if(cloud.status !== 'in' || !u || u.isAnonymous) return '';
  if(acctIsOwner()) return `<h3 class="sec">Ditt konto</h3><p class="note" style="margin-top:0">Du är ägare av appen och har alltid full behörighet.</p>` + acctAdminHtml();
  if(acct.trial === undefined || acct.billing === undefined) return '';
  const st = acctStatus(acct.trial, acct.billing, cloud.creator);
  return `<h3 class="sec">Ditt konto</h3><p class="note" style="margin-top:0" id="acctStatus">${esc(st.txt)}.${st.ok ? (st.trial ? ' Under provperioden kan du skapa egna jaktlag.' : '') : ' Du kan fortfarande gå med i jaktlag och jakter med en kod, men inte skapa nya jaktlag. Kontakta Hayabusa Hunting för att aktivera kontot.'}</p>`;
}
/* Texten i Jakt när man inte får skapa jaktlag */
function acctNoCreateNote(){
  if(acctIsOwner() || cloud.creator) return '';
  if(acct.trial === undefined || acct.billing === undefined || !cloud.owner) return '<p class="note">Kontrollerar ditt konto …</p>';
  return '<p class="note">Provperioden är slut, så du kan inte skapa nya jaktlag. Du går med i ett lag eller en jakt med en kod. Se Mitt konto.</p>';
}
/* Ägarens lista över användare */
function acctAdminHtml(){
  const a = acct.adm; if(!a) return '';
  const ids = [...new Set([...Object.keys(a.trials), ...Object.keys(a.billing), ...Object.keys(a.creators).filter(k => a.creators[k] === true), ...Object.keys(a.testers).filter(k => a.testers[k] === true)])].filter(k => k !== cloud.owner);
  const name = k => (a.trials[k] && a.trials[k].name) || `Okänd (${k.slice(0, 6)})`;
  ids.sort((x, y) => name(x).localeCompare(name(y), 'sv'));
  const rows = ids.map(k => { const st = acctStatus(a.trials[k], a.billing[k], a.creators[k] === true);
    return `<div class="frow"><span class="fname">${esc(name(k))}<br><span class="small ${st.ok ? 'muted' : ''}">${esc(st.txt)}</span>${a.testers[k] === true ? '<span class="tag">Testare</span>' : ''}</span><button class="btn sm" type="button" data-acct="edit" data-u="${esc(k)}">${acctPaid(a.billing[k]) ? 'Ändra' : 'Aktivera'}</button></div>`; }).join('');
  return `<h3 class="sec">Användare</h3>${rows || '<p class="note" style="margin-top:0">Inga andra användare har loggat in än.</p>'}
    <p class="note">Användare syns här efter sin första inloggning med Google. Aktivera dem som har betalat. Testare får jaktsimulatorn och svampkartan.</p>`;
}
const acctDayEnd = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 23, 59, 59).getTime(); };
function acctEdit(k){
  const a = acct.adm; if(!a || !acctIsOwner()) return;
  const b = a.billing[k] || null, t = a.trials[k] || {}, from = Math.max(Date.now(), acctPaid(b) ? b.until : 0);
  const d = new Date(from); d.setFullYear(d.getFullYear() + 1);
  const until = acctPaid(b) ? isoOf(new Date(b.until)) : isoOf(d);
  openModal(`<h2>${esc(t.name || 'Användare')}</h2>
    <label class="checkline"><input type="checkbox" id="acTester" ${a.testers[k] === true ? 'checked' : ''}><span><b>Testare</b><br><span class="small muted">Får jaktsimulatorn och svampkartan. Sparas direkt.</span></span></label>
    <label class="field"><span>Nivå</span><select class="input" id="acLevel">${Object.entries(ACCT_LEVELS).map(([v, n]) => `<option value="${v}" ${(b ? b.level : 'normal') === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    <label class="field"><span>Antal halsband</span><input class="input" id="acCollars" type="number" inputmode="numeric" min="0" max="20" step="1" value="${b ? (b.collars || 0) : 0}"></label>
    <label class="field"><span>Betalt till och med</span><input class="input" id="acUntil" type="date" value="${until}"></label>
    ${acctPaid(b) ? `<p class="note" style="margin-top:6px">Förläng ett år: välj ${esc(acctDate(new Date(b.until).setFullYear(new Date(b.until).getFullYear() + 1)))}.</p>` : ''}
    <div class="actions"><button class="btn primary grow" type="button" id="acOk">Spara</button>${b ? '<button class="btn danger" type="button" id="acDel">Ta bort</button>' : ''}<button class="btn ghost" type="button" id="acCancel">Avbryt</button></div>`, m => {
    const lv = m.querySelector('#acLevel'), co = m.querySelector('#acCollars'), te = m.querySelector('#acTester');
    // Testare sparas för sig, så att kryssrutan inte aktiverar någon betalning
    te.addEventListener('change', () => { const on = te.checked; te.disabled = true;
      (on ? fb.db.ref('testers/' + k).set(true) : fb.db.ref('testers/' + k).remove())
        .then(() => toast(on ? 'Är nu testare.' : 'Är inte längre testare.'), e => { te.checked = !on; fail()(e); })
        .then(() => { te.disabled = false; }); });
    lv.addEventListener('change', () => { if(lv.value === 'dog' && !+co.value) co.value = 1; });
    m.querySelector('#acCancel').addEventListener('click', closeModal);
    if(b) m.querySelector('#acDel').addEventListener('click', e => confirmClick(e.currentTarget, 'Tryck igen för att ta bort', () =>
      fb.db.ref('billing/' + k).remove().then(() => { closeModal(); toast('Aktiveringen är borttagen.'); }).catch(fail())));
    m.querySelector('#acOk').addEventListener('click', () => {
      const collars = Number(co.value), u = m.querySelector('#acUntil').value;
      if(!Number.isInteger(collars) || collars < 0 || collars > 20){ toast('Antal halsband: ett heltal 0–20.'); return; }
      if(!/^\d{4}-\d{2}-\d{2}$/.test(u)){ toast('Välj ett datum.'); return; }
      const rec = {level:lv.value === 'dog' ? 'dog' : 'normal', until:acctDayEnd(u), t:Date.now()};
      if(collars) rec.collars = collars;
      fb.db.ref('billing/' + k).set(rec).then(() => { closeModal(); toast(rec.until > Date.now() ? `Aktiverad till ${acctDate(rec.until)}.` : 'Sparat. Datumet har redan passerat.'); }).catch(fail());
    });
  });
}
$('#paneKonto').addEventListener('click', e => {
  const b = e.target.closest('[data-acct]'); if(!b) return;
  if(b.dataset.acct === 'edit') acctEdit(b.dataset.u);
});
