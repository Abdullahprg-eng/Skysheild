/* SKYSHIELD frontend — rendering, effects and HTTP calls only.
   All game rules and DSA live in the C++ engine; this file only reacts to the snapshots it sends. */
const $ = id => document.getElementById(id);
const canvas = $('radar'), ctx = canvas.getContext('2d');
const arena = document.querySelector('.arena');

const TICK_MS = 160;               // visual interpolation estimate between C++ snapshots
const FIRE_COOLDOWN_MS = 150;
const ORIGIN = { x: .08, y: .12 }; // where simulated tokens start on the map
const ZONE_R = .05;               // engine's protected-zone radius (normalised coords)
const SHIELD_MAX = 35;             // engine shield duration in ticks
const names = ['Israel', 'Eastvale', 'Central', 'Westhaven', 'Southridge'];
const LINKS = [[0, 1], [0, 2], [1, 2], [1, 3], [2, 3], [2, 4], [3, 4]];

let state = null, prev = null, selected = 2, destination = { x: .55, y: .76 };
let pollTimer = null, lastSnapshotAt = 0, rafId = 0, sweepAngle = 0;
let reqSeq = 0, appliedSeq = 0, overlayMode = null, lastFire = 0;
let hover = null, lastFrame = performance.now(), time = 0;

/* ------------------------------------------------------------------ helpers */
function setHtml(el, html) { if (el._h !== html) { el._h = html; el.innerHTML = html; } }
function escapeHtml(t) { return String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function retrigger(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
const PRIORITY_COLOR = ['', '#54e0a0', '#a6e05a', '#ffca70', '#ff9a5c', '#ff657b'];

/* ------------------------------------------------------------------ sound (synthesised, no files) */
let audio = null, muted = false;
try { muted = localStorage.getItem('skyshield-muted') === '1'; } catch (_) {}
function ac() {
  if (muted) return null;
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    return audio;
  } catch (_) { return null; }
}
function noiseBuffer(a, secs) {
  const b = a.createBuffer(1, Math.floor(a.sampleRate * secs), a.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
const sfx = {
  boom(power = 1) {
    const a = ac(); if (!a) return; const t = a.currentTime;
    const n = a.createBufferSource(); n.buffer = noiseBuffer(a, 1.4);
    const lp = a.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2600, t); lp.frequency.exponentialRampToValueAtTime(90, t + .9 * power);
    const g = a.createGain(); g.gain.setValueAtTime(.55 * Math.min(1, power), t); g.gain.exponentialRampToValueAtTime(.001, t + 1.1 * power);
    n.connect(lp).connect(g).connect(a.destination); n.start(t); n.stop(t + 1.4);
    const o = a.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(34, t + .5);
    const og = a.createGain(); og.gain.setValueAtTime(.7, t); og.gain.exponentialRampToValueAtTime(.001, t + .6);
    o.connect(og).connect(a.destination); o.start(t); o.stop(t + .65);
  },
  zap() {
    const a = ac(); if (!a) return; const t = a.currentTime;
    const o = a.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(1500, t); o.frequency.exponentialRampToValueAtTime(380, t + .28);
    const g = a.createGain(); g.gain.setValueAtTime(.22, t); g.gain.exponentialRampToValueAtTime(.001, t + .32);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + .35);
  },
  shield() {
    const a = ac(); if (!a) return; const t = a.currentTime;
    const o = a.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(260, t); o.frequency.exponentialRampToValueAtTime(980, t + .35);
    const g = a.createGain(); g.gain.setValueAtTime(.001, t); g.gain.linearRampToValueAtTime(.2, t + .12); g.gain.exponentialRampToValueAtTime(.001, t + .5);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + .55);
  },
  launch() {
    const a = ac(); if (!a) return; const t = a.currentTime;
    const n = a.createBufferSource(); n.buffer = noiseBuffer(a, .5);
    const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2;
    bp.frequency.setValueAtTime(400, t); bp.frequency.exponentialRampToValueAtTime(2400, t + .35);
    const g = a.createGain(); g.gain.setValueAtTime(.16, t); g.gain.exponentialRampToValueAtTime(.001, t + .42);
    n.connect(bp).connect(g).connect(a.destination); n.start(t); n.stop(t + .5);
  },
  alarm() {
    const a = ac(); if (!a) return; const t = a.currentTime;
    for (let i = 0; i < 3; i++) {
      const o = a.createOscillator(); o.type = 'sawtooth';
      const s = t + i * .32; o.frequency.setValueAtTime(440, s); o.frequency.linearRampToValueAtTime(220, s + .28);
      const g = a.createGain(); g.gain.setValueAtTime(.13, s); g.gain.exponentialRampToValueAtTime(.001, s + .3);
      o.connect(g).connect(a.destination); o.start(s); o.stop(s + .32);
    }
  },
  level() {
    const a = ac(); if (!a) return; const t = a.currentTime;
    [523, 659, 784, 1047].forEach((f, i) => {
      const o = a.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      const g = a.createGain(), s = t + i * .09;
      g.gain.setValueAtTime(.001, s); g.gain.linearRampToValueAtTime(.16, s + .02); g.gain.exponentialRampToValueAtTime(.001, s + .4);
      o.connect(g).connect(a.destination); o.start(s); o.stop(s + .45);
    });
  },
  tick() {
    const a = ac(); if (!a) return; const t = a.currentTime;
    const o = a.createOscillator(); o.type = 'square'; o.frequency.value = 880;
    const g = a.createGain(); g.gain.setValueAtTime(.05, t); g.gain.exponentialRampToValueAtTime(.001, t + .05);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + .06);
  }
};

/* ------------------------------------------------------------------ FX engine */
const particles = [], rings = [], floaters = [], scorches = [], timeline = [];
const shake = { mag: 0 };
const cityFx = Array.from({ length: 5 }, () => ({ hit: 0, shieldHit: 0, deploy: 1, heal: 0, lostAt: 0, emit: 0 }));
// Deterministic per-city crack / ruin geometry so a damaged city always looks the same.
const cityGeo = names.map((_, i) => {
  let s = 91 + i * 17; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return {
    cracks: Array.from({ length: 9 }, () => ({ a: r() * Math.PI * 2, l: 9 + r() * 14, bend: (r() - .5) * 1.2 })),
    rubble: Array.from({ length: 11 }, (_, k) => ({ a: k / 11 * Math.PI * 2 + r() * .4, d: 11 + r() * 8, s: 2 + r() * 3.5 })),
    embers: Array.from({ length: 7 }, () => ({ a: r() * Math.PI * 2, d: r() * 11, p: r() * 6 }))
  };
});
const stars = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), s: rand(.4, 1.5), p: rand(0, 6) }));
const trails = new Map(); // token id -> { pts:[], p:displayProgress, pinged }

function addParticle(p) { if (particles.length < 1600) particles.push(p); }
function after(ms, fn) { timeline.push({ at: time + ms / 1000, fn }); }
function addShake(m) { shake.mag = Math.min(34, Math.max(shake.mag, m)); }
function flashScreen(color, ms = 380, strength = .55) {
  const f = $('fxFlash'); f.style.setProperty('--flash', color); f.style.setProperty('--flash-a', strength);
  f.style.animationDuration = ms + 'ms'; retrigger(f, 'go');
}
function ring(x, y, o) { rings.push(Object.assign({ x, y, r: 4, grow: 140, life: .6, max: .6, width: 2, color: '255,255,255', ell: false }, o, { max: o.life || .6 })); }
function floatText(x, y, text, color, size = 13) { floaters.push({ x, y, text, color, size, life: 1.4, max: 1.4 }); }

