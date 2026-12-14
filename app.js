
// =========================================================================
// OPTION POUR PARTAGER L'IA GRATUITEMENT AVEC TES AMIS SANS QU'ILS METTENT DE CLÉ :
// Si tu déploies un Worker Cloudflare / Vercel, colle son URL ci-dessous :
const PROXY_IA_URL = ''; // Exemple : 'https://voxpdf-resume.ton-compte.workers.dev'
// =========================================================================

document.addEventListener('DOMContentLoaded', () => {
  if (typeof pdfjsLib !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  function renderLucide() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function swapLucideIcon(containerEl, iconName) {
    if (!containerEl) return;
    const oldIcon = containerEl.querySelector('svg.lucide, i[data-lucide]');
    if (oldIcon) {
      const i = document.createElement('i');
      i.setAttribute('data-lucide', iconName);
      oldIcon.replaceWith(i);
      renderLucide();
    }
  }

  renderLucide();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  const synth = window.speechSynthesis;
  const estMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);

  let pdfDoc = null;
  let pdfNom = 'Livre Audio PDF';
  let pdfStorageKey = '';
  let currentBookSignature = '';
  let currentPage = 1;
  let bookFirstRealPage = 1;
  let bookSavedPage = 1;
  let voices = [];
  let detectedChapters = [];
  const silentVoiceURIs = new Set();

  let sessionId = 0;
  let utteranceToken = 0;
  let voiceTestToken = 0;
  let loadSessionId = 0;
  let summaryGenId = 0;
  let etatLecture = 'stopped';
  let sessionForcerVoixLocale = false;
  let activeUtterances = [];
  let currentPhrases = [];
  let activePhraseIdx = 0;
  let activeSegIdx = 0;
  let skipNextPageOpening = false;

  let cachedSummary = null;
  const geminiModelsCache = new Map();

  let watchdogTimer = null;
  let nextStepTimer = null;
  let settingRestartTimer = null;
  let wakeLock = null;

  let sleepRemainingSec = 0;
  let sleepInterval = null;

  const rawPageCache = new Map();
  const MAX_RAW_CACHE_PAGES = 60;

  // --- ÉLÉMENTS DOM ---
  const el = {
    bookTitle: document.getElementById('bookTitle'),
    bookProgressText: document.getElementById('bookProgressText'),
    sleepCountdown: document.getElementById('sleepCountdown'),
    sleepCountdownText: document.getElementById('sleepCountdownText'),
    progressFill: document.getElementById('progressFill'),
    modeTag: document.getElementById('modeTag'),
    modeTagText: document.getElementById('modeTagText'),
    btnRegenererResume: document.getElementById('btnRegenererResume'),
    btnCopierResume: document.getElementById('btnCopierResume'),
    btnFontMinus: document.getElementById('btnFontMinus'),
    btnFontPlus: document.getElementById('btnFontPlus'),
    dropZoneWrap: document.getElementById('dropZoneWrap'),
    dropZone: document.getElementById('dropZone'),
    pdfInput: document.getElementById('pdfInput'),
    textePage: document.getElementById('textePage'),
    eqAnim: document.getElementById('eqAnim'),
    statusBar: document.getElementById('statusBar'),
    btnQuickResume: document.getElementById('btnQuickResume'),
    btnQuickResumeText: document.getElementById('btnQuickResumeText'),
    btnPrevPhrase: document.getElementById('btnPrevPhrase'),
    btnPlayPause: document.getElementById('btnPlayPause'),
    btnPlayPauseText: document.getElementById('btnPlayPauseText'),
    btnNextPhrase: document.getElementById('btnNextPhrase'),
    btnQuickChapter: document.getElementById('btnQuickChapter'),
    btnStop: document.getElementById('btnStop'),
    btnQuickSleep: document.getElementById('btnQuickSleep'),
    btnQuickSleepText: document.getElementById('btnQuickSleepText'),
    chapterBackdrop: document.getElementById('chapterBackdrop'),
    chapterPopover: document.getElementById('chapterPopover'),
    chapterQuickList: document.getElementById('chapterQuickList'),
    btnPrevChapterQuick: document.getElementById('btnPrevChapterQuick'),
    btnNextChapterQuick: document.getElementById('btnNextChapterQuick'),
    btnCloseChapterPopover: document.getElementById('btnCloseChapterPopover'),
    drawerBackdrop: document.getElementById('drawerBackdrop'),
    sideDrawer: document.getElementById('sideDrawer'),
    btnOpenDrawer: document.getElementById('btnOpenDrawer'),
    btnCloseDrawer: document.getElementById('btnCloseDrawer'),
    btnChangePdf: document.getElementById('btnChangePdf'),
    badgeWake: document.getElementById('badgeWake'),
    badgeBg: document.getElementById('badgeBg'),
    badgeNet: document.getElementById('badgeNet'),
    btnPrevPage: document.getElementById('btnPrevPage'),
    pageNum: document.getElementById('pageNum'),
    totalPages: document.getElementById('totalPages'),
    btnNextPage: document.getElementById('btnNextPage'),
    btnGoPage: document.getElementById('btnGoPage'),
    listeChapitres: document.getElementById('listeChapitres'),
    voix: document.getElementById('voix'),
    btnTestVoice: document.getElementById('btnTestVoice'),
    vitesse: document.getElementById('vitesse'),
    vVal: document.getElementById('vVal'),
    sleepSelect: document.getElementById('sleepSelect'),
    modeResume: document.getElementById('modeResume'),
    modeIntelligent: document.getElementById('modeIntelligent'),
    garderEcran: document.getElementById('garderEcran'),
    aiProvider: document.getElementById('aiProvider'),
    aiKey: document.getElementById('aiKey'),
    aiLength: document.getElementById('aiLength'),
    btnSaveIA: document.getElementById('btnSaveIA'),
    btnFeedback: document.getElementById('btnFeedback'),
    installBanner: document.getElementById('installBanner'),
    installBannerText: document.getElementById('installBannerText'),
    btnInstallBanner: document.getElementById('btnInstallBanner'),
    btnDismissInstall: document.getElementById('btnDismissInstall'),
    btnCloseInstall: document.getElementById('btnCloseInstall'),
    panelInstall: document.getElementById('panelInstall'),
    btnInstallDrawer: document.getElementById('btnInstallDrawer'),
    iosInstallHint: document.getElementById('iosInstallHint')
  };

  // =========================================================================
  // --- INDEXEDDB ---
  // =========================================================================
  const DB_NAME = 'VoxPDF_Studio_DB';
  const STORE_NAME = 'library';

  function ouvrirDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB indisponible'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbPut(key, value) {
    try {
      const db = await ouvrirDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(value, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {}
  }

  async function dbGet(key) {
    try {
      const db = await ouvrirDB();
      const val = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return val;
    } catch {
      return null;
    }
  }

  async function dbDelete(key) {
    try {
      const db = await ouvrirDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {}
  }

  // =========================================================================
  // --- STATUT RÉSEAU ---
  // =========================================================================
  function majBadgeReseau() {
    const enLigne = navigator.onLine;
    el.badgeNet.textContent = enLigne ? 'En ligne' : 'Hors-ligne';
    el.badgeNet.classList.toggle('ok', enLigne);
    el.badgeNet.classList.toggle('offline', !enLigne);
    if (enLigne) sessionForcerVoixLocale = false;
  }
  window.addEventListener('online', majBadgeReseau);
  window.addEventListener('offline', majBadgeReseau);
  majBadgeReseau();

  // =========================================================================
  // --- TIROIR LATÉRAL & SÉLECTEUR RAPIDE DE CHAPITRE ---
  // =========================================================================
  function ouvrirDrawer(ouvrir) {
    el.sideDrawer.classList.toggle('open', ouvrir);
    el.drawerBackdrop.classList.toggle('open', ouvrir);
  }

  function ouvrirChapterPopover(ouvrir) {
    if (ouvrir) remplirListeChapitresRapide();
    el.chapterPopover.classList.toggle('open', ouvrir);
    el.chapterBackdrop.classList.toggle('open', ouvrir);
  }

  function remplirListeChapitresRapide() {
    if (!el.chapterQuickList) return;
    el.chapterQuickList.innerHTML = '';

    if (!pdfDoc || detectedChapters.length === 0) {
      el.chapterQuickList.innerHTML = '<div class="chapter-empty">Aucun chapitre détecté dans ce document.</div>';
      return;
    }

    let currentChapIdx = -1;
    detectedChapters.forEach((c, i) => {
      if (c.page <= currentPage) currentChapIdx = i;
    });

    detectedChapters.forEach((c, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chapter-quick-item' + (i === currentChapIdx ? ' current' : '');
      btn.textContent = `p.${c.page} — ${c.titre}`;
      btn.onclick = () => {
        ouvrirChapterPopover(false);
        allerA(c.page);
      };
      el.chapterQuickList.appendChild(btn);
    });
  }

  function chapitreRelatif(delta) {
    if (!pdfDoc || detectedChapters.length === 0) {
      changerPage(delta);
      return;
    }
    let idx = 0;
    detectedChapters.forEach((c, i) => {
      if (c.page <= currentPage) idx = i;
    });
    const cible = Math.max(0, Math.min(detectedChapters.length - 1, idx + delta));
    ouvrirChapterPopover(false);
    allerA(detectedChapters[cible].page);
  }

  // =========================================================================
  // --- MODE SOMMEIL (1h / 2h / 3h) ---
  // =========================================================================
  function formaterDureeSommeil(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const pad = n => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function majUISommeil() {
    if (sleepRemainingSec > 0) {
      el.sleepCountdown.style.display = 'inline-flex';
      el.sleepCountdown.classList.add('sleep-on');
      el.sleepCountdownText.textContent = formaterDureeSommeil(sleepRemainingSec);
      el.btnQuickSleep.classList.add('sleep-on');
      el.btnQuickSleepText.textContent = `${Math.ceil(sleepRemainingSec / 3600)}h`;
    } else {
      el.sleepCountdown.style.display = 'none';
      el.sleepCountdown.classList.remove('sleep-on');
      el.btnQuickSleep.classList.remove('sleep-on');
      el.btnQuickSleepText.textContent = 'Sommeil';
    }
  }
  majUISommeil();

  function demarrerSleepTimer(minutes) {
    clearInterval(sleepInterval);
    sleepInterval = null;

    if (!minutes || minutes <= 0) {
      sleepRemainingSec = 0;
      el.sleepSelect.value = '0';
      majUISommeil();
      return;
    }

    el.sleepSelect.value = String(minutes);
    sleepRemainingSec = minutes * 60;
    majUISommeil();

    if (pdfDoc) {
      el.statusBar.textContent = `Mode sommeil activé : arrêt automatique dans ${minutes / 60}h.`;
    }

    sleepInterval = setInterval(() => {
      sleepRemainingSec--;
      if (sleepRemainingSec <= 0) {
        clearInterval(sleepInterval);
        sleepInterval = null;
        sleepRemainingSec = 0;
        el.sleepSelect.value = '0';
        majUISommeil();
        arreter();
        el.statusBar.textContent = 'Mode sommeil terminé — lecture arrêtée automatiquement.';
        return;
      }
      majUISommeil();
    }, 1000);
  }

  function cyclerSleepTimer() {
    const cur = parseInt(el.sleepSelect.value, 10) || 0;
    const ordre = [0, 60, 120, 180];
    const next = ordre[(ordre.indexOf(cur) + 1) % ordre.length];
    demarrerSleepTimer(next);
    if (next === 0 && pdfDoc) el.statusBar.textContent = 'Mode sommeil désactivé.';
  }

  // =========================================================================
  // --- CONFIGURATION IA ---
  // =========================================================================
  if (localStorage.getItem('voxpdf_ai_provider')) el.aiProvider.value = localStorage.getItem('voxpdf_ai_provider');
  if (localStorage.getItem('voxpdf_ai_length')) el.aiLength.value = localStorage.getItem('voxpdf_ai_length');

  function chargerCleProvider() {
    el.aiKey.value = localStorage.getItem(`voxpdf_key_${el.aiProvider.value}`) || '';
  }
  chargerCleProvider();

  function nettoyerCle(k) { return (k || '').replace(/[\s"']/g, '').trim(); }

  function aUneConfigIA() {
    if (!navigator.onLine) return false;
    if (PROXY_IA_URL && PROXY_IA_URL.trim().length > 0) return true;
    const k = nettoyerCle(el.aiKey.value || localStorage.getItem(`voxpdf_key_${el.aiProvider.value}`));
    return k.length > 8;
  }

  // =========================================================================
  // --- TAILLE TEXTE ---
  // =========================================================================
  let tailleTexte = parseFloat(localStorage.getItem('pdf_font_size')) || 16.5;
  el.textePage.style.fontSize = tailleTexte + 'px';
  function changerTailleTexte(delta) {
    tailleTexte = Math.max(13.5, Math.min(24, tailleTexte + delta));
    el.textePage.style.fontSize = tailleTexte + 'px';
    localStorage.setItem('pdf_font_size', tailleTexte);
  }

  // =========================================================================
  // --- AUDIO SILENCIEUX (MOBILE UNIQUEMENT) + MEDIASESSION + WAKE LOCK ---
  // =========================================================================
  function creerAudioSilencieux() {
    const sampleRate = 8000;
    const numSamples = sampleRate;
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);
    return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
  }

  const keepAliveAudio = new Audio(creerAudioSilencieux());
  keepAliveAudio.loop = true;
  keepAliveAudio.volume = 0.01;

  function majMediaSession() {
    if ('mediaSession' in navigator) {
      const resumeOn = el.modeResume.checked;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: resumeOn ? `Résumé — ${pdfNom}` : `Page ${currentPage}${pdfDoc ? ' / ' + pdfDoc.numPages : ''}`,
        artist: pdfNom,
        album: 'VoxPDF Studio'
      });
      navigator.mediaSession.setActionHandler('play', () => {
        if (etatLecture === 'paused') pauser();
        else if (etatLecture === 'stopped') demarrerLecture();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (etatLecture === 'playing') pauser();
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        if (resumeOn) phraseRelative(1);
        else changerPage(1);
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        if (resumeOn) phraseRelative(-1);
        else changerPage(-1);
      });
    }
  }

  async function demanderWakeLock() {
    if (!el.garderEcran.checked) {
      el.badgeWake.textContent = 'Écran : normal';
      el.badgeWake.classList.remove('ok');
      return;
    }
    if (!('wakeLock' in navigator)) {
      el.badgeWake.textContent = 'Écran : auto';
      el.badgeWake.classList.remove('ok');
      return;
    }
    try {
      if (!wakeLock) wakeLock = await navigator.wakeLock.request('screen');
      el.badgeWake.textContent = 'Écran éveillé';
      el.badgeWake.classList.add('ok');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
        if (etatLecture !== 'playing') {
          el.badgeWake.textContent = 'Écran : veille';
          el.badgeWake.classList.remove('ok');
        }
      });
    } catch {
      el.badgeWake.textContent = 'Écran : limité';
      el.badgeWake.classList.remove('ok');
    }
  }

  async function libererWakeLock() {
    if (wakeLock) {
      try { await wakeLock.release(); } catch {}
      wakeLock = null;
    }
    el.badgeWake.textContent = 'Écran éveillé';
    el.badgeWake.classList.remove('ok');
  }

  async function activerMaintien() {
    if (estMobile) {
      try {
        await keepAliveAudio.play();
        el.badgeBg.textContent = 'Arrière-plan actif';
        el.badgeBg.classList.add('ok');
      } catch {
        el.badgeBg.textContent = 'Arrière-plan limité';
        el.badgeBg.classList.remove('ok');
      }
    } else {
      el.badgeBg.textContent = 'Arrière-plan OK';
      el.badgeBg.classList.add('ok');
    }
    majMediaSession();
    await demanderWakeLock();
  }

  function desactiverMaintien() {
    keepAliveAudio.pause();
    libererWakeLock();
    el.badgeBg.textContent = 'Arrière-plan';
    el.badgeBg.classList.remove('ok');
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && etatLecture === 'playing') demanderWakeLock();
  });

  // =========================================================================
  // --- VOIX (CLASSEMENT NATUREL + RÉPARATION DES VOIX MUETTES) ---
  // =========================================================================
  function getVoiceId(v) {
    return v ? (v.voiceURI || `${v.name}__${v.lang}`) : '';
  }

  function scoreVoix(v) {
    const name = (v.name || '').toLowerCase();
    const lang = (v.lang || '').toLowerCase().replace('_', '-');
    if (!lang.startsWith('fr')) return -1000;

    let s = 0;
    if (silentVoiceURIs.has(getVoiceId(v))) s -= 1000;

    if (lang === 'fr-fr') s += 50;
    else s += 15;

    if (v.localService) s += 15;

    if (name.includes('google français') || name.includes('google francais')) s += 110;
    if (name.includes('natural') || name.includes('online') || name.includes('neural')) s += 105;
    if (name.includes('enhanced') || name.includes('premium') || name.includes('améliorée') || name.includes('amelioree')) s += 45;
    if (name.includes('compact')) s -= 12;

    if (
      name.includes('vivienne') || name.includes('denise') || name.includes('henri') ||
      name.includes('rémy') || name.includes('remy') || name.includes('éloïse') || name.includes('eloise') ||
      name.includes('céleste') || name.includes('celeste') || name.includes('joséphine') || name.includes('josephine') ||
      name.includes('thomas') || name.includes('audrey') || name.includes('amélie') || name.includes('amelie') ||
      name.includes('aurélie') || name.includes('aurelie') || name.includes('nicolas')
    ) {
      s += 85;
    } else if (
      name.includes('brigitte') || name.includes('alain') || name.includes('coralie') ||
      name.includes('jérôme') || name.includes('jerome') || name.includes('maurice') ||
      name.includes('yves') || name.includes('yvette') || name.includes('antoine') ||
      name.includes('sylvie') || name.includes('thierry') || name.includes('charline') ||
      name.includes('chantal') || name.includes('marie') || name.includes('siri') ||
      name.includes('claude') || name.includes('fabrice') || name.includes('ariane')
    ) {
      s += 65;
    }

    if (/\b(eddy|flo|grandma|grandpa|jacques|reed|rocko|sandy|shelley)\b/i.test(name)) {
      s -= 40;
    }

    return s;
  }

  function formatVoiceLabel(v) {
    const id = getVoiceId(v);
    const estMuette = silentVoiceURIs.has(id);
    const estTop = !estMuette && scoreVoix(v) >= 100;
    const tagLocal = v.localService ? ' [Hors-ligne]' : '';
    const tagEtat = estMuette ? ' [Indisponible]' : '';
    return `${estTop ? 'Recommandée — ' : ''}${v.name} (${v.lang})${tagLocal}${tagEtat}`;
  }

  function majLabelsVoixMuettes() {
    const liveAll = synth.getVoices();
    const mapById = new Map(liveAll.map(v => [getVoiceId(v), v]));
    for (const opt of el.voix.options) {
      const v = mapById.get(opt.value);
      if (v) opt.textContent = formatVoiceLabel(v);
    }
  }

  function chargerVoix() {
    const all = synth.getVoices();
    if (!all || all.length === 0) return;

    const seen = new Set();
    const uniques = [];
    for (const v of all) {
      const id = getVoiceId(v);
      if (!seen.has(id)) {
        seen.add(id);
        uniques.push(v);
      }
    }

    const fr = uniques
      .filter(v => (v.lang || '').toLowerCase().startsWith('fr'))
      .sort((a, b) => scoreVoix(b) - scoreVoix(a));
    voices = fr.length ? fr : uniques;

    const savedVoiceURI = localStorage.getItem('pdf_voice_uri');
    const savedVoiceName = localStorage.getItem('pdf_voice');
    el.voix.innerHTML = '';

    voices.forEach(v => {
      const opt = document.createElement('option');
      opt.value = getVoiceId(v);
      opt.textContent = formatVoiceLabel(v);
      el.voix.appendChild(opt);
    });

    if (savedVoiceURI && voices.some(v => getVoiceId(v) === savedVoiceURI && !silentVoiceURIs.has(savedVoiceURI))) {
      el.voix.value = savedVoiceURI;
    } else if (savedVoiceName) {
      const match = voices.find(v => v.name === savedVoiceName && !silentVoiceURIs.has(getVoiceId(v)));
      if (match) el.voix.value = getVoiceId(match);
    }
  }

  chargerVoix();
  if (synth.onvoiceschanged !== undefined) synth.onvoiceschanged = chargerVoix;
  setTimeout(() => { if (voices.length === 0) chargerVoix(); }, 180);
  setTimeout(() => { if (voices.length === 0) chargerVoix(); }, 700);

  function choisirVoixAdapteeReseau(forcerHorsLigne = false) {
    const liveAll = synth.getVoices();
    const liveFr = liveAll
      .filter(v => (v.lang || '').toLowerCase().startsWith('fr'))
      .sort((a, b) => scoreVoix(b) - scoreVoix(a));
    const pool = liveFr.length ? liveFr : liveAll;
    if (pool.length === 0) return null;

    let selected = pool.find(x => getVoiceId(x) === el.voix.value) || pool[0];

    if (silentVoiceURIs.has(getVoiceId(selected))) {
      const audible = pool.find(v =>
        !silentVoiceURIs.has(getVoiceId(v)) && (navigator.onLine && !forcerHorsLigne && !sessionForcerVoixLocale ? true : v.localService)
      ) || pool.find(v => !silentVoiceURIs.has(getVoiceId(v)));
      if (audible) selected = audible;
    }

    if ((forcerHorsLigne || sessionForcerVoixLocale || !navigator.onLine) && !selected.localService) {
      const localFr = pool.find(v =>
        v.localService && !silentVoiceURIs.has(getVoiceId(v)) && (v.lang || '').toLowerCase().startsWith('fr')
      );
      if (localFr) return localFr;
      const anyLocal = liveAll.find(v => v.localService && !silentVoiceURIs.has(getVoiceId(v)));
      if (anyLocal) return anyLocal;
    }
    return selected;
  }

  function testerVoixSelectionnee() {
    if (etatLecture === 'playing') {
      relancerPositionActuelleSiEnCours(true);
      return;
    }

    nettoyerTimersEtSynth();
    const myTestToken = ++voiceTestToken;
    const liveAll = synth.getVoices();
    const v = liveAll.find(x => getVoiceId(x) === el.voix.value) || choisirVoixAdapteeReseau(false);
    if (!v) {
      el.statusBar.textContent = 'Aucune voix détectée sur ce navigateur.';
      return;
    }

    const u = new SpeechSynthesisUtterance('Bonjour, ceci est un test de lecture.');
    u.voice = v;
    u.lang = (v.lang || 'fr-FR').replace('_', '-');
    u.rate = parseFloat(el.vitesse.value) || 1.0;
    u.volume = 1;

    let debut = Date.now();
    let hasBoundary = false;
    let done = false;
    el.statusBar.textContent = `Test de « ${v.name} »...`;

    const gererEchecVoixTest = (raison) => {
      if (done || myTestToken !== voiceTestToken) return;
      done = true;
      const vid = getVoiceId(v);
      silentVoiceURIs.add(vid);
      majLabelsVoixMuettes();

      const remplacante = choisirVoixAdapteeReseau(false);
      if (remplacante && getVoiceId(remplacante) !== vid) {
        el.voix.value = getVoiceId(remplacante);
        localStorage.setItem('pdf_voice_uri', el.voix.value);
        localStorage.setItem('pdf_voice', remplacante.name);
        el.statusBar.textContent = `Voix « ${v.name} » ${raison} — bascule sur « ${remplacante.name} ».`;
      } else {
        el.statusBar.textContent = `Voix « ${v.name} » ${raison}. Essaie une autre voix (ex. Google français ou Safari).`;
      }
    };

    u.onstart = () => { debut = Date.now(); };
    u.onboundary = () => { hasBoundary = true; };
    u.onerror = (ev) => {
      const code = ev && ev.error ? ev.error : 'erreur';
      if (code === 'canceled' || code === 'interrupted') return;
      gererEchecVoixTest(`bloquée (${code})`);
    };
    u.onend = () => {
      if (done || myTestToken !== voiceTestToken) return;
      const ms = Date.now() - debut;
      if (!hasBoundary && ms < 140) {
        gererEchecVoixTest('muette dans ce navigateur');
      } else {
        done = true;
        el.statusBar.textContent = `Voix « ${v.name} » prête et audible.`;
      }
    };

    if (synth.paused) synth.resume();
    setTimeout(() => {
      if (myTestToken === voiceTestToken && etatLecture !== 'playing') {
        synth.speak(u);
      }
    }, 110);
  }

  function relancerPositionActuelleSiEnCours(immediat = false) {
    if (etatLecture !== 'playing') return;

    clearTimeout(settingRestartTimer);
    settingRestartTimer = setTimeout(() => {
      if (etatLecture !== 'playing') return;
      const pIdx = activePhraseIdx;
      const sIdx = activeSegIdx;
      nettoyerTimersEtSynth();
      sessionId++;
      const mySession = sessionId;
      nextStepTimer = setTimeout(() => {
        if (mySession === sessionId && etatLecture === 'playing') {
          lireDepuis(pIdx, sIdx, mySession);
        }
      }, 110);
    }, immediat ? 10 : 180);
  }

  function majPresetsVitesse(val) {
    el.vVal.textContent = parseFloat(val).toFixed(2).replace(/\.00$/, '.0');
    document.querySelectorAll('.preset-btn').forEach(b => {
      b.classList.toggle('active', parseFloat(b.dataset.rate) === parseFloat(val));
    });
  }

  if (localStorage.getItem('pdf_rate')) el.vitesse.value = localStorage.getItem('pdf_rate');
  majPresetsVitesse(el.vitesse.value);

  function setVitesse(val) {
    el.vitesse.value = val;
    majPresetsVitesse(val);
    localStorage.setItem('pdf_rate', val);
    relancerPositionActuelleSiEnCours(false);
  }

  // =========================================================================
  // --- DÉTECTION DU VÉRITABLE DÉBUT DU LIVRE ---
  // =========================================================================
  function estPageSommaireTexte(lignes) {
    if (!lignes || lignes.length === 0) return false;
    const textes = lignes.map(l => l.text);
    const debut = textes.slice(0, 6).join(' ').toLowerCase();
    if (/\b(table des matières|sommaire|table of contents|contents|table analytique)\b/i.test(debut)) return true;
    const nbLignesNumeroFin = textes.filter(t =>
      /(\.{2,}|…|\s{2,}|\t)\s*\d{1,4}\s*$/.test(t) || /^[ivxlcdm\d.\s-]{1,10}\s+[A-ZÀ-Ÿ].+\s+\d{1,4}$/i.test(t)
    ).length;
    if (nbLignesNumeroFin >= 3) return true;
    const nbChapitres = textes.filter(t => /^(chapitre|chapter|partie|part|leçon|section|module)\s+(\d+|[ivxlcdm]+)\b/i.test(t)).length;
    return nbChapitres >= 2;
  }

  function estPageCopyrightOuMentions(lignes) {
    if (!lignes || lignes.length === 0) return false;
    const full = lignes.map(l => l.text).join(' ').toLowerCase();
    const markers = [
      /\bisbn\b/, /\bissn\b/, /dépôt légal/, /copyright/, /©/, /tous droits réservés/,
      /all rights reserved/, /achevé d['’]imprimer/, /imprimé en/, /printed in/,
      /couverture\s*:/, /mise en page\s*:/, /illustration\s*:/, /édition originale/
    ];
    let hits = 0;
    for (const m of markers) if (m.test(full)) hits++;
    return hits >= 2 || (hits === 1 && full.length < 950);
  }

  function estPageDedicaceOuTitreIsole(lignes, pageNum) {
    if (!lignes || lignes.length === 0) return true;
    const full = lignes.map(l => l.text).join(' ').trim();
    if (full.length < 35) return true;
    if (pageNum <= 10 && full.length < 480) {
      if (/^(dédicace|à\s+(mon|ma|mes|tous|celui|celle)|pour\s+(mon|ma|mes)|je\s+dédie|ce\s+livre\s+est\s+dédié|remerciements)\b/i.test(full)) return true;
    }
    if (pageNum <= 6 && full.length < 240) {
      if (!/^(chapitre|chapter|partie|part|introduction|préface|avant-propos|prologue)\b/i.test(full)) return true;
    }
    return false;
  }

  async function detecterPageDebutReel(myLoad) {
    if (!pdfDoc) return 1;
    const limiteScan = Math.min(pdfDoc.numPages, 35);
    let etaitDansSommaire = false;

    for (let p = 1; p <= limiteScan; p++) {
      if (myLoad !== loadSessionId) return 1;
      const raw = await getPageRaw(p);
      const lignes = raw.lignes;
      if (lignes.length === 0) continue;

      if (estPageSommaireTexte(lignes)) { etaitDansSommaire = true; continue; }
      if (etaitDansSommaire) {
        const nbFinChiffre = lignes.filter(l => /\s\d{1,4}$/.test(l.text)).length;
        if (nbFinChiffre >= 2 && lignes.length <= 45) continue;
        etaitDansSommaire = false;
      }
      if (estPageCopyrightOuMentions(lignes)) continue;
      if (estPageDedicaceOuTitreIsole(lignes, p)) continue;

      const full = lignes.map(l => l.text).join(' ');
      if (p <= 8 && /^(remerciements|acknowledgments|du même auteur|dans la même collection|note de l['’]éditeur)\b/i.test(full) && full.length < 1200) continue;
      return p;
    }

    for (let p = 1; p <= limiteScan; p++) {
      const raw = await getPageRaw(p);
      if (raw.lignes.length > 0) return p;
    }
    return 1;
  }

  // =========================================================================
  // --- CHARGEMENT ET MÉMORISATION DU PDF ---
  // =========================================================================
  async function chargerFichierPDF(file) {
    const buffer = await file.arrayBuffer();
    await dbPut('currentBook', {
      name: file.name,
      size: file.size,
      buffer,
      savedAt: Date.now()
    });
    await dbDelete('currentSummary');
    await chargerBufferPDF(buffer, file.name, file.size, true);
  }

  async function chargerBufferPDF(buffer, fileName, fileSize, estNouveau = false) {
    if (typeof pdfjsLib === 'undefined') {
      el.statusBar.textContent = 'Librairie PDF non chargée (connexion requise au tout premier chargement).';
      return;
    }

    arreter();
    rawPageCache.clear();
    cachedSummary = null;
    detectedChapters = [];
    summaryGenId++;
    loadSessionId++;
    const myLoad = loadSessionId;

    setModeResumeUI(false);
    pdfNom = fileName.replace(/\.pdf$/i, '');
    el.bookTitle.textContent = pdfNom;
    el.statusBar.textContent = estNouveau
      ? 'Ouverture et repérage du vrai début du livre...'
      : 'Restauration du livre mémorisé...';

    const dataView = new Uint8Array(buffer);
    pdfDoc = await pdfjsLib.getDocument({ data: dataView }).promise;
    if (myLoad !== loadSessionId) return;

    bookFirstRealPage = await detecterPageDebutReel(myLoad);
    if (myLoad !== loadSessionId) return;

    currentBookSignature = `${fileName}_${pdfDoc.numPages}_${fileSize || 0}`;
    pdfStorageKey = `pdf_pos_${fileName}_${pdfDoc.numPages}`;
    const savedPage = parseInt(localStorage.getItem(pdfStorageKey), 10);

    if (!savedPage || savedPage < bookFirstRealPage || savedPage > pdfDoc.numPages) {
      currentPage = bookFirstRealPage;
    } else {
      currentPage = savedPage;
    }
    bookSavedPage = currentPage;

    el.dropZoneWrap.style.display = 'none';
    el.textePage.classList.add('visible');
    el.totalPages.textContent = pdfDoc.numPages;
    el.pageNum.max = pdfDoc.numPages;

    const savedSummary = await dbGet('currentSummary');
    if (savedSummary && savedSummary.bookSignature === currentBookSignature && savedSummary.summary) {
      cachedSummary = savedSummary.summary;
    }

    await preparerEtAfficherPage(currentPage, false);

    el.statusBar.textContent = (bookFirstRealPage > 1 && currentPage === bookFirstRealPage)
      ? `Début réel détecté à la page ${bookFirstRealPage} (sommaire et couverture ignorés).`
      : `Prêt — Page ${currentPage}/${pdfDoc.numPages}.`;

    detecterChapitres(myLoad);
  }

  async function restaurerLivreSauvegarde() {
    const saved = await dbGet('currentBook');
    if (saved && saved.buffer && saved.name) {
      try {
        await chargerBufferPDF(saved.buffer, saved.name, saved.size || 0, false);
      } catch {}
    }
  }

  function majProgressionUI() {
    if (!pdfDoc) return;
    if (el.modeResume.checked) {
      el.bookProgressText.textContent = `Résumé • ${currentPhrases.length} phrases`;
      el.progressFill.style.width = '100%';
      el.progressFill.classList.add('summary');
      return;
    }
    el.progressFill.classList.remove('summary');
    const pct = Math.round((currentPage / pdfDoc.numPages) * 100);
    el.bookProgressText.textContent = `Page ${currentPage} / ${pdfDoc.numPages} • ${pct}%`;
    el.progressFill.style.width = `${pct}%`;
  }

  // =========================================================================
  // --- DÉTECTION DES CHAPITRES ---
  // =========================================================================
  async function detecterChapitres(myLoad) {
    el.listeChapitres.innerHTML = '<option value="">Analyse des chapitres...</option>';
    const chapitres = [];

    try {
      const outline = await pdfDoc.getOutline();
      if (outline && outline.length > 0) {
        async function parcourir(items, niveau = 0) {
          for (const item of items) {
            if (myLoad !== loadSessionId) return;
            try {
              let dest = item.dest;
              if (typeof dest === 'string') dest = await pdfDoc.getDestination(dest);
              if (Array.isArray(dest) && dest[0]) {
                const idx = await pdfDoc.getPageIndex(dest[0]);
                const pageNum = idx + 1;
                const titreClean = item.title.trim();
                if (pageNum >= bookFirstRealPage && !/^(sommaire|table des matières|contents|couverture|copyright)\b/i.test(titreClean)) {
                  chapitres.push({ titre: (niveau > 0 ? '↳ ' : '') + titreClean, page: pageNum });
                }
              }
            } catch {}
            if (item.items && item.items.length > 0 && niveau < 1) await parcourir(item.items, niveau + 1);
          }
        }
        await parcourir(outline);
      }
    } catch {}

    if (chapitres.length === 0) {
      const regexTitre = /^(chapitre|chapter|partie|part|leçon|section|module|acte|livre|tome)\s+(\d+|[ivxlcdm]+)\b(.*)$/i;
      const regexSpeciaux = /^(préface|avant-propos|introduction|conclusion|épilogue|prologue)\b(.*)$/i;

      for (let p = bookFirstRealPage; p <= pdfDoc.numPages; p++) {
        if (myLoad !== loadSessionId) return;
        const { lignes } = await obtenirLignesFiltrees(p);
        const textes = lignes.map(l => l.text);

        for (let i = 0; i < Math.min(textes.length, 10); i++) {
          const l = textes[i];
          if (regexTitre.test(l) || (l.length < 40 && regexSpeciaux.test(l))) {
            let titre = convertirRomainsChapitre(normaliserCassePathologique(l));
            if (i + 1 < textes.length && textes[i + 1].length > 2 && textes[i + 1].length < 75 && !/[.!?]$/.test(l)) {
              const suiv = normaliserCassePathologique(textes[i + 1]);
              if (!/^\d+$/.test(suiv) && !/:\s*\d+/.test(suiv)) {
                titre += ' — ' + (suiv === suiv.toUpperCase() ? suiv.charAt(0) + suiv.slice(1).toLowerCase() : suiv);
              }
            }
            if (!chapitres.some(c => c.page === p)) chapitres.push({ titre: titre.slice(0, 80), page: p });
            break;
          }
        }
        if (p % 15 === 0) await new Promise(r => setTimeout(r, 0));
      }
    }

    if (myLoad !== loadSessionId) return;
    detectedChapters = chapitres;
    el.listeChapitres.innerHTML = '';

    if (chapitres.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Aucun chapitre détecté';
      el.listeChapitres.appendChild(opt);
    } else {
      const def = document.createElement('option');
      def.value = '';
      def.textContent = `${chapitres.length} chapitre(s) — Choisir...`;
      el.listeChapitres.appendChild(def);
      chapitres.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.page;
        opt.textContent = `p.${c.page} — ${c.titre}`;
        el.listeChapitres.appendChild(opt);
      });
    }
    majSelectionChapitre();
  }

  function majSelectionChapitre() {
    let bestVal = '';
    for (const opt of el.listeChapitres.options) {
      const p = parseInt(opt.value, 10);
      if (p && p <= currentPage) bestVal = opt.value;
    }
    if (bestVal) el.listeChapitres.value = bestVal;
  }

  // =========================================================================
  // --- EXTRACTION & PROSODIE D'UN NARRATEUR HUMAIN ---
  // =========================================================================
  const TOKEN_WORD_GAP = '\uE001';

  function recollerLettresEspacees(str) {
    let t = str.replace(
      /(^|[^A-Za-zÀ-ÖØ-öø-ÿ])((?:[A-Za-zÀ-ÖØ-öø-ÿ]\s+){2,}[A-Za-zÀ-ÖØ-öø-ÿ])(?=$|[^A-Za-zÀ-ÖØ-öø-ÿ])/g,
      (_, pre, seq) => pre + seq.replace(/\s+/g, '')
    );
    t = t.replace(
      /(^|[\uE001\s])([A-ZÀ-ÖØ-Þ])\s([A-ZÀ-ÖØ-Þ])(?=[\uE001]|$)/g,
      '$1$2$3'
    );
    return t.replace(/\uE001/g, ' ');
  }

  function normaliserCaracteres(str) {
    return recollerLettresEspacees(str)
      .replace(/\uFB00/g, 'ff').replace(/\uFB01/g, 'fi').replace(/\uFB02/g, 'fl')
      .replace(/\uFB03/g, 'ffi').replace(/\uFB04/g, 'ffl')
      .replace(/[\u00AD\u200B\uFEFF]/g, '')
      .replace(/[\u00A0\u202F\u2009]/g, ' ')
      .replace(/([A-Za-zÀ-ÿ])\uFFFD([A-Za-zÀ-ÿ])/g, '$1-$2')
      .replace(/\uFFFD/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normaliserCassePathologique(str) {
    return str.replace(/\b[A-Za-zÀ-ÿ]{3,}\b/g, (mot, offset) => {
      if (/[a-zà-ÿ][A-ZÀ-Ÿ]/.test(mot) || /[A-ZÀ-Ÿ]{2,}[a-zà-ÿ]+[A-ZÀ-Ÿ]/.test(mot)) {
        const lower = mot.toLowerCase();
        const debutPhrase = offset === 0 || /[.!?]\s+$/.test(str.slice(Math.max(0, offset - 3), offset));
        return debutPhrase ? (lower.charAt(0).toUpperCase() + lower.slice(1)) : lower;
      }
      return mot;
    });
  }

  function romainEnArabe(rom) {
    const map = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    const s = rom.toUpperCase();
    let total = 0;
    for (let i = 0; i < s.length; i++) {
      const v = map[s[i]] || 0;
      const next = map[s[i + 1]] || 0;
      total += v < next ? -v : v;
    }
    return total > 0 && total < 400 ? String(total) : rom;
  }

  function convertirRomainsChapitre(str) {
    return str.replace(/\b(chapitre|chapter|partie|part|tome|livre|section|acte|sc[èe]ne)\s+([ivxlcdm]{1,7})\b/gi,
      (_, mot, rom) => `${mot} ${romainEnArabe(rom)}`);
  }

  function estBandeauRepeteOuBruit(txt) {
    const clean = txt.trim();
    if (!clean) return true;
    const sansEspaces = clean.replace(/\s+/g, '');
    if (sansEspaces.length > 48 && !/[.,;!?]/.test(clean) && (sansEspaces.match(/[A-ZÀ-Ÿ]/g) || []).length / sansEspaces.length > 0.78) {
      return true;
    }
    return false;
  }

  function getPageRaw(num) {
    if (!pdfDoc || num < 1 || num > pdfDoc.numPages) {
      return Promise.resolve({ lignes: [], medianFontSize: 12, medianGap: 14, pageH: 842 });
    }
    if (!rawPageCache.has(num)) {
      if (rawPageCache.size >= MAX_RAW_CACHE_PAGES) {
        const oldestKey = rawPageCache.keys().next().value;
        if (oldestKey !== undefined) rawPageCache.delete(oldestKey);
      }
      rawPageCache.set(num, extrairePageRawInternal(num));
    }
    return rawPageCache.get(num);
  }

  function trierBlocsEnOrdreLecture(itemsBruts) {
    if (itemsBruts.length <= 1) return itemsBruts;

    const sizes = itemsBruts.map(it => it.fontSize).sort((a, b) => a - b);
    const medFs = sizes[Math.floor(sizes.length / 2)] || 12;
    const columnJumpThreshold = medFs * 4;

    const runs = [];
    let curRun = [itemsBruts[0]];
    for (let i = 1; i < itemsBruts.length; i++) {
      const prev = itemsBruts[i - 1];
      const it = itemsBruts[i];
      if (it.y - prev.y > columnJumpThreshold) {
        runs.push(curRun);
        curRun = [it];
      } else {
        curRun.push(it);
      }
    }
    runs.push(curRun);

    const ordonnes = [];
    for (const run of runs) {
      run.sort((a, b) => b.y - a.y);
      const lineBuckets = [];
      for (const it of run) {
        const lastBucket = lineBuckets[lineBuckets.length - 1];
        const tolY = Math.max(4, Math.min(lastBucket ? lastBucket[0].fontSize : it.fontSize, it.fontSize) * 0.48);
        if (lastBucket && Math.abs(it.y - lastBucket[0].y) <= tolY) {
          lastBucket.push(it);
        } else {
          lineBuckets.push([it]);
        }
      }
      for (const bucket of lineBuckets) {
        bucket.sort((a, b) => a.x - b.x);
        for (const it of bucket) ordonnes.push(it);
      }
    }
    return ordonnes;
  }

  async function extrairePageRawInternal(num) {
    const page = await pdfDoc.getPage(num);
    const viewport = page.getViewport({ scale: 1.0 });
    const pageW = viewport.width || 600;
    const pageH = viewport.height || 842;
    const content = await page.getTextContent();

    const itemsValides = [];
    for (const item of content.items) {
      const str = item.str;
      if (!str) continue;
      const [a, b, c, d, x, y] = item.transform;
      if (Math.abs(b) > Math.max(0.15, Math.abs(a) * 0.25) || Math.abs(c) > Math.max(0.15, Math.abs(d) * 0.25)) continue;
      if (x < -12 || x > pageW + 12 || y < -12 || y > pageH + 12) continue;

      const w = item.width || 0;
      const fontSize = Math.hypot(a, b) || Math.abs(item.height || d || 12) || 12;
      itemsValides.push({ str, x, y, w, fontSize, hasEOL: Boolean(item.hasEOL) });
    }

    const itemsTries = trierBlocsEnOrdreLecture(itemsValides);
    const lignesBrutes = [];
    let cur = null;

    function pousserLigne() {
      if (!cur) return;
      const text = normaliserCaracteres(cur.text);
      if (text && !estBandeauRepeteOuBruit(text)) {
        lignesBrutes.push({ text, y: cur.y, fontSize: cur.fontSize });
      }
      cur = null;
    }

    for (const item of itemsTries) {
      const { str, x, y, w, fontSize, hasEOL } = item;
      const tolY = Math.max(4, Math.min(cur ? cur.fontSize : fontSize, fontSize) * 0.48);

      if (cur && Math.abs(y - cur.y) > tolY) pousserLigne();

      if (!cur) {
        cur = { text: str, y, endX: x + w, fontSize };
      } else {
        const gapX = x - cur.endX;
        const wordGapThreshold = Math.max(3.5, fontSize * 0.36);
        const charGapThreshold = Math.max(1.6, fontSize * 0.14);

        if (!cur.text.endsWith(' ') && !str.startsWith(' ')) {
          if (gapX > wordGapThreshold) cur.text += TOKEN_WORD_GAP;
          else if (gapX > charGapThreshold) cur.text += ' ';
        } else if (gapX > wordGapThreshold && cur.text.endsWith(' ')) {
          cur.text = cur.text.slice(0, -1) + TOKEN_WORD_GAP;
        }
        cur.text += str;
        cur.endX = Math.max(cur.endX, x + w);
        if (str.trim().length > 2) cur.fontSize = Math.max(cur.fontSize, fontSize);
      }
      if (hasEOL) pousserLigne();
    }
    pousserLigne();

    const fontSizes = lignesBrutes.map(l => l.fontSize).sort((a, b) => a - b);
    const medianFontSize = fontSizes.length ? fontSizes[Math.floor(fontSizes.length / 2)] : 12;
    const lignesFiltreesTaille = lignesBrutes.filter(l => l.fontSize >= medianFontSize * 0.62 || l.text.length > 35);

    const gaps = [];
    for (let i = 1; i < lignesFiltreesTaille.length; i++) {
      const dy = lignesFiltreesTaille[i - 1].y - lignesFiltreesTaille[i].y;
      if (dy > 2 && dy < medianFontSize * 4) gaps.push(dy);
    }
    gaps.sort((a, b) => a - b);
    const medianGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : medianFontSize * 1.25;

    return { lignes: lignesFiltreesTaille, medianFontSize, medianGap, pageH };
  }

  function cleComparaisonEnTete(txt) {
    return txt.replace(/[^a-zà-ÿ]/gi, '').toLowerCase();
  }

  function estVraiDebutChapitreLigne(txt) {
    return /^(?:(?:chapitre|chapter|partie|part|tome|livre|section|leçon|module|acte|sc[èe]ne)\s+(?:\d+|[ivxlcdm]+)\b|(?:préface|avant-propos|introduction|conclusion|épilogue|prologue)\b)/i.test(txt.trim());
  }

  function estNumeroPageOuMentionMarginale(txt) {
    const t = txt.trim();
    if (estVraiDebutChapitreLigne(t)) return false;
    if (/^(?:page\s*|p\.?\s*)?[-–—|•\[\(]*\s*\d{1,4}\s*(?:(?:sur|\/|of)\s*\d{1,4})?\s*[-–—|•\]\)]*$/i.test(t)) return true;
    if (/^(?:©|copyright|tous droits réservés|confidentiel|usage interne|https?:\/\/|www\.)/i.test(t)) return true;
    if (t.length < 85 && (/^\d{1,4}\s+[A-ZÀ-Ÿa-zà-ÿ]/.test(t) || /[A-ZÀ-Ÿa-zà-ÿ]\s+\d{1,4}$/.test(t))) {
      if (!/[.!?]$/.test(t)) return true;
    }
    return false;
  }

  function estDansMargeHauteOuBasseEtParasite(ligne, estHaut, voisinsTextesNorm, medianFontSize, pageH, voisinLigneY, medianGap) {
    const txt = ligne.text.trim();
    if (txt.length > 105) return false;
    if (estVraiDebutChapitreLigne(txt)) return false;
    if (estNumeroPageOuMentionMarginale(txt)) return true;

    const norm = cleComparaisonEnTete(txt);
    const normTitreLivre = cleComparaisonEnTete(pdfNom || '');

    if (norm.length >= 4 && normTitreLivre.length >= 4 && (norm === normTitreLivre || norm.includes(normTitreLivre))) {
      if (!/[.!?]$/.test(txt) || txt.length < 45) return true;
    }
    if (norm.length >= 3 && voisinsTextesNorm.has(norm)) return true;

    const dansMargeHaute = estHaut && pageH > 0 && ligne.y > pageH * 0.885;
    const dansMargeBasse = !estHaut && pageH > 0 && ligne.y < pageH * 0.115;

    if (dansMargeHaute || dansMargeBasse) {
      const ecartImportant = voisinLigneY !== null && Math.abs(ligne.y - voisinLigneY) > medianGap * 1.45;
      const policePlusPetite = ligne.fontSize <= medianFontSize * 0.92;
      const toutMaj = txt.length >= 4 && !/[a-zà-ÿ]/.test(txt);
      const sansPointFinal = !/[.!?…]$/.test(txt);
      if (ecartImportant || policePlusPetite || toutMaj || (dansMargeBasse && sansPointFinal)) {
        return true;
      }
    }
    return false;
  }

  async function obtenirLignesFiltrees(num) {
    const raw = await getPageRaw(num);
    let lignes = raw.lignes.slice();
    if (lignes.length === 0) return { lignes, medianFontSize: raw.medianFontSize, medianGap: raw.medianGap };

    if (!el.modeIntelligent.checked) {
      return { lignes, medianFontSize: raw.medianFontSize, medianGap: raw.medianGap };
    }

    const hautVoisins = new Set();
    const basVoisins = new Set();
    for (const delta of [-4, -3, -2, -1, 1, 2, 3, 4]) {
      const target = num + delta;
      if (target < 1 || target > pdfDoc.numPages) continue;
      const vr = await getPageRaw(target);
      const vl = vr.lignes;
      for (let k = 0; k < Math.min(2, vl.length); k++) {
        const c = cleComparaisonEnTete(vl[k].text);
        if (c.length >= 3) hautVoisins.add(c);
      }
      for (let k = Math.max(0, vl.length - 2); k < vl.length; k++) {
        const c = cleComparaisonEnTete(vl[k].text);
        if (c.length >= 3) basVoisins.add(c);
      }
    }

    for (let pass = 0; pass < 2 && lignes.length >= 2; pass++) {
      const top = lignes[0];
      const nextY = lignes.length > 1 ? lignes[1].y : null;
      if (estDansMargeHauteOuBasseEtParasite(top, true, hautVoisins, raw.medianFontSize, raw.pageH, nextY, raw.medianGap)) lignes.shift();
      else break;
    }

    for (let pass = 0; pass < 2 && lignes.length >= 2; pass++) {
      const bot = lignes[lignes.length - 1];
      const prevY = lignes.length > 1 ? lignes[lignes.length - 2].y : null;
      if (estDansMargeHauteOuBasseEtParasite(bot, false, basVoisins, raw.medianFontSize, raw.pageH, prevY, raw.medianGap)) lignes.pop();
      else break;
    }

    return { lignes, medianFontSize: raw.medianFontSize, medianGap: raw.medianGap };
  }

  function joindreAvecGestionTraitDUnion(gauche, droite) {
    if (!gauche) return droite;
    if (!droite) return gauche;
    if (/[A-Za-zÀ-ÿ]-$/.test(gauche) && /^[a-zà-ÿ]/.test(droite)) return gauche.slice(0, -1) + droite;
    return gauche + ' ' + droite;
  }

  const LIVRES_BIBLIQUES = '(?:Gen[èe]se|Exode|L[ée]vitique|Nombres|Deut[ée]ronome|Josu[ée]|Juges|Ruth|(?:[12]\\s+)?Samuel|(?:[12]\\s+)?Rois|(?:[12]\\s+)?Chroniques|Esdras|N[ée]h[ée]mie|Esther|Job|Psaumes?|Proverbes|Eccl[ée]siaste|Cantique|[ÉE]sa[ïi]e|Isa[ïi]e|J[ée]r[ée]mie|Lamentations|[ÉE]z[ée]chiel|Daniel|Os[ée]e|Jo[ëe]l|Amos|Abdias|Jonas|Mich[ée]e|Nahum|Habacuc|Sophonie|Agg[ée]e|Zacharie|Malachie|Matthieu|Marc|Luc|(?:[1-3]\\s+)?Jean|Actes|Romains|(?:[12]\\s+)?Corinthiens|Galates|[ÉE]ph[ée]siens|Philippiens|Colossiens|(?:[12]\\s+)?Thessaloniciens|(?:[12]\\s+)?Timoth[ée]e|Tite|Phil[ée]mon|H[ée]breux|Jacques|(?:[12]\\s+)?Pierre|Jude|Apocalypse|Genesis|Exodus|Psalms?|Proverbs|Isaiah|Matthew|Mark|Luke|(?:[1-3]\\s+)?John|Acts|Romans|Revelation)';
  const REGEX_VERSET_PLAGE = new RegExp(`\\b(${LIVRES_BIBLIQUES})\\s+(\\d{1,3})\\s*:\\s*(\\d{1,3})\\s*[-–]\\s*(\\d{1,3})\\s*:?`, 'gi');
  const REGEX_VERSET_SIMPLE = new RegExp(`\\b(${LIVRES_BIBLIQUES})\\s+(\\d{1,3})\\s*:\\s*(\\d{1,3})\\s*:?`, 'gi');

  function nettoyerTextePourAudio(texte, role = 'body') {
    if (!texte) return '';
    let t = normaliserCassePathologique(texte);
    t = convertirRomainsChapitre(t);

    t = t.replace(/^[☞•▪‣◦●]\s*/, '');
    t = t.replace(/^(\d{1,2})\.\s+/, 'Point $1 : ');

    t = t.replace(REGEX_VERSET_PLAGE, '$1 chapitre $2 versets $3 à $4');
    t = t.replace(REGEX_VERSET_SIMPLE, '$1 chapitre $2 verset $3');

    t = t.replace(/([.!?;:])\s+\d{1,3}\s+(?=[A-ZÀ-ŸÉÈÊ])/g, '$1 ');
    t = t.replace(/\b(?!covid\d|mp\d)([a-zà-ÿ]{4,})\d{1,2}(?=[.,;!?)\s]|$)/gi, '$1');

    t = t
      .replace(/https?:\/\/\S+|www\.\S+/gi, 'lien internet')
      .replace(/[*_=~]{2,}/g, ' ')
      .replace(/[-–—]{3,}/g, ' ')
      .replace(/\s+[-–—]\s+/g, ', ')
      .replace(/:\s*[«"]/g, ' : ')
      .replace(/[«»"]/g, '')
      .replace(/\s*\(([^)]{1,140})\)/g, ', $1,')
      .replace(/\betc\.(?=\s|$)/gi, 'et cætera')
      .replace(/\bav\.\s*J\.-?C\.?/gi, 'avant Jésus-Christ')
      .replace(/\bap\.\s*J\.-?C\.?/gi, 'après Jésus-Christ')
      .replace(/\bc\.-?à-?d\.?/gi, "c'est-à-dire")
      .replace(/\bp\.\s*ex\.?/gi, 'par exemple')
      .replace(/\bM\.\s+(?=[A-ZÀ-Ÿ])/g, 'Monsieur ')
      .replace(/\bMme\.?\s+(?=[A-ZÀ-Ÿ])/g, 'Madame ')
      .replace(/\bMlle\.?\s+(?=[A-ZÀ-Ÿ])/g, 'Mademoiselle ')
      .replace(/\bDr\.?\s+/g, 'Docteur ')
      .replace(/\bProf\.?\s+/g, 'Professeur ')
      .replace(/\bMgr\.?\s+/g, 'Monseigneur ')
      .replace(/\bn°\s*(\d+)/gi, 'numéro $1')
      .replace(/§\s*(\d+)/g, 'paragraphe $1')
      .replace(/(\d)\s*%/g, '$1 pour cent')
      .replace(/\s+&\s+/g, ' et ')
      .replace(/\bMFM\b/g, 'M. F. M.')
      .replace(/\.\s*\.\s*\./g, '…')
      .replace(/,\s*,+/g, ',')
      .replace(/([.!?;:])\s*,+/g, '$1')
      .replace(/,\s*([.!?;:])/g, '$1')
      .replace(/\s+([.,!?;:])/g, '$1')
      .replace(/([.,!?;:])([A-Za-zÀ-ÿ])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();

    if (role === 'chapter' || role === 'title') {
      if (/[A-ZÀ-Ÿ]{4,}/.test(t) && !/[a-zà-ÿ]/.test(t)) {
        t = t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
      }
      if (t && !/[.!?:…]$/.test(t)) t += '.';
    }
    return t;
  }

  async function construireParagraphesPage(num, forcerIntelligent = false) {
    const { lignes, medianFontSize, medianGap } = await obtenirLignesFiltrees(num);
    if (lignes.length === 0) return [];
    if (!forcerIntelligent && !el.modeIntelligent.checked) {
      return [{ text: lignes.map(l => l.text).join(' '), role: 'body', isHeading: false }];
    }

    const detecterRoleLigne = (l, idx) => {
      const txt = l.text.trim();
      if (/^(chapitre|chapter|partie|part|tome|livre|leçon|section|module|acte|sc[èe]ne)\s+(\d+|[ivxlcdm]+)\b/i.test(txt) && txt.length < 110) {
        return 'chapter';
      }
      if (/^(préface|avant-propos|introduction|conclusion|épilogue|prologue|remerciements)$/i.test(txt)) {
        return 'chapter';
      }
      if (l.fontSize >= medianFontSize * 1.18 && txt.length < 120) {
        return 'title';
      }
      if (txt.length >= 5 && txt.length < 85 && /\s/.test(txt) && /[A-ZÀ-Ÿ]{3,}/.test(txt) && !/[a-zà-ÿ]/.test(txt)) {
        const prevUpper = idx > 0 && !/[a-zà-ÿ]/.test(lignes[idx - 1].text);
        const nextUpper = idx + 1 < lignes.length && !/[a-zà-ÿ]/.test(lignes[idx + 1].text);
        if (!prevUpper && !nextUpper) return 'title';
      }
      return 'body';
    };

    const groupes = [];
    let curGroupe = null;

    for (let i = 0; i < lignes.length; i++) {
      const l = lignes[i];
      let role = detecterRoleLigne(l, i);
      const prev = i > 0 ? lignes[i - 1] : null;
      const dy = prev ? (prev.y - l.y) : 0;

      if (curGroupe && curGroupe.role === 'chapter' && l.text.length < 90 && !/[.!?]$/.test(l.text) && (role === 'title' || curGroupe.text.length < 24)) {
        const sep = /[:—-]$/.test(curGroupe.text) ? ' ' : ' : ';
        curGroupe.text = curGroupe.text.replace(/\.$/, '') + sep + l.text;
        continue;
      }

      if (role === 'body' && /^(?:[☞•▪‣◦●]|\d{1,2}[.)]\s)/.test(l.text)) {
        role = 'point';
      }

      const sautParagraphe = !prev || role === 'chapter' || role === 'title' || role === 'point'
        || (curGroupe && curGroupe.isHeading)
        || (dy > medianGap * 1.65) || (dy < -medianFontSize * 3);

      if (sautParagraphe) {
        if (curGroupe) groupes.push(curGroupe);
        curGroupe = { text: l.text, role, isHeading: (role === 'chapter' || role === 'title') };
      } else {
        curGroupe.text = joindreAvecGestionTraitDUnion(curGroupe.text, l.text);
      }
    }
    if (curGroupe) groupes.push(curGroupe);

    const nettoyes = groupes
      .map(g => ({
        text: nettoyerTextePourAudio(g.text, g.role),
        role: g.role,
        isHeading: g.isHeading
      }))
      .filter(g => g.text.length > 0);

    const fusionnes = [];
    for (const g of nettoyes) {
      const last = fusionnes[fusionnes.length - 1];
      if (last && !last.isHeading && !g.isHeading && !texteTerminePhrase(last.text)) {
        last.text = joindreAvecGestionTraitDUnion(last.text, g.text);
      } else {
        fusionnes.push(g);
      }
    }
    return fusionnes;
  }

  const TOKEN_DOT = '\uE000';
  function protegerAbreviations(texte) {
    let t = texte;
    t = t.replace(/(\d)\.(\d)/g, `$1${TOKEN_DOT}$2`);
    t = t.replace(/\b([A-ZÀ-Ÿ])\.(?=\s*[-–]?\s*[A-ZÀ-Ÿ])/g, `$1${TOKEN_DOT}`);
    t = t.replace(/\b(M|Mr|Mme|Mlle|Dr|Pr|Prof|St|Ste|Mgr|Fr|Sr)\.(?=\s+[A-ZÀ-Ÿ])/g, `$1${TOKEN_DOT}`);
    t = t.replace(/\b(cf|ex|vol|ch|chap|fig|art|pp|p|v|vs)\.(?=\s+[a-zà-ÿ0-9,;])/gi, `$1${TOKEN_DOT}`);
    return t;
  }
  function restaurerAbreviations(texte) { return texte.replace(/\uE000/g, '.'); }

  function texteTerminePhrase(texte) {
    if (!texte) return true;
    return /[.!?…](?:[»"')\]\s]*)$/.test(protegerAbreviations(texte.trim()));
  }

  function decouperEnPhrases(texte) {
    if (!texte) return [];
    const prot = protegerAbreviations(texte);
    const matches = prot.match(/[^.!?…]+(?:[.!?…]+[»"')\]\s]*)|[^.!?…]+$/g) || [prot];
    return matches
      .map(p => restaurerAbreviations(p).trim())
      .filter(p => p.length > 0 && !/^[.,!?;:»"')\]\s]+$/.test(p));
  }

  function decouperPourVoix(phrase, rate, voiceObj) {
    const estLocale = voiceObj && voiceObj.localService === true;
    const maxLen = estLocale
      ? 260
      : Math.max(165, Math.min(230, Math.round(205 * Math.min(1.15, rate))));

    if (phrase.length <= maxLen) return [phrase];
    const segments = [];
    let reste = phrase;
    while (reste.length > maxLen) {
      let cut = -1;
      for (const sep of ['; ', ': ', ', ', ' — ']) {
        const idx = reste.lastIndexOf(sep, maxLen);
        if (idx > 60 && idx > cut) cut = idx + sep.length - 1;
      }
      if (cut === -1) {
        for (const conj of [' mais ', ' donc ', ' car ', ' parce que ', ' et ', ' ou ', ' qui ', ' que ', ' pour ', ' dans ', ' avec ']) {
          const idx = reste.lastIndexOf(conj, maxLen);
          if (idx > 75 && idx > cut) cut = idx;
        }
      }
      if (cut === -1) cut = reste.lastIndexOf(' ', maxLen);
      if (cut <= 0) cut = maxLen;
      segments.push(reste.slice(0, cut).trim());
      reste = reste.slice(cut).trim();
    }
    if (reste) segments.push(reste);
    return segments.filter(Boolean);
  }

  function extraireFinDePhraseDepuisPage(paragraphes) {
    if (!paragraphes || paragraphes.length === 0) return { fragment: '', resteParagraphes: [], terminee: true };
    if (paragraphes[0].isHeading) return { fragment: '', resteParagraphes: paragraphes, terminee: true };
    const premier = paragraphes[0].text;
    const phrases = decouperEnPhrases(premier);
    if (phrases.length === 0) return { fragment: '', resteParagraphes: paragraphes.slice(1), terminee: true };

    const premierePhrase = phrases[0];
    const terminee = texteTerminePhrase(premierePhrase);
    const resteDuPremier = phrases.slice(1).join(' ').trim();
    const resteParagraphes = paragraphes.slice(1);
    if (resteDuPremier) resteParagraphes.unshift({ text: resteDuPremier, role: 'body', isHeading: false });
    return { fragment: premierePhrase, resteParagraphes, terminee };
  }

  async function construirePhrasesPage(num, skipDebutSiRaccorde, options = {}) {
    const { sansTitres = false, forcerIntelligent = false } = options;
    let paragraphes = await construireParagraphesPage(num, forcerIntelligent);
    const intelligent = forcerIntelligent || el.modeIntelligent.checked;

    if (!intelligent) {
      const ps = decouperEnPhrases(paragraphes.map(p => p.text).join(' ').trim())
        .map(text => ({ text, role: 'body', pauseBefore: 0, pauseAfter: 110, isParaEnd: false }));
      return { phrases: ps, raccordeFin: false };
    }

    if (skipDebutSiRaccorde && paragraphes.length > 0 && !paragraphes[0].isHeading) {
      paragraphes = extraireFinDePhraseDepuisPage(paragraphes).resteParagraphes;
    }

    let raccordeFin = false;
    if (paragraphes.length > 0 && num < pdfDoc.numPages) {
      let dernier = paragraphes[paragraphes.length - 1];
      if (!dernier.isHeading && !texteTerminePhrase(dernier.text)) {
        let lookPage = num + 1;
        let charsAjoutes = 0;

        while (lookPage <= pdfDoc.numPages && charsAjoutes < 1200) {
          const suivParas = await construireParagraphesPage(lookPage, forcerIntelligent);
          if (suivParas.length === 0) { lookPage++; continue; }
          const { fragment, terminee } = extraireFinDePhraseDepuisPage(suivParas);
          if (!fragment) break;

          dernier.text = joindreAvecGestionTraitDUnion(dernier.text, fragment);
          charsAjoutes += fragment.length;
          raccordeFin = true;
          if (terminee || texteTerminePhrase(dernier.text)) break;
          lookPage++;
        }
        if (!texteTerminePhrase(dernier.text)) dernier.text += '.';
      }
    }

    const toutesPhrases = [];
    for (const p of paragraphes) {
      if (sansTitres && p.isHeading) continue;

      if (p.role === 'chapter' || p.role === 'title') {
        toutesPhrases.push({
          text: p.text,
          role: p.role,
          pauseBefore: p.role === 'chapter' ? 420 : 280,
          pauseAfter: p.role === 'chapter' ? 650 : 450,
          isParaEnd: true
        });
        continue;
      }

      const ps = decouperEnPhrases(p.text);
      ps.forEach((ph, idx) => {
        if (sansTitres && /^(chapitre|chapter|partie|part|section|leçon|module|préface|avant-propos|sommaire|table des matières)\b/i.test(ph) && ph.length < 95) return;
        const estFinPara = (idx === ps.length - 1);
        toutesPhrases.push({
          text: ph,
          role: p.role || 'body',
          pauseBefore: (idx === 0 && p.role === 'point') ? 200 : 0,
          pauseAfter: estFinPara ? 320 : 100,
          isParaEnd: estFinPara
        });
      });
    }
    return { phrases: toutesPhrases, raccordeFin };
  }

  function prechargerPagesSuivantes(num, count = 4) {
    if (!pdfDoc) return;
    for (let p = num + 1; p <= Math.min(pdfDoc.numPages, num + count); p++) {
      getPageRaw(p).catch(() => {});
    }
  }

  // =========================================================================
  // --- MOTEUR DE RÉSUMÉ ---
  // =========================================================================
  function estPageArrierePlanOuParasite(raw, phrases, pageNum, totalPages) {
    if (!phrases || phrases.length === 0) return true;
    if (estPageSommaireTexte(raw.lignes) || estPageCopyrightOuMentions(raw.lignes)) return true;
    if (pageNum > totalPages * 0.78) {
      const debut = raw.lignes.slice(0, 4).map(l => l.text).join(' ').toLowerCase();
      if (/^(bibliographie|index|annexe|glossaire|table des matières|sommaire|du même auteur|à propos de l['’]auteur)\b/i.test(debut)) return true;
    }
    return false;
  }

  async function extraireTexteReelLivre(myGenId) {
    const totalPages = pdfDoc.numPages;
    const startPage = Math.max(1, bookFirstRealPage);
    const pagesPhrases = new Array(totalPages + 1);
    let skipNext = false;

    for (let p = startPage; p <= totalPages; p++) {
      if (myGenId !== summaryGenId) return null;
      if ((p - startPage) % 6 === 0 || p === totalPages) {
        const pct = Math.round(((p - startPage + 1) / Math.max(1, totalPages - startPage + 1)) * 55);
        el.statusBar.textContent = `Analyse du livre : ${pct}% (p.${p}/${totalPages})...`;
      }

      const raw = await getPageRaw(p);
      const { phrases, raccordeFin } = await construirePhrasesPage(p, skipNext, { sansTitres: true, forcerIntelligent: true });
      skipNext = raccordeFin;
      const textes = phrases.map(x => x.text);
      pagesPhrases[p] = estPageArrierePlanOuParasite(raw, textes, p, totalPages) ? [] : textes;
      if (p % 8 === 0) await new Promise(r => setTimeout(r, 0));
    }

    const blocsTexte = [];
    const toutesPhrases = [];
    for (let p = startPage; p <= totalPages; p++) {
      const ps = pagesPhrases[p] || [];
      if (ps.length > 0) {
        blocsTexte.push(ps.join(' '));
        for (const ph of ps) toutesPhrases.push(ph);
      }
    }
    return { texteComplet: blocsTexte.join('\n\n'), toutesPhrases };
  }

  function instructionsLongueur() {
    const len = el.aiLength.value;
    if (len === 'court') return 'environ 250 à 400 mots (3 à 4 paragraphes denses)';
    if (len === 'detaille') return 'environ 900 à 1300 mots (7 à 10 paragraphes riches et très explicites)';
    return 'environ 500 à 750 mots (5 à 7 paragraphes bien développés)';
  }

  const SYSTEM_PROMPT_CONTRACTION = `Tu es un expert en contraction de texte et en synthèse littéraire orale.
Ton rôle est de produire un VÉRITABLE résumé analytique et pédagogique (contraction de texte) destiné à être écouté.

RÈGLES STRICTES :
1. NE RÉCITE JAMAIS et ne recopie pas les phrases du livre. Reformule intégralement toutes les idées avec tes propres mots, de façon claire, fluide, naturelle et compréhensible à l'oreille.
2. INTERDICTION TOTALE de mettre des titres, sous-titres, noms de chapitres, numéros, puces ou formatage Markdown (pas de **, pas de #, pas de -, pas de "Introduction :", pas de "Chapitre 1").
3. Écris uniquement en paragraphes continus et bien enchaînés par des transitions logiques naturelles.
4. Celui qui écoute ce résumé sans avoir lu le livre doit TOUT comprendre : le sujet et le problème central, la logique complète du raisonnement étape par étape, les concepts ou principes concrets expliqués simplement, et l'enseignement final.
5. Rédige exclusivement en français courant et fluide. N'écris aucune phrase méta du type "Ce livre s'intitule..." ou "Voici la contraction du texte...". Entre directement dans le propos.`;

  async function listerModelesGemini(apiKey) {
    if (geminiModelsCache.has(apiKey)) return geminiModelsCache.get(apiKey);
    const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.error?.message || `Clé Gemini invalide (${resp.status})`);

    const models = (data.models || []).filter(m =>
      Array.isArray(m.supportedGenerationMethods) &&
      m.supportedGenerationMethods.includes('generateContent') &&
      m.name && /gemini/i.test(m.name) &&
      !/embedding|imagen|tts|aqa|robotics|computer-use|image|audio/i.test(m.name)
    );

    const scoreModel = (name) => {
      const n = name.toLowerCase();
      let s = 0;
      if (n.includes('flash')) s += 100;
      if (n.includes('2.5')) s += 50;
      else if (n.includes('3')) s += 45;
      else if (n.includes('2.0')) s += 35;
      else if (n.includes('latest')) s += 30;
      if (n.includes('pro')) s += 10;
      if (n.includes('lite')) s -= 5;
      if (n.includes('exp') || n.includes('preview')) s -= 3;
      return s;
    };

    const tries = models.sort((a, b) => scoreModel(b.name) - scoreModel(a.name)).map(m => m.name);
    if (tries.length === 0) throw new Error('Aucun modèle Gemini disponible.');
    geminiModelsCache.set(apiKey, tries);
    return tries;
  }

  async function appelerGemini(promptText, apiKey) {
    const modeles = await listerModelesGemini(apiKey);
    let lastErr = '';
    const fullPrompt = `${SYSTEM_PROMPT_CONTRACTION}\n\n---\n\n${promptText}`;

    for (const modelPath of modeles.slice(0, 5)) {
      const cleanPath = modelPath.startsWith('models/') ? modelPath : `models/${modelPath}`;
      const url = `https://generativelanguage.googleapis.com/v1beta/${cleanPath}:generateContent?key=${encodeURIComponent(apiKey)}`;
      for (let tentative = 0; tentative < 2; tentative++) {
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
            generationConfig: { temperature: 0.4, maxOutputTokens: 4096 }
          })
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.status === 429 && tentative === 0) {
          el.statusBar.textContent = 'Pause courte (quota)... reprise dans 8s...';
          await new Promise(r => setTimeout(r, 8000));
          continue;
        }
        if (!resp.ok) { lastErr = data?.error?.message || `Erreur ${resp.status}`; break; }
        const txt = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
        if (txt.trim()) return txt.trim();
        lastErr = 'Réponse vide';
        break;
      }
    }
    throw new Error(lastErr || 'Erreur Gemini');
  }

  async function appelerOpenAICompatible(url, model, apiKey, userPrompt, tentative = 0) {
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT_CONTRACTION },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.4
      })
    });
    if (resp.status === 429 && tentative < 2) {
      el.statusBar.textContent = 'Pause courte... reprise dans 6s...';
      await new Promise(r => setTimeout(r, 6000));
      return appelerOpenAICompatible(url, model, apiKey, userPrompt, tentative + 1);
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.error?.message || `Erreur API (${resp.status})`);
    const txt = data?.choices?.[0]?.message?.content || '';
    if (!txt.trim()) throw new Error('Réponse vide');
    return txt.trim();
  }

  async function appelerProxyPartage(userPrompt) {
    const resp = await fetch(PROXY_IA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: `${SYSTEM_PROMPT_CONTRACTION}\n\n---\n\n${userPrompt}`,
        length: el.aiLength.value
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.error || `Erreur serveur résumé (${resp.status})`);
    const txt = data?.summary || data?.text || '';
    if (!txt.trim()) throw new Error('Réponse vide du serveur');
    return txt.trim();
  }

  async function appelerIA(userPrompt) {
    if (PROXY_IA_URL && PROXY_IA_URL.trim()) return appelerProxyPartage(userPrompt);
    const prov = el.aiProvider.value;
    const apiKey = nettoyerCle(el.aiKey.value || localStorage.getItem(`voxpdf_key_${prov}`));
    if (prov === 'gemini') return appelerGemini(userPrompt, apiKey);
    if (prov === 'groq') return appelerOpenAICompatible('https://api.groq.com/openai/v1/chat/completions', 'llama-3.3-70b-versatile', apiKey, userPrompt);
    return appelerOpenAICompatible('https://api.openai.com/v1/chat/completions', 'gpt-4o-mini', apiKey, userPrompt);
  }

  function decouperTexteEnMorceaux(texte, maxChars) {
    if (texte.length <= maxChars) return [texte];
    const morceaux = [];
    let pos = 0;
    while (pos < texte.length) {
      let fin = Math.min(texte.length, pos + maxChars);
      if (fin < texte.length) {
        const cut = texte.lastIndexOf('\n\n', fin);
        if (cut > pos + maxChars * 0.5) fin = cut;
        else {
          const cutP = texte.lastIndexOf('. ', fin);
          if (cutP > pos + maxChars * 0.5) fin = cutP + 1;
        }
      }
      morceaux.push(texte.slice(pos, fin).trim());
      pos = fin;
    }
    return morceaux.filter(Boolean);
  }

  function nettoyerContractionIA(rawText) {
    const lignes = rawText
      .replace(/\r\n/g, '\n')
      .split(/\n+/)
      .map(l => l
        .replace(/^#{1,6}\s+/, '')
        .replace(/^[-•*▪]\s+/, '')
        .replace(/^\d+[.)]\s+/, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')
        .replace(/__([^_]+)__/g, '$1')
        .trim()
      )
      .filter(l => l.length > 0 && !(l.length < 65 && !/[.!?…]$/.test(l)));

    const paragraphs = [];
    const flatPhrases = [];
    for (const p of lignes) {
      const ps = decouperEnPhrases(p);
      if (ps.length > 0) {
        paragraphs.push(ps);
        for (const ph of ps) flatPhrases.push(ph);
      }
    }
    return { paragraphs, phrases: flatPhrases, isAI: true };
  }

  async function genererContractionIA(myGenId, extrait) {
    const prov = el.aiProvider.value;
    const chunkMax = (PROXY_IA_URL || prov === 'gemini') ? 240000 : (prov === 'openai' ? 85000 : 16000);
    const morceaux = decouperTexteEnMorceaux(extrait.texteComplet, chunkMax);

    let tranches = morceaux;
    if (tranches.length > 6 && !PROXY_IA_URL && prov === 'groq') {
      const fusion = [];
      const pas = tranches.length / 6;
      for (let i = 0; i < 6; i++) fusion.push(tranches[Math.floor(i * pas)].slice(0, chunkMax));
      tranches = fusion;
    }

    const cibleLongueur = instructionsLongueur();
    if (tranches.length === 1) {
      el.statusBar.textContent = 'Rédaction du résumé fluide...';
      const prompt = `Voici le texte intégral d'un livre intitulé "${pdfNom}".\nRédige une véritable contraction de texte en français d'une longueur d'${cibleLongueur}, en paragraphes continus sans aucun titre ni liste, qui permet à un auditeur qui n'a pas lu le livre de comprendre toute son essence, sa logique et ses enseignements :\n\n${tranches[0]}`;
      const rep = await appelerIA(prompt);
      if (myGenId !== summaryGenId) return null;
      return nettoyerContractionIA(rep);
    }

    const synthesesParties = [];
    for (let i = 0; i < tranches.length; i++) {
      if (myGenId !== summaryGenId) return null;
      const pct = 55 + Math.round(((i + 1) / (tranches.length + 1)) * 35);
      el.statusBar.textContent = `Synthèse partie ${i + 1}/${tranches.length} (${pct}%)...`;
      const pPrompt = `Voici la partie ${i + 1} sur ${tranches.length} du livre "${pdfNom}". Contracte-la en 2 ou 3 paragraphes fluides et explicites (sans titre, sans liste, entièrement reformulés avec tes mots) en expliquant toutes les idées essentielles et les arguments développés :\n\n${tranches[i]}`;
      synthesesParties.push(await appelerIA(pPrompt));
    }

    if (myGenId !== summaryGenId) return null;
    el.statusBar.textContent = 'Finalisation du résumé...';
    const finalPrompt = `Voici les contractions successives des différentes parties du livre "${pdfNom}". Unifie-les en UNE SEULE contraction de texte parfaitement fluide, naturelle à écouter, d'${cibleLongueur}, en paragraphes continus sans aucun titre, sans répétition et avec des transitions soignées, afin que l'auditeur comprenne tout le livre du début à la fin :\n\n${synthesesParties.join('\n\n')}`;
    const finalOut = await appelerIA(finalPrompt);
    if (myGenId !== summaryGenId) return null;
    return nettoyerContractionIA(finalOut);
  }

  // --- CONDENSÉ AUTOMATIQUE DIRECT ---
  const STOPWORDS = new Set([
    'alors','ainsi','apres','après','assez','aussi','autre','autres','avant','avec','avoir','beaucoup',
    'bien','car','ceci','cela','celle','celles','celui','cependant','certains','cette','ceux','chaque',
    'chez','comme','comment','contre','dans','depuis','des','deja','déjà','donc','dont','elle','elles',
    'encore','entre','envers','etait','était','etaient','étaient','etre','être','faire','fait','faut',
    'fois','grace','grâce','hors','ici','ils','jamais','jusqu','laquelle','lequel','lesquelles','lesquels',
    'leur','leurs','lors','lorsque','mais','malgre','malgré','meme','même','moins','mon','nos','notre',
    'nous','pendant','parce','parmi','part','peu','peut','peuvent','plus','plusieurs','pour','pourquoi',
    'pourtant','presque','puis','quand','quant','quel','quelle','quelles','quels','quelque','quelques',
    'qui','quoi','sans','selon','sera','seront','ses','seulement','soit','sont','sous','souvent','suis',
    'sur','tandis','tant','telle','tellement','telles','tels','toujours','tous','tout','toute','toutes',
    'tres','très','trop','vers','voici','voila','voilà','votre','vous','étaient','page','chapitre'
  ]);

  function tokeniserMotsClefs(texte) {
    return texte.toLowerCase().replace(/[^a-zà-ÿ0-9\s-]/g, ' ').split(/\s+/)
      .filter(w => w.length >= 4 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
  }

  function similariteJaccard(motsA, motsB) {
    if (motsA.size === 0 || motsB.size === 0) return 0;
    let inter = 0;
    for (const m of motsA) if (motsB.has(m)) inter++;
    return inter / Math.min(motsA.size, motsB.size);
  }

  function genererCondenseDirect(extrait) {
    const toutesPhrases = extrait.toutesPhrases;
    const tfGlobal = new Map();
    for (const ph of toutesPhrases) {
      for (const w of new Set(tokeniserMotsClefs(ph))) tfGlobal.set(w, (tfGlobal.get(w) || 0) + 1);
    }
    const maxTf = Math.max(1, ...tfGlobal.values());
    const tfNorm = new Map();
    for (const [k, v] of tfGlobal.entries()) tfNorm.set(k, v / maxTf);

    const nbBlocs = Math.min(6, Math.max(3, Math.round(toutesPhrases.length / 45)));
    const tailleBloc = Math.ceil(toutesPhrases.length / nbBlocs);
    const dejaSets = [];
    const paragraphs = [];
    const flatPhrases = [];

    for (let b = 0; b < nbBlocs; b++) {
      const bloc = toutesPhrases.slice(b * tailleBloc, Math.min(toutesPhrases.length, (b + 1) * tailleBloc));
      const scored = bloc.map((ph, idx) => {
        if (ph.length < 55 || ph.length > 360) return { idx, ph, score: -10 };
        const mots = tokeniserMotsClefs(ph);
        if (mots.length < 6) return { idx, ph, score: -10 };
        let s = 0;
        for (const w of new Set(mots)) s += (tfNorm.get(w) || 0);
        s /= Math.sqrt(mots.length + 2);
        if (/\b(essentiel|important|fondamental|principe|signifie|consiste|permet|objectif|raison|conclusion|il faut|nous devons)\b/i.test(ph)) s += 2.6;
        if (/^(il |elle |cela |ceci |et |mais )/i.test(ph)) s -= 1.5;
        return { idx, ph, score: s };
      }).filter(x => x.score > 0).sort((a, b2) => b2.score - a.score);

      const sel = [];
      for (const item of scored) {
        if (sel.length >= 4) break;
        const set = new Set(tokeniserMotsClefs(item.ph));
        if (!dejaSets.some(prev => similariteJaccard(set, prev) > 0.45)) {
          sel.push(item);
          dejaSets.push(set);
        }
      }
      sel.sort((a, b2) => a.idx - b2.idx);
      if (sel.length > 0) {
        const para = sel.map(s => s.ph);
        paragraphs.push(para);
        flatPhrases.push(...para);
      }
    }

    if (flatPhrases.length === 0) {
      const fallback = toutesPhrases.slice(0, Math.min(8, toutesPhrases.length));
      return { paragraphs: [fallback], phrases: fallback, isAI: false };
    }
    return { paragraphs, phrases: flatPhrases, isAI: false };
  }

  // =========================================================================
  // --- GESTION UI MODE RÉSUMÉ ---
  // =========================================================================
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
    currentPhrases = [];
    activePhraseIdx = 0;
    activeSegIdx = 0;

    el.textePage.innerHTML = '';
    let globalIdx = 0;
    summary.paragraphs.forEach(paraPhrases => {
      const pEl = document.createElement('p');
      pEl.className = 'resume-para';
      paraPhrases.forEach((p, idxInPara) => {
        const idx = globalIdx++;
        const estFin = idxInPara === paraPhrases.length - 1;
        currentPhrases.push({
          text: p,
          role: 'body',
          pauseBefore: 0,
          pauseAfter: estFin ? 320 : 100,
          isParaEnd: estFin
        });

        const span = document.createElement('span');
        span.className = 'phrase';
        span.id = `phrase-${idx}`;
        span.textContent = p + ' ';
        span.onclick = () => {
          nettoyerTimersEtSynth();
          sessionId++;
          etatLecture = 'playing';
          majBoutonsEtat();
          activerMaintien();
          lireDepuis(idx, 0, sessionId);
        };
        pEl.appendChild(span);
      });
      el.textePage.appendChild(pEl);
    });

    majProgressionUI();
    majMediaSession();
  }

  async function lancerGenerationResume(autoPlay = false) {
    if (!pdfDoc) return;
    summaryGenId++;
    const myGen = summaryGenId;

    el.textePage.textContent = 'Préparation du résumé du livre en cours...';
    const extrait = await extraireTexteReelLivre(myGen);
    if (!extrait || myGen !== summaryGenId || !el.modeResume.checked) return;

    if (extrait.toutesPhrases.length === 0) {
      cachedSummary = {
        paragraphs: [['Ce fichier PDF ne contient pas assez de texte exploitable (il semble être scanné en images).']],
        phrases: ['Ce fichier PDF ne contient pas assez de texte exploitable (il semble être scanné en images).'],
        isAI: false
      };
    } else if (aUneConfigIA()) {
      try {
        const resIA = await genererContractionIA(myGen, extrait);
        if (myGen !== summaryGenId || !el.modeResume.checked) return;
        cachedSummary = resIA;
      } catch {
        cachedSummary = genererCondenseDirect(extrait);
      }
    } else {
      cachedSummary = genererCondenseDirect(extrait);
    }

    await dbPut('currentSummary', {
      bookSignature: currentBookSignature,
      summary: cachedSummary
    });

    afficherResumeDansLecteur(cachedSummary);
    el.statusBar.textContent = `Résumé prêt (${cachedSummary.paragraphs.length} paragraphes) — appuie sur Écouter.`;

    if (autoPlay) {
      sessionId++;
      etatLecture = 'playing';
      majBoutonsEtat();
      activerMaintien();
      lireDepuis(0, 0, sessionId);
    }
  }

  async function activerModeResume(autoPlay = false) {
    if (!pdfDoc) {
      setModeResumeUI(false);
      return alert('Ouvre d’abord un livre PDF !');
    }
    bookSavedPage = currentPage;
    setModeResumeUI(true);

    if (cachedSummary) {
      afficherResumeDansLecteur(cachedSummary);
      el.statusBar.textContent = `Résumé prêt (${cachedSummary.paragraphs.length} paragraphes).`;
      if (autoPlay) {
        sessionId++;
        etatLecture = 'playing';
        majBoutonsEtat();
        activerMaintien();
        lireDepuis(0, 0, sessionId);
      }
      return;
    }

    await lancerGenerationResume(autoPlay);
  }

  async function desactiverModeResume(autoPlay = false) {
    summaryGenId++;
    setModeResumeUI(false);
    if (!pdfDoc) return;

    currentPage = Math.max(bookFirstRealPage, bookSavedPage || currentPage || 1);
    await preparerEtAfficherPage(currentPage, false);
    el.statusBar.textContent = `Livre complet — Page ${currentPage}/${pdfDoc.numPages}`;

    if (autoPlay) {
      sessionId++;
      etatLecture = 'playing';
      majBoutonsEtat();
      activerMaintien();
      lirePage(currentPage, false, sessionId);
    }
  }

  async function toggleResumeRapide() {
    if (!pdfDoc) return alert('Ouvre d’abord un livre PDF !');
    const etaitEnLecture = (etatLecture === 'playing');
    const prochain = !el.modeResume.checked;
    arreter();
    if (prochain) await activerModeResume(etaitEnLecture);
    else await desactiverModeResume(etaitEnLecture);
  }

  function copierResume() {
    if (!cachedSummary) return;
    const texte = cachedSummary.paragraphs.map(para => para.join(' ')).join('\n\n').trim();
    navigator.clipboard.writeText(texte).then(() => {
      const span = el.btnCopierResume.querySelector('span');
      if (span) {
        const old = span.textContent;
        span.textContent = 'Copié';
        setTimeout(() => { span.textContent = old; }, 1500);
      }
    }).catch(() => {});
  }

  // =========================================================================
  // --- AFFICHAGE PAGE & MOTEUR DE LECTURE PROSODIQUE HUMAIN ---
  // =========================================================================
  async function preparerEtAfficherPage(num, skipDebut) {
    if (!pdfDoc) return false;
    const { phrases, raccordeFin } = await construirePhrasesPage(num, skipDebut);
    skipNextPageOpening = raccordeFin;
    currentPhrases = phrases;
    activePhraseIdx = 0;
    activeSegIdx = 0;

    el.textePage.innerHTML = '';
    if (currentPhrases.length === 0) {
      el.textePage.textContent = '(Page vide, image ou suite déjà lue sur la page précédente)';
    } else {
      currentPhrases.forEach((item, idx) => {
        const span = document.createElement('span');
        let cls = 'phrase';
        if (item.role === 'chapter') cls += ' role-chapter';
        else if (item.role === 'title') cls += ' role-title';
        span.className = cls;
        span.id = `phrase-${idx}`;
        span.textContent = item.text + ' ';
        span.onclick = () => {
          nettoyerTimersEtSynth();
          sessionId++;
          etatLecture = 'playing';
          majBoutonsEtat();
          activerMaintien();
          lireDepuis(idx, 0, sessionId);
        };
        el.textePage.appendChild(span);

        if (item.isParaEnd && item.role !== 'chapter' && item.role !== 'title' && idx < currentPhrases.length - 1) {
          const br = document.createElement('span');
          br.className = 'para-break';
          el.textePage.appendChild(br);
        }
      });
    }

    el.pageNum.value = num;
    bookSavedPage = num;
    if (pdfStorageKey) localStorage.setItem(pdfStorageKey, num);
    majProgressionUI();
    majSelectionChapitre();
    majMediaSession();
    prechargerPagesSuivantes(num, 4);

    return currentPhrases.length > 0;
  }

  function surlignerPhrase(idx) {
    document.querySelectorAll('.phrase.active').forEach(node => node.classList.remove('active'));
    const node = document.getElementById(`phrase-${idx}`);
    if (node) {
      node.classList.add('active');
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function majBoutonsEtat() {
    const resumeOn = el.modeResume.checked;
    el.btnPlayPause.classList.remove('paused', 'summary-theme');
    el.eqAnim.classList.remove('active');

    if (etatLecture === 'playing') {
      swapLucideIcon(el.btnPlayPause, 'pause');
      el.btnPlayPauseText.textContent = 'Pause';
      el.btnPlayPause.classList.add('paused');
      el.eqAnim.classList.add('active');
    } else if (etatLecture === 'paused') {
      swapLucideIcon(el.btnPlayPause, 'play');
      el.btnPlayPauseText.textContent = 'Reprendre';
      if (resumeOn) el.btnPlayPause.classList.add('summary-theme');
    } else {
      swapLucideIcon(el.btnPlayPause, 'play');
      el.btnPlayPauseText.textContent = 'Écouter';
      if (resumeOn) el.btnPlayPause.classList.add('summary-theme');
    }
  }

  function nettoyerTimersEtSynth() {
    utteranceToken++;
    clearTimeout(watchdogTimer);
    clearTimeout(nextStepTimer);
    for (const u of activeUtterances) {
      u.onstart = null;
      u.onend = null;
      u.onerror = null;
      u.onboundary = null;
    }
    activeUtterances = [];
    if (synth.speaking || synth.pending || synth.paused) {
      synth.cancel();
    }
  }

  function togglePlayPause() {
    if (!pdfDoc) return alert('Ouvre d’abord un livre PDF !');
    if (etatLecture === 'stopped') demarrerLecture();
    else pauser();
  }

  function demarrerLecture() {
    if (!pdfDoc) return alert('Ouvre d’abord un livre PDF !');
    if (etatLecture === 'paused') { pauser(); return; }

    if (el.modeResume.checked && (!cachedSummary || currentPhrases.length === 0)) {
      activerModeResume(true);
      return;
    }

    sessionForcerVoixLocale = !navigator.onLine;
    nettoyerTimersEtSynth();
    sessionId++;
    etatLecture = 'playing';
    majBoutonsEtat();
    activerMaintien();

    const mySession = sessionId;
    nextStepTimer = setTimeout(() => {
      if (mySession !== sessionId || etatLecture !== 'playing') return;
      if (el.modeResume.checked) lireDepuis(activePhraseIdx || 0, 0, mySession);
      else lirePage(currentPage, false, mySession);
    }, 60);
  }

  async function lirePage(num, skipDebut, mySession) {
    if (mySession !== sessionId || etatLecture !== 'playing' || !pdfDoc) return;
    if (num > pdfDoc.numPages) {
      el.statusBar.textContent = 'Fin du livre atteinte.';
      arreter();
      return;
    }

    currentPage = num;
    const ok = await preparerEtAfficherPage(num, skipDebut);
    if (mySession !== sessionId || etatLecture !== 'playing') return;

    if (!ok) {
      nextStepTimer = setTimeout(() => lirePage(num + 1, false, mySession), 30);
      return;
    }
    lireDepuis(0, 0, mySession);
  }

  function lireDepuis(phraseIdx, startSegIdx, mySession) {
    if (mySession !== sessionId || etatLecture !== 'playing') return;
    const resumeOn = el.modeResume.checked;

    if (phraseIdx >= currentPhrases.length) {
      if (resumeOn) {
        el.statusBar.textContent = 'Fin du résumé atteinte.';
        arreter();
      } else {
        lirePage(currentPage + 1, skipNextPageOpening, mySession);
      }
      return;
    }

    const baseRate = parseFloat(el.vitesse.value) || 1.0;
    const voiceInitiale = choisirVoixAdapteeReseau(false);

    const itemPhrase = currentPhrases[phraseIdx];
    const segs = decouperPourVoix(itemPhrase.text, baseRate, voiceInitiale);
    let segIdx = Math.min(startSegIdx, Math.max(0, segs.length - 1));

    let effectiveRate = baseRate;
    if (itemPhrase.role === 'chapter') effectiveRate = Math.max(0.7, +(baseRate * 0.90).toFixed(2));
    else if (itemPhrase.role === 'title') effectiveRate = Math.max(0.7, +(baseRate * 0.94).toFixed(2));

    activePhraseIdx = phraseIdx;
    activeSegIdx = segIdx;
    surlignerPhrase(phraseIdx);

    const roleLabel = itemPhrase.role === 'chapter'
      ? 'Chapitre'
      : (itemPhrase.role === 'title' ? 'Titre' : `Phrase ${phraseIdx + 1}/${currentPhrases.length}`);
    el.statusBar.textContent = resumeOn
      ? `Résumé — Phrase ${phraseIdx + 1}/${currentPhrases.length}`
      : `Page ${currentPage}/${pdfDoc.numPages} — ${roleLabel}`;

    function jouerSegment() {
      if (mySession !== sessionId || etatLecture !== 'playing') return;

      if (segIdx >= segs.length) {
        const delaiApres = itemPhrase.pauseAfter || 100;
        nextStepTimer = setTimeout(() => lireDepuis(phraseIdx + 1, 0, mySession), delaiApres);
        return;
      }

      activeSegIdx = segIdx;
      const myToken = ++utteranceToken;
      let handled = false;
      let hasBoundary = false;
      let startedAt = Date.now();

      const texteSeg = segs[segIdx];
      const u = new SpeechSynthesisUtterance(texteSeg);
      const v = choisirVoixAdapteeReseau(sessionForcerVoixLocale);
      if (v) {
        u.voice = v;
        u.lang = (v.lang || 'fr-FR').replace('_', '-');
      } else {
        u.lang = 'fr-FR';
      }
      u.rate = effectiveRate;
      u.volume = 1;

      const dureeEstimeeMs = Math.round((texteSeg.length / 7.5) * (1000 / effectiveRate));
      const initialWatchdogMs = Math.max(16000, dureeEstimeeMs + 10000);
      const boundaryWatchdogMs = Math.max(15000, Math.round(dureeEstimeeMs * 0.9) + 6000);

      const armerWatchdog = (delai) => {
        clearTimeout(watchdogTimer);
        watchdogTimer = setTimeout(() => {
          if (handled || myToken !== utteranceToken || mySession !== sessionId || etatLecture !== 'playing') return;
          nettoyerTimersEtSynth();
          sessionId++;
          const nextSess = sessionId;
          nextStepTimer = setTimeout(() => {
            if (nextSess === sessionId && etatLecture === 'playing') {
              lireDepuis(phraseIdx, segIdx, nextSess);
            }
          }, 90);
        }, delai);
      };

      u.onstart = () => {
        if (handled || myToken !== utteranceToken || mySession !== sessionId || etatLecture !== 'playing') return;
        startedAt = Date.now();
        armerWatchdog(hasBoundary ? boundaryWatchdogMs : initialWatchdogMs);
      };

      u.onboundary = () => {
        if (handled || myToken !== utteranceToken || mySession !== sessionId || etatLecture !== 'playing') return;
        hasBoundary = true;
        armerWatchdog(boundaryWatchdogMs);
      };

      const finir = (enErreur = false, errCode = '') => {
        if (handled) return;
        handled = true;
        clearTimeout(watchdogTimer);
        u.onstart = null; u.onend = null; u.onerror = null; u.onboundary = null;
        activeUtterances = activeUtterances.filter(x => x !== u);

        if (mySession !== sessionId || etatLecture !== 'playing') return;

        const dureeReelle = Date.now() - startedAt;
        const voixEstMuette =
          (enErreur && v && v.localService) ||
          (!enErreur && !hasBoundary && texteSeg.length >= 25 && dureeReelle < 120);

        if (voixEstMuette && v) {
          const vid = getVoiceId(v);
          silentVoiceURIs.add(vid);
          majLabelsVoixMuettes();
          const remplacante = choisirVoixAdapteeReseau(sessionForcerVoixLocale);
          if (remplacante && getVoiceId(remplacante) !== vid) {
            el.voix.value = getVoiceId(remplacante);
            localStorage.setItem('pdf_voice_uri', el.voix.value);
            localStorage.setItem('pdf_voice', remplacante.name);
            el.statusBar.textContent = `Voix « ${v.name} » muette (${errCode || 'indisponible'}) — bascule sur « ${remplacante.name} ».`;
            nettoyerTimersEtSynth();
            sessionId++;
            const nextSess = sessionId;
            nextStepTimer = setTimeout(() => {
              if (nextSess === sessionId && etatLecture === 'playing') {
                lireDepuis(phraseIdx, segIdx, nextSess);
              }
            }, 90);
            return;
          }
          el.statusBar.textContent = 'Aucune voix audible disponible sur cet appareil.';
          arreter();
          return;
        }

        if (enErreur && v && !v.localService && !sessionForcerVoixLocale) {
          sessionForcerVoixLocale = true;
          const locale = choisirVoixAdapteeReseau(true);
          if (locale) {
            el.voix.value = getVoiceId(locale);
            el.statusBar.textContent = `Connexion instable — bascule hors-ligne sur « ${locale.name} ».`;
            nettoyerTimersEtSynth();
            sessionId++;
            const nextSess = sessionId;
            nextStepTimer = setTimeout(() => {
              if (nextSess === sessionId && etatLecture === 'playing') {
                lireDepuis(phraseIdx, segIdx, nextSess);
              }
            }, 90);
            return;
          }
        }

        segIdx++;
        if (segIdx < segs.length) {
          jouerSegment();
        } else {
          const delaiApres = itemPhrase.pauseAfter || 100;
          nextStepTimer = setTimeout(() => lireDepuis(phraseIdx + 1, 0, mySession), delaiApres);
        }
      };

      u.onend = () => finir(false);
      u.onerror = (ev) => {
        const code = ev && ev.error ? ev.error : '';
        if (code === 'canceled' || code === 'interrupted') return;
        finir(true, code);
      };

      activeUtterances.push(u);
      armerWatchdog(initialWatchdogMs);
      if (synth.paused) synth.resume();
      synth.speak(u);
    }

    const delaiAvant = (segIdx === 0 && itemPhrase.pauseBefore) ? itemPhrase.pauseBefore : 0;
    if (delaiAvant > 0) {
      nextStepTimer = setTimeout(jouerSegment, delaiAvant);
    } else {
      jouerSegment();
    }
  }

  function pauser() {
    if (!pdfDoc || etatLecture === 'stopped') return;
    const resumeOn = el.modeResume.checked;

    if (etatLecture === 'playing') {
      etatLecture = 'paused';
      sessionId++;
      nettoyerTimersEtSynth();
      keepAliveAudio.pause();
      libererWakeLock();
      majBoutonsEtat();
      el.statusBar.textContent = resumeOn
        ? `Résumé en pause — Phrase ${activePhraseIdx + 1}/${currentPhrases.length}`
        : `En pause — p.${currentPage}/${pdfDoc.numPages}, Phrase ${activePhraseIdx + 1}/${currentPhrases.length}`;
    } else if (etatLecture === 'paused') {
      etatLecture = 'playing';
      majBoutonsEtat();
      activerMaintien();

      const pIdx = activePhraseIdx;
      const sIdx = activeSegIdx;
      nettoyerTimersEtSynth();
      sessionId++;
      const mySession = sessionId;
      nextStepTimer = setTimeout(() => {
        if (mySession === sessionId && etatLecture === 'playing') {
          lireDepuis(pIdx, sIdx, mySession);
        }
      }, 60);
    }
  }

  function arreter() {
    sessionId++;
    etatLecture = 'stopped';
    clearTimeout(settingRestartTimer);
    nettoyerTimersEtSynth();
    desactiverMaintien();
    majBoutonsEtat();
    document.querySelectorAll('.phrase.active').forEach(node => node.classList.remove('active'));
    if (pdfDoc) el.statusBar.textContent = 'Lecture arrêtée.';
  }

  function phraseRelative(delta) {
    if (!pdfDoc || currentPhrases.length === 0) return;
    const resumeOn = el.modeResume.checked;
    const cible = activePhraseIdx + delta;

    if (resumeOn) {
      const clamped = Math.max(0, Math.min(currentPhrases.length - 1, cible));
      if (etatLecture === 'playing' || etatLecture === 'paused') {
        nettoyerTimersEtSynth();
        sessionId++;
        etatLecture = 'playing';
        majBoutonsEtat();
        activerMaintien();
        lireDepuis(clamped, 0, sessionId);
      } else {
        activePhraseIdx = clamped;
        surlignerPhrase(clamped);
      }
      return;
    }

    if (cible < 0) { if (currentPage > 1) allerA(currentPage - 1); return; }
    if (cible >= currentPhrases.length) { if (currentPage < pdfDoc.numPages) allerA(currentPage + 1); return; }

    if (etatLecture === 'playing' || etatLecture === 'paused') {
      nettoyerTimersEtSynth();
      sessionId++;
      etatLecture = 'playing';
      majBoutonsEtat();
      activerMaintien();
      lireDepuis(cible, 0, sessionId);
    } else {
      activePhraseIdx = cible;
      surlignerPhrase(cible);
    }
  }

  function changerPage(delta) {
    if (!pdfDoc) return;
    const base = el.modeResume.checked ? bookSavedPage : currentPage;
    allerA(Math.max(1, Math.min(pdfDoc.numPages, base + delta)));
  }

  function allerPage() {
    if (!pdfDoc) return;
    const n = parseInt(el.pageNum.value, 10) || 1;
    allerA(Math.max(1, Math.min(pdfDoc.numPages, n)));
  }

  async function allerA(n) {
    if (!pdfDoc) return;
    const etaitEnLecture = (etatLecture === 'playing');
    arreter();
    if (el.modeResume.checked) setModeResumeUI(false);

    currentPage = n;
    bookSavedPage = n;
    if (etaitEnLecture) {
      sessionForcerVoixLocale = !navigator.onLine;
      sessionId++;
      etatLecture = 'playing';
      majBoutonsEtat();
      activerMaintien();
      lirePage(currentPage, false, sessionId);
    } else {
      await preparerEtAfficherPage(currentPage, false);
    }
  }

  // =========================================================================
  // --- ÉVÉNEMENTS ---
  // =========================================================================
  el.btnOpenDrawer.onclick = () => ouvrirDrawer(true);
  el.btnCloseDrawer.onclick = () => ouvrirDrawer(false);
  el.drawerBackdrop.onclick = () => ouvrirDrawer(false);

  if (el.btnQuickChapter) el.btnQuickChapter.onclick = () => ouvrirChapterPopover(true);
  if (el.btnCloseChapterPopover) el.btnCloseChapterPopover.onclick = () => ouvrirChapterPopover(false);
  if (el.chapterBackdrop) el.chapterBackdrop.onclick = () => ouvrirChapterPopover(false);
  if (el.btnPrevChapterQuick) el.btnPrevChapterQuick.onclick = () => chapitreRelatif(-1);
  if (el.btnNextChapterQuick) el.btnNextChapterQuick.onclick = () => chapitreRelatif(1);

  el.btnChangePdf.onclick = () => {
    el.pdfInput.click();
    ouvrirDrawer(false);
  };

  el.dropZone.addEventListener('dragover', e => { e.preventDefault(); el.dropZone.classList.add('dragover'); });
  el.dropZone.addEventListener('dragleave', () => el.dropZone.classList.remove('dragover'));
  el.dropZone.addEventListener('drop', e => {
    e.preventDefault();
    el.dropZone.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) {
      chargerFichierPDF(file);
    }
  });

  el.pdfInput.addEventListener('change', e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) chargerFichierPDF(file);
  });

  el.btnFontMinus.onclick = () => changerTailleTexte(-1.5);
  el.btnFontPlus.onclick = () => changerTailleTexte(1.5);
  el.btnCopierResume.onclick = copierResume;
  el.btnRegenererResume.onclick = async () => {
    if (!pdfDoc) return;
    arreter();
    cachedSummary = null;
    await dbDelete('currentSummary');
    await lancerGenerationResume(false);
  };

  el.btnQuickResume.onclick = toggleResumeRapide;
  el.btnPrevPhrase.onclick = () => phraseRelative(-1);
  el.btnPlayPause.onclick = togglePlayPause;
  el.btnNextPhrase.onclick = () => phraseRelative(1);
  if (el.btnStop) el.btnStop.onclick = () => { arreter(); ouvrirDrawer(false); };
  el.btnQuickSleep.onclick = cyclerSleepTimer;

  el.btnPrevPage.onclick = () => changerPage(-1);
  el.btnNextPage.onclick = () => changerPage(1);
  el.btnGoPage.onclick = () => { allerPage(); ouvrirDrawer(false); };
  el.pageNum.addEventListener('keydown', e => {
    if (e.key === 'Enter') { allerPage(); ouvrirDrawer(false); }
  });
  el.listeChapitres.onchange = () => {
    const val = parseInt(el.listeChapitres.value, 10);
    if (val) { allerA(val); ouvrirDrawer(false); }
  };

  el.voix.onchange = e => {
    const val = e.target.value;
    sessionForcerVoixLocale = !navigator.onLine;
    localStorage.setItem('pdf_voice_uri', val);
    const chosen = synth.getVoices().find(v => getVoiceId(v) === val);
    if (chosen) localStorage.setItem('pdf_voice', chosen.name);
    if (etatLecture === 'playing') relancerPositionActuelleSiEnCours(true);
    else testerVoixSelectionnee();
  };
  if (el.btnTestVoice) {
    el.btnTestVoice.onclick = testerVoixSelectionnee;
  }

  el.vitesse.oninput = e => {
    majPresetsVitesse(e.target.value);
    localStorage.setItem('pdf_rate', e.target.value);
    relancerPositionActuelleSiEnCours(false);
  };
  document.querySelectorAll('.preset-btn').forEach(btn => {
    btn.onclick = () => setVitesse(parseFloat(btn.dataset.rate));
  });

  el.sleepSelect.onchange = () => {
    const mins = parseInt(el.sleepSelect.value, 10) || 0;
    demarrerSleepTimer(mins);
  };

  el.modeResume.onchange = async (e) => {
    if (!pdfDoc) { e.target.checked = false; return alert('Ouvre d’abord un livre PDF !'); }
    const etaitEnLecture = (etatLecture === 'playing');
    arreter();
    if (e.target.checked) await activerModeResume(etaitEnLecture);
    else await desactiverModeResume(etaitEnLecture);
  };

  el.modeIntelligent.onchange = async () => {
    if (!pdfDoc) return;
    cachedSummary = null;
    await dbDelete('currentSummary');
    const enCours = etatLecture === 'playing';
    arreter();
    if (el.modeResume.checked) await activerModeResume(enCours);
    else {
      await preparerEtAfficherPage(currentPage, false);
      if (enCours) demarrerLecture();
    }
  };

  el.garderEcran.onchange = async (e) => {
    if (e.target.checked && etatLecture === 'playing') await demanderWakeLock();
    else await libererWakeLock();
  };

  el.aiProvider.onchange = () => {
    localStorage.setItem('voxpdf_ai_provider', el.aiProvider.value);
    chargerCleProvider();
    cachedSummary = null;
  };
  el.aiLength.onchange = () => {
    localStorage.setItem('voxpdf_ai_length', el.aiLength.value);
    cachedSummary = null;
  };
  el.btnSaveIA.onclick = async () => {
    const prov = el.aiProvider.value;
    const key = nettoyerCle(el.aiKey.value);
    localStorage.setItem('voxpdf_ai_provider', prov);
    localStorage.setItem('voxpdf_ai_length', el.aiLength.value);
    geminiModelsCache.clear();
    if (key) {
      el.aiKey.value = key;
      localStorage.setItem(`voxpdf_key_${prov}`, key);
    }
    cachedSummary = null;
    await dbDelete('currentSummary');
    if (!pdfDoc) return;
    arreter();
    ouvrirDrawer(false);
    await activerModeResume(false);
  };

  if (el.btnFeedback) {
    el.btnFeedback.onclick = (e) => {
      if (!pdfDoc) return;
      e.preventDefault();
      const q = new URLSearchParams();
      q.set('book', pdfNom);
      q.set('page', el.modeResume.checked ? 'Mode Résumé' : `Page ${currentPage}`);
      location.href = 'suggestions.html?' + q.toString();
    };
  }

  document.addEventListener('keydown', e => {
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    if (!pdfDoc) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlayPause(); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); phraseRelative(1); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); phraseRelative(-1); }
  });

  // =========================================================================
  // --- INFO D'INSTALLATION À L'OUVERTURE (ANDROID / PC / IPHONE) ---
  // =========================================================================
  let deferredInstallPrompt = null;
  const estDejaInstalle =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

  function fermerBanniereInstall() {
    if (el.installBanner) el.installBanner.style.display = 'none';
    sessionStorage.setItem('voxpdf_install_dismissed', '1');
  }

  if (!estDejaInstalle) {
    if (isIOS) {
      if (el.panelInstall) el.panelInstall.style.display = 'flex';
      if (el.iosInstallHint) el.iosInstallHint.style.display = 'block';
    }

    if (!sessionStorage.getItem('voxpdf_install_dismissed') && el.installBanner) {
      if (isIOS) {
        el.installBannerText.textContent =
          'Sur iPhone / iPad : appuie sur Partager dans Safari puis sur « Sur l’écran d’accueil » pour installer l’application.';
        if (el.btnInstallBanner) el.btnInstallBanner.style.display = 'none';
        if (el.btnDismissInstall) el.btnDismissInstall.textContent = 'Compris';
      }
      el.installBanner.style.display = 'flex';
      renderLucide();
    }
  }

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (el.panelInstall) el.panelInstall.style.display = 'flex';
    if (el.btnInstallDrawer) el.btnInstallDrawer.style.display = 'inline-flex';
    if (el.btnInstallBanner) el.btnInstallBanner.style.display = 'inline-flex';
  });

  async function lancerInstallationPWA() {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        deferredInstallPrompt = null;
        fermerBanniereInstall();
        if (el.panelInstall) el.panelInstall.style.display = 'none';
      }
      return;
    }

    if (el.installBannerText) {
      el.installBannerText.textContent =
        'Ouvre le menu de ton navigateur (en haut à droite) et choisis « Installer l’application » ou « Ajouter à l’écran d’accueil ».';
    }
    if (el.btnInstallBanner) el.btnInstallBanner.style.display = 'none';
    if (el.btnDismissInstall) el.btnDismissInstall.textContent = 'Compris';
  }

  if (el.btnInstallBanner) el.btnInstallBanner.onclick = lancerInstallationPWA;
  if (el.btnInstallDrawer) el.btnInstallDrawer.onclick = lancerInstallationPWA;
  if (el.btnDismissInstall) el.btnDismissInstall.onclick = fermerBanniereInstall;
  if (el.btnCloseInstall) el.btnCloseInstall.onclick = fermerBanniereInstall;

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    fermerBanniereInstall();
    if (el.panelInstall) el.panelInstall.style.display = 'none';
    el.statusBar.textContent = 'VoxPDF installé sur ton appareil.';
  });

  restaurerLivreSauvegarde();
});
