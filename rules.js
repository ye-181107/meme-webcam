// rules.js: the "brain". It gets points and numbers, and answers with a gesture name.
// Nothing here touches the page or the webcam, so it is easy to read and to test.
// Ported from its_giving_v2.py (github.com/gazijarin/itsgiving, MIT licence).

// ---------- The gestures ----------
// To swap a meme: change `file`. `rule` is what the page shows when it fires.
// `ms` = how long the gesture must last before the meme appears.
// `hold` = how long the meme stays afterwards (a wink is quick, so its meme waits for the sound).
export const POSES = [
  { id: 'pointing_up', name: 'Pointing up', file: 'pointing_up.jpg', sound: 'pointing_up.mp3', ms: 120,
    how: 'Index finger up, other fingers closed, away from your mouth.',
    rule: 'index straight AND other 3 fingers closed AND fingertip above its knuckle' },
  { id: 'thinking', name: 'Thinking', file: 'thinking.jpg', ms: 120,
    how: 'Fingertip on your lips while your eyes look up.',
    rule: 'fingertip near mouth AND eyes looking up' },
  { id: 'wink', name: 'Wink', file: 'wink.webp', sound: 'wink.mp3', ms: 160, hold: 15000,
    how: 'Close one eye, keep the other open, and face the camera.',
    rule: 'one eye much more closed than the other AND head facing the camera' },
  { id: 'middle_finger', name: 'Middle finger', file: 'middle_finger.jpg', ms: 120,
    how: 'Middle finger up, other fingers closed.',
    rule: 'middle finger straight AND other 3 fingers closed AND fingertip above its knuckle' },
  { id: 'laugh', name: 'Big laugh', file: 'laugh.jpg', ms: 200,
    how: 'Laugh with a wide smile and your mouth open.',
    rule: 'smile very wide AND mouth open' },
  { id: 'salute', name: 'Salute', file: 'salute.jpg', ms: 160,
    how: 'One flat hand, fingertips touching your temple.',
    rule: 'one open hand AND fingertip near the side of the forehead' },
  { id: 'both_hands_up', name: 'Both hands up', file: 'both_hands_up.jpg', ms: 160,
    how: 'Both open palms raised, one on each side of your head.',
    rule: 'two open hands AND both above your mouth AND on opposite sides of the face' },
  { id: 'heart', name: 'Heart hands', file: 'heart.jpg', ms: 120,
    how: 'Both hands: index tips touching, thumb tips touching.',
    rule: 'index tips close AND thumb tips close AND indexes above thumbs' },
  { id: 'time_out', name: 'Time out', file: 'time_out.jpg', ms: 120,
    how: 'Make a T: one flat hand on top, one upright hand under it.',
    rule: 'one hand horizontal AND the other vertical below it, touching' },
  { id: 'cover_nose', name: 'Cover nose', file: 'cover_nose.jpg', ms: 120,
    how: 'Both hands over your nose and mouth.',
    rule: 'both palms near mouth' },
  { id: 'crashing_out', name: 'Crashing out', file: 'crashing_out.jpg', ms: 160,
    how: 'Both hands on your head, mouth open.',
    rule: 'hands on head AND mouth open' },
  { id: 'dance', name: 'Dance', file: 'dance.jpg', ms: 240,
    how: 'Hands behind your head, elbows up, mouth closed.',
    rule: 'both elbows above shoulders AND mouth closed' },
  { id: 'nose_closed', name: 'Nose closed', file: 'nose_closed.webp', ms: 120,
    how: 'Pinch your nose.',
    rule: 'thumb and index near nose AND near each other' },
  { id: 'flirty', name: 'Flirty', file: 'flirty.jpg', ms: 120,
    how: 'Fingertip on your lips, eyes straight ahead.',
    rule: 'fingertip near mouth AND eyes not looking up' },
  { id: 'hand_up', name: 'Hand up', file: 'hand_up.jpg', ms: 120,
    how: 'Open palm raised beside your head.',
    rule: 'hand open AND above nose AND beside the face' },
  { id: 'tongue_out', name: 'Tongue out', file: 'tongue_out.jpg', ms: 200,
    how: 'Mouth open, tongue out.',
    rule: 'mouth open AND more than half of it is pink' },
  { id: 'open_mouth', name: 'Open mouth', file: 'open_mouth.jpg', ms: 160,
    how: 'Drop your jaw.',
    rule: 'jaw far more open than your neutral face' },
  { id: 'disgusted', name: 'Disgusted', file: 'disgusted.jpg', ms: 200,
    how: 'Scrunch your nose, or frown with your eyebrows down.',
    rule: 'nose scrunched OR (brows down + frown + lip up) high enough' },
  { id: 'talking_to_wall', name: 'Talking to a wall', file: 'talking_to_wall.webp', ms: 240,
    how: 'Move your hands as if you are explaining something.',
    rule: 'a hand is visible AND moving fast' },
  { id: 'suspicious', name: 'Suspicious', file: 'suspicious.jpg', ms: 320,
    how: 'Turn your head a little and squint.',
    rule: 'head turned AND eyes squinting' },
  { id: 'spin', name: 'Spin', file: 'spin.webp', ms: 600,
    how: 'Leave the camera view completely.',
    rule: 'no face AND no hands AND no body' },
];

