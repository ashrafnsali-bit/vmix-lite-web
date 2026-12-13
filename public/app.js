(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const uid = (p='id') => p + '_' + Math.random().toString(36).slice(2,10);
  const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));

  const state = {
    inputs: [], // {id,name,type:'video'|'image'|'camera'|'audio'|'browser', url?, stream?, el?, kindLabel, hasAudio, hasVideo}
    scenes: [],
    previewSceneId: null,
    programSceneId: null,
    selectedLayerId: null,
    outputWindow: null,
    outputApi: null,
    width: 1280, height: 720, fps: 30,
    transitioning: null,
    transition: { type:'cut', duration:700 },
    tbar: 0,
    stingerInputId: '',
    overlays: [
      { id:1, inputId:'', active:false, x:0, y:0, w:0, h:0, fit:'contain' },
      { id:2, inputId:'', active:false, x:0, y:0, w:0, h:0, fit:'contain' },
      { id:3, inputId:'', active:false, x:0, y:0, w:0, h:0, fit:'contain' },
      { id:4, inputId:'', active:false, x:0, y:0, w:0, h:0, fit:'contain' },
    ],
    fadeToBlack: { active:false, level:0 },
    controller: { bindings:[], learning:null, midi:{ access:null }, hid:{ devices:[] }, gamepadOn:false },
    gt: { template:'lowerThird', fields:{}, detached:false },
    audio: { ctx:null, masterGain:null, masterAnalyser:null, destNode:null, dest:null, enabled:false, channels:[], afv:true,
             buses:[], streamBusId:'master', openFx:null, monitorGain:null, monitorOn:false, monitorVol:0.9 },
    recording: { recorder:null, chunks:[], active:false, writer:null, writeChain:Promise.resolve(), fileHandle:null, nativeMp4:false, pick:null },
    streaming: { active:false, mediaRecorder:null, sessionId:null, mimeType:'' },
    renderTick: 0,
    _programCanvasStream: null,
  };
  window.__vmixState = state; // debug/support hook

  const els = {
    btnOpenOutput:$('btnOpenOutput'), outputStatus:$('outputStatus'), audioEngineStatus:$('audioEngineStatus'), btnEnableAudio:$('btnEnableAudio'),
    controlStatus:$('controlStatus'),
    perfStat:$('perfStat'),
    videoFiles:$('videoFiles'), imageFiles:$('imageFiles'), btnAddWebcam:$('btnAddWebcam'), btnAddCapture:$('btnAddCapture'), btnAddMic:$('btnAddMic'),
    btnAddUrl:$('btnAddUrl'), btnAddBrowser:$('btnAddBrowser'), btnAddPlaylist:$('btnAddPlaylist'), btnAddDesktop:$('btnAddDesktop'),
    btnAddNet:$('btnAddNet'), netUrl:$('netUrl'), netMode:$('netMode'), netLoop:$('netLoop'),
    tbar:$('tbar'), tbarVal:$('tbarVal'),
    btnMonitor:$('btnMonitor'), monitorVol:$('monitorVol'), inputDock:$('inputDock'),
    ctrlStatus:$('ctrlStatus'), btnMidiOn:$('btnMidiOn'), btnHidAdd:$('btnHidAdd'), btnGamepadOn:$('btnGamepadOn'),
    btnCtrlClear:$('btnCtrlClear'), ctrlDevices:$('ctrlDevices'), ctrlCmd:$('ctrlCmd'), ctrlInput:$('ctrlInput'),
    ctrlMode:$('ctrlMode'), btnCtrlLearn:$('btnCtrlLearn'), ctrlBindings:$('ctrlBindings'),
    gtTemplate:$('gtTemplate'), gtFields:$('gtFields'), gtTarget:$('gtTarget'), btnAddGt:$('btnAddGt'), btnGtDetach:$('btnGtDetach'),
    ndiSource:$('ndiSource'), ndiProtocol:$('ndiProtocol'), ndiPort:$('ndiPort'), ndiCommand:$('ndiCommand'),
    ndiPanel:$('ndiPanel'), ndiHint:$('ndiHint'), ndiLog:$('ndiLog'),
    btnNdiStart:$('btnNdiStart'), btnNdiStop:$('btnNdiStop'), btnNdiHelp:$('btnNdiHelp'), btnNdiSave:$('btnNdiSave'), btnNdiRefresh:$('btnNdiRefresh'),
    inputsList:$('inputsList'), sceneSelect:$('sceneSelect'), btnAddScene:$('btnAddScene'), btnDupScene:$('btnDupScene'), btnDeleteScene:$('btnDeleteScene'),
    sceneName:$('sceneName'), resolutionSelect:$('resolutionSelect'), fpsSelect:$('fpsSelect'), btnAddTextLayer:$('btnAddTextLayer'), layersList:$('layersList'),
    previewCanvas:$('previewCanvas'), programCanvas:$('programCanvas'), previewMeta:$('previewMeta'), programMeta:$('programMeta'),
    transitionType:$('transitionType'), transitionDuration:$('transitionDuration'), stingerSelect:$('stingerSelect'), btnCut:$('btnCut'), btnAuto:$('btnAuto'), btnPlayPause:$('btnPlayPause'), btnFTB:$('btnFTB'),
    mixerList:$('mixerList'), masterVolume:$('masterVolume'), masterVolLabel:$('masterVolLabel'), masterMeterFill:$('masterMeter'), afvToggle:$('afvToggle'),
    busList:$('busList'), streamBusSelect:$('streamBusSelect'),
    btnStartRec:$('btnStartRec'), btnStopRec:$('btnStopRec'), recStatus:$('recStatus'), btnRecTop:$('btnRecTop'),
    rtmpUrl:$('rtmpUrl'), btnStartStream:$('btnStartStream'), btnStopStream:$('btnStopStream'), streamStatus:$('streamStatus'),
    overlaysList:$('overlaysList'), btnOpenMultiview:$('btnOpenMultiview'), replayStatus:$('replayStatus'), btnSaveReplay:$('btnSaveReplay'),
    btnReplayToggle:$('btnReplayToggle'), replayLength:$('replayLength'), replayMeterFill:$('replayMeter'), replayLenLabel:$('replayLenLabel'),
  };

  const previewCtx = els.previewCanvas.getContext('2d');
  const programCtx = els.programCanvas.getContext('2d');
  els.previewTopCanvas = $('previewTopCanvas');
  els.programTopCanvas = $('programTopCanvas');
  const previewTopCtx = els.previewTopCanvas ? els.previewTopCanvas.getContext('2d') : null;
  const programTopCtx = els.programTopCanvas ? els.programTopCanvas.getContext('2d') : null;
  // Composites (base + top) for recording / streaming / thumbnails — web layers can't be
  // baked into a canvas, so they only appear as DOM in the output window.
  const pvwComposite = document.createElement('canvas');
  const pgmComposite = document.createElement('canvas');
  const pvwCompositeCtx = pvwComposite.getContext('2d');
  const pgmCompositeCtx = pgmComposite.getContext('2d');

  function getInput(id){ return state.inputs.find(i=>i.id===id) || null; }
  function getScene(id){ return state.scenes.find(s=>s.id===id) || null; }
  function sceneHasInput(sceneId, inputId){
    const sc = getScene(sceneId);
    return !!(sc && sc.layers.some(l => l.type==='input' && l.inputId===inputId));
  }
  function currentPreviewScene(){ return getScene(state.previewSceneId); }
  function currentProgramScene(){ return getScene(state.programSceneId); }

  function setPill(el, text, ok){
    if (!el) return;
    el.textContent = text;
    // Preserve extra classes (sr-only, perf...) — only the state classes change.
    el.classList.remove('ok', 'bad');
    if (!el.classList.contains('pill')) el.classList.add('pill');
    if (ok === true) el.classList.add('ok');
    else if (ok === false) el.classList.add('bad');
  }

  function setRemoteDot(ok, tip){
    const d = $('remoteDot');
    if (!d) return;
    d.classList.toggle('on', ok === true);
    d.classList.toggle('bad', ok === false);
    if (tip) d.title = tip;
  }

  function makeDefaultScene(name){
    return { id: uid('scene'), name: name || 'Scene', layers: [] };
  }

  function ensureScenes(){
    if (state.scenes.length) return;
    const s1 = makeDefaultScene('مشهد 1');
    const s2 = makeDefaultScene('مشهد 2');
    state.scenes.push(s1,s2);
    state.previewSceneId = s1.id;
    state.programSceneId = s2.id;
  }

  // ---------- Inputs / media elements ----------
  function makeVideoEl(src, {muted=true, loop=true}={}){
    const v = document.createElement('video');
    v.muted = muted;
    v.loop = loop;
    v.playsInline = true;
    v.preload = 'auto';
    v.crossOrigin = 'anonymous';
    if (src) v.src = src;
    return v;
  }

  function addInput(input){
    state.inputs.push(input);
    renderInputs();
    refreshStingerOptions();
    refreshMixer();
    renderOverlaysPanel();
    renderLayers();
  }

  function removeAudioChannelForInput(id){
    const chIdx = state.audio.channels.findIndex(c => c.inputId === id);
    if (chIdx >= 0) {
      const ch = state.audio.channels[chIdx];
      try { ch.sourceNode.disconnect(); } catch {}
      try { ch.gain.disconnect(); } catch {}
      try { ch.analyser.disconnect(); } catch {}
      state.audio.channels.splice(chIdx, 1);
    }
    const inp = getInput(id);
    if (inp && inp._mediaSourceNode) { try { inp._mediaSourceNode.disconnect(); } catch {} inp._mediaSourceNode = null; }
  }

  function removeInput(id){
    const inp = getInput(id);
    if (!inp) return;
    if (inp.type === 'net') { try { stopNetInput(inp); } catch {} }
    if (inp.url) try{ URL.revokeObjectURL(inp.url); }catch{}
    if (inp.stream && inp._ownStream) inp.stream.getTracks().forEach(t=>t.stop());
    if (inp.el && inp.el.pause) try{ inp.el.pause(); }catch{}
    // remove audio channel
    removeAudioChannelForInput(id);
    state.inputs = state.inputs.filter(i=>i.id!==id);
    // remove layers referencing it
    state.scenes.forEach(sc => { sc.layers = sc.layers.filter(l => !(l.type==='input' && l.inputId===id)); });
    if (state.stingerInputId === id) state.stingerInputId = '';
    renderInputs(); renderLayers(); refreshStingerOptions(); refreshMixer();
  }

  function wireVideoElement(inp){
    if (!inp || !inp.el || inp.el.tagName !== 'VIDEO') return;
    // keep the play/pause button color in sync whenever playback state changes
    const syncPlayBtn = () => renderInputs();
    inp.el.addEventListener('play', syncPlayBtn);
    inp.el.addEventListener('pause', syncPlayBtn);
    inp.el.addEventListener('ended', syncPlayBtn);
    inp.el.addEventListener('playing', syncPlayBtn);
    inp.el.addEventListener('ended', () => {
      if (inp._playlist && inp._playlist.items && inp._playlist.items.length > 1) {
        inp._playlist.index = (inp._playlist.index + 1) % inp._playlist.items.length;
        const next = inp._playlist.items[inp._playlist.index];
        inp.el.src = next.url;
        inp.el.play().catch(()=>{});
        inp.name = inp._playlist.name + ' [' + (inp._playlist.index+1) + '/' + inp._playlist.items.length + ']';
        renderInputs();
      } else {
        // loop manually to be safe
        inp.el.currentTime = 0;
        inp.el.play().catch(()=>{});
      }
    });
  }

  async function addVideoFiles(files){
    for (const file of Array.from(files||[])){
      const url = URL.createObjectURL(file);
      const el = makeVideoEl(url, {muted:true, loop:true});
      await el.play().catch(()=>{});
      const inp = { id:uid('inp'), name:file.name, type:'video', url, el, kindLabel:'ملف فيديو', hasAudio:true, hasVideo:true, volume:1, muted:false, solo:false, monitor:false, afv:true };
      addInput(inp);
      attachAudioChannel(inp);
      wireVideoElement(inp);
    }
    els.videoFiles.value='';
  }

  async function addImageFiles(files){
    for (const file of Array.from(files||[])){
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.src = url;
      await img.decode?.().catch(()=>{});
      addInput({ id:uid('inp'), name:file.name, type:'image', url, el:img, kindLabel:'صورة', hasAudio:false, hasVideo:true });
    }
    els.imageFiles.value='';
  }

  function parseYouTubeUrl(input){
    try {
      const u = new URL(input);
      const host = u.hostname.replace(/^www\./,'').toLowerCase();
      let id = '';
      let start = 0;
      const t = u.searchParams.get('t') || u.searchParams.get('start') || '';
      if (t) {
        if (/^\d+$/.test(t)) start = Number(t);
        else {
          const m = t.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i);
          if (m) start = (Number(m[1]||0)*3600) + (Number(m[2]||0)*60) + Number(m[3]||0);
        }
      }
      if (host === 'youtu.be') id = u.pathname.replace(/^\//,'').split('/')[0] || '';
      else if (host.endsWith('youtube.com')) {
        if (u.pathname === '/watch') id = u.searchParams.get('v') || '';
        else if (u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2] || '';
        else if (u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2] || '';
        else if (u.pathname.startsWith('/live/')) id = u.pathname.split('/')[2] || '';
      }
      if (!id) return null;
      const params = new URLSearchParams({ autoplay:'1', playsinline:'1', rel:'0', modestbranding:'1' });
      if (start > 0) params.set('start', String(start));
      return { id, start, embedUrl: 'https://www.youtube.com/embed/' + encodeURIComponent(id) + '?' + params.toString() };
    } catch { return null; }
  }

  // Convert any URL to one that can actually be embedded (YouTube watch/shorts/youtu.be -> /embed/).
  function toEmbeddableUrl(url){
    try {
      let u = String(url || '').trim();
      if (!u) return u;
      if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
      const yt = parseYouTubeUrl(u);
      if (yt) return yt.embedUrl;
      return u;
    } catch { return url; }
  }

  async function addUrlInput(){
    const url = prompt('أدخل رابط المصدر (يوتيوب، فيديو mp4/webm، صورة، أو صفحة ويب):');
    if (!url) return;
    const trimmed = url.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();

    const yt = parseYouTubeUrl(trimmed);
    if (yt) {
      addBrowserInput(yt.embedUrl, 'YouTube: ' + yt.id);
      alert('تمت إضافة رابط YouTube كمصدر Web.\n\nملاحظة: يظهر داخل نافذة الإخراج (Output) كطبقة Web. قد يمنع المتصفح التشغيل التلقائي أو الصوت حسب سياسات YouTube/المتصفح.');
      return;
    }

    const isImage = /(\.(png|jpg|jpeg|gif|webp|svg))(\?|#|$)/.test(lower);
    const isVideo = /(\.(mp4|webm|ogg|m3u8))(\?|#|$)/.test(lower);
    if (isImage) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = trimmed;
      await img.decode?.().catch(()=>{});
      addInput({ id:uid('inp'), name: trimmed.split('/').pop() || 'صورة رابط', type:'image', url:trimmed, el:img, kindLabel:'صورة رابط', hasAudio:false, hasVideo:true });
      return;
    }
    if (isVideo) {
      const el = makeVideoEl(trimmed, {muted:true, loop:true});
      el.src = trimmed;
      await el.play().catch(()=>{});
      const inp = { id:uid('inp'), name: trimmed.split('/').pop() || 'فيديو رابط', type:'video', url:trimmed, el, kindLabel:'فيديو رابط', hasAudio:true, hasVideo:true, volume:1, muted:false, solo:false, monitor:false, afv:true };
      addInput(inp); attachAudioChannel(inp); wireVideoElement(inp);
      return;
    }
    addBrowserInput(trimmed);
  }

  // ==========================================================================
  //  Network input — RTSP / SRT / RTMP / UDP / HTTP via FFmpeg → mpegts.js/MSE
  //  -----------------------------------------------------------------------
  //  FFmpeg (server) pulls the source and streams live MPEG-TS over chunked
  //  HTTP; mpegts.js demuxes it into a <video> through MSE, so it flows through
  //  the exact same pipeline as any other video input (scenes, chroma, audio,
  //  recording, streaming). Auto-reconnects with backoff on any drop.
  // ==========================================================================
  const netPlayers = new Map();   // inputId -> { player, retries, timer }
  function netUi(){ try { updateInputSceneBadges(); } catch {} try { renderInputs(); } catch {} }

  async function addNetInput(){
    const src = ((els.netUrl && els.netUrl.value) || '').trim();
    if (!src) { alert('أدخل رابط المصدر الشبكي أولًا (rtsp:// أو srt:// أو ...)'); return; }
    const mode = (els.netMode && els.netMode.value) || 'auto';
    const loop = !!(els.netLoop && els.netLoop.checked);
    const btnEl = els.btnAddNet;
    if (btnEl) btnEl.disabled = true;
    try {
      const chk = await (await fetch('/api/net/check?url=' + encodeURIComponent(src))).json();
      if (!chk || !chk.ok) { alert((chk && chk.error) || 'الرابط غير صالح'); return; }
      const el = makeVideoEl('', { muted:false, loop:false });
      el.autoplay = true;
      const inp = {
        id: uid('inp'), name: chk.suggestedName || src, type:'net', url: src, el,
        kindLabel:'مصدر شبكة', hasAudio:true, hasVideo:true,
        volume:1, muted:false, solo:false, monitor:false, afv:true,
        net: { src, mode, loop, streamId: uid('netstream'), state:'جاري الاتصال...', destroyed:false }
      };
      addInput(inp);
      attachAudioChannel(inp);
      wireVideoElement(inp);
      startNetStream(inp);
      if (els.netUrl) els.netUrl.value = '';
      renderInputs();
    } catch (e) {
      alert('تعذّرت إضافة مصدر الشبكة: ' + ((e && e.message) || e));
    } finally {
      if (btnEl) btnEl.disabled = false;
    }
  }

  // ---------- NDI bridge (drives a local NDI→SRT/RTSP helper on the server) ----------
  let ndiBridgeId = null;
  async function ndiStatus(){
    if (!els.ndiHint) return null;
    try {
      const st = await (await fetch('/api/ndi/status')).json();
      if (st && els.ndiCommand && st.command && !els.ndiCommand.value) els.ndiCommand.value = st.command;
      if (st) {
        els.ndiHint.textContent = st.found
          ? ('جسر موجود: ' + st.found)
          : 'لم يُعثر على جسر NDI في PATH — اكتب الأمر يدويًا (ndi2srt / ndi2rtsp).';
        if (st.bridges && st.bridges.length && els.ndiLog) {
          els.ndiLog.textContent = st.bridges[0].log.join('\n');
        }
      }
      return st;
    } catch { return null; }
  }
  async function startNdiBridge(){
    const source = ((els.ndiSource && els.ndiSource.value) || '').trim();
    if (!source) { alert('اكتب اسم مصدر NDI أولًا (مثال: DESKTOP (OBS))'); return; }
    const body = {
      source,
      protocol: (els.ndiProtocol && els.ndiProtocol.value) || 'srt',
      port: Number(els.ndiPort && els.ndiPort.value) || 0,
      command: ((els.ndiCommand && els.ndiCommand.value) || '').trim()
    };
    if (els.btnNdiStart) els.btnNdiStart.disabled = true;
    if (els.ndiHint) els.ndiHint.textContent = 'جارٍ تشغيل الجسر…';
    try {
      const r = await fetch('/api/ndi/start', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!j.ok) {
        if (els.ndiLog) els.ndiLog.textContent = (j.log || []).join('\n');
        if (els.ndiHint) els.ndiHint.textContent = j.error || 'فشل تشغيل الجسر';
        if (els.ndiPanel) els.ndiPanel.style.display = 'block';
        alert((j.error || 'فشل تشغيل الجسر') + (j.found ? '\n\nجسر موجود: ' + j.found : ''));
        return;
      }
      ndiBridgeId = j.id;
      if (els.btnNdiStop) els.btnNdiStop.disabled = false;
      if (els.ndiHint) els.ndiHint.textContent = 'الجسر يعمل: ' + j.url;
      if (els.netUrl) els.netUrl.value = j.url;
      await addNetInput();
      ndiStatus();
    } catch (e) {
      alert('تعذّر تشغيل جسر NDI: ' + ((e && e.message) || e));
    } finally {
      if (els.btnNdiStart) els.btnNdiStart.disabled = false;
    }
  }
  async function stopNdiBridge(){
    if (!ndiBridgeId) return;
    try {
      await fetch('/api/ndi/stop', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ id: ndiBridgeId }) });
      ndiBridgeId = null;
      if (els.btnNdiStop) els.btnNdiStop.disabled = true;
      if (els.ndiHint) els.ndiHint.textContent = 'تم إيقاف الجسر — احذف مصدر الشبكة المرتبط به يدويًا إن لم يعد مستخدمًا.';
      ndiStatus();
    } catch (e) { alert('تعذّر إيقاف الجسر: ' + ((e && e.message) || e)); }
  }

  function netStreamUrl(inp){    const q = new URLSearchParams({ url: inp.net.src, id: inp.net.streamId, mode: inp.net.mode });
    if (inp.net.loop) q.set('loop', '1');
    return '/api/net/stream?' + q.toString();
  }

  function startNetStream(inp){
    if (!inp.net || inp.net.destroyed) return;
    if (!window.mpegts) { inp.net.state = 'mpegts.js غير محمّل'; netUi(); return; }
    destroyNetPlayer(inp);
    let player;
    try {
      player = mpegts.createPlayer(
        { type:'mpegts', isLive:true, url: netStreamUrl(inp) },
        { enableStashBuffer:false, stashInitialSize:128, autoCleanupSourceBuffer:true }
      );
    } catch (e) {
      inp.net.state = 'خطأ: ' + ((e && e.message) || e);
      scheduleNetRetry(inp);
      return;
    }
    const rec = netPlayers.get(inp.id) || { player:null, retries:0, timer:null };
    rec.player = player;
    netPlayers.set(inp.id, rec);
    try {
      player.attachMediaElement(inp.el);
      player.load();
    } catch (e) {
      inp.net.state = 'خطأ: ' + ((e && e.message) || e);
      scheduleNetRetry(inp);
      return;
    }
    const isStale = () => !inp.net || inp.net.destroyed || (netPlayers.get(inp.id) || {}).player !== player;
    player.on(mpegts.Events.ERROR, (errType) => {
      if (isStale()) return;
      inp.net.state = 'انقطاع (' + errType + ') — إعادة محاولة';
      netUi();
      scheduleNetRetry(inp);
    });
    player.on(mpegts.Events.MEDIA_INFO, () => {
      if (isStale()) return;
      inp.net.state = 'مباشر ✓';
      const r = netPlayers.get(inp.id); if (r) r.retries = 0;
      netUi();
    });
    inp.net.state = 'جاري الاتصال...';
    netUi();
    inp.el.play().catch(()=>{});
  }

  function scheduleNetRetry(inp){
    if (!inp.net || inp.net.destroyed) return;
    const rec = netPlayers.get(inp.id);
    if (!rec || rec.timer) return;
    rec.retries++;
    if (rec.retries > 30) { inp.net.state = 'فشل الاتصال بعد 30 محاولة'; netUi(); return; }
    const delay = Math.min(10000, 1500 * rec.retries);
    rec.timer = setTimeout(() => {
      rec.timer = null;
      if (!inp.net || inp.net.destroyed) return;
      startNetStream(inp);
    }, delay);
    netUi();
  }

  function destroyNetPlayer(inp){
    const rec = netPlayers.get(inp.id);
    if (!rec || !rec.player) return;
    const p = rec.player;
    rec.player = null;   // late ERROR events from p are ignored (stillActive guard)
    try { p.destroy(); } catch {}
  }

  function stopNetInput(inp){
    if (!inp.net) return;
    inp.net.destroyed = true;
    const rec = netPlayers.get(inp.id);
    if (rec) {
      if (rec.timer) clearTimeout(rec.timer);
      destroyNetPlayer(inp);
      netPlayers.delete(inp.id);
    }
    fetch('/api/net/stop', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ id: inp.net.streamId })
    }).catch(()=>{});
  }

  function addBrowserInput(urlMaybe, customName){
    const raw = (typeof urlMaybe === 'string' && urlMaybe) ? urlMaybe : prompt('أدخل رابط صفحة الويب:', 'https://');
    if (!raw) return;
    let url = String(raw).trim();
    if (!url) return;
    url = toEmbeddableUrl(url);
    const wrap = document.createElement('div');
    wrap.style.width = state.width + 'px';
    wrap.style.height = state.height + 'px';
    wrap.style.background = '#111';
    wrap.style.position = 'relative';
    wrap.style.overflow = 'hidden';
    const iframe = document.createElement('iframe');
    iframe.src = url;
    iframe.style.width = '100%';
    iframe.style.height = '100%';
    iframe.style.border = '0';
    iframe.style.background = '#fff';
    iframe.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
    iframe.setAttribute('sandbox','allow-same-origin allow-scripts allow-forms allow-popups allow-presentation');
    wrap.appendChild(iframe);
    const inp = { id:uid('inp'), name: customName || ((safeHost(url) || 'Browser') + ' (Web)'), type:'browser', url, el: wrap, _iframe: iframe, kindLabel:'Web Browser', hasAudio:false, hasVideo:true };
    addInput(inp);
    try { addInputToScene(inp.id, state.previewSceneId); } catch {}
    renderInputs();
  }

  function safeHost(url){ try { return new URL(url, location.href).hostname; } catch { return 'web'; } }

  async function addPlaylistInput(){
    const files = await pickFiles('video/*', true);
    if (!files || !files.length) return;
    const items = Array.from(files).map(file => ({ name:file.name, url: URL.createObjectURL(file), file }));
    const el = makeVideoEl(items[0].url, {muted:true, loop:false});
    await el.play().catch(()=>{});
    const inp = { id:uid('inp'), name: 'Playlist (' + items.length + ') [1/' + items.length + ']', type:'video', url:items[0].url, el, kindLabel:'Playlist فيديو', hasAudio:true, hasVideo:true, volume:1, muted:false, solo:false, monitor:false, afv:true, _playlist:{ name:'Playlist (' + items.length + ')', items, index:0 } };
    addInput(inp); attachAudioChannel(inp); wireVideoElement(inp);
  }

  async function addDisplayCapture(){
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video:true, audio:true });
      const vTrack = stream.getVideoTracks()[0];
      const label = (vTrack && vTrack.label) || 'Screen Share';
      const el = document.createElement('video');
      el.autoplay = true; el.playsInline = true; el.muted = true; el.srcObject = stream;
      await el.play().catch(()=>{});
      const inp = { id:uid('inp'), name: label, type:'camera', stream, el, _ownStream:true, kindLabel:'Desktop/Screen', hasAudio: stream.getAudioTracks().length>0, hasVideo:true, volume:1, muted:false, solo:false, afv:true };
      addInput(inp);
      attachAudioChannel(inp);
      if (vTrack) vTrack.onended = () => { try { removeInput(inp.id); } catch {} };
    } catch(e) {
      if (e && e.name === 'NotAllowedError') return;
      alert('تعذر فتح مشاركة الشاشة.\n\n' + ((e && (e.name + ': ' + e.message)) || e));
    }
  }

  function pickFiles(accept, multiple){
    return new Promise(resolve => {
      const input = document.createElement('input');
      input.type='file';
      if (accept) input.accept = accept;
      if (multiple) input.multiple = true;
      input.onchange = () => resolve(input.files || []);
      input.click();
    });
  }

  async function addCamera(kind){
    let stream = null;
    const attempts = [
      { video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: true },
      { video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true },
      { video: true, audio: true },
      { video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
      { video: true, audio: false }
    ];
    let lastErr = null;
    for (const constraints of attempts) {
      try { stream = await navigator.mediaDevices.getUserMedia(constraints); break; }
      catch (e) { lastErr = e; }
    }
    if (!stream) {
      alert('تعذر فتح الكاميرا/USB Capture.\nتأكد من صلاحية المتصفح وأن الكاميرا غير مستخدمة ببرنامج آخر.\n\n' + ((lastErr && (lastErr.name + ': ' + lastErr.message)) || ''));
      return;
    }
    try {
      let devices = [];
      try { devices = await navigator.mediaDevices.enumerateDevices(); } catch {}
      const videoInputs = devices.filter(d => d.kind === 'videoinput');
      const currentTrack = stream.getVideoTracks()[0];
      const currentSettings = (currentTrack && currentTrack.getSettings) ? currentTrack.getSettings() : {};
      const currentDeviceId = currentSettings.deviceId || '';
      let chosenId = currentDeviceId;

      if (videoInputs.length > 1) {
        const lines = videoInputs.map((d, i) => (i + 1) + '- ' + (d.label || ('Camera ' + (i + 1))));
        const pick = prompt('يوجد أكثر من كاميرا. اختر الرقم:\n' + lines.join('\n') + '\n\nاتركه فارغًا لاستخدام الجهاز الحالي.', '');
        const n = Number(String(pick || '').trim());
        if (n >= 1 && n <= videoInputs.length) chosenId = videoInputs[n - 1].deviceId || chosenId;
      }

      if (chosenId && currentDeviceId && chosenId !== currentDeviceId) {
        try { stream.getTracks().forEach(t => t.stop()); } catch {}
        let reopened = null;
        const retry = [
          { video: { deviceId: { exact: chosenId }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: true },
          { video: { deviceId: { exact: chosenId } }, audio: true },
          { video: { deviceId: { exact: chosenId } }, audio: false }
        ];
        for (const c of retry) { try { reopened = await navigator.mediaDevices.getUserMedia(c); break; } catch {} }
        if (reopened) stream = reopened;
        else stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      const vTrack = stream.getVideoTracks()[0];
      const label = (vTrack && vTrack.label) || (kind === 'capture' ? 'USB Capture' : 'كاميرا اللابتوب');
      const el = document.createElement('video');
      el.autoplay = true;
      el.playsInline = true;
      el.muted = true;
      el.srcObject = stream;
      await new Promise((resolve) => {
        let done = false;
        const finish = () => { if (done) return; done = true; resolve(); };
        el.onloadedmetadata = finish;
        el.onloadeddata = finish;
        setTimeout(finish, 1200);
      });
      try { await el.play(); } catch {}

      const inp = {
        id: uid('inp'),
        name: label,
        type: 'camera',
        stream,
        el,
        _ownStream: true,
        kindLabel: kind === 'capture' ? 'USB Capture' : 'كاميرا',
        hasAudio: stream.getAudioTracks().length > 0,
        hasVideo: true,
        volume: 1,
        muted: false,
        solo: false,
        afv: true
      };
      addInput(inp);
      attachAudioChannel(inp);
      try { addInputToScene(inp.id, state.previewSceneId); } catch {}
    } catch (e) {
      try { stream && stream.getTracks().forEach(t => t.stop()); } catch {}
      alert('تم فتح الكاميرا لكن حدث خطأ أثناء تجهيزها.\n\n' + ((e && (e.name + ': ' + e.message)) || e));
    }
  }

  async function addMic(){
    try{
      let devices = [];
      try { devices = await navigator.mediaDevices.enumerateDevices(); } catch {}
      const audioInputs = devices.filter(d => d.kind === 'audioinput');
      let constraints = { audio: true, video: false };
      if (audioInputs.length > 1 && audioInputs.some(d => d.label)) {
        const lines = audioInputs.map((d,i)=> (i+1) + '- ' + (d.label || ('Mic ' + (i+1))));
        const pick = prompt('اختر جهاز الصوت/الميكروفون:\n' + lines.join('\n') + '\n\nاتركه فارغًا للاستخدام الافتراضي.', '');
        const n = Number(String(pick || '').trim());
        if (n >= 1 && n <= audioInputs.length) constraints = { audio: { deviceId: { exact: audioInputs[n-1].deviceId } }, video: false };
      }
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const a = stream.getAudioTracks()[0];
      const inp = { id:uid('inp'), name:(a && a.label) || 'ميكروفون', type:'audio', stream, _ownStream:true, kindLabel:'صوت/ميكروفون', hasAudio:true, hasVideo:false, volume:1, muted:false, solo:false, afv:true };
      addInput(inp);
      attachAudioChannel(inp);
    } catch(e){
      alert('تعذر فتح الميكروفون. تأكد من السماح بالصلاحيات.\n\n' + ((e && (e.name + ': ' + e.message)) || e));
    }
  }

  function renderInputs(){
    els.inputsList.innerHTML = '';
    if (!state.inputs.length) {
      const d = document.createElement('div'); d.className='hint'; d.textContent='لا توجد مصادر بعد. أضف فيديو أو كاميرا أو USB Capture أو رابط.'; els.inputsList.appendChild(d); renderInputDock(); return;
    }
    for (const inp of state.inputs){
      const row = document.createElement('div'); row.className='source-item';
      const left = document.createElement('div');
      const name = document.createElement('div'); name.className='source-name'; name.textContent = inp.name;
      const meta = document.createElement('div'); meta.className='source-meta';
      const parts = [inp.kindLabel || inp.type];
      if (inp.hasAudio) parts.push('صوت');
      if (inp.hasVideo) parts.push('فيديو');
      if (inp.type === 'video' && inp.el) parts.push(inp.el.paused ? 'متوقف' : 'شغال');
      if (inp.type === 'net' && inp.net) parts.push(inp.net.state || '...');
      meta.textContent = parts.join(' · ');
      left.append(name, meta);
      const actions = document.createElement('div'); actions.className='source-actions';

      if ((inp.type === 'video' || inp.type === 'net') && inp.el) {
        const playBtn = btn(inp.el.paused ? 'تشغيل' : 'إيقاف', async () => {
          if (inp.el.paused) { try { await inp.el.play(); } catch(e){ console.warn(e); } }
          else { inp.el.pause(); }
          renderInputs();
        }, inp.el.paused ? '' : 'on');
        const restartBtn = btn('من البداية', async () => {
          try { inp.el.currentTime = 0; await inp.el.play(); } catch(e){ console.warn(e); }
          renderInputs();
        });
        actions.append(playBtn, restartBtn);
        if (inp.type === 'net') {
          actions.append(btn('إعادة الاتصال', () => {
            if (!inp.net) return;
            inp.net.destroyed = false;
            const rec = netPlayers.get(inp.id);
            if (rec) { if (rec.timer) clearTimeout(rec.timer); rec.retries = 0; }
            startNetStream(inp);
            renderInputs();
          }));
        }
      }

      if (inp.hasVideo || inp.type==='image' || inp.type==='browser'){
        // color-coded bus state: green = live in that bus, grey = off.
        // Handlers read the live scene state so a patched badge never goes stale.
        const addPrev = btn('إضافة إلى Preview', ()=>{
          if (sceneHasInput(state.previewSceneId, inp.id)) removeInputFromScene(inp.id, state.previewSceneId);
          else addInputToScene(inp.id, state.previewSceneId);
        });
        addPrev.dataset.bus = 'prev';
        const addProg = btn('إضافة إلى Program', ()=>{
          if (sceneHasInput(state.programSceneId, inp.id)) removeInputFromScene(inp.id, state.programSceneId);
          else addInputToScene(inp.id, state.programSceneId);
        });
        addProg.dataset.bus = 'prog';
        actions.append(addPrev, addProg);
      }
      row.dataset.inputId = inp.id;
      const del = btn('حذف', ()=> removeInput(inp.id), 'ghost');
      actions.append(del);
      row.append(left, actions);
      els.inputsList.appendChild(row);
    }
    // re-apply bus badges last: renderInputs rebuilds every row from scratch
    updateInputSceneBadges();
    renderInputDock();
    ctrlSyncInputOptions();
  }

  function btn(label, onClick, extra=''){ const b=document.createElement('button'); b.className='btn small ' + (extra||''); b.textContent=label; b.onclick=onClick; return b; }

  // ---------- Input Dock: live thumbnails with vMix-style tally ----------
  const dockEls = new Map();   // inputId -> { tile, ctx, canvas }
  function renderInputDock(){
    const host = els.inputDock;
    if (!host) return;
    host.innerHTML = '';
    dockEls.clear();
    const videos = state.inputs.filter(i => i.hasVideo || i.type === 'image' || i.type === 'browser');
    if (!videos.length){
      const d = document.createElement('div'); d.className = 'hint';
      d.textContent = 'لا توجد مصادر مرئية. أضف فيديو/كاميرا/صورة أو مصدر شبكة لتظهر هنا كمصغّرات حيّة.';
      host.appendChild(d);
      return;
    }
    for (const inp of videos){
      const tile = document.createElement('div');
      tile.className = 'dock-tile';
      tile.dataset.inputId = inp.id;
      const cv = document.createElement('canvas');
      cv.width = 192; cv.height = 108;
      const ctx = cv.getContext('2d');
      const nm = document.createElement('div');
      nm.className = 'dock-name'; nm.textContent = inp.name;
      tile.append(cv, nm);
      tile.title = inp.name + '\n(نقرة = Preview، زر أيمن = Program)';
      tile.onclick = () => {
        if (sceneHasInput(state.previewSceneId, inp.id)) removeInputFromScene(inp.id, state.previewSceneId);
        else addInputToScene(inp.id, state.previewSceneId);
        updateDockTally();
      };
      tile.oncontextmenu = (e) => {
        e.preventDefault();
        if (sceneHasInput(state.programSceneId, inp.id)) removeInputFromScene(inp.id, state.programSceneId);
        else addInputToScene(inp.id, state.programSceneId);
        updateDockTally();
      };
      host.appendChild(tile);
      dockEls.set(inp.id, { tile, ctx, canvas: cv });
    }
    updateDockTally();
    updateDockThumbs();
  }
  function updateDockTally(){
    for (const [id, d] of dockEls){
      const inP = sceneHasInput(state.previewSceneId, id);
      const inG = sceneHasInput(state.programSceneId, id);
      d.tile.classList.toggle('pgm', inG);
      d.tile.classList.toggle('pvw', !inG && inP);
    }
  }
  function updateDockThumbs(){
    for (const [id, d] of dockEls){
      const inp = getInput(id);
      if (!inp) continue;
      const ctx = d.ctx;
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 192, 108);
      if (inp.type === 'browser'){
        ctx.fillStyle = '#152232'; ctx.fillRect(0, 0, 192, 108);
        ctx.fillStyle = '#7fa8d8'; ctx.font = '600 13px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('WEB', 96, 58);
        ctx.textAlign = 'start';
        continue;
      }
      const media = inp.el;
      const ready = media && ((media.tagName === 'VIDEO') ? media.readyState >= 2 : (media.complete && (media.naturalWidth || media.width)));
      if (ready) { try { drawContain(ctx, media, 0, 0, 192, 108); } catch {} }
    }
  }

  // ---------- Scenes / layers ----------
  function addInputToScene(inputId, sceneId){
    const scene = getScene(sceneId); const inp = getInput(inputId);
    if (!scene || !inp) return;
    scene.layers.push({ id:uid('layer'), type:'input', inputId, name:inp.name, visible:true, opacity:1, x:0, y:0, w:state.width, h:state.height, fit:'contain' });
    state.selectedLayerId = scene.layers[scene.layers.length-1].id;
    if (sceneId === state.previewSceneId) renderLayers(); else if (sceneId === currentPreviewScene()?.id) renderLayers();
    renderSceneSelectors();
    renderInputs();
  }

  function removeInputFromScene(inputId, sceneId){
    const scene = getScene(sceneId); if (!scene) return;
    scene.layers = scene.layers.filter(l => !(l.type==='input' && l.inputId===inputId));
    if (state.selectedLayerId && !scene.layers.some(l=>l.id===state.selectedLayerId)) {
      state.selectedLayerId = scene.layers.at(-1)?.id || null;
    }
    renderLayers();
    renderSceneSelectors();
    renderInputs();
  }

  // Cheap in-place refresh of the Preview/Program bus badges (no list rebuild).
  function updateInputSceneBadges(){
    if (!els.inputsList) return;
    const rows = els.inputsList.querySelectorAll('.source-item[data-input-id]');
    for (const row of rows){
      const inpId = row.dataset.inputId;
      const inPrev = sceneHasInput(state.previewSceneId, inpId);
      const inProg = sceneHasInput(state.programSceneId, inpId);
      const prev = row.querySelector('[data-bus="prev"]');
      const prog = row.querySelector('[data-bus="prog"]');
      if (prev){
        prev.textContent = inPrev ? '✓ في Preview' : 'إضافة إلى Preview';
        prev.classList.toggle('on-preview', inPrev);
        prev.title = inPrev ? 'موجود في Preview (أخضر) — اضغط للإطفاء' : 'إضافة هذا المصدر إلى مشهد Preview';
      }
      if (prog){
        prog.textContent = inProg ? '✓ في Program' : 'إضافة إلى Program';
        prog.classList.toggle('on-live', inProg);
        prog.title = inProg ? 'موجود في Program — على الهواء (أحمر) — اضغط للإطفاء' : 'إضافة هذا المصدر إلى مشهد Program';
      }
    }
    updateDockTally();
  }

  function addTextLayer(sceneId){
    const scene = getScene(sceneId); if (!scene) return;
    scene.layers.push({ id:uid('layer'), type:'text', name:'عنوان', text:'عنوان جديد', visible:true, opacity:1, x:60, y: state.height-160, w: state.width-120, h:100, fontSize:48, color:'#ffffff', bg:'rgba(0,0,0,0.45)', align:'center' });
    state.selectedLayerId = scene.layers.at(-1).id;
    renderLayers();
    renderLayerInspector();
  }

  // ==========================================================================
  //  GT — graphics templates drawn straight onto the program canvas, so they
  //  are baked into recording / streaming / HDMI output. Fields are edited
  //  live from the "القوالب" panel.
  // ==========================================================================
  const gtFont = (size, weight) => `${weight || 600} ${Math.round(size)}px "Segoe UI", Tahoma, Arial, sans-serif`;

  function gtBox(layer, w, h){
    const x = Number(layer.x) || 0, y = Number(layer.y) || 0;
    let bw = Number(layer.w) || 0, bh = Number(layer.h) || 0;
    if (bw <= 0) bw = w; if (bh <= 0) bh = h;
    return { x, y, w: bw, h: bh };
  }
  function gtRound(ctx, x, y, w, h, r){
    const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  function gtFit(ctx, text, maxW, size, weight){
    let s = size;
    while (s > 10) {
      ctx.font = gtFont(s, weight);
      if (ctx.measureText(String(text)).width <= maxW) break;
      s -= Math.max(1, s * 0.06);
    }
    ctx.font = gtFont(s, weight);
    return s;
  }
  function gtEntrance(layer, ms){
    const age = Date.now() - (Number(layer.createdAt) || 0);
    return clamp(age / (ms || 450), 0, 1);
  }
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  // Draw a list of {type:'rect'|'text', ...} primitives — used by the JSON template.
  function gtDrawPrimitives(ctx, b, list){
    for (const el of (Array.isArray(list) ? list : [])) {
      const x = b.x + (Number(el.x) || 0), y = b.y + (Number(el.y) || 0);
      const w = Number(el.w) || 0, h = Number(el.h) || 0;
      if (el.type === 'rect' || el.type === 'box') {
        ctx.save();
        if (el.radius) { gtRound(ctx, x, y, w, h, Number(el.radius) || 0); ctx.fillStyle = el.fill || '#000'; ctx.fill(); }
        else { ctx.fillStyle = el.fill || '#000'; ctx.fillRect(x, y, w, h); }
        if (el.stroke) { ctx.strokeStyle = el.stroke; ctx.lineWidth = Number(el.strokeWidth) || 2; ctx.stroke(); }
        ctx.restore();
      } else if (el.type === 'text') {
        const size = gtFit(ctx, el.text || '', w || 400, Number(el.size) || 40, el.weight || 600);
        ctx.save();
        ctx.fillStyle = el.color || '#fff';
        ctx.textBaseline = 'middle';
        ctx.textAlign = el.align || 'left';
        if (el.bg) { ctx.fillStyle = el.bg; ctx.fillRect(x, y, w, h || size * 1.4); ctx.fillStyle = el.color || '#fff'; }
        const tx = el.align === 'center' ? x + w / 2 : el.align === 'right' ? x + w : x;
        ctx.fillText(String(el.text ?? ''), tx, y + (h || size * 1.4) / 2);
        ctx.restore();
      }
    }
  }

  const GT_TEMPLATES = {
    lowerThird: {
      label: 'Lower Third — شريط سفلي',
      fields: [
        { key:'eyebrow', label:'سطر علوي', type:'text', def:'مباشر الآن' },
        { key:'name', label:'الاسم', type:'text', def:'اسم المتحدث' },
        { key:'role', label:'المسمى', type:'text', def:'المسمى الوظيفي' },
        { key:'accent', label:'لون التمييز', type:'color', def:'#ff4d4d' },
        { key:'style', label:'النمط', type:'select', def:'bar', options:[['bar','شريط ممتلئ'],['glass','زجاجي شفاف'],['minimal','خط بسيط']] },
      ],
      draw(ctx, b, f, layer){
        const a = easeOut(gtEntrance(layer, 450));
        const h = 150, w = Math.min(b.w - 80, 900);
        const x = b.x + 60 - (1 - a) * 70, y = b.y + b.h - h - 70;
        ctx.save();
        ctx.globalAlpha *= a;
        if (f.style === 'minimal') {
          ctx.strokeStyle = f.accent || '#ff4d4d'; ctx.lineWidth = 6;
          ctx.beginPath(); ctx.moveTo(x, y + 8); ctx.lineTo(x, y + h - 8); ctx.stroke();
          ctx.fillStyle = '#fff';
          ctx.font = gtFont(46, 700); ctx.textBaseline = 'top';
          ctx.fillText(f.name || '', x + 26, y + 18, w - 40);
          ctx.fillStyle = 'rgba(255,255,255,.75)';
          ctx.font = gtFont(26, 500);
          ctx.fillText(f.role || '', x + 28, y + 82);
        } else {
          ctx.fillStyle = f.style === 'glass' ? 'rgba(10,16,24,.62)' : 'rgba(8,12,18,.92)';
          gtRound(ctx, x, y, w, h, 12); ctx.fill();
          if (f.style === 'glass') { ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 2; ctx.stroke(); }
          ctx.fillStyle = f.accent || '#ff4d4d';
          gtRound(ctx, x, y, 10, h, 6); ctx.fill();
          if (f.eyebrow) {
            ctx.fillStyle = f.accent || '#ff4d4d';
            ctx.font = gtFont(20, 700); ctx.textBaseline = 'top';
            ctx.fillText(String(f.eyebrow).toUpperCase(), x + 34, y + 18, w - 60);
          }
          ctx.fillStyle = '#fff';
          gtFit(ctx, f.name || '', w - 60, 48, 700);
          ctx.textBaseline = 'top';
          ctx.fillText(f.name || '', x + 34, y + (f.eyebrow ? 50 : 28), w - 60);
          ctx.fillStyle = 'rgba(255,255,255,.78)';
          gtFit(ctx, f.role || '', w - 60, 26, 500);
          ctx.fillText(f.role || '', x + 36, y + 106, w - 60);
        }
        ctx.restore();
      }
    },

    scoreboard: {
      label: 'Scoreboard — لوحة نتيجة',
      fields: [
        { key:'home', label:'الفريق الأول', type:'text', def:'الهلال' },
        { key:'away', label:'الفريق الثاني', type:'text', def:'النصر' },
        { key:'hs', label:'نتيجة الأول', type:'text', def:'0' },
        { key:'as', label:'نتيجة الثاني', type:'text', def:'0' },
        { key:'clock', label:'الوقت', type:'text', def:"00:00" },
        { key:'period', label:'الشوط', type:'text', def:'الشوط الأول' },
        { key:'accent', label:'لون التمييز', type:'color', def:'#1f9d55' },
      ],
      draw(ctx, b, f, layer){
        const a = easeOut(gtEntrance(layer, 400));
        const w = Math.min(b.w - 80, 860), h = 96;
        const x = b.x + (b.w - w) / 2, y = b.y + 40 - (1 - a) * 40;
        ctx.save();
        ctx.globalAlpha *= a;
        ctx.fillStyle = 'rgba(8,12,18,.92)';
        gtRound(ctx, x, y, w, h, 14); ctx.fill();
        // clock block
        const cw = 190;
        const cx = x + (w - cw) / 2;
        ctx.fillStyle = 'rgba(255,255,255,.08)';
        ctx.fillRect(cx, y, cw, h);
        ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
        ctx.fillStyle = '#fff';
        ctx.font = gtFont(38, 700);
        ctx.fillText(f.clock || '00:00', cx + cw / 2, y + h / 2 - 8);
        ctx.fillStyle = 'rgba(255,255,255,.6)';
        ctx.font = gtFont(16, 500);
        ctx.fillText(f.period || '', cx + cw / 2, y + h - 22);
        // teams
        const side = (team, score, right) => {
          const plateW = (w - cw) / 2;
          const px = right ? cx + cw : x;
          ctx.textAlign = right ? 'left' : 'right';
          ctx.fillStyle = '#fff';
          gtFit(ctx, team || '', plateW - 110, 30, 700);
          ctx.fillText(team || '', right ? px + 70 : px + plateW - 70, y + h / 2);
          ctx.textAlign = 'center';
          ctx.fillStyle = f.accent || '#1f9d55';
          ctx.font = gtFont(46, 800);
          const sx = right ? px + 34 : px + plateW - 34;
          ctx.fillText(String(score ?? '0'), sx, y + h / 2);
        };
        side(f.home, f.hs, false);
        side(f.away, f.as, true);
        ctx.restore();
      }
    },

    countdown: {
      label: 'Countdown — عدّاد تنازلي',
      fields: [
        { key:'title', label:'العنوان', type:'text', def:'يبدأ البث بعد' },
        { key:'seconds', label:'المدة (ثانية)', type:'number', def:300 },
        { key:'accent', label:'لون التمييز', type:'color', def:'#ffb020' },
      ],
      draw(ctx, b, f, layer){
        const total = Math.max(1, Number(f.seconds) || 0);
        const st = layer.runState || {};
        let left = total;
        if (st.running) left = total - Math.max(0, (Date.now() - (st.startedAt || Date.now())) / 1000);
        else if (typeof st.remaining === 'number') left = st.remaining;
        left = Math.max(0, left);
        const mm = String(Math.floor(left / 60)).padStart(2, '0');
        const ss = String(Math.floor(left % 60)).padStart(2, '0');
        const cs = String(Math.floor((left % 1) * 100)).padStart(2, '0');
        const w = Math.min(b.w - 80, 620), h = 210;
        const x = b.x + (b.w - w) / 2, y = b.y + (b.h - h) / 2;
        ctx.save();
        ctx.fillStyle = 'rgba(6,10,16,.86)';
        gtRound(ctx, x, y, w, h, 20); ctx.fill();
        ctx.strokeStyle = f.accent || '#ffb020'; ctx.lineWidth = 4;
        gtRound(ctx, x, y, w, h, 20); ctx.stroke();
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(255,255,255,.75)';
        ctx.font = gtFont(26, 600);
        ctx.fillText(f.title || '', x + w / 2, y + 48);
        ctx.fillStyle = left <= 10 ? '#ff5555' : '#fff';
        ctx.font = gtFont(92, 800);
        ctx.fillText(`${mm}:${ss}`, x + w / 2, y + 120);
        ctx.fillStyle = f.accent || '#ffb020';
        ctx.font = gtFont(34, 700);
        ctx.fillText('.' + cs, x + w / 2 + 118, y + 142);
        ctx.restore();
      }
    },

    ticker: {
      label: 'Ticker — شريط أخبار متحرك',
      fields: [
        { key:'label', label:'وسم الشريط', type:'text', def:'عاجل' },
        { key:'text', label:'النص', type:'text', def:'نص الخبر المتحرك يظهر هنا — يمكن تعديله مباشرة.' },
        { key:'speed', label:'السرعة (px/ث)', type:'number', def:120 },
        { key:'accent', label:'لون التمييز', type:'color', def:'#c62828' },
      ],
      draw(ctx, b, f){
        const h = 64, y = b.y + b.h - h;
        ctx.save();
        ctx.fillStyle = 'rgba(8,12,18,.94)';
        ctx.fillRect(b.x, y, b.w, h);
        const lw = 150;
        ctx.fillStyle = f.accent || '#c62828';
        ctx.fillRect(b.x, y, lw, h);
        ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
        ctx.font = gtFont(24, 700);
        ctx.fillText(f.label || 'عاجل', b.x + lw / 2, y + h / 2, lw - 16);
        ctx.save();
        ctx.beginPath(); ctx.rect(b.x + lw, y, b.w - lw, h); ctx.clip();
        ctx.textAlign = 'left';
        ctx.font = gtFont(26, 600);
        const text = String(f.text || '');
        const tw = ctx.measureText(text).width;
        const gap = 90;
        const speed = Math.max(10, Number(f.speed) || 120);
        const span = tw + gap;
        let offset = (Date.now() / 1000 * speed) % span;
        ctx.fillStyle = '#fff';
        for (let sx = b.x + lw + 24 - offset; sx < b.x + b.w + span; sx += span) {
          ctx.fillText(text, sx, y + h / 2);
        }
        ctx.restore();
        ctx.restore();
      }
    },

    custom: {
      label: 'Custom JSON — قالب مخصص',
      fields: [
        { key:'json', label:'تعريف JSON', type:'json', def: JSON.stringify({
            elements: [
              { type:'rect', x:0, y:0, w:520, h:140, fill:'rgba(10,20,35,.9)', radius:14 },
              { type:'rect', x:0, y:0, w:10, h:140, fill:'#3a8dff' },
              { type:'text', x:28, y:16, w:470, h:46, text:'عنوان مخصص', color:'#ffffff', size:38, weight:700 },
              { type:'text', x:28, y:74, w:470, h:40, text:'عدّل JSON لأي تصميم', color:'#9dc2ea', size:24, weight:500 }
            ]
          }, null, 2) },
      ],
      draw(ctx, b, f){
        let def = null;
        try { def = JSON.parse(f.json || '{}'); } catch { def = null; }
        if (!def || !Array.isArray(def.elements)) {
          ctx.save();
          ctx.fillStyle = 'rgba(255,60,60,.85)'; ctx.font = gtFont(22, 600);
          ctx.fillText('JSON غير صالح', b.x + 20, b.y + 40);
          ctx.restore();
          return;
        }
        gtDrawPrimitives(ctx, b, def.elements);
      }
    }
  };

  function gtDefaults(templateId){
    const t = GT_TEMPLATES[templateId];
    const fields = {};
    for (const f of (t ? t.fields : [])) fields[f.key] = f.def;
    return fields;
  }
  function makeGtLayer(templateId){
    const t = GT_TEMPLATES[templateId];
    return {
      id: uid('layer'), type:'gt', template: templateId,
      name: (t ? t.label : 'قالب'), fields: gtDefaults(templateId),
      visible: true, opacity: 1, x:0, y:0, w: state.width, h: state.height,
      createdAt: Date.now()
    };
  }
  function drawGtLayer(ctx, layer, w, h, now){
    const t = GT_TEMPLATES[layer.template];
    if (!t) return;
    const b = gtBox(layer, w, h);
    if (t === GT_TEMPLATES.ticker) { t.draw(ctx, b, layer.fields || {}, layer, now); return; }
    t.draw(ctx, b, layer.fields || {}, layer, now);
  }

  // ---- GT panel: one editor that binds either to a scratch title or to the
  //      GT layer currently selected in the layer list (live edits).
  function gtTargetLayer(){
    if (state.gt.detached) return null;
    const { layer } = getSelectedLayer();
    return layer && layer.type === 'gt' ? layer : null;
  }
  function gtRequireLayer(t){
    if (t) return t;
    if (els.gtTarget) els.gtTarget.textContent = 'أضف القالب أولًا';
    return null;
  }
  function renderGtPanel(){
    if (!els.gtTemplate || !els.gtFields) return;
    if (!els.gtTemplate.options.length) {
      for (const [id, t] of Object.entries(GT_TEMPLATES)) {
        const o = document.createElement('option'); o.value = id; o.textContent = t.label;
        els.gtTemplate.appendChild(o);
      }
    }
    if (!state.gt.fields || !Object.keys(state.gt.fields).length) state.gt.fields = gtDefaults(state.gt.template);
    const t = gtTargetLayer();
    const templateId = t ? t.template : state.gt.template;
    state.gt.template = templateId;
    els.gtTemplate.value = templateId;
    if (els.gtTarget) {
      els.gtTarget.textContent = t ? ('تعديل مباشر: ' + (t.name || templateId)) : 'قالب جديد';
      els.gtTarget.classList.toggle('on', !!t);
    }
    els.gtFields.innerHTML = '';
    const schema = GT_TEMPLATES[templateId];
    const vals = t ? (t.fields || (t.fields = {})) : state.gt.fields;
    for (const f of (schema ? schema.fields : [])) {
      const wrap = document.createElement('label');
      wrap.className = 'gt-field';
      const cap = document.createElement('span');
      cap.textContent = f.label;
      let input;
      if (f.type === 'select') {
        input = document.createElement('select');
        for (const [v, label] of f.options) {
          const o = document.createElement('option'); o.value = v; o.textContent = label; input.appendChild(o);
        }
      } else if (f.type === 'json') {
        input = document.createElement('textarea'); input.rows = 9; input.className = 'gt-json';
        input.dir = 'ltr';
      } else if (f.type === 'color') {
        input = document.createElement('input'); input.type = 'color';
      } else if (f.type === 'number') {
        input = document.createElement('input'); input.type = 'number';
      } else {
        input = document.createElement('input'); input.type = 'text';
      }
      input.value = (vals[f.key] !== undefined ? vals[f.key] : f.def) ?? '';
      input.oninput = () => {
        let v = input.value;
        if (f.type === 'number') v = Number(v) || 0;
        if (t) { t.fields = t.fields || {}; t.fields[f.key] = v; }
        else state.gt.fields[f.key] = v;
        if (templateId === 'countdown' && f.key === 'seconds' && t && t.runState) {
          t.runState = { running:false, remaining: Number(v) || 0 };
        }
      };
      wrap.append(cap, input);
      els.gtFields.appendChild(wrap);
    }
    if (templateId === 'countdown') {
      const bar = document.createElement('div');
      bar.className = 'row wrap';
      const mk = (txt, fn) => { const b = document.createElement('button'); b.className = 'btn small'; b.textContent = txt; b.onclick = fn; return b; };
      bar.append(
        mk('▶ تشغيل', () => {
          const L = gtRequireLayer(t); if (!L) return;
          const total = Math.max(1, Number(vals.seconds) || 0);
          const rem = L.runState && typeof L.runState.remaining === 'number' ? L.runState.remaining : total;
          L.runState = { running:true, startedAt: Date.now(), remaining: rem };
        }),
        mk('⏸ إيقاف مؤقت', () => {
          const L = gtRequireLayer(t); if (!L) return;
          const total = Math.max(1, Number(vals.seconds) || 0);
          const st = L.runState || { running:false, remaining: total };
          const rem = st.running ? Math.max(0, total - (Date.now() - (st.startedAt || Date.now())) / 1000) : (st.remaining ?? total);
          L.runState = { running:false, remaining: rem };
        }),
        mk('⟲ إعادة', () => {
          const L = gtRequireLayer(t); if (!L) return;
          L.runState = { running:true, startedAt: Date.now(), remaining: Math.max(1, Number(vals.seconds) || 0) };
        })
      );
      els.gtFields.appendChild(bar);
    }
  }
  function gtAddToPreview(){
    const scene = currentPreviewScene();
    if (!scene) return;
    const t = gtTargetLayer();
    const templateId = t ? t.template : state.gt.template;
    const layer = makeGtLayer(templateId);
    layer.fields = JSON.parse(JSON.stringify(t ? (t.fields || {}) : state.gt.fields));
    layer.name = (GT_TEMPLATES[templateId] || {}).label || layer.name;
    layer.x = 0; layer.y = 0; layer.w = state.width; layer.h = state.height;
    if (templateId === 'countdown') layer.runState = { running:true, startedAt: Date.now(), remaining: Number(layer.fields.seconds) || 0 };
    scene.layers.push(layer);
    state.selectedLayerId = layer.id;
    state.gt.detached = false;
    renderLayers(); renderLayerInspector(); renderGtPanel();
  }

  function renderSceneSelectors(){
    const cur = state.previewSceneId;
    els.sceneSelect.innerHTML = '';
    for (const sc of state.scenes){
      const o = document.createElement('option'); o.value=sc.id; o.textContent=sc.name; els.sceneSelect.appendChild(o);
    }
    if (cur && getScene(cur)) els.sceneSelect.value = cur;
    els.sceneName.value = currentPreviewScene()?.name || '';
    updateMonitorMeta();
  }

  function getSelectedLayer() {
    const scene = currentPreviewScene();
    if (!scene) return { scene:null, layer:null, index:-1 };
    const index = scene.layers.findIndex(l => l.id === state.selectedLayerId);
    return { scene, layer: index >= 0 ? scene.layers[index] : null, index };
  }

  function selectLayer(id) {
    state.selectedLayerId = id;
    renderLayers();
    renderLayerInspector();
  }

  function duplicateSelectedLayer() {
    const { scene, layer } = getSelectedLayer();
    if (!scene || !layer) return;
    const copy = JSON.parse(JSON.stringify(layer));
    copy.id = uid('layer');
    copy.name = (layer.name || 'طبقة') + ' Copy';
    copy.x = (Number(layer.x)||0) + 20;
    copy.y = (Number(layer.y)||0) + 20;
    scene.layers.push(copy);
    state.selectedLayerId = copy.id;
    renderLayers();
    renderLayerInspector();
  }

  function deleteSelectedLayer() {
    const { scene, layer } = getSelectedLayer();
    if (!scene || !layer) return;
    scene.layers = scene.layers.filter(l => l.id !== layer.id);
    state.selectedLayerId = scene.layers.at(-1)?.id || null;
    renderLayers();
    renderLayerInspector();
  }

  function fitLayerToCanvas(layer) {
    if (!layer) return;
    layer.x = 0; layer.y = 0; layer.w = state.width; layer.h = state.height;
  }

  function centerLayer(layer) {
    if (!layer) return;
    layer.x = Math.round((state.width - (Number(layer.w)||0)) / 2);
    layer.y = Math.round((state.height - (Number(layer.h)||0)) / 2);
  }

  // Z is the stack order of the scene (1 = bottom) — dragging it reorders the array.
  function layerZIndex(scene, layer){
    if (!scene || !layer) return 1;
    const i = scene.layers.indexOf(layer);
    return i < 0 ? scene.layers.length : i + 1;
  }
  function setLayerZIndex(scene, layer, z){
    if (!scene || !layer) return false;
    const from = scene.layers.indexOf(layer);
    if (from < 0) return false;
    const to = clamp(Math.round(Number(z) || 1) - 1, 0, scene.layers.length - 1);
    if (to === from) return false;
    scene.layers.splice(from, 1);
    scene.layers.splice(to, 0, layer);
    return true;
  }
  function resetLayerXf(layer){
    if (!layer) return;
    layer.zoom = 1; layer.sx = 1; layer.sy = 1; layer.rot = 0;
    layer.cropT = 0; layer.cropR = 0; layer.cropB = 0; layer.cropL = 0;
  }

  function renderLayerInspector() {
    renderGtPanel();
    const empty = document.getElementById('layerInspectorEmpty');
    const body = document.getElementById('layerInspectorBody');
    const textFields = document.getElementById('liTextFields');
    if (!empty || !body) return;
    const { layer } = getSelectedLayer();
    if (!layer) {
      empty.style.display = 'block';
      body.style.display = 'none';
      return;
    }
    empty.style.display = 'none';
    body.style.display = 'block';
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    const setChecked = (id, val) => { const el = document.getElementById(id); if (el) el.checked = !!val; };

    setVal('liName', layer.name || '');
    setVal('liOpacity', String(layer.opacity ?? 1));
    setVal('liFit', layer.fit || 'contain');
    setChecked('liVisible', !!layer.visible);
    setVal('liX', Math.round(Number(layer.x || 0)));
    setVal('liY', Math.round(Number(layer.y || 0)));
    setVal('liW', Math.round(Number(layer.w || 0)));
    setVal('liH', Math.round(Number(layer.h || 0)));
    // transform (percent in UI, fraction in state)
    const pct = (v) => Math.round((Number(v ?? 1) || 1) * 100);
    setVal('liZoom', pct(layer.zoom));
    setVal('liSx', pct(layer.sx));
    setVal('liSy', pct(layer.sy));
    setVal('liRot', Math.round(Number(layer.rot) || 0));
    setVal('liZ', layerZIndex(getSelectedLayer().scene, layer));
    const cpct = (v) => Math.round(clamp(Number(v) || 0, 0, 0.95) * 100);
    setVal('liCropT', cpct(layer.cropT));
    setVal('liCropB', cpct(layer.cropB));
    setVal('liCropL', cpct(layer.cropL));
    setVal('liCropR', cpct(layer.cropR));

    const isText = layer.type === 'text';
    textFields.style.display = isText ? 'flex' : 'none';
    if (isText) {
      setVal('liText', layer.text || '');
      setVal('liFontSize', String(layer.fontSize || 48));
      setVal('liColor', layer.color || '#ffffff');
      setVal('liBg', layer.bg || 'rgba(0,0,0,0.45)');
    }
    const fitEl = document.getElementById('liFit');
    if (fitEl) fitEl.disabled = isText;

    // Chroma Key controls (input layers only — text has nothing to key)
    const chromaWrap = document.getElementById('liChromaFields');
    const showChroma = !isText;
    if (chromaWrap) chromaWrap.style.display = showChroma ? 'flex' : 'none';
    if (showChroma) {
      const c = chromaOf(layer);
      setChecked('liChromaOn', !!c.on);
      setVal('liChromaColor', /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '#00b140');
      setVal('liChromaSim', String(c.sim ?? 0.3));
      setVal('liChromaSmooth', String(c.smooth ?? 0.15));
      setChecked('liChromaSpill', c.spill !== false);
      const hint = document.getElementById('liChromaHint');
      if (hint) hint.textContent = c.on
        ? 'المفتاح مفعّل — عدّل التشابه حتى تظهر الطبقة تحتها بدل الخلفية.'
        : 'فعّل المفتاح ثم اضبط التشابه حتى تختفي الخلفية الخضراء/الزرقاء.';
    }
  }

  function syncInspectorValue(id, value) {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.type === 'checkbox') el.checked = !!value;
    else if (el.value !== String(value)) el.value = String(value);
  }

  function bindLayerInspector() {
    const byId = (id) => document.getElementById(id);
    const on = (id, ev, fn) => { const el = byId(id); if (el) el.addEventListener(ev, fn); };
    const mut = (fn, opts={}) => { const { scene, layer } = getSelectedLayer(); if (!scene || !layer) return; fn(layer, scene); renderLayers({ skipInspector: !!opts.skipInspector }); updateMonitorMeta(); if (opts.refreshInspector) renderLayerInspector(); };

    on('liName','input', e => mut(l => { l.name = e.target.value; }, { skipInspector:true }));
    on('liOpacity','input', e => mut(l => { l.opacity = clamp(Number(e.target.value),0,1); }, { skipInspector:true }));
    on('liFit','change', e => mut(l => { l.fit = e.target.value; }, { skipInspector:true }));
    on('liVisible','change', e => mut(l => { l.visible = !!e.target.checked; }, { skipInspector:false, refreshInspector:false }));
    on('liX','input', e => mut(l => { l.x = Number(e.target.value)||0; }, { skipInspector:true }));
    on('liY','input', e => mut(l => { l.y = Number(e.target.value)||0; }, { skipInspector:true }));
    on('liW','input', e => mut(l => { l.w = Math.max(1, Number(e.target.value)||1); }, { skipInspector:true }));
    on('liH','input', e => mut(l => { l.h = Math.max(1, Number(e.target.value)||1); }, { skipInspector:true }));

    // --- transform: zoom / squeeze / rotate / crop / Z ---
    const pctIn = (v) => clamp(Number(v) || 0, 5, 800) / 100;
    const cropIn = (v) => clamp(Number(v) || 0, 0, 95) / 100;
    on('liZoom','input', e => mut(l => { l.zoom = pctIn(e.target.value); }, { skipInspector:true }));
    on('liSx','input', e => mut(l => { l.sx = pctIn(e.target.value); }, { skipInspector:true }));
    on('liSy','input', e => mut(l => { l.sy = pctIn(e.target.value); }, { skipInspector:true }));
    on('liRot','input', e => mut(l => { l.rot = clamp(Number(e.target.value)||0, -360, 360); }, { skipInspector:true }));
    on('liCropT','input', e => mut(l => { l.cropT = cropIn(e.target.value); }, { skipInspector:true }));
    on('liCropB','input', e => mut(l => { l.cropB = cropIn(e.target.value); }, { skipInspector:true }));
    on('liCropL','input', e => mut(l => { l.cropL = cropIn(e.target.value); }, { skipInspector:true }));
    on('liCropR','input', e => mut(l => { l.cropR = cropIn(e.target.value); }, { skipInspector:true }));
    on('liZ','input', e => {
      const { scene, layer } = getSelectedLayer();
      if (!scene || !layer) return;
      if (setLayerZIndex(scene, layer, e.target.value)) renderLayers();
      const zEl = byId('liZ'); if (zEl) zEl.value = String(layerZIndex(scene, layer));
    });
    on('btnLayerResetXf','click', () => mut(l => resetLayerXf(l), { refreshInspector:true }));
    on('btnLayerZoomIn','click', () => mut(l => { l.zoom = clamp((Number(l.zoom ?? 1) || 1) * 1.1, 0.05, 8); }, { refreshInspector:true }));
    on('btnLayerZoomOut','click', () => mut(l => { l.zoom = clamp((Number(l.zoom ?? 1) || 1) / 1.1, 0.05, 8); }, { refreshInspector:true }));

    on('liText','input', e => mut(l => { if (l.type==='text') { l.text = e.target.value; l.name = (l.text||'عنوان').slice(0,20)||'عنوان'; } }, { skipInspector:true }));
    on('liFontSize','input', e => mut(l => { if (l.type==='text') l.fontSize = clamp(Number(e.target.value)||48,10,200); }, { skipInspector:true }));
    on('liColor','input', e => mut(l => { if (l.type==='text') l.color = e.target.value || '#ffffff'; }, { skipInspector:true }));
    on('liBg','input', e => mut(l => { if (l.type==='text') l.bg = e.target.value; }, { skipInspector:true }));

    on('btnLayerFill','click', () => mut(l => fitLayerToCanvas(l)));
    on('btnLayerCenter','click', () => mut(l => centerLayer(l)));
    on('btnLayerDelete','click', () => deleteSelectedLayer());

    on('liChromaOn','change', e => mut(l => { chromaOf(l).on = !!e.target.checked; }, { refreshInspector:true }));
    on('liChromaColor','input', e => mut(l => { chromaOf(l).color = e.target.value; }, { skipInspector:true }));
    on('liChromaSim','input', e => mut(l => { chromaOf(l).sim = clamp(Number(e.target.value),0,1); }, { skipInspector:true }));
    on('liChromaSmooth','input', e => mut(l => { chromaOf(l).smooth = clamp(Number(e.target.value),0.01,1); }, { skipInspector:true }));
    on('liChromaSpill','change', e => mut(l => { chromaOf(l).spill = !!e.target.checked; }, { skipInspector:true }));
    on('btnChromaPick','click', async () => {
      const { layer } = getSelectedLayer();
      if (!layer) return;
      const c = chromaOf(layer);
      if (window.EyeDropper) {
        try {
          const res = await new EyeDropper().open();
          c.color = res.sRGBHex;
          renderLayerInspector();
          renderLayers({ skipInspector:true });
          return;
        } catch { /* user cancelled */ }
      }
      const hex = prompt('اكتب لون الخلفية بالصيغة #RRGGBB (أو انسخه من مُقيّم الألوان):', c.color || '#00b140');
      if (hex && /^#?[0-9a-f]{6}$/i.test(hex.trim())) {
        c.color = hex.trim().startsWith('#') ? hex.trim() : '#' + hex.trim();
        renderLayerInspector();
        renderLayers({ skipInspector:true });
      }
    });
  }

  function renderLayers(opts={}){
    const scene = currentPreviewScene();
    if (keyedCache.size || glKey.cache.size){
      // drop chroma caches for layers/sources that no longer exist anywhere
      const alive = new Set();
      for (const s of state.scenes) for (const l of s.layers) alive.add(l.id);
      for (const id of keyedCache.keys()) if (!alive.has(id)) keyedCache.delete(id);
      const aliveMedia = new Set();
      for (const i of state.inputs) if (i.el) aliveMedia.add(i.el.__vmixKeyId);
      for (const mid of glKey.cache.keys()) if (!aliveMedia.has(mid)) glKey.cache.delete(mid);
    }
    els.layersList.innerHTML = '';
    updateMonitorMeta();
    updateInputSceneBadges();
    if (!scene) { if (!opts.skipInspector) renderLayerInspector(); return; }
    if (!scene.layers.length){
      const d=document.createElement('div'); d.className='hint'; d.textContent='لا توجد طبقات. أضف مصدرًا لهذا المشهد أو أضف طبقة عنوان.'; els.layersList.appendChild(d); 
      if (state.selectedLayerId) state.selectedLayerId = null;
      if (!opts.skipInspector) renderLayerInspector();
      return;
    }
    if (!state.selectedLayerId || !scene.layers.some(l=>l.id===state.selectedLayerId)) {
      state.selectedLayerId = scene.layers[scene.layers.length-1].id;
    }
    // render top-first visually
    [...scene.layers].slice().reverse().forEach((layer, revIdx) => {
      const idx = scene.layers.length - 1 - revIdx;
      const row = document.createElement('div'); row.className='layer-item' + (state.selectedLayerId===layer.id ? ' selected':'');
      const vis = document.createElement('button'); vis.className='icon-btn ' + (layer.visible?'on':''); vis.textContent = layer.visible ? 'عين' : 'مخفي';
      vis.title = 'إظهار/إخفاء';
      vis.onclick = ()=>{ layer.visible=!layer.visible; renderLayers(); };
      const nameWrap = document.createElement('div');
      const name = document.createElement('div'); name.className='layer-name'; name.textContent = layer.name || (layer.type==='text'?'عنوان':layer.type==='gt'?'قالب':'طبقة');
      const kind = document.createElement('div'); kind.className='layer-kind';
      if (layer.type === 'text') kind.textContent = 'نص';
      else if (layer.type === 'gt') kind.textContent = 'قالب: ' + ((GT_TEMPLATES[layer.template] || {}).label || layer.template || '—');
      else {
        const inp = getInput(layer.inputId);
        kind.textContent = inp ? (inp.kindLabel || inp.type) : 'مصدر (غير موجود)';
      }
      nameWrap.append(name,kind);
      const op = document.createElement('input'); op.type='range'; op.min='0'; op.max='1'; op.step='0.05'; op.value=String(layer.opacity ?? 1);
      op.title = 'الشفافية';
      op.oninput = ()=> { layer.opacity = Number(op.value); syncInspectorValue('liOpacity', layer.opacity); };
      const up = document.createElement('button'); up.className='icon-btn'; up.textContent='▲'; up.title='للأعلى'; up.onclick=()=>{ if (idx < scene.layers.length-1){ const t=scene.layers[idx+1]; scene.layers[idx+1]=scene.layers[idx]; scene.layers[idx]=t; renderLayers(); } };
      const down = document.createElement('button'); down.className='icon-btn'; down.textContent='▼'; down.title='للأسفل'; down.onclick=()=>{ if (idx>0){ const t=scene.layers[idx-1]; scene.layers[idx-1]=scene.layers[idx]; scene.layers[idx]=t; renderLayers(); } };
      const fit = document.createElement('button'); fit.className='icon-btn'; fit.textContent = layer.fit==='cover'?'Cover':'Contain';
      fit.title='وضع الملاءمة';
      fit.onclick = ()=>{ layer.fit = layer.fit==='cover'?'contain':'cover'; renderLayers(); };
      fit.style.visibility = layer.type==='input' ? 'visible' : 'hidden';
      const chroma = document.createElement('button'); chroma.className='icon-btn' + (layer.chroma && layer.chroma.on ? ' on' : '');
      chroma.textContent='Chroma'; chroma.title='تفعيل/إلغاء Chroma Key (خلفية شفافة)';
      chroma.onclick = (e)=>{ e.stopPropagation(); const c = chromaOf(layer); c.on = !c.on; renderLayers(); renderLayerInspector(); };
      chroma.style.visibility = layer.type==='input' ? 'visible' : 'hidden';
      const del = document.createElement('button'); del.className='icon-btn'; del.textContent='حذف'; del.onclick=()=>{ scene.layers = scene.layers.filter(l=>l.id!==layer.id); if (state.selectedLayerId===layer.id) state.selectedLayerId = scene.layers.at(-1)?.id || null; renderLayers(); };
      row.append(vis,nameWrap,op,up,down,fit,chroma,del);
      row.onclick = (e)=>{ if ([op,up,down,fit,chroma,del,vis].includes(e.target)) return; state.selectedLayerId = layer.id; renderLayers(); };
      els.layersList.appendChild(row);
    });
    if (!opts.skipInspector) renderLayerInspector();
  }

  function editTextLayer(layer){
    state.selectedLayerId = layer.id;
    renderLayers();
    renderLayerInspector();
    const input = document.getElementById('liText');
    if (input) { input.focus(); input.select(); }
  }

  function refreshStingerOptions(){
    const cur = state.stingerInputId;
    els.stingerSelect.innerHTML = '<option value="">(اختر فيديو Stinger)</option>';
    for (const inp of state.inputs){
      if (inp.type === 'video') {
        const o = document.createElement('option'); o.value=inp.id; o.textContent=inp.name; els.stingerSelect.appendChild(o);
      }
    }
    if (cur && getInput(cur)) els.stingerSelect.value = cur;
  }

  function updateMonitorMeta(){
    const pvw = currentPreviewScene(); const pgm = currentProgramScene();
    els.previewMeta.textContent = pvw ? `${pvw.name} (${pvw.layers.length} طبقات)` : '-';
    els.programMeta.textContent = pgm ? `${pgm.name} (${pgm.layers.length} طبقات)` : '-';
  }

  // ---------- Audio / Mixer ----------
  // Buses: a bus is a complete mix with its own fader, meter and output stream.
  // Master is the main mix; Bus 1 / Bus 2 are aux mixes (e.g. a clean stream mix
  // without the mic, or a record-only mix).
  function makeAudioBus(id, name, vol){
    const ctx = state.audio.ctx;
    const gain = ctx.createGain(); gain.gain.value = vol;
    const analyser = ctx.createAnalyser(); analyser.fftSize = 256;
    const dest = ctx.createMediaStreamDestination();
    gain.connect(analyser);          // meter reads post-fader
    analyser.connect(dest);          // dest = what recording / streaming / HDMI out capture
    return { id, name, volume: vol, muted:false, gain, analyser, dest };
  }

  function activeStreamBus(){
    const buses = state.audio.buses || [];
    return buses.find(b => b.id === state.audio.streamBusId) || buses[0] || null;
  }

  function ensureAudioEngine(){
    if (state.audio.enabled) return true;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { alert('Web Audio غير مدعوم في هذا المتصفح.'); return false; }
    const ctx = new Ctx();
    state.audio.ctx = ctx;
    state.audio.buses = [
      makeAudioBus('master', 'Master', Number(els.masterVolume.value || 1)),
      makeAudioBus('bus1', 'Bus 1', 1),
      makeAudioBus('bus2', 'Bus 2', 1),
    ];
    const m = state.audio.buses[0];
    state.audio.masterGain = m.gain;
    state.audio.masterAnalyser = m.analyser;
    state.audio.dest = m.dest;
    // FIX: destNode was never assigned, so withAudioTracks() found no audio track
    // and every recording / RTMP stream / HDMI output came out silent.
    state.audio.destNode = m.dest;
    // Local headphone monitor path — independent of every bus, so Solo never
    // leaks into recording/streaming. Silent until the operator enables it.
    if (state.audio.monitorGain) { try { state.audio.monitorGain.disconnect(); } catch {} }
    const mon = ctx.createGain();
    mon.gain.value = state.audio.monitorOn ? clamp(Number(state.audio.monitorVol ?? 0.9), 0, 1.5) : 0;
    mon.connect(ctx.destination);
    state.audio.monitorGain = mon;
    state.audio.enabled = true;
    setPill(els.audioEngineStatus, 'الصوت: مفعّل', true);
    if (els.btnEnableAudio) {
      els.btnEnableAudio.classList.add('on');
      els.btnEnableAudio.classList.remove('muted');
      const ic = els.btnEnableAudio.querySelector('.ic');
      if (ic) ic.textContent = '🔊';
      els.btnEnableAudio.title = 'محرك الصوت يعمل';
    }
    state.inputs.forEach(inp => attachAudioChannel(inp));
    refreshMixer();
    renderBusStrips();
    syncOutputStream();
    return true;
  }

  async function resumeAudio(){
    if (state.audio.ctx && state.audio.ctx.state === 'suspended') {
      try { await state.audio.ctx.resume(); } catch {}
    }
  }

  function getAudioChannel(inputId){ return state.audio.channels.find(c=>c.inputId===inputId) || null; }

  // Per-channel audio FX. Every node stays patched in the graph permanently and is
  // neutralised when "off" (allpass / 0 dB / 1:1), so toggling never rebuilds the
  // graph and never clicks or drops the stream.
  function ensureFx(inp){
    if (!inp.audioFx) inp.audioFx = {};
    const f = inp.audioFx;
    f.hpf = Object.assign({ on:false, freq:80 }, f.hpf);
    f.lpf = Object.assign({ on:false, freq:16000 }, f.lpf);
    f.eq = f.eq || {};
    f.eq.low  = Object.assign({ on:true, freq:120,  gain:0 }, f.eq.low);
    f.eq.mid  = Object.assign({ on:true, freq:1000, gain:0 }, f.eq.mid);
    f.eq.high = Object.assign({ on:true, freq:8000, gain:0 }, f.eq.high);
    f.comp = Object.assign({ on:false, thresh:-18, ratio:4, attack:0.01, release:0.25, knee:12 }, f.comp);
    return f;
  }

  function ensureBusRoutes(inp){
    if (!inp.buses) inp.buses = { master:true, bus1:false, bus2:false };
    inp.buses.master = !!inp.buses.master;
    inp.buses.bus1   = !!inp.buses.bus1;
    inp.buses.bus2   = !!inp.buses.bus2;
    return inp.buses;
  }

  function applyFx(inp){
    const ch = getAudioChannel(inp.id);
    if (!ch || !ch.nodes) return;
    const fx = ensureFx(inp), n = ch.nodes;
    try {
      n.hpf.type = fx.hpf.on ? 'highpass' : 'allpass';
      n.hpf.frequency.value = clamp(Number(fx.hpf.freq) || 80, 20, 20000);
      n.lpf.type = fx.lpf.on ? 'lowpass' : 'allpass';
      n.lpf.frequency.value = clamp(Number(fx.lpf.freq) || 16000, 20, 20000);

      const setEq = (node, s, lo, hi) => {
        node.frequency.value = clamp(Number(s.freq) || lo, lo, hi);
        node.gain.value = s.on ? clamp(Number(s.gain) || 0, -24, 24) : 0;
      };
      setEq(n.eqLow,  fx.eq.low,  30, 1000);
      setEq(n.eqMid,  fx.eq.mid,  200, 8000);
      setEq(n.eqHigh, fx.eq.high, 2000, 18000);

      const c = fx.comp;
      if (c.on) {
        n.comp.threshold.value = clamp(Number(c.thresh)  || -18, -60, 0);
        n.comp.ratio.value     = clamp(Number(c.ratio)   || 4,   1,   20);
        n.comp.knee.value      = clamp(Number(c.knee)    || 12,  0,   40);
        n.comp.attack.value    = clamp(Number(c.attack)  || 0.01, 0,  1);
        n.comp.release.value   = clamp(Number(c.release) || 0.25, 0,  1);
      } else {
        n.comp.threshold.value = 0;   // 0 dB threshold + 1:1 ratio = transparent
        n.comp.ratio.value = 1;
        n.comp.knee.value = 0;
      }
    } catch (e) { console.warn('applyFx failed', e); }
  }

  function routeChannelBuses(inp){
    const ch = getAudioChannel(inp.id);
    if (!ch || !ch.sends) return;
    const routes = ensureBusRoutes(inp);
    for (const b of state.audio.buses) {
      const s = ch.sends[b.id];
      if (!s) continue;
      try { s.gain.value = routes[b.id] ? 1 : 0; } catch {}
    }
  }

  function attachAudioChannel(inp){
    if (!state.audio.enabled || !inp.hasAudio) return;
    if (state.audio.channels.find(c => c.inputId === inp.id)) return;
    try {
      const ctx = state.audio.ctx;
      const fx = ensureFx(inp);
      const routes = ensureBusRoutes(inp);

      let sourceNode = null;
      if (inp.type === 'audio' || (inp.type === 'camera' && inp.stream)) {
        const stream = inp.stream;
        const aTracks = stream ? stream.getAudioTracks() : [];
        if (!aTracks.length) return;
        sourceNode = ctx.createMediaStreamSource(new MediaStream([aTracks[0]]));
      } else if (inp.type === 'video') {
        if (!inp._mediaSourceNode) {
          inp.el.muted = false;
          inp._mediaSourceNode = ctx.createMediaElementSource(inp.el);
        }
        sourceNode = inp._mediaSourceNode;
      }
      if (!sourceNode) return;

      const mkFilter = (type, freq, q) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q) f.Q.value = q; return f; };
      const hpf    = mkFilter('highpass',  fx.hpf.freq, 0.707);
      const lpf    = mkFilter('lowpass',   fx.lpf.freq, 0.707);
      const eqLow  = mkFilter('lowshelf',  fx.eq.low.freq);
      const eqMid  = mkFilter('peaking',   fx.eq.mid.freq, 1);
      const eqHigh = mkFilter('highshelf', fx.eq.high.freq);

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = 0; comp.ratio.value = 1; comp.knee.value = 0;
      comp.attack.value = 0.003; comp.release.value = 0.25;

      const gain = ctx.createGain();
      gain.gain.value = (inp.muted ? 0 : (inp.volume ?? 1));

      // Per-channel delay (ms) for lip-sync on capture cards / network sources.
      const delay = ctx.createDelay(2.0);
      delay.delayTime.value = clamp(Number(inp.delayMs || 0), 0, 2000) / 1000;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;

      sourceNode.connect(hpf); hpf.connect(lpf); lpf.connect(eqLow);
      eqLow.connect(eqMid); eqMid.connect(eqHigh); eqHigh.connect(comp);
      comp.connect(delay); delay.connect(gain); gain.connect(analyser);

      // Headphone monitor send (post-fader). Only audible while monitor is on;
      // Solo mutes the other monitor sends without touching the bus mix.
      const monSend = ctx.createGain();
      monSend.gain.value = 0;
      analyser.connect(monSend);
      if (state.audio.monitorGain) monSend.connect(state.audio.monitorGain);

      // One send per bus. Sends stay connected (gain 0 when not routed) so the
      // analyser always has a downstream pull and the meters keep running.
      const sends = {};
      for (const b of state.audio.buses) {
        const s = ctx.createGain();
        s.gain.value = routes[b.id] ? 1 : 0;
        analyser.connect(s);
        s.connect(b.gain);
        sends[b.id] = s;
      }

      applyFx(inp);
      state.audio.channels.push({ inputId: inp.id, sourceNode, gain, analyser, monSend,
        nodes:{ hpf, lpf, eqLow, eqMid, eqHigh, comp, delay }, sends });
      updateMixerGains();
    } catch (e) {
      console.warn('Audio connect failed for', inp.name, e);
    }
  }

  function inputIsInProgram(inpId){
    const pgm = currentProgramScene();
    if (!pgm) return false;
    return pgm.layers.some(l => l.type === 'input' && l.visible && l.inputId === inpId);
  }

  function updateMixerGains(){
    if (!state.audio.enabled) return;
    const anySolo = state.inputs.some(i => i.hasAudio && i.solo);
    const monOn = !!state.audio.monitorOn;
    const afvOn = !!(els.afvToggle ? els.afvToggle.checked : state.audio.afv);
    state.audio.afv = afvOn;
    for (const ch of state.audio.channels) {
      const inp = getInput(ch.inputId);
      if (!inp) continue;
      let v = Number(inp.volume ?? 1);
      if (inp.muted) v = 0;
      // Solo is monitor-only (like vMix): the bus mix stays untouched so the
      // stream/recording never loses a channel when the operator solos one.
      if (afvOn && inp.afv !== false && (inp.type === 'video' || inp.type === 'camera')) {
        if (!inputIsInProgram(inp.id)) v = 0;
      }
      try { ch.gain.gain.value = v; } catch {}
      if (ch.nodes && ch.nodes.delay) {
        try { ch.nodes.delay.delayTime.value = clamp(Number(inp.delayMs || 0), 0, 2000) / 1000; } catch {}
      }
      if (ch.monSend) {
        const m = monOn ? (anySolo ? (inp.solo ? 1 : 0) : 1) : 0;
        try { ch.monSend.gain.value = m; } catch {}
      }
    }
    if (state.audio.monitorGain) {
      try { state.audio.monitorGain.gain.value = monOn ? clamp(Number(state.audio.monitorVol ?? 0.9), 0, 1.5) : 0; } catch {}
    }
    const mb = state.audio.buses[0];
    if (mb) mb.volume = Number(els.masterVolume.value || 1);
    for (const b of state.audio.buses) {
      try { b.gain.gain.value = b.muted ? 0 : Number(b.volume); } catch {}
    }
  }

  function readMeterLevel(analyser){
    if (!analyser) return 0;
    const arr = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(arr);
    let sum = 0;
    for (let i=0;i<arr.length;i++){ const d = (arr[i]-128)/128; sum += d*d; }
    const rms = Math.sqrt(sum/arr.length);
    return clamp(rms * 2.2, 0, 1);
  }

  function refreshMixer(){
    const audioInputs = state.inputs.filter(i => i.hasAudio);
    els.mixerList.innerHTML = '';
    if (!audioInputs.length) {
      const d=document.createElement('div'); d.className='hint'; d.textContent='لا توجد مصادر صوت. أضف ميكروفون أو فيديو أو USB Capture.'; els.mixerList.appendChild(d);
      renderBusStrips();
      return;
    }
    for (const inp of audioInputs) {
      const routes = ensureBusRoutes(inp);
      ensureFx(inp);
      const row = document.createElement('div'); row.className='mixer-row';
      row.dataset.inputId = inp.id;
      const left = document.createElement('div');
      const name = document.createElement('div'); name.className='source-name'; name.textContent = inp.name;
      const meta = document.createElement('div'); meta.className='source-meta'; meta.textContent = inp.kindLabel || inp.type;
      left.append(name, meta);

      const ctrls = document.createElement('div'); ctrls.className='mixer-controls';
      const mkBtn = (txt, fn, on=false) => { const b=document.createElement('button'); b.className='btn small ' + (on?'on':''); b.textContent=txt; b.onclick=fn; return b; };
      const mute = mkBtn(inp.muted ? 'Mute' : 'On', ()=>{ inp.muted = !inp.muted; updateMixerGains(); refreshMixer(); }, !inp.muted);
      const solo = mkBtn('Solo', ()=>{ inp.solo = !inp.solo; updateMixerGains(); refreshMixer(); }, !!inp.solo);
      solo.title='Solo — للمراقبة المحلية فقط (لا يؤثر على البث/التسجيل)';
      const afv = mkBtn(inp.afv ? 'AFV' : 'MAN', ()=>{ inp.afv = !inp.afv; refreshMixer(); renderInputs(); }, !!inp.afv);
      afv.title='Audio Follow Video';

      // Bus routing: which mixes this channel feeds (Master / Bus 1 / Bus 2).
      const busWrap = document.createElement('span'); busWrap.className='bus-route';
      const busNames = { master:'M', bus1:'1', bus2:'2' };
      for (const b of state.audio.buses) {
        const bb = document.createElement('button');
        bb.className = 'btn small bus-btn' + (routes[b.id] ? ' on' : '');
        bb.textContent = busNames[b.id] || b.id;
        bb.title = 'إرسال هذه القناة إلى ' + b.name;
        bb.onclick = ()=>{
          routes[b.id] = !routes[b.id];
          routeChannelBuses(inp);
          bb.classList.toggle('on', !!routes[b.id]);
        };
        busWrap.appendChild(bb);
      }

      const fxOpen = state.audio.openFx === inp.id;
      const fxBtn = mkBtn(fxOpen ? 'FX ✓' : 'FX', ()=>{
        state.audio.openFx = fxOpen ? null : inp.id;
        refreshMixer();
      }, fxOpen);
      fxBtn.title = 'فلاتر القناة: HPF/LPF + EQ ثلاثي + Compressor';

      const vol = document.createElement('input'); vol.type='range'; vol.className='vol'; vol.min='0'; vol.max='1.5'; vol.step='0.01'; vol.value=String(inp.volume ?? 1);
      vol.title='مستوى الصوت';
      vol.oninput = (e)=>{ inp.volume = Number(e.target.value); updateMixerGains(); val.textContent = Math.round((inp.volume ?? 1)*100)+'%'; };
      const val = document.createElement('div'); val.style.minWidth='42px'; val.style.textAlign='left'; val.style.color='#9fb0c3'; val.textContent = Math.round((inp.volume ?? 1)*100)+'%';

      const meterWrap = document.createElement('div'); meterWrap.className='meter'; const fill=document.createElement('i'); fill.id='meter_'+inp.id; meterWrap.appendChild(fill);

      // Delay (ms) — lip-sync offset for capture cards / network sources.
      const delayWrap = document.createElement('label');
      delayWrap.className = 'inline delay-wrap';
      delayWrap.style.cssText = 'font-size:11px;color:#9fb0c3;gap:4px';
      delayWrap.textContent = 'تأخير';
      const delayInp = document.createElement('input');
      delayInp.type = 'number'; delayInp.min = '0'; delayInp.max = '2000'; delayInp.step = '10';
      delayInp.style.width = '64px';
      delayInp.value = String(Math.round(clamp(Number(inp.delayMs || 0), 0, 2000)));
      delayInp.title = 'تأخير الصوت بالمللي ثانية لمزامنة الصورة';
      delayInp.oninput = () => { inp.delayMs = clamp(Number(delayInp.value) || 0, 0, 2000); updateMixerGains(); };
      delayWrap.appendChild(delayInp);

      ctrls.append(mute, solo, afv, busWrap, fxBtn, delayWrap, vol, val);
      row.append(left, ctrls, meterWrap);
      els.mixerList.appendChild(row);

      if (fxOpen) els.mixerList.appendChild(buildFxPanel(inp));
    }
    if (state.audio.enabled) updateMixerGains();
    renderBusStrips();
  }

  // ---- Per-channel FX panel (HPF/LPF, 3-band EQ, compressor) ----
  function buildFxPanel(inp){
    const fx = ensureFx(inp);
    const p = document.createElement('div'); p.className = 'fx-panel'; p.dataset.inputId = inp.id;

    const head = document.createElement('div'); head.className = 'fx-head';
    head.innerHTML = '<b>فلاتر:</b> ' + String(inp.name || '').replace(/[<>&]/g, '');
    const close = document.createElement('button'); close.className='btn small'; close.textContent='إغلاق';
    close.onclick = ()=>{ state.audio.openFx = null; refreshMixer(); };
    head.appendChild(close);
    p.appendChild(head);

    const grid = document.createElement('div'); grid.className = 'fx-grid';
    const group = (title) => {
      const g = document.createElement('div'); g.className='fx-group';
      const t = document.createElement('div'); t.className='fx-title'; t.textContent = title;
      g.appendChild(t); grid.appendChild(g); return g;
    };
    const toggleBtn = (parent, label, get, set) => {
      const b = document.createElement('button'); b.className='btn small'+(get()?' on':''); b.textContent=label;
      b.onclick = ()=>{ set(!get()); b.classList.toggle('on', !!get()); applyFx(inp); };
      parent.appendChild(b); return b;
    };
    const slider = (parent, label, min, max, step, get, set, fmt) => {
      const w = document.createElement('label'); w.className='fx-item';
      const t = document.createElement('span'); t.className='fx-label';
      const out = document.createElement('b'); out.textContent = fmt(get());
      t.append(document.createTextNode(label + ' '), out);
      const r = document.createElement('input'); r.type='range';
      r.min=String(min); r.max=String(max); r.step=String(step); r.value=String(get());
      r.oninput = ()=>{ const v = Number(r.value); set(v); out.textContent = fmt(v); applyFx(inp); };
      w.append(t, r); parent.appendChild(w); return w;
    };
    const pct  = v => Math.round(v) + '%';
    const hz   = v => (v >= 1000 ? (v/1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz');
    const dB   = v => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB';
    const ms   = v => (v < 1 ? Math.round(v*1000) + ' ms' : v.toFixed(2) + ' s');

    const gF = group('Filtres (HPF / LPF)');
    const r1 = document.createElement('div'); r1.className='fx-btnrow';
    toggleBtn(r1, 'HPF', ()=>fx.hpf.on, v=>fx.hpf.on=v);
    toggleBtn(r1, 'LPF', ()=>fx.lpf.on, v=>fx.lpf.on=v);
    gF.appendChild(r1);
    slider(gF, 'HPF freq', 20, 1000, 1, ()=>fx.hpf.freq, v=>fx.hpf.freq=v, hz);
    slider(gF, 'LPF freq', 200, 20000, 10, ()=>fx.lpf.freq, v=>fx.lpf.freq=v, hz);

    const gE = group('EQ ثلاثي (Low / Mid / High)');
    slider(gE, 'Low gain',  -12, 12, 0.5, ()=>fx.eq.low.gain,  v=>fx.eq.low.gain=v,  dB);
    slider(gE, 'Low freq',  30, 1000, 5,  ()=>fx.eq.low.freq,  v=>fx.eq.low.freq=v,  hz);
    slider(gE, 'Mid gain',  -12, 12, 0.5, ()=>fx.eq.mid.gain,  v=>fx.eq.mid.gain=v,  dB);
    slider(gE, 'Mid freq',  200, 8000, 10, ()=>fx.eq.mid.freq,  v=>fx.eq.mid.freq=v,  hz);
    slider(gE, 'High gain', -12, 12, 0.5, ()=>fx.eq.high.gain, v=>fx.eq.high.gain=v, dB);
    slider(gE, 'High freq', 2000, 18000, 50, ()=>fx.eq.high.freq, v=>fx.eq.high.freq=v, hz);

    const gC = group('Compressor (لمنع القفزات)');
    const r2 = document.createElement('div'); r2.className='fx-btnrow';
    toggleBtn(r2, 'Comp ON', ()=>fx.comp.on, v=>fx.comp.on=v);
    gC.appendChild(r2);
    slider(gC, 'Threshold', -60, 0, 1,   ()=>fx.comp.thresh,  v=>fx.comp.thresh=v,  dB);
    slider(gC, 'Ratio',     1, 20, 0.5,  ()=>fx.comp.ratio,   v=>fx.comp.ratio=v,   v=>v.toFixed(1) + ':1');
    slider(gC, 'Attack',    0, 1, 0.001, ()=>fx.comp.attack,  v=>fx.comp.attack=v,  ms);
    slider(gC, 'Release',   0, 1, 0.01,  ()=>fx.comp.release, v=>fx.comp.release=v, ms);

    p.appendChild(grid);

    const foot = document.createElement('div'); foot.className='fx-foot';
    const reset = document.createElement('button'); reset.className='btn small danger'; reset.textContent='إعادة الضبط';
    reset.onclick = ()=>{ delete inp.audioFx; ensureFx(inp); applyFx(inp); refreshMixer(); };
    const hintEl = document.createElement('span'); hintEl.className='hint';
    hintEl.textContent = 'القيم المحايدة عند الإيقاف: allpass / 0 dB / 1:1 — لا نقرات ولا إعادة بناء للمخطط.';
    foot.append(reset, hintEl);
    p.appendChild(foot);
    return p;
  }

  // ---- Bus strips: one fader + meter + output routing per mix ----
  function syncStreamBusSelect(){
    const sel = els.streamBusSelect;
    if (!sel) return;
    const buses = (state.audio.enabled && state.audio.buses.length)
      ? state.audio.buses
      : [{ id:'master', name:'Master' }, { id:'bus1', name:'Bus 1' }, { id:'bus2', name:'Bus 2' }];
    const want = state.audio.streamBusId || 'master';
    const sig = buses.map(b=>b.id).join('|');
    if (sel.dataset.sig !== sig) {
      sel.innerHTML = '';
      for (const b of buses) {
        const o = document.createElement('option'); o.value = b.id; o.textContent = b.name; sel.appendChild(o);
      }
      sel.dataset.sig = sig;
    }
    sel.value = buses.some(b=>b.id===want) ? want : 'master';
    sel.onchange = ()=>{
      state.audio.streamBusId = sel.value;
      syncOutputStream();
      renderBusStrips();
    };
  }

  function renderBusStrips(){
    syncStreamBusSelect();
    const wrap = els.busList;
    if (!wrap) return;
    wrap.innerHTML = '';
    if (!state.audio.enabled) {
      const d = document.createElement('div'); d.className='hint';
      d.textContent = 'فعّل محرك الصوت لعرض الـ Buses (Master / Bus 1 / Bus 2).';
      wrap.appendChild(d);
      return;
    }
    for (const b of state.audio.buses) {
      const row = document.createElement('div'); row.className='bus-row'; row.dataset.busId = b.id;
      const nm = document.createElement('div'); nm.className='bus-name';
      nm.innerHTML = '<b>' + b.name + '</b>' + (b.id === 'master' ? ' <small>المزج الرئيسي</small>' : ' <small>مزيج مستقل</small>');

      const mute = document.createElement('button');
      mute.className = 'btn small ' + (b.muted ? '' : 'on');
      mute.textContent = b.muted ? 'Mute' : 'On';
      mute.onclick = ()=>{ b.muted = !b.muted; updateMixerGains(); renderBusStrips(); };

      const vol = document.createElement('input'); vol.type='range'; vol.className='vol';
      vol.min='0'; vol.max='1.5'; vol.step='0.01'; vol.value=String(b.volume);
      vol.disabled = (b.id === 'master');   // master fader lives in the Master box
      vol.oninput = ()=>{ b.volume = Number(vol.value); updateMixerGains(); val.textContent = Math.round(b.volume*100)+'%'; };

      const val = document.createElement('div'); val.className='bus-val';
      val.textContent = Math.round(b.volume*100) + '%';

      const meter = document.createElement('div'); meter.className='meter';
      const fill = document.createElement('i'); fill.id = 'busMeter_' + b.id; meter.appendChild(fill);

      const tag = document.createElement('span'); tag.className='bus-tag';
      tag.textContent = (state.audio.streamBusId === b.id) ? '◀ مصدر البث/التسجيل' : '';
      tag.title = 'هذه النافذة الصوتية تُستخدم في التسجيل والبث ونافذة HDMI';

      row.append(nm, mute, vol, val, meter, tag);
      wrap.appendChild(row);
    }
  }

  const overlayXfOpen = new Set();

  function buildOverlayXfRow(ov){
    const wrap = document.createElement('div');
    wrap.className = 'row wrap';
    wrap.style.cssText = 'gap:6px;margin:-2px 0 10px;padding:6px 8px;border:1px solid #24303f;border-radius:8px;background:#131c26';
    const mk = (label, key, min, max, step, isPct) => {
      const l = document.createElement('label');
      l.className = 'inline';
      l.textContent = label;
      const i = document.createElement('input');
      i.type = 'number'; i.min = String(min); i.max = String(max); i.step = String(step);
      i.style.width = '72px';
      const cur = Number(ov[key] ?? (isPct ? 1 : 0));
      i.value = String(Math.round(cur * (isPct ? 100 : 1)));
      i.oninput = () => {
        const v = Number(i.value) || 0;
        ov[key] = isPct ? clamp(v / 100, 0.05, 8) : clamp(v, -360, 360);
        syncOutputOverlayDom();
      };
      l.appendChild(i);
      return l;
    };
    const mkCrop = (label, key) => {
      const l = document.createElement('label');
      l.className = 'inline';
      l.textContent = label;
      const i = document.createElement('input');
      i.type = 'number'; i.min = '0'; i.max = '95'; i.step = '1'; i.style.width = '64px';
      i.value = String(Math.round(clamp(Number(ov[key]) || 0, 0, 0.95) * 100));
      i.oninput = () => { ov[key] = clamp((Number(i.value) || 0) / 100, 0, 0.95); syncOutputOverlayDom(); };
      l.appendChild(i);
      return l;
    };
    const reset = document.createElement('button');
    reset.className = 'btn small';
    reset.textContent = 'إعادة ضبط';
    reset.onclick = () => {
      ov.zoom = 1; ov.sx = 1; ov.sy = 1; ov.rot = 0;
      ov.cropT = 0; ov.cropR = 0; ov.cropB = 0; ov.cropL = 0;
      renderOverlaysPanel(); syncOutputOverlayDom();
    };
    wrap.append(
      mk('تكبير %', 'zoom', 5, 800, 1, true),
      mk('تمطيط X %', 'sx', 5, 800, 1, true),
      mk('تمطيط Y %', 'sy', 5, 800, 1, true),
      mk('تدوير °', 'rot', -360, 360, 1, false),
      mkCrop('قص علوي %', 'cropT'),
      mkCrop('قص سفلي %', 'cropB'),
      mkCrop('قص يسار %', 'cropL'),
      mkCrop('قص يمين %', 'cropR'),
      reset
    );
    return wrap;
  }

  function renderOverlaysPanel(){
    if (!els.overlaysList) return;
    els.overlaysList.innerHTML = '';
    for (const ov of state.overlays) {
      const row = document.createElement('div');
      row.className = 'overlay-row';
      row.style.display = 'grid';
      row.style.gridTemplateColumns = '80px 1fr auto auto auto auto auto auto auto auto';
      row.style.gap = '6px';
      row.style.alignItems = 'center';
      row.style.marginBottom = '6px';

      const title = document.createElement('div');
      title.className = 'overlay-title';
      title.textContent = 'Overlay ' + ov.id;

      const sel = document.createElement('select');
      const none = document.createElement('option'); none.value=''; none.textContent='(بدون مصدر)'; sel.appendChild(none);
      for (const inp of state.inputs) {
        if (!(inp.hasVideo || inp.type==='image' || inp.type==='browser')) continue;
        const o = document.createElement('option'); o.value = inp.id; o.textContent = inp.name; sel.appendChild(o);
      }
      sel.value = ov.inputId || '';
      sel.onchange = () => { ov.inputId = sel.value; syncOutputOverlayDom(); };

      const geo = document.createElement('span');
      geo.className = 'overlay-geo';
      geo.style.cssText = 'font-size:11px;color:#9fb0c3;direction:ltr;white-space:nowrap;text-align:left';
      geo.textContent = (ov.w && ov.h) ? ((ov.x||0) + ',' + (ov.y||0) + ' · ' + ov.w + '×' + ov.h) : 'Full frame';
      geo.title = 'الموقع والحجم الحالي (X,Y · W×H)';

      const onBtn = document.createElement('button');
      onBtn.className = 'btn small ' + (ov.active ? 'on' : '');
      onBtn.textContent = ov.active ? 'ON' : 'OFF';
      onBtn.onclick = () => { ov.active = !ov.active; renderOverlaysPanel(); syncOutputOverlayDom(); };

      const fitBtn = document.createElement('button');
      fitBtn.className = 'btn small';
      fitBtn.textContent = (ov.fit === 'cover') ? 'Cover' : 'Contain';
      fitBtn.onclick = () => { ov.fit = ov.fit === 'cover' ? 'contain' : 'cover'; renderOverlaysPanel(); };

      const posBtn = document.createElement('button');
      posBtn.className = 'btn small';
      posBtn.textContent = 'إعداد';
      posBtn.title = 'X / Y / Width / Height';
      posBtn.onclick = () => {
        const x = prompt('X', String(ov.x||0)); if (x===null) return;
        const y = prompt('Y', String(ov.y||0)); if (y===null) return;
        const w = prompt('Width', String(ov.w||state.width)); if (w===null) return;
        const h = prompt('Height', String(ov.h||state.height)); if (h===null) return;
        ov.x = Number(x)||0; ov.y = Number(y)||0; ov.w = Math.max(0, Number(w)||0); ov.h = Math.max(0, Number(h)||0);
        renderOverlaysPanel();
        syncOutputOverlayDom();
      };

      const tl = document.createElement('button'); tl.className='btn small'; tl.textContent='TL'; tl.title='أعلى يسار';
      tl.onclick = ()=>{ ov.x=40; ov.y=40; ov.w=Math.round(state.width*0.35); ov.h=Math.round(state.height*0.35); renderOverlaysPanel(); syncOutputOverlayDom(); };
      const br = document.createElement('button'); br.className='btn small'; br.textContent='BR'; br.title='أسفل يمين';
      br.onclick = ()=>{ ov.w=Math.round(state.width*0.35); ov.h=Math.round(state.height*0.35); ov.x=state.width-ov.w-40; ov.y=state.height-ov.h-40; renderOverlaysPanel(); syncOutputOverlayDom(); };
      const full = document.createElement('button'); full.className='btn small'; full.textContent='Full';
      full.title = 'ملء الشاشة (يتبع الدقة تلقائيًا)';
      full.onclick = ()=>{ ov.x=0; ov.y=0; ov.w=0; ov.h=0; renderOverlaysPanel(); syncOutputOverlayDom(); };

      const xfBtn = document.createElement('button');
      xfBtn.className = 'btn small ' + (overlayXfOpen.has(ov.id) ? 'on' : '');
      xfBtn.textContent = 'تحويل';
      xfBtn.title = 'تكبير / تمطيط / تدوير / قص';
      xfBtn.onclick = () => {
        if (overlayXfOpen.has(ov.id)) overlayXfOpen.delete(ov.id); else overlayXfOpen.add(ov.id);
        renderOverlaysPanel();
      };

      row.append(title, sel, geo, onBtn, fitBtn, posBtn, xfBtn, tl, br, full);
      els.overlaysList.appendChild(row);
      if (overlayXfOpen.has(ov.id)) els.overlaysList.appendChild(buildOverlayXfRow(ov));
    }
  }

  function getOverlayInputs(){
    return state.overlays.filter(o => o.active && o.inputId).map(o => ({ ov:o, inp:getInput(o.inputId) })).filter(x=>x.inp);
  }

  function drawOverlaysToCtx(ctx, w, h, opts){
    opts = opts || {};
    for (const {ov, inp} of getOverlayInputs()) {
      const media = inp.el;
      if (!media) continue;
      // Browser inputs are DOM overlays in output window; on control/program canvas draw placeholder box
      if (inp.type === 'browser') {
        if (opts.skipBrowser) continue;      // top canvas: real iframe lives in DOM layer
        const ox=ov.x||0, oy=ov.y||0, ow=ov.w||w, oh=ov.h||h;
        ctx.save();
        beginLayerXf(ctx, ov, ox, oy, ow, oh);
        ctx.strokeStyle = 'rgba(77,163,255,.9)';
        ctx.lineWidth = 3;
        ctx.strokeRect(ox, oy, ow, oh);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(ox, oy, ow, Math.min(48, oh));
        ctx.fillStyle = '#fff';
        ctx.font = '20px sans-serif';
        ctx.fillText('WEB: ' + (inp.name || ''), ox + 10, oy + 30);
        ctx.restore();
        continue;
      }
      if (opts.onlyBrowser) continue; // base canvas: only web-overlay placeholders go here
      const ready = (media.tagName === 'VIDEO') ? (media.readyState >= 2) : (media.complete && (media.naturalWidth||media.width));
      if (!ready) continue;
      ctx.save();
      ctx.globalAlpha = 1;
      drawMediaIn(ctx, media, ov, w, h);
      ctx.restore();
    }
  }

  function applyFadeToBlack(ctx, w, h){
    if (!state.fadeToBlack.active && state.fadeToBlack.level <= 0) return;
    const target = state.fadeToBlack.active ? 1 : 0;
    state.fadeToBlack.level += (target - state.fadeToBlack.level) * 0.18;
    if (Math.abs(target - state.fadeToBlack.level) < 0.01) state.fadeToBlack.level = target;
    if (state.fadeToBlack.level > 0.001) {
      ctx.save();
      ctx.globalAlpha = clamp(state.fadeToBlack.level, 0, 1);
      ctx.fillStyle = '#000';
      ctx.fillRect(0,0,w,h);
      ctx.restore();
    }
  }

  function toggleFadeToBlack(){
    state.fadeToBlack.active = !state.fadeToBlack.active;
    const btn = els.btnFadeToBlack || els.btnFTB;
    if (btn) { btn.textContent = state.fadeToBlack.active ? 'Fade To Black (ON)' : 'Fade To Black'; btn.classList.toggle('on', state.fadeToBlack.active); }
  }

  // Replay: rolling buffer of the last N seconds.
  // IMPORTANT: MediaRecorder writes the EBML header / tracks only in the FIRST chunk
  // of a recording, so chunks from one recording must never be partially discarded —
  // the old prune-from-front approach produced an unplayable file. Instead we seal a
  // COMPLETE recording and start a fresh one; both a sealed clip and an in-progress
  // buffer are then always valid on their own.
  const replay = { chunks: [], recorder: null, mime: '', active: false, enabled: false,
                   maxMs: 30000, sealed: null };
  window.__vmixReplay = replay;   // debug/verification hook

  function replaySpanMs(chunks){
    if (!chunks || chunks.length < 2) return 0;
    return chunks[chunks.length - 1].t - chunks[0].t;
  }

  function updateReplayUi(){
    const btn = els.btnReplayToggle;
    if (btn) {
      btn.textContent = replay.enabled ? 'Replay: يعمل' : 'Replay: متوقف';
      btn.classList.toggle('on', !!replay.enabled);
    }
    const total = replay.enabled ? (replaySpanMs(replay.chunks) || (replay.chunks.length ? 1000 : 0)) : 0;
    if (els.replayMeterFill) els.replayMeterFill.style.width = Math.min(100, (total / replay.maxMs) * 100).toFixed(1) + '%';
    if (els.replayStatus) {
      if (!replay.enabled) setPill(els.replayStatus, 'Replay: متوقف', null);
      else setPill(els.replayStatus,
        'Replay: ' + Math.round(total / 1000) + 'ث مخزّنة' + (replay.sealed ? ' + مقطع كامل' : ''), true);
    }
    if (els.replayLenLabel) els.replayLenLabel.textContent = Math.round(replay.maxMs / 1000) + 'ث';
  }

  function ensureReplayRecorder(){
    if (replay.recorder || !replay.enabled) return;
    let stream;
    try { stream = buildOutputStream(); } catch (e) { console.warn('replay stream failed', e); return; }
    const mimeCandidates = ['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'];
    let mime = ''; for (const m of mimeCandidates){ if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) { mime=m; break; } }
    try {
      const mr = new MediaRecorder(stream, mime ? { mimeType:mime, videoBitsPerSecond: 2500000 } : undefined);
      replay.mime = mime || mr.mimeType || 'video/webm';
      replay.recorder = mr;
      replay.chunks = [];
      mr.ondataavailable = (e)=>{
        if (!e.data || !e.data.size) return;
        replay.chunks.push({ t: Date.now(), blob: e.data });
        if (replaySpanMs(replay.chunks) >= replay.maxMs) sealReplay();
        updateReplayUi();
      };
      mr.start(1000);
      replay.active = true;
    } catch (e) {
      console.warn('replay init failed', e);
      replay.recorder = null; replay.active = false;
    }
    updateReplayUi();
  }

  // Finish the current recording as one complete, playable clip and begin the next.
  function sealReplay(){
    if (replay.chunks.length < 2) return;
    const old = replay.recorder;
    replay.sealed = { chunks: replay.chunks.slice(), mime: replay.mime,
                      spanMs: replaySpanMs(replay.chunks), at: Date.now() };
    replay.chunks = [];
    if (old) {
      old.ondataavailable = null;   // the final flush belongs to the sealed clip
      try { old.stop(); } catch {}
    }
    replay.recorder = null;
    replay.active = false;
    ensureReplayRecorder();
  }

  function setReplayEnabled(on){
    replay.enabled = !!on;
    if (replay.enabled) {
      ensureReplayRecorder();
    } else {
      if (replay.recorder) {
        replay.recorder.ondataavailable = null;
        try { replay.recorder.stop(); } catch {}
      }
      replay.recorder = null; replay.active = false; replay.chunks = [];
    }
    updateReplayUi();
  }

  // Newest complete coverage of the requested window: the live buffer once it is
  // long enough, otherwise the last sealed full recording.
  function bestReplayClip(){
    const liveSpan = replaySpanMs(replay.chunks);
    if (replay.chunks.length >= 2 && liveSpan >= replay.maxMs * 0.85) {
      return { chunks: replay.chunks, mime: replay.mime, spanMs: liveSpan, label: 'current' };
    }
    if (replay.sealed && replay.sealed.chunks.length >= 2) {
      return { chunks: replay.sealed.chunks, mime: replay.sealed.mime, spanMs: replay.sealed.spanMs, label: 'sealed' };
    }
    if (replay.chunks.length >= 2) {
      return { chunks: replay.chunks, mime: replay.mime, spanMs: liveSpan, label: 'current' };
    }
    return null;
  }

  function saveReplayClip(){
    const clip = bestReplayClip();
    if (!clip) { alert('Replay غير جاهز بعد. فعّل Replay وانتظر ' + Math.round(replay.maxMs/1000) + ' ثانية.'); return; }
    const blob = new Blob(clip.chunks.map(c=>c.blob), { type: clip.mime || 'video/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'replay-' + Math.round(clip.spanMs/1000) + 's.webm';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url), 4000);
    setPill(els.replayStatus, 'Replay: حُفظ مقطع ' + Math.round(clip.spanMs/1000) + 'ث', true);
  }

  const mv = { win:null, timer:null, lastPing:0, thumbCanvas:null, thumbCtx:null,
               channel: ('BroadcastChannel' in window) ? new BroadcastChannel('vmix-multiview') : null };

  function buildSceneThumb(scene){
    const TW = 192, TH = 108;
    try {
      if (!mv.thumbCanvas) {
        mv.thumbCanvas = document.createElement('canvas');
        mv.thumbCanvas.width = TW; mv.thumbCanvas.height = TH;
        mv.thumbCtx = mv.thumbCanvas.getContext('2d');
      }
      const c = mv.thumbCtx;
      c.save();
      c.setTransform(1,0,0,1,0,0);
      c.clearRect(0,0,TW,TH);
      // drawSceneToCtx works in logical resolution — scale it down to the thumb
      c.scale(TW / state.width, TH / state.height);
      drawSceneToCtx(c, scene, state.width, state.height, { skipBrowser:true });
      c.restore();
      return mv.thumbCanvas.toDataURL('image/jpeg', 0.5);
    } catch (e) { return null; }
  }

  function multiviewPayload(){
    const pvw = currentPreviewScene(); const pgm = currentProgramScene();
    const isBig = id => (!!pgm && id === pgm.id) || (!!pvw && id === pvw.id);
    return {
      program: pgmComposite.toDataURL('image/jpeg', 0.65),
      preview: pvwComposite.toDataURL('image/jpeg', 0.65),
      scenes: state.scenes.map((s, idx) => ({
        i: idx, id: s.id, name: s.name, layers: s.layers.length,
        pgm: !!pgm && s.id === pgm.id,
        pvw: !!pvw && s.id === pvw.id,
        // PGM/PVW cells are already sent at full quality — skip the cheap thumb
        thumb: isBig(s.id) ? null : buildSceneThumb(s)
      })),
      inputs: state.inputs.map((i, idx) => ({
        i: idx, name: i.name, type: i.type, hasVideo: !!i.hasVideo, hasAudio: !!i.hasAudio,
        muted: !!i.muted, inPreview: sceneHasInput(state.previewSceneId, i.id),
        inProgram: sceneHasInput(state.programSceneId, i.id)
      })),
      overlays: state.overlays.map(o => ({ id:o.id, active:!!o.active })),
      meta: {
        recording: !!state.recording.active, streaming: !!state.streaming.active,
        transition: state.transition.type, ftb: !!state.fadeToBlack.active,
        w: state.width, h: state.height, fps: state.fps,
        audioOn: !!state.audio.enabled, updatedAt: Date.now()
      }
    };
  }

  function startMultiviewFeed(){
    if (mv.timer) return;
    mv.timer = setInterval(() => {
      const opened = mv.win && !mv.win.closed;
      // stop burning CPU once nobody is watching
      if (!opened && Date.now() - mv.lastPing > 8000) {
        clearInterval(mv.timer); mv.timer = null; mv.win = null; return;
      }
      let payload;
      try { payload = multiviewPayload(); } catch (e) { return; }
      const msg = { type:'vmix-multiview', payload };
      if (opened) { try { mv.win.postMessage(msg, '*'); } catch (e) {} }
      if (mv.channel) { try { mv.channel.postMessage(msg); } catch (e) {} }
    }, 750);
  }

  function openMultiview(){
    const win = window.open('multiview.html', 'vmix_multiview_' + Date.now(), 'popup=yes,width=1500,height=920');
    if (!win) { alert('المتصفح منع النافذة المنبثقة. يمكنك فتح multiview.html يدويًا في تبويب آخر.'); }
    mv.win = win || null;
    mv.lastPing = Date.now();
    startMultiviewFeed();
  }

  function syncOutputOverlayDom(){
    if (!state.outputApi) return;
    const items = [];
    for (const {ov, inp} of getOverlayInputs()) {
      if (inp.type !== 'browser' || !inp.url) continue;
      items.push({ id:'ov'+ov.id, x:ov.x||0, y:ov.y||0, w:ov.w||state.width, h:ov.h||state.height, url:toEmbeddableUrl(inp.url), name:inp.name||'Web', xf: layerXfCss(ov, 1) });
    }
    const pgm = currentProgramScene();
    if (pgm) {
      for (const layer of pgm.layers) {
        if (!layer.visible || layer.type !== 'input') continue;
        const inp = getInput(layer.inputId);
        if (!inp || inp.type !== 'browser' || !inp.url) continue;
        items.push({ id:'ly'+layer.id, x:layer.x||0, y:layer.y||0, w:layer.w||state.width, h:layer.h||state.height, url:toEmbeddableUrl(inp.url), name:inp.name||'Web', xf: layerXfCss(layer, 1) });
      }
    }
    state.outputApi.setOverlayItems(items);
  }

  // Render real web pages (YouTube/browser sources) as DOM iframes on top of a canvas.
  function syncSceneDomLayers(containerId, canvas, scene){
    const container = $(containerId);
    if (!container || !canvas) return;
    const cw = canvas.clientWidth || container.clientWidth || state.width;
    const scale = cw / (canvas.width || state.width);
    const wanted = new Map();
    if (scene) {
      for (const layer of scene.layers) {
        if (!layer.visible || layer.type !== 'input') continue;
        const inp = getInput(layer.inputId);
        if (!inp || inp.type !== 'browser' || !inp.url) continue;
        wanted.set(layer.id, { url: toEmbeddableUrl(inp.url), x: layer.x||0, y: layer.y||0, w: layer.w||state.width, h: layer.h||state.height, op: clamp(layer.opacity ?? 1, 0, 1), xf: layerXfCss(layer, scale) });
      }
    }
    const existing = new Map();
    for (const child of Array.from(container.children)) existing.set(child.dataset.layerId, child);
    for (const [id, el] of existing) if (!wanted.has(id)) el.remove();
    const elsById = new Map();
    for (const [id, item] of wanted) {
      let el = existing.get(id);
      if (!el) {
        el = document.createElement('iframe');
        el.dataset.layerId = id;
        el.setAttribute('sandbox','allow-same-origin allow-scripts allow-forms allow-popups allow-presentation');
        el.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
        el.style.pointerEvents = 'auto';
        el.addEventListener('load', () => { el.dataset.state = 'ok'; });
        el.src = item.url;
        el.dataset.url = item.url;
        container.appendChild(el);
      } else if (el.dataset.url !== item.url) {
        el.dataset.url = item.url;
        el.src = item.url;
      }
      elsById.set(id, el);
      const sig = [Math.round(item.x*scale), Math.round(item.y*scale), Math.round(item.w*scale), Math.round(item.h*scale), item.op, item.xf.transform, item.xf.clipPath].join(',');
      if (el._sig === sig) continue;
      el._sig = sig;
      el.style.left = (item.x * scale) + 'px';
      el.style.top = (item.y * scale) + 'px';
      el.style.width = (item.w * scale) + 'px';
      el.style.height = (item.h * scale) + 'px';
      el.style.opacity = String(item.op);
      el.style.transformOrigin = 'center center';
      el.style.transform = item.xf.transform || '';
      el.style.clipPath = item.xf.clipPath || '';
    }
    // keep iframe stacking identical to layer order (only reorder when it changed —
    // re-inserting an iframe would reload it)
    const curOrder = Array.from(container.children).map(c => c.dataset.layerId).filter(id => wanted.has(id)).join('|');
    const wantOrder = Array.from(wanted.keys()).join('|');
    if (curOrder !== wantOrder) {
      for (const id of wanted.keys()) { const el = elsById.get(id); if (el) container.appendChild(el); }
    }
  }

  function clearCanvas(ctx, w, h){
    ctx.save();
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.fillStyle = '#000';
    ctx.fillRect(0,0,w,h);
    ctx.restore();
  }

  function drawContain(ctx, media, x, y, w, h){
    const mw = media.videoWidth || media.naturalWidth || media.width || 0;
    const mh = media.videoHeight || media.naturalHeight || media.height || 0;
    if (!mw || !mh) return;
    const scale = Math.min(w / mw, h / mh);
    const dw = mw * scale;
    const dh = mh * scale;
    const dx = x + (w - dw) / 2;
    const dy = y + (h - dh) / 2;
    ctx.drawImage(media, dx, dy, dw, dh);
  }

  function drawCover(ctx, media, x, y, w, h){
    const mw = media.videoWidth || media.naturalWidth || media.width || 0;
    const mh = media.videoHeight || media.naturalHeight || media.height || 0;
    if (!mw || !mh) return;
    const scale = Math.max(w / mw, h / mh);
    const sw = w / scale;
    const sh = h / scale;
    const sx = (mw - sw) / 2;
    const sy = (mh - sh) / 2;
    ctx.drawImage(media, sx, sy, sw, sh, x, y, w, h);
  }

  // ---------- Layer transform: zoom / squeeze / crop / rotate ----------
  // Every layer-ish object (scene layer, overlay) may carry:
  //   zoom (uniform scale), sx / sy (squeeze multipliers), rot (degrees),
  //   cropT / cropR / cropB / cropL (fractions of the layer box, clipped),
  //   x / y (position), w / h (box size) and z handled as stack order.
  // One code path draws media for canvas and mirrors the same numbers to CSS
  // for DOM iframes, so what the user sees is what gets recorded/streamed.
  function layerCropOf(o){
    const c = (v) => clamp(Number(v) || 0, 0, 0.95);
    return { t: c(o.cropT), r: c(o.cropR), b: c(o.cropB), l: c(o.cropL) };
  }
  function layerXfOf(o){
    return {
      zoom: clamp(Number(o.zoom ?? 1) || 1, 0.05, 8),
      sx: clamp(Number(o.sx ?? 1) || 1, 0.05, 8),
      sy: clamp(Number(o.sy ?? 1) || 1, 0.05, 8),
      rot: clamp(Number(o.rot) || 0, -360, 360)
    };
  }
  function hasLayerXf(o){
    const x = layerXfOf(o), c = layerCropOf(o);
    return x.zoom !== 1 || x.sx !== 1 || x.sy !== 1 || x.rot !== 0 ||
      c.t > 0 || c.r > 0 || c.b > 0 || c.l > 0;
  }
  // Applies crop (as a clip) + rotate/scale around the box centre.
  function beginLayerXf(ctx, o, x, y, w, h){
    const c = layerCropOf(o);
    if (c.t || c.r || c.b || c.l){
      ctx.beginPath();
      ctx.rect(x + w * c.l, y + h * c.t, Math.max(1, w * (1 - c.l - c.r)), Math.max(1, h * (1 - c.t - c.b)));
      ctx.clip();
    }
    const xf = layerXfOf(o);
    if (xf.rot || xf.zoom !== 1 || xf.sx !== 1 || xf.sy !== 1){
      const cx = x + w / 2, cy = y + h / 2;
      ctx.translate(cx, cy);
      if (xf.rot) ctx.rotate(xf.rot * Math.PI / 180);
      if (xf.zoom !== 1 || xf.sx !== 1 || xf.sy !== 1) ctx.scale(xf.zoom * xf.sx, xf.zoom * xf.sy);
      ctx.translate(-cx, -cy);
    }
  }
  // Draws a drawable (video/img/canvas) into its layer box honouring fit + transform.
  function drawMediaIn(ctx, media, o, frameW, frameH){
    const x = Number(o.x) || 0, y = Number(o.y) || 0;
    const w = Number(o.w) || frameW, h = Number(o.h) || frameH;
    ctx.save();
    beginLayerXf(ctx, o, x, y, w, h);
    if ((o.fit || 'contain') === 'cover') drawCover(ctx, media, x, y, w, h);
    else drawContain(ctx, media, x, y, w, h);
    ctx.restore();
  }
  // Same transform as a CSS string, for DOM iframes living above the canvas.
  function layerXfCss(o, scale){
    const xf = layerXfOf(o), c = layerCropOf(o);
    const parts = [];
    if (xf.rot) parts.push('rotate(' + xf.rot + 'deg)');
    if (xf.zoom !== 1 || xf.sx !== 1 || xf.sy !== 1) parts.push('scale(' + (xf.zoom * xf.sx).toFixed(4) + ',' + (xf.zoom * xf.sy).toFixed(4) + ')');
    const out = {
      transform: parts.length ? parts.join(' ') : '',
      clipPath: (c.t || c.r || c.b || c.l)
        ? 'inset(' + (c.t * 100).toFixed(2) + '% ' + (c.r * 100).toFixed(2) + '% ' + (c.b * 100).toFixed(2) + '% ' + (c.l * 100).toFixed(2) + '%)'
        : ''
    };
    return out;
  }

  // ---------- Chroma Key ----------
  // Offscreen keyed-frame cache: keyed once per layer per render tick, so Preview,
  // Program and transitions all reuse the same processed pixels.
  const keyedCache = new Map(); // layerId -> {canvas, ctx, pw, ph, tick, src}

  function chromaOf(layer){
    if (!layer.chroma) layer.chroma = { on:false, color:'#00b140', sim:0.3, smooth:0.15, spill:true };
    return layer.chroma;
  }

  function parseHexColor(hex, fallback){
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex||'').trim());
    if (!m) return fallback;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }

  // Key by chroma distance (Cb/Cr) with a saturation guard so grey/white pixels
  // (text, borders, shirts) are never punched out, plus optional spill suppression.
  function applyChromaKey(img, cfg){
    const d = img.data;
    const [kr, kg, kb] = parseHexColor(cfg.color, [0, 177, 64]);
    const kCb = 128 - 0.168736*kr - 0.331264*kg + 0.5*kb;
    const kCr = 128 + 0.5*kr - 0.418688*kg - 0.081312*kb;
    const sim = clamp(Number(cfg.sim ?? 0.3), 0, 1);
    const smooth = clamp(Number(cfg.smooth ?? 0.15), 0.01, 1);
    const t0 = sim * 200;              // distance below this = fully transparent
    const t1 = t0 + Math.max(6, smooth * 200);
    const t0sq = t0 * t0, t1sq = t1 * t1; // compare squared distances: no sqrt in the hot path
    const despill = cfg.spill !== false;
    const keyMax = kr > kg ? (kr > kb ? kr : kb) : (kg > kb ? kg : kb);
    const useG = kg === keyMax;
    const useB = !useG && kb === keyMax;
    for (let i = 0; i < d.length; i += 4){
      const r = d[i], g = d[i+1], b = d[i+2];
      const maxc = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minc = r < g ? (r < b ? r : b) : (g < b ? g : b);
      if (maxc - minc < 24) continue; // low saturation: never key it out
      const dcb = (128 - 0.168736*r - 0.331264*g + 0.5*b) - kCb;
      const dcr = (128 + 0.5*r - 0.418688*g - 0.081312*b) - kCr;
      const dsq = dcb*dcb + dcr*dcr;
      if (dsq < t1sq){
        const a = dsq <= t0sq ? 0 : (Math.sqrt(dsq) - t0) / (t1 - t0);
        const na = (a * 255) | 0;
        if (na < d[i+3]) d[i+3] = na;
      }
      if (despill){
        if (useG){ const lim = r > b ? r : b; if (g > lim) d[i+1] = lim; }
        else if (useB){ const lim = r > g ? r : g; if (b > lim) d[i+2] = lim; }
        else { const lim = g > b ? g : b; if (r > lim) d[i] = lim; }
      }
    }
    return img;
  }

  // GPU chroma keyer: one shared WebGL context, keyed straight into a canvas that
  // the normal draw path blits. Falls back to the CPU loop above when unavailable.
  const glKey = { gl:null, canvas:null, prog:null, tex:null, buf:null, ok:false, failed:false, lost:false, loseExt:null, u:{}, cache:new Map(), lastErr:'', usedGpu:false, lastMs:0 };
  let keyMediaSeq = 0;
  window.__vmixChroma = glKey; // debug/support hook: which keyer path is active

  const GL_VS = 'attribute vec2 aPos; varying vec2 vUV;' +
    'void main(){ vUV = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }';

  const GL_FS = [
    'precision mediump float;',
    'varying vec2 vUV;',
    'uniform sampler2D uTex;',
    'uniform vec2 uKeyCbCr;',
    'uniform vec2 uRange;',      // (t0, t1) chroma-distance thresholds
    'uniform vec3 uDespill;',    // (useG, useB, enabled)
    'void main(){',
    '  vec4 s = texture2D(uTex, vUV);',
    '  vec3 c = s.rgb * 255.0;',
    '  float mx = max(c.r, max(c.g, c.b));',
    '  float mn = min(c.r, min(c.g, c.b));',
    '  if (mx - mn < 24.0) { gl_FragColor = vec4(s.rgb, s.a); return; }',
    '  float cb = 128.0 - 0.168736*c.r - 0.331264*c.g + 0.5*c.b;',
    '  float cr = 128.0 + 0.5*c.r - 0.418688*c.g - 0.081312*c.b;',
    '  float dcb = cb - uKeyCbCr.x;',
    '  float dcr = cr - uKeyCbCr.y;',
    '  float dsq = dcb*dcb + dcr*dcr;',
    '  float t0 = uRange.x, t1 = uRange.y;',
    '  float a = dsq <= t0*t0 ? 0.0 : (dsq >= t1*t1 ? 1.0 : (sqrt(dsq) - t0) / max(t1 - t0, 0.0001));',
    '  if (uDespill.z > 0.5) {',
    '    if (uDespill.x > 0.5) { float lim = max(c.r, c.b); if (c.g > lim) c.g = lim; }',
    '    else if (uDespill.y > 0.5) { float lim = max(c.r, c.g); if (c.b > lim) c.b = lim; }',
    '    else { float lim = max(c.g, c.b); if (c.r > lim) c.r = lim; }',
    '  }',
    '  gl_FragColor = vec4(c / 255.0, min(s.a, a));',
    '}'
  ].join('\n');

  function initGlKey(){
    if (glKey.failed) return false;
    if (glKey.ok) return true;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 16; canvas.height = 16;
      const gl = canvas.getContext('webgl', { alpha:true, premultipliedAlpha:false, preserveDrawingBuffer:true, antialias:false });
      if (!gl) throw new Error('no webgl');
      function sh(type, src){
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
        return s;
      }
      const prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, GL_VS));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, GL_FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'aPos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      glKey.gl = gl; glKey.canvas = canvas; glKey.prog = prog; glKey.tex = tex;
      glKey.buf = buf; glKey.ok = true;
      // kept for support/recovery: getExtension() returns null on a lost context,
      // so the extension handle must be captured while healthy.
      glKey.loseExt = gl.getExtension('WEBGL_lose_context');
      glKey.u = {
        tex: gl.getUniformLocation(prog, 'uTex'),
        key: gl.getUniformLocation(prog, 'uKeyCbCr'),
        range: gl.getUniformLocation(prog, 'uRange'),
        despill: gl.getUniformLocation(prog, 'uDespill')
      };
      // GPU resets (driver crash, sleep/wake, tab GPU eviction) kill the context
      // silently — without this the keyer would output garbage forever.
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();               // required, otherwise restore never happens
        glKey.lost = true; glKey.ok = false;
        glKey.cache.clear();
        console.warn('chroma: WebGL context lost — CPU fallback until restored');
      });
      canvas.addEventListener('webglcontextrestored', () => {
        // Rebuild on a fresh context instead of relying on resource-restoration
        // semantics (which differ across browsers/drivers).
        glKey.lost = false; glKey.ok = false; glKey.failed = false;
        glKey.cache.clear();
        initGlKey();
        console.log('chroma: WebGL context restored — GPU keyer active');
      });
      return true;
    } catch (e) {
      glKey.failed = true;
      console.warn('chroma: WebGL keyer unavailable, using CPU path', e);
      return false;
    }
  }

  // Returns a canvas holding the keyed frame, or null if the GPU path can't be used
  // for this source (e.g. cross-origin/tainted media) so the caller can fall back.
  function keyFrameGL(media, cfg, pw, ph){
    if (glKey.lost) return null;          // GPU context gone → CPU path until restored
    if (!initGlKey()) return null;
    const gl = glKey.gl;
    if (gl.isContextLost && gl.isContextLost()) { glKey.lost = true; glKey.ok = false; return null; }
    const [kr, kg, kb] = parseHexColor(cfg.color, [0, 177, 64]);
    const kCb = 128 - 0.168736*kr - 0.331264*kg + 0.5*kb;
    const kCr = 128 + 0.5*kr - 0.418688*kg - 0.081312*kb;
    const sim = clamp(Number(cfg.sim ?? 0.3), 0, 1);
    const smooth = clamp(Number(cfg.smooth ?? 0.15), 0.01, 1);
    const t0 = sim * 200;
    const t1 = t0 + Math.max(6, smooth * 200);
    const keyMax = kr > kg ? (kr > kb ? kr : kb) : (kg > kb ? kg : kb);
    const sig = cfg.color + '|' + cfg.sim + '|' + cfg.smooth + '|' + (cfg.spill !== false);
    const src = media.tagName === 'VIDEO' ? media.currentTime : 'img';
    // One output canvas per media element: Preview, Program and transitions can then
    // blit the same keyed frame without clobbering each other's pixels.
    const mid = media.__vmixKeyId || (media.__vmixKeyId = ++keyMediaSeq);
    let e = glKey.cache.get(mid);
    if (!e || e.pw !== pw || e.ph !== ph){
      const canvas = document.createElement('canvas');
      canvas.width = pw; canvas.height = ph;
      e = { canvas, pw, ph, tick:-1, sig:null, src:null };
      glKey.cache.set(mid, e);
    }
    if (glKey.canvas.width !== pw || glKey.canvas.height !== ph){ glKey.canvas.width = pw; glKey.canvas.height = ph; }
    if (e.tick === state.renderTick && e.sig === sig && e.src === src){ glKey.usedGpu = true; return e.canvas; }
    const t0ms = performance.now();
    try {
      gl.viewport(0, 0, pw, ph);
      gl.useProgram(glKey.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, glKey.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, media);
      gl.uniform1i(glKey.u.tex, 0);
      gl.uniform2f(glKey.u.key, kCb, kCr);
      gl.uniform2f(glKey.u.range, t0, t1);
      gl.uniform3f(glKey.u.despill, kg === keyMax ? 1 : 0, (kg !== keyMax && kb === keyMax) ? 1 : 0, cfg.spill !== false ? 1 : 0);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      const out = e.canvas.getContext('2d');
      out.clearRect(0, 0, pw, ph);
      out.drawImage(glKey.canvas, 0, 0);
      e.tick = state.renderTick;
      e.sig = sig;
      e.src = src;
      glKey.usedGpu = true;
      glKey.lastMs = Math.round((performance.now() - t0ms) * 10) / 10;
      return e.canvas;
    } catch (err) {
      // Per-source failure (e.g. cross-origin media blocks texImage2D) — fall back to
      // the CPU path for this frame instead of disabling the GPU keyer for good.
      const msg = String(err && err.message || err);
      if (msg !== glKey.lastErr){ glKey.lastErr = msg; console.warn('chroma: GPU key unavailable, using CPU path:', msg); }
      return null;
    }
  }

  function drawChromaLayer(ctx, media, layer, w, h){
    const mw = media.videoWidth || media.naturalWidth || media.width || 0;
    const mh = media.videoHeight || media.naturalHeight || media.height || 0;
    if (!mw || !mh) return false;
    const cfg = chromaOf(layer);
    const MAXW = 1280; // processing cap: keeps the keying loop real-time
    const scale = Math.min(1, MAXW / mw);
    const pw = Math.max(1, Math.round(mw * scale));
    const ph = Math.max(1, Math.round(mh * scale));

    // GPU path — per-frame, no readback, no cache needed.
    const gpu = keyFrameGL(media, cfg, pw, ph);
    if (gpu){
      drawMediaIn(ctx, gpu, layer, w, h);
      return true;
    }

    // CPU fallback (also used when the source is tainted / WebGL unavailable)
    glKey.usedGpu = false;
    let e = keyedCache.get(layer.id);
    if (!e || e.pw !== pw || e.ph !== ph){
      const canvas = document.createElement('canvas');
      canvas.width = pw; canvas.height = ph;
      e = { canvas, ctx: canvas.getContext('2d', { willReadFrequently:true }), pw, ph, src:null, sig:null };
      keyedCache.set(layer.id, e);
    }
    // Re-key only when the source frame or the key parameters actually changed.
    // A paused video / static image therefore costs nothing after the first frame.
    const src = media.tagName === 'VIDEO' ? media.currentTime : 'img';
    const sig = cfg.color + '|' + cfg.sim + '|' + cfg.smooth + '|' + (cfg.spill !== false);
    if (e.src !== src || e.sig !== sig){
      e.ctx.clearRect(0, 0, pw, ph);
      try { e.ctx.drawImage(media, 0, 0, pw, ph); } catch { return false; }
      let img;
      try { img = e.ctx.getImageData(0, 0, pw, ph); } catch { return false; }
      applyChromaKey(img, cfg);
      e.ctx.putImageData(img, 0, 0);
      e.src = src;
      e.sig = sig;
    }
    drawMediaIn(ctx, e.canvas, layer, w, h);
    return true;
  }

  function roundRect(ctx,x,y,w,h,r){ ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }
  function wrapText(ctx, text, x, y, maxWidth, lineHeight){
    const words = String(text).split(/\s+/);
    const lines = [];
    let line = '';
    for (const word of words) {
      const test = line ? (line + ' ' + word) : word;
      if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = word; }
      else line = test;
    }
    if (line) lines.push(line);
    const startY = y - ((lines.length-1)*lineHeight)/2;
    lines.forEach((ln,i)=> ctx.fillText(ln, x, startY + i*lineHeight));
  }

  // Index of the first visible web/browser layer. Canvas layers below it render on the
  // base canvas, layers above it render on the top canvas — so DOM iframes (web sources)
  // are sandwiched at their real z-position instead of always covering everything.
  function browserLayerSplit(scene){
    if (!scene) return -1;
    let min = -1;
    scene.layers.forEach((l, i) => {
      if (!l.visible || l.type !== 'input') return;
      const inp = getInput(l.inputId);
      if (inp && inp.type === 'browser') { if (min < 0 || i < min) min = i; }
    });
    return min;
  }

  function drawSceneToCtx(ctx, scene, w, h, opts){
    opts = opts || {};
    const from = opts.from ?? 0;
    const to = opts.to ?? Infinity;
    if (opts.clear !== false) clearCanvas(ctx,w,h);
    if (!scene) return;
    scene.layers.forEach((layer, li) => {
      if (li < from || li > to) return;
      if (!layer.visible) return;
      ctx.save();
      ctx.globalAlpha = clamp(layer.opacity ?? 1, 0, 1);
      if (layer.type === 'input') {
        const inp = getInput(layer.inputId);
        if (inp && inp.type === 'browser') {
          if (opts.skipBrowser) { ctx.restore(); return; }
          const x=layer.x||0, y=layer.y||0, lw=layer.w||w, lh=layer.h||h;
          ctx.save();
          beginLayerXf(ctx, layer, x, y, lw, lh);
          ctx.strokeStyle = 'rgba(77,163,255,.9)';
          ctx.lineWidth = 3;
          ctx.strokeRect(x,y,lw,lh);
          ctx.fillStyle = 'rgba(20,30,45,0.75)';
          ctx.fillRect(x,y,lw,lh);
          ctx.fillStyle = '#d8e6f7';
          ctx.font = '24px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('Web/YouTube: ' + (inp.name || ''), x + lw/2, y + lh/2);
          ctx.textAlign = 'start';
          ctx.textBaseline = 'alphabetic';
          ctx.restore();
        } else if (inp && inp.el) {
          const media = inp.el;
          const ready = (media.tagName === 'VIDEO') ? (media.readyState >= 2) : (media.complete && (media.naturalWidth||media.width));
          if (ready) {
            const useKey = layer.type === 'input' && layer.chroma && layer.chroma.on && inp.type !== 'browser';
            if (!(useKey && drawChromaLayer(ctx, media, layer, w, h))) {
              drawMediaIn(ctx, media, layer, w, h);
            }
          }
        }
      } else if (layer.type === 'text') {
        const x=layer.x||0, y=layer.y||0, lw=layer.w||400, lh=layer.h||100;
        ctx.save();
        beginLayerXf(ctx, layer, x, y, lw, lh);
        if (layer.bg) { ctx.fillStyle = layer.bg; roundRect(ctx,x,y,lw,lh,10); ctx.fill(); }
        ctx.fillStyle = layer.color || '#fff';
        ctx.font = `${layer.fontSize || 48}px sans-serif`;
        ctx.textAlign = layer.align || 'center';
        ctx.textBaseline = 'middle';
        const tx = (layer.align==='left') ? x + 20 : (layer.align==='right') ? (x+lw-20) : (x+lw/2);
        wrapText(ctx, layer.text||'', tx, y+lh/2, lw-40, (layer.fontSize||48)*1.25);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
        ctx.restore();
      } else if (layer.type === 'gt') {
        ctx.save();
        drawGtLayer(ctx, layer, w, h, opts.now || performance.now());
        ctx.restore();
      }
      ctx.restore();
    });
  }

  // ==========================================================================
  //  Render engine telemetry + watchdog (stability)
  // ==========================================================================
  const engine = {
    frames: 0, lastTickAt: performance.now(),
    fps: 0, msRing: new Array(60).fill(0), msIdx: 0,
    consecutiveErrs: 0, lastErr: '', loopGen: 0
  };
  window.__vmixEngine = engine;   // debug/support hook

  function showErrBox(msg){
    const p = document.getElementById('__errbox');
    if (!p) { console.warn(msg); return; }
    p.style.display = 'block';
    p.textContent = msg;
  }

  function renderFrame(){
    const t0 = performance.now();
    state.renderTick = (state.renderTick||0) + 1;
    const w = state.width, h = state.height;
    const now = performance.now();

    if (!renderFrame._hiQ) {
      renderFrame._hiQ = true;
      // better resampling for big sources being downscaled (GPU-side in Skia)
      for (const c of [previewCtx, programCtx, previewTopCtx, programTopCtx, pvwCompositeCtx, pgmCompositeCtx]) {
        try { c.imageSmoothingQuality = 'high'; } catch {}
      }
    }

    for (const c of [els.previewCanvas, els.programCanvas, els.previewTopCanvas, els.programTopCanvas, pvwComposite, pgmComposite]) {
      if (c && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; }
    }

    const pvw = currentPreviewScene();
    const pgm = currentProgramScene();

    // ---- Preview: layers below the first web layer -> base canvas,
    //      web layer -> DOM iframe, layers above it -> top canvas (correct z-order).
    const pvwSplit = browserLayerSplit(pvw);
    drawSceneToCtx(previewCtx, pvw, w, h, { to: pvwSplit < 0 ? Infinity : pvwSplit - 1 });
    drawOverlaysToCtx(previewCtx, w, h, { onlyBrowser: true });
    if (previewTopCtx) {
      previewTopCtx.clearRect(0, 0, w, h);
      if (pvwSplit >= 0) drawSceneToCtx(previewTopCtx, pvw, w, h, { from: pvwSplit, clear: false, skipBrowser: true });
      drawOverlaysToCtx(previewTopCtx, w, h, { skipBrowser: true });
    }
    syncSceneDomLayers('previewDomLayers', els.previewCanvas, pvw);

    // ---- Program
    const pgmSplit = browserLayerSplit(pgm);
    const inTransition = !!renderTransition(programCtx, now, w, h);
    const tb = (!inTransition && state.tbar > 0) ? clamp(state.tbar, 0, 1) : 0;
    if (!inTransition) drawSceneToCtx(programCtx, pgm, w, h, { to: pgmSplit < 0 ? Infinity : pgmSplit - 1 });
    drawOverlaysToCtx(programCtx, w, h, { onlyBrowser: true });
    if (programTopCtx) {
      programTopCtx.clearRect(0, 0, w, h);
      if (!inTransition && pgmSplit >= 0) drawSceneToCtx(programTopCtx, pgm, w, h, { from: pgmSplit, clear: false, skipBrowser: true });
      drawOverlaysToCtx(programTopCtx, w, h, { skipBrowser: true });
    }
    // T-Bar: crossfade the live Program canvas with the Preview canvas by hand.
    if (tb > 0) {
      programCtx.save(); programCtx.globalAlpha = tb; programCtx.drawImage(els.previewCanvas, 0, 0); programCtx.restore();
      if (programTopCtx) {
        programTopCtx.save(); programTopCtx.globalAlpha = tb; programTopCtx.drawImage(els.previewTopCanvas, 0, 0); programTopCtx.restore();
      }
    }
    if (programTopCtx) applyFadeToBlack(programTopCtx, w, h);
    syncSceneDomLayers('programDomLayers', els.programCanvas, inTransition ? currentPreviewScene() : (tb >= 0.5 ? pvw : pgm));
    if (state.outputApi && (state.renderTick % 15) === 0) syncOutputOverlayDom();

    // ---- Composites for recording / streaming / replay / multiview thumbnails.
    // Skipped entirely when nothing consumes them — two full-frame drawImage per
    // tick is the largest constant cost of the loop.
    if (mv.timer) {
      pvwCompositeCtx.drawImage(els.previewCanvas, 0, 0);
      if (previewTopCtx) pvwCompositeCtx.drawImage(els.previewTopCanvas, 0, 0);
    }
    if (state.recording.active || state.streaming.active || replay.enabled || mv.timer) {
      pgmCompositeCtx.drawImage(els.programCanvas, 0, 0);
      if (programTopCtx) pgmCompositeCtx.drawImage(els.programTopCanvas, 0, 0);
    }

    if (state.audio.enabled) {
      if ((state.renderTick % 10) === 0) updateMixerGains();
      updateMeters();
    }
    if ((state.renderTick % 6) === 0) updateDockThumbs();

    // engine stats for the HUD / watchdog
    engine.msRing[engine.msIdx] = performance.now() - t0;
    engine.msIdx = (engine.msIdx + 1) % engine.msRing.length;
    engine.frames++;
    engine.lastTickAt = performance.now();
  }

  function startLoop(){
    const gen = ++engine.loopGen;
    let lastErrAt = 0;
    function tick(){
      if (gen !== engine.loopGen) return;   // a watchdog restart superseded this loop
      try { renderFrame(); engine.consecutiveErrs = 0; }
      catch (e) {
        // never let one bad frame kill the render loop (screen would freeze)
        engine.consecutiveErrs++;
        engine.lastErr = String((e && e.message) || e);
        const now = Date.now();
        if (now - lastErrAt > 3000) {
          lastErrAt = now;
          console.error('renderFrame error:', e);
          if (engine.consecutiveErrs >= 10) showErrBox('محرك الرسم يفشل باستمرار: ' + engine.lastErr);
        }
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  function startEngineMonitor(){
    if (startEngineMonitor._done) return;
    startEngineMonitor._done = true;

    // Watchdog: rAF stalls (GPU hang, driver reset) would freeze the screen
    // silently. Restart the loop when it stops ticking while the tab is visible.
    document.addEventListener('visibilitychange', ()=>{ engine.lastTickAt = performance.now(); });
    setInterval(()=>{
      if (document.visibilityState !== 'visible') return;
      const gap = performance.now() - engine.lastTickAt;
      if (gap > 4000) {
        engine.lastTickAt = performance.now();
        startLoop();
        const msg = 'توقّف محرّك الرسم ' + Math.round(gap/1000) + 'ث — أُعيد تشغيله تلقائيًا.';
        showErrBox(msg);
        setTimeout(()=>{ const p = document.getElementById('__errbox'); if (p && p.textContent === msg) p.style.display = 'none'; }, 6000);
      }
    }, 2000);

    // Engine HUD: fps + avg frame ms + GPU/CPU chroma state, refreshed 1/s
    let lastFrames = 0, lastAt = performance.now();
    setInterval(()=>{
      const t = performance.now();
      const dt = Math.max(1, t - lastAt);
      engine.fps = (engine.frames - lastFrames) * 1000 / dt;
      lastFrames = engine.frames; lastAt = t;
      let sum = 0, n = 0;
      for (const v of engine.msRing) if (v > 0) { sum += v; n++; }
      const ms = n ? sum / n : 0;
      const gl = glKey.failed ? 'CPU' : glKey.lost ? 'GPU مفقود' : (glKey.ok ? ('GPU' + (glKey.lastMs ? ' ' + glKey.lastMs + 'ms' : '')) : '—');
      if (els.perfStat) {
        // Compact chip: just the frame rate; details live in the tooltip so
        // the header stays one short line. A background tab throttles rAF, so
        // don't scream "red" at a number that isn't a real slowdown.
        if (document.hidden) {
          els.perfStat.textContent = '⚡ —';
          els.perfStat.title = 'المحرك متوقف مؤقتًا (التبويب غير مرئي)';
          els.perfStat.classList.remove('bad');
        } else {
          els.perfStat.textContent = '⚡ ' + engine.fps.toFixed(0);
          els.perfStat.title = 'أداء المحرك: ' + engine.fps.toFixed(0) + ' إطار/ثانية · ' + ms.toFixed(1) + 'ms/إطار · ' + gl;
          els.perfStat.classList.toggle('bad', engine.fps < 10);
        }
      }
    }, 1000);
  }

  function setResolution(val){
    const [w,h] = String(val).split('x').map(Number);
    state.width = w || 1280; state.height = h || 720;
    // overlays with w/h = 0 automatically follow the current resolution
    if (state.outputApi && state.outputApi.setSize) state.outputApi.setSize(state.width, state.height);
    if (state.outputWindow && !state.outputWindow.closed) {
      try { state.outputWindow.postMessage({ type:'vmix-set-size', width: state.width, height: state.height }, '*'); } catch {}
    }
    updateMonitorMeta();
    syncOutputStream();
  }

  function setFps(val){
    const fps = clamp(Number(val)||30, 10, 60);
    state.fps = fps;
    // rebuild canvas stream at new fps
    state._programCanvasStream = null;
    state._baseStream = null;
    state._topStream = null;
    syncOutputStream();
  }

  function playPauseProgramMedia(){
    const scene = currentProgramScene(); if (!scene) return;
    let did = false;
    for (const layer of scene.layers){
      if (layer.type !== 'input') continue;
      const inp = getInput(layer.inputId);
      if (inp && inp.el && inp.el.tagName === 'VIDEO') {
        if (inp.el.paused) { inp.el.play().catch(()=>{}); } else { inp.el.pause(); }
        did = true;
      }
    }
    if (!did) {
      // fallback: pause/play all video inputs
      state.inputs.forEach(inp => { if (inp.el && inp.el.tagName==='VIDEO') { if (inp.el.paused) inp.el.play().catch(()=>{}); else inp.el.pause(); } });
    }
    renderInputs();
  }

  function updateOutputStatus(){
    const connected = !!(state.outputWindow && !state.outputWindow.closed && state.outputApi);
    setPill(els.outputStatus, connected ? 'الإخراج: متصل' : 'الإخراج: متوقف', connected);
    if (els.btnOpenOutput) {
      els.btnOpenOutput.classList.toggle('on', connected);
      els.btnOpenOutput.title = connected
        ? 'الإخراج متصل — اضغط لإغلاق النافذة'
        : 'فتح نافذة الإخراج النظيف (HDMI)';
    }
    if (!connected && !state.streaming.active) setPill(els.streamStatus,'البث: متوقف', null);
  }

  function getProgramCanvas(){ return programCanvas; }

  function makeCanvasStream(cacheKey, canvas){
    const fps = state.fps || 30;
    let st = state[cacheKey];
    if (!st || st._fps !== fps) {
      st = canvas.captureStream(fps);
      st._fps = fps;
      state[cacheKey] = st;
    }
    return st;
  }

  function withAudioTracks(stream){
    const tracks = [...stream.getVideoTracks()];
    // FIX: this read state.audio.destNode, which was never assigned, so the mixed
    // audio never reached recording / streaming / the HDMI output.
    const bus = state.audio.enabled ? activeStreamBus() : null;
    if (bus && bus.dest) {
      const aTracks = bus.dest.stream.getAudioTracks();
      if (aTracks.length) tracks.push(aTracks[0]);
    }
    return new MediaStream(tracks);
  }

  // Full composited frame (base + top) — used for recording, RTMP streaming and replay.
  function buildOutputStream(){
    return withAudioTracks(makeCanvasStream('_programCanvasStream', pgmComposite));
  }

  // Split streams for the clean output window: base video (with audio) + top video,
  // so web/YouTube DOM layers sit at their real z-position between them.
  function buildBaseOutputStream(){ return withAudioTracks(makeCanvasStream('_baseStream', els.programCanvas)); }
  function buildTopOutputStream(){ return makeCanvasStream('_topStream', els.programTopCanvas); }

  function syncOutputStream(){
    if (!state.outputApi) return;
    try { state.outputApi.setStream(buildBaseOutputStream()); } catch(e) { console.warn(e); }
    try { if (state.outputApi.setTopStream && els.programTopCanvas) state.outputApi.setTopStream(buildTopOutputStream()); } catch(e) { console.warn(e); }
    try { ensureReplayRecorder(); } catch(e) { console.warn(e); }
  }

  function openOutput(){
    if (state.outputWindow && !state.outputWindow.closed) {
      state.outputWindow.focus();
      syncOutputStream();
      return;
    }
    const w = window.open('output.html', 'vmix_clean_output_' + Date.now(), 'popup=yes,width=1280,height=720');
    if (!w) { alert('المتصفح منع النافذة المنبثقة. اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى.'); return; }
    state.outputWindow = w;
    state.outputApi = null;
    window.__outputReady = (api) => {
      state.outputApi = api;
      try { api.setSize && api.setSize(state.width, state.height); } catch {}
      syncOutputStream();
      syncOutputOverlayDom();
      updateOutputStatus();
    };
    window.__outputClosed = () => {
      state.outputWindow = null;
      state.outputApi = null;
      updateOutputStatus();
    };
    setTimeout(updateOutputStatus, 500);
  }

  function getTransitionSpec(){
    return { type: (els.transitionType && els.transitionType.value) || 'cut', duration: clamp(Number(els.transitionDuration && els.transitionDuration.value || 700), 100, 5000) };
  }

  // Commit an on-air switch. vMix-style: the scene that leaves the air goes
  // back to Preview, so CUT/AUTO toggle between Preview and Program instead of
  // leaving Program on air while Preview shows the same thing.
  function commitSceneSwitch(toId, fromId){
    if (!getScene(toId)) return;
    state.programSceneId = toId;
    if (fromId && fromId !== toId && getScene(fromId)) state.previewSceneId = fromId;
    state.transitioning = null;
    updateMixerGains();
    renderSceneSelectors();
    renderLayers();
    renderInputs();
  }

  function startTransition(toSceneId, typeOverride){
    const from = currentProgramScene();
    const to = getScene(toSceneId);
    if (!from || !to || from.id === to.id) return;
    const t = getTransitionSpec();
    if (typeOverride) t.type = typeOverride;
    if (t.type === 'cut') {
      commitSceneSwitch(to.id, from.id);
      return;
    }

    if (t.type === 'stinger') {
      const st = getInput(state.stingerInputId);
      if (!st || !st.el || st.type !== 'video') {
        state.transitioning = { type:'fade', duration:t.duration, start: performance.now(), fromId: from.id, toId: to.id };
        return;
      }
      const v = st.el;
      try { v.currentTime = 0; } catch {}
      v.loop = false;
      state.transitioning = { type:'stinger', duration:t.duration, start: performance.now(), fromId: from.id, toId: to.id, stingerId: st.id, swapped:false };
      v.play().catch(()=>{});
      return;
    }

    state.transitioning = { type:t.type, duration:t.duration, start: performance.now(), fromId: from.id, toId: to.id };
  }

  function renderTransition(ctx, now, w, h){
    const tr = state.transitioning;
    if (!tr) return false;
    const from = getScene(tr.fromId);
    const to = getScene(tr.toId);
    const p = clamp((now - tr.start) / (tr.duration || 700), 0, 1);

    if (tr.type === 'fade') {
      drawSceneToCtx(ctx, from, w, h);
      ctx.save(); ctx.globalAlpha = p; drawSceneToCtx(ctx, to, w, h); ctx.restore();
    } else if (tr.type === 'wipe') {
      drawSceneToCtx(ctx, from, w, h);
      ctx.save();
      ctx.beginPath(); ctx.rect(0,0,w*p,h); ctx.clip();
      drawSceneToCtx(ctx, to, w, h);
      ctx.restore();
      ctx.save(); ctx.fillStyle='rgba(255,255,255,0.8)'; ctx.fillRect(w*p-2,0,4,h); ctx.restore();
    } else if (tr.type === 'stinger') {
      if (!tr.swapped && p >= 0.5) { tr.swapped = true; }
      const base = tr.swapped ? to : from;
      drawSceneToCtx(ctx, base, w, h);
      const st = getInput(tr.stingerId);
      if (st && st.el) {
        const v = st.el;
        if (v.readyState >= 2) {
          const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
          const scale = Math.max(w / vw, h / vh);
          const dw = vw * scale, dh = vh * scale;
          ctx.drawImage(v, (w-dw)/2, (h-dh)/2, dw, dh);
        }
      }
    }

    const panel = $('transitionProgress'); const bar = $('transitionBar');
    if (panel) panel.style.display = 'flex';
    if (bar) bar.style.width = Math.round(p*100) + '%';

    if (p >= 1) {
      commitSceneSwitch(tr.toId, tr.fromId);
      if (panel) panel.style.display = 'none';
      if (bar) bar.style.width = '0%';
    }
    return true;
  }

  // ==========================================================================
  //  Recording — always MP4, always asks where to save.
  //  Chrome/Edge: File System Access writes straight into the picked file.
  //  Otherwise: the clip is recorded, converted to MP4 on the server when
  //  needed, then downloaded.
  // ==========================================================================
  function recordingName(ext){
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return 'vmix-' + d.getFullYear() + p(d.getMonth()+1) + p(d.getDate()) + '-' +
      p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.' + ext;
  }

  async function pickRecordingFile(name){
    if (typeof window.showSaveFilePicker !== 'function') return null;   // → download fallback
    try {
      return await window.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: 'فيديو MP4', accept: { 'video/mp4': ['.mp4'] } }]
      });
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';   // operator closed the dialog
      console.warn('save picker unavailable, using download:', e);
      return null;
    }
  }

  function makeRecorder(stream){
    if (!window.MediaRecorder) return null;
    const tries = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1.4D401F,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      ''
    ];
    for (const m of tries) {
      if (m && !MediaRecorder.isTypeSupported(m)) continue;
      try {
        const rec = new MediaRecorder(stream, m ? { mimeType: m, videoBitsPerSecond: 8000000 } : undefined);
        return { rec, mime: m || rec.mimeType || '' };
      } catch {}
    }
    return null;
  }

  function recClockLabel(){
    const s = Math.max(0, Math.round((Date.now() - (state.recording.startedAt || Date.now())) / 1000));
    return String(Math.floor(s/60)).padStart(2,'0') + ':' + String(s%60).padStart(2,'0');
  }

  function syncRecUi(){
    const rec = state.recording, on = !!rec.active;
    if (els.btnStartRec) {
      els.btnStartRec.disabled = on;
      els.btnStartRec.classList.toggle('on', on);
      els.btnStartRec.textContent = on ? 'جاري التسجيل…' : 'بدء التسجيل (MP4)';
    }
    if (els.btnStopRec) els.btnStopRec.disabled = !on;
    if (els.btnRecTop) {
      els.btnRecTop.classList.toggle('on-live', on);
      const ic = els.btnRecTop.querySelector('.ic');
      const lbl = els.btnRecTop.querySelector('.lbl');
      if (ic) ic.textContent = on ? '■' : '●';
      if (lbl) lbl.textContent = on ? recClockLabel() : 'تسجيل';
      else els.btnRecTop.textContent = on ? ('■ ' + recClockLabel()) : '● تسجيل';
      els.btnRecTop.title = on
        ? 'إيقاف التسجيل وحفظه بصيغة MP4'
        : 'بدء التسجيل بصيغة MP4 — يسألك عن مكان الحفظ';
    }
  }

  async function startRecording(){
    const rec = state.recording;
    if (rec.active) return;
    if (!window.MediaRecorder) { alert('MediaRecorder غير مدعوم في هذا المتصفح.'); return; }

    // Ask for the destination first: a cancelled dialog must not start a take.
    const suggested = recordingName('mp4');
    const picker = rec.pick || pickRecordingFile;
    let handle = null;
    try { handle = await picker(suggested); }
    catch (e) { console.warn('recording picker:', e); handle = null; }
    if (handle === 'cancelled') {
      setPill(els.recStatus, 'التسجيل: أُلغي اختيار موقع الحفظ', null);
      return;
    }
    rec.fileHandle = (handle && typeof handle.createWritable === 'function') ? handle : null;
    rec.fileName = (rec.fileHandle && rec.fileHandle.name) || suggested;
    rec.writer = null; rec.writerFailed = false; rec.writeChain = Promise.resolve();
    rec.chunks = [];

    let stream;
    try { stream = buildOutputStream(); }
    catch (e) { alert('تعذّر تجهيز الإخراج للتسجيل: ' + ((e && e.message) || e)); return; }

    const made = makeRecorder(stream);
    if (!made) { alert('تعذّر بدء المسجّل في هذا المتصفح.'); return; }
    rec.mime = made.mime;
    rec.nativeMp4 = /^video\/mp4/i.test(made.mime);

    // Direct-to-disk only when the browser encodes real MP4; WebM needs a
    // server-side conversion first, so those chunks stay in memory.
    if (rec.fileHandle && rec.nativeMp4) {
      try { rec.writer = await rec.fileHandle.createWritable(); }
      catch (e) { console.warn('save handle unavailable:', e); rec.writer = null; }
    }

    made.rec.ondataavailable = (e) => {
      if (!e.data || !e.data.size) return;
      if (rec.writer) {
        rec.writeChain = rec.writeChain
          .then(() => rec.writer.write(e.data))
          .catch((err) => { rec.writerFailed = true; rec.chunks.push(e.data); console.warn('recording write:', err); });
      } else {
        rec.chunks.push(e.data);
      }
    };
    made.rec.onstop = () => { finishRecording(); };
    made.rec.onerror = (e) => {
      const m = (e && e.error && e.error.message) || 'خطأ غير معروف';
      console.error('MediaRecorder error:', e && e.error);
      showErrBox('فشل التسجيل: ' + m);
      setPill(els.recStatus, 'التسجيل: خطأ — ' + m, false);
      rec.active = false;
      clearInterval(rec.timer); rec.timer = null;
      syncRecUi();
    };

    made.rec.start(1000);
    rec.recorder = made.rec;
    rec.active = true;
    rec.startedAt = Date.now();
    clearInterval(rec.timer);
    rec.timer = setInterval(syncRecUi, 500);
    syncRecUi();
    setPill(els.recStatus, rec.nativeMp4 ? 'التسجيل: يعمل (MP4)' : 'التسجيل: يعمل (WebM→MP4)', true);
  }

  async function finishRecording(){
    const rec = state.recording;
    setPill(els.recStatus, 'التسجيل: جارٍ الحفظ…', true);
    try { await rec.writeChain; } catch {}
    const name = rec.fileName || recordingName('mp4');
    try {
      if (rec.nativeMp4 && rec.writer && !rec.writerFailed) {
        await rec.writer.close();
        rec.writer = null;
        setPill(els.recStatus, 'التسجيل: حُفظ ' + ((rec.fileHandle && rec.fileHandle.name) || 'MP4'), true);
        return;
      }
      if (rec.writer) { try { await rec.writer.abort(); } catch {} rec.writer = null; }

      let blob;
      if (rec.nativeMp4) {
        blob = new Blob(rec.chunks, { type: rec.mime || 'video/mp4' });
      } else {
        const webm = new Blob(rec.chunks, { type: 'video/webm' });
        setPill(els.recStatus, 'التسجيل: تحويل إلى MP4…', true);
        try { blob = await convertRecordingToMp4(webm); }
        catch (e) {
          console.warn('MP4 conversion failed:', e);
          showErrBox('تعذّر التحويل إلى MP4 — سيُحفظ الملف بصيغة WebM. ' + ((e && e.message) || e));
          blob = webm;
        }
      }
      const isMp4 = /mp4/i.test(blob.type || '');
      const outName = isMp4 ? name.replace(/\.webm$/i, '.mp4') : name.replace(/\.mp4$/i, '.webm');

      if (rec.fileHandle) {
        const w = await rec.fileHandle.createWritable();
        await w.write(blob);
        await w.close();
        setPill(els.recStatus, 'التسجيل: حُفظ ' + (rec.fileHandle.name || outName), true);
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = outName;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        setPill(els.recStatus, 'التسجيل: حُفظ في التنزيلات — ' + outName, true);
      }
    } catch (e) {
      console.error('finishRecording:', e);
      showErrBox('تعذّر حفظ التسجيل: ' + ((e && e.message) || e));
      setPill(els.recStatus, 'التسجيل: فشل الحفظ', false);
    } finally {
      rec.chunks = [];
      rec.writer = null;
      rec.fileHandle = null;
      rec.lastSavedAt = Date.now();
      syncRecUi();
    }
  }

  async function convertRecordingToMp4(blob){
    const res = await fetch('/api/record/convert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: blob
    });
    if (!res.ok) { let t = ''; try { t = await res.text(); } catch {} throw new Error(t || ('HTTP ' + res.status)); }
    return await res.blob();
  }

  function stopRecording(){
    const rec = state.recording;
    if (!rec.active) return;
    rec.active = false;
    clearInterval(rec.timer); rec.timer = null;
    syncRecUi();
    setPill(els.recStatus, 'التسجيل: جارٍ الحفظ…', true);
    if (rec.recorder && rec.recorder.state !== 'inactive') {
      try { rec.recorder.stop(); } catch { finishRecording(); }
    } else {
      finishRecording();
    }
  }

  async function apiPost(path, body, isBlob){
    const opts = { method:'POST' };
    if (isBlob) { opts.body = body; }
    else { opts.headers = {'Content-Type':'application/json'}; opts.body = JSON.stringify(body||{}); }
    const res = await fetch(path, opts);
    if (!res.ok) {
      let t=''; try{ t=await res.text(); }catch{}
      throw new Error(t || ('HTTP '+res.status));
    }
    const ct = res.headers.get('content-type')||'';
    return ct.includes('application/json') ? res.json() : res.text();
  }

  async function startStreaming(){
    if (state.streaming.active) return;
    const rtmpUrl = (els.rtmpUrl.value || '').trim();
    if (!/^rtmps?:\/\//i.test(rtmpUrl)) { alert('أدخل رابط RTMP صحيح يبدأ بـ rtmp:// أو rtmps://'); return; }
    if (!state.audio.enabled) {
      if (!confirm('الصوت غير مفعّل. هل تريد البث بدون صوت؟')) return;
    }
    try {
      const res = await apiPost('/api/stream/start', { rtmpUrl, fps: state.fps, width: state.width, height: state.height });
      state.streaming.sessionId = res.sessionId;
      state.streaming.active = true;
      els.btnStartStream.disabled = true; els.btnStopStream.disabled = false;
      els.btnStartStream.classList.add('on');
      els.btnStartStream.textContent = 'جاري البث...';
      setPill(els.streamStatus,'البث: يعمل', true);

      const mimeCandidates = ['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus','video/webm'];
      let mime = ''; for (const m of mimeCandidates){ if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) { mime=m; break; } }
      const stream = buildOutputStream();
      const mr = new MediaRecorder(stream, mime ? { mimeType:mime, videoBitsPerSecond: 4500000 } : undefined);
      state.streaming.mimeType = mime || mr.mimeType || 'video/webm';
      mr.ondataavailable = async (e) => {
        if (!state.streaming.active || !state.streaming.sessionId) return;
        if (!e.data || !e.data.size) return;
        try { await apiPost('/api/stream/chunk?id=' + encodeURIComponent(state.streaming.sessionId), e.data, true); }
        catch (err) { console.warn('chunk send failed', err); }
      };
      mr.onstop = async () => {
        try { if (state.streaming.sessionId) await apiPost('/api/stream/stop', { id: state.streaming.sessionId }); } catch {}
      };
      mr.start(1000);
      state.streaming.mediaRecorder = mr;
    } catch(e) {
      state.streaming.active = false;
      state.streaming.sessionId = null;
      els.btnStartStream.disabled = false; els.btnStopStream.disabled = true;
      els.btnStartStream.classList.remove('on');
      els.btnStartStream.textContent = 'بدء البث';
      setPill(els.streamStatus,'البث: فشل البدء', false);
      alert('تعذر بدء البث. تأكد أن ffmpeg مثبت في PATH.\n\n' + (e.message||e));
    }
  }

  async function stopStreaming(){
    if (!state.streaming.active) { setPill(els.streamStatus,'البث: متوقف', null); return; }
    state.streaming.active = false;
    const sid = state.streaming.sessionId;
    try {
      if (state.streaming.mediaRecorder && state.streaming.mediaRecorder.state !== 'inactive') state.streaming.mediaRecorder.stop();
    } catch {}
    try { await fetch('/api/stream/stop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:sid})}); } catch {}
    state.streaming.sessionId = null;
    state.streaming.mediaRecorder = null;
    els.btnStartStream.disabled = false; els.btnStopStream.disabled = true;
    els.btnStartStream.classList.remove('on');
    els.btnStartStream.textContent = 'بدء البث';
    setPill(els.streamStatus,'البث: متوقف', null);
  }

  async function pollStreamStatus(){
    if (!state.streaming.active || !state.streaming.sessionId) return;
    try{
      const r=await fetch('/api/stream/status?id='+encodeURIComponent(state.streaming.sessionId));
      const j=await r.json();
      if(!(j && j.running)){
        setPill(els.streamStatus,'البث: توقف (تحقق من ffmpeg)', false);
        state.streaming.active=false;
        els.btnStartStream.disabled=false; els.btnStopStream.disabled=true;
        els.btnStartStream.classList.remove('on');
        els.btnStartStream.textContent = 'بدء البث';
      }
    } catch{}
  }

  function updateMeters(){
    if (!state.audio.enabled) return;
    for (const ch of state.audio.channels) {
      const inp = getInput(ch.inputId);
      if (!inp) continue;
      const lvl = readMeterLevel(ch.analyser) * (state.audio.masterGain ? state.audio.masterGain.gain.value : 1);
      const el = document.getElementById('meter_' + inp.id);
      if (el) el.style.width = Math.round(clamp(lvl,0,1)*100) + '%';
    }
    try {
      const arr = new Uint8Array(state.audio.masterAnalyser.frequencyBinCount);
      state.audio.masterAnalyser.getByteTimeDomainData(arr);
      let sum=0; for(let i=0;i<arr.length;i++){ const d=(arr[i]-128)/128; sum+=d*d; }
      const rms = Math.sqrt(sum/arr.length);
      const pct = clamp(rms*2.2,0,1)*100;
      if (els.masterMeterFill) els.masterMeterFill.style.width = pct.toFixed(1) + '%';
    } catch {}
    for (const b of state.audio.buses) {
      try {
        const arr = new Uint8Array(b.analyser.frequencyBinCount);
        b.analyser.getByteTimeDomainData(arr);
        let s = 0; for (let i=0;i<arr.length;i++){ const d = (arr[i]-128)/128; s += d*d; }
        const el = document.getElementById('busMeter_' + b.id);
        if (el) el.style.width = (clamp(Math.sqrt(s/arr.length)*2.2,0,1)*100).toFixed(1) + '%';
      } catch {}
    }
  }

  function resetTbar(){
    state.tbar = 0;
    if (els.tbar) els.tbar.value = '0';
    if (els.tbarVal) els.tbarVal.textContent = '0%';
  }
  // Shared by the T-Bar slider and any external fader (MIDI / HID / gamepad),
  // so a hardware fader behaves exactly like dragging the on-screen one.
  function setTbar(v, commit){
    state.tbar = clamp(Number(v) || 0, 0, 1);
    if (els.tbar) els.tbar.value = String(Math.round(state.tbar * 1000));
    if (els.tbarVal) els.tbarVal.textContent = Math.round(state.tbar * 100) + '%';
    if (!commit) return;
    if (state.tbar >= 0.98) {
      const fromId = state.programSceneId;
      const toId = state.previewSceneId;
      resetTbar();
      commitSceneSwitch(toId, fromId);   // also returns the old Program to Preview
    } else if (state.tbar <= 0.02) {
      resetTbar();
    }
  }
  function doCut(){ resetTbar(); startTransition(state.previewSceneId, 'cut'); }
  function doAuto(){ resetTbar(); startTransition(state.previewSceneId); }

  function bindUI(){
    els.btnOpenOutput.onclick = openOutput;
    els.btnEnableAudio.onclick = async ()=>{ if (ensureAudioEngine()) { await resumeAudio(); syncOutputStream(); } };
    if (els.btnMonitor) {
      els.btnMonitor.onclick = async () => {
        if (!ensureAudioEngine()) return;
        await resumeAudio();
        state.audio.monitorOn = !state.audio.monitorOn;
        els.btnMonitor.textContent = state.audio.monitorOn ? 'مراقبة محلية: مفعّلة' : 'مراقبة محلية: متوقفة';
        els.btnMonitor.classList.toggle('on', state.audio.monitorOn);
        updateMixerGains();
      };
    }
    if (els.monitorVol) {
      els.monitorVol.value = String(state.audio.monitorVol ?? 0.9);
      els.monitorVol.oninput = () => {
        state.audio.monitorVol = clamp(Number(els.monitorVol.value) || 0, 0, 1.5);
        updateMixerGains();
      };
    }
    if (els.btnMidiOn) els.btnMidiOn.onclick = enableMidi;
    if (els.btnHidAdd) els.btnHidAdd.onclick = addHidDevice;
    if (els.btnGamepadOn) {
      els.btnGamepadOn.onclick = () => {
        state.controller.gamepadOn = !state.controller.gamepadOn;
        els.btnGamepadOn.classList.toggle('on', state.controller.gamepadOn);
        els.btnGamepadOn.textContent = state.controller.gamepadOn ? 'Gamepad: مفعّل' : 'تفعيل Gamepad';
        renderControllerPanel();
      };
    }
    if (els.btnCtrlClear) {
      els.btnCtrlClear.onclick = () => {
        if (!state.controller.bindings.length) return;
        if (!confirm('مسح كل ارتباطات MIDI/HID/Gamepad؟')) return;
        state.controller.bindings = [];
        state.controller.learning = null;
        ctrlSave(); renderControllerPanel();
      };
    }
    if (els.btnCtrlLearn) els.btnCtrlLearn.onclick = startCtrlLearn;
    if (els.gtTemplate) {
      els.gtTemplate.onchange = () => {
        const id = els.gtTemplate.value;
        const t = gtTargetLayer();
        if (t) {
          t.template = id;
          t.fields = gtDefaults(id);
          t.name = (GT_TEMPLATES[id] || {}).label || t.name;
          t.runState = null;
          renderLayers(); renderLayerInspector();
        } else {
          state.gt.template = id;
          state.gt.fields = gtDefaults(id);
        }
        renderGtPanel();
      };
    }
    if (els.btnAddGt) els.btnAddGt.onclick = gtAddToPreview;
    if (els.btnNdiStart) els.btnNdiStart.onclick = startNdiBridge;
    if (els.btnNdiStop) els.btnNdiStop.onclick = stopNdiBridge;
    if (els.btnNdiHelp) {
      els.btnNdiHelp.onclick = async () => {
        const p = els.ndiPanel;
        if (!p) return;
        p.style.display = p.style.display === 'none' ? 'block' : 'none';
        if (p.style.display === 'block') await ndiStatus();
      };
    }
    if (els.btnNdiRefresh) els.btnNdiRefresh.onclick = ndiStatus;
    if (els.btnNdiSave) {
      els.btnNdiSave.onclick = async () => {
        const command = ((els.ndiCommand && els.ndiCommand.value) || '').trim();
        if (!command) { alert('اكتب أمر الجسر أولًا'); return; }
        try {
          const r = await fetch('/api/ndi/config', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ command }) });
          const j = await r.json();
          if (els.ndiHint) els.ndiHint.textContent = j.ok ? 'تم حفظ الأمر.' : (j.error || 'فشل الحفظ');
        } catch (e) { alert('تعذّر حفظ الأمر: ' + e.message); }
      };
    }
    if (els.btnGtDetach) {
      els.btnGtDetach.onclick = () => {
        state.gt.detached = true;
        state.gt.template = els.gtTemplate.value || state.gt.template;
        state.gt.fields = gtDefaults(state.gt.template);
        renderGtPanel();
      };
    }
    // Auto-enable the audio engine on the first user gesture (browser requires a
    // gesture before an AudioContext can start) so the mixer isn't stuck at "غير مفعّل".
    const autoAudio = async ()=>{
      if (state.audio.enabled) return;
      if (ensureAudioEngine()) { await resumeAudio(); syncOutputStream(); refreshMixer(); }
      window.removeEventListener('pointerdown', autoAudio);
      window.removeEventListener('keydown', autoAudio);
    };
    window.addEventListener('pointerdown', autoAudio);
    window.addEventListener('keydown', autoAudio);
    const btn = els.btnFadeToBlack;
    if (btn) { btn.textContent = state.fadeToBlack.active ? 'Fade To Black (ON)' : 'Fade To Black'; btn.classList.toggle('on', state.fadeToBlack.active); }
    els.videoFiles.onchange = (e)=> addVideoFiles(e.target.files);
    els.imageFiles.onchange = (e)=> addImageFiles(e.target.files);
    els.btnAddWebcam.onclick = ()=> addCamera('webcam');
    els.btnAddCapture.onclick = ()=> addCamera('capture');
    els.btnAddMic.onclick = addMic;
    if (els.btnAddUrl) els.btnAddUrl.onclick = addUrlInput;
    if (els.btnAddNet) els.btnAddNet.onclick = addNetInput;
    if (els.btnAddBrowser) els.btnAddBrowser.onclick = () => addBrowserInput();
    if (els.btnAddPlaylist) els.btnAddPlaylist.onclick = addPlaylistInput;
    if (els.btnAddDesktop) els.btnAddDesktop.onclick = addDisplayCapture;
    const panel = document.createElement('div');
    panel.style.position='fixed'; panel.style.right='10px'; panel.style.bottom='10px'; panel.style.zIndex='99999';
    panel.style.background='rgba(30,10,10,.92)'; panel.style.color='#ffd6d6'; panel.style.border='1px solid #a44';
    panel.style.padding='8px 10px'; panel.style.borderRadius='8px'; panel.style.maxWidth='40vw'; panel.style.font='12px/1.4 sans-serif'; panel.style.display='none';
    panel.id='__errbox'; document.body.appendChild(panel);
    window.addEventListener('error', (e)=>{ panel.style.display='block'; panel.textContent = 'خطأ: ' + (e.message || e.error || 'unknown'); });
    window.addEventListener('unhandledrejection', (e)=>{ panel.style.display='block'; panel.textContent = 'خطأ Promise: ' + ((e.reason && (e.reason.message||e.reason)) || 'unknown'); });
    els.sceneSelect.onchange = ()=>{ state.previewSceneId = els.sceneSelect.value; ensureScenes(); renderSceneSelectors(); renderLayers(); renderInputs(); };
    els.btnAddScene.onclick = ()=>{ const scn=makeDefaultScene('مشهد ' + (state.scenes.length+1)); state.scenes.push(scn); state.previewSceneId=scn.id; renderSceneSelectors(); renderLayers(); };
    els.sceneName.oninput = ()=>{ const sc=currentPreviewScene(); if(sc){ sc.name = els.sceneName.value || sc.name; renderSceneSelectors(); } };
    els.resolutionSelect.onchange = ()=> setResolution(els.resolutionSelect.value);
    els.btnAddTextLayer.onclick = ()=> addTextLayer(state.previewSceneId);
    const dupLayerBtn = document.getElementById('btnDupLayer');
    if (dupLayerBtn) dupLayerBtn.onclick = duplicateSelectedLayer;
    const removeLayerBtn = document.getElementById('btnRemoveLayer');
    if (removeLayerBtn) removeLayerBtn.onclick = removeSelectedLayer;
    bindLayerInspector();
    if (els.fpsSelect) { els.fpsSelect.value = String(state.fps); els.fpsSelect.onchange = ()=> setFps(els.fpsSelect.value); }
    if (els.afvToggle) { els.afvToggle.checked = !!state.audio.afv; els.afvToggle.onchange = ()=> updateMixerGains(); }
    if (els.btnFTB) els.btnFTB.onclick = toggleFadeToBlack;
    if (els.btnOpenMultiview) els.btnOpenMultiview.onclick = openMultiview;
    if (els.btnSaveReplay) els.btnSaveReplay.onclick = saveReplayClip;
    if (els.btnReplayToggle) els.btnReplayToggle.onclick = ()=> setReplayEnabled(!replay.enabled);
    if (els.replayLength) {
      els.replayLength.value = String(replay.maxMs);
      els.replayLength.onchange = ()=>{
        replay.maxMs = clamp(Number(els.replayLength.value) || 30000, 5000, 600000);
        updateReplayUi();
      };
    }
    updateReplayUi();

    els.btnCut.onclick = doCut;
    els.btnAuto.onclick = doAuto;
    els.btnPlayPause.onclick = playPauseProgramMedia;
    els.transitionType.onchange = ()=>{ state.transition.type = els.transitionType.value; };
    els.transitionDuration.oninput = ()=>{ state.transition.duration = clamp(Number(els.transitionDuration.value||700),100,5000); };
    // T-Bar: manual crossfade Program <-> Preview. Reaching either end commits/settles.
    if (els.tbar) {
      els.tbar.oninput = () => { state.transitioning = null; setTbar(Number(els.tbar.value) / 1000, false); };
      els.tbar.onchange = () => setTbar(Number(els.tbar.value) / 1000, true);
    }
    els.stingerSelect.onchange = ()=>{ state.stingerInputId = els.stingerSelect.value; };

    els.masterVolume.oninput = updateMixerGains;
    els.btnStartRec.onclick = startRecording;
    els.btnStopRec.onclick = stopRecording;
    if (els.btnRecTop) els.btnRecTop.onclick = () => { if (state.recording.active) stopRecording(); else startRecording(); };
    els.btnStartStream.onclick = startStreaming;
    els.btnStopStream.onclick = stopStreaming;

    window.addEventListener('keydown', (e)=>{
      if (e.target && ['INPUT','TEXTAREA','SELECT','SUMMARY'].includes(e.target.tagName)) return;
      // Do not steal Alt/Ctrl/Meta combos (panel shortcuts, browser keys).
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code === 'Space') { e.preventDefault(); playPauseProgramMedia(); }
      if (e.key.toLowerCase()==='c') doCut();
      if (e.key.toLowerCase()==='a') doAuto();
      if (e.key.toLowerCase()==='o') openOutput();
    });

    setInterval(()=>{ if (state.outputWindow && state.outputWindow.closed) { state.outputWindow=null; state.outputApi=null; updateOutputStatus(); } else { updateOutputStatus(); } }, 1000);
    setInterval(()=>{ if (state.streaming.active) pollStreamStatus(); }, 3000);
  }

  // ==========================================================================
  //  Control channel — receives commands from Stream Deck / Companion / phone
  //  via the local server (SSE), and pushes a state snapshot back for status.
  // ==========================================================================
  function resolveInputRef(ref){
    if (ref === undefined || ref === null || ref === '') return null;
    if (typeof ref === 'number') return state.inputs[ref] || null;
    const s = String(ref);
    const byId = getInput(s); if (byId) return byId;
    if (/^\d+$/.test(s)) return state.inputs[Number(s)] || null;
    return state.inputs.find(i => i.name === s) || null;
  }

  function resolveSceneRef(ref){
    if (ref === undefined || ref === null || ref === '') return null;
    if (typeof ref === 'number') return state.scenes[ref] || null;
    const s = String(ref);
    const byId = getScene(s); if (byId) return byId;
    if (/^\d+$/.test(s)) return state.scenes[Number(s)] || null;
    return state.scenes.find(x => x.name === s) || null;
  }

  // undefined -> toggle, boolean -> force
  function wantState(provided, current){ return typeof provided === 'boolean' ? provided : !current; }

  function gotoScene(sc, opts){
    if (!sc) return false;
    opts = opts || {};
    if (opts.take) {
      startTransition(sc.id, opts.transition === 'cut' ? 'cut' : undefined);
    } else {
      state.previewSceneId = sc.id;
      ensureScenes();
      renderSceneSelectors();
      renderLayers();
      renderInputs();
    }
    return true;
  }

  function runControlAction(action, args){
    args = (args && typeof args === 'object') ? args : {};
    try {
      switch (action) {
        case 'cut': doCut(); return 'ok';
        case 'auto': doAuto(); return 'ok';

        case 'ftb': {
          if (wantState(args.on, state.fadeToBlack.active) !== state.fadeToBlack.active) toggleFadeToBlack();
          return 'ok';
        }
        case 'playPause': playPauseProgramMedia(); return 'ok';

        case 'scene': {
          const sc = resolveSceneRef(args.index !== undefined ? args.index : (args.id !== undefined ? args.id : args.name));
          if (!sc) return 'scene not found';
          return gotoScene(sc, { take: !!args.take, transition: args.transition }) ? 'ok' : 'scene not found';
        }
        case 'sceneNext': {
          const i = state.scenes.findIndex(s => s.id === state.previewSceneId);
          const sc = state.scenes[(i + 1) % state.scenes.length];
          return gotoScene(sc, { take: !!args.take }) ? 'ok' : 'no scenes';
        }
        case 'scenePrev': {
          const i = state.scenes.findIndex(s => s.id === state.previewSceneId);
          const sc = state.scenes[(i - 1 + state.scenes.length) % state.scenes.length];
          return gotoScene(sc, { take: !!args.take }) ? 'ok' : 'no scenes';
        }

        case 'addScene': {
          const sc = makeDefaultScene(args.name || ('مشهد ' + (state.scenes.length + 1)));
          state.scenes.push(sc);
          state.previewSceneId = sc.id;
          renderSceneSelectors(); renderLayers(); renderInputs();
          return 'ok';
        }

        case 'overlay': {
          const ov = state.overlays.find(o => String(o.id) === String(args.id));
          if (!ov) return 'overlay not found';
          ov.active = wantState(args.on, !!ov.active);
          renderOverlaysPanel(); syncOutputOverlayDom();
          return 'ok';
        }
        case 'overlayInput': {
          const ov = state.overlays.find(o => String(o.id) === String(args.id));
          if (!ov) return 'overlay not found';
          const inp = resolveInputRef(args.input);
          if (!inp) return 'input not found';
          ov.inputId = inp.id;
          renderOverlaysPanel(); syncOutputOverlayDom();
          return 'ok';
        }

        case 'inputToPreview':
        case 'inputToProgram': {
          const inp = resolveInputRef(args.input !== undefined ? args.input : args.inputId);
          if (!inp) return 'input not found';
          const sceneId = action === 'inputToPreview' ? state.previewSceneId : state.programSceneId;
          const present = sceneHasInput(sceneId, inp.id);
          const target = wantState(args.on, present);
          if (target && !present) addInputToScene(inp.id, sceneId);
          else if (!target && present) removeInputFromScene(inp.id, sceneId);
          return 'ok';
        }
        case 'inputToggleVisible': {
          const inp = resolveInputRef(args.input !== undefined ? args.input : args.inputId);
          if (!inp) return 'input not found';
          const scene = currentPreviewScene();
          const layer = scene && scene.layers.find(l => l.type === 'input' && l.inputId === inp.id);
          if (!layer) return 'layer not in preview';
          layer.visible = wantState(args.on, !!layer.visible);
          renderLayers();
          return 'ok';
        }

        case 'mute': {
          const inp = resolveInputRef(args.input !== undefined ? args.input : args.inputId);
          if (!inp) return 'input not found';
          inp.muted = wantState(args.on, !!inp.muted);
          updateMixerGains(); refreshMixer(); renderInputs();
          return 'ok';
        }
        case 'solo': {
          const inp = resolveInputRef(args.input !== undefined ? args.input : args.inputId);
          if (!inp) return 'input not found';
          inp.solo = wantState(args.on, !!inp.solo);
          updateMixerGains(); refreshMixer();
          return 'ok';
        }
        case 'volume': {
          const inp = resolveInputRef(args.input !== undefined ? args.input : args.inputId);
          if (!inp) return 'input not found';
          inp.volume = clamp(Number(args.value), 0, 1.5);
          updateMixerGains(); refreshMixer();
          return 'ok';
        }

        case 'transition': {
          const t = String(args.type || '').toLowerCase();
          if (!['cut','fade','wipe','stinger'].includes(t)) return 'unknown transition';
          state.transition.type = t;
          if (els.transitionType) els.transitionType.value = t;
          return 'ok';
        }
        case 'masterVolume': {
          const v = clamp(Number(args.value), 0, 1.5);
          if (els.masterVolume) els.masterVolume.value = String(v);
          updateMixerGains(); refreshMixer();
          return 'ok';
        }
        case 'tbar': {
          const v = clamp(Number(args.value), 0, 1);
          setTbar(v, args.commit !== false && (v >= 0.98 || v <= 0.02));
          return 'ok';
        }
        case 'record': {
          const want = wantState(args.on, !!state.recording.active);
          if (want && !state.recording.active) startRecording();
          else if (!want && state.recording.active) stopRecording();
          return 'ok';
        }
        case 'stream': {
          const want = wantState(args.on, !!state.streaming.active);
          if (args.rtmpUrl && els.rtmpUrl) els.rtmpUrl.value = String(args.rtmpUrl);
          if (want && !state.streaming.active) startStreaming();
          else if (!want && state.streaming.active) stopStreaming();
          return 'ok';
        }
        case 'audioEnable': {
          if (ensureAudioEngine()) { resumeAudio().then(() => { syncOutputStream(); refreshMixer(); }); }
          return 'ok';
        }
        case 'outputOpen': openOutput(); return 'ok';
        case 'multiviewHello': mv.lastPing = Date.now(); startMultiviewFeed(); return 'ok';
        default: return 'unknown action';
      }
    } catch (e) {
      console.warn('control action failed:', action, e);
      return 'error: ' + (e && e.message ? e.message : e);
    }
  }

  function buildControlState(){
    const pvw = currentPreviewScene(); const pgm = currentProgramScene();
    return {
      t: Date.now(),
      renderTick: state.renderTick,
      size: { w: state.width, h: state.height, fps: state.fps },
      preview: pvw ? { id: pvw.id, name: pvw.name, layers: pvw.layers.length } : null,
      program: pgm ? { id: pgm.id, name: pgm.name, layers: pgm.layers.length } : null,
      scenes: state.scenes.map((s, i) => ({ i, id: s.id, name: s.name, layers: s.layers.length })),
      inputs: state.inputs.map((i, idx) => ({
        i, id: i.id, name: i.name, type: i.type,
        hasVideo: !!i.hasVideo, hasAudio: !!i.hasAudio,
        muted: !!i.muted, solo: !!i.solo, volume: Number(i.volume ?? 1),
        inPreview: sceneHasInput(state.previewSceneId, i.id),
        inProgram: sceneHasInput(state.programSceneId, i.id)
      })),
      overlays: state.overlays.map(o => ({ id: o.id, active: !!o.active, inputId: o.inputId || null })),
      transition: state.transition.type,
      ftb: !!state.fadeToBlack.active,
      recording: !!state.recording.active,
      streaming: !!state.streaming.active,
      audio: {
        enabled: !!state.audio.enabled,
        streamBusId: state.audio.streamBusId,
        buses: state.audio.buses.map(b => ({ id: b.id, name: b.name, volume: b.volume, muted: !!b.muted }))
      }
    };
  }

  function connectControlChannel(){
    if (!window.EventSource) { console.warn('EventSource unsupported — control API disabled'); return; }
    let es = null;
    let lastPush = 0;
    const push = async (force) => {
      if (!es || es.readyState !== EventSource.OPEN) return;
      const now = Date.now();
      if (!force && now - lastPush < 1000) return;
      lastPush = now;
      try {
        await fetch('/api/control/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildControlState())
        });
      } catch {}
    };

    const open = () => {
      try { es = new EventSource('/api/control/events'); }
      catch (e) { console.warn('control channel failed', e); return; }
      es.onopen = () => {
        if (els.controlStatus) setPill(els.controlStatus, 'ريموت: متصل', true);
        setRemoteDot(true, 'ريموت: متصل (الهاتف / Stream Deck)');
        push(true);
      };
      es.onerror = () => {
        if (els.controlStatus) setPill(els.controlStatus, 'ريموت: انقطع', false);
        setRemoteDot(false, 'ريموت: انقطع الاتصال — إعادة محاولة تلقائية');
      };
      es.onmessage = (ev) => {
        let msg; try { msg = JSON.parse(ev.data); } catch { return; }
        if (!msg || !msg.action) return;
        const result = runControlAction(msg.action, msg.args);
        push(true);
        if (els.controlStatus) {
          setPill(els.controlStatus, 'ريموت: ' + msg.action + (result === 'ok' ? ' ✓' : ' ✕'), result === 'ok');
        }
        setRemoteDot(true, 'ريموت: ' + msg.action + (result === 'ok' ? ' ✓' : ' ✕'));
      };
    };
    open();

    // keep the snapshot fresh for the remote page / Stream Deck status
    setInterval(() => push(false), 1000);
    window.addEventListener('beforeunload', () => { try { es && es.close(); } catch {} });
  }

  // ---------- External controllers: MIDI / HID / Gamepad ----------
  const CTRL_KEY = 'vmix.controllers.v1';
  const CTRL_CMD_LABELS = {
    cut:'CUT', auto:'AUTO', ftb:'Fade To Black', playPause:'تشغيل/إيقاف', record:'تسجيل', stream:'بث',
    sceneNext:'المشهد التالي', scenePrev:'المشهد السابق', masterVolume:'Master Volume', tbar:'T-Bar',
    mute:'كتم مصدر', solo:'Solo مصدر', volume:'مستوى مصدر',
    inputToPreview:'المصدر → Preview', inputToProgram:'المصدر → Program',
    overlay1:'Overlay 1', overlay2:'Overlay 2', overlay3:'Overlay 3', overlay4:'Overlay 4'
  };
  const CTRL_MODE_LABELS = { trigger:'زر/Toggle', momentary:'لحظي', fader:'فيدر' };

  function ctrlLoad(){
    try {
      const raw = localStorage.getItem(CTRL_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) state.controller.bindings = arr;
    } catch { state.controller.bindings = []; }
  }
  function ctrlSave(){
    try { localStorage.setItem(CTRL_KEY, JSON.stringify(state.controller.bindings)); } catch {}
  }
  function ctrlActionName(cmd){
    // overlay1..overlay4 all map to the single 'overlay' action + an id arg
    return /^overlay\d$/.test(cmd) ? 'overlay' : cmd;
  }
  function ctrlArgsFor(b, pressed){
    const args = {};
    if (['mute','solo','volume','inputToPreview','inputToProgram'].includes(b.cmd) && b.inputId) args.input = b.inputId;
    if (/^overlay\d$/.test(b.cmd)) args.id = b.cmd.slice(-1);
    if (pressed === true) args.on = true;
    else if (pressed === false) args.on = false;
    return args;
  }
  function ctrlFire(b, norm, pressed){
    if (!b) return;
    try {
      if (b.mode === 'fader' && typeof norm === 'number') {
        const v = clamp(norm, 0, 1);
        if (b.cmd === 'masterVolume') {
          if (els.masterVolume) els.masterVolume.value = String(v);
          updateMixerGains();
          return;
        }
        if (b.cmd === 'tbar') { setTbar(v, v >= 0.98 || v <= 0.02); return; }
        if (b.cmd === 'volume') { runControlAction('volume', { input: b.inputId, value: v }); return; }
      }
      if (pressed === false && b.mode !== 'momentary') return;
      runControlAction(ctrlActionName(b.cmd), ctrlArgsFor(b, pressed));
      ctrlFlashActivity(b.sig);
    } catch (e) { console.warn('controller action failed:', b.cmd, e); }
  }
  function ctrlFlashActivity(sig){
    if (!els.ctrlBindings) return;
    for (const row of els.ctrlBindings.children) {
      if (row.dataset.sig !== sig) continue;
      row.classList.add('flash');
      setTimeout(() => row.classList.remove('flash'), 180);
    }
  }

  function ctrlSigLabel(sig){
    const p = String(sig || '').split(':');
    if (p[0] === 'midi' && p[1] === 'note') return `MIDI Note · قناة ${p[2]} · ${p[3]}`;
    if (p[0] === 'midi' && p[1] === 'cc') return `MIDI CC · قناة ${p[2]} · ${p[3]}`;
    if (p[0] === 'hid') return `HID ${p[1]} · بايت ${p[2]} · بت ${p[3]}`;
    if (p[0] === 'gp' && /^b\d+$/.test(p[2] || '')) return `Gamepad ${p[1]} · زر ${p[2].slice(1)}`;
    if (p[0] === 'gp' && /^a\d+$/.test(p[2] || '')) return `Gamepad ${p[1]} · محور ${p[2].slice(1)}`;
    return sig;
  }

  function ctrlSyncInputOptions(){
    const sel = els.ctrlInput;
    if (!sel) return;
    const sig = state.inputs.map(i => i.id + ':' + i.name).join('|');
    if (sel.dataset.sig === sig) return;
    sel.dataset.sig = sig;
    const keep = sel.value;
    sel.innerHTML = '<option value="">— بدون —</option>';
    for (const inp of state.inputs) {
      const o = document.createElement('option');
      o.value = inp.id; o.textContent = inp.name;
      sel.appendChild(o);
    }
    if (keep && state.inputs.some(i => i.id === keep)) sel.value = keep;
  }

  function renderControllerPanel(){
    ctrlSyncInputOptions();
    const c = state.controller;
    if (els.ctrlDevices) {
      els.ctrlDevices.innerHTML = '';
      const chips = [];
      const midiCount = c.midi.access ? [...c.midi.access.inputs.values()].length : 0;
      if (c.midi.access) chips.push({ cls:'ok', txt:`MIDI: ${midiCount} مدخلًا` });
      for (const d of c.hid.devices) chips.push({ cls:'ok', txt:`HID: ${d.productName || (d.vendorId + ':' + d.productId)}` });
      if (c.gamepadOn) {
        const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
        chips.push({ cls:'ok', txt:`Gamepad: ${pads.length}` });
      }
      if (!chips.length) chips.push({ cls:'', txt:'لا أجهزة مفعّلة بعد' });
      for (const ch of chips) {
        const el = document.createElement('span');
        el.className = 'dev ' + ch.cls;
        el.textContent = ch.txt;
        els.ctrlDevices.appendChild(el);
      }
    }
    if (c.learning && els.btnCtrlLearn) {
      els.btnCtrlLearn.textContent = 'بانتظار إدخال… (اضغط مفتاحًا/حرّك فيدرًا)';
      els.btnCtrlLearn.classList.add('on-preview');
    } else if (els.btnCtrlLearn) {
      els.btnCtrlLearn.textContent = 'تعلّم — استمع للإدخال التالي';
      els.btnCtrlLearn.classList.remove('on-preview');
    }
    if (els.ctrlBindings) {
      els.ctrlBindings.innerHTML = '';
      if (!c.bindings.length) {
        const d = document.createElement('div'); d.className = 'hint';
        d.textContent = 'لا ارتباطات بعد. اختر الحدث والنمط ثم اضغط «تعلّم» واضغط المفتاح على الكنترولر.';
        els.ctrlBindings.appendChild(d);
      }
      for (const b of c.bindings) {
        const row = document.createElement('div');
        row.className = 'ctrl-bind-row';
        row.dataset.sig = b.sig;
        const sig = document.createElement('span'); sig.className = 'sig'; sig.textContent = ctrlSigLabel(b.sig);
        const cmd = document.createElement('span'); cmd.className = 'cmd';
        let label = CTRL_CMD_LABELS[b.cmd] || b.cmd;
        if (b.inputId) {
          const inp = getInput(b.inputId);
          if (inp) label += ' — ' + inp.name;
        }
        cmd.textContent = label;
        const mode = document.createElement('span'); mode.className = 'mode'; mode.textContent = CTRL_MODE_LABELS[b.mode] || b.mode;
        const del = document.createElement('button');
        del.textContent = 'حذف';
        del.onclick = () => {
          state.controller.bindings = state.controller.bindings.filter(x => x.id !== b.id);
          ctrlSave(); renderControllerPanel();
        };
        row.append(sig, cmd, mode, del);
        els.ctrlBindings.appendChild(row);
      }
    }
    if (els.ctrlStatus) {
      const n = c.bindings.length;
      const on = !!(c.midi.access || c.hid.devices.length || c.gamepadOn);
      setPill(els.ctrlStatus, `${on ? 'متصل' : 'غير متصل'} · ${n} ارتباط`, on ? true : null);
    }
  }

  function startCtrlLearn(){
    if (state.controller.learning) {                 // second click cancels
      state.controller.learning = null;
      renderControllerPanel();
      return;
    }
    state.controller.learning = {
      cmd: els.ctrlCmd ? els.ctrlCmd.value : 'cut',
      mode: els.ctrlMode ? els.ctrlMode.value : 'trigger',
      inputId: (els.ctrlInput && els.ctrlInput.value) || null
    };
    renderControllerPanel();
  }
  function finishCtrlLearn(sig, forcedMode){
    const L = state.controller.learning;
    if (!L) return false;
    let mode = L.mode;
    if (mode === 'fader' && forcedMode !== 'fader') mode = 'trigger';
    state.controller.bindings = state.controller.bindings.filter(b => b.sig !== sig);
    state.controller.bindings.push({ id: uid('bd'), sig, cmd: L.cmd, mode, inputId: L.inputId || null });
    state.controller.learning = null;
    ctrlSave();
    renderControllerPanel();
    return true;
  }

  // --- MIDI ---
  function midiParse(bytes){
    if (!bytes || bytes.length < 2) return null;
    const status = bytes[0] & 0xf0;
    const ch = (bytes[0] & 0x0f) + 1;
    if (status === 0x90 && bytes[2] > 0) return { sig:`midi:note:${ch}:${bytes[1]}`, pressed:true, norm:bytes[2] / 127, kind:'note' };
    if (status === 0x80 || (status === 0x90 && bytes[2] === 0)) return { sig:`midi:note:${ch}:${bytes[1]}`, pressed:false, norm:0, kind:'note' };
    if (status === 0xb0) return { sig:`midi:cc:${ch}:${bytes[1]}`, pressed:bytes[2] > 0, norm:bytes[2] / 127, kind:'cc' };
    return null;
  }
  function handleMidiMessage(bytes){
    const m = midiParse(bytes);
    if (!m) return null;
    if (state.controller.learning) { finishCtrlLearn(m.sig, m.kind === 'cc' ? 'fader' : 'trigger'); return m; }
    for (const b of state.controller.bindings) if (b.sig === m.sig) ctrlFire(b, m.norm, m.pressed);
    return m;
  }
  async function enableMidi(){
    if (!navigator.requestMIDIAccess) { alert('هذا المتصفح لا يدعم WebMIDI. استخدم Chrome أو Edge.'); return; }
    try {
      const access = await navigator.requestMIDIAccess({ sysex:false });
      state.controller.midi.access = access;
      const attach = () => {
        for (const input of access.inputs.values()) input.onmidimessage = (e) => handleMidiMessage(e.data);
      };
      attach();
      access.onstatechange = () => { attach(); renderControllerPanel(); };
      renderControllerPanel();
    } catch (e) {
      alert('تعذر تفعيل MIDI: ' + ((e && e.message) || e));
    }
  }

  // --- HID (generic button boxes: learn the first bit that rises) ---
  function hidKey(device){ return `${(device.vendorId || 0).toString(16)}.${(device.productId || 0).toString(16)}`; }
  function handleHidReport(device, bytes){
    const key = hidKey(device);
    const prev = device.__prev && device.__prev.length === bytes.length ? device.__prev : new Uint8Array(bytes.length);
    if (state.controller.learning) {
      for (let i = 0; i < bytes.length; i++) {
        const diff = bytes[i] & ~prev[i];
        if (!diff) continue;
        let bit = 0;
        while (!(diff & (1 << bit))) bit++;
        device.__prev = bytes.slice();
        finishCtrlLearn(`hid:${key}:${i}:${bit}`, 'trigger');
        return;
      }
      device.__prev = bytes.slice();
      return;
    }
    for (const b of state.controller.bindings) {
      const p = b.sig.split(':');
      if (p[0] !== 'hid' || p[1] !== key) continue;
      const by = Number(p[2]), bt = Number(p[3]);
      if (!(by < bytes.length)) continue;
      const now = (bytes[by] >> bt) & 1;
      const was = (prev[by] >> bt) & 1;
      if (now !== was) ctrlFire(b, now, !!now);
    }
    device.__prev = bytes.slice();
  }
  async function addHidDevice(){
    if (!('hid' in navigator)) { alert('هذا المتصفح لا يدعم WebHID. استخدم Chrome أو Edge.'); return; }
    try {
      const requested = await navigator.hid.requestDevice({ filters: [] });
      for (const d of requested) {
        if (state.controller.hid.devices.includes(d)) continue;
        if (!d.opened) await d.open();
        d.addEventListener('inputreport', (e) => {
          const buf = e.data;
          const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
          handleHidReport(d, bytes);
        });
        state.controller.hid.devices.push(d);
      }
      renderControllerPanel();
    } catch (e) {
      alert('تعذر إضافة جهاز HID: ' + ((e && e.message) || e));
    }
  }

  // --- Gamepad (standard mapping: buttons + axes) ---
  const gpPrev = {};
  function pollGamepads(){
    if (!state.controller.gamepadOn || !navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    for (let pi = 0; pi < pads.length; pi++) {
      const pad = pads[pi];
      if (!pad) continue;
      const st = gpPrev['p' + pi] || (gpPrev['p' + pi] = { buttons:[], axes:[] });
      pad.buttons.forEach((btn, bi) => {
        const pressed = !!(btn && (btn.pressed || btn.value > 0.5));
        const was = !!st.buttons[bi];
        if (pressed !== was) {
          st.buttons[bi] = pressed;
          const sig = `gp:${pi}:b${bi}`;
          if (state.controller.learning) finishCtrlLearn(sig, 'trigger');
          else for (const b of state.controller.bindings) if (b.sig === sig) ctrlFire(b, pressed ? 1 : 0, pressed);
        }
      });
      (pad.axes || []).forEach((ax, ai) => {
        if (st.axes[ai] === undefined) { st.axes[ai] = ax; return; }  // seed, don't treat as a move
        const last = st.axes[ai];
        if (Math.abs(ax - last) < 0.06) return;
        st.axes[ai] = ax;
        const sig = `gp:${pi}:a${ai}`;
        if (state.controller.learning) { if (Math.abs(ax) > 0.5) finishCtrlLearn(sig, 'fader'); return; }
        for (const b of state.controller.bindings) if (b.sig === sig) ctrlFire(b, (ax + 1) / 2, true);
      });
    }
  }

  window.__vmixController = {              // test/support hook
    state: state.controller,
    sent: (bytes) => handleMidiMessage(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)),
    hid: (devKey, bytes) => {
      const [vid, pid] = String(devKey).split('.').map(x => parseInt(x, 16) || 0);
      const dev = window.__vmixController._fakeHid || (window.__vmixController._fakeHid = { vendorId:vid, productId:pid });
      dev.vendorId = vid; dev.productId = pid;
      handleHidReport(dev, new Uint8Array(bytes));
    },
    learn: startCtrlLearn,
    panel: renderControllerPanel,
    save: ctrlSave
  };

  // ==========================================================================
  //  Workspace shell: collapsible panels, quick nav, focus mode.
  //  Everything stays reachable, but only the switching surface is always open.
  // ==========================================================================
  const PANELS_KEY = 'vmix.panels.v1';
  const FOCUS_KEY = 'vmix.focusMode.v1';

  function panelsState(){
    try { return JSON.parse(localStorage.getItem(PANELS_KEY) || '{}') || {}; } catch { return {}; }
  }
  function savePanelsState(s){
    try { localStorage.setItem(PANELS_KEY, JSON.stringify(s)); } catch {}
  }
  function panelEl(key){ return document.querySelector('details.panel[data-panel="' + key + '"]'); }

  function syncTopbarHeight(){
    const bar = document.querySelector('.topbar');
    const h = bar ? Math.round(bar.getBoundingClientRect().height) : 0;
    document.documentElement.style.setProperty('--topbar-h', h + 'px');
  }

  function setFocusMode(on){
    on = !!on;
    document.body.classList.toggle('focus-mode', on);
    const btn = document.getElementById('btnFocusMode');
    if (btn) {
      btn.classList.toggle('on', on);
      btn.textContent = on ? 'إنهاء وضع التركيز' : 'وضع التركيز';
      btn.title = on ? 'Alt+F — العودة إلى كل اللوحات' : 'Alt+F — إخفاء كل اللوحات وإبقاء الشاشات';
    }
    try { localStorage.setItem(FOCUS_KEY, on ? '1' : '0'); } catch {}
  }

  function openPanel(key){
    const d = panelEl(key);
    if (!d) return;
    if (document.body.classList.contains('focus-mode')) setFocusMode(false);
    d.open = true;
    const st = panelsState(); st[key] = true; savePanelsState(st);
    try { d.scrollIntoView({ behavior:'smooth', block:'start' }); } catch { d.scrollIntoView(); }
    d.classList.remove('flash');
    void d.offsetWidth;           // restart the highlight animation
    d.classList.add('flash');
    setTimeout(() => d.classList.remove('flash'), 1200);
  }

  function setAllPanels(open){
    const st = panelsState();
    document.querySelectorAll('details.panel[data-panel]').forEach(d => {
      d.open = open;
      st[d.dataset.panel] = open;
    });
    savePanelsState(st);
    if (!open && document.body.classList.contains('focus-mode')) setFocusMode(false);
  }

  function bindWorkspace(){
    syncTopbarHeight();
    window.addEventListener('resize', syncTopbarHeight);

    const st = panelsState();
    document.querySelectorAll('details.panel[data-panel]').forEach(d => {
      const k = d.dataset.panel;
      if (typeof st[k] === 'boolean') d.open = st[k];
      d.addEventListener('toggle', () => {
        const s = panelsState(); s[k] = d.open; savePanelsState(s);
      });
    });

    const nav = document.getElementById('quickNav');
    if (nav) {
      nav.addEventListener('click', (e) => {
        const menu = document.getElementById('qnMenu');
        const jump = e.target.closest('[data-jump]');
        if (jump) {
          if (menu) menu.open = false;   // pick a panel = done with the menu
          openPanel(jump.dataset.jump);
          return;
        }
        // Workspace actions are menu rows too: run, then fold the menu away.
        if (e.target.closest('#btnPanelsExpand')) { if (menu) menu.open = false; return setAllPanels(true); }
        if (e.target.closest('#btnPanelsCollapse')) { if (menu) menu.open = false; return setAllPanels(false); }
        if (e.target.closest('#btnFocusMode')) {
          // Focus mode hides the panels; if the menu stayed open it would hang
          // over the empty space, so it closes with the click.
          const on = !document.body.classList.contains('focus-mode');
          setFocusMode(on);
          // keep the dropdown usable as the only way out of focus mode
          return;
        }
      });
    }
    // A dropdown that stays open over the studio is noise — close it on outside click.
    document.addEventListener('click', (e) => {
      const menu = document.getElementById('qnMenu');
      if (menu && menu.open && !menu.contains(e.target)) menu.open = false;
    });

    let focusSaved = false;
    try { focusSaved = localStorage.getItem(FOCUS_KEY) === '1'; } catch {}
    if (focusSaved) setFocusMode(true);

    // Panel shortcuts (Alt + digit). Alt is checked first so typing in the
    // CUT/AUTO single-letter shortcuts never fires while a modifier is held.
    const jumps = ['sources','scenes','gt','overlays','audio','stream','controllers'];
    window.addEventListener('keydown', (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const digit = (e.code && /^Digit([1-7])$/.exec(e.code)) || (/^[1-7]$/.test(e.key) ? [null, e.key] : null);
      if (digit) { e.preventDefault(); openPanel(jumps[Number(digit[1]) - 1]); return; }
      const k = String(e.key || '').toLowerCase();
      if (k === '0' || e.code === 'Digit0') { e.preventDefault(); return setAllPanels(false); }
      if (k === 'f') { e.preventDefault(); return setFocusMode(!document.body.classList.contains('focus-mode')); }
      if (k === 'e') { e.preventDefault(); return setAllPanels(true); }
    });
  }

  function init(){
    ensureScenes();
    ctrlLoad();
    bindUI();
    bindWorkspace();
    renderSceneSelectors();
    renderInputs();
    // Gamepad state must be polled on a steady clock: requestAnimationFrame is
    // throttled when the studio tab is not the visible one, which would make
    // hardware buttons feel dead.
    setInterval(pollGamepads, 50);
    refreshStingerOptions();
    refreshMixer();
    renderOverlaysPanel();
    setResolution(els.resolutionSelect.value);
    if (els.fpsSelect) els.fpsSelect.value = String(state.fps);
    updateOutputStatus();
    setPill(els.audioEngineStatus,'الصوت: متوقف', null);
    setPill(els.recStatus,'التسجيل: متوقف', null);
    syncRecUi();
    setPill(els.streamStatus,'البث: متوقف', null);
    renderControllerPanel();
    renderGtPanel();
    connectControlChannel();
    const pvw = currentPreviewScene();
    if (pvw && pvw.layers.length === 0) {
      pvw.layers.push({ id:uid('layer'), type:'text', name:'عنوان ترحيبي', text:'جاهز للبث', visible:true, opacity:1, x:80, y:state.height-170, w:state.width-160, h:110, fontSize:56, color:'#ffffff', bg:'rgba(0,0,0,0.45)', align:'center' });
      state.selectedLayerId = pvw.layers[0].id;
      renderLayers();
    } else {
      renderLayers();
    }
    startLoop();
    startEngineMonitor();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
