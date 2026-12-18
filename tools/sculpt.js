// 상대 선수 조각 도구.
// 근육과 얼굴을 수식(거리 함수)으로 빚어 하나로 이어 붙인 뒤 그물망(mesh)으로 뽑아낸다.
// 실행: node tools/sculpt.js   ->  fighter-data.js 를 만든다 (게임이 읽는 파일)
'use strict';
const fs = require('fs');
const path = require('path');

// ---------- 벡터 ----------
const V = (x, y, z) => [x, y, z];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// 좌표계: y 위, +z 가 선수의 앞(나를 향함), +x 가 선수의 왼쪽
// 뼈대
const BONES = [
  { name: 'hips', parent: -1, pos: V(0, 0.95, 0) },
  { name: 'spine', parent: 0, pos: V(0, 1.0, 0) },
  { name: 'head', parent: 1, pos: V(0, 1.5, 0.02) },
  { name: 'armL', parent: 1, pos: null },
  { name: 'foreL', parent: 3, pos: null },
  { name: 'armR', parent: 1, pos: null },
  { name: 'foreR', parent: 5, pos: null },
];
const B = { hips: 0, spine: 1, head: 2, armL: 3, foreL: 4, armR: 5, foreR: 6 };
const MAT = { skin: 0, cloth: 1, glove: 2, lip: 3, cuff: 4 };

// 틀(frame): 원점과 세 축. 그 안에서 정의한 점을 세계 좌표로 옮긴다.
function rotX(a) { const c = Math.cos(a), s = Math.sin(a); return [[1, 0, 0], [0, c, s], [0, -s, c]]; } // 열 = 축
function rotY(a) { const c = Math.cos(a), s = Math.sin(a); return [[c, 0, -s], [0, 1, 0], [s, 0, c]]; }
function matMul(A, Bm) { // 열 벡터 배열끼리 곱 (A 다음 B가 아니라, A*B)
  const col = (j) => add(add(mul(A[0], Bm[j][0]), mul(A[1], Bm[j][1])), mul(A[2], Bm[j][2]));
  return [col(0), col(1), col(2)];
}
function frame(origin, axes) {
  const f = (x, y, z) => add(origin, add(add(mul(axes[0], x), mul(axes[1], y)), mul(axes[2], z)));
  f.axes = axes;
  f.origin = origin;
  f.inv = (p) => { const d = sub(p, origin); return [dot(d, axes[0]), dot(d, axes[1]), dot(d, axes[2])]; };
  f.dir = (x, y, z) => add(add(mul(axes[0], x), mul(axes[1], y)), mul(axes[2], z));
  return f;
}
// y축이 주어진 방향을 향하는 틀 (z는 hint 쪽)
function axesFromY(y, hint) {
  const ey = norm(y);
  let ez = sub(hint, mul(ey, dot(hint, ey)));
  if (len(ez) < 1e-5) ez = cross(ey, [1, 0, 0]);
  ez = norm(ez);
  const ex = cross(ey, ez);
  return [ex, ey, ez];
}
const I3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

// ---------- 조각 재료 ----------
const prims = [];
function ell(c, r, o) {
  o = o || {};
  prims.push({ t: 0, c, r, ax: o.axes || I3, bone: o.bone, mat: o.mat || 0, k: o.k == null ? 0.025 : o.k, sub: !!o.sub,
    bc: c, br: Math.max(r[0], r[1], r[2]) });
}
function cone(a, b, ra, rb, o) {
  o = o || {};
  const ab = sub(b, a);
  prims.push({ t: 1, a, ab, ab2: dot(ab, ab) || 1e-9, ra, rb, bone: o.bone, mat: o.mat || 0, k: o.k == null ? 0.025 : o.k, sub: !!o.sub,
    bc: lerp(a, b, 0.5), br: len(ab) / 2 + Math.max(ra, rb) });
}
const sph = (c, r, o) => ell(c, [r, r, r], o);

function primDist(p, q) {
  if (p.t === 0) {
    const d = [q[0] - p.c[0], q[1] - p.c[1], q[2] - p.c[2]];
    const x = dot(d, p.ax[0]) / p.r[0], y = dot(d, p.ax[1]) / p.r[1], z = dot(d, p.ax[2]) / p.r[2];
    const k0 = Math.hypot(x, y, z);
    if (k0 < 1e-6) return -Math.min(p.r[0], p.r[1], p.r[2]);
    const k1 = Math.hypot(x / p.r[0], y / p.r[1], z / p.r[2]);
    return (k0 * (k0 - 1)) / k1;
  }
  const d = [q[0] - p.a[0], q[1] - p.a[1], q[2] - p.a[2]];
  const t = clamp(dot(d, p.ab) / p.ab2, 0, 1);
  return Math.hypot(d[0] - p.ab[0] * t, d[1] - p.ab[1] * t, d[2] - p.ab[2] * t) - (p.ra + (p.rb - p.ra) * t);
}
const FAR = 0.09;
// 거리장. info 를 주면 가장 가까운 재료와 뼈 가중치도 구한다.
function field(q, info) {
  let d = FAR;
  let best = 1e9, bmat = 0;
  if (info) info.w.fill(0);
  for (let i = 0; i < prims.length; i++) {
    const p = prims[i];
    const bd = Math.hypot(q[0] - p.bc[0], q[1] - p.bc[1], q[2] - p.bc[2]) - p.br;
    if (bd > FAR) continue;
    const di = primDist(p, q);
    if (p.sub) {
      const k = p.k || 1e-4, a = d, b = -di;
      const h = Math.max(k - Math.abs(a - b), 0) / k;
      d = Math.max(a, b) + (h * h * k) / 4;
      continue;
    }
    const k = p.k || 1e-4;
    const h = Math.max(k - Math.abs(d - di), 0) / k;
    d = Math.min(d, di) - (h * h * k) / 4;
    if (info) {
      if (di < best) { best = di; bmat = p.mat; }
      info.w[p.bone] += Math.exp(-Math.max(di, -0.03) / 0.022);
    }
  }
  if (info) info.mat = bmat;
  return d;
}

