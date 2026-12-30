(() => {
  const STORAGE_KEY = 'roadmap_timeline_data_v2';
  const SYNC_KEY = 'roadmap_timeline_gh_sync_v1';
  const DEFAULT_TRACKS = ['产品规划', '研发实现', '运营推广', '内容策划', '跨组协作', '其他'];
  const STATUS_ORDER = ['todo', 'doing', 'done', 'blocked', 'paused'];
  const STATUS_LABELS = { todo: '待办', doing: '进行中', done: '已完成', blocked: '阻塞', paused: '暂缓' };
  const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };
  const FILTER_NAMES = { todo: '待办', doing: '进行中', done: '已完成', pool: '池子待定', p0: 'P0 高优' };

  function sortTasksByPriority(list) {
    return list
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        const aDone = a.item.status === 'done' ? 1 : 0;
        const bDone = b.item.status === 'done' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        const aRank = PRIORITY_RANK[a.item.priority] ?? 9;
        const bRank = PRIORITY_RANK[b.item.priority] ?? 9;
        if (aRank !== bRank) return aRank - bRank;
        return a.idx - b.idx;
      })
      .map((entry) => entry.item);
  }
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function localTodayIso() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  let state = {
    meta: { title: '工作日横向排期时间轴', updatedAt: localTodayIso(), today: localTodayIso(), specialDays: {}, guardrails: [] },
    columns: [],
    tasks: []
  };
  let activeFilter = 'all';
  let mobileTab = 'timeline';
  let selectedMobileDate = localTodayIso();
  let draggingId = null;
  let lastMove = null;
  let toastTimer = null;
  let ghFileSha = null;
  let moveTargetId = null;

  const $ = (id) => document.getElementById(id);

  function getTodayIso() {
    return localTodayIso();
  }

  function hydrateRelativeDemoData(data) {
    const todayIso = getTodayIso();
    const specialDays = { ...(data.meta?.specialDays || {}) };
    const offsets = data.meta?.specialDayOffsets || {};
    Object.entries(offsets).forEach(([off, cfg]) => {
      specialDays[addDays(todayIso, Number(off))] = cfg;
    });
    const tasks = (data.tasks || []).map((t) => {
      if (typeof t.offsetDays === 'number') {
        const d = addDays(todayIso, t.offsetDays);
        return { ...t, columnId: d, date: d };
      }
      return t;
    });
    return {
      ...data,
      meta: { ...(data.meta || {}), today: todayIso, updatedAt: todayIso, specialDays },
      tasks
    };
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function decodeUtf8Base64(b64) {
    const bin = atob(b64.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function encodeUtf8Base64(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  function addDays(iso, delta) {
    const d = new Date(`${iso}T00:00:00`);
    d.setDate(d.getDate() + delta);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function formatDayMeta(iso) {
    const d = new Date(`${iso}T00:00:00`);
    const wd = Number.isNaN(d.getTime()) ? '' : WEEKDAYS[d.getDay()];
    const m = Number(iso.slice(5, 7));
    const day = iso.slice(8, 10);
    const todayIso = getTodayIso();
    const special = (state.meta?.specialDays || {})[iso];
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;

    if (iso === todayIso) {
      return { id: iso, label: `${m}/${day} ${wd}`, shortDate: `${m}/${day}`, weekday: wd, tag: '今天', kind: 'today' };
    }
    return {
      id: iso,
      label: `${m}/${day} ${wd}`,
      shortDate: `${m}/${day}`,
      weekday: wd,
      tag: special ? special.tag : (isWeekend ? '周末' : '工作日'),
      kind: special ? special.kind : (isWeekend ? 'weekend' : 'workday')
    };
  }

  function getRollingDays() {
    const todayIso = getTodayIso();
    let minIso = addDays(todayIso, -3);
    let maxIso = addDays(todayIso, 20);
    const earliestLimit = addDays(todayIso, -14);
    state.tasks.forEach((t) => {
      const d = t.columnId !== 'backlog' ? t.columnId : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      if (t.status !== 'done' && d < minIso && d >= earliestLimit) minIso = d;
      if (d > maxIso) maxIso = d;
    });
    const days = [];
    let cur = minIso;
    while (cur <= maxIso && days.length < 50) {
      days.push(formatDayMeta(cur));
      cur = addDays(cur, 1);
    }
    return days;
  }

  function scrollToToday(smooth = false) {
    const vp = $('timelineViewport');
    const todayCol = vp.querySelector('.day-col.is-today');
    if (!todayCol) return;
    const left = Math.max(0, todayCol.offsetLeft - vp.offsetLeft);
    vp.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' });
  }

  function getSyncConfig() {
    try { return JSON.parse(localStorage.getItem(SYNC_KEY) || 'null'); }
    catch { return null; }
  }

  function isLocalHost() {
    return ['localhost', '127.0.0.1', ''].includes(location.hostname);
  }

  function showToast(msg, { undo = false, error = false } = {}) {
    const toast = $('toast');
    $('toastMsg').textContent = msg;
    toast.classList.toggle('error', error);
    $('undoToastBtn').classList.toggle('show', undo);
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 4200);
  }

  function persistLocal() {
    state.meta.updatedAt = localTodayIso();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    $('dirtyBanner').classList.toggle('show', !getSyncConfig());
    $('updatedMeta').textContent = `更新：${state.meta.updatedAt}`;
  }

  async function pullFromGitHub(cfg) {
    const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${cfg.path}?ref=${encodeURIComponent(cfg.branch)}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json' },
      cache: 'no-store'
    });
    if (!res.ok) throw new Error(`GitHub 读取失败 (${res.status})`);
    const json = await res.json();
    ghFileSha = json.sha;
    return JSON.parse(decodeUtf8Base64(json.content));
  }

  async function pushToGitHub(cfg, silent = false) {
    const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${cfg.path}`;
    const body = {
      message: `chore: update timeline (${new Date().toISOString().slice(0, 16)})`,
      content: encodeUtf8Base64(JSON.stringify(state, null, 2)),
      branch: cfg.branch
    };
    if (ghFileSha) body.sha = ghFileSha;
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `推送失败 (${res.status})`);
    }
    const out = await res.json();
    ghFileSha = out.content?.sha || ghFileSha;
    $('dirtyBanner').classList.remove('show');
    if (!silent) showToast('已同步保存到 GitHub 私有仓库');
  }

  async function loadInitialData() {
    const cfg = getSyncConfig();
    if (cfg && cfg.token && cfg.owner && cfg.repo) {
      try {
        state = await pullFromGitHub(cfg);
        selectedMobileDate = getTodayIso();
        $('dataSourceBadge').textContent = 'GitHub 私有库同步';
        $('publicDemoBanner').classList.remove('show');
        renderAll();
        return;
      } catch (e) {
        showToast(e.message, { error: true });
      }
    }

    const cached = localStorage.getItem(STORAGE_KEY);
    if (cached) {
      try {
        state = JSON.parse(cached);
        selectedMobileDate = getTodayIso();
        $('dirtyBanner').classList.add('show');
        $('dataSourceBadge').textContent = '本地缓存草稿';
        renderAll();
        return;
      } catch { /* ignore broken cache */ }
    }

    const candidates = isLocalHost() ? ['./tasks.json', './tasks.example.json'] : ['./tasks.example.json'];
    let loaded = false;
    for (const file of candidates) {
      try {
        const res = await fetch(`${file}?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) continue;
        const raw = await res.json();
        const isDemo = file.includes('example');
        state = isDemo ? hydrateRelativeDemoData(raw) : raw;
        selectedMobileDate = getTodayIso();
        $('dataSourceBadge').textContent = isDemo ? '公开示例模式' : '本地 tasks.json';
        $('publicDemoBanner').classList.toggle('show', isDemo);
        loaded = true;
        break;
      } catch { /* try next */ }
    }
    if (!loaded) {
      $('dataSourceBadge').textContent = '离线空态';
      showToast('未能加载任务数据', { error: true });
    }
    renderAll();
  }

  function syncTrackOptions() {
    const dynamic = state.tasks.map((t) => t.track).filter(Boolean);
    const tracks = Array.from(new Set([...dynamic, ...DEFAULT_TRACKS]));
    const filterEl = $('trackFilter');
    const prevFilter = filterEl.value || 'all';
    filterEl.innerHTML = '<option value="all">全部分类</option>' +
      tracks.map((tr) => `<option value="${escapeHtml(tr)}">${escapeHtml(tr)}</option>`).join('');
    filterEl.value = tracks.includes(prevFilter) ? prevFilter : 'all';

    const datalistEl = $('trackOptionsList');
    datalistEl.innerHTML = tracks.map((tr) => `<option value="${escapeHtml(tr)}"></option>`).join('');
  }

  function taskMatchesSpotlight(t) {
    if (activeFilter === 'all') return true;
    if (activeFilter === 'pool') return t.columnId === 'backlog';
    if (activeFilter === 'p0') return t.priority === 'P0';
    return t.status === activeFilter;
  }

  function getVisibleTasks() {
    const track = $('trackFilter').value;
    const q = $('searchInput').value.trim().toLowerCase();
    return state.tasks.filter((t) => {
      if (track !== 'all' && t.track !== track) return false;
      if (q) {
        const hay = `${t.title} ${t.note || ''} ${t.dependency || ''} ${t.track || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function createCardEl(t) {
    const el = document.createElement('article');
    const matched = taskMatchesSpotlight(t);
    el.className = `card prio-${t.priority || 'P2'} status-${t.status || 'todo'}` +
      (activeFilter !== 'all' ? (matched ? ' highlighted' : ' dimmed') : '');
    el.draggable = true;
    el.dataset.id = t.id;
    const s = t.status || 'todo';
    el.innerHTML = `
      <button type="button" class="corner-btn corner-check ${s === 'done' ? 'checked' : ''}" data-toggle-done="${escapeHtml(t.id)}" title="${s === 'done' ? '取消完成' : '标记完成'}" aria-label="${s === 'done' ? '取消完成' : '标记完成'}">✓</button>
      <button type="button" class="corner-btn corner-del" data-quick-delete="${escapeHtml(t.id)}" title="删除任务" aria-label="删除任务">×</button>
      <div class="card-top">
        <div class="card-badges">
          <span class="badge b-${escapeHtml(t.priority || 'P2')}">${escapeHtml(t.priority || 'P2')}</span>
          <button type="button" class="status-chip s-${escapeHtml(s)}" data-cycle="${escapeHtml(t.id)}" title="点击切换状态">${escapeHtml(STATUS_LABELS[s] || s)}</button>
        </div>
      </div>
      <div class="card-title">${escapeHtml(t.title)}</div>
      ${t.note ? `<div class="card-note">${escapeHtml(t.note)}</div>` : ''}
      <div class="card-foot">
        <span>${escapeHtml(t.track || '')}</span>
        <div class="card-actions">
          <button type="button" class="mini-btn" data-move="${escapeHtml(t.id)}">移期</button>
          <button type="button" class="mini-btn" data-edit="${escapeHtml(t.id)}">编辑</button>
        </div>
      </div>
    `;
    el.addEventListener('dragstart', (e) => {
      draggingId = t.id;
      el.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', t.id);
    });
    el.addEventListener('dragend', () => {
      draggingId = null;
      el.classList.remove('dragging');
      document.querySelectorAll('.drag-over').forEach((n) => n.classList.remove('drag-over'));
    });
    return el;
  }

  function moveTaskTo(id, targetCol, isUndo = false) {
    const t = state.tasks.find((item) => item.id === id);
    if (!t || t.columnId === targetCol) return;
    const prevCol = t.columnId;
    t.columnId = targetCol;
    t.date = targetCol === 'backlog' ? '待排期' : targetCol;
    persistLocal();
    renderAll();

    const cfg = getSyncConfig();
    if (cfg && cfg.token) {
      pushToGitHub(cfg, true).catch((err) => showToast(`云端同步失败: ${err.message}`, { error: true }));
    }
    if (!isUndo) {
      lastMove = { id, prevCol };
      const destLabel = targetCol === 'backlog' ? '待排期池' : formatDayMeta(targetCol).label;
      showToast(`已移至 ${destLabel}`, { undo: true });
    }
  }

  function bindDropTarget(el, targetCol) {
    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      el.classList.add('drag-over');
    });
    el.addEventListener('dragleave', (e) => {
      if (!el.contains(e.relatedTarget)) el.classList.remove('drag-over');
    });
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('drag-over');
      const id = e.dataTransfer.getData('text/plain') || draggingId;
      if (id) moveTaskTo(id, targetCol);
    });
  }

  function renderHeaderAndStats() {
    const title = state.meta?.title || '工作日横向排期时间轴';
    document.title = title;
    $('pageTitle').textContent = title;
    const guardrails = state.meta?.guardrails || [];
    $('guardrailsBtn').textContent = `护栏 (${guardrails.length})`;
    $('guardrailsBtn').style.display = guardrails.length ? 'inline-flex' : 'none';
    $('guardrailsList').innerHTML = guardrails.map((g) => `<li>${escapeHtml(g)}</li>`).join('');

    const list = state.tasks;
    $('cntAll').textContent = list.length;
    $('cntTodo').textContent = list.filter((t) => t.status === 'todo').length;
    $('cntDoing').textContent = list.filter((t) => t.status === 'doing').length;
    $('cntDone').textContent = list.filter((t) => t.status === 'done').length;
    const poolCnt = list.filter((t) => t.columnId === 'backlog').length;
    $('cntPool').textContent = poolCnt;
    $('poolBadge').textContent = poolCnt;
    $('mobilePoolCnt').textContent = poolCnt;
    $('cntP0').textContent = list.filter((t) => t.priority === 'P0').length;
    $('updatedMeta').textContent = `更新：${state.meta?.updatedAt || localTodayIso()}`;

    const todayIso = getTodayIso();
    const overdue = list.filter((t) =>
      t.status !== 'done' && t.columnId !== 'backlog' && /^\d{4}-\d{2}-\d{2}$/.test(t.columnId) && t.columnId < todayIso
    );
    $('overdueBanner').classList.toggle('show', overdue.length > 0);
    if (overdue.length > 0) {
      $('overdueText').textContent = `发现 ${overdue.length} 条往期未完成任务（左滑时间轴可查看过去 3 天）`;
    }

    document.body.classList.toggle('spotlight-on', activeFilter !== 'all');
    document.body.classList.toggle('spotlight-p0', activeFilter === 'p0');
    if (activeFilter !== 'all') {
      const hits = list.filter(taskMatchesSpotlight).length;
      $('spotlightText').textContent = `高亮：${FILTER_NAMES[activeFilter]}（${hits}）`;
      $('spotlightBadge').classList.add('show');
      $('defaultHint').style.display = 'none';
    } else {
      $('spotlightBadge').classList.remove('show');
      $('defaultHint').style.display = 'inline';
    }
    document.querySelectorAll('.stat-card').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.filter === activeFilter);
    });
  }

  function renderPool(visibleTasks) {
    const listEl = $('poolList');
    listEl.innerHTML = '';
    const poolTasks = sortTasksByPriority(visibleTasks.filter((t) => t.columnId === 'backlog'));
    poolTasks.forEach((t) => listEl.appendChild(createCardEl(t)));
    const tip = document.createElement('div');
    tip.className = 'pool-drop-tip';
    tip.textContent = poolTasks.length ? '把右侧卡片拖回这里，即可放回待排期池' : '暂无待排期任务，可在上方输入回车入池';
    listEl.appendChild(tip);
  }

  function renderDesktopDays(days, visibleTasks) {
    const track = $('daysTrack');
    track.innerHTML = '';
    days.forEach((day) => {
      const col = document.createElement('div');
      col.className = `day-col is-${day.kind}`;
      const dayTasks = sortTasksByPriority(visibleTasks.filter((t) => t.columnId === day.id));
      const matchCnt = dayTasks.filter(taskMatchesSpotlight).length;
      col.innerHTML = `
        <div class="day-head">
          <div class="day-head-top">
            <span class="day-date tabular-nums">${escapeHtml(day.label)}</span>
            <div class="day-head-right">
              <span class="day-tag">${escapeHtml(day.tag)}</span>
              <button type="button" class="day-add-btn" data-add-day="${day.id}" title="往这天新建任务">+</button>
            </div>
          </div>
          <div class="day-sub">
            <span class="tabular-nums">${dayTasks.length} 项任务</span>
            <span class="day-match-pill ${matchCnt > 0 ? 'has-match' : ''}">命中 ${matchCnt}</span>
          </div>
        </div>
        <div class="day-body"></div>
      `;
      const body = col.querySelector('.day-body');
      if (!dayTasks.length) {
        const empty = document.createElement('div');
        empty.className = 'day-empty';
        empty.textContent = day.kind === 'holiday' ? '假期 · 拖入可排期' : '空闲 · 拖入卡片';
        body.appendChild(empty);
      } else {
        dayTasks.forEach((t) => body.appendChild(createCardEl(t)));
      }
      bindDropTarget(col, day.id);
      track.appendChild(col);
    });
    updateRangeLabel(days);
  }

  function renderMobileDays(days, visibleTasks) {
    const ribbon = $('mobileDateRibbon');
    const panel = $('mobileDayPanel');
    if (!days.some((d) => d.id === selectedMobileDate)) selectedMobileDate = days[0]?.id || getTodayIso();

    ribbon.innerHTML = days.map((d) => {
      const cnt = visibleTasks.filter((t) => t.columnId === d.id).length;
      return `
        <button type="button" class="ribbon-pill ${d.id === selectedMobileDate ? 'active' : ''} is-${d.kind}" data-mdate="${d.id}">
          <span class="ribbon-date tabular-nums">${d.shortDate}</span>
          <span class="ribbon-sub">${d.weekday} · ${cnt}</span>
        </button>
      `;
    }).join('');

    const curDay = days.find((d) => d.id === selectedMobileDate) || days[0];
    const dayTasks = sortTasksByPriority(visibleTasks.filter((t) => t.columnId === curDay.id));
    panel.innerHTML = `
      <div class="mobile-day-head">
        <span>${escapeHtml(curDay.label)}（${escapeHtml(curDay.tag)}）</span>
        <button type="button" class="btn btn-sm btn-primary" data-add-day="${curDay.id}">+ 加到这天</button>
      </div>
    `;
    if (!dayTasks.length) {
      const empty = document.createElement('div');
      empty.className = 'day-empty';
      empty.textContent = '这一天暂无任务，可点右上角「+ 加到这天」或从待排期池移入。';
      panel.appendChild(empty);
    } else {
      dayTasks.forEach((t) => panel.appendChild(createCardEl(t)));
    }
  }

  function updateRangeLabel(days) {
    const vp = $('timelineViewport');
    const firstCol = vp.querySelector('.day-col');
    const step = firstCol ? firstCol.getBoundingClientRect().width + 10 : 174;
    const startIdx = Math.max(0, Math.min(days.length - 7, Math.round(vp.scrollLeft / step)));
    const endIdx = Math.min(days.length - 1, startIdx + 6);
    if (days[startIdx] && days[endIdx]) {
      $('rangeLabel').textContent = `视口：7 天（${days[startIdx].shortDate} – ${days[endIdx].shortDate}）`;
    }
  }

  function renderAll() {
    syncTrackOptions();
    renderHeaderAndStats();
    const visible = getVisibleTasks();
    const days = getRollingDays();
    renderPool(visible);
    renderDesktopDays(days, visible);
    renderMobileDays(days, visible);
    $('workspace').classList.toggle('mobile-show-pool', mobileTab === 'pool');
  }

  function openTaskModal(taskId = null, defaultDate = getTodayIso()) {
    $('taskForm').reset();
    syncTrackOptions();
    if (taskId) {
      const t = state.tasks.find((x) => x.id === taskId);
      if (!t) return;
      $('modalTitle').textContent = '编辑任务';
      $('taskIdInput').value = t.id;
      $('taskTitleInput').value = t.title;
      const inPool = t.columnId === 'backlog';
      $('taskBucketSelect').value = inPool ? 'backlog' : 'date';
      $('taskDateInput').value = inPool ? getTodayIso() : t.columnId;
      $('taskPrioritySelect').value = t.priority || 'P2';
      $('taskStatusSelect').value = t.status || 'todo';
      $('taskTrackInput').value = t.track || DEFAULT_TRACKS[0];
      $('taskDepInput').value = t.dependency || '';
      $('taskNoteInput').value = t.note || '';
      $('deleteTaskBtn').style.display = 'inline-flex';
    } else {
      $('modalTitle').textContent = '新建任务';
      $('taskIdInput').value = '';
      $('taskBucketSelect').value = defaultDate === 'backlog' ? 'backlog' : 'date';
      $('taskDateInput').value = defaultDate === 'backlog' ? getTodayIso() : defaultDate;
      $('deleteTaskBtn').style.display = 'none';
    }
    $('taskDateWrap').style.display = $('taskBucketSelect').value === 'date' ? 'flex' : 'none';
    $('taskModal').classList.add('open');
  }

  function openMoveModal(taskId) {
    const t = state.tasks.find((x) => x.id === taskId);
    if (!t) return;
    moveTargetId = taskId;
    $('moveTaskPreview').textContent = t.title;
    const base = getTodayIso();
    const presets = [
      { label: `今天 (${formatDayMeta(base).shortDate})`, val: base },
      { label: `明天 (${formatDayMeta(addDays(base, 1)).shortDate})`, val: addDays(base, 1) },
      { label: `后天 (${formatDayMeta(addDays(base, 2)).shortDate})`, val: addDays(base, 2) },
      { label: `3 天后 (${formatDayMeta(addDays(base, 3)).shortDate})`, val: addDays(base, 3) },
      { label: `7 天后 (${formatDayMeta(addDays(base, 7)).shortDate})`, val: addDays(base, 7) },
      { label: '放回待排期池', val: 'backlog' }
    ];
    $('quickDateGrid').innerHTML = presets.map((p) =>
      `<button type="button" class="btn" data-quick-move="${p.val}">${p.label}</button>`
    ).join('');
    $('moveCustomDateInput').value = t.columnId !== 'backlog' ? t.columnId : base;
    $('moveModal').classList.add('open');
  }

  function openSyncModal() {
    const qs = new URLSearchParams(location.search);
    const cfg = getSyncConfig() || {
      owner: qs.get('owner') || '',
      repo: qs.get('repo') || '',
      branch: qs.get('branch') || 'main',
      path: qs.get('path') || 'tasks.json'
    };
    $('ghOwnerInput').value = cfg.owner || '';
    $('ghRepoInput').value = cfg.repo || '';
    $('ghBranchInput').value = cfg.branch || 'main';
    $('ghPathInput').value = cfg.path || 'tasks.json';
    $('ghTokenInput').value = '';
    $('syncStatusMsg').textContent = cfg.token ? '已保存本地 Token（留空可保留原 Token）' : '尚未配置 Token';
    $('syncStatusMsg').className = 'sync-status';
    $('syncModal').classList.add('open');
  }

  bindDropTarget($('poolList'), 'backlog');

  $('guardrailsBtn').addEventListener('click', () => $('guardrailsDrawer').classList.toggle('open'));
  $('newTaskBtn').addEventListener('click', () => openTaskModal(null, mobileTab === 'pool' ? 'backlog' : selectedMobileDate));
  $('syncBtn').addEventListener('click', openSyncModal);
  $('bannerConfigSyncBtn').addEventListener('click', openSyncModal);
  $('closeTaskModalBtn').addEventListener('click', () => $('taskModal').classList.remove('open'));
  $('cancelTaskModalBtn').addEventListener('click', () => $('taskModal').classList.remove('open'));
  $('closeMoveModalBtn').addEventListener('click', () => $('moveModal').classList.remove('open'));
  $('closeSyncModalBtn').addEventListener('click', () => $('syncModal').classList.remove('open'));
  $('taskBucketSelect').addEventListener('change', () => {
    $('taskDateWrap').style.display = $('taskBucketSelect').value === 'date' ? 'flex' : 'none';
  });

  $('statCards').addEventListener('click', (e) => {
    const btn = e.target.closest('.stat-card');
    if (!btn) return;
    const f = btn.dataset.filter;
    activeFilter = (activeFilter === f && f !== 'all') ? 'all' : f;
    renderAll();
  });
  $('clearSpotlightBtn').addEventListener('click', () => { activeFilter = 'all'; renderAll(); });

  $('mobileTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.mobile-tab');
    if (!tab) return;
    mobileTab = tab.dataset.tab;
    document.querySelectorAll('.mobile-tab').forEach((n) => n.classList.toggle('active', n === tab));
    renderAll();
  });

  $('mobileDateRibbon').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-mdate]');
    if (!pill) return;
    selectedMobileDate = pill.dataset.mdate;
    renderAll();
  });

  $('mobileDayPanel').addEventListener('click', (e) => {
    const addBtn = e.target.closest('[data-add-day]');
    if (addBtn) openTaskModal(null, addBtn.dataset.addDay);
  });

  document.addEventListener('click', (e) => {
    const addDayBtn = e.target.closest('[data-add-day]');
    if (addDayBtn) { openTaskModal(null, addDayBtn.dataset.addDay); return; }
    const doneBtn = e.target.closest('[data-toggle-done]');
    if (doneBtn) {
      const t = state.tasks.find((x) => x.id === doneBtn.dataset.toggleDone);
      if (!t) return;
      if (t.status === 'done') {
        t.status = t.prevStatus && t.prevStatus !== 'done' ? t.prevStatus : 'todo';
      } else {
        t.prevStatus = t.status || 'todo';
        t.status = 'done';
      }
      persistLocal();
      renderAll();
      showToast(t.status === 'done' ? '已完成，已置灰沉底' : '已恢复为待办');
      return;
    }
    const delBtn = e.target.closest('[data-quick-delete]');
    if (delBtn) {
      const idx = state.tasks.findIndex((x) => x.id === delBtn.dataset.quickDelete);
      if (idx < 0) return;
      const [removed] = state.tasks.splice(idx, 1);
      lastMove = { deleted: { item: removed, index: idx } };
      persistLocal();
      renderAll();
      showToast('已删除任务', { undo: true });
      return;
    }
    const cyc = e.target.closest('[data-cycle]');
    if (cyc) {
      const t = state.tasks.find((x) => x.id === cyc.dataset.cycle);
      if (!t) return;
      t.status = STATUS_ORDER[(STATUS_ORDER.indexOf(t.status || 'todo') + 1) % STATUS_ORDER.length];
      persistLocal();
      renderAll();
      showToast(`状态切换为：${STATUS_LABELS[t.status]}`);
      return;
    }
    const mv = e.target.closest('[data-move]');
    if (mv) { openMoveModal(mv.dataset.move); return; }
    const ed = e.target.closest('[data-edit]');
    if (ed) { openTaskModal(ed.dataset.edit); }
  });

  $('quickDateGrid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-move]');
    if (!btn || !moveTargetId) return;
    moveTaskTo(moveTargetId, btn.dataset.quickMove);
    $('moveModal').classList.remove('open');
  });
  $('moveCustomConfirmBtn').addEventListener('click', () => {
    const d = $('moveCustomDateInput').value;
    if (d && moveTargetId) {
      moveTaskTo(moveTargetId, d);
      $('moveModal').classList.remove('open');
    }
  });

  function addPoolQuickTask() {
    const raw = $('quickPoolInput').value.trim();
    if (!raw) return;
    let priority = 'P2';
    let title = raw;
    const m = /^(p[0-3])(?:[\s:：]+)(.+)$/i.exec(raw);
    if (m) {
      priority = m[1].toUpperCase();
      title = m[2].trim();
    }
    if (!title) return;
    state.tasks.unshift({
      id: `t-${Date.now()}`,
      columnId: 'backlog',
      date: '待排期',
      title,
      priority,
      track: DEFAULT_TRACKS[0],
      status: 'todo',
      note: '',
      dependency: '待排期池'
    });
    $('quickPoolInput').value = '';
    persistLocal();
    renderAll();
    showToast(`已按 ${priority} 收入待排期池`);
  }
  $('quickAddPoolBtn').addEventListener('click', addPoolQuickTask);
  $('quickPoolInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') addPoolQuickTask(); });

  $('taskForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = $('taskIdInput').value;
    const isPool = $('taskBucketSelect').value === 'backlog';
    const colId = isPool ? 'backlog' : ($('taskDateInput').value || getTodayIso());
    const item = {
      id: id || `t-${Date.now()}`,
      columnId: colId,
      date: isPool ? '待排期' : colId,
      title: $('taskTitleInput').value.trim(),
      priority: $('taskPrioritySelect').value,
      track: $('taskTrackInput').value.trim() || DEFAULT_TRACKS[0],
      status: $('taskStatusSelect').value,
      dependency: $('taskDepInput').value.trim(),
      note: $('taskNoteInput').value.trim()
    };
    if (!item.title) return;
    if (id) {
      const idx = state.tasks.findIndex((x) => x.id === id);
      if (idx >= 0) state.tasks[idx] = item;
    } else {
      state.tasks.unshift(item);
    }
    persistLocal();
    $('taskModal').classList.remove('open');
    renderAll();
    showToast(id ? '任务已更新' : '已新增任务');
  });

  $('deleteTaskBtn').addEventListener('click', () => {
    const id = $('taskIdInput').value;
    if (!id) return;
    state.tasks = state.tasks.filter((x) => x.id !== id);
    persistLocal();
    $('taskModal').classList.remove('open');
    renderAll();
    showToast('已删除任务');
  });

  $('undoToastBtn').addEventListener('click', () => {
    if (!lastMove) return;
    if (lastMove.deleted) {
      const { item, index } = lastMove.deleted;
      state.tasks.splice(Math.min(index, state.tasks.length), 0, item);
      persistLocal();
      renderAll();
    } else if (Array.isArray(lastMove.batch)) {
      lastMove.batch.forEach(({ id, prevCol }) => {
        const item = state.tasks.find((x) => x.id === id);
        if (item) {
          item.columnId = prevCol;
          item.date = prevCol === 'backlog' ? '待排期' : prevCol;
        }
      });
      persistLocal();
      renderAll();
    } else {
      moveTaskTo(lastMove.id, lastMove.prevCol, true);
    }
    lastMove = null;
    $('toast').classList.remove('show');
  });

  $('carryOverBtn').addEventListener('click', () => {
    const todayIso = getTodayIso();
    const overdue = state.tasks.filter((t) =>
      t.status !== 'done' && t.columnId !== 'backlog' && /^\d{4}-\d{2}-\d{2}$/.test(t.columnId) && t.columnId < todayIso
    );
    if (!overdue.length) return;
    lastMove = { batch: overdue.map((t) => ({ id: t.id, prevCol: t.columnId })) };
    overdue.forEach((t) => {
      t.columnId = todayIso;
      t.date = todayIso;
    });
    persistLocal();
    renderAll();
    showToast(`已将 ${overdue.length} 条往期未完任务顺延到今天`, { undo: true });
  });

  $('importBtn').addEventListener('click', () => $('importFileInput').click());
  $('importFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || !Array.isArray(parsed.tasks)) throw new Error('JSON 缺少 tasks 数组');
      state = {
        meta: { title: '工作日横向排期时间轴', ...(parsed.meta || {}), today: getTodayIso() },
        columns: parsed.columns || [],
        tasks: parsed.tasks
      };
      selectedMobileDate = getTodayIso();
      persistLocal();
      renderAll();
      scrollToToday(false);
      $('dataSourceBadge').textContent = '已导入本地 JSON';
      $('publicDemoBanner').classList.remove('show');
      showToast(`已导入 ${state.tasks.length} 条任务`);
    } catch (err) {
      showToast(`导入失败：${err.message}`, { error: true });
    }
  });

  ['taskModal', 'moveModal', 'syncModal'].forEach((id) => {
    $(id).addEventListener('click', (e) => {
      if (e.target === $(id)) $(id).classList.remove('open');
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop.open').forEach((m) => m.classList.remove('open'));
    }
  });

  function exportJson() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tasks.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出 tasks.json');
  }
  $('exportBtn').addEventListener('click', exportJson);
  $('bannerExportBtn').addEventListener('click', exportJson);

  $('discardCacheBtn').addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEY);
    $('dirtyBanner').classList.remove('show');
    loadInitialData();
    showToast('已恢复初始数据');
  });

  $('togglePoolBtn').addEventListener('click', (e) => {
    $('poolPanel').classList.toggle('collapsed');
    e.target.textContent = $('poolPanel').classList.contains('collapsed') ? '展开任务池' : '收起任务池';
  });
  $('expandPoolBtn').addEventListener('click', () => {
    $('poolPanel').classList.remove('collapsed');
    $('togglePoolBtn').textContent = '收起任务池';
  });

  $('trackFilter').addEventListener('change', renderAll);
  $('searchInput').addEventListener('input', renderAll);

  const vp = $('timelineViewport');
  let isPanning = false, panStartX = 0, panScrollLeft = 0;
  vp.addEventListener('mousedown', (e) => {
    if (e.target.closest('.card, button, input, select')) return;
    isPanning = true;
    panStartX = e.pageX - vp.offsetLeft;
    panScrollLeft = vp.scrollLeft;
    vp.classList.add('panning');
  });
  window.addEventListener('mouseup', () => { isPanning = false; vp.classList.remove('panning'); });
  vp.addEventListener('mousemove', (e) => {
    if (!isPanning) return;
    e.preventDefault();
    vp.scrollLeft = panScrollLeft - (e.pageX - vp.offsetLeft - panStartX) * 1.25;
  });
  vp.addEventListener('dragover', (e) => {
    const r = vp.getBoundingClientRect();
    if (e.clientX - r.left < 56) vp.scrollLeft -= 14;
    else if (r.right - e.clientX < 56) vp.scrollLeft += 14;
  });
  vp.addEventListener('scroll', () => updateRangeLabel(getRollingDays()));

  const stepWidth = () => {
    const c = vp.querySelector('.day-col');
    return c ? c.getBoundingClientRect().width + 10 : 180;
  };
  $('prevDayBtn').addEventListener('click', () => vp.scrollBy({ left: -stepWidth(), behavior: 'smooth' }));
  $('nextDayBtn').addEventListener('click', () => vp.scrollBy({ left: stepWidth(), behavior: 'smooth' }));
  $('prevWeekBtn').addEventListener('click', () => vp.scrollBy({ left: -stepWidth() * 7, behavior: 'smooth' }));
  $('nextWeekBtn').addEventListener('click', () => vp.scrollBy({ left: stepWidth() * 7, behavior: 'smooth' }));
  $('todayBtn').addEventListener('click', () => {
    selectedMobileDate = getTodayIso();
    renderAll();
    scrollToToday(true);
  });

  function readSyncForm() {
    const old = getSyncConfig() || {};
    const tokenVal = $('ghTokenInput').value.trim() || old.token || '';
    return {
      owner: $('ghOwnerInput').value.trim(),
      repo: $('ghRepoInput').value.trim(),
      branch: $('ghBranchInput').value.trim() || 'main',
      path: $('ghPathInput').value.trim() || 'tasks.json',
      token: tokenVal
    };
  }

  $('syncForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cfg = readSyncForm();
    if (!cfg.token) {
      $('syncStatusMsg').textContent = '请填写 GitHub Token';
      $('syncStatusMsg').className = 'sync-status err';
      return;
    }
    const btn = $('pushSyncBtn');
    btn.disabled = true;
    btn.textContent = '推送中…';
    try {
      localStorage.setItem(SYNC_KEY, JSON.stringify(cfg));
      await pushToGitHub(cfg);
      $('dataSourceBadge').textContent = 'GitHub 私有库同步';
      $('publicDemoBanner').classList.remove('show');
      $('syncStatusMsg').textContent = '推送成功';
      $('syncStatusMsg').className = 'sync-status ok';
      setTimeout(() => $('syncModal').classList.remove('open'), 600);
    } catch (err) {
      $('syncStatusMsg').textContent = err.message;
      $('syncStatusMsg').className = 'sync-status err';
    } finally {
      btn.disabled = false;
      btn.textContent = '保存并推送';
    }
  });

  $('pullSyncBtn').addEventListener('click', async () => {
    const cfg = readSyncForm();
    if (!cfg.token) {
      $('syncStatusMsg').textContent = '请先填写 GitHub Token';
      $('syncStatusMsg').className = 'sync-status err';
      return;
    }
    const btn = $('pullSyncBtn');
    btn.disabled = true;
    btn.textContent = '拉取中…';
    try {
      localStorage.setItem(SYNC_KEY, JSON.stringify(cfg));
      state = await pullFromGitHub(cfg);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      $('dirtyBanner').classList.remove('show');
      $('dataSourceBadge').textContent = 'GitHub 私有库同步';
      $('publicDemoBanner').classList.remove('show');
      renderAll();
      $('syncStatusMsg').textContent = '已拉取最新云端数据';
      $('syncStatusMsg').className = 'sync-status ok';
    } catch (err) {
      $('syncStatusMsg').textContent = err.message;
      $('syncStatusMsg').className = 'sync-status err';
    } finally {
      btn.disabled = false;
      btn.textContent = '拉取最新';
    }
  });

  $('clearSyncBtn').addEventListener('click', () => {
    localStorage.removeItem(SYNC_KEY);
    ghFileSha = null;
    $('syncModal').classList.remove('open');
    loadInitialData();
    showToast('已清除云端同步配置');
  });

  $('bannerSyncBtn').addEventListener('click', async () => {
    const cfg = getSyncConfig();
    if (!cfg || !cfg.token) return openSyncModal();
    try { await pushToGitHub(cfg); }
    catch (err) { showToast(err.message, { error: true }); }
  });

  loadInitialData().then(() => scrollToToday(false));
})();
