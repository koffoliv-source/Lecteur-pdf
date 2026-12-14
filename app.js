const PROXY_IA_URL = '';

document.addEventListener('DOMContentLoaded', () => {
  if (typeof pdfjsLib !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
  function renderLucide() { if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons(); }
  function swapLucideIcon(containerEl, iconName) {
    if (!containerEl) return;
    const oldIcon = containerEl.querySelector('svg.lucide, i[data-lucide]');
    if (oldIcon) { const i = document.createElement('i'); i.setAttribute('data-lucide', iconName); oldIcon.replaceWith(i); renderLucide(); }
  }
  renderLucide();

  const synth = window.speechSynthesis;
  const estMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
  let pdfDoc = null, pdfNom = 'Livre Audio PDF', pdfStorageKey = '', currentBookSignature = '';
  let currentPage = 1, bookFirstRealPage = 1, bookSavedPage = 1, voices = [], detectedChapters = [];
  const silentVoiceURIs = new Set();
  let sessionId = 0, utteranceToken = 0, voiceTestToken = 0, loadSessionId = 0, summaryGenId = 0;
  let etatLecture = 'stopped', sessionForcerVoixLocale = false, activeUtterances = [], currentPhrases = [];
  let activePhraseIdx = 0, activeSegIdx = 0, skipNextPageOpening = false, pendingAppReload = false, swRegistration = null;
  let cachedSummary = null, watchdogTimer = null, nextStepTimer = null, settingRestartTimer = null, wakeLock = null;
  let sleepRemainingSec = 0, sleepInterval = null;
  const geminiModelsCache = new Map(), rawPageCache = new Map(), MAX_RAW_CACHE_PAGES = 60;

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => { swRegistration = reg; }).catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      pendingAppReload = true;
      if (etatLecture !== 'playing') location.reload();
    });
  }

  const el = {
    bookTitle: document.getElementById('bookTitle'), bookProgressText: document.getElementById('bookProgressText'),
    sleepCountdown: document.getElementById('sleepCountdown'), sleepCountdownText: document.getElementById('sleepCountdownText'),
    progressFill: document.getElementById('progressFill'), modeTag: document.getElementById('modeTag'), modeTagText: document.getElementById('modeTagText'),
    btnRegenererResume: document.getElementById('btnRegenererResume'), btnCopierResume: document.getElementById('btnCopierResume'),
    btnFontMinus: document.getElementById('btnFontMinus'), btnFontPlus: document.getElementById('btnFontPlus'),
    dropZoneWrap: document.getElementById('dropZoneWrap'), dropZone: document.getElementById('dropZone'), pdfInput: document.getElementById('pdfInput'),
    textePage: document.getElementById('textePage'), eqAnim: document.getElementById('eqAnim'), statusBar: document.getElementById('statusBar'),
    btnQuickResume: document.getElementById('btnQuickResume'), btnQuickResumeText: document.getElementById('btnQuickResumeText'),
    btnPrevPhrase: document.getElementById('btnPrevPhrase'), btnPlayPause: document.getElementById('btnPlayPause'),
    btnPlayPauseText: document.getElementById('btnPlayPauseText'), btnNextPhrase: document.getElementById('btnNextPhrase'),
    btnQuickChapter: document.getElementById('btnQuickChapter'), btnStop: document.getElementById('btnStop'),
    btnQuickSleep: document.getElementById('btnQuickSleep'), btnQuickSleepText: document.getElementById('btnQuickSleepText'),
    chapterBackdrop: document.getElementById('chapterBackdrop'), chapterPopover: document.getElementById('chapterPopover'),
    chapterQuickList: document.getElementById('chapterQuickList'), btnPrevChapterQuick: document.getElementById('btnPrevChapterQuick'),
    btnNextChapterQuick: document.getElementById('btnNextChapterQuick'), btnCloseChapterPopover: document.getElementById('btnCloseChapterPopover'),
    drawerBackdrop: document.getElementById('drawerBackdrop'), sideDrawer: document.getElementById('sideDrawer'),
    btnOpenDrawer: document.getElementById('btnOpenDrawer'), btnCloseDrawer: document.getElementById('btnCloseDrawer'),
    btnChangePdf: document.getElementById('btnChangePdf'), badgeWake: document.getElementById('badgeWake'),
    badgeBg: document.getElementById('badgeBg'), badgeNet: document.getElementById('badgeNet'),
    btnPrevPage: document.getElementById('btnPrevPage'), pageNum: document.getElementById('pageNum'), totalPages: document.getElementById('totalPages'),
    btnNextPage: document.getElementById('btnNextPage'), btnGoPage: document.getElementById('btnGoPage'), listeChapitres: document.getElementById('listeChapitres'),
    voix: document.getElementById('voix'), btnTestVoice: document.getElementById('btnTestVoice'), vitesse: document.getElementById('vitesse'),
    vVal: document.getElementById('vVal'), sleepSelect: document.getElementById('sleepSelect'), modeResume: document.getElementById('modeResume'),
    modeIntelligent: document.getElementById('modeIntelligent'), garderEcran: document.getElementById('garderEcran'),
    aiProvider: document.getElementById('aiProvider'), aiKey: document.getElementById('aiKey'), aiLength: document.getElementById('aiLength'),
    btnSaveIA: document.getElementById('btnSaveIA'), btnFeedback: document.getElementById('btnFeedback'),
    installBanner: document.getElementById('installBanner'), installBannerText: document.getElementById('installBannerText'),
    btnInstallBanner: document.getElementById('btnInstallBanner'), btnDismissInstall: document.getElementById('btnDismissInstall'),
    btnCloseInstall: document.getElementById('btnCloseInstall'), panelInstall: document.getElementById('panelInstall'),
    btnInstallDrawer: document.getElementById('btnInstallDrawer'), iosInstallHint: document.getElementById('iosInstallHint')
  };

  // --- INDEXEDDB ---
  const DB_NAME = 'VoxPDF_Studio_DB', STORE_NAME = 'library';
  function ouvrirDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB indisponible'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE_NAME)) req.result.createObjectStore(STORE_NAME); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function dbPut(key, value) {
    try { const db = await ouvrirDB(); await new Promise((res, rej) => { const tx = db.transaction(STORE_NAME, 'readwrite'); tx.objectStore(STORE_NAME).put(value, key); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); db.close(); } catch {}
  }
  async function dbGet(key) {
    try { const db = await ouvrirDB(); const v = await new Promise((res, rej) => { const tx = db.transaction(STORE_NAME, 'readonly'); const r = tx.objectStore(STORE_NAME).get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); db.close(); return v; } catch { return null; }
  }
  async function dbDelete(key) {
    try { const db = await ouvrirDB(); await new Promise((res, rej) => { const tx = db.transaction(STORE_NAME, 'readwrite'); tx.objectStore(STORE_NAME).delete(key); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); db.close(); } catch {}
  }

  // --- RÉSEAU & TIROIRS ---
  function majBadgeReseau() {
    const enLigne = navigator.onLine;
    el.badgeNet.textContent = enLigne ? 'En ligne' : 'Hors-ligne';
    el.badgeNet.classList.toggle('ok', enLigne);
    el.badgeNet.classList.toggle('offline', !enLigne);
    if (enLigne) { sessionForcerVoixLocale = false; if (swRegistration) swRegistration.update().catch(() => {}); }
  }
  window.addEventListener('online', majBadgeReseau);
  window.addEventListener('offline', majBadgeReseau);
  majBadgeReseau();

  function ouvrirDrawer(o) { el.sideDrawer.classList.toggle('open', o); el.drawerBackdrop.classList.toggle('open', o); }
  function ouvrirChapterPopover(o) { if (o) remplirListeChapitresRapide(); el.chapterPopover.classList.toggle('open', o); el.chapterBackdrop.classList.toggle('open', o); }
  function remplirListeChapitresRapide() {
    if (!el.chapterQuickList) return;
    el.chapterQuickList.innerHTML = '';
    if (!pdfDoc || detectedChapters.length === 0) { el.chapterQuickList.innerHTML = '<div class="chapter-empty">Aucun chapitre détecté dans ce document.</div>'; return; }
    let curIdx = -1;
    detectedChapters.forEach((c, i) => { if (c.page <= currentPage) curIdx = i; });
    detectedChapters.forEach((c, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chapter-quick-item' + (i === curIdx ? ' current' : '');
      btn.textContent = `p.${c.page} — ${c.titre}`;
      btn.onclick = () => { ouvrirChapterPopover(false); allerA(c.page); };
      el.chapterQuickList.appendChild(btn);
    });
  }
  function chapitreRelatif(delta) {
    if (!pdfDoc || detectedChapters.length === 0) { changerPage(delta); return; }
    let idx = 0;
    detectedChapters.forEach((c, i) => { if (c.page <= currentPage) idx = i; });
    const cible = Math.max(0, Math.min(detectedChapters.length - 1, idx + delta));
    ouvrirChapterPopover(false);
    allerA(detectedChapters[cible].page);
  }

  // --- SOMMEIL ---
  function formaterDureeSommeil(sec) {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60, pad = n => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }
  function majUISommeil() {
    if (sleepRemainingSec > 0) {
      el.sleepCountdown.style.display = 'inline-flex'; el.sleepCountdown.classList.add('sleep-on');
      el.sleepCountdownText.textContent = formaterDureeSommeil(sleepRemainingSec);
      el.btnQuickSleep.classList.add('sleep-on'); el.btnQuickSleepText.textContent = `${Math.ceil(sleepRemainingSec / 3600)}h`;
    } else {
      el.sleepCountdown.style.display = 'none'; el.sleepCountdown.classList.remove('sleep-on');
      el.btnQuickSleep.classList.remove('sleep-on'); el.btnQuickSleepText.textContent = 'Sommeil';
    }
  }
  majUISommeil();

  function demarrerSleepTimer(minutes) {
    clearInterval(sleepInterval); sleepInterval = null;
    if (!minutes || minutes <= 0) { sleepRemainingSec = 0; el.sleepSelect.value = '0'; majUISommeil(); return; }
    el.sleepSelect.value = String(minutes);
    sleepRemainingSec = minutes * 60;
    majUISommeil();
    if (pdfDoc) el.statusBar.textContent = `Mode sommeil activé : arrêt automatique dans ${minutes / 60}h.`;
    sleepInterval = setInterval(() => {
      sleepRemainingSec--;
      if (sleepRemainingSec <= 0) {
        clearInterval(sleepInterval); sleepInterval = null; sleepRemainingSec = 0; el.sleepSelect.value = '0';
        majUISommeil(); arreter(); el.statusBar.textContent = 'Mode sommeil terminé — lecture arrêtée automatiquement.'; return;
      }
      majUISommeil();
    }, 1000);
  }
  function cyclerSleepTimer() {
    const cur = parseInt(el.sleepSelect.value, 10) || 0, ordre = [0, 60, 120, 180];
    const next = ordre[(ordre.indexOf(cur) + 1) % ordre.length];
    demarrerSleepTimer(next);
    if (next === 0 && pdfDoc) el.statusBar.textContent = 'Mode sommeil désactivé.';
  }

  // --- CONFIG IA & TAILLE TEXTE ---
  if (localStorage.getItem('voxpdf_ai_provider')) el.aiProvider.value = localStorage.getItem('voxpdf_ai_provider');
  if (localStorage.getItem('voxpdf_ai_length')) el.aiLength.value = localStorage.getItem('voxpdf_ai_length');
  function chargerCleProvider() { el.aiKey.value = localStorage.getItem(`voxpdf_key_${el.aiProvider.value}`) || ''; }
  chargerCleProvider();
  function nettoyerCle(k) { return (k || '').replace(/[\s"']/g, '').trim(); }
  function aUneConfigIA() {
    if (!navigator.onLine) return false;
    if (PROXY_IA_URL && PROXY_IA_URL.trim().length > 0) return true;
    return nettoyerCle(el.aiKey.value || localStorage.getItem(`voxpdf_key_${el.aiProvider.value}`)).length > 8;
  }
  let tailleTexte = parseFloat(localStorage.getItem('pdf_font_size')) || 16.5;
  el.textePage.style.fontSize = tailleTexte + 'px';
  function changerTailleTexte(delta) {
    tailleTexte = Math.max(13.5, Math.min(24, tailleTexte + delta));
    el.textePage.style.fontSize = tailleTexte + 'px';
    localStorage.setItem('pdf_font_size', tailleTexte);
  }

  // --- AUDIO SILENCIEUX (MOBILE) + MEDIASESSION + WAKELOCK ---
  function creerAudioSilencieux() {
    const sr = 8000, buf = new ArrayBuffer(44 + sr * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + sr * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, sr * 2, true);
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }
  const keepAliveAudio = new Audio(creerAudioSilencieux());
  keepAliveAudio.loop = true; keepAliveAudio.volume = 0.01;

  function majMediaSession() {
    if ('mediaSession' in navigator) {
      const r = el.modeResume.checked;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: r ? `Résumé — ${pdfNom}` : `Page ${currentPage}${pdfDoc ? ' / ' + pdfDoc.numPages : ''}`,
        artist: pdfNom, album: 'VoxPDF Studio'
      });
      navigator.mediaSession.setActionHandler('play', () => { if (etatLecture === 'paused') pauser(); else if (etatLecture === 'stopped') demarrerLecture(); });
      navigator.mediaSession.setActionHandler('pause', () => { if (etatLecture === 'playing') pauser(); });
      navigator.mediaSession.setActionHandler('nexttrack', () => { if (r) phraseRelative(1); else changerPage(1); });
      navigator.mediaSession.setActionHandler('previoustrack', () => { if (r) phraseRelative(-1); else changerPage(-1); });
    }
  }
  async function demanderWakeLock() {
    if (!el.garderEcran.checked) { el.badgeWake.textContent = 'Écran : normal'; el.badgeWake.classList.remove('ok'); return; }
    if (!('wakeLock' in navigator)) { el.badgeWake.textContent = 'Écran : auto'; el.badgeWake.classList.remove('ok'); return; }
    try {
      if (!wakeLock) wakeLock = await navigator.wakeLock.request('screen');
      el.badgeWake.textContent = 'Écran éveillé'; el.badgeWake.classList.add('ok');
      wakeLock.addEventListener('release', () => { wakeLock = null; if (etatLecture !== 'playing') { el.badgeWake.textContent = 'Écran : veille'; el.badgeWake.classList.remove('ok'); } });
    } catch { el.badgeWake.textContent = 'Écran : limité'; el.badgeWake.classList.remove('ok'); }
  }
  async function libererWakeLock() {
    if (wakeLock) { try { await wakeLock.release(); } catch {} wakeLock = null; }
    el.badgeWake.textContent = 'Écran éveillé'; el.badgeWake.classList.remove('ok');
  }
  async function activerMaintien() {
    if (estMobile) {
      try { await keepAliveAudio.play(); el.badgeBg.textContent = 'Arrière-plan actif'; el.badgeBg.classList.add('ok'); }
      catch { el.badgeBg.textContent = 'Arrière-plan limité'; el.badgeBg.classList.remove('ok'); }
    } else { el.badgeBg.textContent = 'Arrière-plan OK'; el.badgeBg.classList.add('ok'); }
    majMediaSession();
    await demanderWakeLock();
  }
  function desactiverMaintien() {
    keepAliveAudio.pause(); libererWakeLock(); el.badgeBg.textContent = 'Arrière-plan'; el.badgeBg.classList.remove('ok');
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (navigator.onLine && swRegistration) swRegistration.update().catch(() => {});
      if (etatLecture === 'playing') { demanderWakeLock(); surlignerPhrase(activePhraseIdx); }
    }
  });

  // --- VOIX ---
  function getVoiceId(v) { return v ? (v.voiceURI || `${v.name}__${v.lang}`) : ''; }
  function scoreVoix(v) {
    const name = (v.name || '').toLowerCase(), lang = (v.lang || '').toLowerCase().replace('_', '-');
    if (!lang.startsWith('fr')) return -1000;
    let s = silentVoiceURIs.has(getVoiceId(v)) ? -1000 : 0;
    s += lang === 'fr-fr' ? 50 : 15;
    if (v.localService) s += 15;
    if (name.includes('google français') || name.includes('google francais')) s += 110;
    if (name.includes('natural') || name.includes('online') || name.includes('neural')) s += 105;
    if (name.includes('enhanced') || name.includes('premium') || name.includes('améliorée') || name.includes('amelioree')) s += 45;
    if (name.includes('compact')) s -= 12;
    if (/(vivienne|denise|henri|rémy|remy|éloïse|eloise|céleste|celeste|joséphine|josephine|thomas|audrey|amélie|amelie|aurélie|aurelie|nicolas)/i.test(name)) s += 85;
    else if (/(brigitte|alain|coralie|jérôme|jerome|maurice|yves|yvette|antoine|sylvie|thierry|charline|chantal|marie|siri|claude|fabrice|ariane)/i.test(name)) s += 65;
    if (/\b(eddy|flo|grandma|grandpa|jacques|reed|rocko|sandy|shelley)\b/i.test(name)) s -= 40;
    return s;
  }
  function formatVoiceLabel(v) {
    const id = getVoiceId(v), m = silentVoiceURIs.has(id), top = !m && scoreVoix(v) >= 100;
    return `${top ? 'Recommandée — ' : ''}${v.name} (${v.lang})${v.localService ? ' [Hors-ligne]' : ''}${m ? ' [Indisponible]' : ''}`;
  }
  function majLabelsVoixMuettes() {
    const mapById = new Map(synth.getVoices().map(v => [getVoiceId(v), v]));
    for (const opt of el.voix.options) { const v = mapById.get(opt.value); if (v) opt.textContent = formatVoiceLabel(v); }
  }
  function chargerVoix() {
    const all = synth.getVoices();
    if (!all || all.length === 0) return;
    const seen = new Set();
    const uniques = all.filter(v => { const id = getVoiceId(v); if (seen.has(id)) return false; seen.add(id); return true; });
    const fr = uniques.filter(v => (v.lang || '').toLowerCase().startsWith('fr')).sort((a, b) => scoreVoix(b) - scoreVoix(a));
    voices = fr.length ? fr : uniques;
    const savedVoiceURI = localStorage.getItem('pdf_voice_uri'), savedVoiceName = localStorage.getItem('pdf_voice');
    el.voix.innerHTML = '';
    voices.forEach(v => { const opt = document.createElement('option'); opt.value = getVoiceId(v); opt.textContent = formatVoiceLabel(v); el.voix.appendChild(opt); });
    if (savedVoiceURI && voices.some(v => getVoiceId(v) === savedVoiceURI && !silentVoiceURIs.has(savedVoiceURI))) el.voix.value = savedVoiceURI;
    else if (savedVoiceName) { const match = voices.find(v => v.name === savedVoiceName && !silentVoiceURIs.has(getVoiceId(v))); if (match) el.voix.value = getVoiceId(match); }
  }
  chargerVoix();
  if (synth.onvoiceschanged !== undefined) synth.onvoiceschanged = chargerVoix;
  setTimeout(() => { if (voices.length === 0) chargerVoix(); }, 180);
  setTimeout(() => { if (voices.length === 0) chargerVoix(); }, 700);

  function choisirVoixAdapteeReseau(forcerHorsLigne = false) {
    const liveAll = synth.getVoices();
    const liveFr = liveAll.filter(v => (v.lang || '').toLowerCase().startsWith('fr')).sort((a, b) => scoreVoix(b) - scoreVoix(a));
    const pool = liveFr.length ? liveFr : liveAll;
    if (pool.length === 0) return null;
    let selected = pool.find(x => getVoiceId(x) === el.voix.value) || pool[0];
    const horsLigne = forcerHorsLigne || sessionForcerVoixLocale || !navigator.onLine;
    if (silentVoiceURIs.has(getVoiceId(selected))) {
      selected = pool.find(v => !silentVoiceURIs.has(getVoiceId(v)) && (!horsLigne || v.localService)) || pool.find(v => !silentVoiceURIs.has(getVoiceId(v))) || selected;
    }
    if (horsLigne && !selected.localService) {
      const localFr = pool.find(v => v.localService && !silentVoiceURIs.has(getVoiceId(v)) && (v.lang || '').toLowerCase().startsWith('fr'));
      if (localFr) return localFr;
      const anyLocal = liveAll.find(v => v.localService && !silentVoiceURIs.has(getVoiceId(v)));
      if (anyLocal) return anyLocal;
    }
    return selected;
  }

  function testerVoixSelectionnee() {
    if (etatLecture === 'playing') { relancerPositionActuelleSiEnCours(true); return; }
    nettoyerTimersEtSynth();
    const myTestToken = ++voiceTestToken;
    const v = synth.getVoices().find(x => getVoiceId(x) === el.voix.value) || choisirVoixAdapteeReseau(false);
    if (!v) { el.statusBar.textContent = 'Aucune voix détectée sur ce navigateur.'; return; }
    const u = new SpeechSynthesisUtterance('Bonjour, ceci est un test de lecture.');
    u.voice = v; u.lang = (v.lang || 'fr-FR').replace('_', '-'); u.rate = parseFloat(el.vitesse.value) || 0.9; u.volume = 1;
    let debut = Date.now(), hasBoundary = false, done = false;
    el.statusBar.textContent = `Test de « ${v.name} »...`;
    const gererEchec = raison => {
      if (done || myTestToken !== voiceTestToken) return;
      done = true;
      const vid = getVoiceId(v);
      silentVoiceURIs.add(vid);
      majLabelsVoixMuettes();
      const remp = choisirVoixAdapteeReseau(false);
      if (remp && getVoiceId(remp) !== vid) {
        el.voix.value = getVoiceId(remp); localStorage.setItem('pdf_voice_uri', el.voix.value); localStorage.setItem('pdf_voice', remp.name);
        el.statusBar.textContent = `Voix « ${v.name} » ${raison} — bascule sur « ${remp.name} ».`;
      } else { el.statusBar.textContent = `Voix « ${v.name} » ${raison}. Essaie une autre voix.`; }
    };
    u.onstart = () => { debut = Date.now(); };
    u.onboundary = () => { hasBoundary = true; };
    u.onerror = ev => { const c = ev && ev.error ? ev.error : 'erreur'; if (c !== 'canceled' && c !== 'interrupted') gererEchec(`bloquée (${c})`); };
    u.onend = () => {
      if (done || myTestToken !== voiceTestToken) return;
      if (!hasBoundary && Date.now() - debut < 140) gererEchec('muette dans ce navigateur');
      else { done = true; el.statusBar.textContent = `Voix « ${v.name} » prête et audible.`; }
    };
    if (synth.paused) synth.resume();
    setTimeout(() => { if (myTestToken === voiceTestToken && etatLecture !== 'playing') synth.speak(u); }, 110);
  }

  function relancerPositionActuelleSiEnCours(immediat = false) {
    if (etatLecture !== 'playing') return;
    clearTimeout(settingRestartTimer);
    settingRestartTimer = setTimeout(() => {
      if (etatLecture !== 'playing') return;
      const pIdx = activePhraseIdx, sIdx = activeSegIdx;
      nettoyerTimersEtSynth();
      sessionId++;
      const mySession = sessionId;
      nextStepTimer = setTimeout(() => { if (mySession === sessionId && etatLecture === 'playing') lireDepuis(pIdx, sIdx, mySession); }, 110);
    }, immediat ? 10 : 180);
  }
  function majPresetsVitesse(val) {
    el.vVal.textContent = parseFloat(val).toFixed(2).replace(/\.00$/, '.0').replace(/(\.\d)0$/, '$1');
    document.querySelectorAll('.preset-btn').forEach(b => b.classList.toggle('active', Math.abs(parseFloat(b.dataset.rate) - parseFloat(val)) < 0.001));
  }
  el.vitesse.value = localStorage.getItem('pdf_rate') || '0.9';
  majPresetsVitesse(el.vitesse.value);
  function setVitesse(val) { el.vitesse.value = val; majPresetsVitesse(val); localStorage.setItem('pdf_rate', val); relancerPositionActuelleSiEnCours(false); }

  // --- DÉTECTION DÉBUT RÉEL ---
  function estPageSommaireTexte(lignes) {
    if (!lignes || lignes.length === 0) return false;
    const textes = lignes.map(l => l.text);
    if (/\b(table des matières|sommaire|table of contents|contents|table analytique)\b/i.test(textes.slice(0, 6).join(' ').toLowerCase())) return true;
    if (textes.filter(t => /(\.{2,}|…|\s{2,}|\t)\s*\d{1,4}\s*$/.test(t) || /^[ivxlcdm\d.\s-]{1,10}\s+[A-ZÀ-Ÿ].+\s+\d{1,4}$/i.test(t)).length >= 3) return true;
    return textes.filter(t => /^(chapitre|chapter|partie|part|leçon|section|module)\s+(\d+|[ivxlcdm]+)\b/i.test(t)).length >= 2;
  }
  function estPageCopyrightOuMentions(lignes) {
    if (!lignes || lignes.length === 0) return false;
    const full = lignes.map(l => l.text).join(' ').toLowerCase();
    const markers = [/\bisbn\b/, /\bissn\b/, /dépôt légal/, /copyright/, /©/, /tous droits réservés/, /all rights reserved/, /achevé d['’]imprimer/, /imprimé en/, /printed in/, /couverture\s*:/, /mise en page\s*:/, /illustration\s*:/, /édition originale/];
    let hits = 0; for (const m of markers) if (m.test(full)) hits++;
    return hits >= 2 || (hits === 1 && full.length < 950);
  }
  function estPageDedicaceOuTitreIsole(lignes, pageNum) {
    if (!lignes || lignes.length === 0) return true;
    const full = lignes.map(l => l.text).join(' ').trim();
    if (full.length < 35) return true;
    if (pageNum <= 10 && full.length < 480 && /^(dédicace|à\s+(mon|ma|mes|tous|celui|celle)|pour\s+(mon|ma|mes)|je\s+dédie|ce\s+livre\s+est\s+dédié|remerciements)\b/i.test(full)) return true;
    return pageNum <= 6 && full.length < 240 && !/^(chapitre|chapter|partie|part|introduction|préface|avant-propos|prologue)\b/i.test(full);
  }
  async function detecterPageDebutReel(myLoad) {
    if (!pdfDoc) return 1;
    const lim = Math.min(pdfDoc.numPages, 35);
    let inSommaire = false;
    for (let p = 1; p <= lim; p++) {
      if (myLoad !== loadSessionId) return 1;
      const lignes = (await getPageRaw(p)).lignes;
      if (lignes.length === 0) continue;
      if (estPageSommaireTexte(lignes)) { inSommaire = true; continue; }
      if (inSommaire) { if (lignes.filter(l => /\s\d{1,4}$/.test(l.text)).length >= 2 && lignes.length <= 45) continue; inSommaire = false; }
      if (estPageCopyrightOuMentions(lignes) || estPageDedicaceOuTitreIsole(lignes, p)) continue;
      const full = lignes.map(l => l.text).join(' ');
      if (p <= 8 && /^(remerciements|acknowledgments|du même auteur|dans la même collection|note de l['’]éditeur)\b/i.test(full) && full.length < 1200) continue;
      return p;
    }
    for (let p = 1; p <= lim; p++) if ((await getPageRaw(p)).lignes.length > 0) return p;
    return 1;
  }

  // --- CHARGEMENT PDF ---
  async function chargerFichierPDF(file) {
    const buffer = await file.arrayBuffer();
    await dbPut('currentBook', { name: file.name, size: file.size, buffer, savedAt: Date.now() });
    await dbDelete('currentSummary');
    await chargerBufferPDF(buffer, file.name, file.size, true);
  }
  async function chargerBufferPDF(buffer, fileName, fileSize, estNouveau = false) {
    if (typeof pdfjsLib === 'undefined') { el.statusBar.textContent = 'Librairie PDF non chargée (connexion requise au tout premier chargement).'; return; }
    arreter(); rawPageCache.clear(); cachedSummary = null; detectedChapters = []; summaryGenId++; loadSessionId++;
    const myLoad = loadSessionId;
    setModeResumeUI(false);
    pdfNom = fileName.replace(/\.pdf$/i, ''); el.bookTitle.textContent = pdfNom;
    el.statusBar.textContent = estNouveau ? 'Ouverture et repérage du vrai début du livre...' : 'Restauration du livre mémorisé...';
    pdfDoc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
    if (myLoad !== loadSessionId) return;
    bookFirstRealPage = await detecterPageDebutReel(myLoad);
    if (myLoad !== loadSessionId) return;
    currentBookSignature = `${fileName}_${pdfDoc.numPages}_${fileSize || 0}`;
    pdfStorageKey = `pdf_pos_${fileName}_${pdfDoc.numPages}`;
    const savedPage = parseInt(localStorage.getItem(pdfStorageKey), 10);
    currentPage = (!savedPage || savedPage < bookFirstRealPage || savedPage > pdfDoc.numPages) ? bookFirstRealPage : savedPage;
    bookSavedPage = currentPage;
    el.dropZoneWrap.style.display = 'none'; el.textePage.classList.add('visible');
    el.totalPages.textContent = pdfDoc.numPages; el.pageNum.max = pdfDoc.numPages;
    const savedSummary = await dbGet('currentSummary');
    if (savedSummary && savedSummary.bookSignature === currentBookSignature && savedSummary.summary) cachedSummary = savedSummary.summary;
    await preparerEtAfficherPage(currentPage, false);
    el.statusBar.textContent = (bookFirstRealPage > 1 && currentPage === bookFirstRealPage)
      ? `Début réel détecté à la page ${bookFirstRealPage} (sommaire et couverture ignorés).`
      : `Prêt — Page ${currentPage}/${pdfDoc.numPages}.`;
    detecterChapitres(myLoad);
  }
  async function restaurerLivreSauvegarde() {
    const saved = await dbGet('currentBook');
    if (saved && saved.buffer && saved.name) { try { await chargerBufferPDF(saved.buffer, saved.name, saved.size || 0, false); } catch {} }
  }
  function majProgressionUI() {
    if (!pdfDoc) return;
    if (el.modeResume.checked) {
      el.bookProgressText.textContent = `Résumé • ${currentPhrases.length} phrases`;
      el.progressFill.style.width = '100%'; el.progressFill.classList.add('summary'); return;
    }
    el.progressFill.classList.remove('summary');
    const pct = Math.round((currentPage / pdfDoc.numPages) * 100);
    el.bookProgressText.textContent = `Page ${currentPage} / ${pdfDoc.numPages} • ${pct}%`;
    el.progressFill.style.width = `${pct}%`;
  }

  // --- CHAPITRES ---
  async function detecterChapitres(myLoad) {
    el.listeChapitres.innerHTML = '<option value="">Analyse des chapitres...</option>';
    const chapitres = [];
    try {
      const outline = await pdfDoc.getOutline();
      if (outline && outline.length > 0) {
        async function parcourir(items, niv = 0) {
          for (const item of items) {
            if (myLoad !== loadSessionId) return;
            try {
              const dest = typeof item.dest === 'string' ? await pdfDoc.getDestination(item.dest) : item.dest;
              if (Array.isArray(dest) && dest[0]) {
                const pageNum = (await pdfDoc.getPageIndex(dest[0])) + 1, tc = item.title.trim();
                if (pageNum >= bookFirstRealPage && !/^(sommaire|table des matières|contents|couverture|copyright)\b/i.test(tc)) {
                  chapitres.push({ titre: (niv > 0 ? '↳ ' : '') + tc, page: pageNum });
                }
              }
            } catch {}
            if (item.items && item.items.length > 0 && niv < 1) await parcourir(item.items, niv + 1);
          }
        }
        await parcourir(outline);
      }
    } catch {}
    if (chapitres.length === 0) {
      const rxT = /^(chapitre|chapter|partie|part|leçon|section|module|acte|livre|tome)\s+(\d+|[ivxlcdm]+)\b(.*)$/i;
      const rxS = /^(préface|avant-propos|introduction|conclusion|épilogue|prologue)\b(.*)$/i;
      for (let p = bookFirstRealPage; p <= pdfDoc.numPages; p++) {
        if (myLoad !== loadSessionId) return;
        const textes = (await obtenirLignesFiltrees(p)).lignes.map(l => l.text);
        for (let i = 0; i < Math.min(textes.length, 10); i++) {
          const l = textes[i];
          if (rxT.test(l) || (l.length < 40 && rxS.test(l))) {
            let titre = convertirRomainsChapitre(normaliserCassePathologique(l));
            if (i + 1 < textes.length && textes[i + 1].length > 2 && textes[i + 1].length < 75 && !/[.!?]$/.test(l)) {
              const suiv = normaliserCassePathologique(textes[i + 1]);
              if (!/^\d+$/.test(suiv) && !/:\s*\d+/.test(suiv)) titre += ' — ' + (suiv === suiv.toUpperCase() ? suiv.charAt(0) + suiv.slice(1).toLowerCase() : suiv);
            }
            if (!chapitres.some(c => c.page === p)) chapitres.push({ titre: titre.slice(0, 80), page: p });
            break;
          }
        }
        if (p % 15 === 0) await new Promise(r => setTimeout(r, 0));
      }
    }
    if (myLoad !== loadSessionId) return;
    detectedChapters = chapitres; el.listeChapitres.innerHTML = '';
    if (chapitres.length === 0) {
      const opt = document.createElement('option'); opt.value = ''; opt.textContent = 'Aucun chapitre détecté'; el.listeChapitres.appendChild(opt);
    } else {
      const def = document.createElement('option'); def.value = ''; def.textContent = `${chapitres.length} chapitre(s) — Choisir...`; el.listeChapitres.appendChild(def);
      chapitres.forEach(c => { const opt = document.createElement('option'); opt.value = c.page; opt.textContent = `p.${c.page} — ${c.titre}`; el.listeChapitres.appendChild(opt); });
    }
    majSelectionChapitre();
  }
  function majSelectionChapitre() {
    let bestVal = '';
    for (const opt of el.listeChapitres.options) { const p = parseInt(opt.value, 10); if (p && p <= currentPage) bestVal = opt.value; }
    if (bestVal) el.listeChapitres.value = bestVal;
  }

  // --- EXTRACTION & PROSODIE ---
  const TOKEN_WORD_GAP = '\uE001';
  function recollerLettresEspacees(str) {
    let t = str.replace(/(^|[^A-Za-zÀ-ÖØ-öø-ÿ])((?:[A-Za-zÀ-ÖØ-öø-ÿ]\s+){2,}[A-Za-zÀ-ÖØ-öø-ÿ])(?=$|[^A-Za-zÀ-ÖØ-öø-ÿ])/g, (_, pre, seq) => pre + seq.replace(/\s+/g, ''));
    t = t.replace(/(^|[\uE001\s])([A-ZÀ-ÖØ-Þ])\s([A-ZÀ-ÖØ-Þ])(?=[\uE001]|$)/g, '$1$2$3');
    return t.replace(/\uE001/g, ' ');
  }
  function normaliserCaracteres(str) {
    return recollerLettresEspacees(str).replace(/\uFB00/g, 'ff').replace(/\uFB01/g, 'fi').replace(/\uFB02/g, 'fl').replace(/\uFB03/g, 'ffi').replace(/\uFB04/g, 'ffl')
      .replace(/[\u00AD\u200B\uFEFF]/g, '').replace(/[\u00A0\u202F\u2009]/g, ' ').replace(/([A-Za-zÀ-ÿ])\uFFFD([A-Za-zÀ-ÿ])/g, '$1-$2').replace(/\uFFFD/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function normaliserCassePathologique(str) {
    return str.replace(/\b[A-Za-zÀ-ÿ]{3,}\b/g, (mot, offset) => {
      if (/[a-zà-ÿ][A-ZÀ-Ÿ]/.test(mot) || /[A-ZÀ-Ÿ]{2,}[a-zà-ÿ]+[A-ZÀ-Ÿ]/.test(mot)) {
        const lower = mot.toLowerCase(), debut = offset === 0 || /[.!?]\s+$/.test(str.slice(Math.max(0, offset - 3), offset));
        return debut ? (lower.charAt(0).toUpperCase() + lower.slice(1)) : lower;
      }
      return mot;
    });
  }
  function romainEnArabe(rom) {
    const map = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }, s = rom.toUpperCase();
    let total = 0;
    for (let i = 0; i < s.length; i++) { const v = map[s[i]] || 0, n = map[s[i + 1]] || 0; total += v < n ? -v : v; }
    return total > 0 && total < 400 ? String(total) : rom;
  }
  function convertirRomainsChapitre(str) {
    return str.replace(/\b(chapitre|chapter|partie|part|tome|livre|section|acte|sc[èe]ne)\s+([ivxlcdm]{1,7})\b/gi, (_, mot, rom) => `${mot} ${romainEnArabe(rom)}`);
  }
  function estBandeauRepeteOuBruit(txt) {
    const clean = txt.trim();
    if (!clean) return true;
    const sans = clean.replace(/\s+/g, '');
    return sans.length > 48 && !/[.,;!?]/.test(clean) && (sans.match(/[A-ZÀ-Ÿ]/g) || []).length / sans.length > 0.78;
  }
  function getPageRaw(num) {
    if (!pdfDoc || num < 1 || num > pdfDoc.numPages) return Promise.resolve({ lignes: [], medianFontSize: 12, medianGap: 14, pageH: 842 });
    if (!rawPageCache.has(num)) {
      if (rawPageCache.size >= MAX_RAW_CACHE_PAGES) { const k = rawPageCache.keys().next().value; if (k !== undefined) rawPageCache.delete(k); }
      rawPageCache.set(num, extrairePageRawInternal(num));
    }
    return rawPageCache.get(num);
  }
  function trierBlocsEnOrdreLecture(itemsBruts) {
    if (itemsBruts.length <= 1) return itemsBruts;
    const sizes = itemsBruts.map(it => it.fontSize).sort((a, b) => a - b), jump = (sizes[Math.floor(sizes.length / 2)] || 12) * 4;
    const runs = []; let curRun = [itemsBruts[0]];
    for (let i = 1; i < itemsBruts.length; i++) {
      if (itemsBruts[i].y - itemsBruts[i - 1].y > jump) { runs.push(curRun); curRun = [itemsBruts[i]]; } else curRun.push(itemsBruts[i]);
    }
    runs.push(curRun);
    const ordonnes = [];
    for (const run of runs) {
      run.sort((a, b) => b.y - a.y);
      const buckets = [];
      for (const it of run) {
        const lb = buckets[buckets.length - 1], tolY = Math.max(4, Math.min(lb ? lb[0].fontSize : it.fontSize, it.fontSize) * 0.48);
        if (lb && Math.abs(it.y - lb[0].y) <= tolY) lb.push(it); else buckets.push([it]);
      }
      for (const b of buckets) { b.sort((a, b2) => a.x - b2.x); for (const it of b) ordonnes.push(it); }
    }
    return ordonnes;
  }
  async function extrairePageRawInternal(num) {
    const page = await pdfDoc.getPage(num), vp = page.getViewport({ scale: 1.0 }), pW = vp.width || 600, pH = vp.height || 842;
    const content = await page.getTextContent(), valides = [];
    for (const item of content.items) {
      if (!item.str) continue;
      const [a, b, c, d, x, y] = item.transform;
      if (Math.abs(b) > Math.max(0.15, Math.abs(a) * 0.25) || Math.abs(c) > Math.max(0.15, Math.abs(d) * 0.25)) continue;
      if (x < -12 || x > pW + 12 || y < -12 || y > pH + 12) continue;
      valides.push({ str: item.str, x, y, w: item.width || 0, fontSize: Math.hypot(a, b) || Math.abs(item.height || d || 12) || 12, hasEOL: Boolean(item.hasEOL) });
    }
    const itemsTries = trierBlocsEnOrdreLecture(valides), lignesBrutes = [];
    let cur = null;
    function pousser() {
      if (!cur) return;
      const text = normaliserCaracteres(cur.text);
      if (text && !estBandeauRepeteOuBruit(text)) lignesBrutes.push({ text, y: cur.y, fontSize: cur.fontSize });
      cur = null;
    }
    for (const it of itemsTries) {
      const tolY = Math.max(4, Math.min(cur ? cur.fontSize : it.fontSize, it.fontSize) * 0.48);
      if (cur && Math.abs(it.y - cur.y) > tolY) pousser();
      if (!cur) cur = { text: it.str, y: it.y, endX: it.x + it.w, fontSize: it.fontSize };
      else {
        const gapX = it.x - cur.endX, wGap = Math.max(3.5, it.fontSize * 0.36), cGap = Math.max(1.6, it.fontSize * 0.14);
        if (!cur.text.endsWith(' ') && !it.str.startsWith(' ')) { if (gapX > wGap) cur.text += TOKEN_WORD_GAP; else if (gapX > cGap) cur.text += ' '; }
        else if (gapX > wGap && cur.text.endsWith(' ')) cur.text = cur.text.slice(0, -1) + TOKEN_WORD_GAP;
        cur.text += it.str; cur.endX = Math.max(cur.endX, it.x + it.w);
        if (it.str.trim().length > 2) cur.fontSize = Math.max(cur.fontSize, it.fontSize);
      }
      if (it.hasEOL) pousser();
    }
    pousser();
    const fontSizes = lignesBrutes.map(l => l.fontSize).sort((a, b) => a - b);
    const medianFontSize = fontSizes.length ? fontSizes[Math.floor(fontSizes.length / 2)] : 12;
    const lignesFiltreesTaille = lignesBrutes.filter(l => l.fontSize >= medianFontSize * 0.62 || l.text.length > 35);
    const gaps = [];
    for (let i = 1; i < lignesFiltreesTaille.length; i++) { const dy = lignesFiltreesTaille[i - 1].y - lignesFiltreesTaille[i].y; if (dy > 2 && dy < medianFontSize * 4) gaps.push(dy); }
    gaps.sort((a, b) => a - b);
    return { lignes: lignesFiltreesTaille, medianFontSize, medianGap: gaps.length ? gaps[Math.floor(gaps.length / 2)] : medianFontSize * 1.25, pageH: pH };
  }

  function cleComparaisonEnTete(txt) { return txt.replace(/[^a-zà-ÿ]/gi, '').toLowerCase(); }
  function estVraiDebutChapitreLigne(txt) {
    return /^(?:(?:chapitre|chapter|partie|part|tome|livre|section|leçon|module|acte|sc[èe]ne)\s+(?:\d+|[ivxlcdm]+)\b|(?:préface|avant-propos|introduction|conclusion|épilogue|prologue)\b)/i.test(txt.trim());
  }
  function estNumeroPageOuMentionMarginale(txt) {
    const t = txt.trim();
    if (estVraiDebutChapitreLigne(t)) return false;
    if (/^(?:page\s*|p\.?\s*)?[-–—|•\[\(]*\s*\d{1,4}\s*(?:(?:sur|\/|of)\s*\d{1,4})?\s*[-–—|•\]\)]*$/i.test(t)) return true;
    if (/^(?:©|copyright|tous droits réservés|confidentiel|usage interne|https?:\/\/|www\.)/i.test(t)) return true;
    return t.length < 85 && (/^\d{1,4}\s+[A-ZÀ-Ÿa-zà-ÿ]/.test(t) || /[A-ZÀ-Ÿa-zà-ÿ]\s+\d{1,4}$/.test(t)) && !/[.!?]$/.test(t);
  }
  function estDansMargeHauteOuBasseEtParasite(ligne, estHaut, voisinsNorm, medFs, pageH, voisinY, medGap) {
    const txt = ligne.text.trim();
    if (txt.length > 105 || estVraiDebutChapitreLigne(txt)) return false;
    if (estNumeroPageOuMentionMarginale(txt)) return true;
    const norm = cleComparaisonEnTete(txt), normTitre = cleComparaisonEnTete(pdfNom || '');
    if (norm.length >= 4 && normTitre.length >= 4 && (norm === normTitre || norm.includes(normTitre)) && (!/[.!?]$/.test(txt) || txt.length < 45)) return true;
    if (norm.length >= 3 && voisinsNorm.has(norm)) return true;
    const haut = estHaut && pageH > 0 && ligne.y > pageH * 0.885, bas = !estHaut && pageH > 0 && ligne.y < pageH * 0.115;
    if (haut || bas) {
      const ecart = voisinY !== null && Math.abs(ligne.y - voisinY) > medGap * 1.45, petite = ligne.fontSize <= medFs * 0.92;
      const maj = txt.length >= 4 && !/[a-zà-ÿ]/.test(txt), sansPt = !/[.!?…]$/.test(txt);
      if (ecart || petite || maj || (bas && sansPt)) return true;
    }
    return false;
  }
  async function obtenirLignesFiltrees(num) {
    const raw = await getPageRaw(num); let lignes = raw.lignes.slice();
    if (lignes.length === 0 || !el.modeIntelligent.checked) return { lignes, medianFontSize: raw.medianFontSize, medianGap: raw.medianGap };
    const hautV = new Set(), basV = new Set();
    for (const d of [-4, -3, -2, -1, 1, 2, 3, 4]) {
      const t = num + d; if (t < 1 || t > pdfDoc.numPages) continue;
      const vl = (await getPageRaw(t)).lignes;
      for (let k = 0; k < Math.min(2, vl.length); k++) { const c = cleComparaisonEnTete(vl[k].text); if (c.length >= 3) hautV.add(c); }
      for (let k = Math.max(0, vl.length - 2); k < vl.length; k++) { const c = cleComparaisonEnTete(vl[k].text); if (c.length >= 3) basV.add(c); }
    }
    for (let pass = 0; pass < 2 && lignes.length >= 2; pass++) {
      if (estDansMargeHauteOuBasseEtParasite(lignes[0], true, hautV, raw.medianFontSize, raw.pageH, lignes.length > 1 ? lignes[1].y : null, raw.medianGap)) lignes.shift();
      else break;
    }
    for (let pass = 0; pass < 2 && lignes.length >= 2; pass++) {
      if (estDansMargeHauteOuBasseEtParasite(lignes[lignes.length - 1], false, basV, raw.medianFontSize, raw.pageH, lignes.length > 1 ? lignes[lignes.length - 2].y : null, raw.medianGap)) lignes.pop();
      else break;
    }
    return { lignes, medianFontSize: raw.medianFontSize, medianGap: raw.medianGap };
  }
  function joindreAvecGestionTraitDUnion(g, d) {
    if (!g) return d; if (!d) return g;
    return (/[A-Za-zÀ-ÿ]-$/.test(g) && /^[a-zà-ÿ]/.test(d)) ? g.slice(0, -1) + d : g + ' ' + d;
  }

  const LIVRES_BIBLIQUES = '(?:Gen[èe]se|Exode|L[ée]vitique|Nombres|Deut[ée]ronome|Josu[ée]|Juges|Ruth|(?:[12]\\s+)?Samuel|(?:[12]\\s+)?Rois|(?:[12]\\s+)?Chroniques|Esdras|N[ée]h[ée]mie|Esther|Job|Psaumes?|Proverbes|Eccl[ée]siaste|Cantique|[ÉE]sa[ïi]e|Isa[ïi]e|J[ée]r[ée]mie|Lamentations|[ÉE]z[ée]chiel|Daniel|Os[ée]e|Jo[ëe]l|Amos|Abdias|Jonas|Mich[ée]e|Nahum|Habacuc|Sophonie|Agg[ée]e|Zacharie|Malachie|Matthieu|Marc|Luc|(?:[1-3]\\s+)?Jean|Actes|Romains|(?:[12]\\s+)?Corinthiens|Galates|[ÉE]ph[ée]siens|Philippiens|Colossiens|(?:[12]\\s+)?Thessaloniciens|(?:[12]\\s+)?Timoth[ée]e|Tite|Phil[ée]mon|H[ée]breux|Jacques|(?:[12]\\s+)?Pierre|Jude|Apocalypse|Genesis|Exodus|Psalms?|Proverbs|Isaiah|Matthew|Mark|Luke|(?:[1-3]\\s+)?John|Acts|Romans|Revelation)';
  const REGEX_VERSET_PLAGE = new RegExp(`\\b(${LIVRES_BIBLIQUES})\\s+(\\d{1,3})\\s*:\\s*(\\d{1,3})\\s*[-–]\\s*(\\d{1,3})\\s*:?`, 'gi');
  const REGEX_VERSET_SIMPLE = new RegExp(`\\b(${LIVRES_BIBLIQUES})\\s+(\\d{1,3})\\s*:\\s*(\\d{1,3})\\s*:?`, 'gi');

  function nettoyerTextePourAudio(texte, role = 'body') {
    if (!texte) return '';
    let t = convertirRomainsChapitre(normaliserCassePathologique(texte))
      .replace(/^[☞•▪‣◦●]\s*/, '').replace(/^(\d{1,2})\.\s+/, 'Point $1 : ')
      .replace(REGEX_VERSET_PLAGE, '$1 chapitre $2 versets $3 à $4').replace(REGEX_VERSET_SIMPLE, '$1 chapitre $2 verset $3')
      .replace(/([.!?;:])\s+\d{1,3}\s+(?=[A-ZÀ-ŸÉÈÊ])/g, '$1 ').replace(/\b(?!covid\d|mp\d)([a-zà-ÿ]{4,})\d{1,2}(?=[.,;!?)\s]|$)/gi, '$1')
      .replace(/https?:\/\/\S+|www\.\S+/gi, 'lien internet').replace(/[*_=~]{2,}/g, ' ').replace(/[-–—]{3,}/g, ' ').replace(/\s+[-–—]\s+/g, ', ')
      .replace(/:\s*[«"]/g, ' : ').replace(/[«»"]/g, '').replace(/\s*\(([^)]{1,140})\)/g, ', $1,')
      .replace(/\betc\.(?=\s|$)/gi, 'et cætera').replace(/\bav\.\s*J\.-?C\.?/gi, 'avant Jésus-Christ').replace(/\bap\.\s*J\.-?C\.?/gi, 'après Jésus-Christ')
      .replace(/\bc\.-?à-?d\.?/gi, "c'est-à-dire").replace(/\bp\.\s*ex\.?/gi, 'par exemple')
      .replace(/\bM\.\s+(?=[A-ZÀ-Ÿ])/g, 'Monsieur ').replace(/\bMme\.?\s+(?=[A-ZÀ-Ÿ])/g, 'Madame ').replace(/\bMlle\.?\s+(?=[A-ZÀ-Ÿ])/g, 'Mademoiselle ')
      .replace(/\bDr\.?\s+/g, 'Docteur ').replace(/\bProf\.?\s+/g, 'Professeur ').replace(/\bMgr\.?\s+/g, 'Monseigneur ')
      .replace(/\bn°\s*(\d+)/gi, 'numéro $1').replace(/§\s*(\d+)/g, 'paragraphe $1').replace(/(\d)\s*%/g, '$1 pour cent')
      .replace(/\s+&\s+/g, ' et ').replace(/\bMFM\b/g, 'M. F. M.').replace(/\.\s*\.\s*\./g, '…')
      .replace(/,\s*,+/g, ',').replace(/([.!?;:])\s*,+/g, '$1').replace(/,\s*([.!?;:])/g, '$1')
      .replace(/\s+([.,!?;:])/g, '$1').replace(/([.,!?;:])([A-Za-zÀ-ÿ])/g, '$1 $2').replace(/\s+/g, ' ').trim();
    if (role === 'chapter' || role === 'title') {
      if (/[A-ZÀ-Ÿ]{4,}/.test(t) && !/[a-zà-ÿ]/.test(t)) t = t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
      if (t && !/[.!?:…]$/.test(t)) t += '.';
    }
    return t;
  }

  async function construireParagraphesPage(num, forcerIntelligent = false) {
    const { lignes, medianFontSize, medianGap } = await obtenirLignesFiltrees(num);
    if (lignes.length === 0) return [];
    if (!forcerIntelligent && !el.modeIntelligent.checked) return [{ text: lignes.map(l => l.text).join(' '), role: 'body', isHeading: false }];
    const detecterRole = (l, idx) => {
      const txt = l.text.trim();
      if (/^(chapitre|chapter|partie|part|tome|livre|leçon|section|module|acte|sc[èe]ne)\s+(\d+|[ivxlcdm]+)\b/i.test(txt) && txt.length < 110) return 'chapter';
      if (/^(préface|avant-propos|introduction|conclusion|épilogue|prologue|remerciements)$/i.test(txt)) return 'chapter';
      if (l.fontSize >= medianFontSize * 1.18 && txt.length < 120) return 'title';
      if (txt.length >= 5 && txt.length < 85 && /\s/.test(txt) && /[A-ZÀ-Ÿ]{3,}/.test(txt) && !/[a-zà-ÿ]/.test(txt)) {
        const pU = idx > 0 && !/[a-zà-ÿ]/.test(lignes[idx - 1].text), nU = idx + 1 < lignes.length && !/[a-zà-ÿ]/.test(lignes[idx + 1].text);
        if (!pU && !nU) return 'title';
      }
      return 'body';
    };
    const groupes = []; let cur = null;
    for (let i = 0; i < lignes.length; i++) {
      const l = lignes[i]; let role = detecterRole(l, i);
      const prev = i > 0 ? lignes[i - 1] : null, dy = prev ? (prev.y - l.y) : 0;
      if (cur && cur.role === 'chapter' && l.text.length < 90 && !/[.!?]$/.test(l.text) && (role === 'title' || cur.text.length < 24)) {
        cur.text = cur.text.replace(/\.$/, '') + (/[:—-]$/.test(cur.text) ? ' ' : ' : ') + l.text; continue;
      }
      if (role === 'body' && /^(?:[☞•▪‣◦●]|\d{1,2}[.)]\s)/.test(l.text)) role = 'point';
      if (!prev || role === 'chapter' || role === 'title' || role === 'point' || (cur && cur.isHeading) || (dy > medianGap * 1.65) || (dy < -medianFontSize * 3)) {
        if (cur) groupes.push(cur);
        cur = { text: l.text, role, isHeading: (role === 'chapter' || role === 'title') };
      } else cur.text = joindreAvecGestionTraitDUnion(cur.text, l.text);
    }
    if (cur) groupes.push(cur);
    const nettoyes = groupes.map(g => ({ text: nettoyerTextePourAudio(g.text, g.role), role: g.role, isHeading: g.isHeading })).filter(g => g.text.length > 0);
    const fusionnes = [];
    for (const g of nettoyes) {
      const last = fusionnes[fusionnes.length - 1];
      if (last && !last.isHeading && !g.isHeading && !texteTerminePhrase(last.text)) last.text = joindreAvecGestionTraitDUnion(last.text, g.text);
      else fusionnes.push(g);
    }
    return fusionnes;
  }

  const TOKEN_DOT = '\uE000';
  function protegerAbreviations(texte) {
    return texte.replace(/(\d)\.(\d)/g, `$1${TOKEN_DOT}$2`).replace(/\b([A-ZÀ-Ÿ])\.(?=\s*[-–]?\s*[A-ZÀ-Ÿ])/g, `$1${TOKEN_DOT}`)
      .replace(/\b(M|Mr|Mme|Mlle|Dr|Pr|Prof|St|Ste|Mgr|Fr|Sr)\.(?=\s+[A-ZÀ-Ÿ])/g, `$1${TOKEN_DOT}`)
      .replace(/\b(cf|ex|vol|ch|chap|fig|art|pp|p|v|vs)\.(?=\s+[a-zà-ÿ0-9,;])/gi, `$1${TOKEN_DOT}`);
  }
  function restaurerAbreviations(t) { return t.replace(/\uE000/g, '.'); }
  function texteTerminePhrase(t) { return !t || /[.!?…](?:[»"')\]\s]*)$/.test(protegerAbreviations(t.trim())); }
  function decouperEnPhrases(texte) {
    if (!texte) return [];
    const prot = protegerAbreviations(texte);
    return (prot.match(/[^.!?…]+(?:[.!?…]+[»"')\]\s]*)|[^.!?…]+$/g) || [prot]).map(p => restaurerAbreviations(p).trim()).filter(p => p.length > 0 && !/^[.,!?;:»"')\]\s]+$/.test(p));
  }
  function decouperPourVoix(phrase, rate, voiceObj) {
    const maxLen = (voiceObj && voiceObj.localService === true) ? 260 : Math.max(165, Math.min(230, Math.round(205 * Math.min(1.15, rate))));
    if (phrase.length <= maxLen) return [phrase];
    const segs = []; let reste = phrase;
    while (reste.length > maxLen) {
      let cut = -1;
      for (const sep of ['; ', ': ', ', ', ' — ']) { const i = reste.lastIndexOf(sep, maxLen); if (i > 60 && i > cut) cut = i + sep.length - 1; }
      if (cut === -1) for (const cj of [' mais ', ' donc ', ' car ', ' parce que ', ' et ', ' ou ', ' qui ', ' que ', ' pour ', ' dans ', ' avec ']) { const i = reste.lastIndexOf(cj, maxLen); if (i > 75 && i > cut) cut = i; }
      if (cut === -1) cut = reste.lastIndexOf(' ', maxLen);
      if (cut <= 0) cut = maxLen;
      segs.push(reste.slice(0, cut).trim()); reste = reste.slice(cut).trim();
    }
    if (reste) segs.push(reste);
    return segs.filter(Boolean);
  }
  function extraireFinDePhraseDepuisPage(paras) {
    if (!paras || paras.length === 0) return { fragment: '', resteParagraphes: [], terminee: true };
    if (paras[0].isHeading) return { fragment: '', resteParagraphes: paras, terminee: true };
    const ps = decouperEnPhrases(paras[0].text);
    if (ps.length === 0) return { fragment: '', resteParagraphes: paras.slice(1), terminee: true };
    const p1 = ps[0], term = texteTerminePhrase(p1), reste1 = ps.slice(1).join(' ').trim(), resteP = paras.slice(1);
    if (reste1) resteP.unshift({ text: reste1, role: 'body', isHeading: false });
    return { fragment: p1, resteParagraphes: resteP, terminee: term };
  }
  async function construirePhrasesPage(num, skipDebutSiRaccorde, options = {}) {
    const { sansTitres = false, forcerIntelligent = false } = options;
    let paras = await construireParagraphesPage(num, forcerIntelligent);
    if (!(forcerIntelligent || el.modeIntelligent.checked)) {
      return { phrases: decouperEnPhrases(paras.map(p => p.text).join(' ').trim()).map(text => ({ text, role: 'body', pauseBefore: 0, pauseAfter: 110, isParaEnd: false })), raccordeFin: false };
    }
    if (skipDebutSiRaccorde && paras.length > 0 && !paras[0].isHeading) paras = extraireFinDePhraseDepuisPage(paras).resteParagraphes;
    let raccordeFin = false;
    if (paras.length > 0 && num < pdfDoc.numPages) {
      let dernier = paras[paras.length - 1];
      if (!dernier.isHeading && !texteTerminePhrase(dernier.text)) {
        let look = num + 1, chars = 0;
        while (look <= pdfDoc.numPages && chars < 1200) {
          const suivP = await construireParagraphesPage(look, forcerIntelligent);
          if (suivP.length === 0) { look++; continue; }
          const { fragment, terminee } = extraireFinDePhraseDepuisPage(suivP);
          if (!fragment) break;
          dernier.text = joindreAvecGestionTraitDUnion(dernier.text, fragment);
          chars += fragment.length; raccordeFin = true;
          if (terminee || texteTerminePhrase(dernier.text)) break;
          look++;
        }
        if (!texteTerminePhrase(dernier.text)) dernier.text += '.';
      }
    }
    const out = [];
    for (const p of paras) {
      if (sansTitres && p.isHeading) continue;
      if (p.role === 'chapter' || p.role === 'title') {
        out.push({ text: p.text, role: p.role, pauseBefore: p.role === 'chapter' ? 420 : 280, pauseAfter: p.role === 'chapter' ? 650 : 450, isParaEnd: true });
        continue;
      }
      const ps = decouperEnPhrases(p.text);
      ps.forEach((ph, idx) => {
        if (sansTitres && /^(chapitre|chapter|partie|part|section|leçon|module|préface|avant-propos|sommaire|table des matières)\b/i.test(ph) && ph.length < 95) return;
        const fin = (idx === ps.length - 1);
        out.push({ text: ph, role: p.role || 'body', pauseBefore: (idx === 0 && p.role === 'point') ? 200 : 0, pauseAfter: fin ? 320 : 100, isParaEnd: fin });
      });
    }
    return { phrases: out, raccordeFin };
  }
  function prechargerPagesSuivantes(num, count = 4) {
    if (!pdfDoc) return;
    for (let p = num + 1; p <= Math.min(pdfDoc.numPages, num + count); p++) getPageRaw(p).catch(() => {});
  }

  // --- RÉSUMÉ ---
  function estPageArrierePlanOuParasite(raw, phrases, pageNum, totalPages) {
    if (!phrases || phrases.length === 0 || estPageSommaireTexte(raw.lignes) || estPageCopyrightOuMentions(raw.lignes)) return true;
    if (pageNum > totalPages * 0.78 && /^(bibliographie|index|annexe|glossaire|table des matières|sommaire|du même auteur|à propos de l['’]auteur)\b/i.test(raw.lignes.slice(0, 4).map(l => l.text).join(' ').toLowerCase())) return true;
    return false;
  }
  async function extraireTexteReelLivre(myGenId) {
    const total = pdfDoc.numPages, start = Math.max(1, bookFirstRealPage), pagesP = new Array(total + 1);
    let skip = false;
    for (let p = start; p <= total; p++) {
      if (myGenId !== summaryGenId) return null;
      if ((p - start) % 6 === 0 || p === total) el.statusBar.textContent = `Analyse du livre : ${Math.round(((p - start + 1) / Math.max(1, total - start + 1)) * 55)}% (p.${p}/${total})...`;
      const raw = await getPageRaw(p);
      const { phrases, raccordeFin } = await construirePhrasesPage(p, skip, { sansTitres: true, forcerIntelligent: true });
      skip = raccordeFin;
      const textes = phrases.map(x => x.text);
      pagesP[p] = estPageArrierePlanOuParasite(raw, textes, p, total) ? [] : textes;
      if (p % 8 === 0) await new Promise(r => setTimeout(r, 0));
    }
    const blocs = [], allP = [];
    for (let p = start; p <= total; p++) { const ps = pagesP[p] || []; if (ps.length > 0) { blocs.push(ps.join(' ')); for (const ph of ps) allP.push(ph); } }
    return { texteComplet: blocs.join('\n\n'), toutesPhrases: allP };
  }
  function instructionsLongueur() {
    if (el.aiLength.value === 'court') return 'environ 250 à 400 mots (3 à 4 paragraphes denses)';
    if (el.aiLength.value === 'detaille') return 'environ 900 à 1300 mots (7 à 10 paragraphes riches et très explicites)';
    return 'environ 500 à 750 mots (5 à 7 paragraphes bien développés)';
  }
  const SYSTEM_PROMPT_CONTRACTION = `Tu es un expert en contraction de texte et en synthèse littéraire orale.\nTon rôle est de produire un VÉRITABLE résumé analytique et pédagogique (contraction de texte) destiné à être écouté.\nRÈGLES STRICTES :\n1. NE RÉCITE JAMAIS et ne recopie pas les phrases du livre. Reformule intégralement toutes les idées avec tes propres mots, de façon claire, fluide, naturelle et compréhensible à l'oreille.\n2. INTERDICTION TOTALE de mettre des titres, sous-titres, noms de chapitres, numéros, puces ou formatage Markdown (pas de **, pas de #, pas de -, pas de "Introduction :", pas de "Chapitre 1").\n3. Écris uniquement en paragraphes continus et bien enchaînés par des transitions logiques naturelles.\n4. Celui qui écoute ce résumé sans avoir lu le livre doit TOUT comprendre : le sujet et le problème central, la logique complète du raisonnement étape par étape, les concepts ou principes concrets expliqués simplement, et l'enseignement final.\n5. Rédige exclusivement en français courant et fluide. N'écris aucune phrase méta du type "Ce livre s'intitule..." ou "Voici la contraction du texte...". Entre directement dans le propos.`;

  async function listerModelesGemini(apiKey) {
    if (geminiModelsCache.has(apiKey)) return geminiModelsCache.get(apiKey);
    const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.error?.message || `Clé Gemini invalide (${resp.status})`);
    const models = (data.models || []).filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent') && m.name && /gemini/i.test(m.name) && !/embedding|imagen|tts|aqa|robotics|computer-use|image|audio/i.test(m.name));
    const score = n => { n = n.toLowerCase(); let s = n.includes('flash') ? 100 : 0; s += n.includes('2.5') ? 50 : n.includes('3') ? 45 : n.includes('2.0') ? 35 : n.includes('latest') ? 30 : 0; if (n.includes('pro')) s += 10; if (n.includes('lite')) s -= 5; if (n.includes('exp') || n.includes('preview')) s -= 3; return s; };
    const tries = models.sort((a, b) => score(b.name) - score(a.name)).map(m => m.name);
    if (tries.length === 0) throw new Error('Aucun modèle Gemini disponible.');
    geminiModelsCache.set(apiKey, tries);
    return tries;
  }
  async function appelerGemini(promptText, apiKey) {
    const modeles = await listerModelesGemini(apiKey), fullPrompt = `${SYSTEM_PROMPT_CONTRACTION}\n\n---\n\n${promptText}`;
    let lastErr = '';
    for (const mp of modeles.slice(0, 5)) {
      const url = `https://generativelanguage.googleapis.com/v1beta/${mp.startsWith('models/') ? mp : `models/${mp}`}:generateContent?key=${encodeURIComponent(apiKey)}`;
      for (let t = 0; t < 2; t++) {
        const resp = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: fullPrompt }] }], generationConfig: { temperature: 0.4, maxOutputTokens: 4096 } }) });
        const data = await resp.json().catch(() => ({}));
        if (resp.status === 429 && t === 0) { el.statusBar.textContent = 'Pause courte (quota)... reprise dans 8s...'; await new Promise(r => setTimeout(r, 8000)); continue; }
        if (!resp.ok) { lastErr = data?.error?.message || `Erreur ${resp.status}`; break; }
        const txt = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
        if (txt.trim()) return txt.trim();
        lastErr = 'Réponse vide'; break;
      }
    }
    throw new Error(lastErr || 'Erreur Gemini');
  }
  async function appelerOpenAICompatible(url, model, apiKey, userPrompt, t = 0) {
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ model, messages: [{ role: 'system', content: SYSTEM_PROMPT_CONTRACTION }, { role: 'user', content: userPrompt }], temperature: 0.4 }) });
    if (resp.status === 429 && t < 2) { el.statusBar.textContent = 'Pause courte... reprise dans 6s...'; await new Promise(r => setTimeout(r, 6000)); return appelerOpenAICompatible(url, model, apiKey, userPrompt, t + 1); }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.error?.message || `Erreur API (${resp.status})`);
    const txt = data?.choices?.[0]?.message?.content || '';
    if (!txt.trim()) throw new Error('Réponse vide');
    return txt.trim();
  }
  async function appelerProxyPartage(userPrompt) {
    const resp = await fetch(PROXY_IA_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: `${SYSTEM_PROMPT_CONTRACTION}\n\n---\n\n${userPrompt}`, length: el.aiLength.value }) });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.error || `Erreur serveur résumé (${resp.status})`);
    const txt = data?.summary || data?.text || '';
    if (!txt.trim()) throw new Error('Réponse vide du serveur');
    return txt.trim();
  }
  async function appelerIA(userPrompt) {
    if (PROXY_IA_URL && PROXY_IA_URL.trim()) return appelerProxyPartage(userPrompt);
    const prov = el.aiProvider.value, apiKey = nettoyerCle(el.aiKey.value || localStorage.getItem(`voxpdf_key_${prov}`));
    if (prov === 'gemini') return appelerGemini(userPrompt, apiKey);
    if (prov === 'groq') return appelerOpenAICompatible('https://api.groq.com/openai/v1/chat/completions', 'llama-3.3-70b-versatile', apiKey, userPrompt);
    return appelerOpenAICompatible('https://api.openai.com/v1/chat/completions', 'gpt-4o-mini', apiKey, userPrompt);
  }
  function decouperTexteEnMorceaux(texte, maxChars) {
    if (texte.length <= maxChars) return [texte];
    const morceaux = []; let pos = 0;
    while (pos < texte.length) {
      let fin = Math.min(texte.length, pos + maxChars);
      if (fin < texte.length) {
        const cut = texte.lastIndexOf('\n\n', fin);
        if (cut > pos + maxChars * 0.5) fin = cut;
        else { const cutP = texte.lastIndexOf('. ', fin); if (cutP > pos + maxChars * 0.5) fin = cutP + 1; }
      }
      morceaux.push(texte.slice(pos, fin).trim()); pos = fin;
    }
    return morceaux.filter(Boolean);
  }
  function nettoyerContractionIA(rawText) {
    const lignes = rawText.replace(/\r\n/g, '\n').split(/\n+/).map(l => l.replace(/^#{1,6}\s+/, '').replace(/^[-•*▪]\s+/, '').replace(/^\d+[.)]\s+/, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/__([^_]+)__/g, '$1').trim()).filter(l => l.length > 0 && !(l.length < 65 && !/[.!?…]$/.test(l)));
    const paragraphs = [], flatPhrases = [];
    for (const p of lignes) { const ps = decouperEnPhrases(p); if (ps.length > 0) { paragraphs.push(ps); for (const ph of ps) flatPhrases.push(ph); } }
    return { paragraphs, phrases: flatPhrases, isAI: true };
  }
  async function genererContractionIA(myGenId, extrait) {
    const prov = el.aiProvider.value, chunkMax = (PROXY_IA_URL || prov === 'gemini') ? 240000 : (prov === 'openai' ? 85000 : 16000);
    let tranches = decouperTexteEnMorceaux(extrait.texteComplet, chunkMax);
    if (tranches.length > 6 && !PROXY_IA_URL && prov === 'groq') {
      const fusion = [], pas = tranches.length / 6;
      for (let i = 0; i < 6; i++) fusion.push(tranches[Math.floor(i * pas)].slice(0, chunkMax));
      tranches = fusion;
    }
    const cible = instructionsLongueur();
    if (tranches.length === 1) {
      el.statusBar.textContent = 'Rédaction du résumé fluide...';
      const rep = await appelerIA(`Voici le texte intégral d'un livre intitulé "${pdfNom}".\nRédige une véritable contraction de texte en français d'une longueur d'${cible}, en paragraphes continus sans aucun titre ni liste, qui permet à un auditeur qui n'a pas lu le livre de comprendre toute son essence, sa logique et ses enseignements :\n\n${tranches[0]}`);
      return myGenId === summaryGenId ? nettoyerContractionIA(rep) : null;
    }
    const syntheses = [];
    for (let i = 0; i < tranches.length; i++) {
      if (myGenId !== summaryGenId) return null;
      el.statusBar.textContent = `Synthèse partie ${i + 1}/${tranches.length} (${55 + Math.round(((i + 1) / (tranches.length + 1)) * 35)}%)...`;
      syntheses.push(await appelerIA(`Voici la partie ${i + 1} sur ${tranches.length} du livre "${pdfNom}". Contracte-la en 2 ou 3 paragraphes fluides et explicites (sans titre, sans liste, entièrement reformulés avec tes mots) en expliquant toutes les idées essentielles et les arguments développés :\n\n${tranches[i]}`));
    }
    if (myGenId !== summaryGenId) return null;
    el.statusBar.textContent = 'Finalisation du résumé...';
    const finalOut = await appelerIA(`Voici les contractions successives des différentes parties du livre "${pdfNom}". Unifie-les en UNE SEULE contraction de texte parfaitement fluide, naturelle à écouter, d'${cible}, en paragraphes continus sans aucun titre, sans répétition et avec des transitions soignées, afin que l'auditeur comprenne tout le livre du début à la fin :\n\n${syntheses.join('\n\n')}`);
    return myGenId === summaryGenId ? nettoyerContractionIA(finalOut) : null;
  }

  const STOPWORDS = new Set(['alors','ainsi','apres','après','assez','aussi','autre','autres','avant','avec','avoir','beaucoup','bien','car','ceci','cela','celle','celles','celui','cependant','certains','cette','ceux','chaque','chez','comme','comment','contre','dans','depuis','des','deja','déjà','donc','dont','elle','elles','encore','entre','envers','etait','était','etaient','étaient','etre','être','faire','fait','faut','fois','grace','grâce','hors','ici','ils','jamais','jusqu','laquelle','lequel','lesquelles','lesquels','leur','leurs','lors','lorsque','mais','malgre','malgré','meme','même','moins','mon','nos','notre','nous','pendant','parce','parmi','part','peu','peut','peuvent','plus','plusieurs','pour','pourquoi','pourtant','presque','puis','quand','quant','quel','quelle','quelles','quels','quelque','quelques','qui','quoi','sans','selon','sera','seront','ses','seulement','soit','sont','sous','souvent','suis','sur','tandis','tant','telle','tellement','telles','tels','toujours','tous','tout','toute','toutes','tres','très','trop','vers','voici','voila','voilà','votre','vous','étaient','page','chapitre']);
  function tokeniserMotsClefs(t) { return t.toLowerCase().replace(/[^a-zà-ÿ0-9\s-]/g, ' ').split(/\s+/).filter(w => w.length >= 4 && !STOPWORDS.has(w) && !/^\d+$/.test(w)); }
  function similariteJaccard(a, b) { if (a.size === 0 || b.size === 0) return 0; let inter = 0; for (const m of a) if (b.has(m)) inter++; return inter / Math.min(a.size, b.size); }
  function genererCondenseDirect(extrait) {
    const toutes = extrait.toutesPhrases, tf = new Map();
    for (const ph of toutes) for (const w of new Set(tokeniserMotsClefs(ph))) tf.set(w, (tf.get(w) || 0) + 1);
    const maxTf = Math.max(1, ...tf.values()), tfN = new Map();
    for (const [k, v] of tf.entries()) tfN.set(k, v / maxTf);
    const nbBlocs = Math.min(6, Math.max(3, Math.round(toutes.length / 45))), taille = Math.ceil(toutes.length / nbBlocs);
    const deja = [], paragraphs = [], flatPhrases = [];
    for (let b = 0; b < nbBlocs; b++) {
      const bloc = toutes.slice(b * taille, Math.min(toutes.length, (b + 1) * taille));
      const scored = bloc.map((ph, idx) => {
        if (ph.length < 55 || ph.length > 360) return { idx, ph, score: -10 };
        const mots = tokeniserMotsClefs(ph); if (mots.length < 6) return { idx, ph, score: -10 };
        let s = 0; for (const w of new Set(mots)) s += (tfN.get(w) || 0);
        s /= Math.sqrt(mots.length + 2);
        if (/\b(essentiel|important|fondamental|principe|signifie|consiste|permet|objectif|raison|conclusion|il faut|nous devons)\b/i.test(ph)) s += 2.6;
        if (/^(il |elle |cela |ceci |et |mais )/i.test(ph)) s -= 1.5;
        return { idx, ph, score: s };
      }).filter(x => x.score > 0).sort((a, b2) => b2.score - a.score);
      const sel = [];
      for (const it of scored) { if (sel.length >= 4) break; const set = new Set(tokeniserMotsClefs(it.ph)); if (!deja.some(p => similariteJaccard(set, p) > 0.45)) { sel.push(it); deja.push(set); } }
      sel.sort((a, b2) => a.idx - b2.idx);
      if (sel.length > 0) { const para = sel.map(s => s.ph); paragraphs.push(para); flatPhrases.push(...para); }
    }
    if (flatPhrases.length === 0) { const fb = toutes.slice(0, Math.min(8, toutes.length)); return { paragraphs: [fb], phrases: fb, isAI: false }; }
    return { paragraphs, phrases: flatPhrases, isAI: false };
  }

  // --- UI RÉSUMÉ ---
  function setModeResumeUI(actif) {
    el.modeResume.checked = actif;
    el.btnQuickResume.classList.toggle('resume-on', actif);
    swapLucideIcon(el.btnQuickResume, actif ? 'book-open' : 'sparkles');
    el.btnQuickResumeText.textContent = actif ? 'Livre' : 'Résumé';
    el.modeTag.classList.toggle('summary', actif);
    swapLucideIcon(el.modeTag, actif ? 'sparkles' : 'book-open');
    el.modeTagText.textContent = actif ? 'Mode Résumé' : 'Livre complet';
    el.btnCopierResume.style.display = actif ? 'inline-flex' : 'none';
    el.btnRegenererResume.style.display = actif ? 'inline-flex' : 'none';
    majBoutonsEtat();
  }
  function afficherResumeDansLecteur(summary) {
    currentPhrases = []; activePhraseIdx = 0; activeSegIdx = 0; el.textePage.innerHTML = '';
    let globalIdx = 0;
    summary.paragraphs.forEach(paraPhrases => {
      const pEl = document.createElement('p'); pEl.className = 'resume-para';
      paraPhrases.forEach((p, idxInPara) => {
        const idx = globalIdx++, estFin = idxInPara === paraPhrases.length - 1;
        currentPhrases.push({ text: p, role: 'body', pauseBefore: 0, pauseAfter: estFin ? 320 : 100, isParaEnd: estFin });
        const span = document.createElement('span'); span.className = 'phrase'; span.id = `phrase-${idx}`; span.textContent = p + ' ';
        span.onclick = () => { nettoyerTimersEtSynth(); sessionId++; etatLecture = 'playing'; majBoutonsEtat(); activerMaintien(); lireDepuis(idx, 0, sessionId); };
        pEl.appendChild(span);
      });
      el.textePage.appendChild(pEl);
    });
    majProgressionUI(); majMediaSession();
  }
  async function lancerGenerationResume(autoPlay = false) {
    if (!pdfDoc) return;
    summaryGenId++; const myGen = summaryGenId;
    el.textePage.textContent = 'Préparation du résumé du livre en cours...';
    const extrait = await extraireTexteReelLivre(myGen);
    if (!extrait || myGen !== summaryGenId || !el.modeResume.checked) return;
    if (extrait.toutesPhrases.length === 0) {
      cachedSummary = { paragraphs: [['Ce fichier PDF ne contient pas assez de texte exploitable (il semble être scanné en images).']], phrases: ['Ce fichier PDF ne contient pas assez de texte exploitable (il semble être scanné en images).'], isAI: false };
    } else if (aUneConfigIA()) {
      try { const resIA = await genererContractionIA(myGen, extrait); if (myGen !== summaryGenId || !el.modeResume.checked) return; cachedSummary = resIA; }
      catch { cachedSummary = genererCondenseDirect(extrait); }
    } else cachedSummary = genererCondenseDirect(extrait);
    await dbPut('currentSummary', { bookSignature: currentBookSignature, summary: cachedSummary });
    afficherResumeDansLecteur(cachedSummary);
    el.statusBar.textContent = `Résumé prêt (${cachedSummary.paragraphs.length} paragraphes) — appuie sur Écouter.`;
    if (autoPlay) { sessionId++; etatLecture = 'playing'; majBoutonsEtat(); activerMaintien(); lireDepuis(0, 0, sessionId); }
  }
  async function activerModeResume(autoPlay = false) {
    if (!pdfDoc) { setModeResumeUI(false); return alert('Ouvre d’abord un livre PDF !'); }
    bookSavedPage = currentPage; setModeResumeUI(true);
    if (cachedSummary) {
      afficherResumeDansLecteur(cachedSummary);
      el.statusBar.textContent = `Résumé prêt (${cachedSummary.paragraphs.length} paragraphes).`;
      if (autoPlay) { sessionId++; etatLecture = 'playing'; majBoutonsEtat(); activerMaintien(); lireDepuis(0, 0, sessionId); }
      return;
    }
    await lancerGenerationResume(autoPlay);
  }
  async function desactiverModeResume(autoPlay = false) {
    summaryGenId++; setModeResumeUI(false); if (!pdfDoc) return;
    currentPage = Math.max(bookFirstRealPage, bookSavedPage || currentPage || 1);
    await preparerEtAfficherPage(currentPage, false);
    el.statusBar.textContent = `Livre complet — Page ${currentPage}/${pdfDoc.numPages}`;
    if (autoPlay) { sessionId++; etatLecture = 'playing'; majBoutonsEtat(); activerMaintien(); lirePage(currentPage, false, sessionId); }
  }
  async function toggleResumeRapide() {
    if (!pdfDoc) return alert('Ouvre d’abord un livre PDF !');
    const enCours = (etatLecture === 'playing'), prochain = !el.modeResume.checked;
    arreter();
    if (prochain) await activerModeResume(enCours); else await desactiverModeResume(enCours);
  }
  function copierResume() {
    if (!cachedSummary) return;
    navigator.clipboard.writeText(cachedSummary.paragraphs.map(p => p.join(' ')).join('\n\n').trim()).then(() => {
      const span = el.btnCopierResume.querySelector('span');
      if (span) { const old = span.textContent; span.textContent = 'Copié'; setTimeout(() => { span.textContent = old; }, 1500); }
    }).catch(() => {});
  }

  // --- MOTEUR DE LECTURE ---
  async function preparerEtAfficherPage(num, skipDebut) {
    if (!pdfDoc) return false;
    const { phrases, raccordeFin } = await construirePhrasesPage(num, skipDebut);
    skipNextPageOpening = raccordeFin; currentPhrases = phrases; activePhraseIdx = 0; activeSegIdx = 0;
    el.textePage.innerHTML = '';
    if (currentPhrases.length === 0) {
      el.textePage.textContent = '(Page vide, image ou suite déjà lue sur la page précédente)';
    } else {
      currentPhrases.forEach((item, idx) => {
        const span = document.createElement('span');
        span.className = 'phrase' + (item.role === 'chapter' ? ' role-chapter' : item.role === 'title' ? ' role-title' : '');
        span.id = `phrase-${idx}`; span.textContent = item.text + ' ';
        span.onclick = () => { nettoyerTimersEtSynth(); sessionId++; etatLecture = 'playing'; majBoutonsEtat(); activerMaintien(); lireDepuis(idx, 0, sessionId); };
        el.textePage.appendChild(span);
        if (item.isParaEnd && item.role !== 'chapter' && item.role !== 'title' && idx < currentPhrases.length - 1) {
          const br = document.createElement('span'); br.className = 'para-break'; el.textePage.appendChild(br);
        }
      });
    }
    el.pageNum.value = num; bookSavedPage = num;
    if (pdfStorageKey) localStorage.setItem(pdfStorageKey, num);
    majProgressionUI(); majSelectionChapitre(); majMediaSession(); prechargerPagesSuivantes(num, 4);
    return currentPhrases.length > 0;
  }
  function surlignerPhrase(idx) {
    document.querySelectorAll('.phrase.active').forEach(n => n.classList.remove('active'));
    const node = document.getElementById(`phrase-${idx}`);
    if (node) { node.classList.add('active'); if (!document.hidden) node.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }
  function majBoutonsEtat() {
    const r = el.modeResume.checked;
    el.btnPlayPause.classList.remove('paused', 'summary-theme'); el.eqAnim.classList.remove('active');
    if (etatLecture === 'playing') {
      swapLucideIcon(el.btnPlayPause, 'pause'); el.btnPlayPauseText.textContent = 'Pause'; el.btnPlayPause.classList.add('paused'); el.eqAnim.classList.add('active');
    } else if (etatLecture === 'paused') {
      swapLucideIcon(el.btnPlayPause, 'play'); el.btnPlayPauseText.textContent = 'Reprendre'; if (r) el.btnPlayPause.classList.add('summary-theme');
    } else {
      swapLucideIcon(el.btnPlayPause, 'play'); el.btnPlayPauseText.textContent = 'Écouter'; if (r) el.btnPlayPause.classList.add('summary-theme');
    }
  }
  function nettoyerTimersEtSynth() {
    utteranceToken++; clearTimeout(watchdogTimer); clearTimeout(nextStepTimer);
    for (const u of activeUtterances) { u.onstart = null; u.onend = null; u.onerror = null; u.onboundary = null; }
    activeUtterances = [];
    if (synth.speaking || synth.pending || synth.paused) synth.cancel();
  }
  function togglePlayPause() { if (!pdfDoc) return alert('Ouvre d’abord un livre PDF !'); if (etatLecture === 'stopped') demarrerLecture(); else pauser(); }
  function demarrerLecture() {
    if (!pdfDoc) return alert('Ouvre d’abord un livre PDF !');
    if (etatLecture === 'paused') { pauser(); return; }
    if (el.modeResume.checked && (!cachedSummary || currentPhrases.length === 0)) { activerModeResume(true); return; }
    sessionForcerVoixLocale = !navigator.onLine;
    nettoyerTimersEtSynth(); sessionId++; etatLecture = 'playing'; majBoutonsEtat(); activerMaintien();
    const mySession = sessionId;
    nextStepTimer = setTimeout(() => {
      if (mySession !== sessionId || etatLecture !== 'playing') return;
      if (el.modeResume.checked) lireDepuis(activePhraseIdx || 0, 0, mySession); else lirePage(currentPage, false, mySession);
    }, 60);
  }
  async function lirePage(num, skipDebut, mySession) {
    if (mySession !== sessionId || etatLecture !== 'playing' || !pdfDoc) return;
    if (num > pdfDoc.numPages) { el.statusBar.textContent = 'Fin du livre atteinte.'; arreter(); return; }
    currentPage = num;
    const ok = await preparerEtAfficherPage(num, skipDebut);
    if (mySession !== sessionId || etatLecture !== 'playing') return;
    if (!ok) {
      if (document.hidden) lirePage(num + 1, false, mySession);
      else nextStepTimer = setTimeout(() => lirePage(num + 1, false, mySession), 30);
      return;
    }
    lireDepuis(0, 0, mySession);
  }
  function lireDepuis(phraseIdx, startSegIdx, mySession) {
    if (mySession !== sessionId || etatLecture !== 'playing') return;
    const resumeOn = el.modeResume.checked;
    if (phraseIdx >= currentPhrases.length) {
      if (resumeOn) { el.statusBar.textContent = 'Fin du résumé atteinte.'; arreter(); }
      else lirePage(currentPage + 1, skipNextPageOpening, mySession);
      return;
    }
    const baseRate = parseFloat(el.vitesse.value) || 0.9, voiceInit = choisirVoixAdapteeReseau(false);
    const itemPhrase = currentPhrases[phraseIdx], segs = decouperPourVoix(itemPhrase.text, baseRate, voiceInit);
    let segIdx = Math.min(startSegIdx, Math.max(0, segs.length - 1));
    let effectiveRate = baseRate;
    if (itemPhrase.role === 'chapter') effectiveRate = Math.max(0.7, +(baseRate * 0.90).toFixed(2));
    else if (itemPhrase.role === 'title') effectiveRate = Math.max(0.7, +(baseRate * 0.94).toFixed(2));
    activePhraseIdx = phraseIdx; activeSegIdx = segIdx; surlignerPhrase(phraseIdx);
    const roleLabel = itemPhrase.role === 'chapter' ? 'Chapitre' : (itemPhrase.role === 'title' ? 'Titre' : `Phrase ${phraseIdx + 1}/${currentPhrases.length}`);
    el.statusBar.textContent = resumeOn ? `Résumé — Phrase ${phraseIdx + 1}/${currentPhrases.length}` : `Page ${currentPage}/${pdfDoc.numPages} — ${roleLabel}`;

    function jouerSegment() {
      if (mySession !== sessionId || etatLecture !== 'playing') return;
      if (segIdx >= segs.length) {
        const delaiApres = document.hidden ? 0 : (itemPhrase.pauseAfter || 100);
        if (delaiApres > 0) nextStepTimer = setTimeout(() => lireDepuis(phraseIdx + 1, 0, mySession), delaiApres);
        else lireDepuis(phraseIdx + 1, 0, mySession);
        return;
      }
      activeSegIdx = segIdx;
      const myToken = ++utteranceToken;
      let handled = false, hasBoundary = false, startedAt = Date.now();
      const texteSeg = segs[segIdx], u = new SpeechSynthesisUtterance(texteSeg), v = choisirVoixAdapteeReseau(sessionForcerVoixLocale);
      if (v) { u.voice = v; u.lang = (v.lang || 'fr-FR').replace('_', '-'); } else u.lang = 'fr-FR';
      u.rate = effectiveRate; u.volume = 1;
      const dureeEstimee = Math.round((texteSeg.length / 7.5) * (1000 / effectiveRate));
      const initWd = Math.max(16000, dureeEstimee + 10000), boundWd = Math.max(15000, Math.round(dureeEstimee * 0.9) + 6000);
      const armerWd = delai => {
        clearTimeout(watchdogTimer);
        watchdogTimer = setTimeout(() => {
          if (handled || myToken !== utteranceToken || mySession !== sessionId || etatLecture !== 'playing') return;
          nettoyerTimersEtSynth(); sessionId++; const ns = sessionId;
          nextStepTimer = setTimeout(() => { if (ns === sessionId && etatLecture === 'playing') lireDepuis(phraseIdx, segIdx, ns); }, 90);
        }, delai);
      };
      u.onstart = () => { if (handled || myToken !== utteranceToken || mySession !== sessionId || etatLecture !== 'playing') return; startedAt = Date.now(); armerWd(hasBoundary ? boundWd : initWd); };
      u.onboundary = () => { if (handled || myToken !== utteranceToken || mySession !== sessionId || etatLecture !== 'playing') return; hasBoundary = true; armerWd(boundWd); };
      const finir = (enErreur = false, errCode = '') => {
        if (handled) return; handled = true; clearTimeout(watchdogTimer);
        u.onstart = null; u.onend = null; u.onerror = null; u.onboundary = null;
        activeUtterances = activeUtterances.filter(x => x !== u);
        if (mySession !== sessionId || etatLecture !== 'playing') return;
        const voixMuette = (enErreur && v && v.localService) || (!enErreur && !hasBoundary && texteSeg.length >= 25 && (Date.now() - startedAt) < 120);
        if (voixMuette && v) {
          const vid = getVoiceId(v); silentVoiceURIs.add(vid); majLabelsVoixMuettes();
          const remp = choisirVoixAdapteeReseau(sessionForcerVoixLocale);
          if (remp && getVoiceId(remp) !== vid) {
            el.voix.value = getVoiceId(remp); localStorage.setItem('pdf_voice_uri', el.voix.value); localStorage.setItem('pdf_voice', remp.name);
            el.statusBar.textContent = `Voix « ${v.name} » muette (${errCode || 'indisponible'}) — bascule sur « ${remp.name} ».`;
            nettoyerTimersEtSynth(); sessionId++; const ns = sessionId;
            nextStepTimer = setTimeout(() => { if (ns === sessionId && etatLecture === 'playing') lireDepuis(phraseIdx, segIdx, ns); }, 90);
            return;
          }
          el.statusBar.textContent = 'Aucune voix audible disponible sur cet appareil.'; arreter(); return;
        }
        if (enErreur && v && !v.localService && !sessionForcerVoixLocale) {
          sessionForcerVoixLocale = true;
          const loc = choisirVoixAdapteeReseau(true);
          if (loc) {
            el.voix.value = getVoiceId(loc); el.statusBar.textContent = `Connexion instable — bascule hors-ligne sur « ${loc.name} ».`;
            nettoyerTimersEtSynth(); sessionId++; const ns = sessionId;
            nextStepTimer = setTimeout(() => { if (ns === sessionId && etatLecture === 'playing') lireDepuis(phraseIdx, segIdx, ns); }, 90);
            return;
          }
        }
        segIdx++;
        if (segIdx < segs.length) {
          jouerSegment();
        } else {
          const delaiApres = document.hidden ? 0 : (itemPhrase.pauseAfter || 100);
          if (delaiApres > 0) nextStepTimer = setTimeout(() => lireDepuis(phraseIdx + 1, 0, mySession), delaiApres);
          else lireDepuis(phraseIdx + 1, 0, mySession);
        }
      };
      u.onend = () => finir(false);
      u.onerror = ev => { const c = ev && ev.error ? ev.error : ''; if (c !== 'canceled' && c !== 'interrupted') finir(true, c); };
      activeUtterances.push(u); armerWd(initWd);
      if (synth.paused) synth.resume();
      synth.speak(u);
    }
    const delaiAvant = (!document.hidden && segIdx === 0 && itemPhrase.pauseBefore) ? itemPhrase.pauseBefore : 0;
    if (delaiAvant > 0) nextStepTimer = setTimeout(jouerSegment, delaiAvant);
    else jouerSegment();
  }
  function pauser() {
    if (!pdfDoc || etatLecture === 'stopped') return;
    const r = el.modeResume.checked;
    if (etatLecture === 'playing') {
      etatLecture = 'paused'; sessionId++; nettoyerTimersEtSynth(); keepAliveAudio.pause(); libererWakeLock(); majBoutonsEtat();
      if (pendingAppReload) { location.reload(); return; }
      el.statusBar.textContent = r ? `Résumé en pause — Phrase ${activePhraseIdx + 1}/${currentPhrases.length}` : `En pause — p.${currentPage}/${pdfDoc.numPages}, Phrase ${activePhraseIdx + 1}/${currentPhrases.length}`;
    } else if (etatLecture === 'paused') {
      etatLecture = 'playing'; majBoutonsEtat(); activerMaintien();
      const pIdx = activePhraseIdx, sIdx = activeSegIdx;
      nettoyerTimersEtSynth(); sessionId++; const mySession = sessionId;
      nextStepTimer = setTimeout(() => { if (mySession === sessionId && etatLecture === 'playing') lireDepuis(pIdx, sIdx, mySession); }, 60);
    }
  }
  function arreter() {
    sessionId++; etatLecture = 'stopped'; clearTimeout(settingRestartTimer); nettoyerTimersEtSynth(); desactiverMaintien(); majBoutonsEtat();
    document.querySelectorAll('.phrase.active').forEach(n => n.classList.remove('active'));
    if (pendingAppReload) { location.reload(); return; }
    if (pdfDoc) el.statusBar.textContent = 'Lecture arrêtée.';
  }
  function phraseRelative(delta) {
    if (!pdfDoc || currentPhrases.length === 0) return;
    const r = el.modeResume.checked, cible = activePhraseIdx + delta;
    if (r) {
      const clamped = Math.max(0, Math.min(currentPhrases.length - 1, cible));
      if (etatLecture === 'playing' || etatLecture === 'paused') { nettoyerTimersEtSynth(); sessionId++; etatLecture = 'playing'; majBoutonsEtat(); activerMaintien(); lireDepuis(clamped, 0, sessionId); }
      else { activePhraseIdx = clamped; surlignerPhrase(clamped); }
      return;
    }
    if (cible < 0) { if (currentPage > 1) allerA(currentPage - 1); return; }
    if (cible >= currentPhrases.length) { if (currentPage < pdfDoc.numPages) allerA(currentPage + 1); return; }
    if (etatLecture === 'playing' || etatLecture === 'paused') { nettoyerTimersEtSynth(); sessionId++; etatLecture = 'playing'; majBoutonsEtat(); activerMaintien(); lireDepuis(cible, 0, sessionId); }
    else { activePhraseIdx = cible; surlignerPhrase(cible); }
  }
  function changerPage(delta) { if (pdfDoc) allerA(Math.max(1, Math.min(pdfDoc.numPages, (el.modeResume.checked ? bookSavedPage : currentPage) + delta))); }
  function allerPage() { if (pdfDoc) allerA(Math.max(1, Math.min(pdfDoc.numPages, parseInt(el.pageNum.value, 10) || 1))); }
  async function allerA(n) {
    if (!pdfDoc) return;
    const enCours = (etatLecture === 'playing');
    arreter();
    if (el.modeResume.checked) setModeResumeUI(false);
    currentPage = n; bookSavedPage = n;
    if (enCours) { sessionForcerVoixLocale = !navigator.onLine; sessionId++; etatLecture = 'playing'; majBoutonsEtat(); activerMaintien(); lirePage(currentPage, false, sessionId); }
    else await preparerEtAfficherPage(currentPage, false);
  }

  // --- ÉVÉNEMENTS ---
  el.btnOpenDrawer.onclick = () => ouvrirDrawer(true);
  el.btnCloseDrawer.onclick = () => ouvrirDrawer(false);
  el.drawerBackdrop.onclick = () => ouvrirDrawer(false);
  if (el.btnQuickChapter) el.btnQuickChapter.onclick = () => ouvrirChapterPopover(true);
  if (el.btnCloseChapterPopover) el.btnCloseChapterPopover.onclick = () => ouvrirChapterPopover(false);
  if (el.chapterBackdrop) el.chapterBackdrop.onclick = () => ouvrirChapterPopover(false);
  if (el.btnPrevChapterQuick) el.btnPrevChapterQuick.onclick = () => chapitreRelatif(-1);
  if (el.btnNextChapterQuick) el.btnNextChapterQuick.onclick = () => chapitreRelatif(1);
  el.btnChangePdf.onclick = () => { el.pdfInput.click(); ouvrirDrawer(false); };
  el.dropZone.addEventListener('dragover', e => { e.preventDefault(); el.dropZone.classList.add('dragover'); });
  el.dropZone.addEventListener('dragleave', () => el.dropZone.classList.remove('dragover'));
  el.dropZone.addEventListener('drop', e => {
    e.preventDefault(); el.dropZone.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) chargerFichierPDF(file);
  });
  el.pdfInput.addEventListener('change', e => { const file = e.target.files[0]; e.target.value = ''; if (file) chargerFichierPDF(file); });
  el.btnFontMinus.onclick = () => changerTailleTexte(-1.5);
  el.btnFontPlus.onclick = () => changerTailleTexte(1.5);
  el.btnCopierResume.onclick = copierResume;
  el.btnRegenererResume.onclick = async () => { if (!pdfDoc) return; arreter(); cachedSummary = null; await dbDelete('currentSummary'); await lancerGenerationResume(false); };
  el.btnQuickResume.onclick = toggleResumeRapide;
  el.btnPrevPhrase.onclick = () => phraseRelative(-1);
  el.btnPlayPause.onclick = togglePlayPause;
  el.btnNextPhrase.onclick = () => phraseRelative(1);
  if (el.btnStop) el.btnStop.onclick = () => { arreter(); ouvrirDrawer(false); };
  el.btnQuickSleep.onclick = cyclerSleepTimer;
  el.btnPrevPage.onclick = () => changerPage(-1);
  el.btnNextPage.onclick = () => changerPage(1);
  el.btnGoPage.onclick = () => { allerPage(); ouvrirDrawer(false); };
  el.pageNum.addEventListener('keydown', e => { if (e.key === 'Enter') { allerPage(); ouvrirDrawer(false); } });
  el.listeChapitres.onchange = () => { const v = parseInt(el.listeChapitres.value, 10); if (v) { allerA(v); ouvrirDrawer(false); } };
  el.voix.onchange = e => {
    const val = e.target.value; sessionForcerVoixLocale = !navigator.onLine;
    localStorage.setItem('pdf_voice_uri', val);
    const chosen = synth.getVoices().find(v => getVoiceId(v) === val);
    if (chosen) localStorage.setItem('pdf_voice', chosen.name);
    if (etatLecture === 'playing') relancerPositionActuelleSiEnCours(true); else testerVoixSelectionnee();
  };
  if (el.btnTestVoice) el.btnTestVoice.onclick = testerVoixSelectionnee;
  el.vitesse.oninput = e => { majPresetsVitesse(e.target.value); localStorage.setItem('pdf_rate', e.target.value); relancerPositionActuelleSiEnCours(false); };
  document.querySelectorAll('.preset-btn').forEach(btn => { btn.onclick = () => setVitesse(parseFloat(btn.dataset.rate)); });
  el.sleepSelect.onchange = () => demarrerSleepTimer(parseInt(el.sleepSelect.value, 10) || 0);
  el.modeResume.onchange = async e => {
    if (!pdfDoc) { e.target.checked = false; return alert('Ouvre d’abord un livre PDF !'); }
    const enCours = (etatLecture === 'playing'); arreter();
    if (e.target.checked) await activerModeResume(enCours); else await desactiverModeResume(enCours);
  };
  el.modeIntelligent.onchange = async () => {
    if (!pdfDoc) return;
    cachedSummary = null; await dbDelete('currentSummary');
    const enCours = etatLecture === 'playing'; arreter();
    if (el.modeResume.checked) await activerModeResume(enCours); else { await preparerEtAfficherPage(currentPage, false); if (enCours) demarrerLecture(); }
  };
  el.garderEcran.onchange = async e => { if (e.target.checked && etatLecture === 'playing') await demanderWakeLock(); else await libererWakeLock(); };
  el.aiProvider.onchange = () => { localStorage.setItem('voxpdf_ai_provider', el.aiProvider.value); chargerCleProvider(); cachedSummary = null; };
  el.aiLength.onchange = () => { localStorage.setItem('voxpdf_ai_length', el.aiLength.value); cachedSummary = null; };
  el.btnSaveIA.onclick = async () => {
    const prov = el.aiProvider.value, key = nettoyerCle(el.aiKey.value);
    localStorage.setItem('voxpdf_ai_provider', prov); localStorage.setItem('voxpdf_ai_length', el.aiLength.value);
    geminiModelsCache.clear();
    if (key) { el.aiKey.value = key; localStorage.setItem(`voxpdf_key_${prov}`, key); }
    cachedSummary = null; await dbDelete('currentSummary');
    if (!pdfDoc) return;
    arreter(); ouvrirDrawer(false); await activerModeResume(false);
  };
  if (el.btnFeedback) {
    el.btnFeedback.onclick = e => {
      if (!pdfDoc) return; e.preventDefault();
      const q = new URLSearchParams(); q.set('book', pdfNom); q.set('page', el.modeResume.checked ? 'Mode Résumé' : `Page ${currentPage}`);
      location.href = 'suggestions.html?' + q.toString();
    };
  }
  document.addEventListener('keydown', e => {
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'select' || tag === 'textarea' || !pdfDoc) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlayPause(); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); phraseRelative(1); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); phraseRelative(-1); }
  });

  // --- INSTALLATION PWA ---
  let deferredInstallPrompt = null;
  const estDejaInstalle = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  function fermerBanniereInstall() { if (el.installBanner) el.installBanner.style.display = 'none'; sessionStorage.setItem('voxpdf_install_dismissed', '1'); }
  if (!estDejaInstalle) {
    if (isIOS) { if (el.panelInstall) el.panelInstall.style.display = 'flex'; if (el.iosInstallHint) el.iosInstallHint.style.display = 'block'; }
    if (!sessionStorage.getItem('voxpdf_install_dismissed') && el.installBanner) {
      if (isIOS) {
        el.installBannerText.textContent = 'Sur iPhone / iPad : appuie sur Partager dans Safari puis sur « Sur l’écran d’accueil » pour installer l’application.';
        if (el.btnInstallBanner) el.btnInstallBanner.style.display = 'none';
        if (el.btnDismissInstall) el.btnDismissInstall.textContent = 'Compris';
      }
      el.installBanner.style.display = 'flex'; renderLucide();
    }
  }
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); deferredInstallPrompt = e;
    if (el.panelInstall) el.panelInstall.style.display = 'flex';
    if (el.btnInstallDrawer) el.btnInstallDrawer.style.display = 'inline-flex';
    if (el.btnInstallBanner) el.btnInstallBanner.style.display = 'inline-flex';
  });
  async function lancerInstallationPWA() {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') { deferredInstallPrompt = null; fermerBanniereInstall(); if (el.panelInstall) el.panelInstall.style.display = 'none'; }
      return;
    }
    if (el.installBannerText) el.installBannerText.textContent = 'Ouvre le menu de ton navigateur (en haut à droite) et choisis « Installer l’application » ou « Ajouter à l’écran d’accueil ».';
    if (el.btnInstallBanner) el.btnInstallBanner.style.display = 'none';
    if (el.btnDismissInstall) el.btnDismissInstall.textContent = 'Compris';
  }
  if (el.btnInstallBanner) el.btnInstallBanner.onclick = lancerInstallationPWA;
  if (el.btnInstallDrawer) el.btnInstallDrawer.onclick = lancerInstallationPWA;
  if (el.btnDismissInstall) el.btnDismissInstall.onclick = fermerBanniereInstall;
  if (el.btnCloseInstall) el.btnCloseInstall.onclick = fermerBanniereInstall;
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null; fermerBanniereInstall();
    if (el.panelInstall) el.panelInstall.style.display = 'none';
    el.statusBar.textContent = 'VoxPDF installé sur ton appareil.';
  });

  restaurerLivreSauvegarde();
});