// ---------- 몸 ----------
const LEAN = 0.07, YAW = -0.25;
const torsoAxes = matMul(rotY(YAW), rotX(LEAN));
const PIV = V(0, 1.0, 0);
const TS = frame(PIV, torsoAxes);
const T = (x, y, z) => TS(x, y - 1.0, z); // 몸통 틀: y는 바닥에서 잰 높이로 적는다
const WORLD = frame(V(0, 0, 0), I3);
const HEAD_TILT = 0.13;
const HC = V(0, 1.6, 0.04);
const HD = frame(HC, rotX(HEAD_TILT)); // 머리 틀: 원점이 머리 중심

function buildBody() {
  const hips = { bone: B.hips }, sp = { bone: B.spine };
  // 골반과 엉덩이
  ell(V(0, 0.97, 0), V(0.15, 0.1, 0.1), hips);
  for (const s of [1, -1]) ell(V(s * 0.075, 0.94, -0.062), V(0.085, 0.09, 0.075), hips);

  // 다리 (왼발이 앞)
  const legs = [
    { hip: V(0.1, 0.92, 0), knee: V(0.15, 0.5, 0.17), ankle: V(0.16, 0.085, 0.1), yaw: 0.15 },
    { hip: V(-0.1, 0.92, 0), knee: V(-0.17, 0.5, -0.02), ankle: V(-0.2, 0.085, -0.2), yaw: -0.6 },
  ];
  for (const L of legs) {
    const fwd = V(Math.sin(L.yaw), 0, Math.cos(L.yaw));
    const tAx = axesFromY(sub(L.hip, L.knee), fwd);
    cone(L.hip, L.knee, 0.084, 0.052, hips);
    ell(add(lerp(L.hip, L.knee, 0.42), mul(tAx[2], 0.022)), V(0.06, 0.17, 0.058), { ...hips, axes: tAx, k: 0.03 }); // 대퇴사두
    ell(add(lerp(L.hip, L.knee, 0.8), add(mul(tAx[2], 0.02), mul(tAx[0], -0.02 * Math.sign(L.hip[0])))), V(0.03, 0.05, 0.03), { ...hips, axes: tAx, k: 0.02 }); // 무릎 위 안쪽 근육
    ell(add(lerp(L.hip, L.knee, 0.45), mul(tAx[2], -0.03)), V(0.055, 0.16, 0.05), { ...hips, axes: tAx, k: 0.03 }); // 햄스트링
    sph(add(L.knee, mul(tAx[2], 0.012)), 0.05, { ...hips, k: 0.02 });
    const sAx = axesFromY(sub(L.knee, L.ankle), fwd);
    cone(L.knee, L.ankle, 0.046, 0.033, hips);
    ell(add(lerp(L.knee, L.ankle, 0.3), mul(sAx[2], -0.024)), V(0.045, 0.11, 0.048), { ...hips, axes: sAx, k: 0.025 }); // 종아리
    ell(add(lerp(L.knee, L.ankle, 0.45), mul(sAx[2], 0.012)), V(0.022, 0.15, 0.02), { ...hips, axes: sAx, k: 0.015 }); // 정강이뼈
    sph(L.ankle, 0.036, { ...hips, k: 0.02 });
    for (const s of [1, -1]) sph(add(L.ankle, add(mul(cross([0, 1, 0], fwd), s * 0.03), V(0, 0.005, 0))), 0.016, { ...hips, k: 0.012 }); // 복사뼈
    const heel = add(L.ankle, add(mul(fwd, -0.04), V(0, -0.047, 0)));
    const ball = add(L.ankle, add(mul(fwd, 0.13), V(0, -0.055, 0)));
    cone(heel, ball, 0.037, 0.03, { ...hips, k: 0.03 });
    const fAx = axesFromY(fwd, [0, 1, 0]);
    ell(add(L.ankle, add(mul(fwd, 0.06), V(0, -0.035, 0))), V(0.04, 0.085, 0.032), { ...hips, axes: fAx, k: 0.03 }); // 발등
    ell(add(L.ankle, add(mul(fwd, 0.165), V(0, -0.064, 0))), V(0.046, 0.04, 0.019), { ...hips, axes: fAx, k: 0.02 }); // 발가락
    // 반바지 가랑이
    cone(add(L.hip, V(0, -0.02, 0)), lerp(L.hip, L.knee, 0.5), 0.1, 0.099, { ...hips, mat: MAT.cloth, k: 0.03 });
  }
  // 반바지 몸통
  ell(V(0, 0.955, -0.006), V(0.17, 0.112, 0.12), { ...hips, mat: MAT.cloth, k: 0.03 });

  // 몸통
  ell(T(0, 1.1, 0.0), V(0.13, 0.12, 0.09), { ...sp, axes: torsoAxes, k: 0.04 }); // 배
  ell(T(0, 1.27, -0.005), V(0.158, 0.15, 0.11), { ...sp, axes: torsoAxes, k: 0.04 }); // 갈비
  ell(T(0, 1.39, -0.012), V(0.182, 0.085, 0.098), { ...sp, axes: torsoAxes, k: 0.04 }); // 어깨선
  ell(T(0, 1.35, -0.07), V(0.155, 0.11, 0.055), { ...sp, axes: torsoAxes, k: 0.04 }); // 등
  for (const s of [1, -1]) {
    ell(T(s * 0.083, 1.352, 0.068), V(0.088, 0.062, 0.046), { ...sp, axes: torsoAxes, k: 0.018 }); // 가슴
    ell(T(s * 0.118, 1.13, 0.02), V(0.034, 0.09, 0.064), { ...sp, axes: torsoAxes, k: 0.03 }); // 옆구리
    ell(T(s * 0.153, 1.27, -0.045), V(0.045, 0.13, 0.07), { ...sp, axes: torsoAxes, k: 0.03 }); // 광배
    for (const y of [1.228, 1.158, 1.09]) ell(T(s * 0.037, y, 0.079 - (1.228 - y) * 0.03), V(0.033, 0.03, 0.02), { ...sp, axes: torsoAxes, k: 0.01 }); // 복근
    for (let i = 0; i < 3; i++) ell(T(s * (0.125 - i * 0.004), 1.25 - i * 0.045, 0.062 - i * 0.004), V(0.022, 0.016, 0.02), { ...sp, axes: torsoAxes, k: 0.012 }); // 톱니근
    cone(T(s * 0.035, 1.49, -0.03), T(s * 0.165, 1.452, -0.02), 0.042, 0.03, { ...sp, k: 0.03 }); // 승모근
    cone(T(s * 0.022, 1.452, 0.058), T(s * 0.165, 1.466, 0.018), 0.011, 0.011, { ...sp, k: 0.014 }); // 쇄골
  }
  ell(T(0, 1.035, 0.062), V(0.06, 0.05, 0.03), { ...sp, axes: torsoAxes, k: 0.02 }); // 아랫배
  sph(T(0, 1.075, 0.097), 0.007, { ...sp, sub: true, k: 0.006 }); // 배꼽
  cone(T(0, 1.44, -0.012), T(0, 1.51, 0.0), 0.06, 0.056, { ...sp, k: 0.03 }); // 목 아래

  // 팔 (가드 자세)
  const arms = [
    { s: 1, ua: B.armL, fa: B.foreL, sh: T(0.2, 1.43, 0), el: T(0.24, 1.19, 0.14), wr: T(0.14, 1.44, 0.27) },
    { s: -1, ua: B.armR, fa: B.foreR, sh: T(-0.2, 1.43, 0), el: T(-0.225, 1.2, 0.09), wr: T(-0.12, 1.47, 0.16) },
  ];
  for (const A of arms) {
    BONES[A.ua].pos = A.sh;
    BONES[A.fa].pos = A.el;
    const ua = { bone: A.ua }, fa = { bone: A.fa };
    const along = norm(sub(A.el, A.sh));
    const fdir = norm(sub(A.wr, A.el));
    const bend = norm(sub(fdir, mul(along, dot(fdir, along)))); // 팔이 접히는 안쪽
    const uAx = axesFromY(along, bend);
    ell(add(A.sh, mul(along, 0.01)), V(0.07, 0.078, 0.072), { ...ua, axes: uAx, k: 0.035 }); // 어깨
    cone(A.sh, A.el, 0.05, 0.04, ua);
    ell(add(lerp(A.sh, A.el, 0.52), mul(bend, 0.02)), V(0.04, 0.085, 0.04), { ...ua, axes: uAx, k: 0.02 }); // 이두
    ell(add(lerp(A.sh, A.el, 0.45), mul(bend, -0.022)), V(0.04, 0.1, 0.038), { ...ua, axes: uAx, k: 0.02 }); // 삼두
    sph(A.el, 0.04, { ...fa, k: 0.02 });
    const fAx = axesFromY(fdir, mul(along, -1));
    cone(A.el, A.wr, 0.042, 0.03, fa);
    ell(lerp(A.el, A.wr, 0.3), V(0.046, 0.09, 0.043), { ...fa, axes: fAx, k: 0.02 }); // 아래팔 근육
    // 손과 글러브
    cone(add(A.wr, mul(fdir, -0.03)), add(A.wr, mul(fdir, 0.015)), 0.037, 0.039, { ...fa, mat: MAT.cuff, k: 0.008 });
    const fc = add(A.wr, mul(fdir, 0.07));
    const inw = norm(sub(HC, fc)); // 손바닥은 자기 얼굴 쪽을 본다
    ell(fc, V(0.048, 0.052, 0.046), { ...fa, axes: fAx, mat: MAT.glove, k: 0.012 });
    ell(add(fc, add(mul(fdir, 0.022), mul(inw, -0.01))), V(0.052, 0.034, 0.048), { ...fa, axes: fAx, mat: MAT.glove, k: 0.012 }); // 너클 패드
    ell(add(fc, add(mul(inw, 0.034), mul(fdir, 0.012))), V(0.03, 0.03, 0.02), { ...fa, axes: axesFromY(fdir, inw), k: 0.008 }); // 말아 쥔 손가락
    ell(add(fc, add(mul(inw, 0.03), mul(fdir, -0.02))), V(0.016, 0.03, 0.016), { ...fa, axes: axesFromY(fdir, inw), k: 0.008 }); // 엄지
  }
}