function fireColor(t) { // t: 1 (new) -> 0 (dead)
  if (t > .66) return [255, 235, 170];
  if (t > .33) return [255, 150 + (t - .33) * 240, 40];
  return [160 + t * 280, 40 + t * 90, 30];
}

function explode(x, y, scale = 1, kind = 'impact') {
  const col = kind === 'absorb' ? [[120, 240, 255], [66, 216, 232], [255, 255, 255]] : [[255, 240, 190], [255, 150, 50], [255, 90, 40]];
  if (kind === 'impact') {
    addParticle({ type: 'blast', x, y, vx: 0, vy: 0, life: .42 * scale, max: .42 * scale, size: 62 * scale, drag: 1, g: 0 });
    for (let i = 0; i < 30 * scale; i++) { const a = rand(0, 6.28), s = rand(30, 230) * scale; addParticle({ type: 'fire', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(.45, 1.0), max: 1, size: rand(5, 15) * scale, drag: .93, g: -30 }); }
    for (let i = 0; i < 36 * scale; i++) { const a = rand(0, 6.28), s = rand(120, 470) * scale; addParticle({ type: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(.35, .95), max: .95, size: rand(1, 2.2), drag: .94, g: 260, color: col[Math.floor(rand(0, 3))] }); }
    for (let i = 0; i < 16 * scale; i++) { const a = rand(-3.3, .2), s = rand(60, 260) * scale; addParticle({ type: 'debris', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(.7, 1.5), max: 1.5, size: rand(2, 5), drag: .97, g: 520, rot: rand(0, 6), vr: rand(-12, 12) }); }
    for (let i = 0; i < 14 * scale; i++) { const a = rand(0, 6.28), s = rand(8, 55); addParticle({ type: 'smoke', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 25, life: rand(1.4, 2.8), max: 2.8, size: rand(9, 18) * scale, drag: .97, g: -14 }); }
    ring(x, y, { grow: 330 * scale, life: .55, width: 4, color: '255,200,110' });
    ring(x, y, { grow: 200 * scale, life: .75, width: 2, color: '255,90,70' });
    scorches.push({ x, y, r: rand(9, 16) * scale, life: 22, max: 22 });
    addShake(8 * scale); flashScreen('255,70,50', 360, .26 * Math.min(1.6, scale));
    sfx.boom(Math.min(1.4, scale));
  } else if (kind === 'absorb') {
    addParticle({ type: 'blast', x, y, vx: 0, vy: 0, life: .3, max: .3, size: 44, drag: 1, g: 0, cool: true });
    for (let i = 0; i < 26; i++) { const a = rand(0, 6.28), s = rand(80, 340); addParticle({ type: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(.3, .8), max: .8, size: rand(1, 2), drag: .92, g: 40, color: col[Math.floor(rand(0, 3))] }); }
    for (let i = 0; i < 8; i++) { const a = rand(0, 6.28), s = rand(40, 130); addParticle({ type: 'hex', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(.5, 1), max: 1, size: rand(3, 7), drag: .93, g: 0, rot: rand(0, 6), vr: rand(-6, 6) }); }
    ring(x, y, { grow: 190, life: .5, width: 3, color: '120,240,255' });
    ring(x, y, { grow: 110, life: .7, width: 1.5, color: '255,255,255' });
    addShake(2.5); flashScreen('66,216,232', 300, .16); sfx.zap();
  } else if (kind === 'fizzle') {
    for (let i = 0; i < 9; i++) { const a = rand(0, 6.28), s = rand(10, 60); addParticle({ type: 'smoke', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(.5, 1), max: 1, size: rand(5, 9), drag: .94, g: 0 }); }
    for (let i = 0; i < 8; i++) { const a = rand(0, 6.28), s = rand(30, 110); addParticle({ type: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(.3, .6), max: .6, size: 1.2, drag: .92, g: 0, color: [150, 190, 210] }); }
    ring(x, y, { grow: 70, life: .5, width: 1.5, color: '140,180,200' });
  }
}

function destroyCity(i, c, w, h) { // the big one: chain of explosions + permanent ruin
  const x = c.x * w, y = c.y * h; cityFx[i].lostAt = time;
  explode(x, y, 1.8, 'impact'); addShake(24); flashScreen('255,255,255', 260, .7);
  after(160, () => flashScreen('255,40,40', 700, .45));
  for (let k = 1; k <= 6; k++) after(k * 130, () => { explode(x + rand(-30, 30), y + rand(-22, 22), rand(.7, 1.3), 'impact'); addShake(12); });
  after(300, () => ring(x, y, { grow: 520, life: 1.1, width: 6, color: '255,120,70' }));
  after(500, () => ring(x, y, { grow: 380, life: 1.3, width: 3, color: '255,255,255' }));
  sfx.alarm();
  showBanner('ZONE LOST', 'crit', `${c.name} is offline`);
  arena.classList.remove('quake'); retrigger(arena, 'quake');
}

function showBanner(text, kind, sub = '') {
  const b = $('banner'); b.className = 'banner ' + kind;
  b.innerHTML = `<b>${escapeHtml(text)}</b>${sub ? `<span>${escapeHtml(sub)}</span>` : ''}`;
  void b.offsetWidth; b.classList.add('show');
}

/* ------------------------------------------------------------------ snapshot diffing -> effects */
function posOf(t, w, h) { return { x: t.x * w, y: t.y * h }; }

function applyDiff(s, old) {
  const r = canvas.getBoundingClientRect(), w = r.width, h = r.height;
  const reset = !old || s.score < old.score - 200 || (old.ended && !s.ended) || (!s.started && !s.ended && old.started);
  if (reset) {
    particles.length = rings.length = floaters.length = scorches.length = timeline.length = 0; trails.clear();
    cityFx.forEach(f => { f.hit = f.shieldHit = 0; f.deploy = 1; f.lostAt = 0; });
    return;
  }
  const events = s.events || [];
  // 1) Tokens that disappeared this snapshot -> work out how they ended from the event log.
  const alive = new Set(s.tokens.map(t => t.id));
  old.tokens.forEach(t => {
    if (alive.has(t.id)) return;
    const tag = 'T-' + t.id + ' ';
    const ev = events.find(e => e.startsWith(tag)) || '';
    const p = posOf(t, w, h);
    const city = t.target >= 0 ? s.cities[t.target] : null;
    if (ev.includes('absorbed')) {
      explode(p.x, p.y, 1, 'absorb'); cityFx[t.target].shieldHit = 1;
      floatText(city.x * w, city.y * h - 34, `+${100 + s.level * 10}`, '#7dffd0', 15);
      retrigger($('score'), 'glow-up');
    } else if (ev.includes('reached')) {
      explode(p.x, p.y, 1.25, 'impact'); cityFx[t.target].hit = 1;
      floatText(city.x * w, city.y * h - 34, '−25% INTEGRITY', '#ff8294', 11);
      floatText(city.x * w + 30, city.y * h - 12, '−30', '#ff657b', 13);
      const card = $('zones').children[t.target]; if (card) retrigger(card, 'hit');
      retrigger($('cityCount').parentElement, 'alert-hit');
    } else if (ev.includes('harmlessly')) {
      explode(p.x, p.y, 1, 'fizzle');
    } else if (city && s.cities[t.target].shieldTicks > 0 && s.cities[t.target].hp === old.cities[t.target].hp) {
      explode(p.x, p.y, 1, 'absorb'); cityFx[t.target].shieldHit = 1;
    } else if (city && s.cities[t.target].hp < old.cities[t.target].hp) {
      explode(p.x, p.y, 1.25, 'impact'); cityFx[t.target].hit = 1;
    } else explode(p.x, p.y, .6, 'fizzle');
    trails.delete(t.id);
  });
  // 2) New tokens: launch flash.
  const was = new Set(old.tokens.map(t => t.id));
  s.tokens.forEach(t => { if (!was.has(t.id)) { launchFx(w, h); sfx.launch(); } });
  // 3) Shield switched on / city destroyed / city repaired.
  s.cities.forEach((c, i) => {
    const o = old.cities[i], x = c.x * w, y = c.y * h;
    if (c.shieldTicks > 0 && o.shieldTicks <= 0) {
      cityFx[i].deploy = 0; ring(x, y, { grow: 150, life: .6, width: 3, color: '66,216,232', ell: false });
      ring(x, y, { grow: 80, life: .8, width: 1.5, color: '255,255,255' });
      for (let k = 0; k < 14; k++) { const a = k / 14 * 6.28; addParticle({ type: 'spark', x: x + Math.cos(a) * 30, y: y + Math.sin(a) * 30, vx: Math.cos(a) * 60, vy: Math.sin(a) * 60, life: .6, max: .6, size: 1.5, drag: .9, g: 0, color: [120, 240, 255] }); }
      floatText(x, y - 40, 'SHIELD ONLINE', '#7aeaf4', 10); sfx.shield();
    }
    if (c.hp <= 0 && o.hp > 0) { destroyCity(i, c, w, h); const card = $('zones').children[i]; if (card) retrigger(card, 'hit'); }
    if (c.hp > o.hp && c.hp > 0) { cityFx[i].heal = 1; floatText(x, y - 40, `+${c.hp - o.hp}% REPAIRED`, '#54e0a0', 10); }
  });
  // 4) Level up.
  if (s.level > old.level) {
    showBanner('LEVEL ' + s.level, 'good', 'Surviving zones serviced');
    flashScreen('84,224,160', 600, .22); sfx.level(); retrigger($('levelPill'), 'level-pop');
    s.cities.forEach((c, i) => { if (c.hp > 0) ring(c.x * w, c.y * h, { grow: 120, life: .9, width: 2, color: '84,224,160' }); });
  }
  // 5) Game over.
  if (s.ended && !old.ended) { addShake(30); flashScreen('255,0,0', 1200, .5); }
}

