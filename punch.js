// 주먹 발동 판정 (Boxing Bob 방식을 참고해 다시 짠 것)
// 웹캠은 앞뒤 거리를 잘 못 재서, 실제로 뻗은 주먹이 게임 속에서 상대까지 닿지 않는 일이 많았다.
// 그래서 "손이 상대에 닿았나"를 기다리지 않고, 뻗는 동작 자체를 여러 단서로 빨리 잡아서 주먹을 발동한다.
//   1) 손목이 어깨보다 앞으로 나가는 속도 (월드 z)
//   2) 팔꿈치가 펴지는 각속도
//   3) 어깨-손목 거리 / 팔 길이 (뻗은 비율)가 늘어나는 속도: 카메라 거리와 체격에 상관없다
//   4) 화면 위에서 손이 휘두르는 속도 (어깨 너비로 나눈 값): 훅처럼 옆으로 도는 주먹
// 각 손은 평소 뻗은 비율(base)을 스스로 배우고, 그보다 확실히 더 뻗었을 때만 발동한다.
// 한 번 발동하면 손을 다시 거둬야(재장전) 다음 주먹이 나간다. 0.11초 동안 손이 간 길로 종류를 정한다.
(function (root) {
  'use strict';

  const ENV = typeof process !== 'undefined' && process.env ? process.env : {};
  const num = (k, d) => (ENV[k] !== undefined && ENV[k] !== '' ? +ENV[k] : d);
  const SH = { left: 11, right: 12 }, EL = { left: 13, right: 14 }, WR = { left: 15, right: 16 };
  const NOSE = 0;

  const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const angle = (a, b, c) => {
    const ux = a.x - b.x, uy = a.y - b.y, uz = a.z - b.z, vx = c.x - b.x, vy = c.y - b.y, vz = c.z - b.z;
    const d = (ux * vx + uy * vy + uz * vz) / (Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz) || 1);
    return Math.acos(Math.max(-1, Math.min(1, d)));
  };

  class PunchTrigger {
    constructor(opts = {}) {
      this.cfg = Object.assign({
        speed: num('PT_SPEED', 1.63),   // 손목이 어깨보다 앞으로 나가는 속도 m/s
        open: num('PT_OPEN', 10.2),     // 팔꿈치 펴지는 각속도 rad/s
        swing: num('PT_SWING', 6.3),     // 화면 휘두름 속도 (어깨 너비/초)
        extend: num('PT_EXT', 2.6),    // 뻗은 비율 증가 속도 (/초)
        reach: num('PT_REACH', 0.45),  // 최소 뻗은 비율 (이것의 0.6배)
        out: num('PT_OUT', 0.31),       // 평소보다 이만큼 더 뻗어야 한다
        back: 0.3,                     // 뻗었던 거리의 30% 이상 거두면 재장전
        latch: num('PT_LATCH', 100), mildR: num('PT_MR', 0), mildO: num('PT_MO', 5), gateW: num('PT_GW', 0.42), gateU: num('PT_GU', 0.31), cooldown: 170, other: 160, body: 0.25, rise: num('PT_RISE', 8.6), bothUp: num('PT_BU', 0.3), hang: num('PT_HANG', 0.8), upBent: num('PT_UB', 0.86), upGW: num('PT_UGW', 9), histMs: num('PT_HM', 135), fpsComp: num('PT_FC', 0.25), minGain: num('PT_MG', 0.08), upGU: num('PT_UGU', 0.2), hookSw: num('PT_HS', 6), hookY: num('PT_HY', 0.6), riseCancel: num('PT_RC', 0.6), limbVis: 0.12, edge: 0.1, steady: 3,
      }, opts);
      this.reset();
    }
    reset() {
      this.hands = { left: this.hand(), right: this.hand() };
      this.lastT = 0;
    }
    hand() {
      return { armed: true, pending: null, last: -1e9, dz: null, open: null, vz: 0, vopen: 0, history: [], reach: 0, base: null, vr: 0, vr0: 0, top: 0, steady: 0 };
    }
    // 발동에 필요한 뻗은 비율: 평소보다 out만큼 더. 평소에도 팔을 꽤 뻗고 있는 사람(웹캠이 깊이를 눌러 읽는 경우)은 남은 여유의 절반만 요구한다
    need(u) {
      const w = this.cfg;
      return Math.max(w.reach * 0.6, u.base + Math.min(w.out, (0.98 - u.base) * num('PT_ROOM', 0.5)));
    }
    // lm: 화면 좌표(0~1), world: 월드 좌표(m). 반환: 이 프레임에 생긴 사건 목록
    //   {type:'start', side, t}  주먹이 나가기 시작함 (바로 글러브를 내보낸다)
    //   {type:'punch', side, t, kind:'straight'|'hook'|'upper', height:'head'|'body', power}  0.11초 뒤 종류 확정
    update(lm, world, t) {
      const out = [];
      if (!lm || !world) return out;
      const w = this.cfg;
      const gap = this.lastT ? t - this.lastT : 0;
      const r = this.lastT ? Math.min(100, Math.max(1, t - this.lastT)) : 33;
      this.lastT = t;
      // 추적이 잠깐 멈췄다 돌아오면(0.26초 넘게 빈 뒤) 그 사이 움직임이 한 프레임에 몰려 주먹으로 잘못 읽힌다: 속도 기록을 새로 시작한다
      if (gap > 260) for (const sd of ['left', 'right']) { const u = this.hands[sd]; u.dz = null; u.history = []; u.bh = []; u.fastT = -1e9; }
      const vis = (i) => (lm[i].visibility === undefined ? 1 : lm[i].visibility);
      if (vis(SH.left) < 0.5 || vis(SH.right) < 0.5) return out;
      const sw = Math.hypot(lm[SH.left].x - lm[SH.right].x, lm[SH.left].y - lm[SH.right].y) || 0.1;
      const cy = (lm[SH.left].y + lm[SH.right].y) / 2;
      for (const side of ['left', 'right']) {
        const u = this.hands[side];
        const wi = WR[side], ei = EL[side], si = SH[side];
        const inFrame = lm[wi].x > -w.edge && lm[wi].x < 1 + w.edge && lm[wi].y > -w.edge && lm[wi].y < 1 + w.edge;
        const okv = vis(wi) > w.limbVis && vis(ei) > w.limbVis && inFrame;
        u.steady = okv ? u.steady + 1 : 0;
        if (!okv) { u.dz = null; u.history = []; u.armed = false; u.pending = null; continue; }
        const m = world[wi], h = world[si], g = world[ei];
        const armLen = dist3(h, g) + dist3(g, m) || 0.55;
        const op = angle(h, g, m);
        const b = Math.min(1, dist3(h, m) / armLen); // 뻗은 비율
        const sx = lm[wi].x, sy = lm[wi].y;
        if (u.dz !== null) {
          const vz = ((u.dz - (m.z - h.z)) / r) * 1000; // 앞으로(카메라 쪽) 나가는 속도
          const vo = ((op - u.open) / r) * 1000;
          // 프레임 간격이 길면(추적이 느리거나 프레임이 빠지면) 속도가 긴 구간의 평균이라 낮게 나온다: 섞는 비율과 기준을 간격에 맞춘다
          const al = w.fpsComp > 0 ? 1 - Math.pow(0.4, r / 33) : 0.6;
          const kf = w.fpsComp > 0 ? Math.max(0.6, Math.min(1, 1 - (w.fpsComp * (r - 33)) / 33)) : 1;
          u.vz = u.vz * (1 - al) + vz * al;
          u.vopen = u.vopen * (1 - al) + vo * al;
          u.history.push({ t, x: sx, y: sy, wy: m.y - h.y, wz: m.z - h.z });
          while (u.history.length > 4 && (u.history.length > 14 || t - u.history[1].t > (w.histMs || 135) + 10)) u.history.shift(); // 60fps 추적에서도 약 135ms를 돌아볼 수 있게
          u.vr = u.vr * (1 - al) + ((b - u.reach) / r) * 1000 * al;
          if (u.base === null) u.base = b;
          if (!u.pending && u.armed) u.base += (Math.min(b, u.base + 0.05) - u.base) * (1 - Math.exp(-r / 700));
          if (u.pending) u.top = Math.max(u.top, b);
          if (!u.armed && !u.pending && t - u.last > w.cooldown && (b < u.top - (u.top - u.base) * w.back || b < u.base + w.out * 0.5)) u.armed = true;
          // 비교할 과거 표본은 프레임 수가 아니라 시간으로 고른다: 추적이 느리거나 프레임이 빠져도 같은 길이(약 0.1초)의 움직임을 본다
          let h0 = u.history[0];
          if (w.histMs > 0) for (let i = 0; i < u.history.length - 1; i++) { h0 = u.history[i]; if (t - h0.t <= w.histMs) break; }
          const dt0 = Math.max(16, t - h0.t);
          const sp2 = (Math.hypot(sx - h0.x, sy - h0.y) / dt0) * 1000 / sw;
          const vy2 = ((sy - h0.y) / dt0) * 1000 / sw;
          const swing = sp2 > w.swing && vy2 < sp2 * 0.6 && b > u.reach + 0.01;
          // 훅: 팔을 굽힌 채 옆에서 안쪽으로 빠르게 돈다. 팔이 펴지지 않아 뻗은 비율로는 잡히지 않으므로 화면에서 안쪽으로 도는 빠르기로 잡는다
          const vx2 = ((sx - h0.x) / dt0) * 1000 / sw, inw = side === 'left' ? -vx2 : vx2;
          const hookSw = w.hookSw > 0 && inw > w.hookSw && Math.abs(vy2) < inw * 0.8 && (sy - cy) / sw < w.hookY;
          // 느긋하게 뻗는 주먹: 어느 한 단서도 크지 않지만 팔꿈치가 펴지면서 뻗은 비율이 같이 늘어난다
          const mild = w.mildR > 0 && u.vr > w.mildR && u.vopen > w.mildO;
          const fast = u.vz > w.speed * kf || (u.vopen > w.open * kf && u.vz > w.speed * 0.35 * kf) || swing || u.vr > w.extend * kf || mild;
          u.sig = { vz: u.vz, vo: u.vopen, vr: u.vr, sp2, vy2, b, base: u.base, armed: u.armed };
          if (fast) u.fastT = t;
          const fastL = fast || (w.latch > 0 && t - (u.fastT || -1e9) <= w.latch); // 빠른 순간과 팔이 다 뻗은 순간이 한두 프레임 어긋나도 잡는다
          u.vy2 = vy2;
          // 두 손이 같이 올라가는 것은 가드를 올리는 동작이다 (올려치기는 한 손만 올라간다)
          const oh = this.hands[side === 'left' ? 'right' : 'left'];
          const bothUp = w.bothUp > 0 && oh.vy2 !== undefined && oh.vy2 < -w.rise * w.bothUp && oh.steady > 0;
          const rising = w.rise > 0 && !bothUp && vy2 < -w.rise && u.vz > (w.riseVz === undefined ? 0.2 : w.riseVz) && b > (w.riseNeed ? this.need(u) : 0.38); // 올려치기
          const glitch = Math.abs(u.vz) > 14 || sp2 > 40 || Math.abs(u.vr) > 14; // 추적이 튄 프레임
          if (u.steady < w.steady || glitch) u.armed = u.armed && !glitch;
          const o = this.hands[side === 'left' ? 'right' : 'left'];
          const otherJust = t - o.last < 70 || (t - o.last < w.other && !(u.vr > Math.max(w.extend * 1.6, o.vr0 * 1.5))); // 두 손이 거의 동시에 나가는 주먹은 없다
          // 팔이 앞(카메라 쪽)을 향해 있어야 주먹이다: 가드를 올리거나 손을 내리는 동작은 팔이 위아래로 서 있다
          const fwdOk = (h.z - m.z) / armLen > w.gateW && (h.z - g.z) / (dist3(h, g) || 0.28) > w.gateU;
          if (u.sig) { u.sig.gw = (h.z - m.z) / armLen; u.sig.gu = (h.z - g.z) / (dist3(h, g) || 0.28); u.sig.need = this.need(u); u.sig.fast = fast; u.sig.other = otherJust; u.sig.glitch = glitch; u.sig.steady = u.steady; }
          const hang = (m.y - h.y) / armLen > w.hang; // 팔이 아래로 늘어져 있으면 주먹이 아니다 (깊이 추정이 튀어도 걸러진다)
          // 올려치기는 팔을 굽힌 채 올라가서 손이 앞으로 덜 나온다: 올라가는 단서에는 앞쪽 기준을 낮춘다
          const fwdUp = (h.z - m.z) / armLen > w.upGW && (h.z - g.z) / (dist3(h, g) || 0.28) > w.upGU;
          // 팔을 이미 뻗고 있는 채로 살짝 떨리는 것은 주먹이 아니다: 최근 0.25초 사이에 실제로 팔이 더 뻗어 나왔어야 한다 (훅·올려치기는 뻗지 않으므로 예외)
          u.bh = (u.bh || []).filter((x) => t - x.t <= 250); let bMin = b; for (const x of u.bh) if (x.b < bMin) bMin = x.b; u.bh.push({ t, b });
          const gained = w.minGain <= 0 || b - bMin > w.minGain;
          if (u.sig) { u.sig.gain = b - bMin; }
          if (u.armed && !u.pending && !otherJust && !hang && u.steady >= w.steady && !glitch &&
              ((fwdOk && ((fastL && gained && b > this.need(u)) || rising || hookSw)) || (rising && fwdUp)) && t - u.last > w.cooldown) {
            u.armed = false; u.last = t; u.top = b; u.vr0 = u.vr;
            u.pending = { t, x0: h0.x, y0: h0.y, wy0: h0.wy, wz0: h0.wz, t0: h0.t, peakV: u.vz, lowest: sy, highest: sy, rising: rising && !(fast && b > this.need(u)) };
            u.why = (u.vz > w.speed ? 'z' : '') + (u.vopen > w.open && u.vz > w.speed * 0.35 ? 'o' : '') + (swing ? 's' : '') + (u.vr > w.extend ? 'r' : '') + (rising ? 'u' : '') + (hookSw ? 'h' : '');
            out.push({ type: 'start', side, t, why: u.why, power: Math.max(0.3, Math.min(1, (Math.max(u.vz, 0) / 3.2) * 0.75 + 0.2)) });
          }
          if (u.pending) {
            const p = u.pending;
            p.peakV = Math.max(p.peakV, u.vz);
            const fl = dist3(g, m) || 0.25, ul = dist3(h, g) || 0.28;
            p.ff = Math.max(p.ff === undefined ? -9 : p.ff, (g.z - m.z) / fl); p.uf = Math.max(p.uf === undefined ? -9 : p.uf, (h.z - g.z) / ul);
            p.topB = Math.max(p.topB || 0, b); p.vo = Math.max(p.vo || 0, u.vopen); p.base = u.base; p.wf = Math.max(p.wf === undefined ? -9 : p.wf, (h.z - m.z) / armLen);
            p.lowest = Math.max(p.lowest, sy);
            p.highest = Math.min(p.highest, sy);
            if (t - p.t > 110 || (t - p.t > 30 && u.vz < p.peakV * 0.35)) {
              const n = Math.max(33, t - p.t0);
              const rx = ((sx - p.x0) / n) * 1000 / sw;
              const ry = ((Math.min(sy, p.highest) - p.y0) / n) * 1000 / sw;
              const inward = side === 'left' ? -rx : rx; // 몸 안쪽으로 도는 정도 (화면은 거울이 아니다)
              const height = (sy - cy) / sw > w.body ? 'body' : 'head';
              const dip = (p.lowest - p.y0) / sw > 0.05 && (p.lowest - sy) / sw > 0.25;
              // 올려치기는 월드 좌표로 다시 본다: 손이 앞으로 나간 것보다 위로 훨씬 많이 올라가야 어퍼다
              // (카메라가 낮으면 스트레이트도 화면에서는 위로 올라가 보인다)
              const up = -((m.y - h.y) - p.wy0), fw = -((m.z - h.z) - p.wz0);
              const upW = up > 0.08 && up > Math.max(0, fw) * num('PT_UPK', 1.3);
              // 올려치기는 팔이 굽은 채로 끝난다. 팔이 다 펴진 채 올라간 것은 아래에서 뻗은 스트레이트이거나, 그냥 팔을 든 것이다
              const bent = (p.topB || 0) < w.upBent;
              if (p.rising && !bent && p.peakV < w.speed * w.riseCancel) { u.pending = null; out.push({ type: 'cancel', side, t }); } else {
              const hkFw = height === 'body' ? num('PT_HKFWB', 0.27) : num('PT_HKFW', 0.2); // 바디 훅은 몸이 숙여지며 손이 앞으로도 조금 나간다
              const kind = ((ry < -2.2 && -ry > Math.abs(rx) * 1.2) || (dip && inward < 1.6)) && upW && bent ? 'upper' : inward > 1.6 && (inward > Math.abs(ry) || (ry > 0 && inward > num('PT_HKDN', 2.5))) && fw < hkFw ? 'hook' : 'straight';
              // 안쪽으로 돌면서도 앞으로 깊이 들어간 주먹은 훅이 아니라 위로 넘겨 치는 오버핸드다 (훅은 몸 옆에서 돌 뿐 앞으로는 거의 안 나간다)
              const over = kind === 'straight' && inward > 1.6 && inward > Math.abs(ry) * 0.6 && fw >= hkFw && height !== 'body';
              const power = Math.max(0.2, Math.min(1, (Math.max(p.peakV, 0) / 3.2) * 0.75 + (Math.abs(inward) / 8) * 0.25 + 0.15));
              u.pending = null;
              out.push({ type: 'punch', side, t, kind, over, height, power, why: u.why, dbg: { topB: p.topB, rx, ry, inward, dip, rising: !!p.rising, up, fw, ff: p.ff, uf: p.uf, gain: p.topB - p.base, wf: p.wf, vo: p.vo, pv: p.peakV } });
              }
            }
          }
        }
        u.dz = m.z - h.z; u.open = op; u.reach = b;
      }
      return out;
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = PunchTrigger;
  else root.PunchTrigger = PunchTrigger;
})(typeof window !== 'undefined' ? window : globalThis);