// ---------- Limits (tune these!) ----------
// Z: how unusual compared with YOUR neutral face. FLOOR: smallest raw value allowed.
export const Z = { jaw: 6, scream: 3.5, tongueJaw: 3.5, sneer: 4.5, disgust: 14, squint: 4, lookUp: 4, smile: 5, laughJaw: 3 };
const FLOOR = { jaw: 0.30, scream: 0.18, tongueJaw: 0.18, sneer: 0.06, squint: 0.18, lookUp: 0.25, smile: 0.5, laughJaw: 0.15 };
export const LIMIT = { tongue: 0.5, turn: 0.15, motion: 0.035, wink: 0.35 };

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const avg = pts => [0, 1].map(i => pts.reduce((s, p) => s + p[i], 0) / pts.length);
// MediaPipe gives 0..1 fractions of the image; turn them into pixels.
const toPixels = (lms, W, H) => lms.map(l => [l.x * W, l.y * H]);

// ---------- What we need to know about a face, a hand and a body ----------
export function readFace(lms, shapes, W, H) {
  const p = toPixels(lms, W, H);
  const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const left = p[234], right = p[454];
  const expr = {};
  for (const c of shapes || []) expr[c.categoryName] = c.score;
  // 0 = facing the camera; further from 0 = head turned.
  expr.turn = (p[1][0] - left[0]) / Math.max(right[0] - left[0], 0.001) - 0.5;
  return { pts: p, w: x1 - x0, h: y1 - y0, center: [(x0 + x1) / 2, (y0 + y1) / 2],
    nose: p[1], top: p[10], temples: [p[127], p[356]], mouth: avg([p[13], p[14]]), eyeY: (p[33][1] + p[263][1]) / 2, expr };
}

export function readHand(lms, W, H) {
  const p = toPixels(lms, W, H);
  const dx = Math.abs(p[9][0] - p[0][0]), dy = Math.abs(p[9][1] - p[0][1]);
  // A finger is straight when its tip is clearly further from the wrist than its middle joint.
  const straight = [8, 12, 16, 20].map(t => dist(p[0], p[t]) > 1.2 * dist(p[0], p[t - 2]));
  // y grows DOWNWARDS in images, so knuckle.y - tip.y is positive when the tip is higher.
  const rise = p[5][1] - p[8][1], drift = Math.abs(p[8][0] - p[5][0]);
  // Same idea for the middle finger: p[9] is its knuckle, p[12] its tip.
  const middleUp = straight[1] && !straight[0] && !straight[2] && !straight[3]
    && p[9][1] - p[12][1] > 1.5 * Math.abs(p[12][0] - p[9][0]);
  return { pts: p, middleUp, palm: avg([p[0], p[5], p[9], p[13], p[17]]), thumb: p[4], index: p[8], middle: p[12],
    horizontal: dx > 1.5 * dy, vertical: dy > 1.5 * dx,
    open: straight.filter(Boolean).length >= 3,
    pointingUp: straight[0] && !straight[1] && !straight[2] && !straight[3] && rise > 1.5 * drift };
}

export function readBody(lms, W, H) {
  const p = toPixels(lms, W, H);
  const seen = Math.min(...[11, 12, 13, 14].map(i => lms[i].visibility ?? 1)) > 0.5;
  const shoulderY = (p[11][1] + p[12][1]) / 2;
  return { pts: p, seen, elbowsUp: seen && p[13][1] < shoulderY && p[14][1] < shoulderY };
}

// ---------- Your neutral face ----------
// Everyone's resting face is different, so we store the average and the usual wobble
// (standard deviation) of each expression, then ask "how many wobbles above normal?" (z-score).
const TYPICAL = { jawOpen: 0.08, eyeSquintLeft: 0.10, eyeSquintRight: 0.10, eyeBlinkLeft: 0.10, eyeBlinkRight: 0.10,
  noseSneerLeft: 0.03, noseSneerRight: 0.03, browDownLeft: 0.06, browDownRight: 0.06, mouthFrownLeft: 0.05,
  mouthFrownRight: 0.05, mouthUpperUpLeft: 0.05, mouthUpperUpRight: 0.05, eyeLookUpLeft: 0.10, eyeLookUpRight: 0.10 };

export function learnNeutral(samples) {
  const mean = {}, wobble = {};
  for (const key of Object.keys(samples[0])) {
    const v = samples.map(s => s[key] ?? 0);
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
    mean[key] = m;
    wobble[key] = Math.min(Math.max(sd, 0.015), 0.08);
  }
  return { mean, wobble };
}

