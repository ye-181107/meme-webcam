// app.js: connects everything. webcam -> MediaPipe points -> rules.js -> meme on the page.
import { FaceLandmarker, HandLandmarker, PoseLandmarker } from './lib/vision_bundle.mjs';
import { POSES, Z, LIMIT, readFace, readHand, readBody, learnNeutral, measure, mouthOpenEnough, decide } from './rules.js';

const $ = id => document.getElementById(id);
const stage = $('stage'), video = $('video'), canvas = $('points'), pen = canvas.getContext('2d');
const byId = Object.fromEntries(POSES.map(p => [p.id, p]));

const LEARN_SECONDS = 6, SETTLE_SECONDS = 1.5;   // the first moments are ignored while you settle
const HOLD_MS = 400;                             // keep a meme this long after the gesture ends
const DETECT_WIDTH = 640;                        // MediaPipe looks at a smaller copy: faster
const FACE_SCALE = 2;                            // meme height compared with your face height

let models = null, stream = null, running = false;
let neutral = load('neutral');
let learning = null;                             // {start, samples} while learning your face
let shown = null, holdUntil = 0, forced = null, forcedUntil = 0;
let candidate = null, candidateSince = 0;        // gesture seen now, and since when
let place = { x: 0.5, y: 0.5, h: 0.8 };          // smoothed meme position, as fractions of the stage
let lastTime = 0, lastFrame = -1, handSpeed = 0, lastPalms = [], faceWidth = 200;

// ---------- Small helpers ----------
function load(key) { try { return JSON.parse(localStorage.getItem('memecam.' + key)); } catch { return null; } }
function save(key, v) { try { localStorage.setItem('memecam.' + key, JSON.stringify(v)); } catch { /* private mode */ } }
function status(text) { $('status').textContent = text; }
function banner(text) { $('banner').hidden = !text; $('banner').textContent = text || ''; }

// ---------- Gesture list and live bars ----------
$('list').innerHTML = POSES.map(p =>
  `<li id="g-${p.id}"><button data-id="${p.id}"><img src="memes/${p.file}" alt="" loading="lazy"><span><b>${p.name}</b>${p.how}</span></button></li>`).join('');
$('list').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  unlockSound();
  const ms = byId[b.dataset.id].hold ?? 2500;
  forced = b.dataset.id; forcedUntil = performance.now() + ms;
  if (!running) { show(forced); setTimeout(() => { if (!running && performance.now() >= forcedUntil) show(null); }, ms + 50); }
  stage.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});

// Each bar is full when the value reaches the limit used by the rule.
const METERS = [
  ['Mouth open', s => s.m.zJaw / Z.jaw], ['Smile', s => s.m.zSmile / Z.smile], ['Eyes up', s => s.m.zLookUp / Z.lookUp],
  ['Squint', s => s.m.zSquint / Z.squint], ['Wink', s => s.m.wink / LIMIT.wink], ['Disgust', s => s.m.zDisgust / Z.disgust],
  ['Head turn', s => s.m.turn / LIMIT.turn], ['Tongue', s => s.tongue / LIMIT.tongue],
  ['Hand motion', s => s.motion / LIMIT.motion],
];
$('meters').innerHTML = METERS.map(([n]) => `<div class="meter"><span>${n}</span><div><i></i></div></div>`).join('');
const meterRows = [...document.querySelectorAll('.meter')];
function drawMeters(s) {
  METERS.forEach(([, f], i) => {
    const v = s ? Math.min(Math.max(f(s), 0), 1) : 0;
    meterRows[i].querySelector('i').style.width = v * 100 + '%';
    meterRows[i].classList.toggle('over', v >= 1);
  });
}

// ---------- Sound ----------
// Browsers only allow sound after a click, so the audio is switched on by the first button press.
let audio = null, playing = null, muted = load('muted') === true;
const buffers = {};
function unlockSound() {
  if (audio) { audio.resume(); return; }
  try { audio = new AudioContext(); } catch { return; }
  for (const p of POSES.filter(p => p.sound))
    fetch('memes/' + p.sound).then(r => r.arrayBuffer()).then(b => audio.decodeAudioData(b))
      .then(b => { buffers[p.id] = b; if (shown === p.id) play(p.id); }).catch(() => {});
}
function play(id) {
  if (playing) { try { playing.stop(); } catch { /* already ended */ } playing = null; }
  if (muted || !buffers[id]) return;
  playing = audio.createBufferSource();
  playing.buffer = buffers[id]; playing.connect(audio.destination); playing.start();
}
function drawMute() { $('mute').textContent = muted ? 'Sound off' : 'Sound on'; $('mute').setAttribute('aria-pressed', muted); }
$('mute').onclick = () => { muted = !muted; save('muted', muted); drawMute(); if (muted) play(null); };
drawMute();

