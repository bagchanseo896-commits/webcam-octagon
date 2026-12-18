// 1인칭 옥타곤 게임. 손·발·머리는 내 실제 움직임을 그대로 따라가고(bodymap.js),
// 타격은 실제로 상대 몸에 닿았는지와 속도로 판정한다(combat.js).
// 인식된 동작(detector.js)은 이름 표시와 약한 보정에만 쓴다.
(function (root) {
  'use strict';

  const EYE = 1.62; // 평소 눈높이 (m). bodymap 좌표의 원점
  const CAM_BACK = 0.2;
  const SIDE = { left: '왼', right: '오른' };

  class FightGame {
    /**
     * @param THREE three.js 모듈
     * @param {HTMLCanvasElement} canvas
     * @param {object} ui HUD 콜백: { health(p), move(text), hit(info), states(st), stats(s), ko(bool) }
     */
    constructor(THREE, canvas, ui) {
      this.T = THREE;
      this.ui = ui;
      this.detector = new root.MoveDetector();
      this.mapper = new root.BodyMapper();
      this.combat = new root.Combat();
      this.targets = null; // 최신 몸 위치 (추적 프레임마다 갱신)
      this.stats = { hits: 0, damage: 0, ko: 0, best: 0 };
      this.shake = 0;
      this.koT = -1;
      this.clock = { last: performance.now() };
      this.sparks = [];
      this.audio = null;

      const T = THREE;
      this.renderer = new T.WebGLRenderer({ canvas, antialias: true });
      this.renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, 2));
      this.scene = new T.Scene();
      this.scene.background = new T.Color(0x07080b);
      this.scene.fog = new T.Fog(0x07080b, 7, 16);
      this.camera = new T.PerspectiveCamera(78, 16 / 9, 0.04, 40);
      this.camera.position.set(0, EYE, CAM_BACK);
      this.camera.rotation.order = 'YXZ';
      this.camRot = { yaw: 0, pitch: 0, roll: 0 };

      this.buildArena();
      this.buildOpponent();
      this.buildPlayer();
      this.resize();
    }

    // ---------- 만들기 ----------
    buildArena() {
      const T = this.T, s = this.scene;
      s.add(new T.HemisphereLight(0xbfd4ff, 0x20242c, 0.9));
      const key = new T.SpotLight(0xffffff, 60, 14, 0.9, 0.5, 1.4);
      key.position.set(0.5, 6, 1);
      key.target.position.set(0, 0, -1);
      s.add(key, key.target);
      const rim = new T.PointLight(0xff5a3c, 8, 9);
      rim.position.set(-2.5, 2.4, -3.5);
      s.add(rim);

      // 바닥: 팔각형 매트
      const c = document.createElement('canvas');
      c.width = c.height = 1024;
      const g = c.getContext('2d');
      g.fillStyle = '#2b3038';
      g.fillRect(0, 0, 1024, 1024);
      g.strokeStyle = '#e8eaed';
      g.lineWidth = 6;
      g.beginPath();
      g.arc(512, 512, 150, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = '#c8402f';
      g.lineWidth = 14;
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        g[i ? 'lineTo' : 'moveTo'](512 + Math.cos(a) * 470, 512 + Math.sin(a) * 470);
      }
      g.closePath();
      g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.font = 'bold 90px sans-serif';
      g.textAlign = 'center';
      g.fillText('OCTAGON', 512, 780);
      const tex = new T.CanvasTexture(c);
      tex.colorSpace = T.SRGBColorSpace;
      const R = 4.6;
      const floor = new T.Mesh(new T.CircleGeometry(R, 8, Math.PI / 8), new T.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
      floor.rotation.x = -Math.PI / 2;
      floor.position.z = -0.6;
      s.add(floor);

      // 철망과 기둥
      const fc = document.createElement('canvas');
      fc.width = fc.height = 64;
      const fg = fc.getContext('2d');
      fg.strokeStyle = 'rgba(210,215,225,0.85)';
      fg.lineWidth = 3;
      fg.beginPath();
      fg.moveTo(0, 32); fg.lineTo(32, 0); fg.lineTo(64, 32); fg.lineTo(32, 64); fg.closePath();
      fg.stroke();
      const ftex = new T.CanvasTexture(fc);
      ftex.wrapS = ftex.wrapT = T.RepeatWrapping;
      const side = 2 * R * Math.sin(Math.PI / 8);
      ftex.repeat.set(side / 0.12, 1.8 / 0.12);
      const fmat = new T.MeshBasicMaterial({ map: ftex, transparent: true, side: T.DoubleSide, opacity: 0.55, depthWrite: false });
      const pmat = new T.MeshStandardMaterial({ color: 0x15171c, roughness: 0.6 });
      const pad = new T.MeshStandardMaterial({ color: 0xb53a2b, roughness: 0.7 });
      for (let i = 0; i < 8; i++) {
        const a0 = (i / 8) * Math.PI * 2 + Math.PI / 8, a1 = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8;
        const x0 = Math.cos(a0) * R, z0 = Math.sin(a0) * R - 0.6, x1 = Math.cos(a1) * R, z1 = Math.sin(a1) * R - 0.6;
        const panel = new T.Mesh(new T.PlaneGeometry(side, 1.8), fmat);
        panel.position.set((x0 + x1) / 2, 0.9, (z0 + z1) / 2);
        panel.lookAt(0, 0.9, -0.6);
        s.add(panel);
        const post = new T.Mesh(new T.CylinderGeometry(0.07, 0.07, 1.9, 10), pmat);
        post.position.set(x0, 0.95, z0);
        s.add(post);
        const top = new T.Mesh(new T.BoxGeometry(side, 0.14, 0.14), pad);
        top.position.set((x0 + x1) / 2, 1.83, (z0 + z1) / 2);
        top.lookAt(0, 1.83, -0.6);
        s.add(top);
      }
      // 관중석 조명
      const dots = new T.BufferGeometry();
      const pts = [];
      for (let i = 0; i < 260; i++) {
        const a = Math.random() * Math.PI * 2, r = 8 + Math.random() * 6;
        pts.push(Math.cos(a) * r, 1.5 + Math.random() * 5, Math.sin(a) * r - 0.6);
      }
      dots.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
      s.add(new T.Points(dots, new T.PointsMaterial({ color: 0xfff2cc, size: 0.06, fog: false, transparent: true, opacity: 0.7 })));
    }

    // 두 점을 잇는 원기둥 (팔·다리)
    limb(r, mat) {
      const m = new this.T.Mesh(new this.T.CylinderGeometry(r, r * 0.85, 1, 12), mat);
      m.userData.up = new this.T.Vector3(0, 1, 0);
      return m;
    }
    setLimb(m, a, b) {
      const d = this.tmpV.subVectors(b, a);
      const len = d.length() || 1e-4;
      m.position.copy(a).addScaledVector(d, 0.5);
      m.scale.set(1, len, 1);
      m.quaternion.setFromUnitVectors(m.userData.up, d.multiplyScalar(1 / len));
    }

    buildOpponent() {
      const T = this.T;
      this.tmpV = new T.Vector3();
      const skin = new T.MeshStandardMaterial({ color: 0xc58c6a, roughness: 0.75 });
      const shorts = new T.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.8 });
      const glove = new T.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.5 });
      const dark = new T.MeshStandardMaterial({ color: 0x1b1b1f, roughness: 0.8 });
      const opp = (this.opp = new T.Group());
      opp.position.set(0, 0, -this.combat.oppDist);
      this.scene.add(opp);
      const V = (x, y, z) => new T.Vector3(x, y, z);
      const add = (parent, mesh) => { parent.add(mesh); return mesh; };
      const sphere = (r, mat) => new T.Mesh(new T.SphereGeometry(r, 20, 14), mat);
      const seg = (parent, a, b, r, mat) => { const m = add(parent, this.limb(r, mat)); this.setLimb(m, a, b); const j = add(parent, sphere(r, mat)); j.position.copy(a); return m; };

      // 하체 (고정)
      const lower = (this.oppLower = add(opp, new T.Group()));
      for (const sx of [-1, 1]) {
        seg(lower, V(sx * 0.1, 0.93, 0), V(sx * 0.14, 0.5, 0.08), 0.085, skin);
        seg(lower, V(sx * 0.14, 0.5, 0.08), V(sx * 0.16, 0.09, 0), 0.06, skin);
        const foot = add(lower, new T.Mesh(new T.BoxGeometry(0.1, 0.07, 0.24), skin));
        foot.position.set(sx * 0.16, 0.035, 0.07);
      }
      const hips = add(lower, new T.Mesh(new T.CylinderGeometry(0.17, 0.15, 0.3, 16), shorts));
      hips.position.y = 0.9;
      hips.scale.z = 0.75;

      // 상체 (맞으면 꺾인다): 골반 높이를 축으로 회전
      const upper = (this.oppUpper = add(opp, new T.Group()));
      upper.position.y = 1.0;
      const torso = add(upper, new T.Mesh(new T.CylinderGeometry(0.2, 0.15, 0.48, 18), skin));
      torso.position.y = 0.24;
      torso.scale.z = 0.62;
      this.oppTorso = torso;
      const chest = add(upper, sphere(0.2, skin));
      chest.position.y = 0.4;
      chest.scale.set(1, 0.6, 0.62);
      const neck = add(upper, new T.Mesh(new T.CylinderGeometry(0.055, 0.065, 0.1, 10), skin));
      neck.position.y = 0.5;
      const head = (this.oppHead = add(upper, new T.Group()));
      head.position.y = 0.6;
      const skull = add(head, sphere(0.115, skin));
      skull.scale.set(0.92, 1.1, 1);
      this.oppSkull = skull;
      const hair = add(head, sphere(0.118, dark));
      hair.scale.set(0.95, 0.6, 0.98);
      hair.position.set(0, 0.075, -0.02);
      for (const sx of [-1, 1]) {
        const eye = add(head, sphere(0.014, dark));
        eye.position.set(sx * 0.04, 0.012, 0.103);
        const brow = add(head, new T.Mesh(new T.BoxGeometry(0.04, 0.008, 0.01), dark));
        brow.position.set(sx * 0.04, 0.036, 0.108);
        brow.rotation.z = -sx * 0.25;
      }
      const mouth = add(head, new T.Mesh(new T.BoxGeometry(0.045, 0.008, 0.01), dark));
      mouth.position.set(0, -0.055, 0.1);
      // 가드 올린 팔
      for (const sx of [-1, 1]) {
        const sh = V(sx * 0.21, 0.42, 0), el = V(sx * 0.25, 0.17, 0.12), wr = V(sx * 0.11, 0.43, 0.24);
        seg(upper, sh, el, 0.055, skin);
        seg(upper, el, wr, 0.048, skin);
        const g = add(upper, sphere(0.075, glove));
        g.position.copy(wr);
        g.scale.set(1, 1.15, 1.2);
      }
      this.flashMats = { head: skin.clone(), body: skin.clone() };
      skull.material = this.flashMats.head;
      torso.material = chest.material = this.flashMats.body;
      this.rig = { head: { x: 0, y: 0, vx: 0, vy: 0 }, body: { x: 0, y: 0, vx: 0, vy: 0 }, flash: { head: 0, body: 0 } };
    }

    buildPlayer() {
      const T = this.T;
      const glove = new T.MeshStandardMaterial({ color: 0xd62c1f, roughness: 0.45 });
      const skin = new T.MeshStandardMaterial({ color: 0xd9a57f, roughness: 0.75 });
      this.me = {};
      for (const key of ['leftHand', 'rightHand', 'leftFoot', 'rightFoot']) {
        const arm = key.endsWith('Hand');
        const end = new T.Mesh(arm ? new T.SphereGeometry(0.07, 20, 14) : new T.BoxGeometry(0.1, 0.08, 0.25), arm ? glove : skin);
        if (arm) end.scale.set(1, 1.1, 1.25);
        const seg = this.limb(arm ? 0.04 : 0.055, skin); // 아래팔 / 정강이
        const seg2 = this.limb(arm ? 0.05 : 0.075, skin); // 위팔 / 허벅지
        const joint = new T.Mesh(new T.SphereGeometry(arm ? 0.047 : 0.065, 14, 10), skin); // 팔꿈치 / 무릎
        end.visible = seg.visible = seg2.visible = joint.visible = false;
        this.scene.add(end, seg, seg2, joint);
        this.me[key] = { end, seg, seg2, joint, pos: new T.Vector3(), mid: new T.Vector3(), root: new T.Vector3(), has: false };
        if (arm) this.me[key].hand = this.buildHand(skin, glove);
      }
      const ring = new T.RingGeometry(0.05, 0.075, 24);
      for (let i = 0; i < 6; i++) {
        const m = new T.Mesh(ring, new T.MeshBasicMaterial({ color: 0xfff1a8, transparent: true, opacity: 0, side: T.DoubleSide, depthTest: false }));
        m.visible = false;
        this.scene.add(m);
        this.sparks.push({ m, t: 1 });
      }
    }

    // 손가락이 움직이는 손: 관절 21개와 그 사이의 뼈, 너클 위의 오픈핑거 글러브 패드
    buildHand(skin, glove) {
      const T = this.T;
      const g = new T.Group();
      g.visible = false;
      this.scene.add(g);
      const joints = [];
      const jg = new T.SphereGeometry(1, 10, 8);
      for (let i = 0; i < 21; i++) {
        const pad = i === 5 || i === 9 || i === 13 || i === 17;
        const m = new T.Mesh(jg, pad ? glove : skin);
        m.scale.setScalar(pad ? 0.021 : i === 0 ? 0.022 : 0.0125);
        g.add(m);
        joints.push(m);
      }
      const bones = [];
      const add = (a, b, r, mat) => { const m = this.limb(r, mat); g.add(m); bones.push({ a, b, m }); };
      for (const [a, b] of root.HAND_BONES || []) add(a, b, 0.0115, skin);
      for (const [a, b] of [[0, 9], [0, 13], [0, 5]]) add(a, b, 0.017, skin); // 손바닥을 채운다
      for (const [a, b] of [[5, 9], [9, 13], [13, 17]]) add(a, b, 0.02, glove); // 글러브 패드
      return { g, joints, bones, pts: joints.map(() => new T.Vector3()) };
    }

    // ---------- 설정 ----------
    setAssist(a) {
      this.mapper.assist = a;
      this.combat.assist = a;
    }
    setOppDist(d) {
      this.combat.oppDist = d;
    }
    setSensitivity(v) {
      this.detector.sensitivity = v;
    }
    setStance(s) {
      this.detector.stance = s;
    }
    setAspect(a) {
      this.detector.aspect = a;
      this.mapper.aspect = a;
    }
    recenter() {
      this.detector.reset();
      this.mapper.reset();
      this.combat.prev = {};
      this.combat.trail = {};
      this.targets = null;
    }
    resize() {
      const c = this.renderer.domElement;
      const w = c.clientWidth || 1280, h = c.clientHeight || 720;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }

    // ---------- 추적 프레임 처리 ----------
    onPose(lm, world, t, hands) {
      const r = this.detector.update(lm, world, t);
      for (const e of r.events) {
        this.combat.noteStrike(e);
        this.ui.move(`${SIDE[e.side]}${e.type.endsWith('kick') ? '발' : '손'} ${root.MoveDetector.LABELS[e.type]}`);
      }
      this.ui.states(r.state);
      const o = this.mapper.update(lm, world, t, hands);
      if (!o) return;
      if (this.koT < 0) {
        this.combat.applyAssist(o.limbs, t);
        for (const h of this.combat.update(o.limbs, t)) this.onHit(h);
      }
      this.targets = o;
    }

    onHit(h) {
      const st = this.stats;
      st.hits++;
      st.damage += h.damage;
      st.best = Math.max(st.best, h.damage);
      const part = h.zone === 'head' ? 'head' : 'body';
      const rig = this.rig[part];
      const k = Math.min(1, h.damage / 20);
      // 맞은 방향으로 밀린다
      const lp = this.targets && this.targets.limbs[h.limb];
      const vx = lp ? lp.vel.x : 0, vy = lp ? lp.vel.y : 0;
      const n = Math.hypot(vx, vy) || 1;
      rig.vx += (vx / n) * (Math.abs(vx) > 1.5 ? 1 : 0.3) * 9 * k;
      rig.vy += 7 * k + Math.max(0, vy / n) * 3 * k;
      this.rig.flash[part] = 1;
      this.shake = Math.max(this.shake, 0.012 + 0.02 * k);
      this.spark(h.point);
      this.thud(k, h.zone === 'head');
      this.ui.health(this.combat.health / this.combat.maxHealth);
      this.ui.hit({ damage: h.damage, zone: h.zoneLabel, type: h.open ? '손바닥' : h.type ? root.MoveDetector.LABELS[h.type] : null, speed: h.speed, screen: this.project(h.point) });
      if (h.ko) {
        st.ko++;
        this.koT = 0;
        this.ui.ko(true);
      }
      this.ui.stats(st);
    }

    project(p) {
      const v = this.tmpV.set(p.x, p.y + EYE, p.z).project(this.camera);
      return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
    }

    spark(p) {
      const s = this.sparks.sort((a, b) => b.t - a.t)[0];
      s.t = 0;
      s.m.position.set(p.x, p.y + EYE, p.z + 0.05);
      s.m.visible = true;
    }

    thud(k, head) {
      try {
        const AC = root.AudioContext || root.webkitAudioContext;
        if (!AC) return;
        const ac = (this.audio = this.audio || new AC());
        if (ac.state === 'suspended') ac.resume();
        const now = ac.currentTime;
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(head ? 170 : 110, now);
        o.frequency.exponentialRampToValueAtTime(45, now + 0.12);
        g.gain.setValueAtTime(0.25 + 0.5 * k, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        o.connect(g).connect(ac.destination);
        o.start(now);
        o.stop(now + 0.2);
        const len = Math.floor(ac.sampleRate * 0.06), buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
        const nz = ac.createBufferSource(), ng = ac.createGain();
        nz.buffer = buf;
        ng.gain.value = 0.15 + 0.3 * k;
        nz.connect(ng).connect(ac.destination);
        nz.start(now);
      } catch (e) { /* 소리는 없어도 된다 */ }
    }

    // ---------- 그리기 ----------
    frame(now) {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.clock.last) / 1000));
      this.clock.last = now;
      const tt = now / 1000;
      const o = this.targets;
      const follow = 1 - Math.exp(-dt * 32); // 추적 프레임 사이를 부드럽게 잇는다

      // 내 시점
      const cam = this.camera;
      const hx = o ? o.head.x : 0, hy = o ? o.head.y : 0, hz = o ? o.head.z : 0;
      cam.position.x += (hx - cam.position.x) * follow;
      cam.position.y += (EYE + hy - cam.position.y) * follow;
      // 시점은 눈보다 조금 뒤에 둔다: 얼굴 가까이 올린 글러브가 화면을 다 가리지 않게
      cam.position.z += (hz + CAM_BACK - cam.position.z) * follow;
      this.shake *= Math.exp(-dt * 14);
      // 고개를 돌리거나 기울이면 시점도 같이 움직인다 (화면을 계속 봐야 하므로 실제보다 조금 크게)
      const hr = (o && o.headRot) || { yaw: 0, pitch: 0, roll: 0 };
      const rot = this.camRot;
      rot.yaw += (hr.yaw * 1.4 - rot.yaw) * follow;
      rot.pitch += (hr.pitch * 1.4 - rot.pitch) * follow;
      rot.roll += (hr.roll * 0.8 - rot.roll) * follow;
      cam.rotation.set(-rot.pitch + (Math.random() - 0.5) * this.shake, rot.yaw + (Math.random() - 0.5) * this.shake, rot.roll - cam.position.x * 0.25);

      // 내 손과 발
      for (const key in this.me) {
        const m = this.me[key], l = o && o.limbs[key];
        const show = !!(l && l.visible && (l.arm || l.pos.y > -EYE + 0.3));
        m.end.visible = m.seg.visible = m.seg2.visible = m.joint.visible = show;
        if (!show) { m.has = false; if (m.hand) m.hand.g.visible = false; continue; }
        const tp = this.tmpV.set(l.pos.x, l.pos.y + EYE, l.pos.z);
        if (!m.has) m.pos.copy(tp); else m.pos.lerp(tp, follow);
        const tm = this.tmpV.set(l.mid.x, l.mid.y + EYE, l.mid.z);
        if (!m.has) m.mid.copy(tm); else m.mid.lerp(tm, follow);
        const tr = this.tmpV.set(l.root.x, l.root.y + EYE, l.root.z);
        if (!m.has) m.root.copy(tr); else m.root.lerp(tr, follow);
        m.has = true;
        // 어깨-팔꿈치-손목(골반-무릎-발목)을 따로 그려서 관절이 꺾이는 게 보이게 한다
        this.setLimb(m.seg2, m.root, m.mid);
        m.joint.position.copy(m.mid);
        m.end.position.copy(m.pos);
        this.setLimb(m.seg, m.mid, m.pos);
        m.end.quaternion.copy(m.seg.quaternion);
        if (!l.arm) m.end.rotateX(Math.PI / 2);
        if (m.hand) {
          const f = l.fingers;
          m.hand.g.visible = !!f;
          m.end.visible = !f; // 손가락을 못 잡으면 주먹 쥔 글러브로 보여 준다
          if (f) {
            for (let i = 0; i < 21; i++) {
              m.hand.pts[i].set(m.pos.x + f[i].x, m.pos.y + f[i].y, m.pos.z + f[i].z);
              m.hand.joints[i].position.copy(m.hand.pts[i]);
            }
            for (const b of m.hand.bones) this.setLimb(b.m, m.hand.pts[b.a], m.hand.pts[b.b]);
          }
        }
      }

      // 상대
      const opp = this.opp, rig = this.rig;
      const sway = Math.sin(tt * 0.9) * 0.025, bob = Math.sin(tt * 2.2) * 0.012;
      opp.position.z += (-this.combat.oppDist - opp.position.z) * Math.min(1, dt * 8);
      for (const part of ['head', 'body']) {
        const r = rig[part];
        // 스프링: 밀렸다가 제자리로 돌아온다
        r.vx += (-90 * r.x - 11 * r.vx) * dt;
        r.vy += (-90 * r.y - 11 * r.vy) * dt;
        r.x += r.vx * dt;
        r.y += r.vy * dt;
        rig.flash[part] = Math.max(0, rig.flash[part] - dt * 6);
        this.flashMats[part].emissive.setRGB(rig.flash[part] * 0.9, rig.flash[part] * 0.1, rig.flash[part] * 0.05);
      }
      if (this.koT >= 0) {
        this.koT += dt;
        const k = Math.min(1, this.koT / 0.7);
        opp.rotation.x = -1.5 * k * k;
        opp.position.y = 0.12 * k;
        if (this.koT > 3.2) {
          this.koT = -1;
          this.combat.health = this.combat.maxHealth;
          opp.rotation.x = 0;
          opp.position.y = 0;
          this.ui.health(1);
          this.ui.ko(false);
        }
      } else {
        opp.position.x = sway;
        opp.position.y = bob;
      }
      this.oppUpper.rotation.set(-rig.body.y * 0.25, 0, -rig.body.x * 0.22);
      this.oppHead.rotation.set(-rig.head.y * 0.6, rig.head.x * 0.7, -rig.head.x * 0.45);
      this.oppHead.position.x = rig.head.x * 0.08;
      this.combat.offset = { x: this.koT >= 0 ? 0 : sway, y: this.koT >= 0 ? 0 : bob, z: 0 };

      for (const s of this.sparks) {
        if (s.t >= 1) { s.m.visible = false; continue; }
        s.t += dt * 5;
        s.m.scale.setScalar(1 + s.t * 3);
        s.m.material.opacity = Math.max(0, 1 - s.t);
        s.m.quaternion.copy(cam.quaternion);
      }
      this.renderer.render(this.scene, cam);
    }
  }

  root.FightGame = FightGame;
})(window);
