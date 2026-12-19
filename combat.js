// 타격 판정: 인식된 동작 이름이 아니라, 실제 손·발이 상대 몸에 닿았는지와 그 속도로 판정한다.
// 그래서 목록에 없는 동작(내려찍기, 백피스트 등)도 닿으면 맞는다.
// 좌표계는 bodymap.js와 같다: 원점 = 내 평소 눈 위치, X 오른쪽, Y 위, Z 뒤 (상대는 -Z 쪽)
(function (root) {
  'use strict';

  // 인식된 훅·어퍼컷·오버핸드는 앞뒤 거리를 이만큼 더 너그럽게 본다 (웹캠은 옆으로 휘두르는 주먹의 깊이를 특히 얕게 잰다)
  const HOOKTOL = typeof process !== 'undefined' && process.env && process.env.HT !== undefined ? +process.env.HT : 0.12;
  // 인식되지 않은 몸통 접촉은 더 빨라야 맞은 것으로 친다 (팔을 내리거나 몸짓하다 몸통 높이를 지나가는 손이 많다)
  const BODYFREE = typeof process !== 'undefined' && process.env && process.env.BF !== undefined ? +process.env.BF : 1.0;
  // 인식되지 않은 발 접촉도 더 빨라야 한다 (숙이거나 옆걸음할 때 발이 빠르게 움직인 것처럼 잡힌다)
  const LEGFREE = typeof process !== 'undefined' && process.env && process.env.LF !== undefined ? +process.env.LF : 1.0;
  const DEEPXY = !(typeof process !== 'undefined' && process.env && process.env.DXY === '0');
  const JOINT_REACH = 0.16; // 관절 중심에서 팔꿈치·무릎 끝까지 (m)
  const LIMB_R = { arm: 0.065, leg: 0.09 }; // 글러브·발 크기 (반지름, m)

  class Combat {
    constructor(opts = {}) {
      this.oppDist = opts.oppDist || 0.7; // 상대까지 거리 (m)
      this.assist = opts.assist === undefined ? 0.5 : opts.assist;
      this.minSpeed = 1.8; // 이보다 느리게 닿으면 타격이 아니라 그냥 닿은 것 (m/s)
      this.cooldownMs = 280;
      this.stance = opts.stance || 'orthodox';
      this.zTol = opts.zTol === undefined ? 0.18 : opts.zTol; // 앞뒤 거리는 이만큼 너그럽게 본다 (웹캠은 깊이를 정확히 못 잰다)
      this.guardReach = 0.4; // 어깨에서 이만큼도 뻗지 않은 손은 가드로 보고 타격으로 치지 않는다 (m)
      this.freeSpeed = opts.freeSpeed || 4.0; // 인식되지 않은 접촉이 타격으로 인정되는 속도 (m/s)
      this.freeTravel = opts.freeTravel || 0.2;
      this.minTravel = 0.16;
      this.sweep = opts.sweep === undefined ? true : opts.sweep;
      this.pending = {};
      this.late = []; // 최근 0.2초 동안 이만큼은 움직였어야 타격 (m)
      this.maxHealth = 100;
      this.reset();
    }

    reset() {
      this.health = this.maxHealth;
      this.prev = {};
      this.trail = {}; // 최근 0.2초의 위치 (속도 계산용)
      this.lastHit = {};
      this.strike = {}; // 최근 인식된 타격 (팔·다리별)
      this.offset = { x: 0, y: 0, z: 0 }; // 상대가 움직인 만큼 (게임이 넣어 준다)
    }

    // 상대의 맞는 부위 (구 모양)
    zones() {
      const o = this.offset, z = -this.oppDist + o.z;
      return [
        { name: 'head', label: '머리', x: o.x, y: -0.02 + o.y, z, r: 0.15, mult: 1.6 },
        { name: 'body', label: '몸통', x: o.x, y: -0.36 + o.y, z, r: 0.22, mult: 1.0 },
        { name: 'body', label: '몸통', x: o.x, y: -0.6 + o.y, z, r: 0.2, mult: 1.0 },
        { name: 'leg', label: '다리', x: o.x - 0.11, y: -1.02, z, r: 0.13, mult: 0.6 },
        { name: 'leg', label: '다리', x: o.x + 0.11, y: -1.02, z, r: 0.13, mult: 0.6 },
        // 무릎 아래 (로우킥·카프킥이 들어가는 높이)
        { name: 'leg', label: '다리', x: o.x - 0.12, y: -1.34, z, r: 0.17, mult: 0.6 },
        { name: 'leg', label: '다리', x: o.x + 0.12, y: -1.34, z, r: 0.17, mult: 0.6 },
      ];
    }

    // 동작 판정기가 타격을 인식하면 알려 준다 (보정과 대미지 보너스에 쓴다)
    // 팔꿈치와 무릎도 치는 부위로 넣는다 (엘보, 니킥)
    addJoints(limbs) {
      for (const s of ['left', 'right']) {
        const h = limbs[s + 'Hand'], f = limbs[s + 'Foot'];
        if (h && h.visible && h.mid) limbs[s + 'Elbow'] = { pos: h.mid, visible: true, arm: true, side: s, joint: true };
        if (f && f.visible && f.mid) limbs[s + 'Knee'] = { pos: f.mid, visible: true, arm: false, side: s, joint: true };
      }
      return limbs;
    }

    noteStrike(ev) {
      // 어느 부위로 친 동작인가: 엘보는 팔꿈치, 니킥은 무릎, 킥은 발, 나머지는 손
      const part = ev.type === 'elbow' ? 'Elbow' : ev.type === 'knee' ? 'Knee' : ev.type.endsWith('kick') ? 'Foot' : 'Hand';
      this.strike[ev.side + part] = { t: ev.t, type: ev.type, power: ev.power };
      const key = ev.side + part, pd = this.pending[key];
      if (pd && ev.t - pd.t >= 0 && ev.t - pd.t < 250 && ev.t - (this.lastHit[key] || -1e9) >= this.cooldownMs) {
        const damage = Math.round(Math.min(22, Math.max(1, (pd.speed - 0.5) * 3.2)) * pd.z.mult * (pd.arm ? 1 : 1.3) * 1.2);
        this.health = Math.max(0, this.health - damage);
        this.lastHit[key] = ev.t;
        this.late.push({ limb: key, side: pd.side, arm: pd.arm, zone: pd.z.name, zoneLabel: pd.z.label, speed: pd.speed, damage, point: pd.pt, type: ev.type, open: false, t: ev.t, ko: this.health <= 0 });
      }
      this.pending[key] = null;
    }

    /**
     * 보정: 타격이 인식된 순간에만 손·발을 가장 가까운 부위 쪽으로 살짝 끌어 주고 조금 더 뻗어 준다.
     * 보정 강도 0이면 아무것도 하지 않는다. 평소 손 위치는 건드리지 않는다.
     */
    applyAssist(limbs, t) {
      const a = this.assist;
      if (a <= 0) return limbs;
      const zones = this.zones();
      for (const key in limbs) {
        const s = this.strike[key], l = limbs[key];
        if (!s || !l.visible) continue;
        const age = t - s.t;
        if (age < 0 || age > 200) continue;
        const w = 1 - age / 200; // 인식 직후가 가장 강하고 0.2초에 걸쳐 사라진다
        let best = null, bd = 1e9;
        for (const z of zones) {
          const d = Math.hypot(l.pos.x - z.x, l.pos.y - z.y);
          if (d < bd) { bd = d; best = z; }
        }
        if (!best || bd > 0.45) continue; // 엉뚱한 방향으로 친 것은 끌어오지 않는다
        const pull = 0.5 * a * w;
        const p = l.pos;
        // 훅·어퍼컷은 원래 가까이 붙어서 치는 주먹이라, 제자리에서 쳐도 닿도록 더 많이 밀어 준다
        const close = s.type === 'hook' || s.type === 'uppercut' || s.type === 'body_hook' || s.type === 'elbow' || s.type === 'knee';
        // 엘보와 니킥은 붙어서 쓰는 기술이라 가장 많이 밀어 준다
        const reach = s.type === 'elbow' || s.type === 'knee' ? 0.75 : close ? 0.32 : 0.12;
        l.pos = { x: p.x + (best.x - p.x) * pull, y: p.y + (best.y - p.y) * pull, z: p.z - reach * a * w };
        l.assisted = true;
      }
      return limbs;
    }

    // 인식기가 이름을 붙이지 못한 타격은 최근 0.2초 동안 움직인 방향과 맞은 부위로 이름을 붙인다 (화면 표시용)
    guessType(l, vel, z) {
      const ax = Math.abs(vel.x), ay = Math.abs(vel.y), az = Math.abs(vel.z);
      if (!l.arm) {
        if (az > ax * 1.3) return 'front_kick'; // 곧게 밀어 찬 것
        if (z.name === 'leg') return 'low_kick';
        return z.name === 'head' ? 'high_kick' : 'middle_kick';
      }
      const lead = l.side === (this.stance === 'southpaw' ? 'right' : 'left');
      const body = z.name !== 'head';
      if (vel.y > 0 && ay > az && ay > ax) return 'uppercut';
      if (ax > az * 1.2) return body ? 'body_hook' : 'hook';
      return body ? (lead ? 'body_jab' : 'body_straight') : lead ? 'jab' : 'straight';
    }

    // 약 0.1초 전의 위치 (현재 프레임 제외)
    refPoint(key, t) {
      const tr = this.trail[key];
      if (!tr) return null;
      let best = null;
      for (const p of tr) {
        if (t - p.t >= 90) best = p;
        else break;
      }
      return best || (tr.length > 1 ? tr[0] : null);
    }

    /**
     * @param limbs bodymap 결과의 limbs
     * @param t ms
     * @returns 이번 프레임에 들어간 타격 목록
     */
    update(limbs, t, body) {
      const hits = this.late.splice(0);
      const zones = this.zones();
      // 몸 전체가 움직인 속도 (걸어 들어가며 가드한 손이 닿는 것은 주먹이 아니다: 인식되지 않은 접촉은 몸에 대한 손의 속도로 본다)
      let bv = null;
      if (body) {
        const bt = (this.bodyTrail = this.bodyTrail || []);
        bt.push({ x: body.x, y: body.y, z: body.z, t });
        while (bt.length && t - bt[0].t > 220) bt.shift();
        let b0 = null;
        for (const p of bt) { if (t - p.t >= 90) b0 = p; else break; }
        b0 = b0 || (bt.length > 1 ? bt[0] : null);
        if (b0 && t > b0.t) { const d = Math.max((t - b0.t) / 1000, 0.02); bv = { x: (body.x - b0.x) / d, y: (body.y - b0.y) / d, z: (body.z - b0.z) / d }; }
      }
      for (const key in limbs) {
        const l = limbs[key];
        // 때리는 지점: 손은 손목이 아니라 너클(주먹 앞부분)
        const so = l.strikeOff;
        const cur = so ? { x: l.pos.x + so.x, y: l.pos.y + so.y, z: l.pos.z + so.z } : l.pos;
        const prev = this.prev[key];
        this.prev[key] = { x: cur.x, y: cur.y, z: cur.z, t };
        const tr = (this.trail[key] = this.trail[key] || []);
        tr.push(this.prev[key]);
        while (tr.length && t - tr[0].t > 220) tr.shift();
        if (l.joint) {
          // 팔꿈치·무릎은 엘보·니킥으로 인식됐을 때만 타격으로 친다 (숙이거나 걸을 때 무릎이 닿는 것은 제외).
          // 인식은 끝까지 친 직후에 오므로, 방금 지나온 궤적에서 가장 깊이 들어간 지점으로 판정한다.
          const s = this.strike[key];
          if (!s || s.used || t - s.t > 120 || t - (this.lastHit[key] || -1e9) < this.cooldownMs || tr.length < 3) continue;
          s.used = true;
          let speed = 0;
          for (let i = 1; i < tr.length; i++) {
            const dt = (tr[i].t - tr[i - 1].t) / 1000;
            if (dt > 0) speed = Math.max(speed, Math.hypot(tr[i].x - tr[i - 1].x, tr[i].y - tr[i - 1].y, tr[i].z - tr[i - 1].z) / dt);
          }
          speed = Math.min(speed, 9);
          if (speed < (l.arm ? this.minSpeed : 1.1)) continue; // 무릎은 발보다 움직이는 거리가 짧아 속도가 낮게 잡힌다 (니킥으로 인식된 것만 여기 온다)
          // 지나온 궤적 중 어느 부위에든 가장 가까이 간 지점으로 판정한다 (엘보는 옆으로 휘둘러 지나가므로 가장 깊은 지점이 아니다).
          // 관절 중심보다 팔꿈치·무릎 끝이 JOINT_REACH만큼 더 나가 있고, 보정을 켜면 더 밀어 준다.
          const a = this.assist, lr = (l.arm ? LIMB_R.arm : LIMB_R.leg) + 0.03;
          let best = null, bd = 1e9;
          for (const p of tr) for (const z of zones) {
            const d = Math.hypot(p.x - z.x, p.y - z.y, Math.max(0, p.z - JOINT_REACH - 0.75 * a - z.z)) - z.r - lr;
            if (d < bd) { bd = d; best = z; }
          }
          if (!best || bd > 0) continue;
          const damage = Math.round(Math.min(20, Math.max(1, (speed - 0.5) * 3.2)) * best.mult * 1.2);
          this.health = Math.max(0, this.health - damage);
          this.lastHit[key] = t;
          this.lastHit[key.replace('Elbow', 'Hand').replace('Knee', 'Foot')] = t;
          hits.push({ limb: key, side: l.side, arm: l.arm, zone: best.name, zoneLabel: best.label, speed, damage, point: { x: best.x, y: best.y, z: best.z + best.r }, type: s.type, open: false, t, ko: this.health <= 0 });
          continue;
        }
        if (!l.visible || !prev || t - prev.t > 250 || t <= prev.t) continue;
        if (t - (this.lastHit[key] || -1e9) < this.cooldownMs) continue;
        // 인식된 타격인데 아직 맞은 것으로 잡히지 않았으면, 방금 지나온 궤적 전체로 다시 본다.
        // (가까이서 찬 발이나 빠른 주먹은 한 프레임 사이에 상대 자리를 지나쳐 버려서 위 판정에 안 걸릴 수 있다)
        const rs = this.strike[key];
        if (this.sweep && rs && !rs.swept && t - rs.t >= 0 && t - rs.t <= 140 && tr.length >= 3) {
          rs.swept = true;
          const lr0 = l.arm ? LIMB_R.arm : LIMB_R.leg;
          let sp = 0, best = null, bd = 1e9, bp = null;
          for (let i = 1; i < tr.length; i++) {
            const dt = (tr[i].t - tr[i - 1].t) / 1000;
            if (dt > 0) sp = Math.max(sp, Math.hypot(tr[i].x - tr[i - 1].x, tr[i].y - tr[i - 1].y, tr[i].z - tr[i - 1].z) / dt);
          }
          sp = Math.min(sp, 9);
          const first0 = tr[0];
          if (sp >= this.minSpeed && Math.hypot(cur.x - first0.x, cur.y - first0.y, cur.z - first0.z) >= this.minTravel) {
            const tolS = this.zTol + (/hook|uppercut|overhand/.test(rs.type) ? HOOKTOL : 0);
            for (const p of tr) for (const z of zones) {
              const d = Math.hypot(p.x - z.x, p.y - z.y, p.z >= z.z ? Math.max(0, p.z - z.z - tolS) : Math.max(0, z.z - p.z - 0.9)) - z.r - lr0;
              if (d < bd) { bd = d; best = z; bp = p; }
            }
            if (best && bd < 0) {
              let damage = Math.round(Math.min(22, Math.max(1, (sp - 0.5) * 3.2)) * best.mult * (l.arm ? 1 : 1.3) * 1.2);
              this.health = Math.max(0, this.health - damage);
              this.lastHit[key] = t;
              this.pending[key] = null;
              hits.push({ limb: key, side: l.side, arm: l.arm, zone: best.name, zoneLabel: best.label, speed: sp, damage, point: { x: bp.x, y: bp.y, z: Math.max(bp.z, best.z) }, type: rs.type, open: false, t, ko: this.health <= 0 });
              continue;
            }
          }
        }
        const seg = { x: cur.x - prev.x, y: cur.y - prev.y, z: cur.z - prev.z };
        const segLen = Math.hypot(seg.x, seg.y, seg.z);
        // 속도는 약 0.1초 전 위치와 비교해 잰다 (한 프레임의 떨림이 타격으로 잡히지 않게)
        const ref = this.refPoint(key, t) || prev;
        const rdt = Math.max((t - ref.t) / 1000, 0.02);
        const vel = { x: (cur.x - ref.x) / rdt, y: (cur.y - ref.y) / rdt, z: (cur.z - ref.z) / rdt };
        const speed = Math.hypot(vel.x, vel.y, vel.z);
        const lr = l.arm ? LIMB_R.arm : LIMB_R.leg;
        // 상대 쪽으로 들어가는 움직임이면 앞뒤 거리를 너그럽게 본다: 높이와 좌우가 맞으면 조금 못 미쳐도 닿은 것으로 친다
        // 가드와 펀치 구분: 손이 어깨에서 거의 나가지 않았으면(가드 자세) 인식된 타격이 아닌 한 맞은 것으로 치지 않는다
        const guarding = l.arm && l.reach !== undefined && l.reach < this.guardReach;
        // 앞으로 지르는 주먹뿐 아니라 빠르게 휘두르는 주먹(훅, 어퍼컷)도 앞뒤 거리를 너그럽게 본다.
        // 가드 거리의 손은 여기서 닿아도 타격으로 인식될 때까지 보류된다 (아래 guarding)
        const tol = (vel.z < -1.5 && !guarding) || (l.arm && speed >= 3) ? this.zTol : 0.04;
        // 상대 몸은 뒤쪽으로 두께가 있다: 주먹이 상대가 서 있는 자리를 지나 더 깊이 들어갔어도(최대 90cm) 높이와 좌우가 맞으면 맞은 것이다.
        // (가까이 붙으면 어깨 옆에서 출발한 주먹이 가운데로 모이기 전에 상대 위치를 지나쳐 버린다)
        const deep = l.arm && tol > 0.1 ? 0.9 : 0.04; // 발은 올리는 도중에 상대 자리 아래를 지나가므로 적용하지 않는다
        const dist = (p, z) => Math.hypot(p.x - z.x, p.y - z.y, p.z >= z.z ? Math.max(0, p.z - z.z - tol) : Math.max(0, z.z - p.z - deep));
        for (const z of zones) {
          const R = z.r + lr;
          const wasIn = Math.hypot(prev.x - z.x, prev.y - z.y, prev.z - z.z) < R; // 이미 닿아 있던 것인가 (너그러운 범위가 아니라 실제 닿는 범위로 본다)
          if (wasIn) continue; // 이미 닿아 있던 것은 새 타격이 아니다
          // 이전 위치에서 지금 위치까지 움직인 선분이 부위에 닿았는지 (빠른 주먹이 뚫고 지나가지 않게)
          let k = segLen > 1e-6 ? ((z.x - prev.x) * seg.x + (z.y - prev.y) * seg.y + (z.z - prev.z) * seg.z) / (segLen * segLen) : 0;
          k = Math.min(1, Math.max(0, k));
          const pt = { x: prev.x + seg.x * k, y: prev.y + seg.y * k, z: prev.z + seg.z * k };
          if ((dist(pt, z) >= R && (!l.arm || dist(cur, z) >= R)) || speed < this.minSpeed) continue;
          // 부위를 향해 들어온 움직임이어야 한다 (스치듯 지나가거나 몸 전체가 움직인 것은 제외)
          const to = { x: z.x - ref.x, y: z.y - ref.y, z: z.z - ref.z };
          // 이미 상대 위치보다 깊이 들어간 주먹은 '부위 쪽'이 뒤가 되므로, 앞으로 들어가는 속도로 본다
          // 깊이 들어간 주먹이 아래에서 위로(어퍼컷)나 옆에서(훅) 들어오는 경우는 높이·좌우 방향으로 다가가는 속도로 본다
          const txy = Math.hypot(to.x, to.y) || 1e-6;
          const toward = l.arm && ref.z < z.z ? Math.max(-vel.z, DEEPXY ? (vel.x * to.x + vel.y * to.y) / txy : -9) : (vel.x * to.x + vel.y * to.y + vel.z * to.z) / (Math.hypot(to.x, to.y, to.z) || 1e-6);
          if (toward < speed * 0.5) continue;
          // 충분히 먼 거리를 움직여 온 것이어야 한다 (제자리에서 떨리다 닿은 것은 제외)
          const first = this.trail[key][0];
          if (Math.hypot(cur.x - first.x, cur.y - first.y, cur.z - first.z) < this.minTravel) continue;
          const s = this.strike[key];
          const recognized = s && t - s.t < 300 && t - s.t > -150 ? s : null;
          // 타격으로 인식되지 않은 접촉은 더 빠르고 더 길게 움직였을 때만 맞은 것으로 친다 (붙은 거리에서 가드가 닿는 것 제외)
          const relSpeed = bv ? Math.hypot(vel.x - bv.x, vel.y - bv.y, vel.z - bv.z) : speed;
          if (!recognized && (guarding || Math.min(speed, relSpeed) < this.freeSpeed + (z.name === 'body' ? BODYFREE : 0) + (l.arm ? 0 : LEGFREE) || Math.hypot(cur.x - first.x, cur.y - first.y, cur.z - first.z) < this.freeTravel)) {
            // 보류: 인식은 끝까지 친 직후에 오므로, 0.25초 안에 이 팔다리의 타격이 인식되면 그때 맞은 것으로 친다
            if (!this.pending[key] || t - this.pending[key].t > 250) this.pending[key] = { t, z, speed, pt, side: l.side, arm: l.arm };
            continue;
          }
          let damage = Math.min(22, Math.max(1, (speed - 0.5) * 3.2)) * z.mult * (l.arm ? 1 : 1.3);
          if (recognized) damage *= 1.2;
          const open = l.arm && l.fist !== undefined && l.fist < 0.35; // 손을 편 채로 치면 손바닥 치기
          if (open) damage *= 0.6;
          damage = Math.round(damage);
          this.health = Math.max(0, this.health - damage);
          this.lastHit[key] = t;
          hits.push({ limb: key, side: l.side, arm: l.arm, zone: z.name, zoneLabel: z.label, speed, damage, point: pt, type: recognized ? recognized.type : this.guessType(l, { x: cur.x - first.x, y: cur.y - first.y, z: cur.z - first.z }, z), guessed: !recognized, open, t, ko: this.health <= 0 });
          break;
        }
      }
      return hits;
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = Combat;
  else root.Combat = Combat;
})(typeof window !== 'undefined' ? window : globalThis);