function buildHead() {
  const hd = { bone: B.head, axes: HD.axes };
  const H = HD;
  cone(H(0, -0.115, -0.022), H(0, -0.03, -0.015), 0.054, 0.056, { bone: B.head, k: 0.03 }); // 목 위
  ell(H(0, 0.03, -0.012), V(0.076, 0.08, 0.096), { ...hd, k: 0.03 }); // 머리통
  ell(H(0, -0.03, 0.022), V(0.06, 0.078, 0.066), { ...hd, k: 0.03 }); // 얼굴
  ell(H(0, -0.076, 0.02), V(0.045, 0.034, 0.054), { ...hd, k: 0.025 }); // 턱
  ell(H(0, -0.098, 0.05), V(0.027, 0.021, 0.023), { ...hd, k: 0.02 }); // 턱끝
  ell(H(0, 0.028, 0.082), V(0.014, 0.012, 0.01), { ...hd, k: 0.012 }); // 미간
  ell(H(0, -0.047, 0.08), V(0.026, 0.014, 0.014), { ...hd, k: 0.014 }); // 인중
  for (const s of [1, -1]) {
    ell(H(s * 0.044, -0.058, -0.004), V(0.02, 0.028, 0.026), { ...hd, k: 0.02 }); // 턱 모서리
    ell(H(s * 0.05, -0.008, 0.05), V(0.022, 0.018, 0.024), { ...hd, k: 0.016 }); // 광대
    ell(H(s * 0.031, 0.031, 0.072), V(0.028, 0.009, 0.012), { ...hd, k: 0.02 }); // 눈썹뼈
    ell(H(s * 0.031, 0.012, 0.092), V(0.0148, 0.0066, 0.013), { ...hd, sub: true, k: 0.004 }); // 눈구멍
    ell(H(s * 0.031, 0.0215, 0.079), V(0.017, 0.005, 0.011), { ...hd, k: 0.012 }); // 윗눈꺼풀
    ell(H(s * 0.031, 0.001, 0.074), V(0.015, 0.005, 0.009), { ...hd, k: 0.018 }); // 아랫눈꺼풀
    ell(H(s * 0.012, -0.03, 0.094), V(0.0075, 0.007, 0.009), { ...hd, k: 0.008 }); // 콧방울
    ell(H(s * 0.078, 0.0, -0.014), V(0.008, 0.028, 0.017), { ...hd, k: 0.008 }); // 귀
  }
  cone(H(0, 0.02, 0.084), H(0, -0.02, 0.102), 0.0075, 0.0095, { bone: B.head, k: 0.012 }); // 콧대
  sph(H(0, -0.025, 0.104), 0.0105, { bone: B.head, k: 0.008 }); // 코끝
  ell(H(0, -0.0555, 0.0865), V(0.025, 0.0045, 0.008), { ...hd, mat: MAT.lip, k: 0.004 }); // 윗입술
  ell(H(0, -0.0665, 0.0855), V(0.022, 0.0058, 0.0088), { ...hd, mat: MAT.lip, k: 0.004 }); // 아랫입술
  ell(H(0, -0.0608, 0.096), V(0.027, 0.002, 0.01), { ...hd, sub: true, k: 0.002 }); // 입 다문 선
}
const EYES = [1, -1].map((s) => ({ pos: HD(s * 0.031, 0.012, 0.0795), r: 0.0125 }));