export function measure(face, neutral) {
  const e = n => face.expr[n] ?? 0;
  const z = n => neutral && n in neutral.mean
    ? (e(n) - neutral.mean[n]) / neutral.wobble[n]
    : (e(n) - (TYPICAL[n] ?? 0.02)) / 0.035;
  const pair = n => (e(n + 'Left') + e(n + 'Right')) / 2;
  const zPair = n => (z(n + 'Left') + z(n + 'Right')) / 2;
  const cap = v => Math.min(v, 8);
  const m = {
    jaw: e('jawOpen'), zJaw: z('jawOpen'),
    sneer: pair('noseSneer'), zSneer: zPair('noseSneer'),
    squint: Math.max(pair('eyeSquint'), pair('eyeBlink')), zSquint: Math.max(zPair('eyeSquint'), zPair('eyeBlink')),
    smile: pair('mouthSmile'), zSmile: zPair('mouthSmile'),
    lookUp: pair('eyeLookUp'), zLookUp: zPair('eyeLookUp'),
    // Wink = the difference between the two eyes. In a normal blink both close, so it stays near 0.
    wink: Math.abs((e('eyeBlinkLeft') - (neutral?.mean.eyeBlinkLeft ?? 0)) - (e('eyeBlinkRight') - (neutral?.mean.eyeBlinkRight ?? 0))),
    eyeClosed: Math.max(e('eyeBlinkLeft'), e('eyeBlinkRight')),
    turn: Math.abs(face.expr.turn - (neutral?.mean.turn ?? 0)),
  };
  m.zDisgust = 2 * cap(m.zSneer) + cap(zPair('browDown')) + cap(zPair('mouthFrown')) + cap(zPair('mouthUpperUp'));
  return m;
}

export const mouthOpenEnough = m => m.zJaw >= Z.tongueJaw && m.jaw >= FLOOR.tongueJaw;

// ---------- The decision: checked top to bottom, first match wins ----------
export function decide({ face, hands, body, m, tongue, motion }) {
  if (!face) return !hands.length && !body?.seen ? 'spin' : null;

  const near = (a, b, k) => dist(a, b) < k * face.w;   // "within k face widths", so distance to the camera doesn't matter
  const screaming = m.zJaw >= Z.scream && m.jaw >= FLOOR.scream;

  if (hands.length >= 2) {
    const [a, b] = hands;
    for (const [top, under] of [[a, b], [b, a]])
      if (top.horizontal && under.vertical && top.palm[1] < under.palm[1] && near(under.middle, top.palm, 0.6)) return 'time_out';
    if (near(a.index, b.index, 0.3) && near(a.thumb, b.thumb, 0.3) && a.index[1] + b.index[1] < a.thumb[1] + b.thumb[1]) return 'heart';
    if (near(a.palm, face.mouth, 0.6) && near(b.palm, face.mouth, 0.6)) return 'cover_nose';
    const onHead = h => h.palm[1] < face.eyeY && Math.abs(h.palm[0] - face.nose[0]) < 1.1 * face.w && h.palm[1] > face.top[1] - 0.8 * face.h;
    if (onHead(a) && onHead(b) && screaming) return 'crashing_out';
    const side = h => (h.palm[0] - face.nose[0]) / face.w;      // below 0 = left of the face, above 0 = right
    const raised = h => h.open && h.palm[1] < face.mouth[1] && Math.abs(side(h)) > 1.1;
    if (raised(a) && raised(b) && side(a) * side(b) < 0) return 'both_hands_up';
  }

  const nearHead = h => Math.abs(h.palm[0] - face.nose[0]) < 1.3 * face.w && h.palm[1] < face.eyeY + 0.3 * face.h;
  if (body?.elbowsUp && hands.every(nearHead)) return screaming ? 'crashing_out' : 'dance';

  for (const h of hands) {
    if (h.middleUp) return 'middle_finger';
    if (near(h.thumb, face.nose, 0.35) && near(h.index, face.nose, 0.35) && near(h.thumb, h.index, 0.3)) return 'nose_closed';
    if (near(h.index, face.mouth, 0.22) && !near(h.palm, face.mouth, 0.3))
      return m.zLookUp >= Z.lookUp && m.lookUp >= FLOOR.lookUp ? 'thinking' : 'flirty';
    if (h.pointingUp && !near(h.index, face.mouth, 0.45)) return 'pointing_up';
    if (hands.length === 1 && h.open && face.temples.some(t => near(h.index, t, 0.3) || near(h.middle, t, 0.3))) return 'salute';
    if (h.open && h.palm[1] < face.nose[1] && Math.abs(h.palm[0] - face.nose[0]) > 0.8 * face.w) return 'hand_up';
  }

  if (tongue > LIMIT.tongue) return 'tongue_out';
  if (m.zSmile >= Z.smile && m.smile >= FLOOR.smile && m.zJaw >= Z.laughJaw && m.jaw >= FLOOR.laughJaw) return 'laugh';
  if (m.zJaw >= Z.jaw && m.jaw >= FLOOR.jaw) return 'open_mouth';
  if (m.wink >= LIMIT.wink && m.eyeClosed >= 0.45 && m.turn < LIMIT.turn) return 'wink';
  if ((m.zSneer >= Z.sneer && m.sneer >= FLOOR.sneer) || m.zDisgust >= Z.disgust) return 'disgusted';
  if (hands.length && motion > LIMIT.motion) return 'talking_to_wall';
  if (m.turn > LIMIT.turn && m.zSquint >= Z.squint && m.squint >= FLOOR.squint) return 'suspicious';
  return null;
}