function launchFx(w, h) {
  const x = ORIGIN.x * w, y = ORIGIN.y * h;
  ring(x, y, { grow: 90, life: .45, width: 2, color: '255,202,112' });
  for (let i = 0; i < 12; i++) { const a = rand(-.4, 1.9), s = rand(60, 200); addParticle({ type: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(.2, .5), max: .5, size: 1.5, drag: .9, g: 0, color: [255, 220, 150] }); }
}

/* ------------------------------------------------------------------ DOM rendering */
let zonesBuilt = false, shownScore = 0, scoreAnim = 0;
function buildStatic() {
  if (zonesBuilt) return; zonesBuilt = true;
  $('zones').innerHTML = names.map((n, i) => `<div class="zone" data-z="${i}"><div class="zone-main"><b>${n}</b><div class="health"><i></i></div></div><span class="zone-state">100%</span></div>`).join('');
  $('cityButtons').innerHTML = names.map((n, i) => `<button type="button" data-city="${i}" aria-pressed="false">${n}</button>`).join('');
}
function countTo(el, to) {
  cancelAnimationFrame(scoreAnim);
  const from = shownScore, t0 = performance.now(), dur = 520;
  const step = now => {
    const k = clamp((now - t0) / dur, 0, 1), e = 1 - Math.pow(1 - k, 3);
    shownScore = Math.round(lerp(from, to, e)); el.textContent = String(shownScore).padStart(4, '0');
    if (k < 1) scoreAnim = requestAnimationFrame(step);
  };
  scoreAnim = requestAnimationFrame(step);
}
function bump(el) { retrigger(el, 'bump'); }
function eventClass(e) {
  if (/reached|condition reduced|insufficient/.test(e)) return ['ev-hit', '✹'];
  if (/absorbed/.test(e)) return ['ev-absorb', '◈'];
  if (/shield/i.test(e)) return ['ev-shield', '⬡'];
  if (/Level \d+ reached/.test(e)) return ['ev-level', '▲'];
  if (/ended/.test(e)) return ['ev-hit', '✕'];
  if (/harmlessly|open grid/.test(e)) return ['ev-neutral', '○'];
  return ['ev-info', '•'];
}

function render(s) {
  buildStatic();
  const old = state; prev = old; state = s; applyDiff(s, old);
  const live = s.cities.filter(c => c.hp > 0).length;
  if (!old || old.level !== s.level) $('level').textContent = s.level;
  if (!old || old.score !== s.score) { countTo($('score'), s.score); bump($('score')); }
  if (!old || old.charge !== s.charge) { $('charge').textContent = s.charge + '%'; $('chargeBar').style.width = s.charge + '%'; }
  $('chargeBar').parentElement.classList.toggle('low', s.charge < 25);
  $('chargeBar').parentElement.classList.toggle('full', s.charge >= 100);
  const cc = $('cityCount'); const ctext = live + ' / 5';
  if (cc.textContent !== ctext) { cc.textContent = ctext; }
  cc.parentElement.classList.toggle('crit', live <= 2 && s.started);
  $('zoneCount').textContent = live;
  if (!old || old.alerts.length !== s.alerts.length) { bump($('alertCount')); bump($('queueCount')); }
  $('alertCount').textContent = s.alerts.length; $('queueCount').textContent = s.alerts.length;
  $('alertCount').parentElement.classList.toggle('hot', s.alerts.length > 0);

  // Zone cards: updated in place so CSS transitions and animations survive.
  [...$('zones').children].forEach((el, i) => {
    const c = s.cities[i]; if (!c) return;
    const bar = el.querySelector('.health i'), st = el.querySelector('.zone-state');
    bar.style.width = c.hp + '%';
    bar.style.background = c.hp > 50 ? '#54e0a0' : c.hp > 25 ? '#ffca70' : '#ff657b';
    const label = c.hp <= 0 ? 'OFFLINE' : c.shieldTicks > 0 ? 'SHIELDED' : c.hp + '%';
    if (st.textContent !== label) st.textContent = label;
    st.className = 'zone-state ' + (c.hp <= 0 ? 'damaged' : c.shieldTicks > 0 ? 'shielded' : '');
    el.classList.toggle('destroyed', c.hp <= 0);
    el.classList.toggle('critical', c.hp > 0 && c.hp <= 25);
    el.classList.toggle('damaged', c.hp > 25 && c.hp <= 50);
    el.classList.toggle('is-shielded', c.hp > 0 && c.shieldTicks > 0);
    el.classList.toggle('is-selected', i === selected && c.hp > 0);
  });
  [...$('cityButtons').children].forEach((b, i) => {
    const on = i === selected, dead = s.cities[i].hp <= 0;
    b.classList.toggle('active', on); b.classList.toggle('dead', dead); b.setAttribute('aria-pressed', String(on)); b.disabled = dead;
  });

  // Alerts: only brand-new rows animate in.
  const seen = render._seen || (render._seen = new Set());
  const html = s.alerts.length ? s.alerts.slice(0, 6).map(a => {
    const fresh = !seen.has(a.id);
    return `<div class="alert p${a.priority}${fresh ? ' new' : ''}"><b>T-${a.id} · ${a.target >= 0 ? s.cities[a.target].name : 'Open grid'}</b><span class="prio" title="Priority ${a.priority}">${'▮'.repeat(a.priority)}<i>${'▮'.repeat(5 - a.priority)}</i></span></div>`;
  }).join('') : '<div class="empty">No active alerts.</div>';
  s.alerts.forEach(a => seen.add(a.id)); if (s.alerts.length === 0 && seen.size > 400) seen.clear();
  setHtml($('alerts'), html);

  // Event log with icons and colour by type; fresh lines flash.
  let fresh = 0;
  if (old && old.events.length) { const first = old.events[0]; fresh = s.events.findIndex((e, k) => e === first && s.events.slice(k + 1, k + 3).join() === old.events.slice(1, 3).join()); if (fresh < 0) fresh = 0; }
  else fresh = s.events.length ? 1 : 0;
  setHtml($('events'), s.events.map((e, k) => { const [cls, ico] = eventClass(e); return `<div class="${cls}${k < fresh ? ' new' : ''}"><i>${ico}</i>${escapeHtml(e)}</div>`; }).join(''));

  $('selectedZone').textContent = `X ${Math.round(destination.x * 100)}% · Y ${Math.round(destination.y * 100)}%`;
  $('selectedZoneShield').textContent = s.cities[selected]?.name || 'None';
  const active = s.started && !s.paused && !s.ended;
  $('send').disabled = !active; $('shield').disabled = !active || s.cities[selected].hp <= 0 || s.charge < 25;
  $('pause').textContent = s.paused ? '▶ Resume' : 'Ⅱ Pause';
  arena.classList.toggle('paused', s.paused);
  arena.classList.toggle('danger-state', s.started && !s.ended && (live <= 2 || s.cities.some(c => c.hp > 0 && c.hp <= 25)));
  document.body.classList.toggle('game-over', s.ended);

  const mode = (!s.started && !s.ended) ? 'ready' : s.ended ? 'ended' : 'running';
  if (mode !== overlayMode) {
    overlayMode = mode; const o = $('overlay');
    if (mode === 'ready') { o.classList.remove('hidden', 'gameover'); o.innerHTML = '<div class="cross"><span>⌖</span></div><h2>Ready for simulation?</h2><p>Protect five fictional city zones using temporary energy shields.</p><button id="start" class="primary">▶ Start simulation <small>(Enter)</small></button>'; }
    else if (mode === 'ended') { o.classList.remove('hidden'); o.classList.add('gameover'); o.innerHTML = `<div class="cross">✕</div><h2 data-text="SIMULATION ENDED">Simulation ended</h2><p>All city zones are offline. Final score: <b class="final">${s.score}</b> · Level ${s.level}</p><button id="start" class="primary">↻ Restart simulation <small>(Enter)</small></button>`; }
    else o.classList.add('hidden');
  }
  lastSnapshotAt = performance.now();
  updateTip();
}

