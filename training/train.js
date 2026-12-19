// 인식 신경망 학습: 가상 동작을 계속 새로 만들어 내며 학습한다 (같은 동작을 두 번 보지 않는다).
// 실행: node training/train.js [라운드 수=80] [라운드당 동작 수=3000] [resume]
// 결과: model.js (타격 판정 A, 가드 판정 B)
'use strict';
const fs = require('fs');
const path = require('path');
const MoveDetector = require(path.join(__dirname, '..', 'detector.js'));
const { makeCase, STRIKES, DEFENSE, NEGATIVES, rng } = require('./sim.js');
const { FeatureStream, CLASSES, GUARDS, DIMS } = MoveDetector;
const { F, K, GK } = DIMS;

const ROUNDS = +process.argv[2] || 80;
const PER = +process.argv[3] || 3000;
const RESUME = process.argv[4] === 'resume';
// 실제 사람 모션 캡처를 섞어 학습: REAL=<BVH 폴더> (training/real.js 참고). 시험용 촬영분은 쓰지 않는다.
const REAL = process.env.REAL ? require('./real.js') : null;
let realItems = [], realQuiet = [];
if (REAL) {
  const clips = REAL.loadAll(process.env.REAL);
  realItems = REAL.pool(clips).filter((i) => !REAL.isTest(i));
  realQuiet = REAL.quiet(clips).filter((i) => !REAL.isTest(i));
  console.log('real strikes', realItems.length, 'quiet', realQuiet.length);
}
const REAL_PER = +process.env.REAL_PER || 1000;
const OUT = path.join(__dirname, '..', 'model.js');
const KINDS = [...STRIKES, ...STRIKES, ...STRIKES, ...DEFENSE, ...DEFENSE, ...NEGATIVES, 'guard_long', 'guard_long'];
const classOf = (kind, side) => CLASSES.indexOf(kind.replace('body_jab', 'body_straight').replace(/^jab$/, 'straight') + '/' + side);

