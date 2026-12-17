/* ---------- Meshtastic ----------
   Meddelanden, nödlarm och min position kan skickas via en Meshtastic-radio, där det saknas mobiltäckning.
   Är radion ansluten till Hayabusa Hunting över Bluetooth (se meshradio.js) skickas och läses meddelandena här.
   Annars öppnar Hayabusa Hunting Meshtastic-appen med texten ifylld i kanalens konversation, och man trycker Skicka där
   (Meshtastic-appen har sedan version 2.8.0 inget gränssnitt som andra appar kan skicka genom).
   Länken: meshtastic://meshtastic/messages?contactKey=<kanal>^all&message=<text>
   Ett meddelande får vara högst 200 byte (Meshtastic-appens gräns), så å, ä, ö och emoji räknas som flera tecken.
   Inställningen sparas bara på enheten: state.settings.mesh = {on, ch (kanal 0–7), via ('net' eller 'mesh'), dev (radion)}. */
const MESH_MAX = 200;
const MESH = {force:false, timer:null, sosMesh:false};
const meshAvail = () => MESH.force || (typeof NAT !== 'undefined' && NAT.on) || /Android/i.test(navigator.userAgent || '');
const meshCfg = () => Object.assign({on:false, ch:0, via:'net'}, state.settings.mesh || {});
const meshOn = () => meshAvail() && !!meshCfg().on;
const meshVia = () => meshOn() && meshCfg().via === 'mesh';
function meshSet(v){ state.settings.mesh = Object.assign(meshCfg(), v); save(); }
const utf8Len = s => new TextEncoder().encode(s).length;
/* Kortar texten så att den ryms i ett Meshtastic-meddelande. Klipper hela tecken, aldrig mitt i en emoji. */
function meshFit(s, max){
  max = max || MESH_MAX; if(utf8Len(s) <= max) return s;
  const a = Array.from(s); while(a.length && utf8Len(a.join('') + '…') > max) a.pop();
  return a.join('') + '…';
}
const meshKey = ch => (ch == null ? meshCfg().ch : ch) + '^all';
const meshUrl = (text, ch) => `meshtastic://meshtastic/messages?contactKey=${encodeURIComponent(meshKey(ch))}&message=${encodeURIComponent(meshFit(text))}`;
/* Öppnar Meshtastic-appen med texten. Måste anropas direkt i ett tryck, annars stoppar webbläsaren länken. */
function meshOpen(text){
  const a = document.createElement('a');
  a.href = meshUrl(text); a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  clearTimeout(MESH.timer);
  // Byter man inte till Meshtastic-appen inom en stund fanns den troligen inte
  MESH.timer = setTimeout(() => { if(!document.hidden) toast('Öppnades inte Meshtastic? Kontrollera att Meshtastic-appen är installerad och uppdaterad.', 7000); }, 2500);
}
document.addEventListener('visibilitychange', () => { if(document.hidden) clearTimeout(MESH.timer); });
const meshChName = ch => ch == 0 ? 'kanal 0 (primär)' : 'kanal ' + ch;

/* Position som text: grader, SWEREF 99 TM (som räddningstjänsten använder) och en kartlänk. */
function meshPosText(p){
  if(!p) return 'Positionen är okänd.';
  const s = toSweref99TM(p.lat, p.lng), la = p.lat.toFixed(5), ln = p.lng.toFixed(5);
  return `${la}, ${ln}${p.acc ? ` (±${Math.round(p.acc)} m)` : ''} SWEREF N ${Math.round(s.N)} E ${Math.round(s.E)} https://maps.google.com/?q=${la},${ln}`;
}
const meshName = () => Array.from(myName()).slice(0, 20).join('');
const meshPos = () => myPos || null;
const meshSosText = () => meshFit(`SOS! ${meshName()} behöver hjälp, kl. ${fmtClock(Date.now())}. ${meshPosText(meshPos())} Ring 112 vid fara.`);
const meshOkText = () => meshFit(`OK: ${meshName()} behöver inte längre hjälp. Nödlarmet är avbrutet.`);
const meshMeText = () => meshFit(`Position ${meshName()} kl. ${fmtClock(Date.now())}: ${meshPosText(meshPos())}`);

