#!/usr/bin/env node
/**
 * 상대 선수를 MakeHuman(오픈소스, 모델 데이터는 CC0) 기본 사람 모델로 만든다.
 *
 *   node tools/makehuman.js <mpfb data 폴더> [마스크 폴더]
 *
 * - <mpfb data 폴더>: https://github.com/makehumancommunity/mpfb2 의 src/mpfb/data
 *   (3dobjs/base.obj, targets/macrodetails/*.target.gz, rigs/standard/*.json — 모두 CC0)
 * - [마스크 폴더]: data/textures/mpfb_*.jpg 를 512x512 흑백 raw 로 바꿔 둔 폴더 (입술·귀 등 색칠용, 없어도 된다)
 *
 * 하는 일: 근육질 남성 체형으로 변형 -> 뼈대로 가드 자세를 잡아 굽힘 -> 한 번 잘게 나눔 ->
 * 피부·반바지·글러브 색칠 -> fighter-data.js 의 bones/eyes/parts 를 바꿔 쓴다 (1인칭 팔 limbs 는 그대로 둔다).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DATA = process.argv[2];
const MASKS = process.argv[3];
if (!DATA) { console.error('사용법: node tools/makehuman.js <mpfb data 폴더> [마스크 폴더]'); process.exit(1); }

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
// 3x3 행렬 (행 우선)
const I3 = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
const mm = (a, b) => { const r = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]; return r; };
const mv = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const tr = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const axisAngle = (ax, ang) => {
  const [x, y, z] = norm(ax), c = Math.cos(ang), s = Math.sin(ang), t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
};
// a 방향을 b 방향으로 돌리는 가장 작은 회전
const fromTo = (a, b) => {
  a = norm(a); b = norm(b);
  const ax = cross(a, b), s = len(ax), c = dot(a, b);
  if (s < 1e-6) return I3();
  return axisAngle(ax, Math.atan2(s, c));
};

// ---------- 1. 기본 모델 읽기 ----------
const S = 0.1; // MakeHuman 단위(dm) -> m
const V = [], UV = [], vuv = [], faces = [], groups = {};
{
  let g = 'none';
  for (const line of fs.readFileSync(path.join(DATA, '3dobjs/base.obj'), 'utf8').split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v') V.push([+p[1] * S, +p[2] * S, +p[3] * S]);
    else if (p[0] === 'vt') UV.push([+p[1], +p[2]]);
    else if (p[0] === 'g') g = p[1];
    else if (p[0] === 'f') {
      const vs = p.slice(1).map((s) => { const [a, b] = s.split('/'); const vi = +a - 1; if (b && vuv[vi] === undefined) vuv[vi] = +b - 1; return vi; });
      (groups[g] || (groups[g] = [])).push(vs);
      if (g === 'body') faces.push(vs);
    }
  }
}
console.log('기본 모델: 점', V.length, '몸 면', faces.length);

// ---------- 2. 체형 (근육질 젊은 남성) ----------
const target = (rel, w) => {
  const txt = zlib.gunzipSync(fs.readFileSync(path.join(DATA, 'targets/macrodetails', rel + '.target.gz'))).toString('utf8');
  for (const line of txt.split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p.length < 4 || p[0].startsWith('#')) continue;
    const v = V[+p[0]];
    if (!v) continue;
    v[0] += +p[1] * S * w; v[1] += +p[2] * S * w; v[2] += +p[3] * S * w;
  }
};
const MUSCLE = 1.0; // 0.5 = 보통, 1 = 최대
const k = (MUSCLE - 0.5) / 0.5;
target('universal-male-young-maxmuscle-averageweight', k * 0.8);
target('universal-male-young-maxmuscle-maxweight', k * 0.2);
target('universal-male-young-averagemuscle-averageweight', 1 - k);
// 특정 실존 인물과 닮지 않도록 세 기본 얼굴형을 고르게 섞는다
target('caucasian-male-young', 0.34);
target('asian-male-young', 0.33);
target('african-male-young', 0.33);
target('proportions/male-young-maxmuscle-averageweight-idealproportions', 0.5);

// ---------- 3. 뼈대와 가중치 ----------
const rig = JSON.parse(fs.readFileSync(path.join(DATA, 'rigs/standard/rig.game_engine.json'), 'utf8'));
const weightsJ = JSON.parse(fs.readFileSync(path.join(DATA, 'rigs/standard/weights.game_engine.json'), 'utf8')).weights;
const cube = (name) => {
  const set = new Set();
  for (const f of groups[name] || []) for (const v of f) set.add(v);
  const c = [0, 0, 0];
  for (const v of set) { c[0] += V[v][0]; c[1] += V[v][1]; c[2] += V[v][2]; }
  return mul(c, 1 / Math.max(set.size, 1));
};
const endPos = (e) => {
  if (e.strategy === 'CUBE') return cube(e.cube_name);
  const c = [0, 0, 0];
  for (const v of e.vertex_indices) { c[0] += V[v][0]; c[1] += V[v][1]; c[2] += V[v][2]; }
  return mul(c, 1 / e.vertex_indices.length);
};
const names = Object.keys(rig);
const order = [];
{
  const done = new Set();
  const visit = (n) => { if (done.has(n)) return; if (rig[n].parent) visit(rig[n].parent); done.add(n); order.push(n); };
  names.forEach(visit);
}
const bone = {};
for (const n of order) bone[n] = { name: n, parent: rig[n].parent || null, head: endPos(rig[n].head), tail: endPos(rig[n].tail) };

// ---------- 4. 가드 자세 ----------
// 뼈가 향할 방향 (x: 선수의 왼쪽, y: 위, z: 선수의 앞 = 나를 향하는 쪽). 오소독스: 왼발·왼손이 앞.
const AIM = {
  spine_01: [0.02, 0.995, 0.04], spine_02: [0.02, 0.99, 0.1], spine_03: [0, 0.985, 0.15],
  neck_01: [0, 0.97, 0.2], head: [0, 0.975, 0.2],
  clavicle_l: [0.86, 0.3, 0.38], clavicle_r: [-0.86, 0.3, 0.38],
  upperarm_l: [0.3, -0.72, 0.62], lowerarm_l: [-0.32, 0.78, 0.5], hand_l: [-0.3, 0.9, 0.25],
  upperarm_r: [-0.28, -0.9, 0.3], lowerarm_r: [0.36, 0.9, 0.22], hand_r: [0.3, 0.93, 0.1],
  thigh_l: [0.16, -0.9, 0.38], calf_l: [0.02, -0.96, -0.26], foot_l: [0.12, -0.42, 0.9],
  thigh_r: [-0.2, -0.95, -0.18], calf_r: [-0.02, -0.9, -0.42], foot_r: [-0.55, -0.42, 0.72],
};
const FINGER_CURL = { '01': 1.25, '02': 1.45, '03': 1.0 }; // 주먹 쥐기 (rad)
const pose = {}; // 이름 -> { R (세계 회전), p (자세 잡힌 머리 위치) }
for (const n of order) {
  const b = bone[n], par = b.parent ? pose[b.parent] : null;
  const Rp = par ? par.R : I3();
  // 부모를 따라 움직인 뒤의 머리 위치
  const p = par ? add(par.p, mv(Rp, sub(b.head, bone[b.parent].head))) : b.head.slice();
  let R = Rp;
  const dir = sub(b.tail, b.head);
  if (AIM[n]) R = mm(fromTo(mv(Rp, dir), AIM[n]), Rp);
  const fm = /^(index|middle|ring|pinky|thumb)_(0[123])_([lr])$/.exec(n);
  if (fm) {
    // 굽히는 축: 손바닥 쪽으로 말리도록, 손등 방향과 손가락 방향에 수직
    const side = fm[3], hand = bone['hand_' + side];
    const across = sub(bone['pinky_01_' + side].head, bone['index_01_' + side].head);
    const palmN = norm(cross(sub(hand.tail, hand.head), across)); // 쉬는 자세 기준
    let ax = norm(cross(palmN, dir));
    ax = mul(ax, side === 'r' ? -1 : -1);
    const ang = (fm[1] === 'thumb' ? 0.45 : 1) * FINGER_CURL[fm[2]] * (process.env.CURL_SIGN ? +process.env.CURL_SIGN : 1);
    R = mm(Rp, axisAngle(ax, ang)); // 쉬는 자세 축에서 굽힌 뒤 부모 회전을 따른다
    if (fm[2] !== '01') R = mm(mm(Rp, axisAngle(ax, ang)), I3());
  }
  pose[n] = { R, p };
}
// 손가락은 부모(앞 마디)의 굽힘이 이미 Rp에 들어 있으므로 위 식으로 마디마다 더 말린다.

// 꼭짓점 굽히기 (선형 혼합)
const nv0 = V.length;
const vw = new Array(nv0); // 꼭짓점별 [[뼈, 가중치]...]
for (const n in weightsJ) for (const [vi, w] of weightsJ[n]) (vw[vi] || (vw[vi] = [])).push([n, w]);
const skinPoint = (v, ws) => {
  if (!ws || !ws.length) return v.slice();
  let tot = 0; const o = [0, 0, 0];
  for (const [n, w] of ws) {
    if (!pose[n]) continue;
    const q = add(pose[n].p, mv(pose[n].R, sub(v, bone[n].head)));
    o[0] += q[0] * w; o[1] += q[1] * w; o[2] += q[2] * w; tot += w;
  }
  return tot > 0 ? mul(o, 1 / tot) : v.slice();
};
const REST = V.map((v) => v.slice());
const P = V.map((v, i) => skinPoint(v, vw[i]));

// ---------- 5. 쓸 점만 모으고 한 번 잘게 나눈다 ----------
const used = new Map();
const pts = [], rest = [], wts = [], uvs = [];
const idOf = (vi) => {
  if (!used.has(vi)) { used.set(vi, pts.length); pts.push(P[vi]); rest.push(REST[vi]); wts.push(vw[vi] || []); uvs.push(UV[vuv[vi]] || [0, 0]); }
  return used.get(vi);
};
let tris = [];
for (const f of faces) {
  const q = f.map(idOf);
  if (q.length === 3) tris.push(q);
  else { tris.push([q[0], q[1], q[2]], [q[0], q[2], q[3]]); }
}
const mixW = (a, b) => {
  const m = new Map();
  for (const [n, w] of a) m.set(n, (m.get(n) || 0) + w / 2);
  for (const [n, w] of b) m.set(n, (m.get(n) || 0) + w / 2);
  return [...m.entries()];
};
const subdivide = () => {
  const mid = new Map(), out = [];
  const m = (a, b) => {
    const key = a < b ? a * 1e6 + b : b * 1e6 + a;
    if (!mid.has(key)) {
      mid.set(key, pts.length);
      pts.push(mul(add(pts[a], pts[b]), 0.5)); rest.push(mul(add(rest[a], rest[b]), 0.5));
      wts.push(mixW(wts[a], wts[b]));
      const ua = uvs[a], ub = uvs[b];
      uvs.push(Math.hypot(ua[0] - ub[0], ua[1] - ub[1]) > 0.2 ? ua : [(ua[0] + ub[0]) / 2, (ua[1] + ub[1]) / 2]);
    }
    return mid.get(key);
  };
  for (const [a, b, c] of tris) { const ab = m(a, b), bc = m(b, c), ca = m(c, a); out.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]); }
  tris = out;
};
subdivide();
// 나눈 면이 각지지 않게 살짝 고르게 한다 (원래 점은 덜, 새 점은 더)
{
  const nb = pts.map(() => new Set());
  for (const [a, b, c] of tris) { nb[a].add(b).add(c); nb[b].add(a).add(c); nb[c].add(a).add(b); }
  for (let it = 0; it < 8; it++) {
    const np = pts.map((p, i) => {
      const c = [0, 0, 0];
      for (const j of nb[i]) { c[0] += pts[j][0]; c[1] += pts[j][1]; c[2] += pts[j][2]; }
      const n = nb[i].size || 1, lam = it % 2 === 0 ? 0.5 : -0.52; // 줄였다가 다시 부풀려 부피를 지킨다
      return [p[0] + (c[0] / n - p[0]) * lam, p[1] + (c[1] / n - p[1]) * lam, p[2] + (c[2] / n - p[2]) * lam];
    });
    for (let i = 0; i < pts.length; i++) pts[i] = np[i];
  }
}
const NV = pts.length;
const normals = () => {
  const N = pts.map(() => [0, 0, 0]);
  for (const [a, b, c] of tris) {
    const n = cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]));
    for (const i of [a, b, c]) { N[i][0] += n[0]; N[i][1] += n[1]; N[i][2] += n[2]; }
  }
  return N.map(norm);
};
let N = normals();

// ---------- 6. 부위 나누기와 색칠 ----------
const wOf = (i, re) => { let s = 0; for (const [n, w] of wts[i]) if (re.test(n)) s += w; return s; };
const hipY = bone.thigh_l.head[1];
const MAT = { skin: 0, cloth: 1, glove: 2 };
const mat = new Uint8Array(NV);
const col = pts.map(() => [0, 0, 0]);
const mask = {};
if (MASKS) for (const f of fs.readdirSync(MASKS)) if (f.endsWith('.raw')) mask[f.replace('.raw', '')] = fs.readFileSync(path.join(MASKS, f));
const sample = (name, uv) => {
  const m = mask[name];
  if (!m) return 0;
  const x = Math.min(511, Math.max(0, Math.round(uv[0] * 511))), y = Math.min(511, Math.max(0, Math.round((1 - uv[1]) * 511)));
  return m[y * 512 + x] / 255;
};
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const noise = (p, f) => {
  const x = p[0] * f, y = p[1] * f, z = p[2] * f, xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi, s = (t) => t * t * (3 - 2 * t);
  let v = 0;
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) v += hash(xi + a, yi + b, zi + c) * (a ? s(fx) : 1 - s(fx)) * (b ? s(fy) : 1 - s(fy)) * (c ? s(fz) : 1 - s(fz));
  return v;
};
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const SKIN = [201, 150, 119], SKIN_RED = [186, 112, 96], SKIN_DARK = [150, 104, 80];
// 머리털 자리: 기본 모델의 머리카락 틀 근처의 두피
const hairPts = [];
{ const set = new Set(); for (const f of groups['helper-hair'] || []) for (const v of f) set.add(v); for (const v of set) hairPts.push(REST[v]); }
const headTop = bone.head.tail, headBase = bone.head.head;
const eyeC = { l: cube('joint-l-eye'), r: cube('joint-r-eye') };
const offs = new Float32Array(NV);
for (let i = 0; i < NV; i++) {
  const r = rest[i], uv = uvs[i];
  const armW = wOf(i, /arm|hand|clavicle|index|middle|ring|pinky|thumb/);
  const handW = wOf(i, /^hand_|_01_|thumb_02/), fingW = wOf(i, /index|middle|ring|pinky|thumb/);
  const headW = wOf(i, /^head$/);
  let c = SKIN.slice();
  // 얼룩: 큰 얼룩과 잔 얼룩으로 한 가지 색 느낌을 없앤다
  const n1 = noise(r, 9), n2 = noise(r, 28);
  c = mixc(c, SKIN_RED, 0.16 * n1 + 0.05 * n2);
  c = mixc(c, SKIN_DARK, 0.12 * noise(r, 4));
  c = mixc(c, SKIN_RED, 0.35 * sample('face', uv) * (headW > 0.5 ? 1 : 0) * 0.5 + 0.55 * sample('ears', uv));
  c = mixc(c, [150, 70, 72], 0.75 * sample('lips', uv));
  c = mixc(c, [128, 82, 66], 0.8 * sample('aureolae', uv));
  c = mixc(c, SKIN_DARK, 0.2 * sample('eyelids', uv));
  c = mixc(c, [222, 190, 172], 0.7 * Math.max(sample('fingernails', uv), sample('toenails', uv)));
  if (headW > 0.3) {
    // 짧게 깎은 머리
    let d = 1e9;
    for (const h of hairPts) { const dd = Math.hypot(h[0] - r[0], h[1] - r[1], h[2] - r[2]); if (dd < d) d = dd; }
    const up = (r[1] - headBase[1]) / Math.max(headTop[1] - headBase[1], 1e-3);
    const scalp = Math.min(1, Math.max(0, (0.02 - d) / 0.012)) * Math.min(1, Math.max(0, (up - 0.5) / 0.12));
    c = mixc(c, [52, 42, 38], 0.6 * scalp);
    // 눈썹: 눈 위 1.6~2.6cm, 앞쪽을 향한 띠
    for (const s of ['l', 'r']) {
      const e = eyeC[s], dx = (r[0] - e[0]) * (s === 'l' ? 1 : -1), dy = r[1] - e[1] - 0.021 + dx * dx * 4 - 0.004 * (dx > 0 ? 1 : 0);
      if (r[2] > e[2] - 0.005 && dx > -0.02 && dx < 0.03) {
        const b = Math.max(0, 1 - Math.abs(dy) / 0.007) * Math.min(1, (dx + 0.02) / 0.008) * Math.min(1, (0.03 - dx) / 0.01);
        c = mixc(c, [30, 24, 20], Math.min(1, b * 2));
      }
    }
    // 수염 자국
    const jaw = Math.min(1, Math.max(0, (0.38 - up) / 0.18)) * Math.min(1, Math.max(0, (r[2] - headBase[2] + 0.02) / 0.03));
    c = mixc(c, [120, 100, 92], 0.3 * jaw * (1 - sample('lips', uv)));
  }
  // 반바지: 허리 아래 ~ 허벅지 중간 (몸에 붙는 격투기 반바지)
  const top = hipY + 0.085, bot = hipY - 0.2;
  if (armW < 0.05 && r[1] < top && r[1] > bot) {
    mat[i] = MAT.cloth;
    const side = Math.abs(r[0]) > 0.115 && Math.abs(r[2]) < 0.05;
    c = r[1] > top - 0.035 ? [150, 20, 24] : side ? [150, 20, 24] : [18, 18, 20];
    if (r[1] < bot + 0.012) c = [150, 20, 24];
    offs[i] = 0.004;
  }
  // 글러브 (손등·손바닥·첫 마디) 와 손목 띠
  const wr = bone.hand_l.head, wl = bone.hand_r.head;
  const dWrist = Math.min(Math.hypot(r[0] - wr[0], r[1] - wr[1], r[2] - wr[2]), Math.hypot(r[0] - wl[0], r[1] - wl[1], r[2] - wl[2]));
  if (handW > 0.45 || (fingW + wOf(i, /^hand_/) > 0.5 && handW > 0.25)) {
    mat[i] = MAT.glove; c = [168, 22, 26]; offs[i] = 0.007;
  } else if (wOf(i, /lowerarm|^hand_/) > 0.5 && dWrist < 0.06) {
    mat[i] = MAT.glove; c = dWrist < 0.035 ? [168, 22, 26] : [20, 20, 22]; offs[i] = 0.005;
  } else if (fingW > 0.5) {
    c = mixc(c, SKIN_RED, 0.25);
  }
  col[i] = c;
}
for (let i = 0; i < NV; i++) if (offs[i]) pts[i] = add(pts[i], mul(N[i], offs[i]));
N = normals();

// 간단한 음영 굽기: 아래를 향한 면과 오목한 곳을 살짝 어둡게 (겨드랑이·턱 밑·근육 골)
{
  const nb = pts.map(() => []);
  for (const [a, b, c] of tris) { nb[a].push(b, c); nb[b].push(a, c); nb[c].push(a, b); }
  const cav = new Float32Array(NV);
  for (let i = 0; i < NV; i++) {
    let s = 0;
    for (const j of nb[i]) s += dot(N[i], norm(sub(pts[j], pts[i])));
    cav[i] = nb[i].length ? s / nb[i].length : 0; // 양수 = 오목
  }
  // 두 번 퍼뜨려 넓은 골을 만든다
  for (let it = 0; it < 12; it++) {
    const c2 = new Float32Array(NV);
    for (let i = 0; i < NV; i++) { let s = cav[i] * 2, n = 2; for (const j of nb[i]) { s += cav[j]; n++; } c2[i] = s / n; }
    cav.set(c2);
  }
  for (let i = 0; i < NV; i++) {
    if (mat[i] !== MAT.skin) continue;
    const ao = 1 - Math.min(0.2, Math.max(0, cav[i]) * 2.2) - 0.07 * Math.max(0, -N[i][1]);
    const hi = Math.min(0.08, Math.max(0, -cav[i]) * 2);
    col[i] = col[i].map((x, a) => Math.min(255, x * (ao + hi) + (a === 0 ? 6 * (1 - ao) : 0)));
  }
}

// ---------- 7. 바닥에 세우고 크기 맞추기 ----------
let minY = 1e9, maxY = -1e9;
for (const p of pts) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
const HEIGHT = 1.74; // 가드 자세로 선 키
const K = HEIGHT / (maxY - minY);
const cx = (pose.pelvis.p[0]), cz = pose.pelvis.p[2];
const fin = (p) => [(p[0] - cx) * K, (p[1] - minY) * K, (p[2] - cz) * K];
for (let i = 0; i < NV; i++) pts[i] = fin(pts[i]);

// 게임에서 쓰는 뼈: 골반 / 허리 위(맞으면 젖혀짐) / 머리(맞으면 돌아감)
const B = { hips: 0, spine: 1, head: 2, armL: 3, foreL: 4, armR: 5, foreR: 6 };
const BONES = [
  { name: 'hips', parent: -1, pos: fin(pose.pelvis.p) },
  { name: 'spine', parent: 0, pos: fin(pose.spine_01.p) },
  { name: 'head', parent: 1, pos: fin(pose.head.p) },
  { name: 'armL', parent: 1, pos: fin(pose.upperarm_l.p) },
  { name: 'foreL', parent: 3, pos: fin(pose.lowerarm_l.p) },
  { name: 'armR', parent: 1, pos: fin(pose.upperarm_r.p) },
  { name: 'foreR', parent: 5, pos: fin(pose.lowerarm_r.p) },
];
const grp = (i) => {
  let h = 0, s = 0, p = 0;
  for (const [n, w] of wts[i]) {
    if (n === 'head') h += w;
    else if (n === 'neck_01') { h += w * 0.45; s += w * 0.55; }
    else if (n === 'spine_01') { s += w * 0.5; p += w * 0.5; }
    else if (/spine|clavicle|arm|hand|index|middle|ring|pinky|thumb/.test(n)) s += w;
    else p += w;
  }
  const t = h + s + p || 1;
  return [p / t, s / t, h / t];
};
// 눈: 기본 모델의 눈알 틀에서 자리와 크기를 얻는다
const eyeOf = (g) => {
  const set = new Set();
  for (const f of groups[g]) for (const v of f) set.add(v);
  const c = [0, 0, 0];
  for (const v of set) { const q = P[v]; c[0] += q[0]; c[1] += q[1]; c[2] += q[2]; }
  const m = mul(c, 1 / set.size);
  let r = 0;
  for (const v of set) r += len(sub(P[v], m));
  return { pos: fin(m).map((x) => +x.toFixed(4)), r: +((r / set.size) * K).toFixed(4) };
};
const EYES = [eyeOf('helper-l-eye'), eyeOf('helper-r-eye')];
const headFwd = mv(pose.head.R, [0, 0, 1]);
const HEAD_TILT = +Math.atan2(-headFwd[1], headFwd[2]).toFixed(3); // 고개 숙인 각도 (눈알을 같이 돌린다)

function pack(name, pick) {
  const map = new Map(), vs = [];
  const id = (i) => { if (!map.has(i)) { map.set(i, vs.length); vs.push(i); } return map.get(i); };
  const tl = [[], [], []];
  for (const t of tris) {
    if (!pick(t)) continue;
    const m = mat[t[0]] === mat[t[1]] || mat[t[0]] === mat[t[2]] ? mat[t[0]] : mat[t[1]];
    tl[m].push(id(t[0]), id(t[1]), id(t[2]));
  }
  const nv = vs.length;
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const i of vs) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], pts[i][a]); mx[a] = Math.max(mx[a], pts[i][a]); }
  const P16 = new Uint16Array(nv * 3), N8 = new Int8Array(nv * 3), C = new Uint8Array(nv * 3), BI = new Uint8Array(nv * 2), BW = new Uint8Array(nv);
  vs.forEach((i, n) => {
    for (let a = 0; a < 3; a++) {
      P16[n * 3 + a] = Math.round(((pts[i][a] - mn[a]) / (mx[a] - mn[a])) * 65535);
      N8[n * 3 + a] = Math.round(N[i][a] * 127);
      C[n * 3 + a] = Math.round(Math.min(255, Math.max(0, col[i][a])));
    }
    const g = grp(i);
    const ord = [0, 1, 2].sort((a, b) => g[b] - g[a]);
    BI[n * 2] = ord[0]; BI[n * 2 + 1] = ord[1];
    BW[n] = Math.round((g[ord[0]] / (g[ord[0]] + g[ord[1]] || 1)) * 255);
  });
  const groupsOut = [], all = [];
  tl.forEach((t, m) => { if (t.length) { groupsOut.push({ start: all.length, count: t.length, mat: m }); for (const x of t) all.push(x); } });
  const big = nv > 65535;
  const I = big ? new Uint32Array(all) : new Uint16Array(all);
  const b64 = (ta) => Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength).toString('base64');
  console.log(name, '점', nv, '면', all.length / 3);
  return { name, min: mn.map((x) => +x.toFixed(5)), max: mx.map((x) => +x.toFixed(5)), big, groups: groupsOut, pos: b64(P16), nrm: b64(N8), col: b64(C), bi: b64(BI), bw: b64(BW), idx: b64(I) };
}
const isHead = (t) => t.filter((i) => grp(i)[2] > 0.5).length >= 2;
const body = pack('body', (t) => !isHead(t));
const head = pack('head', isHead);

const file = path.join(__dirname, '..', 'fighter-data.js');
const old = eval(fs.readFileSync(file, 'utf8').replace('window.FIGHTER_DATA =', '(').replace(/;\s*$/, ')'));
const out = {
  source: 'MakeHuman base mesh (CC0) via tools/makehuman.js',
  bones: BONES.map((b) => ({ name: b.name, parent: b.parent, pos: b.pos.map((x) => +x.toFixed(4)) })),
  eyes: EYES,
  headTilt: HEAD_TILT,
  parts: [body, head],
  limbs: old.limbs,
};
fs.writeFileSync(file, '// tools/makehuman.js (상대 선수) 와 tools/sculpt.js (1인칭 팔) 가 만든 파일. 직접 고치지 말 것.\nwindow.FIGHTER_DATA = ' + JSON.stringify(out) + ';\n');
console.log('저장:', file, (fs.statSync(file).size / 1e6).toFixed(2) + 'MB', '눈', JSON.stringify(EYES), '고개', HEAD_TILT);