// ---------- 신경망 (Adam) ----------
function makeNet(sizes, R) {
  const layers = [];
  for (let i = 0; i + 1 < sizes.length; i++) {
    const nin = sizes[i], nout = sizes[i + 1];
    const w = new Float32Array(nin * nout), b = new Float32Array(nout);
    const sd = Math.sqrt(2 / nin);
    for (let j = 0; j < w.length; j++) w[j] = R.gauss() * sd;
    layers.push({ nin, nout, w, b });
  }
  return prep({ sizes, layers });
}
function prep(net) {
  for (const L of net.layers) {
    L.gw = new Float32Array(L.w.length); L.gb = new Float32Array(L.nout);
    L.mw = new Float32Array(L.w.length); L.vw = new Float32Array(L.w.length);
    L.mb = new Float32Array(L.nout); L.vb = new Float32Array(L.nout);
    L.out = new Float32Array(L.nout); L.d = new Float32Array(L.nout);
  }
  net.step = 0;
  return net;
}
function trainBatch(net, X, Y, idx, from, to, nin, lr) {
  const Ls = net.layers, nl = Ls.length;
  for (const L of Ls) { L.gw.fill(0); L.gb.fill(0); }
  let loss = 0, hit = 0;
  for (let s = from; s < to; s++) {
    const n = idx[s], xo = n * nin;
    // 순전파
    for (let l = 0; l < nl; l++) {
      const L = Ls[l], inp = l ? Ls[l - 1].out : X, io = l ? 0 : xo;
      for (let j = 0; j < L.nout; j++) {
        let a = L.b[j];
        const off = j * L.nin;
        for (let i = 0; i < L.nin; i++) a += L.w[off + i] * inp[io + i];
        L.out[j] = l < nl - 1 ? (a > 0 ? a : 0) : a;
      }
    }
    const O = Ls[nl - 1];
    let mx = -1e9, am = 0;
    for (let j = 0; j < O.nout; j++) if (O.out[j] > mx) { mx = O.out[j]; am = j; }
    let sum = 0;
    for (let j = 0; j < O.nout; j++) { O.d[j] = Math.exp(O.out[j] - mx); sum += O.d[j]; }
    const y = Y[n];
    for (let j = 0; j < O.nout; j++) O.d[j] /= sum;
    loss -= Math.log(O.d[y] + 1e-9);
    if (am === y) hit++;
    O.d[y] -= 1;
    // 역전파
    for (let l = nl - 1; l >= 0; l--) {
      const L = Ls[l], inp = l ? Ls[l - 1].out : X, io = l ? 0 : xo, Pv = l ? Ls[l - 1] : null;
      if (Pv) Pv.d.fill(0);
      for (let j = 0; j < L.nout; j++) {
        const dj = L.d[j];
        if (dj === 0) continue;
        const off = j * L.nin;
        L.gb[j] += dj;
        if (Pv) { for (let i = 0; i < L.nin; i++) { L.gw[off + i] += dj * inp[io + i]; Pv.d[i] += dj * L.w[off + i]; } }
        else for (let i = 0; i < L.nin; i++) L.gw[off + i] += dj * inp[io + i];
      }
      if (Pv) for (let i = 0; i < Pv.nout; i++) if (Pv.out[i] <= 0) Pv.d[i] = 0;
    }
  }
  const bs = to - from;
  net.step++;
  const b1 = 0.9, b2 = 0.999, c1 = 1 - Math.pow(b1, net.step), c2 = 1 - Math.pow(b2, net.step);
  const upd = (w, g, m, v) => {
    for (let i = 0; i < w.length; i++) {
      const gi = g[i] / bs;
      m[i] = b1 * m[i] + (1 - b1) * gi;
      v[i] = b2 * v[i] + (1 - b2) * gi * gi;
      w[i] -= (lr * (m[i] / c1)) / (Math.sqrt(v[i] / c2) + 1e-8);
    }
  };
  for (const L of Ls) { upd(L.w, L.gw, L.mw, L.vw); upd(L.b, L.gb, L.mb, L.vb); }
  return { loss, hit };
}
function pack(net) {
  let n = 0;
  for (const L of net.layers) n += L.w.length + L.nout;
  const data = new Float32Array(n);
  let o = 0;
  for (const L of net.layers) { data.set(L.w, o); o += L.w.length; data.set(L.b, o); o += L.nout; }
  return { sizes: net.sizes, data: Buffer.from(data.buffer).toString('base64') };
}
function unpack(m) {
  const b = Buffer.from(m.data, 'base64');
  const data = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const layers = [];
  let o = 0;
  for (let i = 0; i + 1 < m.sizes.length; i++) {
    const nin = m.sizes[i], nout = m.sizes[i + 1];
    layers.push({ nin, nout, w: data.slice(o, o + nin * nout), b: data.slice(o + nin * nout, o + nin * nout + nout) });
    o += nin * nout + nout;
  }
  return prep({ sizes: m.sizes, layers });
}
function save(A, B, meta) {
  const M = { A: pack(A), B: pack(B), meta };
  fs.writeFileSync(OUT, '// training/train.js 가 만든 파일. 직접 고치지 말 것.\n(function (r) {\n  const M = ' + JSON.stringify(M) +
    ";\n  if (typeof module !== 'undefined' && module.exports) module.exports = M; else r.MOVE_MODEL = M;\n})(typeof window !== 'undefined' ? window : globalThis);\n");
}