/* Skicka min position via Meshtastic. Utan känd position skickas inget. */
function meshSendPos(){
  if(!meshPos()){ toast('Din position är inte känd än. Tryck på Min position och vänta på GPS:en.', 6000); if(typeof locate === 'function') locate(false); return; }
  if(mrOn()){ if(mrSend(meshMeText())) toast(`Din position skickas via radion till ${mrToText(mrTo())}.`, 4000); return; }
  meshOpen(meshMeText());
  toast('Meshtastic öppnas med din position. Tryck Skicka där.', 5000);
}
/* Skicka en text via Meshtastic: via den anslutna radion, annars med Meshtastic-appen. Svarar false om texten är för lång. */
function meshSendText(text){
  if(mrOn()) return mrSend(text);
  const n = utf8Len(text);
  if(n > MESH_MAX){ toast(`För långt för Meshtastic: högst ${MESH_MAX} byte, texten är ${n}. Å, ä, ö räknas som två. Korta texten.`, 7000); return false; }
  meshOpen(text);
  toast('Meshtastic öppnas med meddelandet. Tryck Skicka där.', 5000);
  return true;
}

/* Inställningen under Mitt konto */
function meshKontoHtml(){
  if(!meshAvail()) return '';
  const c = meshCfg();
  return `<h3 class="sec">Meshtastic</h3>
    <label class="checkline"><input type="checkbox" id="meshOn"${c.on ? ' checked' : ''}><span>Jag har en Meshtastic-radio<br><span class="small muted">Då kan du välja att skicka meddelanden, nödlarm och din position via radion, till exempel där det saknas täckning.</span></span></label>
    ${c.on ? `${mrKontoHtml()}<label class="field"><span>Kanal i Meshtastic</span><select class="input" id="meshCh">${[0, 1, 2, 3, 4, 5, 6, 7].filter(i => !mrOn() || MR.chans[i] || i === +c.ch).map(i => `<option value="${i}"${i === +c.ch ? ' selected' : ''}>${esc(mrOn() ? mrChName(i) : meshChName(i))}</option>`).join('')}</select></label>
    <label class="checkline"><input type="checkbox" id="meshMap"${c.map !== false ? ' checked' : ''}><span>Visa radioenheternas positioner på kartan<br><span class="small muted">Radioenheter med GPS skickar sin position själva. De visas blågröna, med kortnamnet, och bara under en pågående jakt som du deltar i, precis som jaktlagets positioner.</span></span></label>
    <div class="btnrow"><button class="btn sm" type="button" data-mesh="pos">Skicka min position via Meshtastic</button></div>
    <p class="note" style="margin-top:4px">Alla i laget som ska få meddelandena behöver en radio på samma kanal. Högst ${MESH_MAX} byte per meddelande: å, ä och ö räknas som två.</p>` : ''}`;
}
$('#paneKonto').addEventListener('change', e => {
  if(e.target.id === 'meshOn'){ meshSet({on:e.target.checked}); mrMapRender(); if(!e.target.checked) mrClose(true); else if(mrDev() && typeof NAT !== 'undefined' && NAT.has('BluetoothLe')) mrConnect(); renderJakt(); renderSos(); meshRender(); }
  else if(e.target.id === 'meshCh'){ meshSet({ch:+e.target.value || 0}); renderJakt(); }
  else if(e.target.id === 'meshMap'){ meshSet({map:e.target.checked}); mrMapRender(); }
});
$('#paneKonto').addEventListener('click', e => {
  const b = e.target.closest('[data-mesh]'); if(!b) return;
  const a = b.dataset.mesh;
  if(a === 'pos') meshSendPos();
  else if(a === 'conn') mrConnTap();
  else if(a === 'pick') mrPick();
  else if(a === 'off') mrForget();
});

/* Valet i skrivfältet i chatten: via internet (krypterat i Hayabusa Hunting) eller via Meshtastic. */
const MESH_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 13v8"/><circle cx="12" cy="11" r="2"/><path d="M8.5 7.5a5 5 0 0 0 0 7M15.5 7.5a5 5 0 0 1 0 7M5.6 4.6a9 9 0 0 0 0 12.8M18.4 4.6a9 9 0 0 1 0 12.8"/></svg>';
const PIN_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6.5-5.7-6.5-11a6.5 6.5 0 0 1 13 0c0 5.3-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/></svg>';
function meshToggleHtml(){
  if(!meshOn()) return '';
  const on = meshVia();
  return `<button class="iconbtn mesh-tg${on ? ' on' : ''}" type="button" data-j="mesh-via" aria-pressed="${on}" title="${on ? 'Skickar via Meshtastic. Tryck för internet.' : 'Skickar via internet. Tryck för Meshtastic.'}" aria-label="Skicka via Meshtastic">${MESH_ICON}</button>`;
}
function meshToggle(){
  meshSet({via:meshVia() ? 'net' : 'mesh'});
  renderJakt();
  toast(meshVia() ? (mrOn() ? `Skickar via radion till ${mrToText(mrTo())}. Tryck på mottagaren för att ändra.` : `Skickar via Meshtastic, ${meshChName(meshCfg().ch)}. Meddelandet går till alla på kanalen.`) : 'Skickar via internet, krypterat i Hayabusa Hunting.', 4000);
}