// ---------- 그물망 뽑기 (surface nets) ----------
function mesh(min, max, h, mask) {
  const nx = Math.ceil((max[0] - min[0]) / h) + 1, ny = Math.ceil((max[1] - min[1]) / h) + 1, nz = Math.ceil((max[2] - min[2]) / h) + 1;
  const val = new Float32Array(nx * ny * nz);
  const q = [0, 0, 0];
  for (let k = 0, n = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, n++) {
    q[0] = min[0] + i * h; q[1] = min[1] + j * h; q[2] = min[2] + k * h;
    val[n] = mask && mask(q) ? FAR : field(q);
  }
  const id = (i, j, k) => i + nx * (j + ny * k);
  const cell = new Int32Array(nx * ny * nz).fill(-1);
  const pos = [];
  const C = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const v = C.map((c) => val[id(i + c[0], j + c[1], k + c[2])]);
    let neg = 0;
    for (const x of v) if (x < 0) neg++;
    if (neg === 0 || neg === 8) continue;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (const [a, b] of E) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]);
      sx += C[a][0] + (C[b][0] - C[a][0]) * t; sy += C[a][1] + (C[b][1] - C[a][1]) * t; sz += C[a][2] + (C[b][2] - C[a][2]) * t;
      cnt++;
    }
    cell[id(i, j, k)] = pos.length / 3;
    pos.push(min[0] + (i + sx / cnt) * h, min[1] + (j + sy / cnt) * h, min[2] + (k + sz / cnt) * h);
  }
  const idx = [];
  const quad = (a, b, c, d) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = val[id(i, j, k)] < 0;
    if (s !== (val[id(i + 1, j, k)] < 0)) quad(cell[id(i, j - 1, k - 1)], cell[id(i, j, k - 1)], cell[id(i, j, k)], cell[id(i, j - 1, k)]);
    if (s !== (val[id(i, j + 1, k)] < 0)) quad(cell[id(i - 1, j, k - 1)], cell[id(i, j, k - 1)], cell[id(i, j, k)], cell[id(i - 1, j, k)]);
    if (s !== (val[id(i, j, k + 1)] < 0)) quad(cell[id(i - 1, j - 1, k)], cell[id(i, j - 1, k)], cell[id(i, j, k)], cell[id(i - 1, j, k)]);
  }
  return { pos, idx, h };
}

