// 동작 판정기: MediaPipe 포즈 관절 좌표를 받아 펀치·킥·방어 동작을 찾아낸다.
// 브라우저에서는 window.MoveDetector, Node(테스트)에서는 module.exports로 쓴다.
(function (root) {
  'use strict';

  // MediaPipe Pose 관절 번호 (사람 기준 왼쪽/오른쪽)
  const P = {
    nose: 0,
    lShoulder: 11, rShoulder: 12,
    lElbow: 13, rElbow: 14,
    lWrist: 15, rWrist: 16,
    lHip: 23, rHip: 24,
    lKnee: 25, rKnee: 26,
    lAnkle: 27, rAnkle: 28,
  };
  const USED = Object.values(P);

  const ARMS = {
    left: { s: P.lShoulder, e: P.lElbow, w: P.lWrist, other: P.rShoulder },
    right: { s: P.rShoulder, e: P.rElbow, w: P.rWrist, other: P.lShoulder },
  };
  const LEGS = {
    left: { h: P.lHip, k: P.lKnee, a: P.lAnkle, otherA: P.rAnkle, s: P.lShoulder },
    right: { h: P.rHip, k: P.rKnee, a: P.rAnkle, otherA: P.lAnkle, s: P.rShoulder },
  };

  // 판정 기준값. training/tune.js가 시뮬레이션 수만 회로 조정한 값이다.
  const DEFAULTS = {
    minVis: 0.5,
    armCooldownMs: 350,
    punchMs: 165, // 잽/스트레이트를 찾는 시간 창
    extHi: 0.745, // 팔이 이만큼 펴져야 잽/스트레이트 (1이면 완전히 펴짐)
    extRise: 0.262, // 창 안에서 팔이 펴진 정도
    punchZoneLo: 0.495, // 손목이 어깨보다 이만큼(어깨너비 배) 아래까지는 펀치로 인정
    punchDownMax: 0.691, // 손이 이보다 많이 내려가면 팔 내리기로 본다
    hookMs: 168.756,
    hookAcross: 0.581, // 훅: 손목이 몸 가운데 쪽으로 가로지른 거리
    hookAcrossExt: 0.574, // 팔이 펴진 채로는 이만큼 더 가로질러야 훅
    hookElbowMin: 68,
    upMs: 163.944,
    upRise: 0.762, // 어퍼컷: 손목이 위로 올라간 거리
    upDom: 0.55, // 위로 간 거리가 가로 이동의 이 배수보다 커야 어퍼컷
    upStart: 0.2, // 어퍼컷은 손목이 어깨보다 이만큼 아래에서 출발
    upEnd: 0.22, // 어퍼컷은 손목이 어깨 근처 높이 이상에서 끝남
    upElbowMin: 51.52, // 어퍼컷이 끝날 때 팔꿈치 각도 (가드로 손을 올리는 동작과 구분)
    kickMaxMs: 1360, // 발을 들기 시작해 정점까지 걸리는 최대 시간
    kickCooldownMs: 500,
    kickDown: 0.294, // 발이 이보다 낮으면 땅에 있는 것으로 본다
    kickLift: 0.447, // 발을 든 높이 (다리 길이 배)
    kickFall: 0.108,
    kickSide: 0.223, // 발이 골반 옆으로 벗어난 정도 (돌려차기)
    highKick: 0.447, // 발이 골반보다 몸통 길이의 이 비율만큼 높으면 하이킥
    guardDist: 1, // 가드: 손목이 코에서 이 거리 안
    guardLow: 0.1, // 가드: 손목이 어깨보다 이만큼 아래까지는 인정
    duck: 0.27,
    slip: 0.275,
  };

  const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));

  function angle3(a, b, c) {
    // b를 꼭짓점으로 하는 각도 (도)
    const v1 = { x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) };
    const v2 = { x: c.x - b.x, y: c.y - b.y, z: (c.z || 0) - (b.z || 0) };
    const dot = v1.x * v2.x + v1.y * v2.y + v1.z * v2.z;
    const n = Math.hypot(v1.x, v1.y, v1.z) * Math.hypot(v2.x, v2.y, v2.z) || 1e-6;
    return (Math.acos(Math.max(-1, Math.min(1, dot / n))) * 180) / Math.PI;
  }

  class MoveDetector {
    constructor(opts = {}) {
      this.stance = opts.stance || 'orthodox'; // orthodox: 왼손이 앞손 / southpaw: 오른손이 앞손
      this.sensitivity = opts.sensitivity || 1; // 클수록 작은 동작도 잡는다 (0.6 ~ 1.6)
      this.aspect = opts.aspect || 1; // 영상 가로/세로 비율. 화면 좌표의 세로 길이를 가로와 같은 단위로 맞춘다
      this.p = Object.assign({}, DEFAULTS, opts.params || {});
      this.reset();
    }

    reset() {
      this.armHist = { left: [], right: [] };
      this.lastArm = { left: -1e9, right: -1e9 };
      this.leg = { left: this.newLeg(), right: this.newLeg() };
      this.lastKick = -1e9;
      this.scale = null; // 화면 좌표 1미터의 크기 (천천히 따라감)
      this.width3d = null; // 어깨너비 (m)
      this.torso2d = null;
      this.base = null; // 평소 머리 위치 (천천히 따라감)
      this.lastT = null;
      this.state = { guard: false, duck: false, slip: null, legsVisible: false, tracking: false };
    }

    newLeg() {
      return { up: false, downT: -1e9, peak: null, maxSide: 0, fired: false, len: 0 };
    }

    leadSide() {
      return this.stance === 'southpaw' ? 'right' : 'left';
    }

    // 임계값: 민감도가 높을수록 기준을 낮춘다
    th(v) {
      return v / this.sensitivity;
    }

    /**
     * 한 프레임을 처리한다.
     * @param {Array} raw 화면 좌표 관절 33개 (x,y: 0~1, visibility)
     * @param {Array} world 실제 거리(미터) 관절 33개
     * @param {number} t 시각 (ms)
     * @returns {{events: Array, state: object}}
     */
    update(raw, world, t) {
      const p = this.p;
      const st = this.state;
      const events = [];
      const ok = (i) => raw[i] && (raw[i].visibility === undefined || raw[i].visibility >= p.minVis);
      if (!raw || !world || !ok(P.lShoulder) || !ok(P.rShoulder)) {
        st.tracking = false;
        return { events, state: st };
      }
      st.tracking = true;
      const dtMs = this.lastT === null ? 33 : Math.min(Math.max(t - this.lastT, 1), 200);
      this.lastT = t;
      const ema = (tau) => 1 - Math.exp(-dtMs / tau);

      // 세로 좌표를 가로와 같은 단위로 바꾼다 (16:9 영상에서 세로 거리가 부풀려지지 않게)
      const lm = [];
      for (const i of USED) lm[i] = { x: raw[i].x, y: raw[i].y / this.aspect };
      const hipsOk = ok(P.lHip) && ok(P.rHip);

      // ---- 몸 크기 기준 U: 정면으로 섰을 때의 어깨너비가 화면에서 차지하는 길이 ----
      // 몸을 옆으로 틀면 화면 속 어깨너비가 줄어들기 때문에, 3D 길이와 화면 길이의 비율로 구한다.
      const segs = [[P.lShoulder, P.rShoulder]];
      if (hipsOk) segs.push([P.lShoulder, P.lHip], [P.rShoulder, P.rHip], [P.lHip, P.rHip]);
      let sum2 = 0, sum3 = 0;
      for (const [a, b] of segs) {
        sum2 += d2(lm[a], lm[b]);
        sum3 += d2(world[a], world[b]);
      }
      const k = sum2 / Math.max(sum3, 0.05);
      const w3 = Math.min(Math.max(d3(world[P.lShoulder], world[P.rShoulder]), 0.25), 0.55);
      if (this.scale === null) {
        this.scale = k;
        this.width3d = w3;
      } else {
        this.scale += (k - this.scale) * ema(250);
        this.width3d += (Math.max(w3, this.width3d * 0.9) - this.width3d) * ema(1500);
      }
      const U = Math.max(this.scale * this.width3d, 0.02);
      const shoulderMidY = (lm[P.lShoulder].y + lm[P.rShoulder].y) / 2;

      // ---- 팔: 잽 / 스트레이트 / 훅 / 어퍼컷 ----
      const histMs = Math.max(p.punchMs, p.hookMs, p.upMs);
      for (const side of ['left', 'right']) {
        const A = ARMS[side];
        const sg = side === 'left' ? 1 : -1; // 화면에서 사람의 왼쪽은 x가 큰 쪽
        const hist = this.armHist[side];
        if (!ok(A.e) || !ok(A.w)) {
          hist.length = 0;
          continue;
        }
        const ws = world[A.s], we = world[A.e], ww = world[A.w];
        const sample = {
          t,
          ext: d3(ww, ws) / (d3(we, ws) + d3(ww, we) || 1e-6), // 1이면 팔이 쭉 펴짐
          elbow: angle3(ws, we, ww),
          cx: (-sg * (lm[A.w].x - lm[A.s].x)) / U, // 손목이 어깨에서 몸 가운데 쪽으로 간 거리
          ry: (lm[A.w].y - lm[A.s].y) / U, // 손목이 어깨보다 아래에 있는 거리
        };
        hist.push(sample);
        while (hist.length && t - hist[0].t > histMs) hist.shift();
        if (hist.length < 3 || t - this.lastArm[side] < p.armCooldownMs) continue;

        // 어깨를 기준으로 한 손목의 움직임 (몸 전체가 움직이는 숙이기·스텝은 빠진다)
        let minExt = 9, minCx = 9, maxRy = -9, minRy = 9;
        for (const h of hist) {
          const age = t - h.t;
          if (age <= p.punchMs) {
            if (h.ext < minExt) minExt = h.ext;
            if (h.ry < minRy) minRy = h.ry;
          }
          if (age <= p.hookMs && h.cx < minCx) minCx = h.cx;
          if (age <= p.upMs && h.ry > maxRy) maxRy = h.ry;
        }
        const dExt = sample.ext - minExt;
        const across = sample.cx - minCx;
        const up = maxRy - sample.ry;
        const down = sample.ry - minRy;
        const extended = sample.ext > p.extHi;

        let type = null;
        let power = 0;
        const dt = (ms) => Math.max(Math.min(ms, t - hist[0].t), 30) / 1000;
        if (up > this.th(p.upRise) && up > across * p.upDom && maxRy > p.upStart && sample.ry < p.upEnd && sample.elbow > p.upElbowMin && !extended) {
          type = 'uppercut';
          power = up / dt(p.upMs) / 8;
        } else if (
          across > this.th(extended ? p.hookAcrossExt : p.hookAcross) &&
          sample.elbow > p.hookElbowMin &&
          sample.ry < p.punchZoneLo
        ) {
          type = 'hook';
          power = across / dt(p.hookMs) / 8;
        } else if (extended && dExt > this.th(p.extRise) && sample.ry < p.punchZoneLo && down < p.punchDownMax) {
          type = side === this.leadSide() ? 'jab' : 'straight';
          power = dExt / dt(p.punchMs) / 4;
        }

        if (type) {
          events.push({ type, side, power: Math.max(0.1, Math.min(1, power)), t });
          this.lastArm[side] = t;
          hist.length = 0;
        }
      }

      // ---- 다리: 앞차기 / 미들킥 / 하이킥 ----
      const legsVisible = ['left', 'right'].every((s) => ok(LEGS[s].k) && ok(LEGS[s].a) && ok(LEGS[s].h));
      st.legsVisible = legsVisible;
      if (legsVisible) {
        const hipMid = { x: (lm[P.lHip].x + lm[P.rHip].x) / 2, y: (lm[P.lHip].y + lm[P.rHip].y) / 2 };
        const torsoNow = Math.max(hipMid.y - shoulderMidY, 0.01);
        const bothDown = !this.leg.left.up && !this.leg.right.up;
        if (bothDown) {
          // 서 있을 때의 몸통 길이를 기억해 둔다 (차는 동안에는 몸이 기울므로)
          this.torso2d = this.torso2d === null ? torsoNow : this.torso2d + (torsoNow - this.torso2d) * ema(400);
        }
        for (const side of ['left', 'right']) {
          const L = LEGS[side];
          const leg = this.leg[side];
          // 다리 길이는 쭉 펴고 서 있을 때 값을 기억해 둔다 (차는 동안 무릎이 접혀 짧아 보이므로)
          const cur = d2(lm[L.h], lm[L.k]) + d2(lm[L.k], lm[L.a]);
          leg.len = Math.max(cur, (leg.len || cur) * 0.998);
          const lift = (lm[L.otherA].y - lm[L.a].y) / leg.len; // 반대 발보다 얼마나 높이 들었나
          // 발이 골반에서 옆으로 벗어난 거리 (화면 기준, 다리 길이 배). 돌려차기는 발이 옆으로 돌아 나온다
          const sideways = Math.abs(lm[L.a].x - lm[L.h].x) / leg.len;
          const high = (hipMid.y - lm[L.a].y) / (this.torso2d || torsoNow); // 발이 골반보다 얼마나 높은가

          if (lift < p.kickDown) {
            leg.up = false;
            leg.fired = false;
            leg.downT = t;
            leg.peak = null;
            leg.maxSide = 0;
            continue;
          }
          leg.up = true;
          if (sideways > leg.maxSide) leg.maxSide = sideways;
          if (!leg.peak || lift > leg.peak.lift) leg.peak = { t, lift, high };
          const falling = lift < leg.peak.lift - p.kickFall;
          if (
            !leg.fired && falling && leg.peak.lift > this.th(p.kickLift) &&
            leg.peak.t - leg.downT < p.kickMaxMs && t - this.lastKick > p.kickCooldownMs
          ) {
            let type = 'front_kick';
            if (leg.maxSide > p.kickSide) type = leg.peak.high > p.highKick ? 'high_kick' : 'middle_kick';
            const secs = Math.max(leg.peak.t - leg.downT, 60) / 1000;
            events.push({ type, side, power: Math.max(0.1, Math.min(1, leg.peak.lift / secs / 4)), t });
            leg.fired = true;
            this.lastKick = t;
          }
        }
      } else {
        this.leg.left = this.newLeg();
        this.leg.right = this.newLeg();
      }

      // ---- 방어: 가드 / 숙이기 / 피하기 ----
      if (ok(P.nose)) {
        const nose = lm[P.nose];
        // 두 손목이 얼굴 가까이, 어깨 높이 근처 이상에 있으면 가드. 이미 가드 중이면 기준을 조금 풀어 깜빡임을 막는다
        const loose = st.guard ? 1.25 : 1;
        const nearFace = (i) =>
          ok(i) && d2(lm[i], nose) < p.guardDist * U * loose && lm[i].y < shoulderMidY + (p.guardLow + (loose - 1)) * U;
        st.guard = nearFace(P.lWrist) && nearFace(P.rWrist);

        // 머리가 골반 위에서 옆으로 벗어난 정도 (골반이 안 보이면 화면 위치로 대신한다)
        const hipX = hipsOk ? (lm[P.lHip].x + lm[P.rHip].x) / 2 : null;
        const off = hipX === null ? null : nose.x - hipX;
        if (!this.base) this.base = { x: nose.x, y: nose.y, off };
        const b = this.base;
        if (b.off === null && off !== null) b.off = off;
        const dy = (nose.y - b.y) / U;
        const dx = (off !== null && b.off !== null ? off - b.off : nose.x - b.x) / U;
        st.duck = dy > p.duck;
        st.slip = Math.abs(dx) > p.slip ? (dx > 0 ? 'left' : 'right') : null; // 화면 좌표 x가 커지면 사람 기준 왼쪽
        // 평소 자세는 천천히 따라간다 (피하는 동안은 훨씬 천천히)
        const a = ema(st.duck || st.slip ? 6000 : 1000);
        b.x += (nose.x - b.x) * a;
        b.y += (nose.y - b.y) * a;
        if (off !== null && b.off !== null) b.off += (off - b.off) * a;
      }

      return { events, state: st };
    }
  }

  MoveDetector.DEFAULTS = DEFAULTS;
  MoveDetector.LABELS = {
    jab: '잽',
    straight: '스트레이트',
    hook: '훅',
    uppercut: '어퍼컷',
    front_kick: '앞차기',
    middle_kick: '미들킥',
    high_kick: '하이킥',
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = MoveDetector;
  else root.MoveDetector = MoveDetector;
})(typeof window !== 'undefined' ? window : globalThis);