/* Knappen på kartan: skriv och skicka via Meshtastic utan att vara i en jakt. Behöver varken nät eller Firebase,
   så den fungerar även i flygplansläge (med Bluetooth påslaget). Med radion ansluten visas också samtalet via radion. */
function openMeshBox(){
  openModal(`<div id="meshBox"><h2>Meshtastic</h2>
    <p class="small muted" id="meshSt" style="margin:0 0 6px">${esc(mrStatusText())}</p>
    <div class="btnrow" style="margin-top:0"><button class="btn sm" type="button" id="meshConn"${mrOn() || !mrCanBt() ? ' hidden' : ''}>${mrDev() ? 'Anslut radion' : 'Anslut en radio'}</button></div>
    <div class="msg-list mesh-list" id="meshList">${meshBoxListHtml()}</div>
    <div class="mesh-line"${mrOn() ? '' : ' hidden'}><span>Till</span> <button class="linkbtn" type="button" id="meshToBtn">${esc(mrToText(mrTo()))}</button></div>
    <div id="meshToPick" hidden></div>
    <p class="note" id="meshAppNote" style="margin-top:0"${mrOn() ? ' hidden' : ''}>Går till alla på ${esc(meshChName(meshCfg().ch))}. Meshtastic-appen öppnas med texten, och du trycker Skicka där. Fungerar utan mobilnät, även i flygplansläge, om Bluetooth är på och Meshtastic-appen är ansluten till radion.</p>
    <label class="field"><span>Meddelande</span><textarea class="input" id="meshText" rows="2" maxlength="${MESH_MAX}" placeholder="Skriv här"></textarea></label>
    <div class="small muted mesh-count" id="meshCount">0 / ${MESH_MAX} byte</div>
    <div class="actions"><button class="btn primary grow" type="button" id="meshSend">Skicka</button><button class="btn" type="button" id="meshPos">Skicka min position</button><button class="btn ghost" type="button" id="meshClose">Stäng</button></div></div>`, m => {
    const ta = m.querySelector('#meshText'), cnt = m.querySelector('#meshCount'), pick = m.querySelector('#meshToPick');
    const count = () => { const n = utf8Len(ta.value); cnt.textContent = `${n} / ${MESH_MAX} byte`; cnt.classList.toggle('over', n > MESH_MAX); };
    ta.addEventListener('input', count);
    m.querySelector('#meshClose').addEventListener('click', closeModal);
    m.querySelector('#meshConn').addEventListener('click', mrConnTap);
    // Mottagare: väljs i rutan, och gäller tills man väljer om (även i chatten)
    m.querySelector('#meshToBtn').addEventListener('click', () => {
      if(!pick.hidden){ if(mrToFormRead(pick)){ pick.hidden = true; meshBoxRender(); } return; }
      pick.innerHTML = mrToFormHtml() + '<div class="btnrow"><button class="btn sm primary" type="button" id="meshToOk">Klar</button></div>';
      mrToFormWire(pick); pick.hidden = false;
      pick.querySelector('#meshToOk').addEventListener('click', () => { if(mrToFormRead(pick)){ pick.hidden = true; meshBoxRender(); } });
    });
    m.querySelector('#meshPos').addEventListener('click', () => { if(!meshPos() || mrOn()){ meshSendPos(); return; } closeModal(); meshSendPos(); });
    m.querySelector('#meshSend').addEventListener('click', () => {
      const text = ta.value.trim(); if(!text){ toast('Skriv ett meddelande.'); ta.focus(); return; }
      if(!pick.hidden && !mrToFormRead(pick)) return;
      pick.hidden = true;
      if(mrOn()){ if(mrSend(text)){ ta.value = ''; count(); ta.focus(); } return; }
      if(meshSendText(text)) closeModal();
    });
    const list = m.querySelector('#meshList'); list.scrollTop = list.scrollHeight;
    mrMarkRead(); msgBell(); meshRender();
    setTimeout(() => ta.focus(), 50);
  });
}
function meshRender(){
  const b = $('#btnMesh'); if(!b) return;
  b.hidden = !meshOn(); b.classList.toggle('mesh-new', mrUnread() > 0); b.classList.toggle('mesh-live', mrOn());
}
$('#btnMesh').addEventListener('click', openMeshBox);
