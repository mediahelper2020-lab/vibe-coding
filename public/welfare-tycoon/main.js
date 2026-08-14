/* =========================================================
 * 마을 사회복지 타이쿤 — 부트스트랩 & 게임 루프
 * ========================================================= */
'use strict';

(() => {

  const canvas = document.getElementById('scene');
  let pendingBuildDefId = null;

  /* ---------- 모드 제어 ---------- */
  function startBuild(defId) {
    const def = Sim.getDef(defId);
    if (Sim.state.budget < def.cost) { UI.toast('예산이 부족합니다.', 'err'); return; }
    pendingBuildDefId = defId;
    World.setMode({ type: 'build', defId });
    UI.closePanel();
    UI.showModeHint(`${def.icon} ${def.name} — 빈 잔디밭을 클릭해 배치하세요 (${Sim.fmtWon(def.cost)})`);
  }

  function startBulldoze() {
    World.setMode({ type: 'bulldoze' });
    UI.closePanel();
    UI.showModeHint('🧨 철거할 시설을 클릭하세요 (30% 환급)');
  }

  function cancelMode() {
    pendingBuildDefId = null;
    World.setMode({ type: 'none' });
    UI.hideModeHint();
  }

  /* ---------- 월드 콜백 ---------- */
  function onTileClick(x, z) {
    if (!pendingBuildDefId) return;
    const r = Sim.build(pendingBuildDefId, x, z);
    if (!r.ok) { UI.toast(r.msg, 'err'); return; }
    World.addBuilding(r.inst);
    UI.sfx.place();
    Sim.save();
    UI.refresh();
    cancelMode();
  }

  function onBuildingClick(instId) {
    const mode = World.getMode();
    if (mode.type === 'bulldoze') {
      const inst = Sim.state.buildings.find(b => b.id === instId);
      if (!inst) return;
      const def = Sim.getDef(inst.defId);
      const m = UI.showModal(`
        <h2>🧨 ${def.icon} ${def.name} 철거</h2>
        <p class="lead">철거하면 건축비의 30%(${Sim.fmtWon(Math.round(def.cost * 0.3))})를 환급받습니다.<br>이 시설에서 운영 중인 프로그램은 중단됩니다.</p>
        <div class="row" style="margin-top:14px; justify-content:flex-end; gap:8px">
          <button class="btn ghostb" id="dzNo">취소</button>
          <button class="btn danger" id="dzYes">철거</button>
        </div>`);
      m.querySelector('#dzNo').onclick = UI.closeModal;
      m.querySelector('#dzYes').onclick = () => {
        UI.closeModal();
        demolish(instId);
        cancelMode();
      };
    } else {
      UI.openBuildingInfo(instId);
    }
  }

  function demolish(instId) {
    const inst = Sim.state.buildings.find(b => b.id === instId);
    if (!inst) return;
    const instCopy = { ...inst };
    const r = Sim.demolish(instId);
    if (r.ok) {
      World.removeBuilding(instId, instCopy);
      UI.sfx.bad();
      UI.toast(`${r.def.name} 철거 완료. ${Sim.fmtWon(r.refund)} 환급.`);
      Sim.save();
      UI.refresh();
    }
  }

  /* ---------- 시작 ---------- */
  World.init(canvas, { onTileClick, onBuildingClick, onCancel: cancelMode });
  UI.init({ startBuild, startBulldoze, cancelMode, demolish });

  function bootWithState() {
    // 저장된 시설을 3D 월드에 복원
    for (const inst of Sim.state.buildings) World.addBuilding(inst);
    UI.resetLogFeed();
    UI.refresh();
  }

  const saved = Sim.load();
  UI.showIntro(!!saved,
    (name) => {           // 새로 시작
      Sim.reset();
      Sim.newGame(name);
      Sim.save();
      bootWithState();
      UI.toast(`${name}에 오신 것을 환영합니다! 먼저 🏗️ 건설 메뉴를 열어 보세요.`, 'ok');
    },
    () => {               // 이어하기
      bootWithState();
      UI.toast(`${Sim.state.village} ${Sim.state.year}년차 ${Sim.state.month}월부터 이어합니다.`, 'ok');
    });

  /* ---------- 렌더 루프 ---------- */
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    World.update(dt, now / 1000);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