/* ------------------------------------------------------------------ networking */
async function api(action, target) {
  const payload = action === 'SEND' ? { action, x: destination.x, y: destination.y } : { action, target };
  if (action === 'START') { $('overlay').classList.add('hidden'); overlayMode = 'running'; }
  const id = ++reqSeq;
  try {
    const r = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await r.json(); if (!r.ok) throw new Error(data.error || 'Request failed');
    $('online').classList.remove('offline'); $('onlineText').textContent = 'C++ ENGINE CONNECTED';
    if (id > appliedSeq) { appliedSeq = id; lastSnapshotAt = performance.now(); render(data); }
    return data;
  } catch (err) { if (action === 'START') overlayMode = null; throw err; }
}
async function poll() {
  const t0 = performance.now(), id = ++reqSeq;
  try {
    const r = await fetch('/api/state', { cache: 'no-store' }); const next = await r.json();
    $('online').classList.remove('offline'); $('onlineText').textContent = 'C++ ENGINE CONNECTED';
    if (id > appliedSeq) { appliedSeq = id; lastSnapshotAt = performance.now(); render(next); }
  } catch (e) { $('online').classList.add('offline'); $('onlineText').textContent = 'ENGINE OFFLINE — RETRYING'; }
  pollTimer = setTimeout(poll, Math.max(0, TICK_MS - (performance.now() - t0)));
}

/* ------------------------------------------------------------------ canvas drawing */
function additive(on) { ctx.globalCompositeOperation = on ? 'lighter' : 'source-over'; }

function updateFx(dt) {
  for (let i = timeline.length - 1; i >= 0; i--) if (time >= timeline[i].at) { const f = timeline[i].fn; timeline.splice(i, 1); f(); }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i]; p.life -= dt; if (p.life <= 0) { particles.splice(i, 1); continue; }
    const d = Math.pow(p.drag, dt * 60); p.vx *= d; p.vy *= d; p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
    if (p.rot !== undefined) p.rot += p.vr * dt;
  }
  for (let i = rings.length - 1; i >= 0; i--) { const q = rings[i]; q.life -= dt; if (q.life <= 0) { rings.splice(i, 1); continue; } q.r += q.grow * dt; q.grow *= Math.pow(.93, dt * 60); }
  for (let i = floaters.length - 1; i >= 0; i--) { const f = floaters[i]; f.life -= dt; f.y -= 26 * dt; if (f.life <= 0) floaters.splice(i, 1); }
  for (let i = scorches.length - 1; i >= 0; i--) { scorches[i].life -= dt; if (scorches[i].life <= 0) scorches.splice(i, 1); }
  shake.mag *= Math.pow(.88, dt * 60); if (shake.mag < .15) shake.mag = 0;
  cityFx.forEach(f => { f.hit = Math.max(0, f.hit - dt * 2.2); f.shieldHit = Math.max(0, f.shieldHit - dt * 2.6); f.heal = Math.max(0, f.heal - dt * 1.2); f.deploy = Math.min(1, f.deploy + dt * 2.4); });
}