function grad(p, e) {
  const q = [p[0], p[1], p[2]];
  const g = [0, 0, 0];
  for (let a = 0; a < 3; a++) {
    q[a] = p[a] + e; const f1 = field(q);
    q[a] = p[a] - e; const f0 = field(q);
    q[a] = p[a];
    g[a] = (f1 - f0) / (2 * e);
  }
  return g;
}

// 작은 잡음 (피부 얼룩)
function hash(x, y, z) { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); }
function noise(p, f) {
  const x = p[0] * f, y = p[1] * f, z = p[2] * f;
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const u = x - i, v = y - j, w = z - k;
  const s = (t) => t * t * (3 - 2 * t);
  let r = 0;
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++)
    r += hash(i + a, j + b, k + c) * (a ? s(u) : 1 - s(u)) * (b ? s(v) : 1 - s(v)) * (c ? s(w) : 1 - s(w));
  return r;
}
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const SKIN = [188, 132, 100], RED = [176, 96, 80], HAIR = [34, 28, 25], LIP = [150, 88, 80];
const near = (p, c, r) => 1 - sstep(r * 0.5, r, len(sub(p, c)));

let MODE = 'opp'; // 'me' 는 1인칭용 내 팔다리 (빨간 글러브)
function paint(p, mat, n) {
  if (MODE === 'me') {
    if (mat === MAT.cloth) return [15, 16, 20];
    if (mat === MAT.glove) return [176, 30, 24];
    if (mat === MAT.cuff) return [14, 15, 19];
    let c = mix(SKIN, [200, 146, 114], 0.5 * noise(p, 9));
    c = mix(c, RED, 0.12 * noise(p, 60));
    if (mat === MAT.lip) c = mix(c, [226, 190, 170], 0.8); // 손톱
    return c;
  }
  if (mat === MAT.cloth) {
    if (p[1] > 1.022) return [30, 78, 190]; // 허리 밴드
    if (p[1] < 0.725) return [30, 78, 190]; // 밑단
    return [15, 16, 20];
  }
  if (mat === MAT.glove) return [26, 66, 176];
  if (mat === MAT.cuff) return [14, 15, 19];
  let c = SKIN;
  const tl = TS.inv(p); tl[1] += 1.0;
  const hl = HD.inv(p);
  const inHead = p[1] > 1.5;
  // 햇볕에 덜 탄 곳과 붉은 기
  c = mix(c, [200, 146, 114], 0.5 * noise(p, 9));
  c = mix(c, RED, 0.1 * noise(p, 40) * sstep(1.53, 1.56, p[1]));
  if (!inHead) {
    for (const s of [1, -1]) {
      c = mix(c, [128, 76, 62], near(tl, [s * 0.09, 1.345, 0.11], 0.012) * (tl[2] > 0.05 ? 0.9 : 0)); // 젖꼭지
    }
    if (mat === MAT.skin && p[1] < 0.6 && p[1] > 0.42) c = mix(c, RED, 0.18 * (n[2] > 0 ? 1 : 0.3)); // 무릎
    if (p[1] < 0.03) c = mix(c, [120, 84, 66], 0.5); // 발바닥
  } else {
    if (mat === MAT.lip) c = mix(c, LIP, 0.42);
    // 볼, 코, 귀의 붉은 기
    for (const s of [1, -1]) {
      c = mix(c, RED, 0.3 * near(hl, [s * 0.048, -0.02, 0.06], 0.03));
      c = mix(c, RED, 0.35 * near(hl, [s * 0.082, 0, -0.012], 0.03));
    }
    c = mix(c, RED, 0.25 * near(hl, [0, -0.024, 0.104], 0.02));
    // 눈가의 어두운 기
    // 짧게 민 머리
    const z = hl[2];
    let line = z > 0.05 ? 0.07 : z > -0.04 ? 0.03 + ((z + 0.04) / 0.09) * 0.04 : -0.05 + ((z + 0.09) / 0.05) * 0.08;
    line = Math.max(line, -0.055);
    line += (noise(hl, 260) - 0.5) * 0.008;
    const hair = sstep(line - 0.004, line + 0.006, hl[1]) * (Math.abs(hl[0]) > 0.072 && Math.abs(hl[1]) < 0.035 && z > -0.035 && z < 0.012 ? 0 : 1);
    c = mix(c, HAIR, hair * (0.78 + 0.2 * noise(hl, 500)));
    // 수염 자국
    const beard = sstep(-0.022, -0.05, hl[1]) * sstep(-0.035, -0.01, z) * (1 - near(hl, [0, -0.061, 0.095], 0.022) * 0.9) * (hl[1] > -0.125 ? 1 : 0);
    const stache = near([hl[0] * 0.55, hl[1], hl[2]], [0, -0.045, 0.092], 0.016);
    c = mix(c, HAIR, Math.min(1, beard * 0.26 + stache * 0.12) * (0.7 + 0.5 * noise(hl, 700)));
    // 눈썹
    for (const s of [1, -1]) {
      const x = hl[0] * s;
      if (x > 0.01 && x < 0.056 && z > 0.05) {
        const yb = 0.034 + 0.004 * Math.sin((x - 0.01) / 0.046 * Math.PI) - (x > 0.045 ? (x - 0.045) * 0.4 : 0);
        const w = 0.0034 * (x < 0.04 ? 1 : 1 - (x - 0.04) / 0.02);
        c = mix(c, HAIR, 0.85 * (1 - sstep(w * 0.6, w * 1.4, Math.abs(hl[1] - yb))));
      }
    }
  }
  return c;
}

