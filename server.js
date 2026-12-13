const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const PORT = process.env.PORT || 8787;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4'
};

function safePath(urlPath) {
  const clean = decodeURIComponent((urlPath || '/').split('?')[0]);
  const rel = clean === '/' ? '/index.html' : clean;
  const full = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!full.startsWith(PUBLIC_DIR)) return null;
  return full;
}

const { spawn, execSync } = require('child_process');

// --- FFmpeg resolution: bundled copy first, then FFMPEG_PATH, then PATH ---
function findFfmpegUnder(root, depth) {
  if (depth > 4) return null;
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    const full = path.join(root, e.name);
    if (e.isFile() && e.name.toLowerCase() === 'ffmpeg.exe') return full;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      const hit = findFfmpegUnder(path.join(root, e.name), depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

function resolveFfmpeg() {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH;
  const bundledRoots = ['tools/ffmpeg', 'ffmpeg', 'vendor/ffmpeg'];
  for (const rel of bundledRoots) {
    const hit = findFfmpegUnder(path.join(__dirname, rel), 0);
    if (hit) return hit;
  }
  return 'ffmpeg';   // let spawn search PATH
}

function ffmpegAvailable() {
  if (ffmpegAvailCache !== null) return ffmpegAvailCache;
  const exe = resolveFfmpeg();
  ffmpegAvailCache = (exe !== 'ffmpeg') ? true : spawnSyncSafe(exe);
  return ffmpegAvailCache;
}
let ffmpegAvailCache = null;

function spawnSyncSafe(exe) {
  try {
    const { spawnSync } = require('child_process');
    const p = spawnSync(exe, ['-version'], { timeout: 8000, windowsHide: true });
    return !p.error && p.status === 0;
  } catch { return false; }
}

let ffmpegProc = null;
let ffmpegLogs = [];
function pushLog(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  ffmpegLogs.push(line);
  if (ffmpegLogs.length > 200) ffmpegLogs.shift();
  console.log(line);
}

function readBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > maxBytes) { reject(new Error('body too large')); req.destroy(); }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function stopFfmpeg() {
  if (ffmpegProc) {
    try { ffmpegProc.stdin.end(); } catch {}
    try { ffmpegProc.kill('SIGTERM'); } catch {}
    ffmpegProc = null;
    pushLog('FFmpeg stopped');
  }
}

// --- Control API plumbing (no dependencies: SSE + JSON over plain http) ---
// Network-input schemes accepted by /api/net/* (shared by routes + handlers).
const NET_SCHEMES = ['rtsp://', 'rtsps://', 'srt://', 'rtmp://', 'rtmps://', 'udp://', 'tcp://', 'http://', 'https://'];
const netInputs = new Map();

// FFmpeg has no NDI receiver (needs the proprietary SDK) — look for a local
// bridge tool so the user gets an actionable message instead of a dead end.
function findNdiBridge(){
  for (const n of ['ndi2srt.exe', 'ndi2rtsp.exe', 'ndi-bridge.exe', 'ndi2srt']) {
    try {
      const out = execSync('where.exe ' + n, { stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
      const p = String(out).split(/\r?\n/).map(s => s.trim()).filter(Boolean)[0];
      if (p) return p;
    } catch {}
  }
  return null;
}


// --- NDI bridge runner -----------------------------------------------------
//  FFmpeg can't receive NDI, so we drive a small local helper (ndi2srt,
//  ndi2rtsp, …) that publishes the stream on a local port, then hand that
//  local URL to the normal network-input path.
const NDI_CONFIG = path.join(__dirname, 'ndi-bridge.json');
const ndiBridges = new Map();

function loadNdiCommand(){
  try { return String(JSON.parse(fs.readFileSync(NDI_CONFIG, 'utf8')).command || ''); } catch { return ''; }
}
function saveNdiCommand(cmd){
  try { fs.writeFileSync(NDI_CONFIG, JSON.stringify({ command: cmd }, null, 2), 'utf8'); } catch {}
}
function portInUse(port){
  return new Promise(resolve => {
    const s = net.connect({ port, host: '127.0.0.1' });
    // end(), not destroy(): a clean FIN avoids resetting a lightweight bridge
    // that is still writing its greeting when we probe the port.
    const done = v => { try { v ? s.end() : s.destroy(); } catch {} resolve(v); };
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
    s.setTimeout(500, () => done(false));
  });
}
async function waitForPort(port, timeoutMs){
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await portInUse(port)) return true;
    await new Promise(r => setTimeout(r, 250));
  }
  return false;
}
async function findFreePort(start){
  for (let p = start; p < start + 200; p++) if (!(await portInUse(p))) return p;
  return start;
}

async function startNdiBridge(body, res){
  const raw = String(body.source || '').trim();
  const source = raw.replace(/^ndi:\/\//i, '');   // accept "ndi://NAME" too
  if (!source) return sendJson(res, 400, { ok: false, error: 'اسم مصدر NDI مطلوب (مثال: DESKTOP (OBS) أو اسم الجهاز)' });

  const protocol = String(body.protocol || 'srt').toLowerCase() === 'rtsp' ? 'rtsp' : 'srt';
  let port = Number(body.port) || 0;
  if (!port) port = await findFreePort(10000);
  if (await portInUse(port)) return sendJson(res, 409, { ok: false, error: 'المنفذ ' + port + ' مستخدم — اختر منفذًا آخر' });

  const commandTemplate = String(body.command || '').trim() || loadNdiCommand();
  if (!commandTemplate) {
    const found = findNdiBridge();
    return sendJson(res, 400, {
      ok: false,
      error: 'لا يوجد أمر جسر محفوظ. اكتب أمر الجسر مع المتغيّرين {source} و{port}، مثال: ndi2srt.exe -s "{source}" -p {port}',
      found
    });
  }

  const cmd = commandTemplate
    .replace(/\{source\}/g, source)
    .replace(/\{port\}/g, String(port))
    .replace(/\{protocol\}/g, protocol);

  const id = 'ndi_' + Date.now().toString(36);
  // drop dead bridges from earlier runs so the list stays meaningful
  for (const [bid, b] of ndiBridges) if (b.state !== 'running' && b.state !== 'starting') ndiBridges.delete(bid);
  const bridge = { id, source, port, protocol, state: 'starting', url: '', log: [], proc: null };
  ndiBridges.set(id, bridge);

  let proc;
  try {
    proc = spawn(cmd, { shell: true, windowsHide: true });
  } catch (e) {
    bridge.state = 'error'; bridge.log.push('spawn failed: ' + (e.message || e));
    return sendJson(res, 500, { ok: false, error: 'تعذر تشغيل الجسر: ' + (e.message || e) });
  }
  bridge.proc = proc;
  const push = (s) => { for (const line of String(s).split(/\r?\n/)) if (line.trim()) bridge.log.push(line.trim()); if (bridge.log.length > 200) bridge.log = bridge.log.slice(-200); };
  proc.stdout && proc.stdout.on('data', push);
  proc.stderr && proc.stderr.on('data', push);
  proc.on('exit', (code) => {
    bridge.state = code === 0 ? 'stopped' : 'exited';
    push('process exited (code ' + code + ')');
  });

  const up = await waitForPort(port, Number(body.timeoutMs) || 12000);
  if (!up) {
    bridge.state = 'error';
    killNdiBridge(id);
    return sendJson(res, 504, {
      ok: false, id,
      error: 'الجسر لم يفتح المنفذ ' + port + ' خلال المهلة. تحقّق من الأمر واسم المصدر.',
      log: bridge.log.slice(-20)
    });
  }

  bridge.state = 'running';
  bridge.url = protocol === 'rtsp'
    ? `rtsp://127.0.0.1:${port}`
    : `srt://127.0.0.1:${port}?mode=caller`;
  saveNdiCommand(commandTemplate);
  return sendJson(res, 200, { ok: true, id, url: bridge.url, port, protocol, command: cmd });
}

function killNdiBridge(id){
  const b = ndiBridges.get(id);
  if (!b) return false;
  const pid = b.proc && b.proc.pid;
  // shell:true puts a cmd.exe between us and the bridge; kill the whole tree
  // or the real helper survives as an orphan holding the port.
  try {
    if (pid && process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    else if (pid) spawn('kill', ['-TERM', String(pid)]);
  } catch {}
  try { b.proc && b.proc.kill(); } catch {}
  b.state = 'stopped';
  ndiBridges.delete(id);
  return true;
}


const CONTROL_ACTIONS = [
  'cut', 'auto', 'ftb', 'playPause',
  'scene', 'sceneNext', 'scenePrev', 'addScene',
  'overlay', 'overlayInput',
  'inputToPreview', 'inputToProgram', 'inputToggleVisible',
  'mute', 'solo', 'volume', 'masterVolume', 'tbar',
  'transition', 'record', 'stream', 'audioEnable', 'outputOpen', 'multiviewHello'
];
const CONTROL_DOCS = {
  cut: 'انتقل فورًا إلى المشهد المعروض في Preview',
  auto: 'تشغيل Transition إلى مشهد Preview',
  ftb: 'Fade To Black — {on?:bool} toggle',
  playPause: 'تشغيل/إيقاف وسائط Program — {on?:bool}',
  scene: 'اختيار مشهد — {index:0-based} أو {id}',
  sceneNext: 'المشهد التالي',
  scenePrev: 'المشهد السابق',
  addScene: 'إضافة مشهد جديد — {name?}',
  overlay: 'قنات Overlay — {id:1-4, on?:bool}',
  overlayInput: 'ربط مصدر بقناة Overlay — {id, inputId}',
  inputToPreview: 'إضافة مصدر إلى Preview — {input: index|id}',
  inputToProgram: 'إضافة مصدر إلى Program — {input: index|id}',
  inputToggleVisible: 'إظهار/إخفاء طبقة مصدر — {input: index|id}',
  mute: 'كتم مصدر — {input: index|id, on?:bool}',
  solo: 'Solo مصدر — {input: index|id, on?:bool}',
  volume: 'مستوى صوت مصدر — {input: index|id, value:0-1.5}',
  masterVolume: 'مستوى الصوت الرئيسي (Master) — {value:0-1.5}',
  tbar: 'T-Bar يدوي — {value:0-1} (1 يثبّت Preview كمخرج)',
  transition: 'نوع Transition — {type: cut|fade|wipe|stinger}',
  record: 'تسجيل — {on?:bool}',
  stream: 'بث RTMP — {on?:bool, rtmpUrl?}',
  audioEnable: 'تفعيل محرك الصوت',
  outputOpen: 'فتح نافذة الإخراج النظيفة',
  multiviewHello: 'نبض شاشة MultiView — يبدأ/يُبقي بث الإطارات (تُرسل تلقائيًا من multiview.html)'
};

let controlClients = [];
let controlClientId = 0;
let controlState = null;
let controlStateAt = 0;

function broadcastControl(action, args) {
  if (!controlClients.length) return 0;
  const frame = 'data: ' + JSON.stringify({ action, args, t: Date.now() }) + '\n\n';
  let n = 0;
  for (const c of controlClients.slice()) {
    try { c.res.write(frame); n++; } catch {}
  }
  return n;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  // --- RTMP streaming API (receives MediaRecorder webm chunks and pipes to ffmpeg) ---
  if (req.method === 'POST' && pathname === '/api/stream/start') {
    try {
      const body = JSON.parse(await readBody(req));
      const rtmpUrl = String(body.rtmpUrl || '').trim();
      if (!rtmpUrl) return sendJson(res, 400, { ok: false, error: 'Missing rtmpUrl' });
      if (ffmpegProc) stopFfmpeg();

      // Receives webm from stdin and forwards to RTMP.
      const args = [
        '-re',
        '-i', 'pipe:0',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-tune', 'zerolatency',
        '-c:a', 'aac',
        '-ar', '44100',
        '-b:a', '128k',
        '-f', 'flv',
        rtmpUrl
      ];
      const exe = resolveFfmpeg();
      ffmpegProc = spawn(exe, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      pushLog(`FFmpeg started (${exe}) -> ${rtmpUrl}`);
      ffmpegProc.stdout.on('data', d => pushLog(String(d).trim()));
      ffmpegProc.stderr.on('data', d => pushLog(String(d).trim()));
      ffmpegProc.on('close', code => { pushLog(`FFmpeg exited (${code})`); if (ffmpegProc) ffmpegProc = null; });
      ffmpegProc.on('error', err => { pushLog(`FFmpeg error: ${err.message}`); ffmpegProc = null; });
      return sendJson(res, 200, { ok: true });
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: e.message || String(e) });
    }
  }

  // --- Recording conversion: browser WebM recording -> MP4 (H.264/AAC) ---
  // The studio records MP4 directly when the browser supports it; when it can
  // only produce WebM, the clip is posted here and ffmpeg remuxes/re-encodes it.
  if (req.method === 'POST' && pathname === '/api/record/convert') {
    if (!ffmpegAvailable()) return sendJson(res, 503, { ok: false, error: 'FFmpeg غير متوفر — لا يمكن التحويل إلى MP4' });
    let tmpDir = null;
    const cleanup = () => { try { if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} };
    try {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmixrec-'));
      const inPath = path.join(tmpDir, 'input.webm');
      const outPath = path.join(tmpDir, 'output.mp4');
      const MAX = 4 * 1024 * 1024 * 1024;   // 4 GB safety cap
      let size = 0;
      await new Promise((resolve, reject) => {
        const ws = fs.createWriteStream(inPath);
        let done = false;
        const fail = (e) => { if (done) return; done = true; try { ws.destroy(); } catch {} req.destroy(); reject(e); };
        req.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX) return fail(new Error('الملف أكبر من الحد (4GB)'));
          if (!ws.write(chunk)) { req.pause(); ws.once('drain', () => req.resume()); }
        });
        req.on('end', () => { if (done) return; done = true; ws.end(resolve); });
        req.on('error', fail);
        ws.on('error', fail);
      });
      await new Promise((resolve, reject) => {
        const p = spawn(resolveFfmpeg(), [
          '-y', '-i', inPath,
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '160k',
          '-movflags', '+faststart',
          outPath
        ], { windowsHide: true });
        let err = '';
        p.stderr.on('data', (d) => { err += String(d); if (err.length > 8000) err = err.slice(-8000); });
        p.on('error', reject);
        p.on('close', (code) => code === 0 ? resolve()
          : reject(new Error('ffmpeg فشل في التحويل (' + code + '): ' + err.split(/\r?\n/).filter(Boolean).slice(-3).join(' '))));
      });
      const stat = fs.statSync(outPath);
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': stat.size,
        'Content-Disposition': 'attachment; filename="recording.mp4"',
        'Cache-Control': 'no-store'
      });
      const rs = fs.createReadStream(outPath);
      rs.on('close', cleanup);          // remove temp files only after the bytes left
      rs.on('error', cleanup);
      rs.pipe(res);
      res.on('close', cleanup);
      return;
    } catch (e) {
      cleanup();
      if (!res.headersSent) return sendJson(res, 500, { ok: false, error: e.message || String(e) });
      try { res.end(); } catch {}
      return;
    }
  }

  if (req.method === 'POST' && pathname === '/api/stream/chunk') {
    if (!ffmpegProc || !ffmpegProc.stdin.writable) {
      res.writeHead(409); res.end('Stream not running'); return;
    }
    try {
      req.on('data', chunk => {
        if (ffmpegProc && ffmpegProc.stdin.writable) {
          try { ffmpegProc.stdin.write(chunk); } catch (e) { pushLog('stdin write error: ' + e.message); }
        }
      });
      req.on('end', () => { res.writeHead(204); res.end(); });
      req.on('error', () => { res.writeHead(500); res.end('chunk error'); });
      return;
    } catch (e) {
      res.writeHead(500); res.end('chunk error'); return;
    }
  }

  if (req.method === 'POST' && pathname === '/api/stream/stop') {
    stopFfmpeg();
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && pathname === '/api/stream/status') {
    return sendJson(res, 200, { ok: true, running: !!ffmpegProc, ffmpeg: { available: ffmpegAvailable(), exe: resolveFfmpeg() }, logs: ffmpegLogs.slice(-40) });
  }

  // --- Network inputs (RTSP/SRT/RTMP/HTTP → live TS for the browser) ---
  if (req.method === 'GET' && pathname === '/api/net/check') {
    const src = String(url.searchParams.get('url') || '').trim();
    if (!src) return sendJson(res, 200, { ok: false, error: 'الرابط فارغ' });
    if (/^ndi:/i.test(src)) return sendJson(res, 200, { ok: false, error: ndiRejection() });
    const scheme = (src.match(/^([a-z][a-z0-9+.-]*):\/\//i) || [])[1];
    if (!scheme || !NET_SCHEMES.includes(scheme.toLowerCase() + '://')) {
      return sendJson(res, 200, { ok: false, error: 'نوع رابط غير مدعوم: ' + (scheme ? scheme + '://' : '(بدون بروتوكول)') + ' — المسموح: rtsp, rtsps, srt, rtmp, rtmps, udp, tcp, http, https' });
    }
    if (!ffmpegAvailable()) return sendJson(res, 200, { ok: false, error: 'FFmpeg غير متوفر — لا يمكن سحب مصادر الشبكة' });
    return sendJson(res, 200, { ok: true, suggestedName: nameFromNetUrl(src) });
  }

  if (req.method === 'GET' && pathname === '/api/net/status') {
    return sendJson(res, 200, {
      ok: true,
      ffmpeg: { available: ffmpegAvailable(), exe: resolveFfmpeg() },
      inputs: [...netInputs.values()].map(e => ({ id: e.id, url: e.url, state: e.state, mode: e.mode, transcode: !!e.transcode, log: e.log.slice(-6) }))
    });
  }

  if (req.method === 'POST' && pathname === '/api/net/stop') {
    try {
      const body = JSON.parse(await readBody(req));
      killNetInput(String(body.id || ''));
      return sendJson(res, 200, { ok: true });
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: e.message || String(e) });
    }
  }

  if (req.method === 'GET' && pathname === '/api/net/stream') {
    try { return await handleNetStream(req, res, url); }
    catch (e) { if (!res.headersSent) return sendJson(res, 500, { ok: false, error: e.message || String(e) }); try { res.end(); } catch {} }
  }

  // --- NDI bridge: run a local NDI→SRT/RTSP helper and use its local URL ---
  if (req.method === 'GET' && pathname === '/api/ndi/status') {    return sendJson(res, 200, {
      ok: true,
      found: findNdiBridge(),
      command: loadNdiCommand(),
      bridges: [...ndiBridges.values()].map(b => ({
        id: b.id, source: b.source, port: b.port, protocol: b.protocol,
        state: b.state, url: b.url, pid: b.proc ? b.proc.pid : null, log: b.log.slice(-10)
      }))
    });
  }

  if (req.method === 'POST' && pathname === '/api/ndi/config') {
    try {
      const body = JSON.parse(await readBody(req));
      const cmd = String(body.command || '').trim();
      if (!cmd) return sendJson(res, 400, { ok: false, error: 'الأمر فارغ' });
      saveNdiCommand(cmd);
      return sendJson(res, 200, { ok: true, command: cmd });
    } catch (e) { return sendJson(res, 500, { ok: false, error: e.message || String(e) }); }
  }

  if (req.method === 'POST' && pathname === '/api/ndi/start') {
    try {
      const body = JSON.parse(await readBody(req));
      return await startNdiBridge(body, res);
    } catch (e) { return sendJson(res, 500, { ok: false, error: e.message || String(e) }); }
  }

  if (req.method === 'POST' && pathname === '/api/ndi/stop') {
    try {
      const body = JSON.parse(await readBody(req));
      const id = String(body.id || '');
      const b = ndiBridges.get(id);
      if (!b) return sendJson(res, 404, { ok: false, error: 'bridge not found' });
      killNdiBridge(id);
      return sendJson(res, 200, { ok: true });
    } catch (e) { return sendJson(res, 500, { ok: false, error: e.message || String(e) }); }
  }

  // ==========================================================================
  //  Network inputs — RTSP / SRT / RTMP / UDP / HTTP  →  live MPEG-TS
  //  -----------------------------------------------------------------------
  //  Browsers can't play RTSP/SRT, so FFmpeg pulls the source and pipes a
  //  chunked MPEG-TS stream over HTTP; mpegts.js (public/vendor) feeds it into
  //  a <video> element via MSE, and it then flows through the normal pipeline.
  // ==========================================================================
  function nameFromNetUrl(src){
    const rest = src.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
    const short = rest.length > 46 ? rest.slice(0, 46) + '…' : rest;
    return short || src;
  }

  function ndiRejection(){
    const bridge = findNdiBridge();
    return bridge
      ? 'NDI لا يعمل مباشرة عبر FFmpeg، لكن وُجد جسر محلي: ' + bridge + ' — شغّله أولًا ثم أضف الرابط الناتج (rtsp:// أو srt://).'
      : 'NDI يحتاج SDK خاصًا غير مضمّن في FFmpeg. الخيارات: (1) استخدم RTSP/SRT من نفس الجهاز، (2) ثبّت أداة جسر مثل ndi2srt ثم استخدم رابطها المحلي، (3) راجع قسم NDI في README.';
  }

  function killNetInput(id){
    const e = netInputs.get(id);
    if (!e) return;
    e.clientGone = true;
    if (e.proc) { try { e.proc.kill(); } catch {} e.proc = null; }
    if (e.res && !e.res.writableEnded) { try { e.res.end(); } catch {} }
    netInputs.delete(id);
  }

  // Decide copy-vs-transcode up front: mpegts.js/Chrome can only decode H.264
  // reliably, so anything else must be re-encoded. Probe failures fall back to
  // copy, and an early ffmpeg failure retries once with x264.
  function probeVideoCodec(src, isRtsp, cb){
    const exe = resolveFfmpeg();
    const probe = exe.replace(/ffmpeg(\.exe)?$/i, (m, e) => 'ffprobe' + (e || ''));
    if (probe === exe || !fs.existsSync(probe)) return cb(null);
    const args = ['-v', 'error', '-hide_banner'];
    if (isRtsp) args.push('-rtsp_transport', 'tcp');
    args.push('-analyzeduration', '2000000', '-probesize', '1000000',
              '-select_streams', 'v:0', '-show_entries', 'stream=codec_name',
              '-of', 'json', '-i', src);
    let done = false;
    const finish = (v) => { if (!done) { done = true; cb(v); } };
    let p;
    try { p = spawn(probe, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); }
    catch { return finish(null); }
    const timer = setTimeout(() => { try { p.kill(); } catch {} finish(null); }, 7000);
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.on('close', () => {
      clearTimeout(timer);
      try {
        const j = JSON.parse(out);
        const c = j.streams && j.streams[0] && j.streams[0].codec_name;
        finish(c || null);
      } catch { finish(null); }
    });
    p.on('error', () => { clearTimeout(timer); finish(null); });
  }

  async function handleNetStream(req, res, url){
    const src = String(url.searchParams.get('url') || '').trim();
    const id = String(url.searchParams.get('id') || '').trim() || ('net_' + Math.random().toString(36).slice(2, 9));
    const mode = String(url.searchParams.get('mode') || 'auto');   // auto | copy | transcode
    const loop = url.searchParams.get('loop') === '1';

    if (!src) return sendJson(res, 400, { ok: false, error: 'url مفقود' });
    if (/^ndi:/i.test(src)) return sendJson(res, 400, { ok: false, error: ndiRejection() });
    const scheme = (src.match(/^([a-z][a-z0-9+.-]*):\/\//i) || [])[1];
    if (!scheme || !NET_SCHEMES.includes(scheme.toLowerCase() + '://')) {
      return sendJson(res, 400, { ok: false, error: 'نوع رابط غير مدعوم: ' + (scheme ? scheme + '://' : '(بدون بروتوكول)') + ' — المسموح: rtsp, rtsps, srt, rtmp, rtmps, udp, tcp, http, https' });
    }
    if (!ffmpegAvailable()) return sendJson(res, 500, { ok: false, error: 'FFmpeg غير متوفر' });

    killNetInput(id);

    const isRtsp = /^rtsps?:/i.test(src);
    const entry = { id, url: src, mode, loop, state: 'probing...', proc: null, log: [], retried: false, res, clientGone: false };
    netInputs.set(id, entry);
    pushLog(`net input ${id}: probing ${src}`);

    res.writeHead(200, {
      'Content-Type': 'video/mp2t',
      'Cache-Control': 'no-cache, no-store',
      'Connection': 'close',
      'X-Accel-Buffering': 'no'
    });

    const startProc = (transcode) => {
      if (entry.clientGone) return;
      const args = ['-hide_banner', '-loglevel', 'warning', '-nostdin'];
      if (isRtsp) args.push('-rtsp_transport', 'tcp');
      if (loop) args.push('-stream_loop', '-1');
      args.push('-i', src, '-map', '0:v:0', '-map', '0:a:0?');
      if (transcode) args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-g', '15', '-pix_fmt', 'yuv420p');
      else args.push('-c:v', 'copy');
      args.push('-c:a', 'aac', '-ar', '44100', '-b:a', '128k', '-f', 'mpegts', 'pipe:1');

      let p;
      try { p = spawn(resolveFfmpeg(), args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); }
      catch (e) {
        entry.state = 'خطأ: ' + e.message;
        if (!res.writableEnded) { try { res.end(); } catch {} }
        return;
      }
      entry.proc = p;
      entry.transcode = transcode;
      entry.state = transcode ? 'مباشر (ترميز x264)' : 'مباشر (نسخ H.264)';
      entry.log.push('ffmpeg mode: ' + (transcode ? 'transcode' : 'copy'));
      pushLog(`net input ${id}: ffmpeg started (${transcode ? 'x264' : 'copy'})`);

      p.stdout.on('data', d => { if (!entry.clientGone && !res.writableEnded) res.write(d); });
      p.stderr.on('data', d => {
        const s = String(d).trim();
        if (s) { entry.log.push(s); if (entry.log.length > 60) entry.log.shift(); }
      });
      p.on('close', code => {
        if (entry.proc === p) entry.proc = null;
        if (!transcode && !entry.retried && !entry.clientGone && code !== 0) {
          entry.retried = true;
          entry.log.push(`copy failed (exit ${code}) — retrying with x264`);
          pushLog(`net input ${id}: copy failed (exit ${code}), retrying with x264`);
          entry.state = 'إعادة محاولة بالترميز...';
          startProc(true);
          return;
        }
        entry.state = entry.clientGone ? 'متوقف' : 'انتهى (رمز ' + code + ')';
        pushLog(`net input ${id}: ffmpeg exited (${code})`);
        if (!entry.clientGone && !res.writableEnded) { try { res.end(); } catch {} }
        if (entry.clientGone) netInputs.delete(id);
      });
      p.on('error', err => {
        entry.state = 'خطأ: ' + err.message;
        entry.log.push('spawn error: ' + err.message);
        if (!entry.clientGone && !res.writableEnded) { try { res.end(); } catch {} }
      });
    };

    if (mode === 'transcode') { startProc(true); }
    else if (mode === 'copy') { startProc(false); }
    else {
      // auto: probe the source codec first (fast when it works, bounded when not)
      probeVideoCodec(src, isRtsp, (codec) => {
        if (entry.clientGone) return;
        const ok = !codec || codec === 'h264';
        entry.log.push('probe: ' + (codec || 'unavailable') + ' → ' + (ok ? 'copy' : 'transcode'));
        startProc(!ok);
      });
    }

    const cleanup = () => {
      if (entry.clientGone) return;
      entry.clientGone = true;
      if (entry.proc) { try { entry.proc.kill(); } catch {} entry.proc = null; }
      entry.state = 'متوقف';
      pushLog(`net input ${id}: client disconnected`);
      setTimeout(() => { if (entry.clientGone) netInputs.delete(id); }, 5000);
    };
    req.on('close', cleanup);
    req.on('error', cleanup);
  }

  // ==========================================================================
  //  Control API  —  Stream Deck / Elgato Companion / Touch Portal / phone
  //  -----------------------------------------------------------------------
  //  Browser opens GET  /api/control/events      (Server-Sent Events, inbound)
  //  External app POST /api/control             {action, ...}  -> broadcast
  //  Browser   POST /api/control/state          {snapshot}      -> cached
  //  Anyone    GET  /api/control/state          -> last cached snapshot
  //  Anyone    GET  /api/control/actions        -> discoverable action list
  // ==========================================================================
  if (req.method === 'GET' && pathname === '/api/control/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 2000\n\n');
    const client = { res, id: ++controlClientId };
    controlClients.push(client);
    pushLog(`Control client #${client.id} connected (${controlClients.length} total)`);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 15000);
    const cleanup = () => {
      clearInterval(ping);
      const i = controlClients.indexOf(client);
      if (i >= 0) controlClients.splice(i, 1);
      pushLog(`Control client #${client.id} disconnected (${controlClients.length} total)`);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/control') {
    let payload;
    try { payload = JSON.parse(await readBody(req, 64 * 1024)); }
    catch (e) { return sendJson(res, 400, { ok: false, error: 'bad json: ' + (e.message || e) }); }
    const action = String(payload && payload.action || '').trim();
    if (!action) return sendJson(res, 400, { ok: false, error: 'missing action' });
    if (!CONTROL_ACTIONS.includes(action)) {
      return sendJson(res, 400, { ok: false, error: 'unknown action', actions: CONTROL_ACTIONS });
    }
    const args = (payload && typeof payload.args === 'object' && payload.args) ? payload.args : {};
    const delivered = broadcastControl(action, args);
    if (!delivered) {
      return sendJson(res, 503, { ok: false, error: 'no control page connected — open the studio page first' });
    }
    return sendJson(res, 200, { ok: true, action, delivered });
  }

  if (req.method === 'POST' && pathname === '/api/control/state') {
    try {
      const body = JSON.parse(await readBody(req, 512 * 1024));
      controlState = (body && typeof body === 'object') ? body : null;
      controlStateAt = Date.now();
    } catch {}
    res.writeHead(204); res.end();
    return;
  }

  if (req.method === 'GET' && pathname === '/api/control/state') {
    return sendJson(res, 200, {
      ok: true,
      connected: controlClients.length,
      ageMs: controlStateAt ? (Date.now() - controlStateAt) : null,
      ffmpeg: { available: ffmpegAvailable(), exe: resolveFfmpeg() },
      state: controlState
    });
  }

  if (req.method === 'GET' && pathname === '/api/control/actions') {
    return sendJson(res, 200, { ok: true, actions: CONTROL_ACTIONS, docs: CONTROL_DOCS });
  }

  // code version fingerprint — the control page polls this to detect outdated cached code
  if (req.method === 'GET' && pathname === '/__version') {
    const stamp = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
    return sendJson(res, 200, {
      app: stamp(path.join(PUBLIC_DIR, 'app.js')),
      html: stamp(path.join(PUBLIC_DIR, 'index.html')),
      out: stamp(path.join(PUBLIC_DIR, 'output.html'))
    });
  }

  // --- Static files ---
  const filePath = safePath(pathname);
  if (!filePath) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log(`VMix Lite running at http://localhost:${PORT}`);
  console.log('Open /index.html for control, use "Open Clean Output" for HDMI screen.');
});

// Never leave helper processes (NDI bridge, FFmpeg) orphaned when we stop.
function shutdownAll(){
  try { for (const id of [...ndiBridges.keys()]) killNdiBridge(id); } catch {}
  try { for (const [id] of netInputs) killNetInput(id); } catch {}
  try { ffmpegProc && ffmpegProc.kill(); } catch {}
}
process.on('SIGINT', () => { shutdownAll(); process.exit(0); });
process.on('SIGTERM', () => { shutdownAll(); process.exit(0); });
process.on('exit', () => { shutdownAll(); });
