// 경기장 배경: 케이지, 매트, 무대, 관중석, 전광판, 조명.
// 실제 단체의 이름이나 로고는 쓰지 않고, 리그 이름은 "PFC"로 꾸몄다.
// 사용: const arena = buildArena(THREE, scene);  매 프레임 arena.update(초, 상대 위치)
(function (root) {
  'use strict';

  const CZ = -0.6;      // 케이지 중심 (게임 좌표 z)
  const R = 4.6;        // 케이지 반지름
  const STAGE_H = 1.2;  // 무대 높이 (경기장 바닥은 y = -1.2)
  const LEAGUE = 'PFC';
  const LEAGUE_LONG = 'PFC FIGHT NIGHT';
  const SPONSORS = ['HEXA ENERGY', 'NORDWIND', 'KRONA', 'PIXEL GYM', 'ORBIT TV', 'BLAZE GEAR'];

  function rnd(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function canvasTex(T, w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  function octPath(g, cx, cy, r) {
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      g[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    g.closePath();
  }

  // ---------- 텍스처 ----------
  function matTexture(T) {
    return canvasTex(T, 1024, 1024, function (g) {
      const rr = rnd(7);
      g.fillStyle = '#16181c';
      g.fillRect(0, 0, 1024, 1024);
      // 캔버스 천
      const grad = g.createRadialGradient(512, 512, 60, 512, 512, 520);
      grad.addColorStop(0, '#7d8791');
      grad.addColorStop(1, '#59626c');
      octPath(g, 512, 512, 512);
      g.fillStyle = grad;
      g.fill();
      // 얼룩과 닳은 자국
      for (let i = 0; i < 2600; i++) {
        const a = rr() * 6.283, r = Math.sqrt(rr()) * 500;
        g.fillStyle = rr() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.04)';
        g.beginPath();
        g.arc(512 + Math.cos(a) * r, 512 + Math.sin(a) * r, 1 + rr() * 5, 0, 6.283);
        g.fill();
      }
      for (let i = 0; i < 26; i++) {
        const a = rr() * 6.283, r = Math.sqrt(rr()) * 420;
        g.fillStyle = 'rgba(30,20,20,0.06)';
        g.beginPath();
        g.ellipse(512 + Math.cos(a) * r, 512 + Math.sin(a) * r, 20 + rr() * 50, 10 + rr() * 26, rr() * 3, 0, 6.283);
        g.fill();
      }
      // 가장자리 띠
      octPath(g, 512, 512, 498);
      g.strokeStyle = '#101114';
      g.lineWidth = 28;
      g.stroke();
      octPath(g, 512, 512, 474);
      g.strokeStyle = '#c8402f';
      g.lineWidth = 8;
      g.stroke();
      // 중앙 로고 (PFC)
      g.save();
      g.translate(512, 512);
      octPath(g, 0, 0, 170);
      g.fillStyle = 'rgba(12,13,16,0.9)';
      g.fill();
      octPath(g, 0, 0, 170);
      g.strokeStyle = '#d9b24a'; g.lineWidth = 6;
      g.stroke();
      octPath(g, 0, 0, 154);
      g.strokeStyle = 'rgba(217,178,74,0.45)'; g.lineWidth = 2;
      g.stroke();
      g.fillStyle = '#f4f5f7';
      g.textAlign = 'center';
      g.font = '900 128px "Arial Black", Arial, sans-serif';
      g.fillText('PFC', 0, 34);
      g.fillStyle = '#d9b24a';
      g.fillRect(-118, 54, 236, 6);
      g.font = '700 20px Arial, sans-serif';
      g.fillText('FIGHTING CHAMPIONSHIP', 0, 88);
      g.restore();
      // 매트 위 광고
      const spots = [[512, 250, 0], [512, 790, 0], [250, 512, -Math.PI / 2], [774, 512, Math.PI / 2]];
      spots.forEach(function (p, i) {
        g.save();
        g.translate(p[0], p[1]); g.rotate(p[2]);
        g.fillStyle = 'rgba(245,246,248,0.78)';
        g.font = '900 44px Arial, sans-serif';
        g.textAlign = 'center';
        g.fillText(SPONSORS[i], 0, 16);
        g.restore();
      });
      // 시작 위치 표시
      g.fillStyle = 'rgba(200,64,47,0.75)'; g.fillRect(486, 690, 52, 8);
      g.fillStyle = 'rgba(52,104,200,0.75)'; g.fillRect(486, 326, 52, 8);
    });
  }

  function fenceTexture(T) {
    const t = canvasTex(T, 64, 64, function (g) {
      g.strokeStyle = 'rgba(14,15,18,0.95)';
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(0, 32); g.lineTo(32, 0); g.lineTo(64, 32); g.lineTo(32, 64); g.closePath();
      g.stroke();
      g.strokeStyle = 'rgba(150,158,170,0.55)';
      g.lineWidth = 1.5;
      g.stroke();
    });
    t.wrapS = t.wrapT = T.RepeatWrapping;
    return t;
  }

  function padTexture(T, i) {
    return canvasTex(T, 512, 32, function (g, w, h) {
      g.fillStyle = '#0e0f12';
      g.fillRect(0, 0, w, h);
      g.fillStyle = i % 2 ? '#d9b24a' : '#f4f5f7';
      g.font = '900 22px Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(i % 2 ? LEAGUE_LONG : SPONSORS[i % SPONSORS.length], w / 2, h / 2 + 1);
    });
  }

  function apronTexture(T) {
    const t = canvasTex(T, 2048, 256, function (g, w, h) {
      g.fillStyle = '#0c0d10';
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 8; i++) {
        const x = i * 256;
        g.fillStyle = i % 2 ? '#15171c' : '#101216';
        g.fillRect(x + 6, 16, 244, 224);
        g.fillStyle = i % 2 ? '#d9b24a' : '#ffffff';
        g.textAlign = 'center';
        g.font = '900 ' + (i % 2 ? 84 : 34) + 'px "Arial Black", Arial, sans-serif';
        g.fillText(i % 2 ? LEAGUE : SPONSORS[(i / 2) % SPONSORS.length | 0], x + 128, i % 2 ? 158 : 140, 232);
        g.fillStyle = '#c8402f';
        g.fillRect(x + 6, 226, 244, 14);
      }
    });
    return t;
  }

  function crowdTexture(T, seed, rows) {
    const t = canvasTex(T, 2048, 512, function (g, w, h) {
      const rr = rnd(seed);
      const shirts = ['#3a3f4a', '#2b2f38', '#4a3232', '#2f3d52', '#55504a', '#6a2a2a', '#283a30', '#777c86', '#1d1f24', '#8a7a52'];
      const skins = ['#c9a184', '#a9795a', '#e0bfa3', '#7a543c', '#d2ac8e'];
      g.fillStyle = '#07080b';
      g.fillRect(0, 0, w, h);
      const rh = h / rows, sw = rh * 0.95;
      // 위쪽 줄부터 그려서 앞줄이 뒷줄을 가리게 한다
      for (let r = 0; r < rows; r++) {
        const y0 = r * rh;
        g.fillStyle = 'rgba(0,0,0,0.5)';
        g.fillRect(0, y0 + rh * 0.86, w, rh * 0.14); // 계단
        const off = (r % 2) * sw * 0.5;
        for (let x = -sw; x < w + sw; x += sw) {
          if (rr() < 0.06) continue; // 빈자리
          const cx = x + off + (rr() - 0.5) * 3, cy = y0 + rh * 0.36 + (rr() - 0.5) * 3;
          const up = rr() < 0.08; // 일어나서 손 든 사람
          g.fillStyle = shirts[(rr() * shirts.length) | 0];
          g.beginPath();
          g.ellipse(cx, cy + rh * 0.42, sw * 0.42, rh * 0.34, 0, 0, 6.283);
          g.fill();
          if (up) {
            g.fillRect(cx - sw * 0.4, cy - rh * 0.3, 3, rh * 0.5);
            g.fillRect(cx + sw * 0.4 - 3, cy - rh * 0.3, 3, rh * 0.5);
          }
          g.fillStyle = skins[(rr() * skins.length) | 0];
          g.beginPath();
          g.arc(cx, cy, rh * 0.2, 0, 6.283);
          g.fill();
          if (rr() < 0.7) { // 머리카락
            g.fillStyle = rr() < 0.75 ? '#17130f' : '#6b5335';
            g.beginPath();
            g.arc(cx, cy - rh * 0.05, rh * 0.2, Math.PI, 0);
            g.fill();
          }
        }
      }
      // 조명이 케이지 쪽에만 있어서 관중은 어둡다
      const sh = g.createLinearGradient(0, 0, 0, h);
      sh.addColorStop(0, 'rgba(4,5,8,0.72)');
      sh.addColorStop(1, 'rgba(4,5,8,0.38)');
      g.fillStyle = sh;
      g.fillRect(0, 0, w, h);
    });
    t.wrapS = T.RepeatWrapping;
    return t;
  }

  function ribbonTexture(T) {
    const t = canvasTex(T, 2048, 64, function (g, w, h) {
      g.fillStyle = '#05070c';
      g.fillRect(0, 0, w, h);
      const items = [LEAGUE, SPONSORS[0], LEAGUE_LONG, SPONSORS[1], LEAGUE, SPONSORS[2], 'MAIN EVENT', SPONSORS[3]];
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '900 38px Arial, sans-serif';
      items.forEach(function (s, i) {
        g.fillStyle = i % 2 ? '#e9ebef' : '#d9b24a';
        g.fillText(s, i * 256 + 128, 34, 236);
      });
      // LED 점 무늬
      g.fillStyle = 'rgba(0,0,0,0.28)';
      for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
    });
    t.wrapS = T.RepeatWrapping;
    return t;
  }

  function screenTexture(T) {
    return canvasTex(T, 1024, 512, function (g, w, h) {
      const bg = g.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#3a0f0c');
      bg.addColorStop(0.5, '#0a0b10');
      bg.addColorStop(1, '#0c1d3d');
      g.fillStyle = bg;
      g.fillRect(0, 0, w, h);
      g.textAlign = 'center';
      g.fillStyle = '#d9b24a';
      g.font = '900 64px "Arial Black", Arial, sans-serif';
      g.fillText(LEAGUE_LONG, w / 2, 90);
      g.fillStyle = '#ffffff';
      g.font = '900 150px Arial, sans-serif';
      g.fillText('VS', w / 2, 320);
      g.font = '900 76px Arial, sans-serif';
      g.fillStyle = '#ff6a50';
      g.fillText('YOU', 220, 300);
      g.fillStyle = '#6aa8ff';
      g.fillText('M. STEEL', 800, 300, 400);
      g.font = '700 30px Arial, sans-serif';
      g.fillStyle = '#d7dae0';
      g.fillText('RED CORNER', 220, 350);
      g.fillText('BLUE CORNER', 800, 350);
      g.font = '900 44px Arial, sans-serif';
      g.fillStyle = '#ffffff';
      g.fillText('MAIN EVENT  ·  ROUND 1', w / 2, 450);
      g.fillStyle = 'rgba(0,0,0,0.22)';
      for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
    });
  }

  function beamTexture(T) {
    return canvasTex(T, 8, 128, function (g, w, h) {
      const gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, 'rgba(255,255,255,0.9)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
    });
  }

  // ---------- 조립 ----------
  root.buildArena = function (T, scene) {
    const G = new T.Group();
    G.position.z = CZ;
    scene.add(G);
    const rr = rnd(99);
    const FLOOR_Y = -STAGE_H;

    // 조명: 케이지 위는 밝고 고르게, 관중석은 어둡게 (실제 중계 화면처럼)
    scene.add(new T.HemisphereLight(0xdfe8ff, 0x2a2c33, 0.4));
    const key = new T.SpotLight(0xfff6ea, 55, 18, 0.85, 0.6, 1.2);
    key.position.set(1.6, 6.4, 2.6);
    key.target.position.set(0, 0.6, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 14;
    key.shadow.focus = 0.45; // 그림자 지도를 선수 주변에 집중해 촘촘하게
    key.shadow.bias = -0.004;
    key.shadow.normalBias = 0.03; // 그림자 얼룩(점무늬) 방지
    key.shadow.radius = 4;
    key.shadow.intensity = 0.55; // 가드를 올린 팔 그림자가 가슴에 얼룩처럼 짙게 지지 않게
    G.add(key, key.target);
    // 위에서 내리쬐는 보조 조명 (그림자 없음)
    [[-3.2, 6.4, 1.2, 16], [0, 6.4, -3.6, 26], [3.4, 6.4, -1.4, 12]].forEach(function (p) {
      const l = new T.SpotLight(0xf2f6ff, p[3], 18, 0.9, 0.7, 1.2);
      l.position.set(p[0], p[1], p[2]);
      l.target.position.set(0, 0.8, 0);
      G.add(l, l.target);
    });

    // 매트
    const floor = new T.Mesh(new T.CircleGeometry(R, 8, Math.PI / 8), new T.MeshStandardMaterial({ map: matTexture(T), roughness: 0.92 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    G.add(floor);

    // 상대 발밑 그림자
    const shTex = canvasTex(T, 64, 64, function (g) {
      const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
      gr.addColorStop(0, 'rgba(0,0,0,0.6)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 64, 64);
    });
    const shadow = new T.Mesh(new T.PlaneGeometry(1.1, 0.8), new T.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false, opacity: 0.45 }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.006;
    scene.add(shadow);

    // 철망, 기둥, 보호대
    const side = 2 * R * Math.sin(Math.PI / 8);
    const FH = 1.8;
    const ftex = fenceTexture(T);
    ftex.repeat.set(side / 0.1, FH / 0.1);
    const fmat = new T.MeshBasicMaterial({ map: ftex, transparent: true, side: T.DoubleSide, opacity: 0.8, depthWrite: false });
    const black = new T.MeshStandardMaterial({ color: 0x0e0f12, roughness: 0.55 });
    const redPad = new T.MeshStandardMaterial({ color: 0xb53a2b, roughness: 0.6 });
    const bluePad = new T.MeshStandardMaterial({ color: 0x2a55b0, roughness: 0.6 });
    const postGeo = new T.CylinderGeometry(0.1, 0.1, FH + 0.12, 12);
    const railGeo = new T.BoxGeometry(side - 0.16, 0.16, 0.16);
    let door = null;
    for (let i = 0; i < 8; i++) {
      const a0 = (i / 8) * Math.PI * 2 + Math.PI / 8, a1 = a0 + Math.PI / 4;
      const x0 = Math.cos(a0) * R, z0 = Math.sin(a0) * R, x1 = Math.cos(a1) * R, z1 = Math.sin(a1) * R;
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
      const panel = new T.Mesh(new T.PlaneGeometry(side, FH), fmat);
      panel.position.set(mx, FH / 2, mz);
      panel.lookAt(0, FH / 2, 0);
      panel.renderOrder = 2;
      if (i === 1) {
        // 내 쪽(+z) 면은 문: 왼쪽 기둥을 축으로 바깥쪽으로 열린다
        door = new T.Group();
        door.position.set(x1, 0, z1);
        G.add(door);
        panel.position.set(mx - x1, FH / 2, mz - z1);
        door.add(panel);
      } else G.add(panel);
      // 내 뒤쪽 모서리는 빨강, 상대 뒤쪽 모서리는 파랑
      const post = new T.Mesh(postGeo, z0 > 3 ? redPad : z0 < -3 ? bluePad : black);
      post.position.set(x0, (FH + 0.12) / 2, z0);
      G.add(post);
      const padMat = new T.MeshStandardMaterial({ map: padTexture(T, i), roughness: 0.6 });
      const top = new T.Mesh(railGeo, [black, black, black, black, padMat, padMat]);
      top.position.set(mx, FH + 0.04, mz);
      top.lookAt(0, FH + 0.04, 0);
      G.add(top);
      const bottom = new T.Mesh(railGeo, black);
      bottom.position.set(mx, 0.08, mz);
      bottom.lookAt(0, 0.08, 0);
      G.add(bottom);
    }

    // 무대 (케이지 바깥 통로와 옆면 광고)
    const walk = new T.Mesh(new T.RingGeometry(R, R + 0.75, 8, 1, Math.PI / 8), new T.MeshStandardMaterial({ color: 0x17191e, roughness: 0.8 }));
    walk.rotation.x = -Math.PI / 2;
    walk.position.y = -0.01;
    G.add(walk);
    const apron = new T.Mesh(
      new T.CylinderGeometry(R + 0.75, R + 0.95, STAGE_H, 8, 1, true),
      new T.MeshBasicMaterial({ map: apronTexture(T) }));
    apron.rotation.y = Math.PI / 8;
    apron.position.y = -STAGE_H / 2;
    G.add(apron);

    // 경기장 바닥
    const ground = new T.Mesh(new T.CircleGeometry(12, 48), new T.MeshStandardMaterial({ color: 0x0d0e12, roughness: 0.95 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = FLOOR_Y;
    G.add(ground);

    // 실사 질감 (Poly Haven, CC0): 매트 천 결, 패드 가죽 결, 바닥 콘크리트, 주변 반사. 못 불러오면 예전 그대로 보인다
    try {
      const TL = new T.TextureLoader();
      const ld = function (f, rx, ry, cb) { TL.load('tex/' + f, function (t) { t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 4; cb(t); }, undefined, function () { /* 없어도 된다 */ }); };
      ld('canvas_n.jpg', 16, 16, function (t) { floor.material.normalMap = t; floor.material.normalScale = new T.Vector2(0.45, 0.45); floor.material.needsUpdate = true; });
      ld('canvas_r.jpg', 16, 16, function (t) { floor.material.roughnessMap = t; floor.material.roughness = 1; floor.material.needsUpdate = true; });
      ld('leather_n.jpg', 5, 1, function (t) { [black, redPad, bluePad].forEach(function (m) { m.normalMap = t; m.normalScale = new T.Vector2(0.7, 0.7); m.needsUpdate = true; }); });
      ld('concrete_n.jpg', 14, 14, function (t) { ground.material.normalMap = t; ground.material.needsUpdate = true; const t2 = t.clone(); t2.repeat.set(10, 2); t2.needsUpdate = true; walk.material.normalMap = t2; walk.material.needsUpdate = true; });
      ld('concrete_d.jpg', 14, 14, function (t) { t.colorSpace = T.SRGBColorSpace; ground.material.map = t; ground.material.color.setHex(0x3a3c44); ground.material.needsUpdate = true; });
      TL.load('tex/env.jpg', function (t) { t.mapping = T.EquirectangularReflectionMapping; t.colorSpace = T.SRGBColorSpace; scene.environment = t; scene.environmentIntensity = 0.32; }, undefined, function () { /* */ });
    } catch (e) { /* 질감 없이도 돈다 */ }

    // 케이지 옆 심판석과 중계석
    const deskMat = new T.MeshStandardMaterial({ color: 0x14161b, roughness: 0.7 });
    const glow = new T.MeshBasicMaterial({ color: 0x8fc4ff });
    [0, Math.PI / 2, Math.PI, -Math.PI / 2].forEach(function (a, i) {
      const d = new T.Group();
      const table = new T.Mesh(new T.BoxGeometry(2.6, 0.75, 0.6), deskMat);
      table.position.y = 0.375;
      d.add(table);
      for (let k = -1; k <= 1; k++) {
        const mon = new T.Mesh(new T.BoxGeometry(0.42, 0.26, 0.03), glow);
        mon.position.set(k * 0.75, 0.9, 0.05);
        mon.rotation.x = -0.25;
        d.add(mon);
      }
      d.position.set(Math.sin(a) * 6.5, FLOOR_Y, Math.cos(a) * 6.5);
      d.rotation.y = a;
      G.add(d);
    });

    // 케이지 주변 바닥 좌석 관중 (머리와 몸통을 한 번에 그린다)
    const N = 420;
    const heads = new T.InstancedMesh(new T.SphereGeometry(0.11, 8, 6), new T.MeshStandardMaterial({ roughness: 0.9 }), N);
    const bodies = new T.InstancedMesh(new T.CapsuleGeometry(0.2, 0.34, 2, 8), new T.MeshStandardMaterial({ roughness: 0.95 }), N);
    const m4 = new T.Matrix4(), col = new T.Color();
    const shirts = [0x3a3f4a, 0x2b2f38, 0x4a3232, 0x2f3d52, 0x55504a, 0x6a2a2a, 0x283a30, 0x777c86, 0x1d1f24];
    const skins = [0xc9a184, 0xa9795a, 0xe0bfa3, 0x7a543c];
    let n = 0;
    for (let ring = 0; ring < 5 && n < N; ring++) {
      const rad = 7.4 + ring * 0.8, cnt = Math.floor((2 * Math.PI * rad) / 0.62);
      for (let k = 0; k < cnt && n < N; k++) {
        if (rr() < 0.07) continue;
        const a = (k / cnt) * Math.PI * 2 + ring * 0.37;
        const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
        if (Math.abs(x) < 1.7 && z > 0) continue; // 선수 입장 통로 자리는 비운다
        const y = FLOOR_Y + 0.62 + ring * 0.2 + rr() * 0.08; // 뒤로 갈수록 조금씩 높다
        m4.makeTranslation(x, y, z);
        bodies.setMatrixAt(n, m4);
        bodies.setColorAt(n, col.setHex(shirts[(rr() * shirts.length) | 0]).multiplyScalar(0.55));
        m4.makeTranslation(x, y + 0.5, z);
        heads.setMatrixAt(n, m4);
        heads.setColorAt(n, col.setHex(skins[(rr() * skins.length) | 0]).multiplyScalar(0.5));
        n++;
      }
    }
    heads.count = bodies.count = n;
    G.add(heads, bodies);

    // 관중석 (아래층, 위층)
    function bowl(r0, y0, r1, y1, seed, rows, rep) {
      const tex = crowdTexture(T, seed, rows);
      tex.repeat.x = rep;
      const m = new T.Mesh(
        new T.CylinderGeometry(r1, r0, y1 - y0, 64, 1, true),
        new T.MeshBasicMaterial({ map: tex, side: T.BackSide }));
      m.position.y = (y0 + y1) / 2;
      G.add(m);
      return m;
    }
    const B0 = 11.5, B1 = 21, B2 = 29;
    bowl(B0, FLOOR_Y + 1.4, B1, 6.6, 11, 14, 6);
    bowl(B1 + 0.6, 8.2, B2, 13.8, 23, 12, 8);

    // LED 띠 전광판 (글자가 흐른다)
    const rib = ribbonTexture(T);
    rib.repeat.x = -3; // 안쪽에서 보므로 좌우를 뒤집는다
    const ribbonMat = new T.MeshBasicMaterial({ map: rib, side: T.BackSide, fog: false });
    const lowRibbon = new T.Mesh(new T.CylinderGeometry(B0, B0, 1.4, 64, 1, true), ribbonMat);
    lowRibbon.position.y = FLOOR_Y + 0.7;
    const midRibbon = new T.Mesh(new T.CylinderGeometry(B1 + 0.3, B1 + 0.3, 1.6, 64, 1, true), ribbonMat);
    midRibbon.position.y = 7.4;
    G.add(lowRibbon, midRibbon);

    // 대형 화면
    const stex = screenTexture(T);
    const smat = new T.MeshBasicMaterial({ map: stex, fog: false });
    const frameMat = new T.MeshBasicMaterial({ color: 0x050608 });
    [Math.PI, Math.PI * 0.62, -Math.PI * 0.62, 0].forEach(function (a) {
      const g2 = new T.Group();
      const fr = new T.Mesh(new T.PlaneGeometry(9.6, 4.9), frameMat);
      const sc = new T.Mesh(new T.PlaneGeometry(9.2, 4.5), smat);
      sc.position.z = 0.02;
      g2.add(fr, sc);
      g2.position.set(Math.sin(a) * (B2 - 0.6), 17, Math.cos(a) * (B2 - 0.6));
      g2.lookAt(0, 6, 0);
      G.add(g2);
    });
    // 케이지 바로 위 4면 전광판 (고개를 들면 보인다)
    const cube = new T.Mesh(new T.BoxGeometry(3.6, 1.8, 3.6), [smat, smat, frameMat, frameMat, smat, smat]);
    cube.position.y = 8.2;
    G.add(cube);

    // 천장 조명 트러스
    const truss = new T.Mesh(new T.TorusGeometry(5.4, 0.09, 6, 8), new T.MeshBasicMaterial({ color: 0x1c1f26 }));
    truss.rotation.x = Math.PI / 2;
    truss.rotation.z = Math.PI / 8;
    truss.position.y = 6.6;
    const truss2 = truss.clone();
    truss2.scale.setScalar(0.5);
    G.add(truss, truss2);
    const lampGeo = new T.SphereGeometry(0.13, 8, 6);
    const lamps = new T.InstancedMesh(lampGeo, new T.MeshBasicMaterial({ color: 0xfff6dd, fog: false }), 24);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2, rad = i % 3 === 0 ? 2.6 : 5.3;
      m4.makeTranslation(Math.cos(a) * rad, 6.48, Math.sin(a) * rad);
      lamps.setMatrixAt(i, m4);
    }
    G.add(lamps);

    // 관중석 위에서 움직이는 조명 줄기
    const btex = beamTexture(T);
    const beams = [];
    const beamGeo = new T.CylinderGeometry(0.15, 1.5, 16, 12, 1, true);
    beamGeo.translate(0, -8, 0); // 위쪽 끝을 회전 중심으로
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      const b = new T.Mesh(beamGeo, new T.MeshBasicMaterial({
        map: btex, color: i % 2 ? 0x6aa8ff : 0xffd9a0, transparent: true, opacity: 0.1,
        blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false }));
      b.position.set(Math.cos(a) * 17, 15.5, Math.sin(a) * 17);
      b.userData = { a: a, ph: i * 1.7 };
      G.add(b);
      beams.push(b);
    }

    // 관중석 휴대폰 불빛 (두 묶음이 번갈아 반짝인다)
    function flashes(count, seed) {
      const r2 = rnd(seed), pts = [];
      for (let i = 0; i < count; i++) {
        const a = r2() * Math.PI * 2, upper = r2() < 0.4, k = r2();
        const rad = upper ? B1 + 0.6 + k * (B2 - B1 - 0.6) : B0 + k * (B1 - B0);
        const y = upper ? 8.2 + k * 5.6 : FLOOR_Y + 1.4 + k * (6.6 - FLOOR_Y - 1.4);
        pts.push(Math.cos(a) * (rad - 0.15), y + 0.1, Math.sin(a) * (rad - 0.15));
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
      const p = new T.Points(geo, new T.PointsMaterial({ color: 0xffffff, size: 0.16, fog: false, transparent: true, opacity: 0.8, depthWrite: false }));
      G.add(p);
      return p;
    }
    const fl = [flashes(90, 5), flashes(90, 6), flashes(90, 8)];

    return {
      group: G,
      key: key,
      door: door,
      update: function (t, oppPos) {
        rib.offset.x = (t * 0.02) % 1;
        for (let i = 0; i < fl.length; i++) {
          const v = Math.sin(t * (2.1 + i * 0.9) + i * 2.1);
          fl[i].material.opacity = v > 0.2 ? 0.25 + 0.6 * v : 0.08;
        }
        for (const b of beams) {
          const u = b.userData;
          b.rotation.set(0, 0, 0);
          b.rotateY(-u.a + Math.PI / 2);
          b.rotateX(0.75 + 0.35 * Math.sin(t * 0.5 + u.ph));
          b.rotateZ(0.5 * Math.sin(t * 0.33 + u.ph * 1.3));
        }
        if (oppPos) shadow.position.set(oppPos.x, 0.006, oppPos.z);
      }
    };
  };
})(typeof window !== 'undefined' ? window : this);