function finish(m, name, e) {
  const nv = m.pos.length / 3;
  const P = new Float32Array(m.pos), N = new Float32Array(nv * 3), Cc = new Uint8Array(nv * 3), BI = new Uint8Array(nv * 2), BW = new Uint8Array(nv), M = new Uint8Array(nv);
  const info = { w: new Float64Array(BONES.length), mat: 0 };
  for (let i = 0; i < nv; i++) {
    let p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    let g;
    for (let it = 0; it < 3; it++) { // 표면에 딱 붙인다
      g = grad(p, e);
      const g2 = dot(g, g) || 1e-9;
      const step = clamp(field(p), -m.h * 0.5, m.h * 0.5);
      p = sub(p, mul(g, step / g2));
    }
    if (len(sub(p, [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]])) > m.h * 1.5) p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]; // 엉뚱한 곳으로 튄 점은 되돌린다
    const n = norm(grad(p, e));
    field(p, info);
    // 주름진 곳을 어둡게 (구워 넣은 그늘)
    let ao = 0;
    for (const d of [0.012, 0.03, 0.06]) ao += clamp(field(add(p, mul(n, d))) / d, 0, 1) / 3;
    const shade = 0.6 + 0.4 * Math.pow(ao, 1.2);
    const c = paint(p, info.mat, n);
    P[i * 3] = p[0]; P[i * 3 + 1] = p[1]; P[i * 3 + 2] = p[2];
    N[i * 3] = n[0]; N[i * 3 + 1] = n[1]; N[i * 3 + 2] = n[2];
    for (let a = 0; a < 3; a++) Cc[i * 3 + a] = clamp(Math.round(c[a] * shade), 0, 255);
    // 가장 센 뼈 둘
    let b0 = 0, b1 = 0, w0 = -1, w1 = -1;
    for (let b = 0; b < BONES.length; b++) { const w = info.w[b]; if (w > w0) { b1 = b0; w1 = w0; b0 = b; w0 = w; } else if (w > w1) { b1 = b; w1 = w; } }
    if (w1 <= 0) { b1 = b0; w1 = 0; }
    BI[i * 2] = b0; BI[i * 2 + 1] = b1;
    BW[i] = Math.round((w0 / (w0 + w1)) * 255);
    M[i] = info.mat === MAT.lip ? MAT.skin : info.mat === MAT.cuff ? MAT.glove : info.mat;
  }
  // 면 방향을 바깥으로 맞추고 재질별로 묶는다
  const tris = [[], [], []];
  for (let t = 0; t < m.idx.length; t += 3) {
    let a = m.idx[t], b = m.idx[t + 1], c = m.idx[t + 2];
    const pa = [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]], pb = [P[b * 3], P[b * 3 + 1], P[b * 3 + 2]], pc = [P[c * 3], P[c * 3 + 1], P[c * 3 + 2]];
    const fn = cross(sub(pb, pa), sub(pc, pa));
    if (dot(fn, [N[a * 3] + N[b * 3] + N[c * 3], N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1], N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2]]) < 0) { const x = b; b = c; c = x; }
    const mt = M[a] === M[b] || M[a] === M[c] ? M[a] : M[b];
    tris[mt].push(a, b, c);
  }
  const groups = [];
  const all = [];
  tris.forEach((t, mt) => { if (t.length) { groups.push({ start: all.length, count: t.length, mat: mt }); for (const x of t) all.push(x); } });
  // 압축: 위치는 16비트로
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let i = 0; i < nv; i++) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], P[i * 3 + a]); mx[a] = Math.max(mx[a], P[i * 3 + a]); }
  const P16 = new Uint16Array(nv * 3), N8 = new Int8Array(nv * 3);
  for (let i = 0; i < nv; i++) for (let a = 0; a < 3; a++) {
    P16[i * 3 + a] = Math.round(((P[i * 3 + a] - mn[a]) / (mx[a] - mn[a])) * 65535);
    N8[i * 3 + a] = Math.round(N[i * 3 + a] * 127);
  }
  const big = nv > 65535;
  const I = big ? new Uint32Array(all) : new Uint16Array(all);
  const b64 = (ta) => Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength).toString('base64');
  console.log(name, 'verts', nv, 'tris', all.length / 3);
  return { name, min: mn.map((x) => +x.toFixed(5)), max: mx.map((x) => +x.toFixed(5)), big, groups, pos: b64(P16), nrm: b64(N8), col: b64(Cc), bi: b64(BI), bw: b64(BW), idx: b64(I) };
}

