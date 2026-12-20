// 동작 판정기: MediaPipe 포즈 관절 좌표를 받아 타격·가드·회피 동작을 찾아낸다.
// 타격과 가드 종류는 가상 동작 수십만 개로 학습한 작은 신경망(model.js)이 판정하고,
// 숙이기·옆으로 피하기는 머리 위치 규칙으로 판정한다.
// 브라우저에서는 window.MoveDetector, Node(학습·시험)에서는 module.exports로 쓴다.
(function (root) {
  'use strict';

  // MediaPipe Pose 관절 번호 (사람 기준 왼쪽/오른쪽)
  const P = { nose: 0, lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16, lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnkle: 27, rAnkle: 28 };
  const MIRROR = { 0: 0, 11: 12, 12: 11, 13: 14, 14: 13, 15: 16, 16: 15, 23: 24, 24: 23, 25: 26, 26: 25, 27: 28, 28: 27 };

  const ARM_T = ['straight', 'hook', 'uppercut', 'overhand', 'body_straight', 'body_hook', 'elbow'];
  const LEG_T = ['front_kick', 'low_kick', 'middle_kick', 'high_kick', 'side_kick', 'knee'];
  const CLASSES = ['none'];
  for (const side of ['left', 'right']) {
    for (const t of ARM_T) CLASSES.push(t + '/' + side);
    for (const t of LEG_T) CLASSES.push(t + '/' + side);
  }
  const GUARDS = ['none', 'high', 'philly', 'long', 'cross'];
  // 팔다리별로 묶은 클래스 번호
  const LIMBS = {};
  CLASSES.forEach((c, i) => {
    if (!i) return;
    const [t, side] = c.split('/');
    const key = side + (ARM_T.includes(t) ? 'Arm' : 'Leg');
    (LIMBS[key] = LIMBS[key] || []).push(i);
  });

  const F = 55; // 한 프레임의 특징 수
  const K = 6, STEP = 70; // 타격 판정: 70ms 간격 6장 (최근 0.35초)
  const GK = 2, GSTEP = 150; // 가드 판정: 지금과 0.15초 전

  const DEFAULTS = {
    minVis: 0.5,
    thr: 0.5, // 이 확률을 넘는 프레임이 need 번 이어지면 타격으로 인정
    thrHi: 0.92, // 이만큼 확실하면 한 프레임만으로 인정
    need: 2,
    armCooldownMs: 350,
    kickCooldownMs: 500,
    guardTau: 120, // 가드 종류 확률을 고르게 하는 시간 (ms)
    duck: 0.27,
    slip: 0.275,
  };

  const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));

  // ---------- 신경망 ----------
  function b64ToFloats(s) {
    if (typeof Buffer !== 'undefined') { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); }
    const bin = atob(s), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new Float32Array(u.buffer);
  }
  function loadNet(m) {
    const data = b64ToFloats(m.data);
    const layers = [];
    let o = 0;
    for (let i = 0; i + 1 < m.sizes.length; i++) {
      const nin = m.sizes[i], nout = m.sizes[i + 1];
      layers.push({ nin, nout, w: data.subarray(o, o + nin * nout), b: data.subarray(o + nin * nout, o + nin * nout + nout), out: new Float32Array(nout) });
      o += nin * nout + nout;
    }
    return { layers, sizes: m.sizes };
  }
  // 순전파: 마지막 층은 softmax 확률
  function forward(net, x) {
    let cur = x;
    const L = net.layers;
    for (let l = 0; l < L.length; l++) {
      const { nin, nout, w, b, out } = L[l];
      for (let j = 0; j < nout; j++) {
        let s = b[j];
        const off = j * nin;
        for (let i = 0; i < nin; i++) s += w[off + i] * cur[i];
        out[j] = l < L.length - 1 ? (s > 0 ? s : 0) : s;
      }
      cur = out;
    }
    let mx = -1e9;
    for (let j = 0; j < cur.length; j++) if (cur[j] > mx) mx = cur[j];
    let sum = 0;
    for (let j = 0; j < cur.length; j++) { cur[j] = Math.exp(cur[j] - mx); sum += cur[j]; }
    for (let j = 0; j < cur.length; j++) cur[j] /= sum;
    return cur;
  }

  // ---------- 특징 ----------
  // 관절 좌표를 몸 크기에 맞춘 숫자들로 바꾸고, 최근 기록을 모아 신경망 입력을 만든다
  class FeatureStream {
    constructor(aspect, minVis) {
      this.aspect = aspect || 1;
      this.minVis = minVis == null ? 0.5 : minVis;
      this.reset();
    }
    reset() {
      this.scale = null;
      this.width3d = null;
      this.lastT = null;
      this.buf = []; // {t, f, fm}  f: 그대로, fm: 좌우를 뒤집은 것
      this.U = 0.1;
      this.legsVisible = false;
      this.hipsOk = false;
    }
    ok(raw, i) { return raw[i] && (raw[i].visibility === undefined || raw[i].visibility >= this.minVis); }

    // 한 프레임을 넣는다. 어깨가 안 보이면 false
    push(raw, world, t) {
      if (!raw || !world || !this.ok(raw, P.lShoulder) || !this.ok(raw, P.rShoulder)) return false;
      const dtMs = this.lastT === null ? 33 : Math.min(Math.max(t - this.lastT, 1), 200);
      this.lastT = t;
      const ema = (tau) => 1 - Math.exp(-dtMs / tau);
      const lm = this.lm = {};
      for (const k in P) { const i = P[k]; lm[i] = { x: raw[i].x, y: raw[i].y / this.aspect }; }
      const hipsOk = this.hipsOk = this.ok(raw, P.lHip) && this.ok(raw, P.rHip);
      // 몸 크기 기준 U: 정면으로 섰을 때의 어깨너비가 화면에서 차지하는 길이 (몸을 틀어도 변하지 않게 3D 길이와의 비율로 구한다)
      const segs = [[P.lShoulder, P.rShoulder]];
      if (hipsOk) segs.push([P.lShoulder, P.lHip], [P.rShoulder, P.rHip], [P.lHip, P.rHip]);
      let sum2 = 0, sum3 = 0;
      for (const [a, b] of segs) { sum2 += d2(lm[a], lm[b]); sum3 += d2(world[a], world[b]); }
      const k = sum2 / Math.max(sum3, 0.05);
      const w3 = Math.min(Math.max(d3(world[P.lShoulder], world[P.rShoulder]), 0.25), 0.55);
      if (this.scale === null) { this.scale = k; this.width3d = w3; } else {
        this.scale += (k - this.scale) * ema(250);
        this.width3d += (Math.max(w3, this.width3d * 0.9) - this.width3d) * ema(1500);
      }
      const U = this.U = Math.max(this.scale * this.width3d, 0.02);
      const legs = this.legsVisible = hipsOk && [P.lKnee, P.rKnee, P.lAnkle, P.rAnkle].every((i) => this.ok(raw, i) && raw[i].y < 0.985 && raw[i].y > 0 && raw[i].x > 0.01 && raw[i].x < 0.99); // 화면 밖 다리는 추정값이라 킥으로 보지 않는다
      const f = this.frameFeat(lm, world, U, legs, false), fm = this.frameFeat(lm, world, U, legs, true);
      this.buf.push({ t, f, fm });
      while (this.buf.length > 2 && t - this.buf[1].t > K * STEP + 40) this.buf.shift();
      return true;
    }

    frameFeat(lm, world, U, legs, mirror) {
      const f = new Float32Array(F);
      const J = (i) => (mirror ? MIRROR[i] : i), sx = mirror ? -1 : 1;
      const S = 2 * this.width3d, S2 = 2 * U;
      const W = (i) => world[J(i)], L = (i) => lm[J(i)];
      const hip = { x: (world[23].x + world[24].x) / 2, y: (world[23].y + world[24].y) / 2, z: ((world[23].z || 0) + (world[24].z || 0)) / 2 };
      let o = 0;
      const w3 = (a, b) => { f[o++] = (sx * (a.x - b.x)) / S; f[o++] = (a.y - b.y) / S; f[o++] = ((a.z || 0) - (b.z || 0)) / S; };
      const s2 = (a, b) => { f[o++] = (sx * (a.x - b.x)) / S2; f[o++] = (a.y - b.y) / S2; };
      w3(W(0), hip); w3(W(11), hip); w3(W(12), hip);
      w3(W(13), W(11)); w3(W(15), W(11)); w3(W(14), W(12)); w3(W(16), W(12));
      if (legs) { w3(W(25), W(23)); w3(W(27), W(23)); w3(W(26), W(24)); w3(W(28), W(24)); } else o += 12;
      s2(L(13), L(11)); s2(L(15), L(11)); s2(L(14), L(12)); s2(L(16), L(12));
      if (legs) { s2(L(25), L(23)); s2(L(27), L(23)); s2(L(26), L(24)); s2(L(28), L(24)); } else o += 8;
      const sm = { x: (lm[11].x + lm[12].x) / 2, y: (lm[11].y + lm[12].y) / 2 };
      s2(lm[0], sm);
      if (this.hipsOk) s2(sm, { x: (lm[23].x + lm[24].x) / 2, y: (lm[23].y + lm[24].y) / 2 }); else o += 2;
      f[o++] = legs ? 1 : 0;
      f[o++] = this.hipsOk ? 1 : 0;
      return f;
    }

    // t0 시각의 프레임 특징을 앞뒤 기록 사이에서 보간해 out[off..]에 쓴다
    sample(t0, out, off, mirror) {
      const b = this.buf;
      let i = b.length - 1;
      while (i > 0 && b[i - 1].t >= t0) i--;
      const hi = b[i], lo = b[Math.max(0, i - 1)];
      const k = hi.t === lo.t ? 1 : Math.min(1, Math.max(0, (t0 - lo.t) / (hi.t - lo.t)));
      const A = mirror ? lo.fm : lo.f, B = mirror ? hi.fm : hi.f;
      for (let j = 0; j < F; j++) out[off + j] = A[j] + (B[j] - A[j]) * k;
    }
    ready() { const b = this.buf; return b.length >= 3 && b[b.length - 1].t - b[0].t >= (K - 1) * STEP - 20; }
    // 타격 판정 입력 (K장)
    window(out) {
      const t = this.buf[this.buf.length - 1].t;
      for (let k = 0; k < K; k++) this.sample(t - k * STEP, out, k * F, false);
      return out;
    }
    // 가드 판정 입력: 앞손이 항상 왼쪽이 되게 뒤집는다
    guardInput(out, southpaw) {
      const t = this.buf[this.buf.length - 1].t;
      for (let k = 0; k < GK; k++) this.sample(t - k * GSTEP, out, k * F, southpaw);
      return out;
    }
  }

  let MODEL = root.MOVE_MODEL || null;
  if (!MODEL && typeof module !== 'undefined' && module.exports) {
    try { MODEL = require('./model.js'); } catch (e) { MODEL = null; }
  }

  class MoveDetector {
    constructor(opts = {}) {
      this.stance = opts.stance || 'orthodox'; // orthodox: 왼손이 앞손 / southpaw: 오른손이 앞손
      this.sensitivity = opts.sensitivity || 1; // 클수록 작은 동작도 잡는다 (0.6 ~ 1.6)
      this.p = Object.assign({}, DEFAULTS, opts.params || {});
      const m = opts.model || MODEL;
      this.netA = m && m.A ? loadNet(m.A) : null;
      this.netB = m && m.B ? loadNet(m.B) : null;
      this.fs = new FeatureStream(opts.aspect || 1, this.p.minVis);
      this.xA = new Float32Array(K * F);
      this.xB = new Float32Array(GK * F);
      this.reset();
    }
    get aspect() { return this.fs.aspect; }
    set aspect(a) { this.fs.aspect = a; }

    reset() {
      this.fs.reset();
      this.streak = {};
      this.last = {};
      for (const k in LIMBS) { this.streak[k] = { c: 0, n: 0 }; this.last[k] = -1e9; }
      this.lastKick = -1e9;
      this.gp = new Float32Array(GUARDS.length); // 고르게 한 가드 확률
      this.base = null; // 평소 머리 위치 (천천히 따라감)
      this.lastT = null;
      this.state = { guard: false, guardType: 'none', duck: false, slip: null, legsVisible: false, tracking: false };
    }

    leadSide() { return this.stance === 'southpaw' ? 'right' : 'left'; }

    /**
     * 한 프레임을 처리한다.
     * @param {Array} raw 화면 좌표 관절 33개 (x,y: 0~1, visibility)
     * @param {Array} world 실제 거리(미터) 관절 33개
     * @param {number} t 시각 (ms)
     * @returns {{events: Array, state: object}}
     */
    update(raw, world, t) {
      const p = this.p, st = this.state, fs = this.fs;
      const events = [];
      if (!fs.push(raw, world, t)) {
        st.tracking = false;
        return { events, state: st };
      }
      st.tracking = true;
      st.legsVisible = fs.legsVisible;
      const dtMs = this.lastT === null ? 33 : Math.min(Math.max(t - this.lastT, 1), 200);
      this.lastT = t;
      const ema = (tau) => 1 - Math.exp(-dtMs / tau);
      const lm = fs.lm, U = fs.U;
      const ok = (i) => fs.ok(raw, i);

      if (fs.ready()) {
        // ---- 타격 ----
        if (this.netA) {
          const pr = forward(this.netA, fs.window(this.xA));
          this.probs = pr;
          for (const key in LIMBS) {
            let c = 0, pc = 0;
            for (const i of LIMBS[key]) if (pr[i] > pc) { pc = pr[i]; c = i; }
            const s = this.streak[key];
            if (pc >= p.thr / this.sensitivity) {
              if (s.c === c) s.n++; else { s.c = c; s.n = 1; }
            } else { s.c = 0; s.n = 0; }
            const leg = key.endsWith('Leg');
            if (s.c && (s.n >= p.need || pc >= p.thrHi) && t - this.last[key] > (leg ? p.kickCooldownMs : p.armCooldownMs) && (!leg || t - this.lastKick > p.kickCooldownMs)) {
              let [type, side] = CLASSES[s.c].split('/');
              if (side === this.leadSide()) { if (type === 'straight') type = 'jab'; else if (type === 'body_straight') type = 'body_jab'; }
              events.push({ type, side, power: this.power(type, side), t, conf: pc });
              this.last[key] = t;
              if (leg) this.lastKick = t;
              s.c = 0; s.n = 0;
            }
          }
        }
        // ---- 가드 종류 ----
        if (this.netB) {
          const pg = forward(this.netB, fs.guardInput(this.xB, this.stance === 'southpaw'));
          const a = ema(p.guardTau);
          let best = 0;
          for (let i = 0; i < pg.length; i++) { this.gp[i] += (pg[i] - this.gp[i]) * a; if (this.gp[i] > this.gp[best]) best = i; }
          st.guardType = GUARDS[best];
          st.guard = best !== 0;
        }
      }

      // ---- 숙이기 / 옆으로 피하기: 머리가 평소 자리에서 벗어난 정도 ----
      if (ok(P.nose)) {
        const nose = lm[P.nose];
        const hipX = fs.hipsOk ? (lm[P.lHip].x + lm[P.rHip].x) / 2 : null;
        const off = hipX === null ? null : nose.x - hipX;
        if (!this.base) this.base = { x: nose.x, y: nose.y, off };
        const b = this.base;
        if (b.off === null && off !== null) b.off = off;
        const dy = (nose.y - b.y) / U;
        const dx = (off !== null && b.off !== null ? off - b.off : nose.x - b.x) / U;
        st.duck = dy > p.duck;
        st.slip = Math.abs(dx) > p.slip ? (dx > 0 ? 'left' : 'right') : null; // 화면 좌표 x가 커지면 사람 기준 왼쪽
        const a = ema(st.duck || st.slip ? 6000 : 1000); // 평소 자세는 천천히 따라간다 (피하는 동안은 훨씬 천천히)
        b.x += (nose.x - b.x) * a;
        b.y += (nose.y - b.y) * a;
        if (off !== null && b.off !== null) b.off += (off - b.off) * a;
      }
      return { events, state: st };
    }

    // 세기: 치는 부위가 최근 0.14초 동안 움직인 속도
    power(type, side) {
      const x = this.xA, left = side === 'left';
      let o; // 특징 벡터 안에서 그 부위의 3D 위치가 시작하는 곳
      if (type === 'elbow') o = left ? 9 : 15;
      else if (type === 'knee') o = left ? 21 : 27;
      else if (ARM_T.includes(type) || type === 'jab' || type === 'body_jab') o = left ? 12 : 18;
      else o = left ? 24 : 30;
      const S = 2 * this.fs.width3d;
      const d = Math.hypot(x[o] - x[2 * F + o], x[o + 1] - x[2 * F + o + 1], x[o + 2] - x[2 * F + o + 2]) * S;
      return Math.max(0.1, Math.min(1, d / 0.14 / 7));
    }
  }

  MoveDetector.DEFAULTS = DEFAULTS;
  MoveDetector.CLASSES = CLASSES;
  MoveDetector.GUARDS = GUARDS;
  MoveDetector.ARM_T = ARM_T;
  MoveDetector.LEG_T = LEG_T;
  MoveDetector.FeatureStream = FeatureStream;
  MoveDetector.DIMS = { F, K, STEP, GK, GSTEP };
  MoveDetector.loadNet = loadNet;
  MoveDetector.forward = forward;
  MoveDetector.isLeg = (type) => LEG_T.includes(type);
  MoveDetector.LABELS = {
    jab: '잽', straight: '스트레이트', hook: '훅', uppercut: '어퍼컷', overhand: '오버핸드',
    body_jab: '보디 잽', body_straight: '보디 스트레이트', body_hook: '보디 훅', elbow: '엘보',
    front_kick: '앞차기', low_kick: '로우킥', middle_kick: '미들킥', high_kick: '하이킥', side_kick: '옆차기', knee: '니킥',
  };
  MoveDetector.GUARD_LABELS = { none: '가드 없음', high: '하이 가드', philly: '필리 쉘', long: '롱 가드', cross: '크로스 가드' };

  if (typeof module !== 'undefined' && module.exports) module.exports = MoveDetector;
  else root.MoveDetector = MoveDetector;
})(typeof window !== 'undefined' ? window : globalThis);