function drawParticles() {
  for (const p of particles) {
    const t = p.life / p.max;
    switch (p.type) {
      case 'blast': { // white-hot fireball flash
        const r = p.size * (1.15 - t * .6), g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        const c = p.cool ? '120,240,255' : '255,200,120'; additive(true);
        g.addColorStop(0, `rgba(255,255,255,${t})`); g.addColorStop(.35, `rgba(${c},${t * .8})`); g.addColorStop(1, `rgba(${c},0)`);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.283); ctx.fill(); additive(false); break;
      }
      case 'fire': {
        const [r, g2, b] = fireColor(t), rad = p.size * (.5 + (1 - t) * .8); additive(true);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
        g.addColorStop(0, `rgba(${r},${g2 | 0},${b},${t * .85})`); g.addColorStop(1, `rgba(${r},${g2 | 0},${b},0)`);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, 6.283); ctx.fill(); additive(false); break;
      }
      case 'spark': {
        const c = p.color || [255, 220, 150]; additive(true);
        ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${t})`; ctx.lineWidth = p.size; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * .04, p.y - p.vy * .04); ctx.stroke(); additive(false); break;
      }
      case 'smoke': {
        const rad = p.size * (1.1 + (1 - t) * 1.6);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
        g.addColorStop(0, `rgba(120,132,145,${Math.min(.55, t * .6)})`); g.addColorStop(1, 'rgba(90,100,112,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, 6.283); ctx.fill(); break;
      }
      case 'debris':
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = `rgba(${t > .5 ? '255,170,90' : '90,70,60'},${Math.min(1, t * 1.6)})`;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2); ctx.restore(); break;
      case 'hex': {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); additive(true);
        ctx.strokeStyle = `rgba(120,240,255,${t})`; ctx.lineWidth = 1.2; hexPath(p.size); ctx.stroke(); additive(false); ctx.restore(); break;
      }
    }
  }
  ctx.lineCap = 'butt';
}
function hexPath(r) { ctx.beginPath(); for (let k = 0; k < 6; k++) { const a = k / 6 * 6.283 + .52; ctx[k ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } ctx.closePath(); }

function drawRings() {
  additive(true);
  for (const q of rings) {
    const t = q.life / q.max; ctx.strokeStyle = `rgba(${q.color},${t * .9})`; ctx.lineWidth = q.width * t + .5;
    ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, 6.283); ctx.stroke();
  }
  additive(false);
}

function nearestZone(nx, ny) {
  if (!state) return -1; let best = 1e9, bi = -1;
  state.cities.forEach((c, i) => { const d = Math.hypot(nx - c.x, ny - c.y); if (d < best) { best = d; bi = i; } });
  return best <= ZONE_R && state.cities[bi].hp > 0 ? bi : -1; // same rule as the C++ engine
}

function drawBackground(w, h, now) {
  const bg = ctx.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#061523'); bg.addColorStop(1, '#0a2030');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  for (const s of stars) { const a = .25 + .35 * Math.sin(now / 900 + s.p); ctx.fillStyle = `rgba(160,220,240,${a})`; ctx.fillRect(s.x * w, s.y * h, s.s, s.s); }
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(64,151,173,.11)';
  for (let x = 0; x < w; x += 35) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += 35) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  const cx = w * .5, cy = h * .48; ctx.strokeStyle = 'rgba(65,188,205,.16)';
  for (let rad = 55; rad < Math.max(w, h); rad += 55) { ctx.beginPath(); ctx.arc(cx, cy, rad, 0, 6.283); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, h); ctx.moveTo(0, cy); ctx.lineTo(w, cy); ctx.stroke();
  // Radar sweep with a fading wedge.
  const R = Math.max(w, h) * .72, wedge = 1.0, steps = 14;
  for (let k = 0; k < steps; k++) {
    const a1 = sweepAngle - wedge * k / steps, a0 = sweepAngle - wedge * (k + 1) / steps;
    ctx.fillStyle = `rgba(66,216,232,${.1 * (1 - k / steps) * (1 - k / steps)})`;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, a0, a1); ctx.closePath(); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(100,230,245,.75)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(sweepAngle) * R, cy + Math.sin(sweepAngle) * R); ctx.stroke();
  return { cx, cy };
}

function drawLinks(w, h, now) {
  LINKS.forEach(([a, b]) => {
    const A = state.cities[a], B = state.cities[b], broken = A.hp <= 0 || B.hp <= 0;
    ctx.lineWidth = 1; ctx.setLineDash(broken ? [2, 9] : [4, 7]); ctx.lineDashOffset = broken ? 0 : -now / 90;
    ctx.strokeStyle = broken ? `rgba(255,101,123,${.18 + .12 * Math.sin(now / 130 + a)})` : 'rgba(62,142,166,.38)';
    ctx.beginPath(); ctx.moveTo(A.x * w, A.y * h); ctx.lineTo(B.x * w, B.y * h); ctx.stroke();
    if (!broken) { // data pulse travelling along the healthy link
      const t = ((now / 1700 + a * .37 + b * .21) % 1); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(100,230,245,.85)'; ctx.beginPath(); ctx.arc(lerp(A.x, B.x, t) * w, lerp(A.y, B.y, t) * h, 1.8, 0, 6.283); ctx.fill();
    }
  });
  ctx.setLineDash([]); ctx.lineDashOffset = 0;
}

function emitCityDamage(c, i, x, y, dt) {
  const fx = cityFx[i]; fx.emit += dt;
  const rate = c.hp <= 0 ? .035 : c.hp <= 25 ? .07 : c.hp <= 50 ? .16 : c.hp <= 75 ? .5 : 99;
  if (fx.emit < rate) return; fx.emit = 0;
  addParticle({ type: 'smoke', x: x + rand(-5, 5), y: y + rand(-3, 3), vx: rand(-8, 8), vy: rand(-34, -16), life: rand(1.8, 3.0), max: 3.0, size: rand(6, c.hp <= 0 ? 15 : 9), drag: .98, g: -2 });
  if (c.hp <= 50) addParticle({ type: 'fire', x: x + rand(-6, 6), y: y + rand(-2, 4), vx: rand(-10, 10), vy: rand(-45, -20), life: rand(.35, .7), max: .7, size: rand(4, 8), drag: .95, g: -20 });
  if (c.hp <= 25 && Math.random() < .35) addParticle({ type: 'spark', x, y, vx: rand(-90, 90), vy: rand(-140, -30), life: rand(.3, .7), max: .7, size: 1.4, drag: .95, g: 300, color: [255, 190, 90] });
}

function drawCity(c, i, w, h, now, dt) {
  const x = c.x * w, y = c.y * h, fx = cityFx[i], geo = cityGeo[i], alive = c.hp > 0;
  const hovered = hover && nearestZone(hover.x, hover.y) === i;
  // Protected-zone footprint (same elliptical radius the engine uses) — brightens on hover / selection.
  ctx.save(); ctx.translate(x, y); ctx.scale(ZONE_R * w, ZONE_R * h);
  ctx.lineWidth = 1 / Math.max(ZONE_R * w, 1); ctx.setLineDash([.06, .1]); ctx.lineDashOffset = -now / 4000;
  ctx.strokeStyle = !alive ? 'rgba(255,101,123,.18)' : hovered ? 'rgba(84,224,160,.85)' : i === selected ? 'rgba(66,216,232,.4)' : 'rgba(84,224,160,.14)';
  ctx.beginPath(); ctx.arc(0, 0, 1, 0, 6.283); ctx.stroke();
  if (hovered) { ctx.fillStyle = 'rgba(84,224,160,.07)'; ctx.fill(); }
  ctx.restore(); ctx.setLineDash([]);

  emitCityDamage(c, i, x, y, dt);

  // Scorched ground under damaged cities.
  if (c.hp < 100) {
    const sg = ctx.createRadialGradient(x, y, 2, x, y, 30 + (100 - c.hp) * .18); sg.addColorStop(0, `rgba(10,5,5,${.35 + (100 - c.hp) / 160})`); sg.addColorStop(1, 'rgba(10,5,5,0)');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(x, y, 46, 0, 6.283); ctx.fill();
  }

  if (alive) {
    // Core marker with an hp ring around it.
    const col = c.hp > 50 ? '#54e0a0' : c.hp > 25 ? '#ffca70' : '#ff657b';
    const flicker = c.hp <= 25 ? (Math.sin(now / 55) > .55 ? .35 : 1) : 1;
    ctx.save(); ctx.globalAlpha = flicker;
    ctx.fillStyle = col; ctx.shadowBlur = 14 + fx.heal * 18; ctx.shadowColor = col;
    ctx.beginPath(); ctx.arc(x, y, 7 + Math.sin(now / 400 + i) * .6, 0, 6.283); ctx.fill(); ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, 12.5, 0, 6.283); ctx.stroke();
    ctx.strokeStyle = col; ctx.beginPath(); ctx.arc(x, y, 12.5, -1.571, -1.571 + 6.283 * c.hp / 100); ctx.stroke(); ctx.restore();
    // Cracks appear as integrity falls.
    const crackCount = Math.ceil((100 - c.hp) / 12);
    ctx.strokeStyle = 'rgba(255,110,90,.75)'; ctx.lineWidth = 1;
    for (let k = 0; k < Math.min(9, crackCount); k++) {
      const cr = geo.cracks[k], mx = x + Math.cos(cr.a) * cr.l * .5, my = y + Math.sin(cr.a) * cr.l * .5;
      ctx.beginPath(); ctx.moveTo(x + Math.cos(cr.a) * 8, y + Math.sin(cr.a) * 8); ctx.lineTo(mx + Math.cos(cr.a + 1.57) * cr.bend * 4, my + Math.sin(cr.a + 1.57) * cr.bend * 4);
      ctx.lineTo(x + Math.cos(cr.a + cr.bend * .3) * cr.l, y + Math.sin(cr.a + cr.bend * .3) * cr.l); ctx.stroke();
    }
    if (fx.hit > 0) { additive(true); ctx.fillStyle = `rgba(255,120,90,${fx.hit * .7})`; ctx.beginPath(); ctx.arc(x, y, 24, 0, 6.283); ctx.fill(); additive(false); }
    if (fx.heal > 0) { ctx.strokeStyle = `rgba(84,224,160,${fx.heal})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 14 + (1 - fx.heal) * 22, 0, 6.283); ctx.stroke(); }
    if (i === selected) { ctx.strokeStyle = 'rgba(66,216,232,.95)'; ctx.lineWidth = 1.6; ctx.setLineDash([5, 4]); ctx.lineDashOffset = now / 120; ctx.beginPath(); ctx.arc(x, y, 19 + Math.sin(now / 220) * 2.5, 0, 6.283); ctx.stroke(); ctx.setLineDash([]); }
  } else {
    // RUINS: crater, rubble ring, flickering embers, hazard ring.
    const lost = clamp((time - fx.lostAt) / 1.2, 0, 1) || 1;
    const cg = ctx.createRadialGradient(x, y, 0, x, y, 22); cg.addColorStop(0, 'rgba(0,0,0,.95)'); cg.addColorStop(.6, 'rgba(25,8,8,.85)'); cg.addColorStop(1, 'rgba(25,8,8,0)');
    ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(x, y, 22, 0, 6.283); ctx.fill();
    const glow = .5 + .5 * Math.sin(now / 170 + i);
    additive(true); const eg = ctx.createRadialGradient(x, y, 0, x, y, 20); eg.addColorStop(0, `rgba(255,100,40,${.28 + glow * .22})`); eg.addColorStop(1, 'rgba(255,60,20,0)'); ctx.fillStyle = eg; ctx.beginPath(); ctx.arc(x, y, 20, 0, 6.283); ctx.fill(); additive(false);
    ctx.fillStyle = '#2a1c1c'; ctx.strokeStyle = 'rgba(255,90,60,.5)'; ctx.lineWidth = .8;
    geo.rubble.forEach(r => { const rx = x + Math.cos(r.a) * r.d, ry = y + Math.sin(r.a) * r.d * .75; ctx.beginPath(); ctx.moveTo(rx - r.s, ry + r.s * .6); ctx.lineTo(rx, ry - r.s); ctx.lineTo(rx + r.s, ry + r.s * .6); ctx.closePath(); ctx.fill(); ctx.stroke(); });
    geo.embers.forEach(e => { const a = .35 + .65 * Math.max(0, Math.sin(now / 210 + e.p)); additive(true); ctx.fillStyle = `rgba(255,${120 + a * 80 | 0},50,${a})`; ctx.beginPath(); ctx.arc(x + Math.cos(e.a) * e.d, y + Math.sin(e.a) * e.d * .7, 1.6, 0, 6.283); ctx.fill(); additive(false); });
    ctx.strokeStyle = `rgba(255,101,123,${.4 + .3 * Math.sin(now / 240)})`; ctx.lineWidth = 1.5; ctx.setLineDash([6, 6]); ctx.lineDashOffset = -now / 60;
    ctx.beginPath(); ctx.arc(x, y, 26, 0, 6.283); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = '#ff657b'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(x - 6, y - 6); ctx.lineTo(x + 6, y + 6); ctx.moveTo(x + 6, y - 6); ctx.lineTo(x - 6, y + 6); ctx.stroke();
  }

  // Shield dome
  if (c.shieldTicks > 0 && alive) {
    const d = fx.deploy, ease = 1 - Math.pow(1 - d, 3), over = ease + Math.sin(d * Math.PI) * .12;
    const R = 31 * over, remain = c.shieldTicks / SHIELD_MAX, dying = c.shieldTicks < 8;
    const blink = dying ? (Math.sin(now / 55) > 0 ? 1 : .35) : 1, hit = fx.shieldHit;
    ctx.save(); ctx.globalAlpha = blink;
    const g = ctx.createRadialGradient(x, y, R * .3, x, y, R); g.addColorStop(0, 'rgba(66,216,232,.02)'); g.addColorStop(.75, `rgba(66,216,232,${.1 + hit * .25})`); g.addColorStop(1, `rgba(120,240,255,${.35 + hit * .4})`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, R, 0, 6.283); ctx.fill();
    ctx.strokeStyle = hit > 0 ? `rgba(255,255,255,${.6 + hit * .4})` : 'rgba(110,235,248,.9)'; ctx.lineWidth = 1.6 + hit * 2; ctx.shadowBlur = 10 + hit * 22; ctx.shadowColor = '#42d8e8';
    ctx.beginPath(); ctx.arc(x, y, R, 0, 6.283); ctx.stroke(); ctx.shadowBlur = 0;
    ctx.translate(x, y); ctx.rotate(now / 2600); ctx.strokeStyle = 'rgba(120,240,255,.38)'; ctx.lineWidth = 1; hexPath(R * .72); ctx.stroke(); ctx.rotate(-now / 1500); hexPath(R * .45); ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = dying ? '#ffca70' : '#7aeaf4'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, R + 5, -1.571, -1.571 + 6.283 * remain); ctx.stroke(); // remaining-time ring
  }

  // Labels
  ctx.textAlign = 'center';
  ctx.fillStyle = alive ? '#d5e8f1' : '#ff8294'; ctx.font = '600 10px Inter, sans-serif'; ctx.fillText(c.name.toUpperCase(), x, y + 38);
  if (alive) { ctx.fillStyle = c.hp > 50 ? '#7897a9' : c.hp > 25 ? '#ffca70' : '#ff657b'; ctx.font = '9px Inter, sans-serif'; ctx.fillText(c.hp + '% condition', x, y + 50); }
  else { ctx.globalAlpha = Math.sin(now / 90) > .8 ? .35 : 1; ctx.fillStyle = '#ff657b'; ctx.font = '700 9px Inter, sans-serif'; ctx.fillText('◤ OFFLINE ◢', x, y + 50); ctx.globalAlpha = 1; }
}