// ---------- 1인칭용 내 팔다리: 마디마다 따로 조각한다 (y축이 마디 방향, 원점이 시작 관절) ----------
const LIMB_LEN = { upperarm: 0.3, forearm: 0.26, thigh: 0.42, shin: 0.4 };
const LIMBS = {
  upperarm() {
    const L = LIMB_LEN.upperarm, o = { bone: 0 };
    ell(V(0, 0.02, 0), V(0.062, 0.075, 0.065), { ...o, k: 0.035 });
    cone(V(0, 0, 0), V(0, L, 0), 0.048, 0.038, o);
    ell(V(0, 0.16, 0.02), V(0.038, 0.085, 0.04), { ...o, k: 0.02 });
    ell(V(0, 0.14, -0.022), V(0.04, 0.1, 0.038), { ...o, k: 0.02 });
    sph(V(0, L, 0), 0.038, { ...o, k: 0.02 });
  },
  forearm() {
    const L = LIMB_LEN.forearm, o = { bone: 0 };
    sph(V(0, 0, 0), 0.04, { ...o, k: 0.02 });
    cone(V(0, 0, 0), V(0, L, 0), 0.041, 0.028, o);
    ell(V(0.008, 0.08, 0.006), V(0.043, 0.09, 0.039), { ...o, k: 0.02 });
    ell(V(-0.006, 0.09, -0.012), V(0.035, 0.085, 0.033), { ...o, k: 0.02 });
    for (const s of [1, -1]) sph(V(s * 0.022, L - 0.052, 0.004), 0.011, { ...o, k: 0.012 });
    cone(V(0, L - 0.042, 0), V(0, L + 0.004, 0), 0.034, 0.037, { ...o, mat: MAT.cuff, k: 0.006 });
  },
  fist() { // 원점이 손목, y가 주먹 방향, z가 손등 쪽, +x가 엄지 쪽 (오른손 기준, 왼손은 뒤집어 쓴다)
    const o = { bone: 0 };
    ell(V(0, 0.045, 0.004), V(0.042, 0.046, 0.026), { ...o, mat: MAT.glove, k: 0.01 }); // 손등 패드
    ell(V(0, 0.088, 0.004), V(0.047, 0.026, 0.03), { ...o, mat: MAT.glove, k: 0.01 }); // 너클 패드
    ell(V(0, 0.05, -0.012), V(0.04, 0.045, 0.02), { ...o, k: 0.012 }); // 손바닥
    for (let i = 0; i < 4; i++) {
      const x = -0.031 + i * 0.0205, r = i === 3 ? 0.0092 : 0.0102;
      cone(V(x, 0.092, -0.004), V(x, 0.1, -0.03), r, r, { ...o, k: 0.004 }); // 첫 마디
      cone(V(x, 0.1, -0.034), V(x, 0.068, -0.043), r * 0.95, r * 0.92, { ...o, k: 0.004 }); // 둘째 마디
      cone(V(x, 0.064, -0.041), V(x, 0.06, -0.028), r * 0.9, r * 0.88, { ...o, k: 0.004 }); // 끝 마디
    }
    cone(V(0.04, 0.03, -0.012), V(0.046, 0.066, -0.03), 0.014, 0.012, { ...o, k: 0.008 }); // 엄지
    cone(V(0.046, 0.068, -0.032), V(0.022, 0.082, -0.048), 0.0115, 0.0105, { ...o, k: 0.005 });
    ell(V(0.02, 0.083, -0.056), V(0.007, 0.008, 0.003), { ...o, mat: MAT.lip, k: 0.002, axes: axesFromY(V(-1, 0.4, 0), V(0, 0, -1)) }); // 엄지 손톱
  },
  thigh() {
    const L = LIMB_LEN.thigh, o = { bone: 0 };
    cone(V(0, 0, 0), V(0, L, 0), 0.084, 0.052, o);
    ell(V(0, 0.18, 0.022), V(0.06, 0.17, 0.058), { ...o, k: 0.03 });
    ell(V(0, 0.19, -0.03), V(0.055, 0.16, 0.05), { ...o, k: 0.03 });
    sph(V(0, L, 0.012), 0.05, { ...o, k: 0.02 });
    cone(V(0, -0.02, 0), V(0, L * 0.5, 0), 0.1, 0.099, { ...o, mat: MAT.cloth, k: 0.03 });
  },
  shin() {
    const L = LIMB_LEN.shin, o = { bone: 0 };
    sph(V(0, 0, 0.012), 0.05, { ...o, k: 0.02 });
    cone(V(0, 0, 0), V(0, L, 0), 0.046, 0.033, o);
    ell(V(0, 0.12, -0.024), V(0.045, 0.11, 0.048), { ...o, k: 0.025 });
    ell(V(0, 0.18, 0.012), V(0.022, 0.15, 0.02), { ...o, k: 0.015 });
    sph(V(0, L, 0), 0.036, { ...o, k: 0.02 });
  },
  foot() { // 원점이 발목, y가 발끝 쪽, z가 위
    const o = { bone: 0 };
    sph(V(0, 0, 0), 0.036, { ...o, k: 0.02 });
    for (const s of [1, -1]) sph(V(s * 0.03, 0, 0.005), 0.016, { ...o, k: 0.012 });
    cone(V(0, -0.04, -0.047), V(0, 0.13, -0.055), 0.037, 0.03, { ...o, k: 0.03 });
    ell(V(0, 0.06, -0.035), V(0.04, 0.085, 0.032), { ...o, k: 0.03 });
    for (let i = 0; i < 5; i++) { // 발가락
      const x = 0.034 - i * 0.017, r = i === 0 ? 0.0125 : 0.0095 - i * 0.0006;
      cone(V(x, 0.15 - i * 0.006, -0.066), V(x, 0.185 - i * 0.011, -0.07), r, r * 0.9, { ...o, k: 0.006 });
    }
  },
};