// ---------- 동작 하나에서 학습 표본 뽑기 ----------
function samples(c, R, A, Bs) {
  const st = new FeatureStream(c.aspect);
  const xa = new Float32Array(K * F), xb = new Float32Array(GK * F);
  const cls = c.impact ? classOf(c.kind, c.side) : 0;
  const none = [], near = [];
  for (const f of c.frames) {
    if (!st.push(f.lm, f.world, f.t) || !st.ready()) continue;
    if (c.impact) {
      // 타격은 끝까지 뻗은 직후에 판정한다. 뻗는 도중은 '아직 아님'으로 가르쳐서,
      // 앞차기의 무릎 올리는 구간을 니킥으로, 하이킥이 지나가는 높이를 미들킥으로 성급하게 부르지 않게 한다.
      const d = f.t - c.impact, late = c.kind === 'knee' ? 50 : 0;
      if (d >= 20 + late && d <= 150 + late) { A.x.push(Float32Array.from(st.window(xa))); A.y.push(cls); continue; }
      if (d >= 0 && d < 280 + late) continue; // 애매한 구간은 배우지 않는다
      if (d > -260) near.push(f);
    }
    none.push(f);
    // 가드: 유지 구간은 그 가드, 동작 전 기본 자세는 하이 가드
    let g = -1;
    if (c.guardType && f.hold) g = GUARDS.indexOf(c.guardType);
    else if (f.base && R() < 0.12) g = 1;
    else if (c.kind === 'duck' || c.kind === 'slip') { if (f.hold && R() < 0.3) g = 1; }
    if (g >= 0 && (g === 1 ? R() < 0.5 : R() < 0.35)) { Bs.x.push(Float32Array.from(st.guardInput(xb, c.stance === 'southpaw'))); Bs.y.push(g); }
  }
  // '아무 동작 아님' 표본: 다시 흘려보내며 몇 장만 고른다
  const want = c.impact ? 2 : 14;
  const pick = new Set(near); // 뻗는 도중의 프레임은 모두 '아직 아님'으로 넣는다
  // 방어 자세에 막 들어선 순간도 모두 넣는다 (롱 가드로 팔을 뻗는 것을 잽으로 부르지 않게)
  const h0 = c.frames.findIndex((f) => f.hold);
  if (h0 >= 0) for (let i = Math.max(0, h0 - 4); i < Math.min(c.frames.length, h0 + 7); i++) pick.add(c.frames[i]);
  for (let i = 0; i < want && none.length; i++) pick.add(none[Math.floor(R() * none.length)]);
  const st2 = new FeatureStream(c.aspect);
  for (const f of c.frames) {
    if (!st2.push(f.lm, f.world, f.t) || !st2.ready()) continue;
    if (pick.has(f)) { A.x.push(Float32Array.from(st2.window(xa))); A.y.push(0); }
  }
}

function flat(S, nin) {
  const X = new Float32Array(S.x.length * nin);
  S.x.forEach((v, i) => X.set(v, i * nin));
  return { X, Y: Int32Array.from(S.y), n: S.x.length };
}

const R = rng(20261218);
let A, B, seed = 5000000;
if (RESUME && fs.existsSync(OUT)) {
  const M = require(OUT);
  A = unpack(M.A); B = unpack(M.B);
  seed = (M.meta && M.meta.seed) || seed;
  console.log('resume from seed', seed);
} else {
  A = makeNet([K * F, 128, 64, CLASSES.length], R);
  B = makeNet([GK * F, 48, GUARDS.length], R);
}
const t0 = Date.now();
let seen = 0;
for (let round = 0; round < ROUNDS; round++) {
  const SA = { x: [], y: [] }, SB = { x: [], y: [] };
  for (let i = 0; i < PER; i++) samples(makeCase(seed++, KINDS[Math.floor(R() * KINDS.length)]), R, SA, SB);
  if (REAL) for (let i = 0; i < REAL_PER; i++) {
    const it = R() < 0.85 ? realItems[Math.floor(R() * realItems.length)] : realQuiet[Math.floor(R() * realQuiet.length)];
    samples(REAL.makeRealCase(seed++, it, { warp: true }), R, SA, SB);
  }
  seen += PER;
  const lr = 0.0015 * Math.pow(0.1, round / Math.max(1, ROUNDS - 1)) * (RESUME ? 0.3 : 1);
  const log = [];
  for (const [net, S, nin] of [[A, SA, K * F], [B, SB, GK * F]]) {
    const D = flat(S, nin);
    const idx = Int32Array.from({ length: D.n }, (_, i) => i);
    for (let i = D.n - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); const x = idx[i]; idx[i] = idx[j]; idx[j] = x; }
    let loss = 0, hit = 0;
    for (let s = 0; s < D.n; s += 64) { const r = trainBatch(net, D.X, D.Y, idx, s, Math.min(D.n, s + 64), nin, lr); loss += r.loss; hit += r.hit; }
    log.push(`${D.n} loss ${(loss / D.n).toFixed(4)} acc ${((100 * hit) / D.n).toFixed(2)}`);
  }
  console.log(`round ${round + 1}/${ROUNDS} A ${log[0]} | B ${log[1]} | ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  if (round % 4 === 3 || round === ROUNDS - 1) save(A, B, { seed, cases: seen, when: new Date().toISOString() });
}
console.log('done, cases', seen);