function tokenScreenPos(t, w, h, dt) {
  const tx = t.x ?? .5, ty = t.y ?? .5;
  let tr = trails.get(t.id); if (!tr) { tr = { pts: [], p: t.progress || 0, pinged: 0 }; trails.set(t.id, tr); }
  const frozen = state.paused || !state.started || state.ended;
  const extra = frozen ? 0 : Math.min(performance.now() - lastSnapshotAt, TICK_MS * 1.5) / (Math.max(8, t.maxTicks || 36) * TICK_MS);
  const target = clamp((t.progress || 0) + extra, 0, .995);
  tr.p += (target - tr.p) * Math.min(1, dt * 14);
  // gentle arc so paths read as flight paths rather than ruler lines
  const x0 = ORIGIN.x * w, y0 = ORIGIN.y * h, x1 = tx * w, y1 = ty * h;
  const mx = (x0 + x1) / 2, my = Math.min(y0, y1) - Math.abs(x1 - x0) * .12;
  const p = tr.p, a = (1 - p) * (1 - p), b = 2 * (1 - p) * p, c = p * p;
  return { x: a * x0 + b * mx + c * x1, y: a * y0 + b * my + c * y1, tr, x1, y1, mx, my, x0, y0, p };
}

function drawTokens(w, h, now, dt) {
  const frozen = state.paused;
  state.tokens.forEach(t => {
    const q = tokenScreenPos(t, w, h, dt), tr = q.tr, col = PRIORITY_COLOR[t.priority] || '#ff657b';
    const threatened = t.target >= 0, shielded = threatened && state.cities[t.target].shieldTicks > 0;
    const rc = !threatened ? '140,180,200' : shielded ? '66,216,232' : '255,101,123';
    // planned path
    ctx.strokeStyle = `rgba(${rc},.22)`; ctx.lineWidth = 1; ctx.setLineDash([3, 6]); ctx.lineDashOffset = -now / 80;
    ctx.beginPath(); ctx.moveTo(q.x0, q.y0); ctx.quadraticCurveTo(q.mx, q.my, q.x1, q.y1); ctx.stroke(); ctx.setLineDash([]);
    // locking reticle at the destination
    const lock = q.p, rr = lerp(30, 11, lock); ctx.save(); ctx.translate(q.x1, q.y1); ctx.rotate(now / 600);
    ctx.strokeStyle = `rgba(${rc},${.45 + lock * .5})`; ctx.lineWidth = 1.5; ctx.setLineDash([8, 6]); ctx.beginPath(); ctx.arc(0, 0, rr, 0, 6.283); ctx.stroke(); ctx.setLineDash([]);
    for (let k = 0; k < 4; k++) { ctx.rotate(1.5708); ctx.beginPath(); ctx.moveTo(rr + 3, 0); ctx.lineTo(rr + 9, 0); ctx.stroke(); }
    ctx.restore();
    ctx.fillStyle = `rgba(${rc},.85)`; ctx.font = '700 8px Inter, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText(`${threatened ? (shielded ? 'SHIELDED' : 'IMPACT') : 'OPEN GRID'} · ${(t.ticksLeft * TICK_MS / 1000).toFixed(1)}s`, q.x1 + 16, q.y1 + 22);
    // trail history
    if (!frozen) { tr.pts.push({ x: q.x, y: q.y }); if (tr.pts.length > 22) tr.pts.shift(); }
    for (let k = 1; k < tr.pts.length; k++) {
      const f = k / tr.pts.length; ctx.strokeStyle = `rgba(255,${120 + f * 100 | 0},${90 + f * 40 | 0},${f * .7})`; ctx.lineWidth = f * 4;
      ctx.beginPath(); ctx.moveTo(tr.pts[k - 1].x, tr.pts[k - 1].y); ctx.lineTo(tr.pts[k].x, tr.pts[k].y); ctx.stroke();
    }
    if (!frozen && Math.random() < .9) addParticle({ type: Math.random() < .5 ? 'fire' : 'smoke', x: q.x, y: q.y, vx: rand(-14, 14), vy: rand(-14, 14), life: rand(.25, .55), max: .55, size: rand(3, 6), drag: .93, g: 0 });
    // head
    const ang = tr.pts.length > 1 ? Math.atan2(q.y - tr.pts[tr.pts.length - 2].y, q.x - tr.pts[tr.pts.length - 2].x) : 0.6;
    additive(true); const hg = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, 16); hg.addColorStop(0, 'rgba(255,255,255,.95)'); hg.addColorStop(.25, 'rgba(255,170,110,.65)'); hg.addColorStop(1, 'rgba(255,80,60,0)');
    ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(q.x, q.y, 16, 0, 6.283); ctx.fill(); additive(false);
    ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(ang); ctx.fillStyle = '#ffe9e0'; ctx.beginPath(); ctx.moveTo(7, 0); ctx.lineTo(-4, -3.2); ctx.lineTo(-2.5, 0); ctx.lineTo(-4, 3.2); ctx.closePath(); ctx.fill(); ctx.restore();
    ctx.fillStyle = col; ctx.font = '700 9px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.fillText('T-' + t.id, q.x + 11, q.y - 9);
    for (let k = 0; k < 5; k++) { ctx.fillStyle = k < t.priority ? col : 'rgba(255,255,255,.14)'; ctx.fillRect(q.x + 11 + k * 4, q.y - 5, 3, 3); }
    // sweep ping: ring whenever the radar line crosses the token
    const cxr = w * .5, cyr = h * .48, ta = Math.atan2(q.y - cyr, q.x - cxr), da = Math.abs(((sweepAngle - ta + 3.1416) % 6.2832 + 6.2832) % 6.2832 - 3.1416);
    if (da < .06 && time - tr.pinged > 1) { tr.pinged = time; ring(q.x, q.y, { grow: 50, life: .6, width: 1.5, color: '255,150,140' }); }
  });
}