buildBody();
buildHead();
const CUT = 1.5, HX = 0.1, HZ0 = -0.115, HZ1 = 0.17;
const t0 = Date.now();
const hb = +(process.argv[2] || 0.008), hh = +(process.argv[3] || 0.003);
let body;
const OLD = process.argv[4] ? eval(fs.readFileSync(path.join(__dirname, '..', 'fighter-data.js'), 'utf8').replace('window.FIGHTER_DATA =', '(').replace(/;\s*$/, ')')) : null;
if (OLD) body = OLD.parts[0]; else if (false) body = eval(fs.readFileSync(path.join(__dirname, '..', 'fighter-data.js'), 'utf8').replace('window.FIGHTER_DATA =', '(') .replace(/;\s*$/, ')')).parts[0];
else body = finish(mesh(V(-0.42, -0.02, -0.4), V(0.42, 1.74, 0.48), hb, (q) => q[1] > CUT + hb && Math.abs(q[0]) < HX && q[2] > HZ0 && q[2] < HZ1), 'body', 0.002);
const head = process.argv[4] === 'limbs' ? OLD.parts[1] : finish(mesh(V(-HX, CUT - hh, HZ0), V(HX, 1.74, HZ1), hh), 'head', 0.002);
MODE = 'me';
const limbs = {};
for (const name of Object.keys(LIMBS)) {
  prims.length = 0;
  LIMBS[name]();
  const hs = { fist: 0.0026, foot: 0.004, thigh: 0.007 }[name] || 0.0055;
  const part = finish(mesh(V(-0.14, -0.13, -0.14), V(0.14, 0.5, 0.14), hs), name, 0.0012);
  part.len = LIMB_LEN[name] || 0;
  delete part.bi; delete part.bw;
  limbs[name] = part;
}
const out = {
  bones: BONES.map((b) => ({ name: b.name, parent: b.parent, pos: b.pos.map((x) => +x.toFixed(4)) })),
  eyes: EYES.map((e) => ({ pos: e.pos.map((x) => +x.toFixed(4)), r: e.r })),
  headTilt: HEAD_TILT,
  parts: [body, head],
  limbs,
};
const file = path.join(__dirname, '..', 'fighter-data.js');
fs.writeFileSync(file, '// tools/sculpt.js 가 만든 파일. 직접 고치지 말 것.\nwindow.FIGHTER_DATA = ' + JSON.stringify(out) + ';\n');
console.log('wrote', file, (fs.statSync(file).size / 1024).toFixed(0) + ' KB', ((Date.now() - t0) / 1000).toFixed(1) + ' s');
