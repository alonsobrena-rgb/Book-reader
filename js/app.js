/* =========================================================================
 * Lector de PDF en voz alta
 * -------------------------------------------------------------------------
 * - Renderiza PDFs con PDF.js (carga perezosa de páginas).
 * - Extrae el texto y lo agrupa en párrafos con su posición en pantalla.
 * - Lee en voz alta con la Web Speech API (voz femenina ES/EN, hasta 2.5x).
 * - La lectura empieza desde el párrafo visible en la parte superior del
 *   scroll, resaltando el párrafo que se está leyendo.
 * ========================================================================= */

(() => {
  'use strict';

  // ---- PDF.js worker (local, para funcionar sin internet) ----
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

  // ---- Elementos del DOM ----
  const fileInput   = document.getElementById('fileInput');
  const langSelect  = document.getElementById('langSelect');
  const voiceSelect = document.getElementById('voiceSelect');
  const rateSlider  = document.getElementById('rateSlider');
  const rateValue   = document.getElementById('rateValue');
  const playBtn     = document.getElementById('playBtn');
  const pauseBtn    = document.getElementById('pauseBtn');
  const stopBtn     = document.getElementById('stopBtn');
  const prevBtn     = document.getElementById('prevBtn');
  const nextBtn     = document.getElementById('nextBtn');
  const zoomInBtn   = document.getElementById('zoomInBtn');
  const zoomOutBtn  = document.getElementById('zoomOutBtn');
  const zoomFitBtn  = document.getElementById('zoomFitBtn');
  const menuBtn     = document.getElementById('menuBtn');
  const menuPanel   = document.getElementById('menuPanel');
  const searchToggle = document.getElementById('searchToggle');
  const searchPanel = document.getElementById('searchPanel');
  const searchInput = document.getElementById('searchInput');
  const searchCount = document.getElementById('searchCount');
  const searchResults = document.getElementById('searchResults');
  const searchClose = document.getElementById('searchClose');
  const fab         = document.getElementById('fab');
  const fabPrev     = document.getElementById('fabPrev');
  const fabNext     = document.getElementById('fabNext');
  const offlineToggle = document.getElementById('offlineToggle');
  const darkPdfToggle = document.getElementById('darkPdfToggle');
  const fullscreenToggle = document.getElementById('fullscreenToggle');
  const offlineVoiceSelect = document.getElementById('offlineVoiceSelect');
  const audioEl     = document.getElementById('ttsAudio');
  const libraryBtn  = document.getElementById('libraryBtn');
  const libOverlay  = document.getElementById('libOverlay');
  const libCloseBtn = document.getElementById('libCloseBtn');
  const libraryList = document.getElementById('libraryList');
  const libOverlayList = document.getElementById('libOverlayList');
  const viewer      = document.getElementById('viewer');
  const emptyState  = document.getElementById('emptyState');

  const synth = window.speechSynthesis;

  // Versión visible al pie del menú (igual que CACHE en sw.js).
  const APP_VERSION = '39';
  const appVersionEl = document.getElementById('appVersion');
  if (appVersionEl) appVersionEl.textContent = 'Versión ' + APP_VERSION;
  const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  // ---- Estado global ----
  const state = {
    pdfDoc: null,
    fitScale: 1,        // escala para ajustar la página al ancho del visor
    zoom: 1,            // multiplicador de zoom del usuario
    pageEls: [],        // contenedores .page por página
    pagesWrapper: null, // envoltorio de páginas (para pinch-zoom)
    paragraphs: [],     // lista plana de párrafos en orden de lectura
    highlightEl: null,  // único elemento de resaltado reutilizable
    currentIndex: -1,   // párrafo en lectura
    isReading: false,
    isPaused: false,
    voices: [],
    keepAliveTimer: null,
    watchdogTimer: null,
    currentUtterance: null, // referencia fuerte (evita que el GC corte la voz)
    advanceCurrent: null,   // avanza al siguiente fragmento (usado por watchdog)
    currentDocId: null,     // id del PDF abierto (para guardar la posición)
    currentDocName: '',     // nombre del PDF (para Media Session)
    engine: 'system',       // motor de voz: 'system' (Web Speech) | 'offline' (Piper)
    pageDims: [],           // dimensiones (escala 1) por página
    io: null,               // IntersectionObserver para render perezoso
    currentChunks: null,    // fragmentos del párrafo en curso (para reanudar)
    currentChunkIndex: 0,   // fragmento actual dentro del párrafo
  };

  // Escala efectiva de render = ajuste al ancho * zoom del usuario.
  function currentScale() {
    return state.fitScale * state.zoom;
  }

  /* ====================================================================
   * 1. VOCES
   * ==================================================================== */

  // Heurística para detectar voces femeninas por nombre (varía según SO/navegador).
  const FEMALE_HINTS = [
    'female', 'mujer', 'femenina',
    'monica', 'mónica', 'paulina', 'helena', 'laura', 'sabina', 'lucia', 'lucía',
    'elvira', 'sofia', 'sofía', 'esperanza', 'marisol', 'penelope', 'penélope',
    'samantha', 'victoria', 'karen', 'tessa', 'fiona', 'moira', 'serena',
    'zira', 'susan', 'catherine', 'amelie', 'amélie', 'google español',
    'google us english', 'google uk english female',
  ];

  function isLikelyFemale(voice) {
    const n = voice.name.toLowerCase();
    return FEMALE_HINTS.some((h) => n.includes(h));
  }

  function loadVoices() {
    state.voices = synth.getVoices() || [];
    populateVoiceSelect();
  }

  let voiceInfoEl = null;
  function showVoiceCount() {
    if (!voiceInfoEl) {
      voiceInfoEl = document.createElement('div');
      voiceInfoEl.className = 'field__label';
      voiceInfoEl.style.opacity = '0.8';
      voiceInfoEl.style.marginTop = '4px';
      voiceSelect.parentElement.appendChild(voiceInfoEl);
    }
    voiceInfoEl.textContent = `${state.voices.length} voces del sistema detectadas`;
  }

  function populateVoiceSelect() {
    const lang = langSelect.value; // 'es' | 'en'
    showVoiceCount();
    voiceSelect.innerHTML = '';

    if (!state.voices.length) {
      const opt = document.createElement('option');
      opt.textContent = 'No hay voces disponibles';
      opt.value = '';
      voiceSelect.appendChild(opt);
      return;
    }

    // Muestra TODAS las voces, pero ordena: idioma actual primero, luego
    // femeninas, luego por nombre. Así aparecen las 92, no solo 2.
    const all = state.voices.slice().sort((a, b) => {
      const la = a.lang.toLowerCase().startsWith(lang) ? 0 : 1;
      const lb = b.lang.toLowerCase().startsWith(lang) ? 0 : 1;
      if (la !== lb) return la - lb;
      const fa = isLikelyFemale(a) ? 0 : 1;
      const fb = isLikelyFemale(b) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return a.name.localeCompare(b.name);
    });

    all.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.name;
      const inLang = v.lang.toLowerCase().startsWith(lang);
      opt.textContent = `${inLang ? '★ ' : ''}${v.name} (${v.lang})${isLikelyFemale(v) ? ' ♀' : ''}`;
      voiceSelect.appendChild(opt);
    });

    // Selecciona la voz guardada si existe; si no, la primera del idioma actual.
    let savedVoice = null;
    try { savedVoice = localStorage.getItem('lector-pdf-voice-' + lang); } catch (e) {}
    voiceSelect.value = (savedVoice && all.some((v) => v.name === savedVoice))
      ? savedVoice
      : all[0].name;
  }

  function getSelectedVoice() {
    return state.voices.find((v) => v.name === voiceSelect.value) || null;
  }

  // Restaura el idioma guardado antes de poblar las voces.
  try {
    const savedLang = localStorage.getItem('lector-pdf-lang');
    if (savedLang === 'es' || savedLang === 'en') langSelect.value = savedLang;
  } catch (e) {}

  loadVoices();
  if (typeof synth.onvoiceschanged !== 'undefined') {
    synth.onvoiceschanged = loadVoices;
  }
  // Algunos navegadores exponen las voces con retraso: reintenta unos segundos.
  let voiceTries = 0;
  const voicePoll = setInterval(() => {
    loadVoices();
    if ((state.voices && state.voices.length > 1) || ++voiceTries > 12) {
      clearInterval(voicePoll);
    }
  }, 500);

  /* ====================================================================
   * 2. CARGA Y RENDER DEL PDF
   * ==================================================================== */

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) handleFile(file);
    fileInput.value = ''; // permite reabrir el mismo archivo
  });

  // Abre un archivo elegido por el usuario: lo guarda en la biblioteca y lo abre.
  async function handleFile(file) {
    const id = `${file.name}__${file.size}`;
    const meta = {
      id, name: file.name, size: file.size, blob: file,
      zoom: 1, scrollFraction: 0, savedAt: Date.now(),
    };
    // Si ya estaba guardado, conserva su posición y zoom previos.
    const existing = await dbGet(id).catch(() => null);
    if (existing) {
      meta.zoom = existing.zoom || 1;
      meta.scrollFraction = existing.scrollFraction || 0;
      meta.paraIndex = existing.paraIndex;
    }
    await dbPut(meta).catch((e) => console.warn('No se pudo guardar el PDF:', e));

    const buf = await file.arrayBuffer();
    await openDocument(buf, meta);
    refreshLibrary();
  }

  // Carga el documento en el visor y restaura zoom + posición de lectura.
  async function openDocument(buf, meta) {
    stopReading();
    showToast('Cargando PDF…');
    try {
      state.pdfDoc = await pdfjsLib.getDocument({ data: buf }).promise;
    } catch (err) {
      console.error(err);
      showToast('No se pudo abrir el PDF.');
      return;
    }

    state.currentDocId = meta.id || null;
    state.currentDocName = meta.name || 'Lectura';
    state.zoom = meta.zoom || 1;
    await computeFitScale();
    await buildAllParagraphs(); // extrae texto/geometría una sola vez
    layoutPages();              // crea las páginas al zoom actual

    // Restaura la posición donde se quedó la última vez. Se prioriza el
    // índice de párrafo (robusto frente a cambios de zoom/tamaño); si no,
    // se usa la proporción de scroll como respaldo.
    const restorePosition = () => {
      const idx = meta.paraIndex;
      if (Number.isInteger(idx) && idx >= 0 && idx < state.paragraphs.length) {
        const p = state.paragraphs[idx];
        const el = state.pageEls[p.pageNum];
        if (el) {
          viewer.scrollTop = Math.max(0, pageTop(el) + p.box.top * currentScale() - 12);
          return;
        }
      }
      const max = viewer.scrollHeight - viewer.clientHeight;
      viewer.scrollTop = Math.max(0, (meta.scrollFraction || 0) * max);
    };
    requestAnimationFrame(() => { restorePosition(); requestAnimationFrame(restorePosition); });

    if (meta.id) updateMeta(meta.id, { numPages: state.pdfDoc.numPages });
    updateControls();
    closeMenu();
    if (searchInput.value.trim()) runSearch(); // refresca resultados si había búsqueda
    hideToast();
    showToast(`PDF cargado: ${state.pdfDoc.numPages} páginas`, 1500);
  }

  // Calcula la escala para que la página ocupe el ancho disponible del visor.
  async function computeFitScale() {
    const page = await state.pdfDoc.getPage(1);
    const vp = page.getViewport({ scale: 1 });
    const avail = Math.max(280, viewer.clientWidth - 24); // margen para sombra
    state.fitScale = avail / vp.width;
  }

  // Extrae el texto y construye los párrafos UNA vez por documento.
  // La geometría se guarda en unidades de escala 1 (independiente del zoom),
  // así el zoom no necesita recalcular el texto ni interrumpir la lectura.
  async function buildAllParagraphs() {
    state.paragraphs = [];
    state.pageDims = [];
    for (let n = 1; n <= state.pdfDoc.numPages; n++) {
      const page = await state.pdfDoc.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      state.pageDims[n] = { w: vp1.width, h: vp1.height };
      const textContent = await page.getTextContent();
      buildParagraphs(textContent, vp1, n);
    }
  }

  // Crea/recrea los contenedores de página al zoom actual (operación rápida y
  // síncrona: no toca los párrafos ni la lectura en curso).
  function layoutPages() {
    if (state.io) state.io.disconnect();
    viewer.innerHTML = '';
    state.pageEls = [];

    state.pagesWrapper = document.createElement('div');
    state.pagesWrapper.className = 'pages-wrapper';
    viewer.appendChild(state.pagesWrapper);

    state.highlightEl = document.createElement('div');
    state.highlightEl.className = 'reading-highlight';
    state.pagesWrapper.appendChild(state.highlightEl);

    const s = currentScale();
    for (let n = 1; n <= state.pdfDoc.numPages; n++) {
      const dims = state.pageDims[n];
      const pageEl = document.createElement('div');
      pageEl.className = 'page';
      pageEl.style.width = `${dims.w * s}px`;
      pageEl.style.height = `${dims.h * s}px`;
      pageEl.dataset.pageNum = String(n);
      pageEl.dataset.rendered = 'false';

      const placeholder = document.createElement('div');
      placeholder.className = 'page__placeholder';
      placeholder.textContent = `Página ${n}`;
      pageEl.appendChild(placeholder);

      // Número de página en la esquina inferior derecha (n / total).
      const num = document.createElement('div');
      num.className = 'page__num';
      num.textContent = `${n} / ${state.pdfDoc.numPages}`;
      num.setAttribute('aria-label', `Página ${n} de ${state.pdfDoc.numPages}`);
      pageEl.appendChild(num);

      state.pagesWrapper.appendChild(pageEl);
      state.pageEls[n] = pageEl;
    }
    setupLazyRendering();
  }

  // Renderiza el canvas de una página solo cuando es visible.
  async function renderPageCanvas(pageEl) {
    if (pageEl.dataset.rendered !== 'false') return;
    pageEl.dataset.rendered = 'pending';

    const pageNum = Number(pageEl.dataset.pageNum);
    const page = await state.pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: currentScale() });

    // Renderiza a la densidad real de la pantalla para que no se vea borroso
    // en pantallas de alta resolución (móvil/retina). Se limita a 3x por memoria.
    const dpr = Math.min(window.devicePixelRatio || 1, 3);

    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    const ctx = canvas.getContext('2d');

    await page.render({
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
    }).promise;

    pageEl.querySelector('.page__placeholder')?.remove();
    pageEl.insertBefore(canvas, pageEl.firstChild);
    pageEl.dataset.rendered = 'true';
  }

  function setupLazyRendering() {
    state.io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) renderPageCanvas(entry.target);
        });
      },
      { root: viewer, rootMargin: '600px 0px' }
    );
    state.pageEls.forEach((el) => el && state.io.observe(el));
  }

  /* ====================================================================
   * 3. AGRUPACIÓN DE TEXTO EN PÁRRAFOS
   * ==================================================================== */

  // Limpia el texto para que la voz no lea las tildes como "acento agudo".
  // Muchos PDFs guardan el acento como carácter suelto (´) separado de la
  // vocal; aquí se vuelve a pegar (á) y se quitan marcas sobrantes.
  function cleanText(text) {
    // 1) Une los acentos ya bien colocados (á precompuesta o a+´ combinante).
    let t = text.normalize('NFC');
    // 2) Convierte acentos "sueltos" (con espacio) a marcas combinantes.
    t = t.replace(/´|ˊ/g, '́').replace(/¨/g, '̈').replace(/˜/g, '̃');
    // 3) Adjunta esas marcas sueltas a la letra vecina (aunque haya espacios).
    t = t.replace(/([A-Za-zÑñ])[ \t]*([̀-ͯ])/g, '$1$2');
    t = t.replace(/([̀-ͯ])[ \t]*([A-Za-zÑñ])/g, '$2$1');
    // 4) Une base + marca (a + ´ = á) y elimina marcas que queden sueltas.
    t = t.normalize('NFC').replace(/[̀-ͯ]/g, '');
    return t;
  }

  function buildParagraphs(textContent, viewport, pageNum) {
    // Convierte cada item en una caja con posición en coordenadas de viewport.
    const boxes = [];
    for (const item of textContent.items) {
      const str = item.str;
      if (!str || !str.trim()) continue;

      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const fontHeight = Math.hypot(tx[2], tx[3]) || item.height * viewport.scale;
      const width = item.width * viewport.scale;
      const left = tx[4];
      const baseline = tx[5];
      const top = baseline - fontHeight;

      boxes.push({
        str,
        left,
        top,
        width,
        height: fontHeight,
        baseline,
        right: left + width,
        bottom: baseline,
      });
    }

    if (boxes.length === 0) return;

    // Ordena por posición (de arriba a abajo, de izquierda a derecha).
    boxes.sort((a, b) => (a.baseline - b.baseline) || (a.left - b.left));

    // Agrupa en líneas (misma baseline aprox.).
    const lines = [];
    let current = null;
    for (const b of boxes) {
      const tol = b.height * 0.6;
      if (current && Math.abs(b.baseline - current.baseline) <= tol) {
        current.items.push(b);
        current.baseline = (current.baseline + b.baseline) / 2;
      } else {
        current = { baseline: b.baseline, items: [b] };
        lines.push(current);
      }
    }

    // Ordena cada línea por X y calcula su geometría/texto.
    const lineObjs = lines.map((ln) => {
      ln.items.sort((a, b) => a.left - b.left);
      const left = Math.min(...ln.items.map((i) => i.left));
      const right = Math.max(...ln.items.map((i) => i.right));
      const top = Math.min(...ln.items.map((i) => i.top));
      const bottom = Math.max(...ln.items.map((i) => i.bottom));

      // Une los fragmentos según la distancia real entre ellos: si el hueco es
      // pequeño, se pegan (evita leer letra por letra); si es de palabra, se
      // separa con un espacio.
      let text = '';
      let prev = null;
      for (const it of ln.items) {
        if (prev) {
          const gap = it.left - prev.right;
          const spaceW = Math.max(prev.height, it.height) * 0.2;
          const endsWithSpace = /\s$/.test(text);
          const startsWithSpace = /^\s/.test(it.str);
          if (gap > spaceW && !endsWithSpace && !startsWithSpace) text += ' ';
        }
        text += it.str;
        prev = it;
      }
      text = text.replace(/\s+/g, ' ').trim();

      const height = bottom - top;
      return { text, left, right, top, bottom, height };
    });

    // Estadísticas de la página para detectar límites de párrafo.
    const lefts = lineObjs.map((l) => l.left).sort((a, b) => a - b);
    const heights = lineObjs.map((l) => l.height).sort((a, b) => a - b);
    const bodyLeft = lefts[Math.floor(lefts.length / 2)];          // margen izq. típico
    const bodyRight = Math.max(...lineObjs.map((l) => l.right));    // borde derecho
    const medianH = heights[Math.floor(heights.length / 2)] || 12;
    const textWidth = Math.max(1, bodyRight - bodyLeft);
    const indentThreshold = medianH * 0.6;   // sangría de primera línea
    const shortThreshold = textWidth * 0.18; // línea final notablemente corta

    // Agrupa líneas en párrafos. Empieza párrafo nuevo si: hay un hueco
    // vertical, la línea está sangrada (inicio de párrafo) o la línea anterior
    // terminó corta (fin de párrafo).
    const paras = [];
    let para = null;
    for (let i = 0; i < lineObjs.length; i++) {
      const ln = lineObjs[i];
      if (!para) {
        para = newPara(ln);
        continue;
      }
      const prev = lineObjs[i - 1];
      const gap = ln.top - prev.bottom;
      const lineHeight = Math.max(ln.height, prev.height, 1);
      const bigGap = gap > lineHeight * 0.6;
      const indented = (ln.left - bodyLeft) > indentThreshold;
      const prevShort = (bodyRight - prev.right) > shortThreshold;

      if (bigGap || indented || prevShort) {
        paras.push(para);
        para = newPara(ln);
      } else {
        para.lines.push(ln.text);
        para.left = Math.min(para.left, ln.left);
        para.right = Math.max(para.right, ln.right);
        para.top = Math.min(para.top, ln.top);
        para.bottom = Math.max(para.bottom, ln.bottom);
      }
    }
    if (para) paras.push(para);

    // Guarda cada párrafo en la lista global de lectura.
    for (const p of paras) {
      const text = cleanText(p.lines.join(' ').replace(/\s+/g, ' ').trim());
      if (text.length < 2) continue;
      const pad = 4;
      // box en unidades de escala 1; al posicionar se multiplica por la escala.
      state.paragraphs.push({
        text,
        pageNum,
        box: {
          left: p.left - pad,
          top: p.top - pad,
          width: p.right - p.left + pad * 2,
          height: p.bottom - p.top + pad * 2,
        },
      });
    }

    function newPara(ln) {
      return {
        lines: [ln.text],
        left: ln.left, right: ln.right, top: ln.top, bottom: ln.bottom,
      };
    }
  }

  /* ====================================================================
   * 4. RESALTADO Y SCROLL
   * ==================================================================== */

  function highlightParagraph(index) {
    const p = state.paragraphs[index];
    if (!p) return;
    const el = state.pageEls[p.pageNum];
    if (!el) return;
    const s = currentScale();
    const hl = state.highlightEl;
    const x = el.offsetLeft + p.box.left * s;
    const y = el.offsetTop + p.box.top * s;
    hl.style.transform = `translate(${x}px, ${y}px)`;
    hl.style.width = `${p.box.width * s}px`;
    hl.style.height = `${p.box.height * s}px`;
    hl.classList.add('is-visible');
  }

  function clearHighlight() {
    state.highlightEl?.classList.remove('is-visible');
  }

  // Posición vertical de la página dentro del scroll del visor.
  function pageTop(pageEl) {
    const wrapTop = state.pagesWrapper ? state.pagesWrapper.offsetTop : 0;
    return wrapTop + pageEl.offsetTop;
  }

  // Posición absoluta (en el scroll) del borde superior de un párrafo.
  function paragraphTop(p) {
    const el = state.pageEls[p.pageNum];
    return el ? pageTop(el) + p.box.top * currentScale() : 0;
  }

  // ¿El párrafo está visible ahora mismo en la ventana del visor?
  function paragraphVisible(index) {
    const p = state.paragraphs[index];
    if (!p || !state.pageEls[p.pageNum]) return false;
    const top = paragraphTop(p);
    const bottom = top + p.box.height * currentScale();
    const vTop = viewer.scrollTop;
    const vBottom = vTop + viewer.clientHeight;
    return bottom > vTop + 4 && top < vBottom - 4;
  }

  function scrollParagraphIntoView(index) {
    const p = state.paragraphs[index];
    if (!p || !state.pageEls[p.pageNum]) return;
    const targetTop = paragraphTop(p);
    const margin = 90;
    const viewTop = viewer.scrollTop;
    const viewBottom = viewTop + viewer.clientHeight;
    // Solo desplaza si el párrafo no está cómodamente dentro de la vista.
    if (targetTop < viewTop + margin || targetTop > viewBottom - margin) {
      viewer.scrollTo({ top: targetTop - margin, behavior: 'smooth' });
    }
  }

  // Encuentra el primer párrafo visible en la parte superior del scroll.
  function findParagraphAtTop() {
    const threshold = viewer.scrollTop + 4;
    const s = currentScale();
    for (let i = 0; i < state.paragraphs.length; i++) {
      const p = state.paragraphs[i];
      const el = state.pageEls[p.pageNum];
      if (!el) continue;
      const bottom = pageTop(el) + (p.box.top + p.box.height) * s;
      if (bottom > threshold) return i;
    }
    return state.paragraphs.length > 0 ? 0 : -1;
  }

  /* ====================================================================
   * 5. LECTURA EN VOZ ALTA
   * ==================================================================== */

  // Divide un párrafo largo en fragmentos cortos (por frases) para evitar
  // el corte de utterances largas en algunos navegadores.
  function chunkText(text, maxLen = 140) {
    const sentences = text.match(/[^.!?¡¿…]+[.!?…]*/g) || [text];
    const chunks = [];
    let buf = '';
    for (const s of sentences) {
      const sentence = s.trim();
      if (!sentence) continue;
      if ((buf + ' ' + sentence).trim().length > maxLen && buf) {
        chunks.push(buf.trim());
        buf = sentence;
      } else {
        buf = (buf + ' ' + sentence).trim();
      }
    }
    if (buf) chunks.push(buf.trim());
    return chunks;
  }

  // Cuenta locuciones que "terminan" al instante (voz que no suena). Si pasa
  // varias veces seguidas, se detiene en vez de avanzar hasta el final del PDF.
  let instantEnds = 0;
  // Intentos de recuperación antes de rendirse (se reinicia al sonar bien).
  let speechRecoveries = 0;
  let useDefaultVoice = false; // tras fallar la voz elegida, usa la del sistema
  let lastSpeechError = '';

  function startReading() {
    if (!state.pdfDoc || state.paragraphs.length === 0) return;
    instantEnds = 0;
    speechRecoveries = 0;
    lastSpeechError = '';
    closeMenu(); // deja ver el PDF mientras lee
    if (isOffline()) setStatus(null); // limpia errores previos al reintentar
    if (state.isPaused) { resumeReading(); return; } // reanudar
    if (state.isReading) return;

    const startIndex = findParagraphAtTop();
    if (startIndex < 0) return;

    state.isReading = true;
    state.isPaused = false;
    acquireWakeLock();
    updateControls();

    if (isOffline()) {
      unlockAudio(); // habilita el reproductor dentro del gesto del usuario
      ensureOfflineVoice()
        .then(() => { if (state.isReading) speakParagraph(startIndex); })
        .catch((e) => {
          console.warn('Voz offline no disponible:', e);
          showToast('No se pudo cargar la voz offline.');
          stopReading();
        });
      return;
    }

    startMediaKeys(); // botón de pausa de audífonos / pantalla de bloqueo
    startKeepAlive();
    startWatchdog();
    speakParagraph(startIndex);
  }

  // La voz del sistema falló sin remedio: activa la voz offline (y lo
  // recuerda) y continúa la lectura desde el párrafo `index`.
  function switchToOfflineVoice(index, reason) {
    console.warn('Voz del sistema rota (' + reason + '): cambio a voz offline.');
    stopReading();
    state.engine = 'offline';
    offlineToggle.checked = true;
    try { localStorage.setItem('lector-pdf-engine', 'offline'); } catch (e) {}
    showToast('La voz del teléfono falló (' + reason + '). Sigo con la "Voz offline".', 6000);
    if (index < 0 || index >= state.paragraphs.length) return;
    state.isReading = true;
    state.isPaused = false;
    acquireWakeLock();
    updateControls();
    unlockAudio();
    ensureOfflineVoice()
      .then(() => { if (state.isReading && isOffline()) speakParagraph(index); })
      .catch((e) => {
        console.warn('Voz offline no disponible:', e);
        stopReading();
        setStatus('La voz del teléfono falló (' + reason + ') y la voz offline no cargó ' +
          '(necesita internet la primera vez). Revisa la conexión y toca ▶.', true);
      });
  }

  // Reanuda desde donde se quedó.
  function resumeReading() {
    state.isPaused = false;
    state.isReading = true;
    acquireWakeLock();
    updateControls();

    // Si el usuario se movió a otra parte del PDF, empieza desde lo que está
    // arriba en pantalla; si sigue en el mismo párrafo, reanuda donde quedó.
    const resumeInPlace = state.currentIndex >= 0 && paragraphVisible(state.currentIndex);

    if (!resumeInPlace) {
      const idx = findParagraphAtTop();
      if (idx < 0) { stopReading(); return; }
      offline.expectingEnd = false;
      if (isOffline()) unlockAudio();
      else { startMediaKeys(); startKeepAlive(); startWatchdog(); }
      speakParagraph(idx);
      return;
    }

    const idx = state.currentIndex;
    if (isOffline()) {
      unlockAudio();
      // Reanuda el audio actual donde quedó; si ya terminó, sigue el fragmento.
      if (audioEl.src && !audioEl.ended && audioEl.currentTime > 0) {
        audioEl.play().catch(() => offlinePlayUnit());
      } else {
        offlinePlayUnit();
      }
      return;
    }

    startMediaKeys();
    startKeepAlive();
    startWatchdog();
    const chunks = (state.currentChunks && state.currentChunks.length)
      ? state.currentChunks
      : chunkText(state.paragraphs[idx].text);
    highlightParagraph(idx);
    scrollParagraphIntoView(idx);
    speakChunks(chunks, state.currentChunkIndex || 0, idx);
  }

  function speakParagraph(index) {
    if (!state.isReading || index >= state.paragraphs.length) {
      stopReading();
      return;
    }
    state.currentIndex = index;
    highlightParagraph(index);
    scrollParagraphIntoView(index);

    const chunks = chunkText(state.paragraphs[index].text);
    state.currentChunks = chunks;
    state.currentChunkIndex = 0;

    if (isOffline()) offlinePlayUnit();
    else { setMediaSession(); speakChunks(chunks, 0, index); }
  }

  function speakChunks(chunks, ci, pIndex) {
    if (!state.isReading || state.isPaused) return;

    if (ci >= chunks.length) {
      speakParagraph(pIndex + 1); // Siguiente párrafo
      return;
    }

    state.currentChunks = chunks;
    state.currentChunkIndex = ci; // recuerda el punto para reanudar

    const utter = new SpeechSynthesisUtterance(chunks[ci]);
    const voice = useDefaultVoice ? null : getSelectedVoice();
    if (voice) utter.voice = voice;
    utter.lang = voice ? voice.lang : (langSelect.value === 'es' ? 'es-ES' : 'en-US');
    utter.rate = parseFloat(rateSlider.value);
    utter.pitch = 1;

    // Mantener una referencia fuerte evita que el recolector de basura del
    // navegador corte la locución a las pocas palabras (bug conocido).
    state.currentUtterance = utter;

    // Avanza al siguiente fragmento una sola vez (onend, onerror o watchdog).
    let advanced = false;
    let speakTime = 0;
    const advance = (failed) => {
      if (advanced) return;
      advanced = true;
      state.advanceCurrent = null;

      // Cortacircuitos: si la locución "terminó" casi al instante (o falló),
      // la voz no está sonando. Las frases muy cortas (p. ej. "1." en una
      // lista) se leen rápido de verdad: no cuentan como fallo.
      const elapsed = Date.now() - speakTime;
      const letters = ((utter.text || "").match(/[\p{L}\p{N}]/gu) || []).length;
      const tooShort = letters < 15;
      if (failed || (elapsed < 250 && !tooShort)) {
        instantEnds++;
        if (!failed) lastSpeechError = 'termina al instante';
      } else if (!tooShort || elapsed >= 250) {
        instantEnds = 0;
        speechRecoveries = 0; // la voz suena bien
      }
      if (instantEnds >= 3 && speechRecoveries < 2) {
        // Antes de rendirse, intenta recuperar la voz:
        //  1º apaga el audio de fondo (audífonos) y reinicia la voz;
        //  2º además lee con la voz por defecto del sistema.
        instantEnds = 0;
        speechRecoveries++;
        if (mediaKeysActive()) disableMediaKeys();
        if (speechRecoveries >= 2) useDefaultVoice = true;
        console.warn('Voz del sistema fallando; recuperación', speechRecoveries, lastSpeechError);
        try { synth.cancel(); } catch (e) {}
        if (state.isReading) setTimeout(() => {
          if (state.isReading && !state.isPaused) speakChunks(chunks, ci, pIndex);
        }, 1000);
        return;
      }
      if (instantEnds >= 3) {
        instantEnds = 0;
        // La voz del teléfono no funciona: en vez de detenerse, sigue
        // leyendo desde este mismo párrafo con la voz offline.
        switchToOfflineVoice(pIndex, lastSpeechError || 'sin detalle');
        return;
      }

      if (state.isReading) speakChunks(chunks, ci + 1, pIndex);
    };
    state.advanceCurrent = () => advance(false);

    utter.onend = () => advance(false);
    utter.onerror = (e) => {
      if (e.error === 'interrupted' || e.error === 'canceled') return;
      console.warn('Error de síntesis:', e.error);
      lastSpeechError = e.error || 'error';
      advance(true);
    };

    speakTime = Date.now();
    synth.speak(utter);
  }

  function pauseReading() {
    if (state.isReading && !state.isPaused) {
      state.isPaused = true;
      releaseWakeLock();
      if (isOffline()) {
        offline.expectingEnd = false;
        try { audioEl.pause(); } catch (e) {}
        setMediaPlaybackState('paused');
      } else if (synth.speaking || synth.pending) {
        // Corta la locución; al reanudar se relee desde el fragmento guardado
        // (más fiable que synth.pause()/resume(), roto en móvil).
        synth.cancel();
      }
      if (!isOffline()) pauseMediaKeys();
      updateControls();
    }
  }

  // Salta al párrafo anterior/siguiente mientras se lee (delta = -1 o +1).
  function skipParagraph(delta) {
    if (!state.isReading || state.paragraphs.length === 0) return;
    const base = state.currentIndex >= 0 ? state.currentIndex : 0;
    const idx = clamp(base + delta, 0, state.paragraphs.length - 1);
    state.isPaused = false;
    if (isOffline()) {
      try { audioEl.pause(); } catch (e) {}
      clearOfflineCache();
    } else {
      synth.cancel();          // corta la locución actual (se ignora "canceled")
      startMediaKeys();        // si estaba en pausa, vuelve a "reproduciendo"
    }
    speakParagraph(idx);       // empieza a leer desde el nuevo párrafo
    updateControls();
  }

  function stopReading() {
    state.isReading = false;
    state.isPaused = false;
    instantEnds = 0;
    state.currentIndex = -1;
    state.advanceCurrent = null;
    state.currentUtterance = null;
    state.currentChunks = null;
    state.currentChunkIndex = 0;
    releaseWakeLock();
    stopKeepAlive();
    stopWatchdog();
    if (synth.speaking || synth.pending) synth.cancel();
    offline.expectingEnd = false;
    try { audioEl.pause(); } catch (e) {}
    clearOfflineCache();
    stopMediaKeys();
    setMediaPlaybackState('none');
    // Conserva el estado si es un error (para poder leerlo); si no, lo oculta.
    if (statusEl && !statusEl.classList.contains('tts-status--error')) setStatus(null);
    clearHighlight();
    updateControls();
  }

  // Wake Lock: mantiene la pantalla encendida mientras lee, para que la
  // lectura no se detenga al apagarse la pantalla (los navegadores móviles
  // detienen la síntesis de voz cuando la pantalla se bloquea).
  let wakeLock = null;
  async function acquireWakeLock() {
    try {
      if ('wakeLock' in navigator && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch (e) { /* no soportado o denegado */ }
  }
  function releaseWakeLock() {
    try { if (wakeLock) wakeLock.release(); } catch (e) {}
    wakeLock = null;
  }

  // En escritorio, Chrome detiene la síntesis tras ~15s; este "keep alive"
  // la mantiene activa. En móvil pause()/resume() es inestable, así que se
  // omite (los fragmentos cortos + el watchdog cubren ese caso).
  function startKeepAlive() {
    stopKeepAlive();
    if (IS_MOBILE) return;
    state.keepAliveTimer = setInterval(() => {
      if (state.isReading && !state.isPaused && synth.speaking) {
        synth.pause();
        synth.resume();
      }
    }, 10000);
  }
  function stopKeepAlive() {
    if (state.keepAliveTimer) {
      clearInterval(state.keepAliveTimer);
      state.keepAliveTimer = null;
    }
  }

  // Watchdog: si la síntesis se queda en silencio mientras "leemos" (por un
  // corte del navegador o un onend que no se dispara), reanuda el avance.
  function startWatchdog() {
    stopWatchdog();
    let idleTicks = 0;
    state.watchdogTimer = setInterval(() => {
      if (!state.isReading || state.isPaused) { idleTicks = 0; return; }
      // En segundo plano la voz se suspende: NO avanzar (si no, recorrería
      // todos los párrafos hasta el final y perdería la posición).
      if (document.hidden) { idleTicks = 0; return; }
      if (synth.speaking || synth.pending) { idleTicks = 0; return; }
      idleTicks++;
      // ~1.4s de silencio inesperado => reactiva el avance.
      if (idleTicks >= 2) {
        idleTicks = 0;
        if (state.advanceCurrent) state.advanceCurrent();
      }
    }, 700);
  }
  function stopWatchdog() {
    if (state.watchdogTimer) {
      clearInterval(state.watchdogTimer);
      state.watchdogTimer = null;
    }
  }

  /* ====================================================================
   * 5b. MOTOR DE VOZ OFFLINE (Piper / VITS por WASM)
   *  - Genera audio real en el dispositivo y lo reproduce con <audio>, lo que
   *    permite que suene con la pantalla bloqueada / en segundo plano y muestre
   *    controles en la pantalla de bloqueo (Media Session API).
   * ==================================================================== */

  // Catálogo de voces offline (modelos Piper de rhasspy/piper-voices).
  // Solo voces incluidas en el catálogo de @diffusionstudio/vits-web: con
  // otra, la librería pide "undefined.json" y falla con "Entry not found"
  // (pasó con es_AR-daniela-high). Comprobar con tools/check-offline-voices.mjs.
  const OFFLINE_VOICE_OPTIONS = {
    es: [
      { id: 'es_ES-sharvard-medium', label: 'Sharvard ♀ · España' },
      { id: 'es_MX-claude-high', label: 'Claude ♀ · México (alta)' },
      { id: 'es_ES-davefx-medium', label: 'Davefx ♂ · España' },
      { id: 'es_MX-ald-medium', label: 'Ald ♂ · México' },
    ],
    en: [
      { id: 'en_US-hfc_female-medium', label: 'HFC ♀ · US' },
      { id: 'en_US-amy-medium', label: 'Amy ♀ · US' },
      { id: 'en_GB-jenny_dioco-medium', label: 'Jenny ♀ · UK' },
      { id: 'en_US-ryan-high', label: 'Ryan ♂ · US (alta)' },
      { id: 'en_US-hfc_male-medium', label: 'HFC ♂ · US' },
    ],
  };
  // Voz por defecto por idioma (la primera de cada lista).
  const OFFLINE_VOICES = {
    es: OFFLINE_VOICE_OPTIONS.es[0].id,
    en: OFFLINE_VOICE_OPTIONS.en[0].id,
  };
  // WAV silencioso válido para "desbloquear" el reproductor dentro de un gesto
  // (necesario para que luego se pueda reproducir tras la descarga/generación).
  function makeSilentWavUrl() {
    const sampleRate = 8000, samples = 800; // ~0.1s de silencio
    const dataSize = samples * 2;
    const buf = new ArrayBuffer(44 + dataSize);
    const dv = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + dataSize, true); w(8, 'WAVE');
    w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true);
    dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    w(36, 'data'); dv.setUint32(40, dataSize, true);
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }
  let silentUrl = null;

  const offline = { module: null, loading: null, cache: new Map(), expectingEnd: false };
  const PREFETCH_AHEAD = 3; // nº de frases pre-generadas (colchón para bloqueado)

  function isOffline() { return state.engine === 'offline'; }
  function offlineVoiceId() {
    return offlineVoiceSelect.value || OFFLINE_VOICES[langSelect.value] || OFFLINE_VOICES.es;
  }

  // Rellena el selector de voces offline según el idioma y restaura la guardada.
  function populateOfflineVoices() {
    const lang = langSelect.value;
    const opts = OFFLINE_VOICE_OPTIONS[lang] || OFFLINE_VOICE_OPTIONS.es;
    offlineVoiceSelect.innerHTML = '';
    opts.forEach((o) => {
      const el = document.createElement('option');
      el.value = o.id;
      el.textContent = o.label;
      offlineVoiceSelect.appendChild(el);
    });
    let saved = null;
    try { saved = localStorage.getItem('lector-pdf-ovoice-' + lang); } catch (e) {}
    offlineVoiceSelect.value = (saved && opts.some((o) => o.id === saved)) ? saved : opts[0].id;
  }

  offlineVoiceSelect.addEventListener('change', () => {
    try { localStorage.setItem('lector-pdf-ovoice-' + langSelect.value, offlineVoiceSelect.value); } catch (e) {}
    clearOfflineCache(); // la voz cambió: invalida lo pre-generado
    // Si está leyendo con voz offline, reinicia el párrafo actual con la nueva voz.
    if (isOffline() && state.isReading && state.currentIndex >= 0) {
      offline.expectingEnd = false;
      try { audioEl.pause(); } catch (e) {}
      state.isPaused = false;
      ensureOfflineVoice()
        .then(() => { if (state.isReading) speakParagraph(state.currentIndex); })
        .catch(() => {});
    }
  });

  // Indicador de estado visible (para ver en qué paso va o qué falla).
  let statusEl = null;
  function setStatus(msg, isError) {
    if (!statusEl) {
      statusEl = document.createElement('div');
      statusEl.className = 'tts-status';
      document.body.appendChild(statusEl);
    }
    if (!msg) { statusEl.style.display = 'none'; return; }
    statusEl.textContent = msg;
    statusEl.classList.toggle('tts-status--error', !!isError);
    statusEl.style.display = 'block';
  }

  // Carga perezosa de la librería de TTS por WASM.
  function loadTtsModule() {
    if (offline.module) return Promise.resolve(offline.module);
    if (!offline.loading) {
      setStatus('Cargando motor de voz…');
      offline.loading = import('https://esm.sh/@diffusionstudio/vits-web')
        .then((m) => {
          if (typeof m.predict !== 'function') {
            throw new Error('El motor de voz no expone predict().');
          }
          offline.module = m;
          return m;
        })
        .catch((e) => {
          offline.loading = null; // permite reintentar
          setStatus('No se pudo cargar el motor de voz: ' + (e && e.message || e), true);
          throw e;
        });
    }
    return offline.loading;
  }

  // Asegura que el modelo de voz del idioma esté descargado (con progreso).
  async function ensureOfflineVoice() {
    const m = await loadTtsModule();
    const voiceId = offlineVoiceId();
    let stored = [];
    try { stored = (await m.stored()) || []; } catch (e) {}
    if (!stored.includes(voiceId)) {
      setStatus('Descargando voz… 0%');
      await m.download(voiceId, (p) => {
        const pct = p && p.total ? Math.round((p.loaded * 100) / p.total) : 0;
        setStatus(`Descargando voz… ${pct}%`);
      });
    }
    setStatus('Voz lista, generando…');
  }

  // Genera el audio de un texto y devuelve una URL de objeto reproducible.
  async function synthOffline(text) {
    const m = await loadTtsModule();
    const wav = await m.predict({ text, voiceId: offlineVoiceId() });
    return URL.createObjectURL(wav);
  }

  // Espera un resultado mostrando el tiempo transcurrido; si tarda más de
  // GEN_TIMEOUT, corta con error (para que no se quede colgado "eternamente").
  const GEN_TIMEOUT = 60000;
  function awaitWithProgress(promise) {
    let secs = 0;
    let done = false;
    setStatus('Generando audio… (0s)');
    const timer = setInterval(() => {
      secs++;
      if (!done) setStatus(`Generando audio… (${secs}s)`);
    }, 1000);
    const timeout = new Promise((_, rej) =>
      setTimeout(() => rej(new Error('la generación tardó demasiado')), GEN_TIMEOUT));
    return Promise.race([promise, timeout]).finally(() => { done = true; clearInterval(timer); });
  }

  // Habilita el elemento <audio> dentro del gesto del usuario (autoplay).
  function unlockAudio() {
    try {
      if (!silentUrl) silentUrl = makeSilentWavUrl();
      offline.expectingEnd = false; // este audio silencioso no debe avanzar
      audioEl.muted = false;
      audioEl.volume = 1;
      audioEl.src = silentUrl;
      const p = audioEl.play();
      if (p && p.then) p.then(() => { audioEl.pause(); }).catch(() => {});
    } catch (e) {}
  }

  // Reproduce el fragmento actual (state.currentChunkIndex del párrafo actual).
  async function offlinePlayUnit() {
    if (!state.isReading || state.isPaused || !isOffline()) return;
    const chunks = state.currentChunks || [];
    const ci = state.currentChunkIndex;
    if (ci >= chunks.length) { speakParagraph(state.currentIndex + 1); return; }

    const text = chunks[ci];
    let url;
    try {
      let gen;
      if (offline.cache.has(text)) {
        gen = offline.cache.get(text);
      } else {
        gen = synthOffline(text);
        offline.cache.set(text, gen.catch(() => null));
      }
      // Muestra el tiempo transcurrido y corta si tarda demasiado (no cuelga).
      url = await awaitWithProgress(gen);
    } catch (e) {
      console.warn('Fallo al generar voz offline:', e);
      const slow = e && /tardó demasiado/.test(e.message || '');
      setStatus(slow
        ? 'La voz offline va muy lenta en este teléfono. Prueba la voz del sistema (desactiva "Voz offline").'
        : 'No se pudo generar la voz: ' + (e && e.message || e), true);
      stopReading();
      return;
    }
    if (!url) { setStatus('La voz no devolvió audio.', true); stopReading(); return; }
    if (!state.isReading || state.isPaused || !isOffline()) return;

    setMediaSession();
    audioEl.src = url;
    audioEl.playbackRate = clamp(parseFloat(rateSlider.value), 0.5, 2.5);

    try {
      offline.expectingEnd = true; // este sí es audio real: al terminar, avanza
      await audioEl.play();
      setMediaPlaybackState('playing');
      setStatus('🔊 Leyendo (voz offline)');
      prefetchAhead(PREFETCH_AHEAD); // pre-genera varias frases (colchón)
    } catch (err) {
      // Autoplay bloqueado: deja en pausa para que el siguiente toque reanude.
      console.warn('play() falló:', err);
      state.isPaused = true;
      releaseWakeLock();
      updateControls();
      setStatus('Bloqueo de reproducción (' + (err && err.name) + '). Toca ▶ otra vez.', true);
    }
  }

  // Devuelve los textos de las próximas k unidades (frases) desde la posición.
  function upcomingUnitTexts(k) {
    const texts = [];
    const chunks = state.currentChunks || [];
    let ci = state.currentChunkIndex + 1;
    while (ci < chunks.length && texts.length < k) { texts.push(chunks[ci]); ci++; }
    let p = state.currentIndex + 1;
    while (texts.length < k && p < state.paragraphs.length) {
      const c = chunkText(state.paragraphs[p].text);
      for (const t of c) { if (texts.length < k) texts.push(t); }
      p++;
    }
    return texts;
  }

  // Pre-genera (y cachea) las próximas k frases y libera las que ya no sirven.
  function prefetchAhead(k) {
    const texts = upcomingUnitTexts(k);
    for (const t of texts) {
      if (!offline.cache.has(t)) offline.cache.set(t, synthOffline(t).catch(() => null));
    }
    // Conserva la actual + las próximas; revoca y descarta el resto.
    const keep = new Set(texts);
    const cur = (state.currentChunks || [])[state.currentChunkIndex];
    if (cur) keep.add(cur);
    for (const key of Array.from(offline.cache.keys())) {
      if (!keep.has(key)) {
        const p = offline.cache.get(key);
        offline.cache.delete(key);
        Promise.resolve(p).then((u) => { if (u) { try { URL.revokeObjectURL(u); } catch (e) {} } });
      }
    }
  }

  // Libera todo el audio pre-generado (al parar, saltar o cambiar de voz).
  function clearOfflineCache() {
    for (const p of offline.cache.values()) {
      Promise.resolve(p).then((u) => { if (u) { try { URL.revokeObjectURL(u); } catch (e) {} } });
    }
    offline.cache.clear();
  }

  // Al terminar un fragmento de audio, avanza al siguiente.
  audioEl.addEventListener('ended', () => {
    // Solo avanza si era audio real (no el silencioso de desbloqueo). Esto
    // evita que al activar la lectura se salte hasta el final del PDF.
    if (!offline.expectingEnd) return;
    offline.expectingEnd = false;
    if (!state.isReading || state.isPaused || !isOffline() || !state.currentChunks) return;
    state.currentChunkIndex++;
    offlinePlayUnit();
  });
  audioEl.addEventListener('error', () => {
    if (!isOffline() || !state.isReading) return;
    const err = audioEl.error;
    console.warn('Error de audio:', err);
    setStatus('Error al reproducir el audio' + (err ? ` (código ${err.code})` : ''), true);
  });

  // Controles en la pantalla de bloqueo (play/pausa/saltar párrafo).
  function setMediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      const ms = navigator.mediaSession;
      const para = state.paragraphs[state.currentIndex];
      ms.metadata = new MediaMetadata({
        title: (para ? para.text.slice(0, 60) : 'Lectura'),
        artist: state.currentDocName || 'Lector de PDF',
        album: 'Lector de PDF',
      });
      ms.setActionHandler('play', () => startReading());
      ms.setActionHandler('pause', () => {
        // Algunos audífonos envían "pausa" como alternar: si ya está en
        // pausa, reanuda.
        if (state.isReading && !state.isPaused) pauseReading();
        else startReading();
      });
      ms.setActionHandler('nexttrack', () => skipParagraph(1));
      ms.setActionHandler('previoustrack', () => skipParagraph(-1));
      ms.setActionHandler('stop', () => stopReading());
    } catch (e) {}
  }

  function setMediaPlaybackState(s) {
    try { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = s; } catch (e) {}
  }

  /* ---- Botón de pausa de los audífonos con la voz del sistema ----
   * La síntesis de voz del navegador (Web Speech) no es "audio" para el
   * sistema, así que los botones de los audífonos (Bluetooth o con cable) y
   * de la pantalla de bloqueo no le llegan. Para recibirlos se reproduce en
   * bucle un audio totalmente silencioso mientras se lee: así la página
   * tiene una sesión multimedia activa y el sistema envía play/pausa/siguiente
   * a los manejadores de Media Session (los mismos que usa la voz offline).
   */
  const mediaKeyEl = new Audio();
  mediaKeyEl.loop = true;
  mediaKeyEl.preload = 'auto';
  mediaKeyEl.setAttribute('playsinline', '');
  let mediaKeyUrl = null;
  // Si el audio de fondo resulta incompatible con la voz de este teléfono, se
  // desactiva (y se recuerda) para que la lectura funcione igual.
  let mediaKeysOff = false;
  try { mediaKeysOff = localStorage.getItem('lector-pdf-mediakeys-off') === '1'; } catch (e) {}

  // WAV de ~10s de silencio absoluto (todas las muestras en cero). Chrome
  // solo muestra controles multimedia para audio de 5s o más. Debe ser
  // silencio total: cualquier "ruido" mínimo se oye como un pitido agudo.
  function makeMediaKeyWavUrl() {
    const sampleRate = 8000, samples = sampleRate * 10;
    const dataSize = samples * 2;                 // PCM 16 bits mono
    const buf = new ArrayBuffer(44 + dataSize);   // datos ya en cero = silencio
    const dv = new DataView(buf);
    const w = (o, str) => { for (let i = 0; i < str.length; i++) dv.setUint8(o + i, str.charCodeAt(i)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + dataSize, true); w(8, 'WAVE');
    w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true);
    dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    w(36, 'data'); dv.setUint32(40, dataSize, true);
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }

  function startMediaKeys() {
    if (isOffline()) return; // la voz offline ya usa su propio <audio>
    if (mediaKeysOff) { setMediaSession(); setMediaPlaybackState('playing'); return; }
    try {
      if (!mediaKeyUrl) mediaKeyUrl = makeMediaKeyWavUrl();
      if (mediaKeyEl.src !== mediaKeyUrl) mediaKeyEl.src = mediaKeyUrl;
      mediaKeyEl.muted = false; // si está silenciado el sistema no le da controles
      mediaKeyEl.volume = 1;
      const p = mediaKeyEl.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) {}
    setMediaSession();
    setMediaPlaybackState('playing');
  }

  function pauseMediaKeys() {
    try { mediaKeyEl.pause(); } catch (e) {}
    setMediaPlaybackState('paused'); // el siguiente botón será "reanudar"
  }

  function stopMediaKeys() {
    try { mediaKeyEl.pause(); } catch (e) {}
  }

  // ¿Se usó el audio de fondo? (sospechoso si la voz empieza a fallar). No
  // se mira si está "en pausa": el sistema puede pausarlo al tomar el audio.
  function mediaKeysActive() {
    return !mediaKeysOff && !!mediaKeyEl.src;
  }

  // Desactiva el audio de fondo para siempre en este teléfono.
  function disableMediaKeys() {
    mediaKeysOff = true;
    try { localStorage.setItem('lector-pdf-mediakeys-off', '1'); } catch (e) {}
    stopMediaKeys();
  }

  // Nota: si el sistema pausa por su cuenta el audio silencioso (p. ej. la
  // voz del teléfono toma el audio), NO se reanuda a la fuerza: pelear por el
  // audio con la voz la corta y aparece "La voz del navegador no está leyendo".


  // Interruptor de motor de voz.
  // Modo oscuro del PDF: oscurece las hojas (invierte el lienzo).
  function applyDarkPdf(on) {
    document.body.classList.toggle('pdf-dark', !!on);
    try { localStorage.setItem('lector-pdf-dark', on ? '1' : '0'); } catch (e) {}
  }
  darkPdfToggle.addEventListener('change', () => applyDarkPdf(darkPdfToggle.checked));

  /* ---- Pantalla completa: oculta la barra de Android (los 3 botones) y la
   * de estado. Deslizando desde abajo vuelven a salir un momento.
   * - App instalada: el manifiesto ya la abre en pantalla completa.
   * - Navegador: se usa la Fullscreen API, que exige un toque del usuario;
   *   si está activada, se entra con el primer toque en la app. */
  const fsSupported = !!(document.documentElement.requestFullscreen ||
    document.documentElement.webkitRequestFullscreen);
  let fsWanted = false;
  try { fsWanted = localStorage.getItem('lector-pdf-fullscreen') === '1'; } catch (e) {}

  function isFullscreenNow() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement) ||
      (window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches);
  }
  function enterFullscreen() {
    if (!fsSupported || document.fullscreenElement || document.webkitFullscreenElement) return;
    const el = document.documentElement;
    try {
      const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' })
        : el.webkitRequestFullscreen();
      if (p && p.catch) p.catch(() => {});
    } catch (e) {}
  }
  function exitFullscreen() {
    if (!(document.fullscreenElement || document.webkitFullscreenElement)) return;
    try {
      const p = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      if (p && p.catch) p.catch(() => {});
    } catch (e) {}
  }
  function setFullscreenWanted(on) {
    fsWanted = on;
    try { localStorage.setItem('lector-pdf-fullscreen', on ? '1' : '0'); } catch (e) {}
    if (on) enterFullscreen(); else exitFullscreen();
  }
  fullscreenToggle.checked = fsWanted || isFullscreenNow();
  if (!fsSupported) fullscreenToggle.closest('.menu-row').hidden = true;
  fullscreenToggle.addEventListener('change', () => setFullscreenWanted(fullscreenToggle.checked));
  // Si está activada, vuelve a pantalla completa con el siguiente toque
  // (al abrir la app o tras salir con el gesto de "atrás").
  document.addEventListener('pointerup', (e) => {
    if (fsWanted && !isFullscreenNow() && e.target !== fullscreenToggle) enterFullscreen();
  });

  offlineToggle.addEventListener('change', () => {
    state.engine = offlineToggle.checked ? 'offline' : 'system';
    try { localStorage.setItem('lector-pdf-engine', state.engine); } catch (e) {}
    if (state.isReading) stopReading(); // cambia de motor: reinicia con Leer
    if (offlineToggle.checked) {
      loadTtsModule().catch(() => {}); // el estado mostrará el error si lo hay
    } else {
      setStatus(null);
    }
  });

  /* ====================================================================
   * 6. CONTROLES DE LA INTERFAZ
   * ==================================================================== */

  function updateControls() {
    const hasDoc = !!state.pdfDoc && state.paragraphs.length > 0;
    playBtn.disabled = !hasDoc || (state.isReading && !state.isPaused);
    pauseBtn.disabled = !state.isReading || state.isPaused;
    stopBtn.disabled = !state.isReading;
    playBtn.textContent = state.isPaused ? '▶ Reanudar' : '▶ Leer';

    // Las flechas funcionan mientras se lee (incluido en pausa).
    prevBtn.disabled = !state.isReading;
    nextBtn.disabled = !state.isReading;

    const hasPdf = !!state.pdfDoc;
    zoomInBtn.disabled = !hasPdf || state.zoom >= 3;
    zoomOutBtn.disabled = !hasPdf || state.zoom <= 0.5;
    zoomFitBtn.disabled = !hasPdf;

    // Botones flotantes: play/pausa siempre que haya documento; las flechas
    // solo mientras se lee (igual que en el menú).
    const playing = state.isReading && !state.isPaused;
    fab.hidden = !hasDoc;
    fab.textContent = playing ? '⏸' : '▶';
    fab.classList.toggle('is-playing', playing);
    fabPrev.hidden = !state.isReading;
    fabNext.hidden = !state.isReading;
  }

  // Vuelve a maquetar las páginas (zoom o cambio de tamaño). NO interrumpe la
  // lectura: solo recalcula tamaños y reposiciona el resaltado.
  let relayoutPending = false;
  async function relayout(recomputeFit) {
    if (!state.pdfDoc || relayoutPending) return;
    relayoutPending = true;

    const reading = state.isReading;
    const keepIndex = state.currentIndex;
    const topPage = currentTopPage();

    if (recomputeFit) await computeFitScale();
    layoutPages(); // síncrono: no toca párrafos ni lectura

    // Reposiciona la vista: si está leyendo, sigue el párrafo actual.
    if (reading && keepIndex >= 0 && state.paragraphs[keepIndex]) {
      highlightParagraph(keepIndex);
      const top = paragraphTop(state.paragraphs[keepIndex]);
      viewer.scrollTo({ top: Math.max(0, top - 90) });
    } else {
      const el = state.pageEls[topPage];
      if (el) viewer.scrollTo({ top: pageTop(el) });
    }
    updateControls();
    relayoutPending = false;
  }

  function currentTopPage() {
    const st = viewer.scrollTop;
    for (let n = 1; n < state.pageEls.length; n++) {
      const el = state.pageEls[n];
      if (!el) continue;
      if (pageTop(el) + el.offsetHeight > st) return n;
    }
    return 1;
  }

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  async function setZoom(z) {
    state.zoom = clamp(Math.round(z * 100) / 100, 0.5, 3);
    await relayout(false);
    savePosition();
  }

  zoomInBtn.addEventListener('click', () => setZoom(state.zoom + 0.2));
  zoomOutBtn.addEventListener('click', () => setZoom(state.zoom - 0.2));
  zoomFitBtn.addEventListener('click', () => setZoom(1));

  /* ---- Pinch-zoom con dos dedos (sin usar el zoom del navegador) ---- */
  function touchDist(t) {
    return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  }
  let pinch = null;

  viewer.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2 && state.pdfDoc && state.pagesWrapper) {
      pinch = { startDist: touchDist(e.touches), startZoom: state.zoom, ratio: 1 };
      state.pagesWrapper.style.transition = 'none';
      e.preventDefault();
    }
  }, { passive: false });

  viewer.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const target = clamp(pinch.startZoom * (touchDist(e.touches) / pinch.startDist), 0.5, 3);
    pinch.ratio = target / pinch.startZoom;
    // Vista previa fluida con CSS; al soltar se re-renderiza nítido.
    state.pagesWrapper.style.transform = `scale(${pinch.ratio})`;
  }, { passive: false });

  function endPinch() {
    if (!pinch) return;
    const newZoom = clamp(pinch.startZoom * pinch.ratio, 0.5, 3);
    const w = state.pagesWrapper;
    pinch = null;
    if (w) { w.style.transform = ''; w.style.transition = ''; }
    if (Math.abs(newZoom - state.zoom) > 0.01) setZoom(newZoom);
  }
  viewer.addEventListener('touchend', (e) => { if (pinch && e.touches.length < 2) endPinch(); });
  viewer.addEventListener('touchcancel', endPinch);

  // Reajusta al ancho al girar el teléfono o redimensionar la ventana.
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (!state.pdfDoc) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => relayout(true), 300);
  });

  playBtn.addEventListener('click', startReading);
  pauseBtn.addEventListener('click', pauseReading);
  stopBtn.addEventListener('click', stopReading);
  prevBtn.addEventListener('click', () => skipParagraph(-1));
  nextBtn.addEventListener('click', () => skipParagraph(1));

  langSelect.addEventListener('change', () => {
    try { localStorage.setItem('lector-pdf-lang', langSelect.value); } catch (e) {}
    populateVoiceSelect();
    populateOfflineVoices();
    if (state.isReading) stopReading();
  });

  voiceSelect.addEventListener('change', () => {
    // Recuerda la voz elegida para este idioma.
    try { localStorage.setItem('lector-pdf-voice-' + langSelect.value, voiceSelect.value); } catch (e) {}
    useDefaultVoice = false; // el usuario eligió otra voz: probarla
    // Si cambia la voz durante la lectura, reinicia desde el párrafo actual.
    if (state.isReading) {
      const idx = state.currentIndex;
      stopReading();
      if (idx >= 0) {
        state.isReading = true;
        startKeepAlive();
        startWatchdog();
        updateControls();
        speakParagraph(idx);
      }
    }
  });

  rateSlider.addEventListener('input', () => {
    rateValue.textContent = `${parseFloat(rateSlider.value).toFixed(1)}x`;
  });
  rateSlider.addEventListener('change', () => {
    // Recuerda la velocidad para la próxima vez.
    try { localStorage.setItem('lector-pdf-rate', rateSlider.value); } catch (e) {}
    if (isOffline()) {
      // El audio cambia de velocidad al vuelo (sin regenerar).
      audioEl.playbackRate = clamp(parseFloat(rateSlider.value), 0.5, 2.5);
      return;
    }
    // Aplica la nueva velocidad de inmediato reiniciando el párrafo actual.
    if (state.isReading && !state.isPaused) {
      const idx = state.currentIndex;
      synth.cancel();
      if (idx >= 0) speakParagraph(idx);
    }
  });

  // Atajo: barra espaciadora para leer/pausar (si no se escribe en un campo).
  document.addEventListener('keydown', (e) => {
    // Tecla multimedia Play/Pausa (teclados y algunos audífonos), solo si el
    // navegador no la envía ya por Media Session (evita doble alternado).
    if (e.key === 'MediaPlayPause' && !('mediaSession' in navigator)) {
      e.preventDefault();
      if (state.isReading && !state.isPaused) pauseReading();
      else startReading();
      return;
    }
    if (e.target !== document.body) return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (state.isReading && !state.isPaused) pauseReading();
      else startReading();
    } else if (e.code === 'ArrowRight' && state.isReading) {
      e.preventDefault();
      skipParagraph(1);
    } else if (e.code === 'ArrowLeft' && state.isReading) {
      e.preventDefault();
      skipParagraph(-1);
    }
  });

  // Detiene la síntesis al cerrar/recargar la pestaña.
  window.addEventListener('beforeunload', () => synth.cancel());

  /* ====================================================================
   * 7. PERSISTENCIA (IndexedDB) Y BIBLIOTECA
   * ==================================================================== */

  const DB_NAME = 'lector-pdf';
  const STORE = 'pdfs';

  function openDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB no disponible'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbTx(mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  const dbPut = (rec) => dbTx('readwrite', (s) => s.put(rec));
  const dbGet = (id) => dbTx('readonly', (s) => s.get(id));
  const dbGetAll = () => dbTx('readonly', (s) => s.getAll());
  const dbDelete = (id) => dbTx('readwrite', (s) => s.delete(id));

  async function updateMeta(id, partial) {
    try {
      const rec = await dbGet(id);
      if (!rec) return;
      Object.assign(rec, partial);
      await dbPut(rec);
    } catch (e) { /* persistencia no disponible */ }
  }

  // Guarda la posición de lectura: índice del párrafo visible arriba (robusto)
  // y la proporción de scroll como respaldo, además del zoom.
  let saveTimer = null;
  function savePosition() {
    if (!state.currentDocId || state.paragraphs.length === 0) return;
    const max = viewer.scrollHeight - viewer.clientHeight;
    const frac = max > 0 ? viewer.scrollTop / max : 0;
    // Mientras lee, guarda el párrafo en lectura; si no, el visible arriba.
    const paraIndex = (state.isReading && state.currentIndex >= 0)
      ? state.currentIndex
      : findParagraphAtTop();
    updateMeta(state.currentDocId, {
      scrollFraction: frac, paraIndex, zoom: state.zoom, savedAt: Date.now(),
    });
  }

  viewer.addEventListener('scroll', () => {
    // No guardar por desplazamientos en segundo plano (la voz suspendida puede
    // provocar auto-scroll hasta el final estando la app oculta).
    if (!state.currentDocId || document.hidden) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(savePosition, 500);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      savePosition();
    } else if (state.isReading && !state.isPaused) {
      // El wake lock se libera al ocultar la app; lo recuperamos al volver.
      acquireWakeLock();
    }
  });
  window.addEventListener('pagehide', savePosition);

  // ---- Biblioteca (lista de PDFs guardados) ----
  function buildLibrary(container, items) {
    container.innerHTML = '';
    const title = document.createElement('h2');
    title.className = 'library__title';
    title.textContent = '📚 Mis PDFs guardados';
    container.appendChild(title);

    if (!items.length) {
      const p = document.createElement('p');
      p.className = 'library__empty';
      p.textContent = 'Aún no has guardado ningún PDF. Ábrelo con “📂 Abrir PDF”.';
      container.appendChild(p);
      return;
    }

    for (const it of items) {
      const pct = Math.round((it.scrollFraction || 0) * 100);
      const row = document.createElement('div');
      row.className = 'lib-item';
      row.innerHTML =
        '<span class="lib-item__icon">📕</span>' +
        '<div class="lib-item__info">' +
        '<div class="lib-item__name"></div>' +
        '<div class="lib-item__meta"></div>' +
        '</div>';
      row.querySelector('.lib-item__name').textContent = it.name;
      row.querySelector('.lib-item__meta').textContent =
        `${it.numPages ? it.numPages + ' págs · ' : ''}` +
        (pct > 0 ? `vas por ${pct}%` : 'sin empezar');

      const del = document.createElement('button');
      del.className = 'lib-item__del';
      del.textContent = '🗑';
      del.title = 'Eliminar de la biblioteca';
      del.addEventListener('click', async (e) => {
        e.stopPropagation();
        await dbDelete(it.id).catch(() => {});
        if (state.currentDocId === it.id) state.currentDocId = null;
        refreshLibrary();
      });
      row.appendChild(del);

      row.addEventListener('click', () => openFromLibrary(it.id));
      container.appendChild(row);
    }
  }

  async function refreshLibrary() {
    let items = [];
    try { items = (await dbGetAll()) || []; } catch (e) { /* sin persistencia */ }
    items.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    buildLibrary(libraryList, items);
    buildLibrary(libOverlayList, items);
  }

  async function openFromLibrary(id) {
    closeLibraryOverlay();
    const rec = await dbGet(id).catch(() => null);
    if (!rec || !rec.blob) { showToast('No se encontró el PDF guardado.'); return; }
    const buf = await rec.blob.arrayBuffer();
    await openDocument(buf, rec);
  }

  function closeLibraryOverlay() { libOverlay.classList.remove('is-open'); }

  libraryBtn.addEventListener('click', async () => {
    await refreshLibrary();
    libOverlay.classList.add('is-open');
  });
  libCloseBtn.addEventListener('click', closeLibraryOverlay);
  libOverlay.addEventListener('click', (e) => {
    if (e.target === libOverlay) closeLibraryOverlay();
  });

  /* ====================================================================
   * 8. MENÚ DESPLEGABLE, BUSCADOR Y BOTÓN FLOTANTE
   * ==================================================================== */

  function closeMenu() {
    menuPanel.classList.remove('is-open');
    menuBtn.classList.remove('is-active');
  }
  function closeSearch() {
    searchPanel.classList.remove('is-open');
    searchToggle.classList.remove('is-active');
  }

  menuBtn.addEventListener('click', () => {
    const open = menuPanel.classList.toggle('is-open');
    menuBtn.classList.toggle('is-active', open);
    if (open) { closeSearch(); loadVoices(); } // refresca voces (por si instalaste nuevas)
  });

  searchToggle.addEventListener('click', () => {
    const open = searchPanel.classList.toggle('is-open');
    searchToggle.classList.toggle('is-active', open);
    if (open) { closeMenu(); setTimeout(() => searchInput.focus(), 50); }
  });
  searchClose.addEventListener('click', closeSearch);

  // Botón flotante: alterna leer / pausar.
  fab.addEventListener('click', () => {
    if (state.isReading && !state.isPaused) pauseReading();
    else startReading();
  });
  fabPrev.addEventListener('click', () => skipParagraph(-1));
  fabNext.addEventListener('click', () => skipParagraph(1));

  // ---- Buscador de palabras ----
  // Pliega acentos manteniendo la longitud 1:1 con el texto original, para que
  // los índices de coincidencia sigan siendo válidos al resaltar.
  function fold(ch) {
    const n = ch.normalize('NFD');
    return (n[0] || ch).toLowerCase();
  }
  function foldText(s) {
    let out = '';
    for (const ch of s) out += fold(ch);
    return out;
  }
  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 180);
  });

  function runSearch() {
    const raw = searchInput.value.trim();
    searchResults.innerHTML = '';

    if (!state.pdfDoc || state.paragraphs.length === 0) {
      searchCount.textContent = '';
      searchResults.innerHTML = '<div class="search-empty">Abre un PDF para buscar.</div>';
      return;
    }
    if (raw.length < 2) {
      searchCount.textContent = '';
      searchResults.innerHTML = '<div class="search-empty">Escribe al menos 2 letras.</div>';
      return;
    }

    const q = foldText(raw);
    const qlen = raw.length;
    const results = [];
    let total = 0;

    for (let i = 0; i < state.paragraphs.length; i++) {
      const text = state.paragraphs[i].text;
      const folded = foldText(text);
      const positions = [];
      let idx = folded.indexOf(q);
      while (idx !== -1) {
        positions.push(idx);
        idx = folded.indexOf(q, idx + q.length);
      }
      if (positions.length) {
        results.push({ pIndex: i, positions, text, pageNum: state.paragraphs[i].pageNum });
        total += positions.length;
      }
    }

    searchCount.textContent = total
      ? `${total} resultado${total === 1 ? '' : 's'}`
      : 'Sin resultados';

    if (!results.length) {
      searchResults.innerHTML = '<div class="search-empty">No se encontró esa palabra.</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    for (const r of results) {
      const el = document.createElement('div');
      el.className = 'search-result';
      el.innerHTML =
        `<span class="search-result__page">Página ${r.pageNum}` +
        (r.positions.length > 1 ? ` · ${r.positions.length} veces` : '') +
        `</span>` + buildSnippet(r.text, r.positions, qlen);
      el.addEventListener('click', () => {
        // Cierra el buscador y desplaza cuando el layout se reacomode (si no,
        // el reflujo del panel cancela el desplazamiento).
        closeSearch();
        requestAnimationFrame(() =>
          requestAnimationFrame(() => goToParagraph(r.pIndex))
        );
      });
      frag.appendChild(el);
    }
    searchResults.appendChild(frag);
  }

  // Construye un fragmento del párrafo con todas las coincidencias resaltadas.
  function buildSnippet(text, positions, qlen) {
    const first = positions[0];
    const start = Math.max(0, first - 50);
    const end = Math.min(text.length, first + qlen + 160);
    let html = start > 0 ? '…' : '';
    let cursor = start;
    for (const pos of positions) {
      if (pos < start || pos >= end) continue;
      html += escapeHtml(text.slice(cursor, pos));
      html += '<mark>' + escapeHtml(text.slice(pos, pos + qlen)) + '</mark>';
      cursor = pos + qlen;
    }
    html += escapeHtml(text.slice(cursor, end));
    if (end < text.length) html += '…';
    return html;
  }

  // Lleva la vista a un párrafo y lo resalta (desde el buscador).
  function goToParagraph(i) {
    const p = state.paragraphs[i];
    if (!p || !state.pageEls[p.pageNum]) return;
    state.currentIndex = i;
    // Desplazamiento instantáneo y fiable (el suave a veces se cancela por el
    // reflujo al cerrar el panel de búsqueda).
    const prev = viewer.style.scrollBehavior;
    viewer.style.scrollBehavior = 'auto';
    const apply = () => {
      const top = paragraphTop(p);
      viewer.scrollTop = Math.max(0, top - 90);
      highlightParagraph(i);
    };
    apply();
    requestAnimationFrame(() => {
      apply();
      viewer.style.scrollBehavior = prev;
    });
  }

  /* ====================================================================
   * 9. UTILIDADES UI
   * ==================================================================== */

  let toastEl = null;
  let toastTimer = null;
  function showToast(msg, autoHide) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.style.display = 'block';
    if (toastTimer) clearTimeout(toastTimer);
    if (autoHide) toastTimer = setTimeout(hideToast, autoHide);
  }
  function hideToast() {
    if (toastEl) toastEl.style.display = 'none';
  }

  // Restaura la última velocidad usada.
  try {
    const savedRate = localStorage.getItem('lector-pdf-rate');
    if (savedRate && !isNaN(parseFloat(savedRate))) rateSlider.value = savedRate;
  } catch (e) {}
  rateValue.textContent = `${parseFloat(rateSlider.value).toFixed(1)}x`;

  // Rellena el selector de voces offline.
  populateOfflineVoices();

  // Restaura el motor de voz elegido (sistema u offline).
  try {
    if (localStorage.getItem('lector-pdf-engine') === 'offline') {
      state.engine = 'offline';
      offlineToggle.checked = true;
      loadTtsModule().catch(() => {});
    }
  } catch (e) {}

  // Restaura el modo oscuro del PDF.
  try {
    if (localStorage.getItem('lector-pdf-dark') === '1') {
      darkPdfToggle.checked = true;
      applyDarkPdf(true);
    }
  } catch (e) {}

  // Estado inicial de los controles y biblioteca.
  updateControls();
  refreshLibrary();
})();