function drawLauncher(w, h, now) {
  const x = ORIGIN.x * w, y = ORIGIN.y * h, on = state.started && !state.paused && !state.ended;
  ctx.strokeStyle = on ? 'rgba(255,202,112,.85)' : 'rgba(255,202,112,.35)'; ctx.lineWidth = 1.4;
  ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(now / 1200) * .06); ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(8, 6); ctx.lineTo(-8, 6); ctx.closePath(); ctx.stroke(); ctx.restore();
  ctx.fillStyle = 'rgba(255,202,112,.7)'; ctx.font = '700 8px Inter, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('LAUNCH PAD', x, y + 21);
}

function drawDestination(w, h, now) {
  const dx = destination.x * w, dy = destination.y * h, z = nearestZone(destination.x, destination.y);
  const col = z >= 0 ? '#54e0a0' : '#ffd36b';
  ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(dx, dy, 10 + Math.sin(now / 180) * 2, 0, 6.283); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(dx - 15, dy); ctx.lineTo(dx - 5, dy); ctx.moveTo(dx + 5, dy); ctx.lineTo(dx + 15, dy); ctx.moveTo(dx, dy - 15); ctx.lineTo(dx, dy - 5); ctx.moveTo(dx, dy + 5); ctx.lineTo(dx, dy + 15); ctx.stroke();
  ctx.fillStyle = col; ctx.font = '700 8px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.fillText(z >= 0 ? 'TARGET · ' + state.cities[z].name.toUpperCase() : 'DESTINATION', dx + 14, dy - 12);
}

function drawHover(w, h, now) {
  if (!hover) return; const x = hover.x * w, y = hover.y * h;
  ctx.strokeStyle = 'rgba(255,211,107,.16)'; ctx.lineWidth = 1; ctx.setLineDash([2, 6]);
  ctx.beginPath(); ctx.moveTo(ORIGIN.x * w, ORIGIN.y * h); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.beginPath(); ctx.arc(x, y, 6 + Math.sin(now / 150), 0, 6.283); ctx.stroke();
}

