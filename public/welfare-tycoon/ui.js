/* =========================================================
 * 마을 사회복지 타이쿤 — UI (HUD, 패널, 모달, 차트, 사운드)
 * ========================================================= */
'use strict';

const UI = (() => {

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const stars = (r) => '★'.repeat(Math.round(r)) + '☆'.repeat(5 - Math.round(r));
  const fmt = Sim.fmtWon;

  let currentPanel = null;
  let autoTimer = null;
  let renderedLogCount = 0;
  let hooks = {}; // main.js 콜백 {startBuild, cancelMode, demolish}

  /* ---------- 사운드 (WebAudio 미니 신스) ---------- */
  let audioCtx = null;
  let muted = localStorage.getItem('wt_muted') === '1';
  function beep(freq, dur = 0.08, type = 'sine', gain = 0.05) {
    if (muted) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(gain, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur);
    } catch (e) { /* ignore */ }
  }
  const sfx = {
    click: () => beep(660, .05, 'square', .03),
    place: () => { beep(392, .09, 'triangle', .06); setTimeout(() => beep(523, .12, 'triangle', .06), 70); },
    month: () => { beep(523, .1, 'sine', .05); setTimeout(() => beep(659, .14, 'sine', .05), 90); },
    good:  () => { beep(523, .09); setTimeout(() => beep(659, .09), 80); setTimeout(() => beep(784, .16), 160); },
    bad:   () => beep(196, .18, 'sawtooth', .04),
  };

  /* ---------- 토스트 ---------- */
  function toast(msg, kind = '') {
    const t = document.createElement('div');
    t.className = 'toast ' + kind;
    t.textContent = msg;
    $('#toasts').appendChild(t);
    if (kind === 'err') sfx.bad();
    setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .4s'; }, 2600);
    setTimeout(() => t.remove(), 3100);
  }

  /* ---------- 모달 ---------- */
  function showModal(html, opts = {}) {
    const wrap = $('#modalWrap'), m = $('#modal');
    m.innerHTML = html;
    wrap.style.display = 'flex';
    wrap.onclick = (e) => { if (e.target === wrap && !opts.locked) closeModal(); };
    return m;
  }
  function closeModal() { $('#modalWrap').style.display = 'none'; }
  function isModalOpen() { return $('#modalWrap').style.display === 'flex'; }

  /* ---------- HUD ---------- */
  function refresh() {
    const G = Sim.state;
    if (!G) return;
    $('#hudVillage').textContent = '🏘️ ' + G.village;
    $('#hudDate').textContent = `${G.year}년차 ${G.month}월`;
    const b = $('#hudBudget');
    b.textContent = '💰 ' + fmt(G.budget);
    b.classList.toggle('minus', G.budget < 0);
    const monthly = Sim.upkeepTotal() + G.programs.filter(p => p.active).reduce((s, p) => s + p.budget, 0);
    $('#hudUpkeep').textContent = `월 고정지출 ${fmt(monthly)} · 누적 집행 ${fmt(G.totalSpent)}`;

    const pop = Sim.totalPop(), sat = Sim.avgSat();
    $('#mPop').textContent = pop.toLocaleString() + '명';
    $('#mPopBar').style.width = Math.min(100, pop / Sim.GOAL.pop * 100) + '%';
    $('#mSat').textContent = sat.toFixed(0) + '점';
    $('#mSatBar').style.width = sat + '%';
    $('#mRep').textContent = G.rep.toFixed(0) + '점';
    $('#mRepBar').style.width = G.rep + '%';
    const pd = Math.min(100, pop / Sim.GOAL.pop * 100).toFixed(0);
    const sd = Math.min(100, sat / Sim.GOAL.sat * 100).toFixed(0);
    $('#goalProgress').innerHTML = G.won
      ? '<span class="goalhit">🏆 목표 달성! 전국이 주목하는 복지도시입니다.</span>'
      : `달성률 — 인구 ${pd}% · 만족도 ${sd}%`;

    const nOpen = Sim.openCases().length;
    const badge = $('#caseBadge');
    badge.style.display = nOpen ? '' : 'none';
    badge.textContent = nOpen;

    renderLog();
  }

  function renderLog() {
    const G = Sim.state;
    const feed = $('#logfeed');
    while (renderedLogCount < G.log.length) {
      const item = G.log[renderedLogCount++];
      const d = document.createElement('div');
      d.className = 'logitem ' + (item.kind || '');
      d.innerHTML = `<span class="ym">${esc(item.ym)}</span>${esc(item.text)}`;
      feed.prepend(d);
      while (feed.children.length > 40) feed.lastChild.remove();
    }
  }
  function resetLogFeed() { renderedLogCount = 0; $('#logfeed').innerHTML = ''; }

  /* ---------- 사이드 패널 ---------- */
  function openPanel(name) {
    currentPanel = name;
    $('#sidepanel').style.display = 'flex';
    document.querySelectorAll('#toolbar .tbtn[data-panel]').forEach(b =>
      b.classList.toggle('on', b.dataset.panel === name));
    const render = { build: renderBuild, programs: renderPrograms, cases: renderCases, stats: renderStats }[name];
    render && render();
  }
  function closePanel() {
    currentPanel = null;
    $('#sidepanel').style.display = 'none';
    document.querySelectorAll('#toolbar .tbtn[data-panel]').forEach(b => b.classList.remove('on'));
  }
  function rerenderPanel() { if (currentPanel) openPanel(currentPanel); }

  /* ---------- 건설 패널 ---------- */
  function renderBuild() {
    const G = Sim.state;
    $('#panelTitle').textContent = '🏗️ 복지시설 건설';
    const body = $('#panelBody');
    let html = `<p class="muted" style="margin-bottom:10px">시설을 고르면 3D 지도 위에서 빈 잔디밭을 클릭해 지을 수 있습니다. 나무가 있는 칸은 벌목 후 지어집니다.</p>`;
    for (const def of DATA.BUILDINGS) {
      const built = G.buildings.filter(b => b.defId === def.id).length;
      const afford = G.budget >= def.cost;
      html += `
      <div class="card">
        <div class="row spread">
          <h3>${def.icon} ${esc(def.name)} ${built ? `<span class="chip">보유 ${built}</span>` : ''}</h3>
          <span class="price">${fmt(def.cost)}</span>
        </div>
        <div class="desc">${esc(def.desc)}</div>
        <div class="row spread" style="margin-top:8px">
          <span class="muted">유지비 ${fmt(def.upkeep)}/월 · ${def.size}×${def.size}칸${def.cap ? ` · 정원 ${def.cap}명` : ''}</span>
          <button class="btn small" data-build="${def.id}" ${afford ? '' : 'disabled'}>${afford ? '짓기' : '예산 부족'}</button>
        </div>
      </div>`;
    }
    html += `
      <div class="card">
        <div class="row spread">
          <h3>🧨 철거 모드</h3>
          <button class="btn small danger" id="bulldozeBtn">철거하기</button>
        </div>
        <div class="desc">지도에서 시설을 클릭하면 건축비의 30%를 환급받고 철거합니다.</div>
      </div>`;
    body.innerHTML = html;
    body.querySelectorAll('[data-build]').forEach(btn => btn.onclick = () => {
      sfx.click();
      hooks.startBuild(btn.dataset.build);
    });
    $('#bulldozeBtn').onclick = () => { sfx.click(); hooks.startBulldoze(); };
  }

  /* ---------- 프로그램 패널 ---------- */
  function targetChip(t) {
    if (t === 'all') return `<span class="chip all"><i></i>전체 주민</span>`;
    const g = DATA.GROUPS[t];
    return `<span class="chip ${t}"><i></i>${g.label}</span>`;
  }

  function renderPrograms() {
    const G = Sim.state;
    $('#panelTitle').textContent = '📋 복지 프로그램';
    const body = $('#panelBody');
    const hostable = Sim.hostableFacilities();
    let html = '';
    if (!hostable.length) {
      html += `<div class="card"><h3>먼저 시설이 필요합니다</h3>
        <div class="desc">프로그램은 복지관·센터 같은 시설에서 열립니다. <b>건설 메뉴</b>에서 프로그램 운영이 가능한 시설(경로당·복지관 등)을 먼저 지어 주세요.</div></div>`;
    } else {
      html += `<button class="btn" id="newProgramBtn" style="width:100%;margin-bottom:12px">＋ 새 프로그램 만들기</button>`;
    }
    if (!G.programs.length) {
      html += `<p class="muted">아직 운영 중인 프로그램이 없습니다. 제목과 세부 설명을 직접 써서 우리 마을만의 프로그램을 기획해 보세요.</p>`;
    }
    for (const p of [...G.programs].reverse()) {
      const def = Sim.getDef(p.facilityDefId);
      const last = p.history[p.history.length - 1];
      html += `
      <div class="card">
        <div class="row spread">
          <h3>${esc(p.title)}</h3>
          ${targetChip(p.target)}
        </div>
        <div class="desc" style="margin:4px 0 6px">${esc(p.desc)}</div>
        <div class="muted">${def.icon} ${esc(def.name)} · ${fmt(p.budget)}/월 · 누적 ${p.totalParticipants.toLocaleString()}명 참여</div>`;
      if (last) {
        html += `
        <div class="row spread" style="margin-top:8px">
          <span><b>${last.participants}명</b> 참여 <span class="muted">(지난달)</span></span>
          <span class="stars" title="만족 평점 ${last.rating}">${stars(last.rating)} ${last.rating.toFixed(1)}</span>
        </div>`;
        for (const c of last.comments) {
          html += `<div class="commentbox"><b>${esc(c.name)} (${c.age}세)</b> — ${esc(c.text)}</div>`;
        }
      } else if (p.active) {
        html += `<div class="muted" style="margin-top:6px">🕐 다음 달부터 운영 결과가 나옵니다.</div>`;
      }
      html += `
        <div class="row" style="margin-top:10px">
          <button class="btn small ${p.active ? 'ghostb' : ''}" data-ptoggle="${p.id}">${p.active ? '⏸ 중단' : '▶ 재개'}</button>
          ${p.history.length > 1 ? `<button class="btn small ghostb" data-phist="${p.id}">지난 기록</button>` : ''}
        </div>
      </div>`;
    }
    body.innerHTML = html;
    const nb = $('#newProgramBtn');
    if (nb) nb.onclick = openProgramForm;
    body.querySelectorAll('[data-ptoggle]').forEach(b => b.onclick = () => {
      const p = G.programs.find(q => q.id === b.dataset.ptoggle);
      const r = Sim.setProgramActive(p.id, !p.active);
      if (r && r.ok === false) toast(r.msg, 'err');
      refresh(); renderPrograms();
    });
    body.querySelectorAll('[data-phist]').forEach(b => b.onclick = () => openProgramHistory(b.dataset.phist));
  }

  function openProgramForm() {
    const G = Sim.state;
    const hostable = Sim.hostableFacilities();
    const ex = DATA.PROGRAM_EXAMPLES[Math.floor(Math.random() * DATA.PROGRAM_EXAMPLES.length)];
    const facOpts = hostable.map(b => {
      const def = Sim.getDef(b.defId);
      return `<option value="${b.id}">${def.icon} ${esc(def.name)} (정원 ${def.cap}명)</option>`;
    }).join('');
    const budgetOpts = DATA.PROGRAM_BUDGETS.map((b, i) =>
      `<option value="${b.value}" ${i === 1 ? 'selected' : ''}>${b.label}</option>`).join('');

    const m = showModal(`
      <h2>📝 새 프로그램 기획</h2>
      <p class="lead">제목과 설명에 담긴 <b>키워드</b>(건강·요리·나들이·스마트폰·일자리…)에 따라 대상별 호응이 달라집니다. 정성 들여 쓸수록 참여율이 올라갑니다.</p>
      <label class="fl">프로그램 제목</label>
      <input type="text" id="pfTitle" maxlength="30" placeholder="예) ${esc(ex.t)}" />
      <label class="fl">세부 설명</label>
      <textarea id="pfDesc" maxlength="200" placeholder="예) ${esc(ex.d)}"></textarea>
      <div id="pfKeywords" class="muted" style="margin-top:6px">감지된 키워드: 없음</div>
      <label class="fl">대상</label>
      <select id="pfTarget">
        <option value="all">전체 주민</option>
        <option value="senior">독거노인</option>
        <option value="disabled">발달장애인</option>
        <option value="basic">기초생활수급자</option>
        <option value="general">일반 주민</option>
      </select>
      <label class="fl">운영 시설</label>
      <select id="pfFacility">${facOpts}</select>
      <label class="fl">월 운영 예산</label>
      <select id="pfBudget">${budgetOpts}</select>
      <div class="row" style="margin-top:16px; justify-content:flex-end; gap:8px">
        <button class="btn ghostb" id="pfCancel">취소</button>
        <button class="btn" id="pfSubmit">프로그램 개설</button>
      </div>
    `);
    const updateKw = () => {
      const text = $('#pfTitle').value + ' ' + $('#pfDesc').value;
      const kws = Sim.detectKeywords(text);
      $('#pfKeywords').innerHTML = kws.length
        ? '🔍 감지된 키워드: ' + kws.map(k => `<b style="color:var(--accent)">${k.label}</b>`).join(', ') + ' — 관심 있는 주민의 호응이 올라갑니다!'
        : '감지된 키워드: 없음 — 건강, 요리, 나들이, 스마트폰 같은 단어를 넣어 보세요.';
    };
    $('#pfTitle').oninput = updateKw;
    $('#pfDesc').oninput = updateKw;
    $('#pfCancel').onclick = closeModal;
    $('#pfSubmit').onclick = () => {
      const r = Sim.createProgram({
        title: $('#pfTitle').value,
        desc: $('#pfDesc').value,
        target: $('#pfTarget').value,
        budget: Number($('#pfBudget').value),
        facilityInstId: $('#pfFacility').value,
      });
      if (!r.ok) { toast(r.msg, 'err'); return; }
      sfx.good();
      toast(`「${r.program.title}」 개설! 다음 달부터 운영됩니다.`, 'ok');
      closeModal();
      Sim.save(); refresh(); rerenderPanel();
    };
  }

  function openProgramHistory(pid) {
    const p = Sim.state.programs.find(q => q.id === pid);
    if (!p) return;
    let rows = '';
    for (const h of [...p.history].reverse()) {
      rows += `<tr><td>${h.turn}개월차</td><td>${h.participants}명</td><td>${h.rating.toFixed(1)}</td></tr>`;
    }
    showModal(`
      <h2>「${esc(p.title)}」 운영 기록</h2>
      <table class="datatable" style="margin-top:10px">
        <tr><th>시점</th><th>참여자</th><th>평점</th></tr>${rows}
      </table>
      <div class="row" style="margin-top:14px; justify-content:flex-end">
        <button class="btn ghostb" onclick="UI.closeModal()">닫기</button>
      </div>
    `);
  }

  /* ---------- 사례관리 패널 ---------- */
  function renderCases() {
    const G = Sim.state;
    $('#panelTitle').textContent = '🤝 사례관리';
    const body = $('#panelBody');
    const open = Sim.openCases();
    let html = `<p class="muted" style="margin-bottom:10px">
      도움이 필요한 주민 한 분 한 분의 이야기입니다. 취약점(욕구)에 맞는 <b>지역자원</b>을 연계해 위기를 해소하고 사례를 종결하세요.
      지금까지 <b style="color:var(--good)">${G.closedCases}건</b> 종결.</p>`;
    if (!open.length) html += `<div class="card"><div class="desc">현재 접수된 사례가 없습니다. 훌륭해요! 새 사례는 매달 발굴됩니다.</div></div>`;
    for (const c of open) {
      const g = DATA.GROUPS[c.group];
      const solved = c.needs.filter(n => n.resolved).length;
      const monthsOpen = G.turn - c.openedTurn;
      html += `
      <div class="card" style="cursor:pointer" data-case="${c.id}">
        <div class="row spread">
          <h3>${esc(c.name)} <span class="muted">(${c.age}세)</span></h3>
          <span class="chip ${c.group}"><i></i>${g.label}</span>
        </div>
        <div class="desc" style="margin:4px 0 8px">${esc(c.story)}</div>
        <div class="row spread">
          <span class="row" style="gap:5px">${c.needs.map(n =>
            `<span class="chip" style="${n.resolved ? 'color:var(--good)' : ''}">${DATA.NEEDS[n.cat].icon} ${DATA.NEEDS[n.cat].label}${n.resolved ? ' ✓' : ''}</span>`).join('')}
          </span>
        </div>
        <div class="muted" style="margin-top:6px">${solved}/${c.needs.length} 해결 · 접수 ${monthsOpen}개월 경과${monthsOpen >= 4 ? ' <b style="color:var(--bad)">· 개입 시급!</b>' : ''}</div>
      </div>`;
    }
    body.innerHTML = html;
    body.querySelectorAll('[data-case]').forEach(el => el.onclick = () => openCaseModal(el.dataset.case));
  }

  function openCaseModal(caseId) {
    const G = Sim.state;
    const c = G.cases.find(x => x.id === caseId);
    if (!c) return;
    const g = DATA.GROUPS[c.group];
    let needsHtml = '';
    c.needs.forEach((n, idx) => {
      const nd = DATA.NEEDS[n.cat];
      if (n.resolved) {
        needsHtml += `
        <div class="need resolved">
          <div class="nt">${nd.icon} ${nd.label} <span style="color:var(--good);font-size:12px">✓ 해결됨</span></div>
          <div class="nd">「${esc(n.resource)}」 연계로 해결되었습니다.</div>
        </div>`;
      } else {
        const opts = DATA.RESOURCES.map(r => {
          const bits = [];
          bits.push(r.cost > 0 ? fmt(r.cost) : '무료');
          if (r.req) {
            const b = DATA.BUILDINGS.find(x => x.id === r.req);
            bits.push(`${b.name} 필요${Sim.hasBuilding(r.req) ? '(보유중)' : '(미보유)'}`);
          }
          return `<option value="${r.id}">${esc(r.name)} · ${bits.join(' · ')}</option>`;
        }).join('');
        needsHtml += `
        <div class="need">
          <div class="nt">${nd.icon} ${nd.label}</div>
          <div class="nd">${esc(nd.desc)}</div>
          <div class="linkrow">
            <select data-needsel="${idx}"><option value="">지역자원 선택…</option>${opts}</select>
            <button class="btn small" data-needlink="${idx}">연계</button>
          </div>
        </div>`;
      }
    });
    const m = showModal(`
      <h2>📂 ${esc(c.name)} <span class="muted" style="font-size:14px">(${c.age}세)</span> <span class="chip ${c.group}" style="vertical-align:2px"><i></i>${g.label}</span></h2>
      <p class="lead" style="margin-top:6px">${esc(c.story)}</p>
      <p class="muted" style="margin-top:8px">💡 어떤 자원이 이 분의 상황에 맞을지 이야기를 다시 읽어 보세요. 맞지 않는 연계는 효과가 없습니다.</p>
      ${needsHtml}
      <div class="row" style="margin-top:16px; justify-content:flex-end">
        <button class="btn ghostb" onclick="UI.closeModal()">닫기</button>
      </div>
    `);
    m.querySelectorAll('[data-needlink]').forEach(btn => btn.onclick = () => {
      const idx = Number(btn.dataset.needlink);
      const sel = m.querySelector(`[data-needsel="${idx}"]`);
      if (!sel.value) { toast('연계할 지역자원을 먼저 선택하세요.', 'err'); return; }
      const r = Sim.linkResource(c.id, idx, sel.value);
      if (!r.ok) { toast(r.msg, 'err'); Sim.save(); refresh(); return; }
      if (r.closed) {
        sfx.good();
        showModal(`
          <h2>🎉 사례 종결!</h2>
          <p class="lead"><b>${esc(c.name)}</b>님의 모든 욕구가 해결되었습니다.<br>"${esc(G.village)} 덕분에 다시 살아갈 힘이 생겼어요. 정말 고맙습니다."</p>
          <p class="muted" style="margin-top:8px">마을 평판과 ${g.label} 만족도가 올랐습니다.</p>
          <div class="row" style="margin-top:14px; justify-content:flex-end">
            <button class="btn" onclick="UI.closeModal()">보람차다!</button>
          </div>`);
      } else {
        sfx.place();
        toast('자원 연계 성공! 남은 욕구도 살펴보세요.', 'ok');
        openCaseModal(caseId);
      }
      Sim.save(); refresh();
      if (currentPanel === 'cases') renderCases();
    });
  }

  /* ---------- 통계 패널 ---------- */
  let statsAsTable = false;
  function renderStats() {
    const G = Sim.state;
    $('#panelTitle').textContent = '📊 마을 통계';
    const body = $('#panelBody');
    const pop = Sim.totalPop(), sat = Sim.avgSat();
    const vulnerable = G.pop.senior + G.pop.disabled + G.pop.basic;
    body.innerHTML = `
      <div class="statgrid">
        <div class="stattile"><div class="k">인구</div><div class="v">${pop.toLocaleString()}명</div></div>
        <div class="stattile"><div class="k">취약계층 비율</div><div class="v">${(vulnerable / pop * 100).toFixed(0)}%</div></div>
        <div class="stattile"><div class="k">총 수입(교부+후원)</div><div class="v">${fmt(5e9 + G.totalGrant)}</div></div>
        <div class="stattile"><div class="k">누적 집행액</div><div class="v">${fmt(G.totalSpent)}</div></div>
        <div class="stattile"><div class="k">운영 프로그램</div><div class="v">${G.programs.filter(p => p.active).length}개</div></div>
        <div class="stattile"><div class="k">종결 사례</div><div class="v">${G.closedCases}건</div></div>
      </div>
      <div class="row spread" style="margin-bottom:8px">
        <span class="muted">월별 추이</span>
        <button class="btn small ghostb" id="statTableBtn">${statsAsTable ? '차트로 보기' : '표로 보기'}</button>
      </div>
      <div id="statCharts" style="display:${statsAsTable ? 'none' : 'block'}">
        <div class="chartbox"><h4>인구 추이 (명)</h4><canvas id="chartPop" height="150"></canvas></div>
        <div class="chartbox"><h4>평균 만족도 추이 (점)</h4><canvas id="chartSat" height="150"></canvas></div>
      </div>
      <div id="statTable" style="display:${statsAsTable ? 'block' : 'none'}" class="chartbox"></div>
      <div class="chartbox">
        <h4>대상별 만족도</h4>
        ${DATA.GROUP_IDS.map(gid => {
          const g = DATA.GROUPS[gid];
          return `<div class="hbar">
            <span class="lb"><i style="background:${g.color}"></i>${g.label}</span>
            <span class="track"><i style="width:${G.sat[gid]}%;background:${g.color}"></i></span>
            <span class="vv">${G.sat[gid].toFixed(0)}점</span></div>`;
        }).join('')}
      </div>
      <div class="chartbox">
        <h4>인구 구성</h4>
        ${DATA.GROUP_IDS.map(gid => {
          const g = DATA.GROUPS[gid];
          return `<div class="hbar">
            <span class="lb"><i style="background:${g.color}"></i>${g.label}</span>
            <span class="track"><i style="width:${G.pop[gid] / pop * 100}%;background:${g.color}"></i></span>
            <span class="vv">${G.pop[gid].toLocaleString()}명</span></div>`;
        }).join('')}
      </div>`;
    $('#statTableBtn').onclick = () => { statsAsTable = !statsAsTable; renderStats(); };
    if (statsAsTable) {
      let rows = '';
      for (const h of [...G.history].reverse().slice(0, 36)) {
        rows += `<tr><td>${esc(h.label)}</td><td>${h.pop.toLocaleString()}</td><td>${h.sat.toFixed(1)}</td><td>${h.rep}</td><td>${fmt(h.budget)}</td></tr>`;
      }
      $('#statTable').innerHTML = `<table class="datatable">
        <tr><th>시점</th><th>인구(명)</th><th>만족도(점)</th><th>평판(점)</th><th>예산</th></tr>${rows}</table>`;
    } else {
      drawLineChart($('#chartPop'), G.history.map(h => h.pop), G.history.map(h => h.label),
        { color: '#4d8fd6', fmt: v => v.toLocaleString() + '명' });
      drawLineChart($('#chartSat'), G.history.map(h => h.sat), G.history.map(h => h.label),
        { color: '#2fa07f', fmt: v => v.toFixed(1) + '점', yMax: 100 });
    }
  }

  /* ---------- 라인 차트 (호버 툴팁 포함) ---------- */
  function drawLineChart(canvas, values, labels, opts) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = canvas.clientWidth || canvas.parentElement.clientWidth - 24;
    const H = canvas.getAttribute('height') ? Number(canvas.getAttribute('height')) : 150;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.height = H + 'px';
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    const padL = 44, padR = 14, padT = 12, padB = 22;
    const iw = W - padL - padR, ih = H - padT - padB;

    const vMin = 0;
    let vMax = opts.yMax || Math.max(...values) * 1.15;
    if (vMax <= vMin) vMax = vMin + 1;
    const xAt = i => padL + (values.length <= 1 ? iw / 2 : i / (values.length - 1) * iw);
    const yAt = v => padT + ih - (v - vMin) / (vMax - vMin) * ih;

    function render(hoverIdx = -1) {
      ctx.clearRect(0, 0, W, H);
      // 그리드(은은하게)
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.fillStyle = '#8496a9';
      ctx.font = '10px sans-serif';
      ctx.lineWidth = 1;
      const ticks = 4;
      for (let i = 0; i <= ticks; i++) {
        const v = vMin + (vMax - vMin) * i / ticks;
        const y = yAt(v);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
        ctx.textAlign = 'right';
        ctx.fillText(Math.round(v).toLocaleString(), padL - 6, y + 3);
      }
      // x 라벨(처음/중간/끝)
      ctx.textAlign = 'center';
      const li = [0, Math.floor((labels.length - 1) / 2), labels.length - 1];
      new Set(li).forEach(i => { if (labels[i]) ctx.fillText(labels[i], xAt(i), H - 6); });

      if (!values.length) return;
      // 영역 채움
      ctx.beginPath();
      values.forEach((v, i) => i ? ctx.lineTo(xAt(i), yAt(v)) : ctx.moveTo(xAt(i), yAt(v)));
      const lastX = xAt(values.length - 1);
      ctx.lineTo(lastX, padT + ih); ctx.lineTo(xAt(0), padT + ih); ctx.closePath();
      ctx.fillStyle = opts.color + '22';
      ctx.fill();
      // 라인
      ctx.beginPath();
      values.forEach((v, i) => i ? ctx.lineTo(xAt(i), yAt(v)) : ctx.moveTo(xAt(i), yAt(v)));
      ctx.strokeStyle = opts.color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
      // 마지막 값 직접 라벨
      const lv = values[values.length - 1];
      ctx.fillStyle = '#eef4fb'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'right';
      ctx.fillText(opts.fmt(lv), Math.min(W - padR, lastX + 4), Math.max(12, yAt(lv) - 8));
      ctx.beginPath(); ctx.arc(lastX, yAt(lv), 3.5, 0, 7); ctx.fillStyle = opts.color; ctx.fill();

      // 호버 크로스헤어 + 툴팁
      if (hoverIdx >= 0 && hoverIdx < values.length) {
        const hx = xAt(hoverIdx), hv = values[hoverIdx], hy = yAt(hv);
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, padT + ih); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(hx, hy, 4.5, 0, 7);
        ctx.fillStyle = opts.color; ctx.fill();
        ctx.strokeStyle = '#16202c'; ctx.lineWidth = 2; ctx.stroke();
        const txt = `${labels[hoverIdx]} · ${opts.fmt(hv)}`;
        ctx.font = 'bold 11px sans-serif';
        const tw = ctx.measureText(txt).width + 14;
        let tx = Math.min(W - padR - tw, Math.max(padL, hx - tw / 2));
        const ty = 2;
        ctx.fillStyle = 'rgba(10,16,24,0.92)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(tx, ty, tw, 18, 5); else ctx.rect(tx, ty, tw, 18);
        ctx.fill();
        ctx.fillStyle = '#eef4fb'; ctx.textAlign = 'center';
        ctx.fillText(txt, tx + tw / 2, ty + 13);
      }
    }
    render();
    canvas.onmousemove = (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = (e.clientX - rect.left);
      let idx = Math.round((mx - padL) / (iw || 1) * (values.length - 1));
      idx = Math.max(0, Math.min(values.length - 1, idx));
      render(idx);
    };
    canvas.onmouseleave = () => render();
  }

  /* ---------- 시설 정보 모달 ---------- */
  function openBuildingInfo(instId) {
    const G = Sim.state;
    const inst = G.buildings.find(b => b.id === instId);
    if (!inst) return;
    const def = Sim.getDef(inst.defId);
    const progs = G.programs.filter(p => p.facilityInstId === instId && p.active);
    showModal(`
      <h2>${def.icon} ${esc(def.name)}</h2>
      <p class="lead">${esc(def.desc)}</p>
      <p class="muted" style="margin-top:8px">유지비 ${fmt(def.upkeep)}/월${def.cap ? ` · 프로그램 정원 ${def.cap}명` : ''}</p>
      ${progs.length ? `<p class="muted" style="margin-top:6px">운영 중인 프로그램: ${progs.map(p => `「${esc(p.title)}」`).join(', ')}</p>` : ''}
      <div class="row" style="margin-top:16px; justify-content:flex-end; gap:8px">
        <button class="btn danger small" id="biDemolish">철거 (30% 환급)</button>
        <button class="btn ghostb" onclick="UI.closeModal()">닫기</button>
      </div>
    `);
    $('#biDemolish').onclick = () => { closeModal(); hooks.demolish(instId); };
  }

  /* ---------- 인트로/승리/메뉴 ---------- */
  function showIntro(hasSave, onNew, onContinue) {
    const m = showModal(`
      <h2>🏘️ 마을 사회복지 타이쿤</h2>
      <p class="lead">
        인구 <b>500명</b>의 작은 마을에 사회복지 예산 <b style="color:#ffd98a">50억 원</b>이 교부되었습니다.<br>
        주민의 절반은 <b>독거노인·발달장애인·기초생활수급자</b>입니다.<br><br>
        🏗️ 복지관·가족센터 같은 <b>복지시설을 건축</b>하고,<br>
        📋 제목과 설명을 직접 쓰는 <b>나만의 복지 프로그램</b>을 운영하고,<br>
        🤝 <b>사례관리</b>로 위기 주민에게 지역자원을 연계하세요.<br><br>
        복지가 좋다는 소문이 나면 다른 지역에서 사람들이 이사 옵니다.<br>
        🎯 목표: <b>인구 1,000명 · 평균 만족도 80점</b>
      </p>
      <p class="muted" style="margin-top:10px">🖱️ 좌드래그 회전 · 우드래그 이동 · 휠 확대/축소 · ▶ 버튼으로 한 달씩 진행</p>
      <label class="fl">마을 이름</label>
      <input type="text" id="introName" maxlength="10" value="행복마을" />
      <div class="row" style="margin-top:16px; justify-content:flex-end; gap:8px">
        ${hasSave ? '<button class="btn ghostb" id="introContinue">이어하기</button>' : ''}
        <button class="btn" id="introNew">${hasSave ? '처음부터' : '시작하기'}</button>
      </div>
    `, { locked: true });
    $('#introNew').onclick = () => { closeModal(); onNew($('#introName').value.trim() || '행복마을'); };
    const cont = $('#introContinue');
    if (cont) cont.onclick = () => { closeModal(); onContinue(); };
  }

  function showVictory() {
    sfx.good();
    const G = Sim.state;
    showModal(`
      <h2>🏆 복지도시 달성!</h2>
      <p class="lead">
        ${esc(G.village)}이 <b>인구 ${Sim.totalPop().toLocaleString()}명</b>, <b>평균 만족도 ${Sim.avgSat().toFixed(0)}점</b>을 달성했습니다!<br><br>
        전국에서 벤치마킹 견학이 이어지고, "살고 싶은 마을" 1위에 선정되었습니다.<br>
        지금까지 <b>${G.closedCases}건</b>의 사례를 종결하고 <b>${G.programs.length}개</b>의 프로그램을 만들었습니다.<br><br>
        🎉 게임은 계속할 수 있습니다. 더 큰 복지도시를 만들어 보세요!
      </p>
      <div class="row" style="margin-top:16px; justify-content:flex-end">
        <button class="btn" onclick="UI.closeModal()">계속하기</button>
      </div>
    `);
  }

  function openMenu() {
    showModal(`
      <h2>⚙️ 메뉴</h2>
      <div class="card"><div class="row spread"><span>진행 상황은 매달 자동 저장됩니다.</span>
        <button class="btn small ghostb" id="menuSave">지금 저장</button></div></div>
      <div class="card"><div class="row spread"><span>효과음</span>
        <button class="btn small ghostb" id="menuMute">${muted ? '🔇 꺼짐 → 켜기' : '🔊 켜짐 → 끄기'}</button></div></div>
      <div class="card"><div class="row spread"><span>처음부터 다시 시작 (저장 삭제)</span>
        <button class="btn small danger" id="menuReset">초기화</button></div></div>
      <p class="muted" style="margin-top:8px">🖱️ 좌드래그 회전 · 우드래그 이동 · 휠 줌 · 시설 클릭 = 정보 보기</p>
      <div class="row" style="margin-top:14px; justify-content:flex-end">
        <button class="btn ghostb" onclick="UI.closeModal()">닫기</button>
      </div>
    `);
    $('#menuSave').onclick = () => { Sim.save(); toast('저장되었습니다.', 'ok'); };
    $('#menuMute').onclick = () => {
      muted = !muted;
      localStorage.setItem('wt_muted', muted ? '1' : '0');
      closeModal(); openMenu();
    };
    $('#menuReset').onclick = () => {
      showModal(`
        <h2>정말 초기화할까요?</h2>
        <p class="lead">지금까지의 마을이 모두 사라집니다.</p>
        <div class="row" style="margin-top:14px; justify-content:flex-end; gap:8px">
          <button class="btn ghostb" onclick="UI.closeModal()">취소</button>
          <button class="btn danger" id="resetYes">초기화</button>
        </div>`);
      $('#resetYes').onclick = () => { Sim.reset(); location.reload(); };
    };
  }

  /* ---------- 다음 달 ---------- */
  function doNextMonth() {
    if (!Sim.state) return;
    sfx.month();
    const wasWon = Sim.state.won;
    Sim.nextMonth();
    refresh();
    rerenderPanel();
    if (Sim.state.won && !wasWon) showVictory();
  }

  function setAuto(on) {
    if (on && !autoTimer) {
      autoTimer = setInterval(() => { if (!isModalOpen()) doNextMonth(); }, 6000);
      $('#autoBtn').classList.add('on');
      toast('자동 진행: 6초마다 한 달씩 지나갑니다.');
    } else if (!on && autoTimer) {
      clearInterval(autoTimer);
      autoTimer = null;
      $('#autoBtn').classList.remove('on');
    }
  }

  /* ---------- 모드 힌트 ---------- */
  function showModeHint(text) {
    $('#modeHintText').textContent = text;
    $('#modeHint').style.display = 'flex';
  }
  function hideModeHint() { $('#modeHint').style.display = 'none'; }

  /* ---------- init ---------- */
  function init(h) {
    hooks = h;
    document.querySelectorAll('#toolbar .tbtn[data-panel]').forEach(btn => {
      btn.onclick = () => {
        sfx.click();
        if (currentPanel === btn.dataset.panel) closePanel();
        else openPanel(btn.dataset.panel);
      };
    });
    $('#panelClose').onclick = closePanel;
    $('#nextBtn').onclick = () => doNextMonth();
    $('#autoBtn').onclick = () => setAuto(!autoTimer);
    $('#menuBtn').onclick = () => { sfx.click(); openMenu(); };
    $('#modeCancelBtn').onclick = () => hooks.cancelMode();
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (isModalOpen()) closeModal();
        else hooks.cancelMode();
      }
      if (e.key === ' ' && !isModalOpen() && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
        e.preventDefault();
        doNextMonth();
      }
    });
  }

  return {
    init, refresh, toast, sfx,
    openPanel, closePanel, rerenderPanel, resetLogFeed,
    showModal, closeModal, isModalOpen,
    showIntro, showVictory, openMenu, openBuildingInfo,
    showModeHint, hideModeHint, doNextMonth, setAuto,
  };
})();