// ---------- Showing a meme ----------
function show(id) {
  if (id !== shown) {
    if (shown) $('g-' + shown).classList.remove('on');
    shown = id;
    const p = byId[id];
    $('panel').classList.toggle('on', !!p);
    $('nowName').textContent = p ? p.name : 'No gesture yet';
    $('nowRule').textContent = p ? 'Matched: ' + p.rule : 'When a gesture is recognised, the rule that matched appears here.';
    if (p) { $('g-' + id).classList.add('on'); $('meme').src = 'memes/' + p.file; $('meme').alt = p.name + ' meme'; }
    play(id);
  }
  $('meme').hidden = !shown;
  if (shown) {
    const s = $('meme').style;
    s.left = place.x * 100 + '%'; s.top = place.y * 100 + '%'; s.height = Math.min(place.h, 0.98) * 100 + '%';
    s.maxWidth = '98%'; s.objectFit = 'contain';
  }
}

// ---------- Drawing the points ----------
const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
function drawHand(p, size) {
  pen.strokeStyle = '#eeece6'; pen.lineWidth = size; pen.lineCap = 'round';
  pen.beginPath();
  for (const [a, b] of BONES) { pen.moveTo(...p[a]); pen.lineTo(...p[b]); }
  pen.stroke();
  pen.fillStyle = '#ff5b3a';
  for (const q of p) { pen.beginPath(); pen.arc(q[0], q[1], size * 1.6, 0, 7); pen.fill(); }
}
function drawPoints(face, hands, body) {
  pen.clearRect(0, 0, canvas.width, canvas.height);
  const s = canvas.width / 1280;
  if (face) { pen.fillStyle = 'rgba(238,236,230,.6)'; for (const q of face.pts) pen.fillRect(q[0] - s, q[1] - s, 2 * s, 2 * s); }
  if (body?.seen) {
    pen.strokeStyle = '#a9adb0'; pen.lineWidth = 3 * s; pen.beginPath();
    for (const [a, b] of [[13, 11], [11, 12], [12, 14]]) { pen.moveTo(...body.pts[a]); pen.lineTo(...body.pts[b]); }
    pen.stroke();
  }
  for (const h of hands) drawHand(h.pts, 4 * s);
}
// The still picture before the camera starts: a pointing hand, with the two points the rule compares.
const HAND = [[170,292],[200,262],[213,215],[190,190],[160,187],[168,160],[171,130],[172,100],[172,70],[143,165],[128,185],[142,215],[155,222],[122,180],[112,205],[128,228],[138,232],[100,200],[100,218],[112,232],[122,235]];
function drawPoster() {
  canvas.width = 1280; canvas.height = 720;
  const p = HAND.map(([x, y]) => [x * 2.15 + 260, y * 2.15 - 95]);
  drawHand(p, 7);
  pen.fillStyle = '#eeece6'; pen.font = '600 34px Archivo, "Segoe UI", sans-serif';
  pen.fillText('fingertip', p[8][0] + 60, p[8][1] + 12);
  pen.fillText('knuckle', p[5][0] + 68, p[5][1] + 12);
  pen.strokeStyle = '#ff5b3a'; pen.lineWidth = 3; pen.setLineDash([8, 8]); pen.beginPath();
  for (const i of [8, 5]) { pen.moveTo(p[i][0] + 18, p[i][1]); pen.lineTo(p[i][0] + 50, p[i][1]); }
  pen.stroke(); pen.setLineDash([]);
  pen.font = '400 30px Archivo, "Segoe UI", sans-serif'; pen.fillStyle = '#a9adb0';
  pen.fillText('Tip above knuckle, other', p[2][0] + 40, p[2][1] - 16);
  pen.fillText('fingers closed: pointing up', p[2][0] + 40, p[2][1] + 24);
}
drawPoster();
document.fonts?.ready.then(() => { if (!running) drawPoster(); });

