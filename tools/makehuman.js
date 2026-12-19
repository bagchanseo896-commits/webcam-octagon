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
const ASSETS = process.argv[3]; // makehuman_system_assets 를 푼 폴더 (머리카락·눈썹·속눈썹; 없으면 생략)
if (!DATA) { console.error('사용법: node tools/makehuman.js <mpfb data 폴더> [system assets 폴더]'); process.exit(1); }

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
const V = [], UV = [], faces = [], groups = {};
{
  let g = 'none';
  for (const line of fs.readFileSync(path.join(DATA, '3dobjs/base.obj'), 'utf8').split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v') V.push([+p[1] * S, +p[2] * S, +p[3] * S]);
    else if (p[0] === 'vt') UV.push([+p[1], +p[2]]);
    else if (p[0] === 'g') g = p[1];
    else if (p[0] === 'f') {
      const ts = [];
      const vs = p.slice(1).map((s) => { const [a, b] = s.split('/'); ts.push(b ? +b - 1 : 0); return +a - 1; });
      (groups[g] || (groups[g] = [])).push(vs);
      if (g === 'body') faces.push({ v: vs, t: ts });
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
  clavicle_l: [0.86, 0.26, 0.44], clavicle_r: [-0.9, 0.26, 0.34],
  // 팔꿈치는 갈비뼈 앞으로 모으고, 팔뚝은 거의 세워서 주먹을 광대 높이에 둔다 (앞손은 조금 더 앞)
  upperarm_l: [0.1, -0.87, 0.47], lowerarm_l: [-0.2, 0.91, 0.36], hand_l: [-0.18, 0.96, 0.22],
  upperarm_r: [-0.06, -0.93, 0.36], lowerarm_r: [0.24, 0.95, 0.2], hand_r: [0.22, 0.97, 0.1],
  thigh_l: [0.16, -0.9, 0.38], calf_l: [0.02, -0.96, -0.26], foot_l: [0.12, -0.42, 0.9],
  thigh_r: [-0.2, -0.95, -0.18], calf_r: [-0.02, -0.9, -0.42], foot_r: [-0.55, -0.42, 0.72],
};
const FINGER_CURL = { '01': 1.25, '02': 1.45, '03': 1.0 }; // 주먹 쥐기 (rad)
// 뼈를 자기 축 둘레로 비트는 각도 (rad): 손바닥이 서로 마주 보게
const ROLL = { lowerarm_l: +(process.env.RL || 0), lowerarm_r: +(process.env.RR || 0) };
function buildPose(AIMS, ROLLS) {
  const pose = {}; // 이름 -> { R (세계 회전), p (자세 잡힌 머리 위치) }
  for (const n of order) {
    const b = bone[n], par = b.parent ? pose[b.parent] : null;
    const Rp = par ? par.R : I3();
    const p = par ? add(par.p, mv(Rp, sub(b.head, bone[b.parent].head))) : b.head.slice();
    let R = Rp;
    const dir = sub(b.tail, b.head);
    if (AIMS[n]) R = mm(fromTo(mv(Rp, dir), AIMS[n]), Rp);
    if (ROLLS[n]) R = mm(axisAngle(mv(R, dir), ROLLS[n]), R);
    const fm = /^(index|middle|ring|pinky|thumb)_(0[123])_([lr])$/.exec(n);
    if (fm) {
      // 굽히는 축: 손바닥 쪽으로 말리도록, 손등 방향과 손가락 방향에 수직 (쉬는 자세 기준)
      const side = fm[3], hand = bone['hand_' + side];
      const across = sub(bone['pinky_01_' + side].head, bone['index_01_' + side].head);
      const palmN = norm(cross(sub(hand.tail, hand.head), across));
      const ax = mul(norm(cross(palmN, dir)), side === 'r' ? -1 : 1); // 좌우가 거울상이라 부호가 반대
      if (fm[1] === 'thumb') {
        // 엄지는 손바닥 쪽으로 접어 검지 위에 얹는다: 첫 마디는 손 방향 축으로 돌리고, 나머지는 조금만 굽힌다
        const hd = norm(sub(hand.tail, hand.head));
        const sg = (side === 'r' ? 1 : -1) * -1;
        R = fm[2] === '01' ? mm(Rp, mm(axisAngle(hd, 1.3 * sg), axisAngle(ax, 0.45))) : mm(Rp, axisAngle(ax, 0.9));
      } else {
        R = mm(Rp, axisAngle(ax, FINGER_CURL[fm[2]]));
      }
    }
    pose[n] = { R, p };
  }
  return pose;
}
const pose = buildPose(AIM, ROLL);
const poseFist = buildPose({}, {}); // 팔은 쉬는 자세 그대로, 주먹만 쥔다 (1인칭 팔용)
// 손가락은 부모(앞 마디)의 굽힘이 이미 Rp에 들어 있으므로 위 식으로 마디마다 더 말린다.

// 꼭짓점 굽히기 (선형 혼합)
const nv0 = V.length;
const vw = new Array(nv0); // 꼭짓점별 [[뼈, 가중치]...]
for (const n in weightsJ) for (const [vi, w] of weightsJ[n]) (vw[vi] || (vw[vi] = [])).push([n, w]);
const skinWith = (pose, v, ws) => {
  if (!ws || !ws.length) return v.slice();
  let tot = 0; const o = [0, 0, 0];
  for (const [n, w] of ws) {
    if (!pose[n]) continue;
    const q = add(pose[n].p, mv(pose[n].R, sub(v, bone[n].head)));
    o[0] += q[0] * w; o[1] += q[1] * w; o[2] += q[2] * w; tot += w;
  }
  return tot > 0 ? mul(o, 1 / tot) : v.slice();
};
const skinPoint = (v, ws) => skinWith(pose, v, ws);
const REST = V.map((v) => v.slice());
const P = V.map((v, i) => skinPoint(v, vw[i]));

// ---------- 5. 쓸 점만 모으고 한 번 잘게 나눈다 ----------
const used = new Map();
const pts = [], rest = [], wts = [];
const idOf = (vi) => {
  if (!used.has(vi)) { used.set(vi, pts.length); pts.push(P[vi]); rest.push(REST[vi]); wts.push(vw[vi] || []); }
  return used.get(vi);
};
// 그림 좌표(UV)는 면의 꼭짓점마다 따로 둔다 (이음매에서 같은 점이 다른 좌표를 가지므로)
let tris = [], triUV = [];
for (const f of faces) {
  const q = f.v.map(idOf), u = f.t.map((t) => UV[t] || [0, 0]);
  tris.push([q[0], q[1], q[2]]); triUV.push([u[0], u[1], u[2]]);
  if (q.length === 4) { tris.push([q[0], q[2], q[3]]); triUV.push([u[0], u[2], u[3]]); }
}
const mixW = (a, b) => {
  const m = new Map();
  for (const [n, w] of a) m.set(n, (m.get(n) || 0) + w / 2);
  for (const [n, w] of b) m.set(n, (m.get(n) || 0) + w / 2);
  return [...m.entries()];
};
const subdivide = () => {
  const mid = new Map(), out = [], outUV = [];
  const m = (a, b) => {
    const key = a < b ? a * 1e6 + b : b * 1e6 + a;
    if (!mid.has(key)) {
      mid.set(key, pts.length);
      pts.push(mul(add(pts[a], pts[b]), 0.5)); rest.push(mul(add(rest[a], rest[b]), 0.5));
      wts.push(mixW(wts[a], wts[b]));
    }
    return mid.get(key);
  };
  const mu = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  tris.forEach(([a, b, c], t) => {
    const [ua, ub, uc] = triUV[t];
    const ab = m(a, b), bc = m(b, c), ca = m(c, a), uab = mu(ua, ub), ubc = mu(ub, uc), uca = mu(uc, ua);
    out.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    outUV.push([ua, uab, uca], [uab, ub, ubc], [uca, ubc, uc], [uab, ubc, uca]);
  });
  tris = out; triUV = outUV;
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
const normals = (pts2 = pts) => {
  const pts = pts2;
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
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const offs = new Float32Array(NV);
// 천(반바지)과 글러브의 경계가 삼각형 모서리를 따라 톱니처럼 보이지 않게, 경계선 위로 가까운 점을 옮겨 붙인다
const SH_TOP = hipY + 0.085, SH_BOT = hipY - 0.2;
const shortsF = new Float32Array(NV), gloveF = new Float32Array(NV), gloveA = new Float32Array(NV);
const wristOf = (r) => { const a = bone.hand_l.head, b = bone.hand_r.head; return Math.min(Math.hypot(r[0] - a[0], r[1] - a[1], r[2] - a[2]), Math.hypot(r[0] - b[0], r[1] - b[1], r[2] - b[2])); };
for (let i = 0; i < NV; i++) {
  const r = rest[i];
  shortsF[i] = wOf(i, /arm|hand|clavicle|index|middle|ring|pinky|thumb/) < 0.05 ? Math.min(SH_TOP - r[1], r[1] - SH_BOT) : -1;
  gloveA[i] = wOf(i, /^hand_|_01_|thumb_0[23]/) - 0.45;
  gloveF[i] = Math.max(gloveA[i], wOf(i, /lowerarm|^hand_/) > 0.5 ? 0.06 - wristOf(r) : -1);
}
const snapField = (F) => {
  const moved = new Uint8Array(NV);
  const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  for (const tri of tris) for (let e = 0; e < 3; e++) {
    const a = tri[e], b = tri[(e + 1) % 3];
    if (F[a] * F[b] >= 0) continue;
    const t = F[a] / (F[a] - F[b]);
    const v = Math.abs(F[a]) < Math.abs(F[b]) ? a : b;
    if (moved[v] || Math.min(t, 1 - t) > 0.5) continue;
    const q = lerp3(pts[a], pts[b], t), q0 = lerp3(rest[a], rest[b], t);
    pts[v] = q; rest[v] = q0; F[v] = 0; moved[v] = 1;
  }
};
snapField(shortsF);
snapField(gloveF);
N = normals();
for (let i = 0; i < NV; i++) {
  const r = rest[i];
  const armW = wOf(i, /arm|hand|clavicle|index|middle|ring|pinky|thumb/);
  const handW = wOf(i, /^hand_|_01_|thumb_0[23]/), fingW = wOf(i, /index|middle|ring|pinky|thumb/);
  // 피부색은 사진 질감에서 온다. 꼭짓점 색은 흰색(음영만 나중에 곱한다)
  let c = [255, 255, 255];
  // 반바지: 허리 아래 ~ 허벅지 중간 (몸에 붙는 격투기 반바지)
  const top = SH_TOP, bot = SH_BOT;
  if (shortsF[i] >= 0) {
    mat[i] = MAT.cloth;
    const side = Math.abs(r[0]) > 0.115 && Math.abs(r[2]) < 0.05;
    c = r[1] > top - 0.035 ? [150, 20, 24] : side ? [150, 20, 24] : [18, 18, 20];
    if (r[1] < bot + 0.012) c = [150, 20, 24];
    offs[i] = 0.004;
  }
  // 글러브 (손등·손바닥·첫 마디·엄지) 와 손목 띠
  if (gloveF[i] >= 0) {
    const dWrist = wristOf(r), hand = gloveA[i] >= -0.02;
    mat[i] = MAT.glove;
    c = hand || dWrist < 0.035 ? [168, 22, 26] : [20, 20, 22];
    offs[i] = hand ? 0.007 : 0.005;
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
    const hk = wOf(i, /^head$/) > 0.5 ? 0.3 : 1; // 얼굴(특히 눈두덩)은 덜 어둡게
    const ao = 1 - (Math.min(0.2, Math.max(0, cav[i]) * 2.2) + 0.07 * Math.max(0, -N[i][1])) * hk;
    const hi = Math.min(0.08, Math.max(0, -cav[i]) * 2);
    col[i] = col[i].map((x) => Math.min(255, x * Math.min(1, ao + hi)));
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
const grpW = (ws) => {
  let h = 0, s = 0, p = 0;
  for (const [n, w] of ws) {
    if (n === 'head') h += w;
    else if (n === 'neck_01') { h += w * 0.45; s += w * 0.55; }
    else if (n === 'spine_01') { s += w * 0.5; p += w * 0.5; }
    else if (/spine|clavicle|arm|hand|index|middle|ring|pinky|thumb/.test(n)) s += w;
    else p += w;
  }
  const t = h + s + p || 1;
  return [p / t, s / t, h / t];
};
const grp = (i) => grpW(wts[i]);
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

// M: { tris, triUV, col, mat, grpOf } — 기본은 몸 전체, 머리카락·눈썹 같은 덧붙이는 조각은 따로 준다
function pack(name, pick, pts = PTS, N = NRM, skinned = true, flipW = false, M = MAIN) {
  const map = new Map(), vs = [], vu = [], vm = [];
  const q16 = (x) => Math.min(65535, Math.max(0, Math.round(x * 65535)));
  // 같은 점이라도 재질이 다른 면에서는 따로 둔다 (경계에서 천 색이 피부로 번지지 않게)
  const id = (i, uv, m) => {
    const u = q16(uv[0] - Math.floor(uv[0])), v = q16(uv[1] - Math.floor(uv[1]));
    const key = i + '|' + u + '|' + v + '|' + m;
    if (!map.has(key)) { map.set(key, vs.length); vs.push(i); vu.push(u, v); vm.push(m); }
    return map.get(key);
  };
  const tl = [[], [], []];
  M.tris.forEach((t, k) => {
    if (!pick(t)) return;
    const mt = M.mat;
    // 세 점이 모두 같은 천/글러브일 때만 그 재질, 아니면 피부
    const m = mt[t[0]] === mt[t[1]] && mt[t[0]] === mt[t[2]] ? mt[t[0]] : 0;
    const u = M.triUV[k];
    const a = id(t[0], u[0], m), b = id(t[1], u[1], m), c = id(t[2], u[2], m);
    if (flipW) tl[m].push(a, c, b); else tl[m].push(a, b, c);
  });
  const nv = vs.length;
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const i of vs) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], pts[i][a]); mx[a] = Math.max(mx[a], pts[i][a]); }
  const P16 = new Uint16Array(nv * 3), N8 = new Int8Array(nv * 3), C = new Uint8Array(nv * 3), BI = new Uint8Array(nv * 2), BW = new Uint8Array(nv);
  vs.forEach((i, n) => {
    for (let a = 0; a < 3; a++) {
      P16[n * 3 + a] = Math.round(((pts[i][a] - mn[a]) / (mx[a] - mn[a] || 1)) * 65535);
      N8[n * 3 + a] = Math.round(N[i][a] * 127);
      C[n * 3 + a] = vm[n] === 0 && M.mat[i] !== 0 ? 235 : Math.round(Math.min(255, Math.max(0, M.col[i][a])));
    }
    const g = M.grpOf(i);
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
  const o = { name, min: mn.map((x) => +x.toFixed(5)), max: mx.map((x) => +x.toFixed(5)), big, groups: groupsOut, pos: b64(P16), nrm: b64(N8), col: b64(C), uv: b64(new Uint16Array(vu)), idx: b64(I) };
  if (M.skin4) {
    const B4 = new Uint8Array(nv * 4), W4 = new Uint8Array(nv * 4);
    vs.forEach((i, n) => {
      const l = M.skin4(i).sort((a, b) => b[1] - a[1]).slice(0, 4), t = l.reduce((x, y) => x + y[1], 0) || 1;
      l.forEach(([bi, w], k) => { B4[n * 4 + k] = bi; W4[n * 4 + k] = Math.round((w / t) * 255); });
    });
    o.bi4 = b64(B4); o.bw4 = b64(W4);
  } else if (skinned) { o.bi = b64(BI); o.bw = b64(BW); }
  return o;
}
const PTS = pts, NRM = N;
const MAIN = { tris, triUV, col, mat, grpOf: (i) => grp(i) };

// ---------- 8. 1인칭 내 팔다리: 같은 사람 모델에서 마디별로 잘라 낸다 ----------
// 마디 좌표: 원점 = 마디 시작 관절, y = 마디 방향, z = 기준 방향(팔: 이두 안쪽/손등, 다리: 무릎 앞), x = y × z.
// 오른쪽을 기준으로 만들고 왼쪽은 게임에서 좌우를 뒤집어 쓴다.
const restN = normals(rest);
const restOff = rest.map((p, i) => (offs[i] ? add(p, mul(restN[i], offs[i])) : p));
const fistPts = rest.map((p, i) => { const q = skinWith(poseFist, p, wts[i]); return offs[i] ? add(q, mul(restN[i], offs[i])) : q; });
function limbPart(name, re, o, tail, zHint, src, mirror = false, thr = 0.2) {
  const y = norm(sub(tail, o));
  const z = norm(sub(zHint, mul(y, dot(zHint, y))));
  const x = cross(y, z);
  const lp = new Array(NV), sel = new Uint8Array(NV);
  for (let i = 0; i < NV; i++) {
    if (wOf(i, re) < thr) continue;
    sel[i] = 1;
    const d = sub(src[i], o);
    lp[i] = [dot(d, x) * K * (mirror ? -1 : 1), dot(d, y) * K, dot(d, z) * K];
  }
  // 이 마디만의 법선
  const ln = new Array(NV);
  for (const [a, b, c] of tris) {
    if (!(sel[a] && sel[b] && sel[c])) continue;
    const n = mul(cross(sub(lp[b], lp[a]), sub(lp[c], lp[a])), mirror ? -1 : 1);
    for (const i of [a, b, c]) { if (!ln[i]) ln[i] = [0, 0, 0]; ln[i][0] += n[0]; ln[i][1] += n[1]; ln[i][2] += n[2]; }
  }
  for (let i = 0; i < NV; i++) if (ln[i]) ln[i] = norm(ln[i]);
  const part = pack(name, (t) => sel[t[0]] && sel[t[1]] && sel[t[2]], lp, ln, false, mirror);
  part.len = +(len(sub(tail, o)) * K).toFixed(4);
  return part;
}
const R_ = (n) => bone[n];
const handR = R_('hand_r');
const acrossR = sub(R_('pinky_01_r').head, R_('index_01_r').head);
let backR = norm(cross(sub(handR.tail, handR.head), acrossR));
if (backR[1] < 0) backR = mul(backR, -1); // 쉬는 자세에서 손등은 위를 본다
const FWD = [0, 0, 1], UP = [0, 1, 0];
const footDir = sub(R_('foot_r').tail, R_('foot_r').head);
const limbs = {
  upperarm: limbPart('upperarm', /^upperarm_r$/, R_('upperarm_r').head, R_('upperarm_r').tail, FWD, restOff, true, 0.04), // 어깨 둥근 부분까지 넣어 잘린 면이 화면에 안 보이게
  forearm: limbPart('forearm', /^lowerarm_r$/, R_('lowerarm_r').head, R_('lowerarm_r').tail, backR, restOff, true),
  fist: limbPart('fist', /^(hand|index_0\d|middle_0\d|ring_0\d|pinky_0\d|thumb_0\d)_r$/, handR.head, handR.tail, backR, fistPts, true),
  thigh: limbPart('thigh', /^thigh_r$/, R_('thigh_r').head, R_('thigh_r').tail, FWD, restOff),
  shin: limbPart('shin', /^calf_r$/, R_('calf_r').head, R_('calf_r').tail, FWD, restOff),
  foot: limbPart('foot', /^(foot|ball)_r$/, R_('foot_r').head, add(R_('foot_r').head, [footDir[0], 0, footDir[2]]), UP, restOff),
};
limbs.fist.len = 0; limbs.foot.len = 0;

// 손가락이 움직이는 내 손: 손 뼈대(손바닥 + 손가락 마디 15개)에 묶인 실제 손 모델.
// 게임에서는 웹캠이 잡은 손 관절 21개(a -> b)로 뼈를 하나씩 놓는다.
const restK = restOff.map((q) => mul(q, K));
const HAND_DEF = [['hand', 0, 9, 'middle_01'], ['thumb_01', 1, 2], ['thumb_02', 2, 3], ['thumb_03', 3, 4]];
['index', 'middle', 'ring', 'pinky'].forEach((f, k) => { for (let j = 0; j < 3; j++) HAND_DEF.push([f + '_0' + (j + 1), 5 + k * 4 + j, 6 + k * 4 + j]); });
const hands = {};
for (const [sd, key] of [['l', 'left'], ['r', 'right']]) {
  const nm = (n) => n + '_' + sd;
  const defs = HAND_DEF.map(([n, a, b, to]) => ({ name: n, a, b, head: mul(bone[nm(n)].head, K).map((x) => +x.toFixed(5)), tail: mul(to ? bone[nm(to)].head : bone[nm(n)].tail, K).map((x) => +x.toFixed(5)) }));
  const idx = {}; defs.forEach((d, k) => { idx[nm(d.name)] = k; });
  const wr = bone[nm('hand')].head;
  const palm = norm(cross(sub(bone[nm('index_01')].head, wr), sub(bone[nm('pinky_01')].head, wr)));
  const re = new RegExp('^(hand|index_0\\d|middle_0\\d|ring_0\\d|pinky_0\\d|thumb_0\\d)_' + sd + '$');
  const sel = new Uint8Array(NV);
  for (let i = 0; i < NV; i++) if (wOf(i, re) >= 0.2) sel[i] = 1;
  const M = { tris, triUV, col, mat, grpOf: () => [1, 0, 0], skin4: (i) => { const m = new Map(); for (const [n, w] of wts[i]) { const k = idx[n] === undefined ? 0 : idx[n]; m.set(k, (m.get(k) || 0) + w); } return [...m.entries()]; } };
  hands[key] = { bones: defs, palm: palm.map((x) => +x.toFixed(4)), part: pack('hand_' + key, (t) => sel[t[0]] && sel[t[1]] && sel[t[2]], restK, restN, false, false, M) };
}
console.log('엄지 쪽 부호 (양수여야 오른손 기준과 맞음):', dot(cross(norm(sub(handR.tail, handR.head)), backR), sub(R_('thumb_01_r').head, handR.head)).toFixed(3));

const isHead = (t) => t.filter((i) => grp(i)[2] > 0.5).length >= 2;
const body = pack('body', (t) => !isHead(t));
const head = pack('head', isHead);


// ---------- 9. 머리카락·눈썹·속눈썹: MakeHuman 의 맞춤 조각(.mhclo)을 이 체형에 맞춰 붙인다 ----------
function fitted(dir, base, out) {
  const clo = fs.readFileSync(path.join(ASSETS, dir, base + '.mhclo'), 'utf8').split('\n');
  const sc = {};
  let i = 0;
  for (; i < clo.length; i++) {
    const p = clo[i].trim().split(/\s+/);
    if (/^[xyz]_scale$/.test(p[0])) { const a = p[0][0], ax = 'xyz'.indexOf(a); sc[a] = Math.abs(V[+p[1]][ax] - V[+p[2]][ax]) / +p[3]; }
    if (p[0] === 'verts') { i++; break; }
  }
  const pos = [], ws = [];
  for (; i < clo.length; i++) {
    const p = clo[i].trim().split(/\s+/).map(Number);
    if (p.length === 1 && !Number.isNaN(p[0]) && clo[i].trim() !== '') { pos.push(skinWith(pose, REST[p[0]], vw[p[0]])); ws.push(vw[p[0]] || []); continue; }
    if (p.length < 9 || p.some(Number.isNaN)) { if (pos.length) break; else continue; }
    const [a, b, c, wa, wb, wc, dx, dy, dz] = p;
    const r = [0, 1, 2].map((k) => REST[a][k] * wa + REST[b][k] * wb + REST[c][k] * wc);
    r[0] += dx * sc.x; r[1] += dy * sc.y; r[2] += dz * sc.z;
    // 가장 많이 기대는 몸 꼭짓점의 뼈 가중치를 따라 움직인다
    const w = wa >= wb && wa >= wc ? vw[a] : wb >= wc ? vw[b] : vw[c];
    pos.push(skinWith(pose, r, w || [])); ws.push(w || []);
  }
  const uv = [], T2 = [], U2 = [];
  let vi = 0;
  for (const line of fs.readFileSync(path.join(ASSETS, dir, base + '.obj'), 'utf8').split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'vt') uv.push([+p[1], +p[2]]);
    else if (p[0] === 'f') {
      const c = p.slice(1).map((s) => { const [a, b] = s.split('/'); return [+a - 1, uv[+b - 1] || [0, 0]]; });
      T2.push([c[0][0], c[1][0], c[2][0]]); U2.push([c[0][1], c[1][1], c[2][1]]);
      if (c.length === 4) { T2.push([c[0][0], c[2][0], c[3][0]]); U2.push([c[0][1], c[2][1], c[3][1]]); }
    }
  }
  const pp = pos.map((q) => add(fin(q), mul([0, 0, 1], out || 0)));
  const nn = pp.map(() => [0, 0, 0]);
  for (const [a, b, c] of T2) { const n = cross(sub(pp[b], pp[a]), sub(pp[c], pp[a])); for (const k of [a, b, c]) { nn[k][0] += n[0]; nn[k][1] += n[1]; nn[k][2] += n[2]; } }
  const M = { tris: T2, triUV: U2, col: pp.map(() => [255, 255, 255]), mat: new Uint8Array(pp.length), grpOf: (k) => grpW(ws[k]) };
  return pack(base, () => true, pp, nn.map(norm), true, false, M);
}
const extras = [];
if (ASSETS) {
  extras.push({ tex: 'hair', alphaTest: 0.5, double: true, rough: 0.75, part: fitted('hair/short01', 'short01') });
  extras.push({ tex: 'eyebrow', alphaTest: 0.25, double: true, rough: 0.8, part: fitted('eyebrows/eyebrow009', 'eyebrow009', 0.0008) });
  extras.push({ tex: 'eyelash', alphaTest: 0.3, double: true, rough: 0.8, part: fitted('eyelashes/eyelashes01', 'eyelashes01') });
}

const file = path.join(__dirname, '..', 'fighter-data.js');
const old = eval(fs.readFileSync(file, 'utf8').replace('window.FIGHTER_DATA =', '(').replace(/;\s*$/, ')'));
const out = {
  source: 'MakeHuman base mesh (CC0) via tools/makehuman.js',
  bones: BONES.map((b) => ({ name: b.name, parent: b.parent, pos: b.pos.map((x) => +x.toFixed(4)) })),
  eyes: EYES,
  headTilt: HEAD_TILT,
  parts: [body, head],
  limbs,
  hands,
  extras,
  skinTex: 'skin',
};
fs.writeFileSync(file, '// tools/makehuman.js (상대 선수) 와 tools/sculpt.js (1인칭 팔) 가 만든 파일. 직접 고치지 말 것.\nwindow.FIGHTER_DATA = ' + JSON.stringify(out) + ';\n');
console.log('저장:', file, (fs.statSync(file).size / 1e6).toFixed(2) + 'MB', '눈', JSON.stringify(EYES), '고개', HEAD_TILT);
