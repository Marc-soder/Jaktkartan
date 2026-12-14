/* ---------- Radera mitt konto ----------
   För alla inloggade, även med Google. Allt om personen tas bort ur molnet: medlemskap, profil, svar, nycklar, SOS och
   egen jaktdata. I lagets historik (deltagare i huntLog, skytt i kills) byts namnet mot ERASE_DELETED, så att
   statistiken finns kvar. Sist raderas kontot i Firebase och appens uppgifter om kontot på enheten.
   Spärrat för appens ägare och för den som äger ett jaktlag: laget lämnas först över till en annan admin (eller tas bort).
   Firebase kräver en färsk inloggning för att radera ett konto, så Google frågas först, innan något raderas. */
const ERASE_DELETED = 'Raderad användare';
const eraseOwned = () => teamGroups().filter(g => g.meta && g.meta.owner === myUid());
function eraseKontoHtml(){
  if(cloud.status !== 'in' || !cloud.user) return '';
  return `<h3 class="sec">Radera mitt konto</h3><p class="note" style="margin-top:0">Ditt konto och allt om dig tas bort. I jaktlagens historik står det ${esc(ERASE_DELETED)} i stället för ditt namn.</p>
    <div class="btnrow"><button class="btn sm danger" type="button" data-erase="open">Radera mitt konto</button></div>`;
}
function eraseOpen(){
  const u = cloud.user; if(!u) return;
  if(!u.isAnonymous && cloud.owner === u.uid){
    openModal(`<h2>Radera mitt konto</h2><p>Du är ägare av den här Jaktkartan, och det kontot kan inte raderas i appen. Annars skulle appen bli utan ägare.</p>
      <div class="actions"><button class="btn grow" type="button" id="eraseClose">Stäng</button></div>`, m => m.querySelector('#eraseClose').addEventListener('click', closeModal));
    return;
  }
  const own = eraseOwned();
  if(own.length){
    openModal(`<h2>Radera mitt konto</h2><p>Du äger ${own.length === 1 ? 'jaktlaget' : 'jaktlagen'} ${own.map(g => `<b>${esc(gname(g))}</b>`).join(', ')}.
      Lämna över ${own.length === 1 ? 'laget' : 'varje lag'} till en annan admin under Medlemmar (Gör till ägare), eller ta bort ${own.length === 1 ? 'det' : 'dem'}, innan du raderar ditt konto.</p>
      <div class="actions"><button class="btn grow" type="button" id="eraseClose">Stäng</button></div>`, m => m.querySelector('#eraseClose').addEventListener('click', closeModal));
    return;
  }
  const teams = teamGroups().map(g => esc(gname(g)));
  openModal(`<h2>Radera mitt konto</h2>
    <p>Det här tas bort och går inte att ångra:</p>
    <ul class="steps"><li>Ditt medlemskap i ${teams.length ? teams.join(', ') : 'jaktlag och jakter'}</li><li>Ditt telefonnummer, dina svar på jakter, dina nödlarm och meddelandenycklar</li>
      <li>Dina positioner, spår och incheckningar, och ditt namn i jaktplaner</li><li>Ditt konto${u.isAnonymous ? '' : ' (' + esc(u.email || 'Google') + ')'}, och lagen, spåren och namnet som är sparade på den här enheten</li></ul>
    <p class="note">I lagens jaktlogg och statistik står det ${esc(ERASE_DELETED)} i stället för ditt namn. Nålar och områden du lagt in tillhör laget och finns kvar.</p>
    <form id="eraseForm"><label class="field"><span>Skriv RADERA för att bekräfta</span><input class="input" id="eraseWord" maxlength="10" autocomplete="off" autocapitalize="characters"></label>
    ${u.isAnonymous ? '' : '<p class="note" style="margin-top:0">Google ber dig logga in igen innan något raderas.</p>'}
    <div class="actions"><button class="btn danger grow" type="submit" id="eraseGo">Radera kontot</button><button class="btn ghost" type="button" id="eraseCancel">Avbryt</button></div></form>`, m => {
    m.querySelector('#eraseCancel').addEventListener('click', closeModal);
    m.querySelector('#eraseForm').addEventListener('submit', e => {
      e.preventDefault();
      if(m.querySelector('#eraseWord').value.trim().toUpperCase() !== 'RADERA'){ toast('Skriv RADERA för att bekräfta.'); return; }
      m.querySelector('#eraseGo').disabled = true;
      eraseDelete().finally(() => { const b = m.querySelector('#eraseGo'); if(b) b.disabled = false; });
    });
  });
}
/* Ny inloggning med samma Google-konto. Körs direkt från knapptrycket, annars kan webbläsaren stoppa rutan. */
function eraseReauth(u){
  if(u.isAnonymous) return Promise.resolve();
  if(NAT.on) return NAT.call('FirebaseAuthentication', 'signInWithGoogle', {skipNativeAuth:true}).then(r => {
    const t = r && r.credential && r.credential.idToken; if(!t) throw new Error('Ingen inloggning från Google');
    return u.reauthenticateWithCredential(firebase.auth.GoogleAuthProvider.credential(t));
  });
  return u.reauthenticateWithPopup(new firebase.auth.GoogleAuthProvider());
}
/* Skrivningarna för ett lag: sökväg → nytt värde. Allt skrivs i en enda uppdatering, så att antingen allt eller inget
   raderas. Reglerna prövar varje sökväg mot databasen som den var före uppdateringen, så medlemskapet gäller hela vägen. */