// ---------- Loading MediaPipe (once) ----------
async function loadModels() {
  const names = ['face_landmarker', 'hand_landmarker', 'pose_landmarker_lite'];
  const files = [...names.map(n => `models/${n}.task`), 'lib/vision_wasm_internal.wasm'];
  const total = 31.2e6; let got = 0;
  $('load').hidden = false;
  const [face, hand, pose] = await Promise.all(files.map(async f => {
    const r = await fetch(f);
    if (!r.ok) throw new Error('Could not download ' + f);
    const parts = [], reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
      $('loadbar').style.width = Math.min(got / total, 1) * 100 + '%';
      status(`Downloading the tracking models: ${Math.round(got / 1e6)} of ${Math.round(total / 1e6)} MB`);
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }));
  status('Starting the detectors. This can take a few seconds.');
  await new Promise(r => setTimeout(r, 50));      // let the text appear before the heavy work
  // The .wasm file was downloaded above only to show real progress; the browser now reuses its copy.
  const at = f => new URL('lib/' + f, import.meta.url).href;
  const fileset = { wasmLoaderPath: at('vision_wasm_internal.js'), wasmBinaryPath: at('vision_wasm_internal.wasm') };
  const make = async (Kind, bytes, extra) => {
    const options = delegate => ({ baseOptions: { modelAssetBuffer: bytes.slice(), delegate }, runningMode: 'VIDEO', ...extra });
    try { return await Kind.createFromOptions(fileset, options('GPU')); }      // graphics card if possible
    catch { return Kind.createFromOptions(fileset, options('CPU')); }
  };
  const out = {
    face: await make(FaceLandmarker, face, { numFaces: 1, outputFaceBlendshapes: true }),
    hand: await make(HandLandmarker, hand, { numHands: 2 }),
    pose: await make(PoseLandmarker, pose, { numPoses: 1 }),
  };
  $('load').hidden = true;
  return out;
}

// ---------- Start and stop ----------
$('start').onclick = async () => {
  unlockSound();
  $('start').disabled = true;
  try {
    status('Allow the camera when your browser asks.');
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'NoCamera' });
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } });
    video.srcObject = stream;
    await video.play();
    models ??= await loadModels();
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    stage.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
    stage.classList.add('live');
    $('cover').hidden = true; $('stop').disabled = $('learn').disabled = false;
    running = true; lastTime = performance.now(); lastFrame = -1; candidate = null;
    if (!neutral) startLearning();
    requestAnimationFrame(tick);
  } catch (err) {
    stopCamera();
    status({
      NotAllowedError: 'The camera was blocked. Allow it for this page, then press Start again.',
      NotFoundError: 'No webcam found. Plug one in or switch it on, then press Start again.',
      NotReadableError: 'Another app is using your webcam. Close it, then press Start again.',
      NoCamera: 'This browser or app cannot use the camera here. Open the link in Chrome or Edge.',
    }[err.name] || 'Something went wrong: ' + (err.message || err.name));
    console.error(err);
  }
  $('start').disabled = false;
};
function stopCamera() {
  running = false; learning = null;
  stream?.getTracks().forEach(t => t.stop());
  stream = null; video.srcObject = null;
  stage.classList.remove('live'); stage.style.aspectRatio = '';
  $('cover').hidden = false; $('load').hidden = true; $('stop').disabled = $('learn').disabled = true;
  place = { x: 0.5, y: 0.5, h: 0.8 };
  banner(''); show(null); drawMeters(null); drawPoster();
  status('Camera is off.');
}
$('stop').onclick = stopCamera;
$('learn').onclick = startLearning;

// ---------- Learning your neutral face ----------
function startLearning() { learning = { start: performance.now(), samples: [] }; show(null); }
function learnStep(face, now) {
  const t = (now - learning.start) / 1000;
  if (face && t > SETTLE_SECONDS) learning.samples.push(face.expr);
  // Slow computers get fewer pictures per second, so wait for enough of them, not only for the clock.
  if (t < LEARN_SECONDS || learning.samples.length < 20) {
    const left = Math.max(1, Math.ceil(LEARN_SECONDS - t));
    banner(face ? `Look at the camera with a bored face: ${left}` : 'I cannot see your face. Move into the light, facing the camera.');
    return;
  }
  neutral = learnNeutral(learning.samples);
  save('neutral', neutral);
  learning = null; banner('');
}