function draw(now, dt) {
  const r = canvas.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2), w = r.width, h = r.height;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const sx = shake.mag ? rand(-shake.mag, shake.mag) * .6 : 0, sy = shake.mag ? rand(-shake.mag, shake.mag) * .6 : 0;
  ctx.save(); ctx.translate(sx, sy);
  drawBackground(w, h, now);
  if (!state) { ctx.restore(); return; }
  scorches.forEach(sc => { const a = Math.min(1, sc.life / 6) * .55, g = ctx.createRadialGradient(sc.x, sc.y, 0, sc.x, sc.y, sc.r * 1.8); g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sc.x, sc.y, sc.r * 1.8, 0, 6.283); ctx.fill(); });
  drawLinks(w, h, now);
  state.cities.forEach((c, i) => drawCity(c, i, w, h, now, dt));
  drawLauncher(w, h, now);
  drawHover(w, h, now);
  drawDestination(w, h, now);
  drawTokens(w, h, now, dt);
  drawParticles(); drawRings();
  floaters.forEach(f => { const t = f.life / f.max; ctx.globalAlpha = Math.min(1, t * 2); ctx.fillStyle = f.color; ctx.shadowColor = f.color; ctx.shadowBlur = 8; ctx.font = `800 ${f.size}px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.fillText(f.text, f.x, f.y); ctx.shadowBlur = 0; ctx.globalAlpha = 1; });
  ctx.fillStyle = '#6b8da2'; ctx.font = '9px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.fillText('FICTIONAL TRAINING GRID · NOT TO SCALE', 12, 18);
  ctx.restore();
}

function frame(nowMs) {
  const dt = Math.min(.05, (nowMs - lastFrame) / 1000); lastFrame = nowMs; time += dt;
  if (!state || !state.paused) sweepAngle = (sweepAngle + dt * .72) % 6.2832;
  if (!state || !state.paused) updateFx(dt);
  draw(nowMs, dt); rafId = requestAnimationFrame(frame);
}

/* ------------------------------------------------------------------ interaction */
function selectCity(i) {
  if (!state || !state.cities[i] || state.cities[i].hp <= 0) return;
  selected = i; $('selectedZoneShield').textContent = state.cities[i].name;
  [...$('cityButtons').children].forEach((b, k) => { b.classList.toggle('active', k === i); b.setAttribute('aria-pressed', String(k === i)); });
  [...$('zones').children].forEach((el, k) => el.classList.toggle('is-selected', k === i && state.cities[k].hp > 0));
  sfx.tick();
}
function normPos(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: clamp((e.clientX - rect.left) / rect.width, .02, .98), y: clamp((e.clientY - rect.top) / rect.height, .02, .98), px: e.clientX - rect.left, py: e.clientY - rect.top };
}
canvas.addEventListener('click', e => {
  if (!state) return; const p = normPos(e), rect = canvas.getBoundingClientRect();
  destination = { x: p.x, y: p.y }; $('selectedZone').textContent = `X ${Math.round(p.x * 100)}% · Y ${Math.round(p.y * 100)}%`;
  ring(p.px, p.py, { grow: 90, life: .5, width: 2, color: '255,211,107' }); sfx.tick();
  const near = state.cities.findIndex(c => Math.hypot(c.x * rect.width - p.px, c.y * rect.height - p.py) < 20);
  if (near >= 0) selectCity(near);
});
canvas.addEventListener('dblclick', e => { e.preventDefault(); fire(); }); // double-click = fire at that point
function updateTip() {
  const tip = $('tip'); if (!hover || !state) { tip.classList.remove('on'); return; }
  const z = nearestZone(hover.x, hover.y), rect = arena.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
  setHtml(tip, z >= 0
    ? `<b class="ok">PROTECTED ZONE</b> ${state.cities[z].name}<br><span>${state.cities[z].shieldTicks > 0 ? 'Shield already up' : (state.charge >= 25 ? 'Auto-shield −25 charge' : 'Low charge — no shield!')}</span>`
    : `<b>OPEN GRID</b> X ${Math.round(hover.x * 100)} · Y ${Math.round(hover.y * 100)}<br><span>Harmless — passes off-grid</span>`);
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  let tx = hover.px + cr.left - rect.left + 16, ty = hover.py + cr.top - rect.top + 14;
  if (hover.px + 16 + tw > cr.width) tx = hover.px + cr.left - rect.left - tw - 16;
  if (hover.py + 14 + th > cr.height) ty = hover.py + cr.top - rect.top - th - 14;
  tip.style.transform = `translate(${tx}px,${ty}px)`; tip.classList.add('on');
}
canvas.addEventListener('mousemove', e => { hover = normPos(e); updateTip(); });
canvas.addEventListener('mouseleave', () => { hover = null; $('tip').classList.remove('on'); });

$('cityButtons').addEventListener('click', e => { const b = e.target.closest('[data-city]'); if (b) selectCity(Number(b.dataset.city)); });
$('zones').addEventListener('click', e => { const z = e.target.closest('[data-z]'); if (z) selectCity(Number(z.dataset.z)); });
$('overlay').addEventListener('click', e => { if (e.target.closest('#start')) { ac(); api(state && state.ended ? 'RESET' : 'START').catch(showError); } });
function isActive() { return !!state && state.started && !state.paused && !state.ended; }
function fire() {
  if (!isActive()) return; const n = performance.now(); if (n - lastFire < FIRE_COOLDOWN_MS) return; lastFire = n;
  retrigger($('send'), 'fired'); ac();
  const rect = canvas.getBoundingClientRect(); launchFx(rect.width, rect.height); // instant feedback before the engine replies
  api('SEND').catch(showError);
}
$('send').onclick = fire;
$('shield').onclick = () => { ac(); api('SHIELD', selected).catch(showError); };
$('pause').onclick = () => api(state?.paused ? 'RESUME' : 'PAUSE').catch(showError);
$('reset').onclick = () => api('RESET').catch(showError);
$('sound').onclick = () => {
  muted = !muted; try { localStorage.setItem('skyshield-muted', muted ? '1' : '0'); } catch (_) {}
  $('sound').textContent = muted ? '🔇' : '🔊'; $('sound').classList.toggle('off', muted); if (!muted) { ac(); sfx.tick(); }
};
$('sound').textContent = muted ? '🔇' : '🔊'; $('sound').classList.toggle('off', muted);
function showError(err) { const m = $('statusMessage'); m.textContent = err.message || 'Action failed'; retrigger(m, 'shake-x'); }
$('report').onclick = () => $('dialog').showModal(); $('close').onclick = () => $('dialog').close();

// Ripple on every button click + light spotlight following the cursor over panels.
document.addEventListener('pointerdown', e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  const r = b.getBoundingClientRect(), s = document.createElement('span'); s.className = 'ripple';
  s.style.left = (e.clientX - r.left) + 'px'; s.style.top = (e.clientY - r.top) + 'px'; b.appendChild(s); setTimeout(() => s.remove(), 650);
});
document.addEventListener('pointermove', e => {
  const p = e.target.closest && e.target.closest('.panel,.metrics>div'); if (!p) return;
  const r = p.getBoundingClientRect(); p.style.setProperty('--mx', (e.clientX - r.left) + 'px'); p.style.setProperty('--my', (e.clientY - r.top) + 'px');
});
// Mouse clicks shouldn't leave a button focused, otherwise Space would also "press" it.
document.addEventListener('click', e => { const b = e.target.closest('button'); if (b && e.detail > 0) b.blur(); });
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if ($('dialog').open || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  const k = e.code;
  const handled = ['Space', 'Enter', 'KeyS', 'KeyP', 'KeyR', 'KeyM', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5'].includes(k);
  if (!handled) return;
  e.preventDefault();
  if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur();
  if (e.repeat && k !== 'Space') return;
  if (k === 'Space') fire();
  else if (k === 'Enter') { if (state && (!state.started || state.ended)) { ac(); api(state.ended ? 'RESET' : 'START').catch(showError); } }
  else if (k === 'KeyS') { if (isActive() && state.cities[selected].hp > 0) { ac(); api('SHIELD', selected).catch(showError); } }
  else if (k === 'KeyP') { if (state && state.started && !state.ended) api(state.paused ? 'RESUME' : 'PAUSE').catch(showError); }
  else if (k === 'KeyR') api('RESET').catch(showError);
  else if (k === 'KeyM') $('sound').click();
  else selectCity(Number(k.slice(-1)) - 1);
});
document.addEventListener('keyup', e => { if (e.code === 'Space' && !$('dialog').open) e.preventDefault(); });
window.addEventListener('beforeunload', () => { clearTimeout(pollTimer); cancelAnimationFrame(rafId); });

buildStatic();
rafId = requestAnimationFrame(frame);
poll();
// Hooks for automated testing / demos.
window.__skyshield = { explode, destroyCity, showBanner, get state() { return state; } };