function eraseSteps(g, me){
  const G = `groups/${g.id}/`, steps = {}, del = p => { steps[G + p] = null; }, set = (p, v) => { steps[G + p] = v; };
  const unplan = p => { set(p + '/who', null); set(p + '/uid', null); };
  if(g.kind === 'member'){
    const name = ((g.members || {})[me] || {}).name;
    for(const [hid, l] of Object.entries(g.huntLog || {})) if(l && l.people && l.people[me]) set(`huntLog/${hid}/people/${me}/name`, ERASE_DELETED);
    if(name) for(const [kid, k] of Object.entries(g.kills || {})) if(k && k.shooter === name) set(`kills/${kid}/shooter`, ERASE_DELETED);
    for(const [hid, p] of Object.entries(g.huntPlan || {})){
      if(!p) continue;
      for(const [pid, s] of Object.entries(p.stands || {})) if(s && s.uid === me) unplan(`huntPlan/${hid}/stands/${pid}`);
      for(const [did, d] of Object.entries(p.drives || {})) for(const [pid, s] of Object.entries((d && d.pass) || {})) if(s && s.uid === me) unplan(`huntPlan/${hid}/drives/${did}/pass/${pid}`);
      for(const [rid, r] of Object.entries(p.routes || {})) if(r && r.uid === me) unplan(`huntPlan/${hid}/routes/${rid}`);
    }
    for(const [hid, rs] of Object.entries(g.huntRsvp || {})) if(rs && rs[me]) del(`huntRsvp/${hid}/${me}`);
    del(`gear/${me}`);
  }
  const now = Date.now();
  for(const [hid, h] of Object.entries(g.hunts || {})){
    // Pågår jakten (som reglerna räknar, med en minuts marginal): egna observationer behåller sin plats men får inget namn,
    // och egna meddelanden tas bort. Efter jakten får de inte skrivas, och de raderas när jakten avslutas.
    const live = !!h && h.expires > now + 60000 && !(h.starts > now);
    if(live) for(const [oid, o] of Object.entries((g.huntObs || {})[hid] || {})) if(o && o.by === me){
      if(o.name) set(`huntObs/${hid}/${oid}/name`, ERASE_DELETED);
      if(o.shooter && o.shooter === o.name) set(`huntObs/${hid}/${oid}/shooter`, ERASE_DELETED);
    }
    if(live) for(const [mid, x] of Object.entries((g.huntMsg || {})[hid] || {})) if(x && x.from === me) del(`huntMsg/${hid}/${mid}`);
    for(const k of ['huntPos', 'huntTrail', 'huntCheck', 'huntPhone']) del(`${k}/${hid}/${me}`);
    del(`huntKey/${hid}/w/${me}`);   // jaktens nyckel, krypterad till mina enheter
  }
  del(`sos/${me}`); del(`msgKeys/${me}`);
  del(g.kind === 'member' ? `members/${me}` : `guests/${me}`);
  return steps;
}
let eraseBusy = false;
async function eraseDelete(){
  const u = fb && fb.auth.currentUser; if(!u || eraseBusy) return;
  eraseBusy = true;
  try {
    try { await eraseReauth(u); }
    catch(e){ toast(e && e.code === 'auth/user-mismatch' ? `Logga in med samma Google-konto (${u.email || 'som förut'}). Inget har raderats.` : 'Inloggningen avbröts. Inget har raderats.', 6000); return; }
    const me = u.uid, up = {};
    stopSharing();
    for(const g of Object.values(cloud.groups)) Object.assign(up, eraseSteps(g, me));
    for(const gid of Object.keys(cloud.pend || {})) up[`groups/${gid}/requests/${me}`] = null;
    up[`profiles/${me}`] = null; up[`userGroups/${me}`] = null;
    // Provperiodens namn tas bort. Starttiden kan inte tas bort (reglerna), och betalningar (billing) behålls för bokföringen.
    if(!u.isAnonymous) up[`trials/${me}/name`] = null;
    try { await fb.db.ref().update(up); }
    catch(e){ toast('Det gick inte att radera. Inget har ändrats. Kontrollera nätverket och försök igen.', 7000); return; }
    eraseLocalClear(me);
    try { await u.delete(); }
    catch(e){ toast('Dina uppgifter är raderade, men kontot kunde inte tas bort. Logga in och försök igen.', 7000); natLogout(); fb.auth.signOut().catch(() => {}); return; }
    natLogout();
    closeModal(); setTab('konto');
    toast('Ditt konto är raderat.', 5000);
  } finally { eraseBusy = false; }
}
/* Det som appen sparat på enheten om kontot. Egna nålar och områden, kartrutor och Mina dokument ligger kvar. */
function eraseLocalClear(me){
  tcClear();
  for(const k of [NAMEKEY, TRAIL_KEY, LMKEY, 'jk.phonePub.' + me, 'jk.msgRead.' + me, 'jk.huntInv.' + me, phoneKey(me)]) try { localStorage.removeItem(k); } catch(e){}
  if(NAT.on) natRemindersClear();
  msgKeyP = null; if(msgCryptoOk()) idbReq('readwrite', s => s.delete('me')).catch(() => {});
}
$('#paneKonto').addEventListener('click', e => { const b = e.target.closest('[data-erase]'); if(b && b.dataset.erase === 'open') eraseOpen(); });
