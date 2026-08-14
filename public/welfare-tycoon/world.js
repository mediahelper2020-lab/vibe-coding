/* =========================================================
 * 마을 사회복지 타이쿤 — 3D 월드 (three.js)
 * 그라데이션 하늘, 결이 있는 지형, 인도가 있는 도로,
 * 디테일한 복지시설, 가로등·화단·연못, 걸어다니는 주민
 * ========================================================= */
'use strict';

const World = (() => {

  const GRID = 20;      // 20x20 타일
  const TILE = 4;       // 타일 한 변(월드 단위)
  const HALF = GRID * TILE / 2;

  let renderer, scene, camera, raycaster, groundMesh;
  let tiles = [];              // 'grass'|'road'|'house'|'tree'|'building'|'water'
  let buildingMeshes = {};     // instId -> THREE.Group
  let decorMeshes = {};        // 'x,z' -> 장식(나무/화단) 메시
  let ghost = null, ghostDef = null, ghostValid = false, ghostTile = null;
  let hoverRing = null, hoveredInstId = null;
  let villagers = [];
  let clouds = [];
  let cbs = {};
  let mode = { type: 'none', defId: null };
  const pointer = new THREE.Vector2(-10, -10);

  // 궤도 카메라
  const cam = { theta: Math.PI * 0.75, phi: 0.88, radius: 62, target: new THREE.Vector3(0, 0, 2) };
  const camGoal = { theta: cam.theta, phi: cam.phi, radius: cam.radius, target: cam.target.clone() };
  let dragging = null;

  const rand = (a, b) => a + Math.random() * (b - a);
  const irand = (a, b) => Math.floor(rand(a, b + 1));
  const tileCenter = (ix, iz, size = 1) =>
    new THREE.Vector3((ix + size / 2) * TILE - HALF, 0, (iz + size / 2) * TILE - HALF);

  /* =========================================================
   * 절차적 텍스처
   * ========================================================= */
  function canvasTexture(size, draw, repeat = 1) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d'), size);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.anisotropy = 8;
    t.encoding = THREE.sRGBEncoding;   // outputEncoding과 맞추지 않으면 색이 바랜다
    return t;
  }

  function grassTexture() {
    return canvasTexture(512, (x, s) => {
      x.fillStyle = '#7fae60';
      x.fillRect(0, 0, s, s);
      const tones = ['#8cbb69', '#74a457', '#96c471', '#6d9c52'];
      for (let i = 0; i < 1400; i++) {
        x.fillStyle = tones[i % tones.length];
        x.globalAlpha = rand(0.10, 0.32);
        x.beginPath();
        x.ellipse(rand(0, s), rand(0, s), rand(5, 22), rand(4, 14), rand(0, 3.14), 0, 6.29);
        x.fill();
      }
      x.globalAlpha = 1;
      // 잔디 결
      for (let i = 0; i < 2600; i++) {
        x.strokeStyle = i % 2 ? 'rgba(255,255,255,.055)' : 'rgba(40,70,30,.075)';
        x.lineWidth = 1;
        const px = rand(0, s), py = rand(0, s);
        x.beginPath(); x.moveTo(px, py); x.lineTo(px + rand(-1.5, 1.5), py - rand(2, 5)); x.stroke();
      }
    }, 9);
  }

  function asphaltTexture() {
    return canvasTexture(256, (x, s) => {
      x.fillStyle = '#8a8f93';
      x.fillRect(0, 0, s, s);
      for (let i = 0; i < 2800; i++) {
        const g = irand(120, 175);
        x.fillStyle = `rgba(${g},${g + 3},${g + 6},${rand(0.12, 0.4)})`;
        x.fillRect(rand(0, s), rand(0, s), rand(1, 3), rand(1, 3));
      }
    }, 1);
  }

  /* =========================================================
   * 초기화
   * ========================================================= */
  function init(canvas, callbacks) {
    cbs = callbacks || {};
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.NoToneMapping;   // 채도를 살린 스타일라이즈드 룩

    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xaed3ea, 190, 400);

    camera = new THREE.PerspectiveCamera(48, 1, 0.1, 900);
    raycaster = new THREE.Raycaster();

    buildSky();
    buildLights();
    buildTerrain();
    buildClouds();
    spawnVillagers(34);

    resize();
    window.addEventListener('resize', resize);
    bindInput(canvas);
    return { scene, camera };
  }

  function buildSky() {
    const geo = new THREE.SphereGeometry(420, 32, 18);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: {
        cTop: { value: new THREE.Color(0x3f86c8) },
        cMid: { value: new THREE.Color(0x9ecdea) },
        cBot: { value: new THREE.Color(0xe6f1f6) },
      },
      vertexShader: `
        varying vec3 vPos;
        void main() {
          vPos = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 cTop; uniform vec3 cMid; uniform vec3 cBot;
        varying vec3 vPos;
        void main() {
          float h = clamp(vPos.y * 1.15 + 0.08, -1.0, 1.0);
          vec3 col = h > 0.0 ? mix(cMid, cTop, pow(h, 0.75)) : mix(cMid, cBot, pow(-h, 0.55));
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    scene.add(new THREE.Mesh(geo, mat));
  }

  function buildLights() {
    scene.add(new THREE.HemisphereLight(0xbcdcf5, 0x5d7a42, 0.42));
    const sun = new THREE.DirectionalLight(0xfff4dc, 1.28);
    sun.position.set(52, 74, 34);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.02;
    const s = 68;
    sun.shadow.camera.left = -s; sun.shadow.camera.right = s;
    sun.shadow.camera.top = s; sun.shadow.camera.bottom = -s;
    sun.shadow.camera.far = 220;
    scene.add(sun);
    // 하늘빛 반사 채움광 (그림자를 파랗게 눅여줌)
    const fill = new THREE.DirectionalLight(0x8fbce4, 0.22);
    fill.position.set(-40, 28, -30);
    scene.add(fill);
  }

  /* =========================================================
   * 지형
   * ========================================================= */
  function buildTerrain() {
    tiles = Array.from({ length: GRID }, () => Array(GRID).fill('grass'));

    // 도로: 십자 + 남측 순환로
    for (let i = 0; i < GRID; i++) { tiles[9][i] = 'road'; tiles[i][9] = 'road'; }
    for (let i = 3; i <= 16; i++) tiles[i][15] = 'road';
    for (let i = 9; i <= 15; i++) { tiles[3][i] = 'road'; tiles[16][i] = 'road'; }

    // 연못 (북동쪽 2x2)
    for (const [x, z] of [[16, 3], [17, 3], [16, 4], [17, 4]]) tiles[x][z] = 'water';

    // 잔디 바닥
    groundMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(GRID * TILE, GRID * TILE),
      new THREE.MeshLambertMaterial({ map: grassTexture() })
    );
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.receiveShadow = true;
    scene.add(groundMesh);

    // 바깥 들판 + 완만한 언덕(원경)
    const outer = new THREE.Mesh(
      new THREE.PlaneGeometry(GRID * TILE * 6, GRID * TILE * 6),
      new THREE.MeshLambertMaterial({ color: 0x6e9a52 })
    );
    outer.rotation.x = -Math.PI / 2;
    outer.position.y = -0.06;
    outer.receiveShadow = true;
    scene.add(outer);
    buildHills();

    buildRoads();
    buildPond();
    buildHousesAndTrees();
    buildStreetProps();

    hoverRing = new THREE.Mesh(
      new THREE.RingGeometry(TILE * 0.30, TILE * 0.44, 4),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .5, side: THREE.DoubleSide })
    );
    hoverRing.rotation.set(-Math.PI / 2, 0, Math.PI / 4);
    hoverRing.visible = false;
    scene.add(hoverRing);
  }

  function buildHills() {
    const greens = [0x5f8d47, 0x6d9a52, 0x577f40];
    for (let i = 0; i < 16; i++) {
      const r = rand(14, 30);
      const h = new THREE.Mesh(
        new THREE.SphereGeometry(r, 10, 7, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.MeshLambertMaterial({ color: greens[i % 3], flatShading: true })
      );
      const ang = (i / 16) * Math.PI * 2 + rand(-.15, .15);
      const dist = rand(HALF + 34, HALF + 78);
      h.position.set(Math.cos(ang) * dist, -rand(4, 12), Math.sin(ang) * dist);
      h.scale.y = rand(0.35, 0.62);
      scene.add(h);
    }
  }

  function buildRoads() {
    const curbMat = new THREE.MeshLambertMaterial({ color: 0xcfcabc });
    const asphaltMat = new THREE.MeshLambertMaterial({ map: asphaltTexture(), color: 0xa8adb1 });
    const lineMat = new THREE.MeshLambertMaterial({ color: 0xf2eddc });
    const curbGeo = new THREE.BoxGeometry(TILE, 0.16, TILE);
    const roadGeo = new THREE.BoxGeometry(TILE, 0.10, TILE);

    const isRoad = (x, z) => x >= 0 && z >= 0 && x < GRID && z < GRID && tiles[x][z] === 'road';

    for (let x = 0; x < GRID; x++) for (let z = 0; z < GRID; z++) {
      if (tiles[x][z] !== 'road') continue;
      const c = tileCenter(x, z);

      // 연석(인도)
      const curb = new THREE.Mesh(curbGeo, curbMat);
      curb.position.set(c.x, 0.08, c.z);
      curb.receiveShadow = true;
      scene.add(curb);

      // 아스팔트 노면 (연석보다 좁게 → 인도가 드러남)
      const nS = isRoad(x, z + 1), nN = isRoad(x, z - 1);
      const nE = isRoad(x + 1, z), nW = isRoad(x - 1, z);
      const horiz = nE || nW, vert = nN || nS;
      const w = (vert && !horiz) ? TILE * 0.78 : TILE;
      const d = (horiz && !vert) ? TILE * 0.78 : TILE;
      const road = new THREE.Mesh(roadGeo, asphaltMat);
      road.scale.set(w / TILE, 1, d / TILE);
      road.position.set(c.x, 0.15, c.z);
      road.receiveShadow = true;
      scene.add(road);

      // 중앙선 점선 (직선 구간에만)
      const straightH = horiz && !vert, straightV = vert && !horiz;
      if (straightH || straightV) {
        for (let k = -1; k <= 1; k++) {
          const dash = new THREE.Mesh(
            new THREE.BoxGeometry(straightH ? 0.9 : 0.11, 0.02, straightH ? 0.11 : 0.9), lineMat);
          dash.position.set(c.x + (straightH ? k * 1.3 : 0), 0.21, c.z + (straightV ? k * 1.3 : 0));
          scene.add(dash);
        }
      }
      // 교차로 횡단보도
      if (horiz && vert && nN && nS && nE && nW) {
        for (let k = -2; k <= 2; k++) {
          const a = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.02, 1.5), lineMat);
          a.position.set(c.x + k * 0.5, 0.21, c.z - TILE * 0.44);
          scene.add(a);
          const b = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.02, 0.28), lineMat);
          b.position.set(c.x - TILE * 0.44, 0.21, c.z + k * 0.5);
          scene.add(b);
        }
      }
    }
  }

  function buildPond() {
    const water = new THREE.Mesh(
      new THREE.BoxGeometry(TILE * 2 - 0.4, 0.3, TILE * 2 - 0.4),
      new THREE.MeshPhongMaterial({ color: 0x4d94c4, shininess: 90, specular: 0x9fd4f0, transparent: true, opacity: .9 })
    );
    const c = tileCenter(16, 3, 2);
    water.position.set(c.x, 0.1, c.z);
    water.receiveShadow = true;
    scene.add(water);
    // 물가 돌
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(rand(0.22, 0.42), 0),
        new THREE.MeshLambertMaterial({ color: 0xb5b1a6, flatShading: true }));
      st.position.set(c.x + Math.cos(ang) * (TILE - 0.3), 0.18, c.z + Math.sin(ang) * (TILE - 0.3));
      st.castShadow = true;
      scene.add(st);
    }
    // 갈대
    for (let i = 0; i < 10; i++) {
      const reed = new THREE.Mesh(new THREE.ConeGeometry(0.12, rand(0.9, 1.5), 4),
        new THREE.MeshLambertMaterial({ color: 0x6f9a4c }));
      reed.position.set(c.x + rand(-3.6, 3.6), 0.6, c.z + rand(-3.6, 3.6));
      reed.castShadow = true;
      scene.add(reed);
    }
  }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
  }

  function buildHousesAndTrees() {
    const spots = [];
    for (let x = 0; x < GRID; x++) for (let z = 0; z < GRID; z++) {
      if (tiles[x][z] !== 'grass') continue;
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dz]) => {
        const nx = x + dx, nz = z + dz;
        return nx >= 0 && nz >= 0 && nx < GRID && nz < GRID && tiles[nx][nz] === 'road';
      });
      if (near) spots.push([x, z, near]);
    }
    shuffle(spots);
    const walls = [0xf0e2c4, 0xe4d3cd, 0xd2e0dc, 0xe8dcec, 0xdfe6cb, 0xf2dfc8];
    const roofs = [0xb85f4a, 0x9a5c72, 0x5f7f9a, 0xa8763c, 0x7d8a4e];
    for (let i = 0; i < Math.min(23, spots.length); i++) {
      const [x, z, near] = spots[i];
      tiles[x][z] = 'house';
      const h = makeHouse(walls[i % walls.length], roofs[i % roofs.length]);
      h.position.copy(tileCenter(x, z));
      // 도로를 향하게 배치
      h.rotation.y = Math.atan2(near[0], near[1]);
      scene.add(h);
    }
    let n = 0;
    while (n < 30) {
      const x = irand(0, GRID - 1), z = irand(0, GRID - 1);
      if (tiles[x][z] !== 'grass') continue;
      tiles[x][z] = 'tree';
      const c = tileCenter(x, z);
      c.x += rand(-1, 1); c.z += rand(-1, 1);
      const t = makeTree(c);
      decorMeshes[x + ',' + z] = t;
      scene.add(t);
      n++;
    }
    // 화단 (도로변 잔디)
    let f = 0;
    while (f < 10) {
      const x = irand(0, GRID - 1), z = irand(0, GRID - 1);
      if (tiles[x][z] !== 'grass') continue;
      tiles[x][z] = 'tree';
      const bed = makeFlowerBed(tileCenter(x, z));
      decorMeshes[x + ',' + z] = bed;
      scene.add(bed);
      f++;
    }
  }

  function makeHouse(wall, roofColor) {
    const g = new THREE.Group();
    const w = TILE * 0.6, h = rand(1.5, 2.0);
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, w * 0.9),
      new THREE.MeshLambertMaterial({ color: wall }));
    body.position.y = h / 2;
    body.castShadow = body.receiveShadow = true;
    g.add(body);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.8, 0.95, 4),
      new THREE.MeshLambertMaterial({ color: roofColor, flatShading: true }));
    roof.position.y = h + 0.47;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    g.add(roof);

    const door = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.78, 0.08),
      new THREE.MeshLambertMaterial({ color: 0x6b4a35 }));
    door.position.set(0, 0.39, w * 0.45 + 0.02);
    g.add(door);

    const winMat = new THREE.MeshLambertMaterial({ color: 0xbfe0f2, emissive: 0x1b2c38 });
    for (const sx of [-0.55, 0.55]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.06), winMat);
      win.position.set(sx, h * 0.62, w * 0.45 + 0.02);
      g.add(win);
    }
    // 굴뚝
    if (Math.random() < 0.45) {
      const ch = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.7, 0.26),
        new THREE.MeshLambertMaterial({ color: 0x9c7f6d }));
      ch.position.set(w * 0.26, h + 0.6, -w * 0.2);
      ch.castShadow = true;
      g.add(ch);
    }
    return g;
  }

  function makeTree(pos) {
    const g = new THREE.Group();
    const pine = Math.random() < 0.3;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.2, 1.0, 6),
      new THREE.MeshLambertMaterial({ color: 0x7a5638 }));
    trunk.position.y = 0.5;
    trunk.castShadow = true;
    g.add(trunk);
    const greens = [0x4e8038, 0x5b8f3f, 0x437030, 0x67a04a];
    const col = greens[irand(0, 3)];
    if (pine) {
      for (let i = 0; i < 3; i++) {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(1.05 - i * 0.26, 1.1, 7),
          new THREE.MeshLambertMaterial({ color: col, flatShading: true }));
        cone.position.y = 1.25 + i * 0.62;
        cone.castShadow = true;
        g.add(cone);
      }
    } else {
      for (let i = 0; i < 2; i++) {
        const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(rand(0.75, 1.05), 0),
          new THREE.MeshLambertMaterial({ color: i ? col : (col + 0x060c04), flatShading: true }));
        leaf.position.set(rand(-.3, .3), 1.5 + i * 0.5, rand(-.3, .3));
        leaf.castShadow = true;
        g.add(leaf);
      }
    }
    const s = rand(0.85, 1.25);
    g.scale.set(s, s, s);
    g.position.copy(pos);
    g.rotation.y = rand(0, 6.28);
    return g;
  }

  function makeFlowerBed(pos) {
    const g = new THREE.Group();
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.25, 0.28, 10),
      new THREE.MeshLambertMaterial({ color: 0x8b6b4d }));
    soil.position.y = 0.14;
    soil.receiveShadow = soil.castShadow = true;
    g.add(soil);
    const petals = [0xe8657f, 0xf0b23c, 0xe4e0f0, 0xd96fb8, 0xf5e05a];
    for (let i = 0; i < 14; i++) {
      const f = new THREE.Mesh(new THREE.SphereGeometry(0.14, 6, 5),
        new THREE.MeshLambertMaterial({ color: petals[i % petals.length] }));
      const a = rand(0, 6.28), r = rand(0, 0.95);
      f.position.set(Math.cos(a) * r, rand(0.34, 0.5), Math.sin(a) * r);
      g.add(f);
    }
    g.position.copy(pos);
    return g;
  }

  function buildStreetProps() {
    // 도로에 접한 잔디 칸에 가로등/벤치 배치
    const cand = [];
    for (let x = 0; x < GRID; x++) for (let z = 0; z < GRID; z++) {
      if (tiles[x][z] !== 'grass') continue;
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dz]) => {
        const nx = x + dx, nz = z + dz;
        return nx >= 0 && nz >= 0 && nx < GRID && nz < GRID && tiles[nx][nz] === 'road';
      });
      if (near) cand.push([x, z, near]);
    }
    shuffle(cand);
    for (let i = 0; i < Math.min(14, cand.length); i++) {
      const [x, z, near] = cand[i];
      const c = tileCenter(x, z);
      c.x += near[0] * 1.5; c.z += near[1] * 1.5;
      scene.add(i % 3 === 2 ? makeBench(c, near) : makeLamp(c));
    }
  }

  function makeLamp(pos) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 3.0, 6),
      new THREE.MeshLambertMaterial({ color: 0x40474e }));
    pole.position.y = 1.5;
    pole.castShadow = true;
    g.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.08),
      new THREE.MeshLambertMaterial({ color: 0x40474e }));
    arm.position.set(0.25, 2.98, 0);
    g.add(arm);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 8, 6),
      new THREE.MeshLambertMaterial({ color: 0xfff3cf, emissive: 0x6b5820 }));
    head.position.set(0.48, 2.92, 0);
    g.add(head);
    g.position.copy(pos);
    g.rotation.y = rand(0, 6.28);
    return g;
  }

  function makeBench(pos, near) {
    const g = new THREE.Group();
    const woodMat = new THREE.MeshLambertMaterial({ color: 0xa2704a });
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.11, 0.5), woodMat);
    seat.position.y = 0.44;
    seat.castShadow = true;
    g.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.42, 0.09), woodMat);
    back.position.set(0, 0.68, -0.21);
    back.castShadow = true;
    g.add(back);
    const legMat = new THREE.MeshLambertMaterial({ color: 0x4a5057 });
    for (const sx of [-0.6, 0.6]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.44, 0.44), legMat);
      leg.position.set(sx, 0.22, 0);
      g.add(leg);
    }
    g.position.copy(pos);
    g.rotation.y = Math.atan2(near[0], near[1]);
    return g;
  }

  function buildClouds() {
    for (let i = 0; i < 8; i++) {
      const c = new THREE.Group();
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, fog: false });
      for (let j = 0; j < 4; j++) {
        const b = new THREE.Mesh(new THREE.SphereGeometry(rand(2.6, 4.8), 8, 6), mat);
        b.position.set(j * rand(2.6, 4.2), rand(-0.6, 0.6), rand(-1.4, 1.4));
        b.scale.y = 0.48;
        c.add(b);
      }
      c.position.set(rand(-HALF * 2.4, HALF * 2.4), rand(36, 54), rand(-HALF * 2.4, HALF * 2.4));
      c.userData.speed = rand(0.35, 1.0);
      scene.add(c);
      clouds.push(c);
    }
  }

  /* =========================================================
   * 시설 라벨 & 메시
   * ========================================================= */
  function makeLabelSprite(text) {
    const pad = 30, fs = 40, S = 3;
    const probe = document.createElement('canvas').getContext('2d');
    probe.font = `700 ${fs}px Pretendard, "Malgun Gothic", sans-serif`;
    const tw = Math.ceil(probe.measureText(text).width);
    const W = tw + pad * 2, H = 74;

    const cv = document.createElement('canvas');
    cv.width = W * S / 2; cv.height = H * S / 2;
    const x = cv.getContext('2d');
    x.scale(S / 2, S / 2);
    // 말풍선 꼬리 + 본체
    x.fillStyle = 'rgba(12,20,30,0.86)';
    roundRect(x, 0, 0, W, H - 12, 13);
    x.fill();
    x.beginPath();
    x.moveTo(W / 2 - 8, H - 13); x.lineTo(W / 2 + 8, H - 13); x.lineTo(W / 2, H - 1);
    x.closePath(); x.fill();
    x.strokeStyle = 'rgba(255,255,255,0.20)';
    x.lineWidth = 1.5;
    roundRect(x, 0.75, 0.75, W - 1.5, H - 13.5, 12.5);
    x.stroke();
    x.font = `700 ${fs}px Pretendard, "Malgun Gothic", sans-serif`;
    x.fillStyle = '#ffffff';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(text, W / 2, (H - 12) / 2 + 1);

    const tex = new THREE.CanvasTexture(cv);
    tex.encoding = THREE.sRGBEncoding;
    tex.minFilter = THREE.LinearFilter;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    const k = 0.019;
    spr.scale.set(W * k, H * k, 1);
    spr.renderOrder = 999;
    return spr;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function makeBuildingMesh(def, withLabel = true) {
    const g = new THREE.Group();
    const foot = def.size * TILE - 1.0;
    const inner = new THREE.Group();   // 등장 애니메이션용 (라벨 제외)
    g.add(inner);

    if (def.isPark) {
      const lawn = new THREE.Mesh(new THREE.CylinderGeometry(foot * 0.52, foot * 0.54, 0.26, 16),
        new THREE.MeshLambertMaterial({ color: 0x8fca6a }));
      lawn.position.y = 0.13;
      lawn.receiveShadow = true;
      inner.add(lawn);
      // 산책로
      const path = new THREE.Mesh(new THREE.TorusGeometry(foot * 0.28, 0.16, 6, 20),
        new THREE.MeshLambertMaterial({ color: 0xd8cfb4 }));
      path.rotation.x = -Math.PI / 2;
      path.position.y = 0.27;
      inner.add(path);
      for (let i = 0; i < 3; i++) {
        const t = makeTree(new THREE.Vector3(rand(-1.1, 1.1), 0.24, rand(-1.1, 1.1)));
        t.scale.multiplyScalar(0.8);
        inner.add(t);
      }
      inner.add(makeBench(new THREE.Vector3(0.3, 0.26, 1.25), [0, 1]));
      inner.add(makeLamp(new THREE.Vector3(-1.3, 0.26, -1.1)));
    } else {
      const h = def.height;
      const wallMat = new THREE.MeshLambertMaterial({ color: def.baseColor });
      const trimMat = new THREE.MeshLambertMaterial({ color: def.roofColor });

      // 콘크리트 기단
      const apron = new THREE.Mesh(new THREE.BoxGeometry(foot + 0.9, 0.22, foot + 0.9),
        new THREE.MeshLambertMaterial({ color: 0xd6d1c4 }));
      apron.position.y = 0.11;
      apron.receiveShadow = true;
      inner.add(apron);

      // 본체
      const body = new THREE.Mesh(new THREE.BoxGeometry(foot, h, foot), wallMat);
      body.position.y = h / 2 + 0.22;
      body.castShadow = body.receiveShadow = true;
      inner.add(body);

      // 층 띠장식
      const floors = Math.max(1, Math.round(h / 1.45));
      for (let r = 1; r < floors; r++) {
        const band = new THREE.Mesh(new THREE.BoxGeometry(foot + 0.08, 0.09, foot + 0.08), trimMat);
        band.position.y = 0.22 + r * (h / floors);
        inner.add(band);
      }

      // 지붕 + 파라펫
      const roof = new THREE.Mesh(new THREE.BoxGeometry(foot + 0.55, 0.34, foot + 0.55), trimMat);
      roof.position.y = h + 0.39;
      roof.castShadow = true;
      inner.add(roof);
      // 옥상 계단실
      const penthouse = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.34, 0.62, foot * 0.3), wallMat);
      penthouse.position.set(-foot * 0.22, h + 0.87, -foot * 0.2);
      penthouse.castShadow = true;
      inner.add(penthouse);
      const phRoof = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.4, 0.12, foot * 0.36), trimMat);
      phRoof.position.set(-foot * 0.22, h + 1.24, -foot * 0.2);
      phRoof.castShadow = true;
      inner.add(phRoof);

      // 창문
      const winMat = new THREE.MeshLambertMaterial({ color: 0xc9e6fa, emissive: 0x1e3444 });
      const frameMat = new THREE.MeshLambertMaterial({ color: 0x5d6874 });
      const cols = def.size >= 2 ? 3 : 2;
      for (let r = 0; r < floors; r++) {
        for (let ci = 0; ci < cols; ci++) {
          const ox = (ci - (cols - 1) / 2) * (foot / (cols + 0.3));
          const oy = 0.22 + (r + 0.6) * (h / floors);
          if (r === 0 && Math.abs(ox) < 0.35) continue; // 출입구 자리
          for (const [dx, dz, ry] of [[0, foot / 2 + 0.02, 0], [0, -foot / 2 - 0.02, 0]]) {
            const fr = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.19, 0.62, 0.07), frameMat);
            fr.position.set(ox + dx, oy, dz);
            fr.rotation.y = ry;
            inner.add(fr);
            const win = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.15, 0.48, 0.1), winMat);
            win.position.set(ox + dx, oy, dz);
            inner.add(win);
          }
        }
      }

      // 출입구 (계단 + 유리문 + 캐노피)
      const step = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.42, 0.12, 0.9),
        new THREE.MeshLambertMaterial({ color: 0xe0dbcd }));
      step.position.set(0, 0.18, foot / 2 + 0.42);
      step.receiveShadow = true;
      inner.add(step);
      const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.3, 1.25, 0.12),
        new THREE.MeshLambertMaterial({ color: 0x8fbcd4, emissive: 0x16323f }));
      doorGlass.position.set(0, 0.9, foot / 2 + 0.03);
      inner.add(doorGlass);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.5, 0.13, 1.15), trimMat);
      canopy.position.set(0, 1.75, foot / 2 + 0.42);
      canopy.castShadow = true;
      inner.add(canopy);

      // 정면 간판
      const sign = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.66, 0.42, 0.1),
        new THREE.MeshLambertMaterial({ color: 0xf7f4ec }));
      sign.position.set(0, h + 0.05, foot / 2 + 0.04);
      inner.add(sign);
      const signBar = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.66, 0.09, 0.12), trimMat);
      signBar.position.set(0, h - 0.16, foot / 2 + 0.05);
      inner.add(signBar);

      // 옥상 설비
      for (let i = 0; i < (def.size >= 2 ? 3 : 1); i++) {
        const unit = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.34, 0.4),
          new THREE.MeshLambertMaterial({ color: 0xb9bcc0 }));
        unit.position.set(rand(-foot * 0.3, foot * 0.3), h + 0.73, rand(-foot * 0.3, foot * 0.3));
        unit.castShadow = true;
        inner.add(unit);
      }

      // 마당 화단
      if (def.size >= 2) {
        const bed = makeFlowerBed(new THREE.Vector3(-foot * 0.36, 0.2, foot * 0.55));
        bed.scale.multiplyScalar(0.55);
        inner.add(bed);
      }
    }

    if (withLabel) {
      const label = makeLabelSprite(def.icon + ' ' + def.name);
      label.position.y = (def.isPark ? 2.5 : def.height + 2.1);
      g.add(label);
      g.userData.label = label;
    }
    g.userData.inner = inner;
    g.userData.def = def;
    return g;
  }

  /* =========================================================
   * 배치 / 철거
   * ========================================================= */
  function canPlace(def, ix, iz) {
    for (let dx = 0; dx < def.size; dx++) for (let dz = 0; dz < def.size; dz++) {
      const x = ix + dx, z = iz + dz;
      if (x < 0 || z < 0 || x >= GRID || z >= GRID) return false;
      if (tiles[x][z] !== 'grass' && tiles[x][z] !== 'tree') return false;
    }
    return true;
  }

  function addBuilding(inst) {
    const def = Sim.getDef(inst.defId);
    for (let dx = 0; dx < def.size; dx++) for (let dz = 0; dz < def.size; dz++) {
      const x = inst.x + dx, z = inst.z + dz;
      tiles[x][z] = 'building';
      const key = x + ',' + z;
      if (decorMeshes[key]) { scene.remove(decorMeshes[key]); delete decorMeshes[key]; }
    }
    const g = makeBuildingMesh(def);
    const c = tileCenter(inst.x, inst.z, def.size);
    g.position.set(c.x, 0, c.z);
    g.userData.instId = inst.id;
    scene.add(g);
    buildingMeshes[inst.id] = g;
    g.userData.pop = 0;
    g.userData.inner.scale.set(0.01, 0.01, 0.01);
    if (g.userData.label) g.userData.label.material.opacity = 0;
    return g;
  }

  function removeBuilding(instId, inst) {
    const g = buildingMeshes[instId];
    if (!g) return;
    scene.remove(g);
    delete buildingMeshes[instId];
    if (hoveredInstId === instId) hoveredInstId = null;
    if (inst) {
      const def = Sim.getDef(inst.defId);
      for (let dx = 0; dx < def.size; dx++) for (let dz = 0; dz < def.size; dz++) {
        tiles[inst.x + dx][inst.z + dz] = 'grass';
      }
    }
  }

  /* =========================================================
   * 모드 / 고스트
   * ========================================================= */
  function setMode(m) {
    mode = m;
    if (ghost) { scene.remove(ghost); ghost = null; ghostDef = null; ghostTile = null; }
    if (m.type === 'build') {
      ghostDef = Sim.getDef(m.defId);
      ghost = makeBuildingMesh(ghostDef, false);
      ghost.traverse(o => {
        if (o.isMesh) {
          o.material = o.material.clone();
          o.material.transparent = true;
          o.material.opacity = 0.5;
          o.castShadow = false;
        }
      });
      ghost.visible = false;
      scene.add(ghost);
    }
    hoverRing.visible = false;
    document.body.style.cursor = m.type === 'none' ? 'default' : 'crosshair';
  }
  function getMode() { return mode; }

  /* =========================================================
   * 입력
   * ========================================================= */
  function bindInput(canvas) {
    canvas.addEventListener('contextmenu', e => e.preventDefault());

    canvas.addEventListener('pointerdown', e => {
      if (e.button === 0 && mode.type !== 'none') return;
      dragging = { btn: e.button, x: e.clientX, y: e.clientY, moved: false };
      canvas.setPointerCapture(e.pointerId);
    });

    canvas.addEventListener('pointermove', e => {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
      if (!dragging) return;
      const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y;
      dragging.x = e.clientX; dragging.y = e.clientY;
      if (Math.abs(dx) + Math.abs(dy) > 1) dragging.moved = true;
      if (dragging.btn === 0 || dragging.btn === 1) {
        camGoal.theta -= dx * 0.005;
        camGoal.phi = THREE.MathUtils.clamp(camGoal.phi - dy * 0.004, 0.16, 1.32);
      } else if (dragging.btn === 2) {
        const pan = new THREE.Vector3(-dx, 0, -dy).multiplyScalar(camGoal.radius * 0.0016);
        pan.applyAxisAngle(new THREE.Vector3(0, 1, 0), camGoal.theta);
        camGoal.target.add(pan);
        camGoal.target.x = THREE.MathUtils.clamp(camGoal.target.x, -HALF, HALF);
        camGoal.target.z = THREE.MathUtils.clamp(camGoal.target.z, -HALF, HALF);
      }
    });

    canvas.addEventListener('pointerup', () => {
      if (dragging && !dragging.moved && dragging.btn === 0 && mode.type === 'none') {
        const hit = pickBuilding();
        if (hit && cbs.onBuildingClick) cbs.onBuildingClick(hit);
      }
      dragging = null;
    });

    canvas.addEventListener('click', () => {
      if (mode.type === 'build' && ghostTile && ghostValid) {
        cbs.onTileClick && cbs.onTileClick(ghostTile.x, ghostTile.z);
      } else if (mode.type === 'bulldoze') {
        const hit = pickBuilding();
        if (hit && cbs.onBuildingClick) cbs.onBuildingClick(hit);
      }
    });

    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      camGoal.radius = THREE.MathUtils.clamp(camGoal.radius * (1 + Math.sign(e.deltaY) * 0.1), 18, 130);
    }, { passive: false });
  }

  function pickBuilding() {
    raycaster.setFromCamera(pointer, camera);
    const meshes = [];
    Object.values(buildingMeshes).forEach(g =>
      g.traverse(o => { if (o.isMesh) { o.userData.instId = g.userData.instId; meshes.push(o); } }));
    const hits = raycaster.intersectObjects(meshes, false);
    return hits.length ? hits[0].object.userData.instId : null;
  }

  /* =========================================================
   * 주민
   * ========================================================= */
  function walkableTiles() {
    const list = [];
    for (let x = 0; x < GRID; x++) for (let z = 0; z < GRID; z++) {
      if (tiles[x][z] === 'grass' || tiles[x][z] === 'road') list.push([x, z]);
    }
    return list;
  }
  function roadTiles() {
    const list = [];
    for (let x = 0; x < GRID; x++) for (let z = 0; z < GRID; z++) {
      if (tiles[x][z] === 'road') list.push([x, z]);
    }
    return list;
  }

  function makeVillager() {
    const g = new THREE.Group();
    const palettes = [0x4d8fd6, 0xc07f2b, 0x2fa07f, 0xa96fd0, 0x7e8996, 0xc75c5c, 0x3f9ab0, 0xd08a4a];
    const skin = [0xf2cba4, 0xe8bb92, 0xd8a97f][irand(0, 2)];
    const elder = Math.random() < 0.35;
    const scale = elder ? rand(0.86, 0.94) : rand(0.95, 1.1);

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.48, 3, 8),
      new THREE.MeshLambertMaterial({ color: palettes[irand(0, 7)] }));
    body.position.y = 0.6;
    body.castShadow = true;
    g.add(body);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8),
      new THREE.MeshLambertMaterial({ color: skin }));
    head.position.y = 1.14;
    head.castShadow = true;
    g.add(head);

    // 머리카락 / 모자
    if (Math.random() < 0.5) {
      const hair = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8, 0, 6.28, 0, 1.5),
        new THREE.MeshLambertMaterial({ color: elder ? 0xd8d8d8 : [0x2c2320, 0x4a3428, 0x6b4a2e][irand(0, 2)] }));
      hair.position.y = 1.16;
      g.add(hair);
    } else {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.21, 0.13, 10),
        new THREE.MeshLambertMaterial({ color: palettes[irand(0, 7)] }));
      cap.position.y = 1.27;
      g.add(cap);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 12),
        new THREE.MeshLambertMaterial({ color: 0x33383e }));
      brim.position.y = 1.21;
      g.add(brim);
    }
    // 지팡이 (어르신 일부)
    if (elder && Math.random() < 0.4) {
      const cane = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.85, 5),
        new THREE.MeshLambertMaterial({ color: 0x8a6440 }));
      cane.position.set(0.26, 0.42, 0.06);
      g.add(cane);
    }
    g.scale.setScalar(scale);
    g.userData = { target: null, speed: elder ? rand(0.7, 1.1) : rand(1.1, 2.0), phase: rand(0, 6.28), pause: 0 };
    return g;
  }

  function spawnVillagers(n) {
    const spots = walkableTiles();
    for (let i = 0; i < n; i++) {
      const v = makeVillager();
      const [tx, tz] = spots[irand(0, spots.length - 1)];
      const c = tileCenter(tx, tz);
      v.position.set(c.x + rand(-1, 1), 0, c.z + rand(-1, 1));
      scene.add(v);
      villagers.push(v);
    }
  }

  // 인구에 따라 거리의 주민 수를 맞춘다 (최대 70명)
  function syncVillagerCount(pop) {
    const want = THREE.MathUtils.clamp(Math.round(pop / 14), 24, 70);
    while (villagers.length < want) {
      const v = makeVillager();
      const spots = roadTiles();
      const [tx, tz] = spots[irand(0, spots.length - 1)];
      const c = tileCenter(tx, tz);
      v.position.set(c.x + rand(-1, 1), 0, c.z + rand(-1, 1));
      scene.add(v);
      villagers.push(v);
    }
    while (villagers.length > want) scene.remove(villagers.pop());
  }

  function pickDestination() {
    // 복지시설이 있으면 절반은 시설 앞으로 향한다 (붐비는 느낌)
    const insts = Object.values(buildingMeshes);
    if (insts.length && Math.random() < 0.45) {
      const g = insts[irand(0, insts.length - 1)];
      return new THREE.Vector3(g.position.x + rand(-2.2, 2.2), 0, g.position.z + rand(2.2, 3.6));
    }
    const spots = Math.random() < 0.7 ? roadTiles() : walkableTiles();
    if (!spots.length) return null;
    const [tx, tz] = spots[irand(0, spots.length - 1)];
    const c = tileCenter(tx, tz);
    return new THREE.Vector3(c.x + rand(-1.2, 1.2), 0, c.z + rand(-1.2, 1.2));
  }

  function updateVillagers(dt, t) {
    for (const v of villagers) {
      const u = v.userData;
      if (u.pause > 0) { u.pause -= dt; v.position.y = 0; continue; }
      if (!u.target) { u.target = pickDestination(); if (!u.target) continue; }
      const dir = u.target.clone().sub(v.position);
      dir.y = 0;
      const dist = dir.length();
      if (dist < 0.35) {
        u.target = null;
        if (Math.random() < 0.35) u.pause = rand(1.5, 5);   // 잠시 머무름
        continue;
      }
      dir.normalize();
      v.position.addScaledVector(dir, u.speed * dt);
      const want = Math.atan2(dir.x, dir.z);
      let diff = want - v.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      v.rotation.y += diff * Math.min(1, dt * 9);
      v.position.y = Math.abs(Math.sin(t * 7 + u.phase)) * 0.07;
    }
  }

  /* =========================================================
   * 프레임
   * ========================================================= */
  function update(dt, t) {
    // 카메라 부드럽게 따라가기
    const k = Math.min(1, dt * 11);
    cam.theta += (camGoal.theta - cam.theta) * k;
    cam.phi += (camGoal.phi - cam.phi) * k;
    cam.radius += (camGoal.radius - cam.radius) * k;
    cam.target.lerp(camGoal.target, k);
    camera.position.set(
      cam.target.x + cam.radius * Math.sin(cam.phi) * Math.sin(cam.theta),
      cam.target.y + cam.radius * Math.cos(cam.phi),
      cam.target.z + cam.radius * Math.sin(cam.phi) * Math.cos(cam.theta)
    );
    camera.lookAt(cam.target);

    // 마우스가 가리키는 시설
    if (mode.type === 'none' || mode.type === 'bulldoze') hoveredInstId = pickBuilding();

    // 시설 애니메이션 (등장 팝 + 호버 살짝 들림)
    for (const id in buildingMeshes) {
      const g = buildingMeshes[id];
      const inner = g.userData.inner;
      if (g.userData.pop !== undefined && g.userData.pop < 1) {
        g.userData.pop = Math.min(1, g.userData.pop + dt * 2.2);
        const p = g.userData.pop;
        const e = 1 - Math.pow(1 - p, 3);
        inner.scale.setScalar(e * (1 + Math.sin(p * Math.PI) * 0.14));
        if (g.userData.label) g.userData.label.material.opacity = Math.max(0, (p - 0.4) / 0.6);
        if (p >= 1) { inner.scale.setScalar(1); delete g.userData.pop; }
      } else {
        const lift = hoveredInstId === id ? 0.34 : 0;
        inner.position.y += (lift - inner.position.y) * Math.min(1, dt * 12);
      }
      // 라벨은 카메라가 멀면 흐려진다
      if (g.userData.label && g.userData.pop === undefined) {
        g.userData.label.material.opacity = THREE.MathUtils.clamp(1.35 - cam.radius / 115, 0.15, 1);
      }
    }

    // 고스트 미리보기
    if (mode.type === 'build' && ghost) {
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(groundMesh, false);
      if (hits.length) {
        const p = hits[0].point;
        const ix = Math.floor((p.x + HALF) / TILE) - Math.floor((ghostDef.size - 1) / 2);
        const iz = Math.floor((p.z + HALF) / TILE) - Math.floor((ghostDef.size - 1) / 2);
        ghostTile = { x: ix, z: iz };
        ghostValid = canPlace(ghostDef, ix, iz);
        const c = tileCenter(ix, iz, ghostDef.size);
        ghost.position.set(c.x, 0.02 + Math.sin(t * 3) * 0.06, c.z);
        ghost.visible = true;
        const tint = ghostValid ? 0x2f7a3f : 0x8a2020;
        ghost.traverse(o => { if (o.isMesh && o.material.emissive) o.material.emissive.setHex(tint); });
      } else {
        ghost.visible = false;
        ghostTile = null;
      }
    } else if (mode.type === 'bulldoze') {
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(groundMesh, false);
      hoverRing.visible = hits.length > 0;
      if (hits.length) {
        hoverRing.position.set(hits[0].point.x, 0.2, hits[0].point.z);
        hoverRing.material.color.setHex(0xff6b6b);
        hoverRing.rotation.z = Math.PI / 4 + t * 0.6;
      }
    } else {
      hoverRing.visible = false;
    }

    for (const c of clouds) {
      c.position.x += c.userData.speed * dt;
      if (c.position.x > HALF * 2.6) c.position.x = -HALF * 2.6;
    }

    updateVillagers(dt, t);
    renderer.render(scene, camera);
  }

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function focusCamera() {
    camGoal.target.set(0, 0, 2);
    camGoal.radius = 62;
  }

  return {
    init, update, resize, setMode, getMode,
    addBuilding, removeBuilding, canPlace,
    focusCamera, syncVillagerCount,
    get GRID() { return GRID; },
  };
})();
