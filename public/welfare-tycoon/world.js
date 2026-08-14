/* =========================================================
 * 마을 사회복지 타이쿤 — 3D 월드 (three.js)
 * 지형·도로·집·나무, 시설 건축/철거, 고스트 미리보기, 주민 보행
 * ========================================================= */
'use strict';

const World = (() => {

  const GRID = 20;      // 20x20 타일
  const TILE = 4;       // 타일 한 변(월드 단위)
  const HALF = GRID * TILE / 2;

  let renderer, scene, camera, raycaster, groundMesh;
  let tiles = [];              // tiles[x][z] = 'grass'|'road'|'house'|'tree'|'building'
  let buildingMeshes = {};     // instId -> THREE.Group
  let ghost = null, ghostDef = null, ghostValid = false, ghostTile = null;
  let hoverRing = null;
  let villagers = [];
  let clouds = [];
  let treeMeshes = {};   // 'x,z' -> 나무 메시(건축 시 벌목)
  let cbs = {};
  let mode = { type: 'none', defId: null };
  let pointer = new THREE.Vector2(-10, -10);
  let lastPointerEvt = null;

  // 궤도 카메라 상태
  const cam = { theta: Math.PI * 0.75, phi: 0.9, radius: 62, target: new THREE.Vector3(0, 0, 2) };
  let dragging = null; // {btn, x, y}

  /* ---------- 초기화 ---------- */
  function init(canvas, callbacks) {
    cbs = callbacks || {};
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputEncoding = THREE.sRGBEncoding;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x9ec9ea);
    scene.fog = new THREE.Fog(0x9ec9ea, 120, 260);

    camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
    raycaster = new THREE.Raycaster();

    // 조명
    const hemi = new THREE.HemisphereLight(0xeaf4ff, 0x8a9a6a, 0.9);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff2d8, 1.25);
    sun.position.set(45, 70, 25);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const s = 70;
    sun.shadow.camera.left = -s; sun.shadow.camera.right = s;
    sun.shadow.camera.top = s; sun.shadow.camera.bottom = -s;
    sun.shadow.camera.far = 220;
    scene.add(sun);

    buildTerrain();
    buildClouds();
    spawnVillagers(38);

    resize();
    window.addEventListener('resize', resize);
    bindInput(canvas);
    return { scene, camera };
  }

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  /* ---------- 지형 ---------- */
  const rand = (a, b) => a + Math.random() * (b - a);
  const tileCenter = (ix, iz, size = 1) =>
    new THREE.Vector3((ix + size / 2) * TILE - HALF, 0, (iz + size / 2) * TILE - HALF);

  function buildTerrain() {
    tiles = Array.from({ length: GRID }, () => Array(GRID).fill('grass'));

    // 도로: 십자 + 남측 순환
    for (let i = 0; i < GRID; i++) { tiles[9][i] = 'road'; tiles[i][9] = 'road'; }
    for (let i = 3; i <= 16; i++) { tiles[i][15] = 'road'; }
    for (let i = 9; i <= 15; i++) { tiles[3][i] = 'road'; tiles[16][i] = 'road'; }

    // 바닥(잔디)
    const groundGeo = new THREE.PlaneGeometry(GRID * TILE, GRID * TILE);
    const groundMat = new THREE.MeshLambertMaterial({ color: 0x7cab5e });
    groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.receiveShadow = true;
    scene.add(groundMesh);

    // 마을 외곽 대지(연출용)
    const outer = new THREE.Mesh(
      new THREE.PlaneGeometry(GRID * TILE * 4, GRID * TILE * 4),
      new THREE.MeshLambertMaterial({ color: 0x6d9a52 })
    );
    outer.rotation.x = -Math.PI / 2;
    outer.position.y = -0.05;
    outer.receiveShadow = true;
    scene.add(outer);

    // 도로 타일
    const roadMat = new THREE.MeshLambertMaterial({ color: 0x8d8d8d });
    const roadGeo = new THREE.BoxGeometry(TILE, 0.12, TILE);
    for (let x = 0; x < GRID; x++) for (let z = 0; z < GRID; z++) {
      if (tiles[x][z] !== 'road') continue;
      const m = new THREE.Mesh(roadGeo, roadMat);
      const c = tileCenter(x, z);
      m.position.set(c.x, 0.06, c.z);
      m.receiveShadow = true;
      scene.add(m);
    }

    // 기존 민가 + 나무 배치(장식, 건축 불가)
    const houseSpots = [];
    for (let x = 0; x < GRID; x++) for (let z = 0; z < GRID; z++) {
      if (tiles[x][z] !== 'grass') continue;
      const nearRoad = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => {
        const nx = x + dx, nz = z + dz;
        return nx >= 0 && nz >= 0 && nx < GRID && nz < GRID && tiles[nx][nz] === 'road';
      });
      if (nearRoad) houseSpots.push([x, z]);
    }
    shuffle(houseSpots);
    const houseColors = [0xe8d8b0, 0xd8c8c0, 0xc8d8d0, 0xe0d0e0, 0xd8e0c0];
    for (let i = 0; i < Math.min(24, houseSpots.length); i++) {
      const [x, z] = houseSpots[i];
      tiles[x][z] = 'house';
      scene.add(makeHouse(tileCenter(x, z), houseColors[i % houseColors.length]));
    }
    let treeCount = 0;
    while (treeCount < 26) {
      const x = Math.floor(rand(0, GRID)), z = Math.floor(rand(0, GRID));
      if (tiles[x][z] !== 'grass') continue;
      tiles[x][z] = 'tree';
      const c = tileCenter(x, z);
      c.x += rand(-1, 1); c.z += rand(-1, 1);
      const t = makeTree(c);
      treeMeshes[x + ',' + z] = t;
      scene.add(t);
      treeCount++;
    }

    // 호버 링
    hoverRing = new THREE.Mesh(
      new THREE.RingGeometry(TILE * 0.32, TILE * 0.46, 4),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
    );
    hoverRing.rotation.x = -Math.PI / 2;
    hoverRing.rotation.z = Math.PI / 4;
    hoverRing.visible = false;
    scene.add(hoverRing);
  }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
  }

  function makeHouse(pos, color) {
    const g = new THREE.Group();
    const w = TILE * 0.62, h = 1.7;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, w),
      new THREE.MeshLambertMaterial({ color }));
    body.position.y = h / 2;
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.82, 1.1, 4),
      new THREE.MeshLambertMaterial({ color: 0xa05a48 }));
    roof.position.y = h + 0.55;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    g.add(roof);
    g.position.copy(pos);
    g.rotation.y = Math.floor(rand(0, 4)) * Math.PI / 2;
    return g;
  }

  function makeTree(pos) {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 1.0, 6),
      new THREE.MeshLambertMaterial({ color: 0x7a5a3a }));
    trunk.position.y = 0.5; trunk.castShadow = true;
    g.add(trunk);
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(rand(0.8, 1.2), 0),
      new THREE.MeshLambertMaterial({ color: 0x4d7d3a }));
    leaf.position.y = 1.7; leaf.castShadow = true;
    g.add(leaf);
    const s = rand(0.8, 1.3);
    g.scale.set(s, s, s);
    g.position.copy(pos);
    return g;
  }

  function buildClouds() {
    for (let i = 0; i < 6; i++) {
      const c = new THREE.Group();
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
      for (let j = 0; j < 3; j++) {
        const b = new THREE.Mesh(new THREE.SphereGeometry(rand(2.5, 4.5), 7, 5), mat);
        b.position.set(j * rand(2.5, 4), rand(-0.5, 0.5), rand(-1, 1));
        b.scale.y = 0.5;
        c.add(b);
      }
      c.position.set(rand(-HALF * 2, HALF * 2), rand(34, 48), rand(-HALF * 2, HALF * 2));
      c.userData.speed = rand(0.4, 1.1);
      scene.add(c);
      clouds.push(c);
    }
  }

  /* ---------- 시설 메시 ---------- */
  function makeLabelSprite(text) {
    const cv = document.createElement('canvas');
    const ctx = cv.getContext('2d');
    ctx.font = 'bold 34px "Pretendard", "Malgun Gothic", sans-serif';
    const w = Math.ceil(ctx.measureText(text).width) + 44;
    cv.width = w; cv.height = 64;
    const c2 = cv.getContext('2d');
    c2.fillStyle = 'rgba(15,23,34,0.78)';
    roundRect(c2, 0, 6, w, 52, 14);
    c2.fill();
    c2.font = 'bold 34px "Pretendard", "Malgun Gothic", sans-serif';
    c2.fillStyle = '#ffffff';
    c2.textAlign = 'center'; c2.textBaseline = 'middle';
    c2.fillText(text, w / 2, 33);
    const tex = new THREE.CanvasTexture(cv);
    tex.encoding = THREE.sRGBEncoding;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    const scale = 0.055;
    spr.scale.set(w * scale * 0.28, 64 * scale * 0.28, 1);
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

    if (def.isPark) {
      const lawn = new THREE.Mesh(new THREE.BoxGeometry(foot, 0.25, foot),
        new THREE.MeshLambertMaterial({ color: 0x8fca6a }));
      lawn.position.y = 0.12; lawn.receiveShadow = true;
      g.add(lawn);
      for (let i = 0; i < 3; i++) {
        const t = makeTree(new THREE.Vector3(rand(-1, 1), 0.2, rand(-1, 1)));
        g.add(t);
      }
      const bench = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.32, 0.4),
        new THREE.MeshLambertMaterial({ color: 0x9a6a42 }));
      bench.position.set(0.2, 0.4, 1.1);
      bench.castShadow = true;
      g.add(bench);
    } else {
      const h = def.height;
      const body = new THREE.Mesh(new THREE.BoxGeometry(foot, h, foot),
        new THREE.MeshLambertMaterial({ color: def.baseColor }));
      body.position.y = h / 2 + 0.05;
      body.castShadow = true; body.receiveShadow = true;
      g.add(body);

      // 지붕
      const roof = new THREE.Mesh(new THREE.BoxGeometry(foot + 0.5, 0.4, foot + 0.5),
        new THREE.MeshLambertMaterial({ color: def.roofColor }));
      roof.position.y = h + 0.28;
      roof.castShadow = true;
      g.add(roof);

      // 출입구
      const door = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.22, 1.2, 0.18),
        new THREE.MeshLambertMaterial({ color: 0x3a4450 }));
      door.position.set(0, 0.65, foot / 2 + 0.04);
      g.add(door);

      // 창문 줄
      const winMat = new THREE.MeshLambertMaterial({ color: 0xcfe8ff, emissive: 0x223344 });
      const rows = Math.max(1, Math.floor(h / 1.5));
      for (let r = 0; r < rows; r++) {
        for (let i = -1; i <= 1; i++) {
          if (r === 0 && i === 0) continue;
          const win = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.16, 0.5, 0.1), winMat);
          win.position.set(i * foot * 0.28, 1.15 + r * 1.4, foot / 2 + 0.03);
          g.add(win);
        }
      }

      // 간판 기둥(대형 시설)
      if (def.size >= 2) {
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(foot * 0.4, 0.16, 1.2),
          new THREE.MeshLambertMaterial({ color: def.roofColor }));
        canopy.position.set(0, 1.5, foot / 2 + 0.6);
        canopy.castShadow = true;
        g.add(canopy);
      }
    }

    if (withLabel) {
      const label = makeLabelSprite(def.icon + ' ' + def.name);
      label.position.y = (def.isPark ? 2.6 : def.height + 1.6);
      g.add(label);
    }
    return g;
  }

  /* ---------- 배치 검사/실행 ---------- */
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
      if (treeMeshes[key]) { scene.remove(treeMeshes[key]); delete treeMeshes[key]; }
    }
    const g = makeBuildingMesh(def);
    const c = tileCenter(inst.x, inst.z, def.size);
    g.position.set(c.x, 0, c.z);
    g.userData.instId = inst.id;
    scene.add(g);
    buildingMeshes[inst.id] = g;
    // 등장 애니메이션
    g.scale.set(0.01, 0.01, 0.01);
    g.userData.pop = 0;
    return g;
  }

  function removeBuilding(instId, inst) {
    const g = buildingMeshes[instId];
    if (!g) return;
    scene.remove(g);
    delete buildingMeshes[instId];
    if (inst) {
      const def = Sim.getDef(inst.defId);
      for (let dx = 0; dx < def.size; dx++) for (let dz = 0; dz < def.size; dz++) {
        tiles[inst.x + dx][inst.z + dz] = 'grass';
      }
    }
  }

  /* ---------- 모드/고스트 ---------- */
  function setMode(m) {
    mode = m;
    if (ghost) { scene.remove(ghost); ghost = null; ghostDef = null; }
    if (m.type === 'build') {
      ghostDef = Sim.getDef(m.defId);
      ghost = makeBuildingMesh(ghostDef, false);
      ghost.traverse(o => {
        if (o.isMesh) {
          o.material = o.material.clone();
          o.material.transparent = true;
          o.material.opacity = 0.55;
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

  /* ---------- 입력 ---------- */
  function bindInput(canvas) {
    canvas.addEventListener('contextmenu', e => e.preventDefault());

    canvas.addEventListener('pointerdown', e => {
      if (e.button === 0 && mode.type !== 'none') return; // 좌클릭은 배치용
      dragging = { btn: e.button, x: e.clientX, y: e.clientY, moved: false };
      canvas.setPointerCapture(e.pointerId);
    });

    canvas.addEventListener('pointermove', e => {
      lastPointerEvt = e;
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
      if (dragging) {
        const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y;
        dragging.x = e.clientX; dragging.y = e.clientY;
        if (Math.abs(dx) + Math.abs(dy) > 1) dragging.moved = true;
        if (dragging.btn === 0 || dragging.btn === 1) { // 좌/휠 드래그: 회전
          cam.theta -= dx * 0.005;
          cam.phi = THREE.MathUtils.clamp(cam.phi - dy * 0.004, 0.18, 1.35);
        } else if (dragging.btn === 2) {               // 우드래그: 이동
          const pan = new THREE.Vector3(-dx, 0, -dy).multiplyScalar(cam.radius * 0.0016);
          pan.applyAxisAngle(new THREE.Vector3(0, 1, 0), cam.theta);
          cam.target.add(pan);
          cam.target.x = THREE.MathUtils.clamp(cam.target.x, -HALF, HALF);
          cam.target.z = THREE.MathUtils.clamp(cam.target.z, -HALF, HALF);
        }
      }
    });

    canvas.addEventListener('pointerup', e => {
      if (dragging && !dragging.moved && dragging.btn === 0 && mode.type === 'none') {
        // 일반 모드 좌클릭: 건물 정보
        const hit = pickBuilding();
        if (hit && cbs.onBuildingClick) cbs.onBuildingClick(hit);
      }
      dragging = null;
    });

    canvas.addEventListener('click', e => {
      if (mode.type === 'build' && ghostTile && ghostValid) {
        cbs.onTileClick && cbs.onTileClick(ghostTile.x, ghostTile.z);
      } else if (mode.type === 'bulldoze') {
        const hit = pickBuilding();
        if (hit && cbs.onBuildingClick) cbs.onBuildingClick(hit);
      }
    });

    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      cam.radius = THREE.MathUtils.clamp(cam.radius * (1 + Math.sign(e.deltaY) * 0.09), 18, 130);
    }, { passive: false });
  }

  function pickBuilding() {
    raycaster.setFromCamera(pointer, camera);
    const groups = Object.values(buildingMeshes);
    const meshes = [];
    groups.forEach(g => g.traverse(o => { if (o.isMesh) { o.userData.instId = g.userData.instId; meshes.push(o); } }));
    const hits = raycaster.intersectObjects(meshes, false);
    return hits.length ? hits[0].object.userData.instId : null;
  }

  /* ---------- 주민 ---------- */
  function walkableTiles() {
    const list = [];
    for (let x = 0; x < GRID; x++) for (let z = 0; z < GRID; z++) {
      if (tiles[x][z] === 'grass' || tiles[x][z] === 'road') list.push([x, z]);
    }
    return list;
  }

  function spawnVillagers(n) {
    const bodyColors = [0x4d8fd6, 0xc07f2b, 0x2fa07f, 0xa96fd0, 0x8a8a8a, 0xc75c5c];
    const spots = walkableTiles();
    for (let i = 0; i < n; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.5, 3, 8),
        new THREE.MeshLambertMaterial({ color: bodyColors[i % bodyColors.length] }));
      body.position.y = 0.62;
      body.castShadow = true;
      g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8),
        new THREE.MeshLambertMaterial({ color: 0xf0c8a0 }));
      head.position.y = 1.18;
      head.castShadow = true;
      g.add(head);
      const [tx, tz] = spots[Math.floor(Math.random() * spots.length)];
      const c = tileCenter(tx, tz);
      g.position.set(c.x + rand(-1, 1), 0, c.z + rand(-1, 1));
      g.userData = { target: null, speed: rand(1.0, 2.0), phase: rand(0, 6.28) };
      scene.add(g);
      villagers.push(g);
    }
  }

  function updateVillagers(dt, t) {
    const spots = walkableTiles();
    for (const v of villagers) {
      const u = v.userData;
      if (!u.target) {
        const [tx, tz] = spots[Math.floor(Math.random() * spots.length)];
        const c = tileCenter(tx, tz);
        u.target = new THREE.Vector3(c.x + rand(-1.2, 1.2), 0, c.z + rand(-1.2, 1.2));
      }
      const dir = u.target.clone().sub(v.position);
      dir.y = 0;
      const dist = dir.length();
      if (dist < 0.3) { u.target = null; continue; }
      dir.normalize();
      v.position.addScaledVector(dir, u.speed * dt);
      v.rotation.y = Math.atan2(dir.x, dir.z);
      v.position.y = Math.abs(Math.sin(t * 8 + u.phase)) * 0.06;
    }
  }

  /* ---------- 프레임 업데이트 ---------- */
  function update(dt, t) {
    // 카메라
    const cp = new THREE.Vector3(
      cam.target.x + cam.radius * Math.sin(cam.phi) * Math.sin(cam.theta),
      cam.target.y + cam.radius * Math.cos(cam.phi),
      cam.target.z + cam.radius * Math.sin(cam.phi) * Math.cos(cam.theta)
    );
    camera.position.copy(cp);
    camera.lookAt(cam.target);

    // 등장 애니메이션
    for (const id in buildingMeshes) {
      const g = buildingMeshes[id];
      if (g.userData.pop !== undefined && g.userData.pop < 1) {
        g.userData.pop = Math.min(1, g.userData.pop + dt * 2.4);
        const k = g.userData.pop;
        const s = 1 + Math.sin(k * Math.PI) * 0.12;
        g.scale.setScalar(k < 1 ? k * s : 1);
        if (g.userData.pop >= 1) delete g.userData.pop;
      }
    }

    // 고스트/호버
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
        ghost.position.set(c.x, 0, c.z);
        ghost.visible = true;
        const tint = ghostValid ? 0x44dd66 : 0xdd4444;
        ghost.traverse(o => { if (o.isMesh && o.material.emissive) o.material.emissive.setHex(tint); });
      } else {
        ghost.visible = false;
        ghostTile = null;
      }
    } else if (mode.type === 'none' || mode.type === 'bulldoze') {
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(groundMesh, false);
      hoverRing.visible = false;
      if (hits.length && mode.type === 'bulldoze') {
        const p = hits[0].point;
        hoverRing.position.set(p.x, 0.15, p.z);
        hoverRing.visible = true;
      }
    }

    // 구름
    for (const c of clouds) {
      c.position.x += c.userData.speed * dt;
      if (c.position.x > HALF * 2.2) c.position.x = -HALF * 2.2;
    }

    updateVillagers(dt, t);
    renderer.render(scene, camera);
  }

  function focusCamera() {
    cam.target.set(0, 0, 2);
    cam.radius = 62;
  }

  return {
    init, update, resize, setMode, getMode,
    addBuilding, removeBuilding, canPlace, focusCamera,
    get GRID() { return GRID; },
  };
})();