// ---------- Tongue: how much of the open mouth is pink? ----------
const LIPS = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];
const mouthPen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
function tongueScore(face, hands, m) {
  if (!mouthOpenEnough(m)) return 0;
  if (hands.some(h => Math.hypot(h.palm[0] - face.mouth[0], h.palm[1] - face.mouth[1]) < 0.7 * face.w)) return 0;
  const lips = LIPS.map(i => face.pts[i]);
  const cx = lips.reduce((s, p) => s + p[0], 0) / lips.length, cy = lips.reduce((s, p) => s + p[1], 0) / lips.length;
  const poly = lips.map(([x, y]) => [cx + (x - cx) * 0.85, cy + (y - cy) * 0.85]);   // shrink a bit to leave out the lips
  const x0 = Math.floor(Math.min(...poly.map(p => p[0]))), y0 = Math.floor(Math.min(...poly.map(p => p[1])));
  const w = Math.ceil(Math.max(...poly.map(p => p[0]))) - x0, h = Math.ceil(Math.max(...poly.map(p => p[1]))) - y0;
  if (w < 8 || h < 8) return 0;
  const c = mouthPen.canvas; c.width = w; c.height = h;                               // resizing also clears it
  mouthPen.beginPath(); poly.forEach(([x, y]) => mouthPen.lineTo(x - x0, y - y0)); mouthPen.clip();
  mouthPen.drawImage(video, x0, y0, w, h, 0, 0, w, h);
  const d = mouthPen.getImageData(0, 0, w, h).data;
  let inside = 0, pink = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 200) continue;
    inside++;
    const r = d[i], g = d[i + 1], b = d[i + 2], max = Math.max(r, g, b), diff = max - Math.min(r, g, b);
    if (max <= 110 || diff / max <= 70 / 255 || max !== r) continue;                  // too dark, too grey, or not red
    const hue = 60 * (g - b) / diff;                                                  // -60..60 around red
    if (hue < 24 && hue > -40) pink++;
  }
  return inside < 40 ? 0 : pink / inside;
}

// ---------- One step per camera picture ----------
const small = document.createElement('canvas'), smallPen = small.getContext('2d');
function tick() {
  if (!running) return;
  requestAnimationFrame(tick);
  if (video.currentTime === lastFrame || video.readyState < 2) return;                // no new picture yet
  lastFrame = video.currentTime;

  const now = performance.now(), dt = Math.min(now - lastTime, 500);
  lastTime = now;
  const steps = dt / 40;                    // the original was tuned at about 25 pictures per second
  const W = video.videoWidth, H = video.videoHeight;
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; stage.style.aspectRatio = `${W} / ${H}`; }

  // 1. Points
  small.width = Math.min(DETECT_WIDTH, W); small.height = Math.round(H * small.width / W);
  smallPen.drawImage(video, 0, 0, small.width, small.height);
  const f = models.face.detectForVideo(small, now), h = models.hand.detectForVideo(small, now), b = models.pose.detectForVideo(small, now);
  const face = f.faceLandmarks[0] ? readFace(f.faceLandmarks[0], f.faceBlendshapes[0]?.categories, W, H) : null;
  const hands = h.landmarks.map(l => readHand(l, W, H));
  const body = b.landmarks[0] ? readBody(b.landmarks[0], W, H) : null;
  drawPoints(face, hands, body);
  if (learning) { learnStep(face, now); return; }

  // 2. Measurements
  const m = face ? measure(face, neutral) : null;
  const tongue = face ? tongueScore(face, hands, m) : 0;
  if (face) faceWidth = face.w;
  let speed = 0;
  if (lastPalms.length && steps > 0) {
    const moved = hands.map(k => Math.min(...lastPalms.map(p => Math.hypot(p[0] - k.palm[0], p[1] - k.palm[1])))).filter(d => d < faceWidth);
    if (moved.length) speed = Math.max(...moved) / faceWidth / steps;
  }
  const keep = 0.8 ** steps;
  handSpeed = keep * handSpeed + (1 - keep) * speed;
  lastPalms = hands.map(k => k.palm);

  // 3. Rules
  const seen = decide({ face, hands, body, m, tongue, motion: handSpeed });
  drawMeters(m && { m, tongue, motion: handSpeed });

  // 4. Meme: the gesture must last a moment to appear, then lingers a little
  if (seen !== candidate) { candidate = seen; candidateSince = now; }
  let fired = seen && now - candidateSince >= byId[seen].ms ? seen : null;
  if (now < forcedUntil) fired = forced;
  if (face) {
    const k = 1 - 0.7 ** steps, y = face.center[1] / H - 0.05 * place.h;
    place.x += k * (1 - face.center[0] / W - place.x);      // 1 - x because the video is mirrored
    place.y += k * (y - place.y);
    place.h += k * (FACE_SCALE * face.h / H - place.h);
  }
  if (fired) { holdUntil = now + (byId[fired].hold ?? HOLD_MS); show(fired); }
  else show(now < holdUntil ? shown : null);
}
