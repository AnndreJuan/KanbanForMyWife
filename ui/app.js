(() => {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;

  const STAGE_ICONS = ["📥", "⚡", "👀", "✅", "📌", "🗓️", "📞", "💼", "🔍", "🚀", "💡", "⭐", "🏠", "🛒", "❤️", "🎯"];
  const STAGE_COLORS = [
    "#6366F1", "#8B5CF6", "#EC4899", "#E11D48", "#F59E0B",
    "#10B981", "#14B8A6", "#0EA5E9", "#64748B", "#78716C"
  ];
  const PRIO_LABEL = { low: "Baixa", medium: "Média", high: "Alta", urgent: "Urgente" };
  const RING_LEN = 113.1;

  const I = (paths, extra = "") =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${paths}</svg>`;
  const ICON = {
    check: I('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    edit: I('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
    calendar: I('<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
    bell: I('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 21h4"/>'),
    plus: I('<path d="M12 5v14M5 12h14"/>'),
    left: I('<path d="M15 6l-6 6 6 6"/>'),
    right: I('<path d="M9 6l6 6-6 6"/>'),
    sun: I('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    moon: I('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'),
    alert: I('<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17.5v.01"/>')
  };

  let state = {
    board: { stages: [], tasks: [], settings: {}, dbPath: "" },
    search: "",
    filter: "all",
    view: "board",
    modalSubtasks: [],
    selectedStageIcon: STAGE_ICONS[0],
    selectedStageColor: STAGE_COLORS[0],
    undo: null,
    taskModalSnapshot: "",
    discardArmed: false,
    lastFocus: null,
    justCompleted: null
  };

  let dragState = null;
  let discardTimer = null;
  const $ = (id) => document.getElementById(id);
  const MODALS = ["task-modal-backdrop", "stage-modal-backdrop", "shortcuts-modal-backdrop", "settings-modal-backdrop"];

  // ---------- Helpers ----------
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  const pad = (n) => String(n).padStart(2, "0");
  function toLocalInputValue(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  const todayKey = () => toLocalInputValue(new Date()).slice(0, 10);
  const dayKeyOffset = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return toLocalInputValue(d).slice(0, 10);
  };

  function formatTodayDatePt() {
    const raw = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }

  function greeting() {
    const h = new Date().getHours();
    if (h < 5) return "Boa madrugada";
    if (h < 12) return "Bom dia";
    if (h < 18) return "Boa tarde";
    return "Boa noite";
  }

  function formatDateTimePt(iso) {
    if (!iso) return "";
    const clean = iso.slice(0, 16);
    const d = new Date(clean);
    if (Number.isNaN(d.getTime())) return clean;
    const hm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const key = clean.slice(0, 10);
    if (key === todayKey()) return `Hoje ${hm}`;
    if (key === dayKeyOffset(1)) return `Amanhã ${hm}`;
    if (key === dayKeyOffset(-1)) return `Ontem ${hm}`;
    return `${d.getDate()} ${d.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "")} ${hm}`;
  }

  function isOverdue(iso, stageIsDone) {
    if (!iso || stageIsDone) return false;
    return iso.slice(0, 16) < toLocalInputValue(new Date());
  }
  function isDueToday(iso, stageIsDone) {
    return Boolean(iso) && !stageIsDone && iso.slice(0, 10) === todayKey();
  }

  const stageOf = (task) => state.board.stages.find((s) => s.id === task.stageId);
  const doneStageIds = () => new Set(state.board.stages.filter((s) => s.isDone).map((s) => s.id));

  function applyTheme(theme) {
    const t = theme === "dark" ? "dark" : "light";
    document.body.dataset.theme = t;
    $("btn-theme").innerHTML = t === "dark" ? ICON.sun : ICON.moon;
  }

  function isAnyModalOpen() {
    return MODALS.some((id) => !$(id).classList.contains("hidden"));
  }

  function openModal(id) {
    state.lastFocus = document.activeElement;
    $(id).classList.remove("hidden");
  }

  function closeAllModals() {
    const wasOpen = isAnyModalOpen();
    MODALS.forEach((id) => $(id).classList.add("hidden"));
    state.discardArmed = false;
    clearTimeout(discardTimer);
    if (wasOpen && state.lastFocus && state.lastFocus.isConnected) {
      try { state.lastFocus.focus(); } catch (_) { /* ignore */ }
    }
  }

  // ---------- Toast ----------
  function showToast({ title, body = "", type = "info", duration = 4000, actions = [] }) {
    const container = $("toast-container");
    const el = document.createElement("div");
    el.className = `toast ${type !== "info" ? "toast-" + type : ""}`;
    el.setAttribute("role", type === "error" ? "alert" : "status");

    el.innerHTML = `
      <div class="toast-head">
        <span>${escapeHtml(title)}</span>
        <button class="icon-btn" aria-label="Fechar aviso">✕</button>
      </div>
      ${body ? `<div class="toast-body">${escapeHtml(body)}</div>` : ""}
      ${actions.length ? `<div class="toast-actions"></div>` : ""}
    `;
    el.querySelector(".icon-btn").addEventListener("click", () => el.remove());

    if (actions.length) {
      const row = el.querySelector(".toast-actions");
      actions.forEach((act) => {
        const b = document.createElement("button");
        b.className = `toast-btn ${act.primary ? "primary" : ""}`;
        b.textContent = act.label;
        b.addEventListener("click", async () => {
          el.remove();
          await act.onClick();
        });
        row.appendChild(b);
      });
    }

    // never stack more than 4 toasts
    while (container.children.length >= 4) container.firstElementChild.remove();
    container.appendChild(el);
    if (duration > 0) setTimeout(() => el.isConnected && el.remove(), duration);
    return el;
  }

  function confetti(x, y, count = 22) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const colors = ["#e5518a", "#9b5cf0", "#f59e0b", "#10b981", "#38bdf8"];
    for (let i = 0; i < count; i++) {
      const p = document.createElement("div");
      p.className = "confetti-piece";
      const angle = Math.random() * Math.PI * 2;
      const dist = 60 + Math.random() * 110;
      p.style.left = `${x}px`;
      p.style.top = `${y}px`;
      p.style.background = colors[i % colors.length];
      p.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
      p.style.setProperty("--dy", `${Math.sin(angle) * dist + 50}px`);
      p.style.setProperty("--rot", `${Math.random() * 540 - 270}deg`);
      document.body.appendChild(p);
      setTimeout(() => p.remove(), 1200);
    }
  }

  // ---------- Undo ----------
  function setUndo(label, fn) {
    state.undo = { label, fn };
  }
  async function runUndo() {
    const u = state.undo;
    if (!u) {
      showToast({ title: "Nada para desfazer", duration: 1800 });
      return;
    }
    state.undo = null;
    try {
      await u.fn();
      await loadBoard();
      showToast({ title: "Ação desfeita", body: u.label, type: "success", duration: 2200 });
    } catch (err) {
      showToast({ title: "Não foi possível desfazer", body: String(err), type: "error" });
    }
  }

  // ---------- Data ----------
  async function loadBoard() {
    try {
      const board = await invoke("get_board");
      state.board = board;
      applyTheme(board.settings.theme);
      render();
    } catch (err) {
      showToast({ title: "Erro ao carregar o quadro", body: String(err), type: "error", duration: 0 });
    }
  }

  function taskMatchesFilters(task, stage, ignoreFilter = false) {
    const q = state.search.trim().toLowerCase();
    if (q) {
      const hay = [task.title, task.description, ...(task.tags || []), ...(task.subtasks || []).map((s) => s.title)]
        .join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (ignoreFilter) return true;
    if (state.filter === "high") return task.priority === "high" || task.priority === "urgent";
    if (state.filter === "reminders") return Boolean(task.reminderAt) && !task.reminderSent && !stage.isDone;
    if (state.filter === "overdue") return isOverdue(task.dueAt, stage.isDone);
    return true;
  }

  function computeStats() {
    const done = doneStageIds();
    const s = { pending: 0, done: 0, today: 0, overdue: 0 };
    for (const t of state.board.tasks) {
      if (done.has(t.stageId)) { s.done++; continue; }
      s.pending++;
      if (isOverdue(t.dueAt, false)) s.overdue++;
      else if (isDueToday(t.dueAt, false)) s.today++;
    }
    return s;
  }

  function renderHero() {
    const s = computeStats();
    const total = s.pending + s.done;
    const pct = total ? Math.round((s.done / total) * 100) : 0;

    $("greeting").textContent = `${greeting()}!`;
    let msg;
    if (total === 0) msg = "Comece adicionando sua primeira tarefa";
    else if (s.pending === 0) msg = "Tudo em dia — você é demais! 🎉";
    else if (s.overdue) msg = `${s.overdue} ${s.overdue === 1 ? "tarefa atrasada" : "tarefas atrasadas"} pedindo atenção`;
    else if (s.today) msg = `${s.today} ${s.today === 1 ? "tarefa" : "tarefas"} para hoje`;
    else msg = `${s.pending} ${s.pending === 1 ? "tarefa pendente" : "tarefas pendentes"}`;
    $("today-date").textContent = `${formatTodayDatePt()} · ${msg}`;

    $("ring-fg").style.strokeDashoffset = String(RING_LEN * (1 - pct / 100));
    $("ring-text").textContent = `${pct}%`;
    $("progress-ring").classList.toggle("complete", total > 0 && pct === 100);
    $("progress-ring").setAttribute("aria-label", `${pct}% das tarefas concluídas`);

    const set = (id, v) => {
      $(id).textContent = String(v);
      $(id).closest(".stat").classList.toggle("zero", v === 0);
    };
    set("stat-pending", s.pending);
    set("stat-today", s.today);
    set("stat-overdue", s.overdue);
    set("stat-done", s.done);

    const badge = $("today-badge");
    const urgent = s.today + s.overdue;
    badge.textContent = String(urgent);
    badge.classList.toggle("hidden", urgent === 0);
  }

  function render() {
    renderHero();
    renderTagSuggestions();
    // preserve UI state across re-render
    const quick = {};
    document.querySelectorAll(".column").forEach((c) => {
      const inp = c.querySelector(".quick-add-input");
      const sc = c.querySelector(".column-cards");
      quick[c.dataset.stageId] = { value: inp?.value || "", focus: document.activeElement === inp, scroll: sc?.scrollTop || 0 };
    });
    const vp = $("board-viewport");
    const scrollLeft = vp.scrollLeft;

    $("board").classList.toggle("hidden", state.view !== "board");
    document.querySelector(".hero-right").classList.toggle("hidden-in-today", state.view === "today");
    $("today-view").classList.toggle("hidden", state.view !== "today");
    document.querySelectorAll(".view-tab").forEach((t) => {
      const on = t.dataset.view === state.view;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
    });

    if (state.view === "today") renderToday();
    else renderBoard(quick);

    vp.scrollLeft = scrollLeft;
    state.justCompleted = null;
  }

  function renderBoard(prev = {}) {
    const boardEl = $("board");
    boardEl.innerHTML = "";
    const stages = state.board.stages;
    const filtering = Boolean(state.search.trim()) || state.filter !== "all";

    stages.forEach((stage, idx) => {
      const all = state.board.tasks.filter((t) => t.stageId === stage.id).sort((a, b) => a.position - b.position);
      const visible = all.filter((t) => taskMatchesFilters(t, stage));

      const col = document.createElement("section");
      col.className = "column";
      col.dataset.stageId = stage.id;
      col.setAttribute("aria-label", `${stage.name}, ${visible.length} tarefas`);
      col.style.setProperty("--col-color", stage.color);

      const countLabel = filtering && visible.length !== all.length ? `${visible.length}/${all.length}` : `${visible.length}`;
      col.innerHTML = `
        <div class="column-header">
          <div class="column-title-wrap">
            <span class="column-icon" aria-hidden="true">${escapeHtml(stage.icon)}</span>
            <h2 class="column-title" title="${escapeHtml(stage.name)}">${escapeHtml(stage.name)}</h2>
            <span class="column-count">${countLabel}</span>
          </div>
          <div class="column-actions">
            ${idx > 0 ? `<button class="col-action-btn" data-move-stage="-1" title="Mover coluna para a esquerda" aria-label="Mover coluna para a esquerda">${ICON.left.replace('<svg', '<svg width="14" height="14"')}</button>` : ""}
            ${idx < stages.length - 1 ? `<button class="col-action-btn" data-move-stage="1" title="Mover coluna para a direita" aria-label="Mover coluna para a direita">${ICON.right.replace('<svg', '<svg width="14" height="14"')}</button>` : ""}
            <button class="col-action-btn" data-edit-stage title="Personalizar estágio" aria-label="Personalizar estágio">${ICON.edit.replace('<svg', '<svg width="14" height="14"')}</button>
            <button class="col-action-btn" data-add-in-stage title="Nova tarefa neste estágio" aria-label="Nova tarefa neste estágio">${ICON.plus.replace('<svg', '<svg width="15" height="15"')}</button>
          </div>
        </div>
        <div class="column-cards"></div>
        <div class="column-quick-add">
          <input type="text" class="quick-add-input" maxlength="200" placeholder="+ Adicionar rápido (use #tag)" aria-label="Adicionar tarefa rápida em ${escapeHtml(stage.name)}" />
        </div>
      `;

      const left = col.querySelector('[data-move-stage="-1"]');
      if (left) left.addEventListener("click", () => shiftStage(idx, -1));
      const right = col.querySelector('[data-move-stage="1"]');
      if (right) right.addEventListener("click", () => shiftStage(idx, 1));
      col.querySelector("[data-edit-stage]").addEventListener("click", () => openStageModal(stage));
      col.querySelector("[data-add-in-stage]").addEventListener("click", () => openTaskModal(null, stage.id));

      const quickInput = col.querySelector(".quick-add-input");
      const p = prev[stage.id];
      if (p) {
        quickInput.value = p.value;
        if (p.focus) setTimeout(() => quickInput.focus(), 0);
      }
      quickInput.addEventListener("keydown", async (e) => {
        if (e.key === "Enter" && quickInput.value.trim()) {
          e.preventDefault();
          const raw = quickInput.value;
          quickInput.value = "";
          await createQuickTask(stage.id, raw);
        }
      });

      const wrap = col.querySelector(".column-cards");
      if (visible.length === 0) {
        const empty = document.createElement("div");
        empty.className = "empty-col-hint";
        if (filtering) {
          empty.innerHTML = `<span>Nada por aqui com este filtro</span>`;
        } else if (stage.isDone) {
          empty.innerHTML = `<span class="empty-emoji">🌱</span><span>Suas conquistas aparecem aqui</span>`;
        } else {
          empty.innerHTML = `<span class="empty-emoji">✨</span><span>Arraste cartões para cá<br/>ou adicione abaixo</span>`;
        }
        wrap.appendChild(empty);
      } else {
        visible.forEach((task) => wrap.appendChild(createCardElement(task, stage)));
      }
      if (p) wrap.scrollTop = p.scroll;
      boardEl.appendChild(col);
    });

    const ghost = document.createElement("button");
    ghost.className = "add-stage-ghost";
    ghost.innerHTML = `${ICON.plus.replace("<svg", '<svg width="15" height="15"')} Adicionar estágio`;
    ghost.addEventListener("click", () => openStageModal(null));
    boardEl.appendChild(ghost);
  }

  // ---------- Today view ----------
  function renderToday() {
    const root = $("today-view");
    const done = doneStageIds();
    const pend = state.board.tasks
      .filter((t) => !done.has(t.stageId))
      .filter((t) => taskMatchesFilters(t, stageOf(t) || { isDone: false }, true));

    const byDue = (a, b) => (a.dueAt || "9").localeCompare(b.dueAt || "9");
    const overdue = pend.filter((t) => isOverdue(t.dueAt, false)).sort(byDue);
    const today = pend.filter((t) => !isOverdue(t.dueAt, false) && (isDueToday(t.dueAt, false) ||
      (t.reminderAt && !t.reminderSent && t.reminderAt.slice(0, 10) === todayKey()))).sort(byDue);
    const used = new Set([...overdue, ...today].map((t) => t.id));
    const weekEnd = dayKeyOffset(7);
    const soon = pend.filter((t) => !used.has(t.id) && t.dueAt && t.dueAt.slice(0, 10) <= weekEnd).sort(byDue);

    const section = (title, cls, list, icon) => list.length ? `
      <section class="today-section ${cls}">
        <h3>${icon || ""}${title} <span class="count">${list.length}</span></h3>
        <div class="today-list" data-list="${cls}"></div>
      </section>` : "";

    if (!overdue.length && !today.length && !soon.length) {
      root.innerHTML = `
        <div class="empty-state">
          <div class="big">🌤️</div>
          <h3>Dia livre!</h3>
          <p>Nada atrasado, nada para hoje e nada nos próximos 7 dias. Aproveite — ou planeje algo novo.</p>
          <button class="btn btn-primary" id="today-new">${ICON.plus.replace("<svg", '<svg width="15" height="15"')} Nova tarefa</button>
        </div>`;
      $("today-new").addEventListener("click", () => openTaskModal(null));
      return;
    }

    root.innerHTML =
      section("Atrasadas", "danger", overdue, ICON.alert.replace("<svg", '<svg width="15" height="15"')) +
      section("Para hoje", "today", today) +
      section("Próximos 7 dias", "soon", soon);

    const fill = (cls, list) => {
      const host = root.querySelector(`[data-list="${cls}"]`);
      if (!host) return;
      list.forEach((t) => host.appendChild(createTodayRow(t)));
    };
    fill("danger", overdue);
    fill("today", today);
    fill("soon", soon);
  }

  function createTodayRow(task) {
    const stage = stageOf(task);
    const row = document.createElement("div");
    row.className = "today-row";
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.style.setProperty("--col-color", stage?.color || "var(--accent)");
    const due = dueMeta(task, stage);
    row.innerHTML = `
      <button class="check-btn" title="Marcar como concluída" aria-label="Concluir ${escapeHtml(task.title)}">${ICON.check}</button>
      <div class="today-info">
        <div class="t">${escapeHtml(task.title)}</div>
        <div class="s">
          <span class="stage-chip">${escapeHtml(stage?.icon || "")} ${escapeHtml(stage?.name || "")}</span>
          <span class="priority-badge prio-${escapeHtml(task.priority)}">${PRIO_LABEL[task.priority] || "Média"}</span>
          ${due ? `<span class="meta-pill ${due.cls}">${ICON.calendar}${escapeHtml(due.text)}</span>` : ""}
        </div>
      </div>`;
    row.querySelector(".check-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      completeTask(task, e.currentTarget);
    });
    row.addEventListener("click", () => openTaskModal(task, task.stageId));
    row.addEventListener("keydown", (e) => {
      if (e.target === row && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openTaskModal(task, task.stageId); }
    });
    return row;
  }

  function dueMeta(task, stage) {
    if (!task.dueAt) return null;
    const done = stage?.isDone;
    if (isOverdue(task.dueAt, done)) return { cls: "overdue", text: `Atrasada · ${formatDateTimePt(task.dueAt)}` };
    if (isDueToday(task.dueAt, done)) return { cls: "soon", text: formatDateTimePt(task.dueAt) };
    return { cls: "", text: formatDateTimePt(task.dueAt) };
  }

  // ---------- Card ----------
  function createCardElement(task, stage) {
    const card = document.createElement("article");
    card.className = `card p-${task.priority}${stage.isDone ? " is-done" : ""}${state.justCompleted === task.id ? " just-completed" : ""}`;
    card.dataset.taskId = task.id;
    card.dataset.stageId = stage.id;
    card.tabIndex = 0;
    card.setAttribute("aria-label", `${task.title}. Prioridade ${PRIO_LABEL[task.priority] || "Média"}. Enter para editar.`);

    const total = (task.subtasks || []).length;
    const doneSubs = (task.subtasks || []).filter((s) => s.done).length;
    const tagsHtml = (task.tags || []).map((t) => `<span class="tag-pill">${escapeHtml(t)}</span>`).join("");

    const subtasksHtml = total ? `
      <div class="card-subtasks ${doneSubs === total ? "all-done" : ""}">
        <div class="subtask-bar"><div class="subtask-bar-fill" style="width:${Math.round((doneSubs / total) * 100)}%"></div></div>
        <span>${doneSubs}/${total}</span>
      </div>` : "";

    let footer = "";
    const due = dueMeta(task, stage);
    if (due) footer += `<span class="meta-pill ${due.cls}">${ICON.calendar}${escapeHtml(due.text)}</span>`;
    if (task.reminderAt) {
      const cls = task.reminderSent ? "reminder-sent" : "reminder-active";
      footer += `<span class="meta-pill ${cls}" title="${task.reminderSent ? "Aviso já enviado" : "Aviso agendado"}">${ICON.bell}${escapeHtml(formatDateTimePt(task.reminderAt))}</span>`;
    }

    card.innerHTML = `
      <div class="card-top">
        <span class="priority-badge prio-${escapeHtml(task.priority)}">${PRIO_LABEL[task.priority] || "Média"}</span>
        <div class="card-quick-actions">
          ${!stage.isDone ? `<button class="card-mini-btn ok" data-complete title="Marcar como concluída" aria-label="Marcar como concluída">${ICON.check}</button>` : ""}
          <button class="card-mini-btn" data-edit title="Editar tarefa" aria-label="Editar tarefa">${ICON.edit}</button>
        </div>
      </div>
      <div class="card-title">${escapeHtml(task.title)}</div>
      ${task.description ? `<div class="card-desc">${escapeHtml(task.description)}</div>` : ""}
      ${subtasksHtml}
      ${tagsHtml ? `<div class="card-tags">${tagsHtml}</div>` : ""}
      ${footer ? `<div class="card-footer">${footer}</div>` : ""}
    `;

    card.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.target.closest("button, input, textarea, select")) return;
      startCardPointerTracking(e, card, task, stage);
    });
    card.addEventListener("keydown", (e) => {
      if (e.target !== card) return;
      if (e.key === "Enter") { e.preventDefault(); openTaskModal(task, stage.id); }
    });

    const completeBtn = card.querySelector("[data-complete]");
    if (completeBtn) completeBtn.addEventListener("click", (e) => { e.stopPropagation(); completeTask(task, completeBtn); });
    card.querySelector("[data-edit]").addEventListener("click", (e) => { e.stopPropagation(); openTaskModal(task, stage.id); });
    return card;
  }

  // ---------- Complete / delete / undo-able actions ----------
  async function completeTask(task, srcEl) {
    const stage = stageOf(task);
    const prev = { stageId: task.stageId, position: task.position, reminderAt: task.reminderAt, reminderSent: task.reminderSent };
    const rect = srcEl?.getBoundingClientRect();
    try {
      await invoke("complete_task", { taskId: task.id });
      state.justCompleted = task.id;
      setUndo(`“${task.title}” voltou para ${stage?.name || "o estágio anterior"}`, async () => {
        await invoke("move_task", { input: { taskId: task.id, targetStageId: prev.stageId, targetPosition: prev.position } });
        if (prev.reminderAt && !prev.reminderSent) {
          // re-arm the reminder (backend resets "sent" whenever the reminder time changes)
          const t = (await invoke("get_board")).tasks.find((x) => x.id === task.id);
          if (t) {
            const base = { id: t.id, stageId: t.stageId, title: t.title, description: t.description, priority: t.priority, tags: t.tags, dueAt: t.dueAt, subtasks: t.subtasks.map((s) => ({ id: s.id, title: s.title, done: s.done })) };
            await invoke("update_task", { input: { ...base, reminderAt: null } });
            await invoke("update_task", { input: { ...base, reminderAt: prev.reminderAt } });
          }
        }
      });
      await loadBoard();
      if (rect) confetti(rect.left + rect.width / 2, rect.top + rect.height / 2);
      const s = computeStats();
      const allDone = s.pending === 0;
      if (allDone) {
        confetti(window.innerWidth / 2, window.innerHeight / 3, 60);
      }
      showToast({
        title: allDone ? "Tudo em dia! 🎉" : "Tarefa concluída!",
        body: allDone ? "Você concluiu todas as tarefas pendentes." : task.title,
        type: "success",
        duration: 6000,
        actions: [{ label: "Desfazer", primary: true, onClick: runUndo }]
      });
    } catch (err) {
      showToast({ title: "Erro ao concluir", body: String(err), type: "error" });
    }
  }

  async function deleteTask(task) {
    const copy = JSON.parse(JSON.stringify(task));
    try {
      await invoke("delete_task", { id: task.id });
      setUndo(`“${task.title}” foi restaurada`, async () => {
        const created = await invoke("create_task", {
          input: {
            stageId: copy.stageId, title: copy.title, description: copy.description, priority: copy.priority,
            tags: copy.tags, dueAt: copy.dueAt, reminderAt: copy.reminderAt,
            subtasks: copy.subtasks.map((s) => ({ id: null, title: s.title, done: s.done }))
          }
        });
        await invoke("move_task", { input: { taskId: created.id, targetStageId: copy.stageId, targetPosition: copy.position } });
      });
      closeAllModals();
      await loadBoard();
      showToast({
        title: "Tarefa excluída", body: task.title, duration: 7000,
        actions: [{ label: "Desfazer", primary: true, onClick: runUndo }]
      });
    } catch (err) {
      showToast({ title: "Erro ao excluir", body: String(err), type: "error" });
    }
  }

  // ---------- Drag & drop ----------
  function startCardPointerTracking(e, card, task, stage) {
    e.preventDefault();
    const rect = card.getBoundingClientRect();
    dragState = {
      card, task, stage,
      startX: e.clientX, startY: e.clientY,
      offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top,
      width: rect.width, height: rect.height,
      started: false, ghost: null, placeholder: null, activeColumn: null
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  }

  function activateDrag(e) {
    const d = dragState;
    d.started = true;
    const ghost = d.card.cloneNode(true);
    ghost.classList.add("drag-ghost");
    ghost.style.width = `${d.width}px`;
    ghost.style.left = `${e.clientX - d.offsetX}px`;
    ghost.style.top = `${e.clientY - d.offsetY}px`;
    document.body.appendChild(ghost);
    d.ghost = ghost;

    const placeholder = document.createElement("div");
    placeholder.className = "drop-placeholder";
    placeholder.style.height = `${d.height}px`;
    d.placeholder = placeholder;
    d.card.parentNode.insertBefore(placeholder, d.card);
    d.card.classList.add("drag-source");
    document.body.style.cursor = "grabbing";
  }

  function findColumnAtPoint(x, y) {
    for (const el of document.elementsFromPoint(x, y)) {
      const col = el.closest?.(".column");
      if (col) return col;
    }
    return null;
  }

  function updatePlaceholderPosition(col, clientY) {
    const wrap = col.querySelector(".column-cards");
    if (!wrap) return;
    const hint = wrap.querySelector(".empty-col-hint");
    if (hint) hint.classList.add("hidden");

    const cards = Array.from(wrap.querySelectorAll(".card:not(.drag-source)"));
    let before = null;
    for (const c of cards) {
      const box = c.getBoundingClientRect();
      if (clientY < box.top + box.height / 2) { before = c; break; }
    }
    if (before) {
      if (dragState.placeholder.nextSibling !== before || dragState.placeholder.parentNode !== wrap) wrap.insertBefore(dragState.placeholder, before);
    } else if (dragState.placeholder.parentNode !== wrap || wrap.lastElementChild !== dragState.placeholder) {
      wrap.appendChild(dragState.placeholder);
    }
  }

  function onPointerMove(e) {
    if (!dragState) return;
    if (!dragState.started) {
      if (Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) < 6) return;
      activateDrag(e);
    }
    dragState.ghost.style.left = `${e.clientX - dragState.offsetX}px`;
    dragState.ghost.style.top = `${e.clientY - dragState.offsetY}px`;

    const vp = $("board-viewport");
    const r = vp.getBoundingClientRect();
    if (e.clientX < r.left + 70) vp.scrollLeft -= 14;
    else if (e.clientX > r.right - 70) vp.scrollLeft += 14;

    const col = findColumnAtPoint(e.clientX, e.clientY);
    if (dragState.activeColumn && dragState.activeColumn !== col) {
      dragState.activeColumn.classList.remove("drag-over");
      const prevEmpty = dragState.activeColumn.querySelector(".empty-col-hint");
      if (prevEmpty && dragState.activeColumn.querySelectorAll(".card:not(.drag-source)").length === 0) prevEmpty.classList.remove("hidden");
    }
    if (col) {
      col.classList.add("drag-over");
      dragState.activeColumn = col;
      updatePlaceholderPosition(col, e.clientY);

      // vertical auto-scroll inside the column
      const wrap = col.querySelector(".column-cards");
      const wr = wrap.getBoundingClientRect();
      if (e.clientY < wr.top + 40) wrap.scrollTop -= 10;
      else if (e.clientY > wr.bottom - 40) wrap.scrollTop += 10;
    }
  }

  function cleanupDragListeners() {
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
    document.body.style.cursor = "";
  }

  function clearDragVisuals(d) {
    if (d.ghost) d.ghost.remove();
    if (d.placeholder) d.placeholder.remove();
    d.card.classList.remove("drag-source");
    document.querySelectorAll(".column.drag-over").forEach((c) => c.classList.remove("drag-over"));
  }

  async function onPointerUp() {
    if (!dragState) return;
    const d = dragState;
    dragState = null;
    cleanupDragListeners();

    if (!d.started) { openTaskModal(d.task, d.stage.id); return; }

    const parent = d.placeholder.parentNode;
    const targetCol = parent?.closest(".column");
    let targetStageId = d.stage.id;
    let targetPosition = d.task.position;

    if (targetCol) {
      targetStageId = targetCol.dataset.stageId;
      // translate the visual slot into a real index among ALL tasks of the stage (filters may hide some)
      let next = d.placeholder.nextElementSibling;
      while (next && !next.classList.contains("card")) next = next.nextElementSibling;
      const full = state.board.tasks
        .filter((t) => t.stageId === targetStageId && t.id !== d.task.id)
        .sort((a, b) => a.position - b.position);
      const idx = next ? full.findIndex((t) => t.id === next.dataset.taskId) : -1;
      targetPosition = idx === -1 ? full.length : idx;
    }
    clearDragVisuals(d);

    const origin = { stageId: d.task.stageId, position: d.task.position };
    if (targetStageId === origin.stageId && targetPosition === origin.position) return;

    try {
      await invoke("move_task", { input: { taskId: d.task.id, targetStageId, targetPosition } });
      const changedStage = targetStageId !== origin.stageId;
      setUndo("Tarefa voltou para onde estava", async () => {
        await invoke("move_task", { input: { taskId: d.task.id, targetStageId: origin.stageId, targetPosition: origin.position } });
      });
      await loadBoard();
      const dest = state.board.stages.find((s) => s.id === targetStageId);
      if (changedStage && dest?.isDone) {
        // a card dragged into a "done" stage: celebrate (the backend does not touch reminders on move)
        const el = document.querySelector(`.card[data-task-id="${d.task.id}"]`);
        const r = el?.getBoundingClientRect();
        if (r) confetti(r.left + r.width / 2, r.top + r.height / 2, 16);
      }
      if (changedStage) {
        showToast({
          title: `Movida para ${dest?.name || "outro estágio"}`, body: d.task.title, duration: 4500,
          actions: [{ label: "Desfazer", primary: true, onClick: runUndo }]
        });
      }
    } catch (err) {
      showToast({ title: "Não foi possível mover a tarefa", body: String(err), type: "error" });
      await loadBoard();
    }
  }

  function onPointerCancel() {
    if (!dragState) return;
    const d = dragState;
    dragState = null;
    cleanupDragListeners();
    clearDragVisuals(d);
  }

  // ---------- Stages ----------
  async function shiftStage(index, delta) {
    const ids = state.board.stages.map((s) => s.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    await invoke("reorder_stages", { stageIds: ids });
    await loadBoard();
  }

  function renderStagePickers() {
    const iconWrap = $("stage-icon-picker");
    iconWrap.innerHTML = "";
    STAGE_ICONS.forEach((icon) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `pick-icon ${state.selectedStageIcon === icon ? "selected" : ""}`;
      btn.textContent = icon;
      btn.setAttribute("aria-pressed", String(state.selectedStageIcon === icon));
      btn.addEventListener("click", () => { state.selectedStageIcon = icon; renderStagePickers(); });
      iconWrap.appendChild(btn);
    });
    const colorWrap = $("stage-color-picker");
    colorWrap.innerHTML = "";
    STAGE_COLORS.forEach((color) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `pick-color ${state.selectedStageColor === color ? "selected" : ""}`;
      btn.style.background = color;
      btn.setAttribute("aria-label", `Cor ${color}`);
      btn.setAttribute("aria-pressed", String(state.selectedStageColor === color));
      btn.addEventListener("click", () => { state.selectedStageColor = color; renderStagePickers(); });
      colorWrap.appendChild(btn);
    });
  }

  function resetDeleteStageButton() {
    const b = $("btn-delete-stage");
    b.classList.remove("confirm");
    b.textContent = "Excluir estágio";
  }

  function openStageModal(stage = null) {
    closeAllModals();
    $("stage-id").value = stage ? stage.id : "";
    $("stage-name").value = stage ? stage.name : "";
    $("stage-is-done").checked = stage ? stage.isDone : false;
    state.selectedStageIcon = stage ? stage.icon : STAGE_ICONS[4];
    state.selectedStageColor = stage ? stage.color : STAGE_COLORS[0];
    $("stage-modal-title").textContent = stage ? "Personalizar estágio" : "Novo estágio";
    resetDeleteStageButton();

    const deleteBox = $("stage-delete-box");
    const others = state.board.stages.filter((s) => !stage || s.id !== stage.id);
    if (stage && state.board.stages.length > 1) {
      deleteBox.classList.remove("hidden");
      const sel = $("stage-fallback-select");
      sel.innerHTML = `<option value="">Excluir também as tarefas deste estágio</option>`;
      others.forEach((o) => {
        const opt = document.createElement("option");
        opt.value = o.id;
        opt.textContent = `${o.icon} ${o.name}`;
        sel.appendChild(opt);
      });
      if (others[0]) sel.value = others[0].id;
    } else {
      deleteBox.classList.add("hidden");
    }
    renderStagePickers();
    openModal("stage-modal-backdrop");
    setTimeout(() => $("stage-name").focus(), 30);
  }

  // ---------- Tasks ----------
  function parseQuickInput(raw) {
    const tags = [];
    const title = raw
      .replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_, sp, tag) => { tags.push(tag); return sp; })
      .replace(/\s{2,}/g, " ")
      .trim();
    return { title, tags };
  }

  async function createQuickTask(stageId, raw) {
    const { title, tags } = parseQuickInput(raw);
    if (!title) return;
    try {
      await invoke("create_task", { input: { stageId, title, tags } });
      await loadBoard();
    } catch (err) {
      showToast({ title: "Erro ao criar tarefa", body: String(err), type: "error" });
    }
  }

  function renderModalSubtasks() {
    const list = $("subtasks-list");
    list.innerHTML = "";
    const done = state.modalSubtasks.filter((s) => s.done).length;
    $("subtask-count").textContent = state.modalSubtasks.length ? `(${done}/${state.modalSubtasks.length})` : "";
    state.modalSubtasks.forEach((sub, idx) => {
      const row = document.createElement("div");
      row.className = `subtask-row ${sub.done ? "done" : ""}`;
      row.innerHTML = `
        <input type="checkbox" ${sub.done ? "checked" : ""} aria-label="Concluído" />
        <span>${escapeHtml(sub.title)}</span>
        <button type="button" class="icon-btn" title="Remover item" aria-label="Remover item">✕</button>`;
      row.querySelector("input").addEventListener("change", (e) => { state.modalSubtasks[idx].done = e.target.checked; renderModalSubtasks(); });
      row.querySelector("button").addEventListener("click", () => { state.modalSubtasks.splice(idx, 1); renderModalSubtasks(); });
      list.appendChild(row);
    });
  }

  function addModalSubtaskFromInput() {
    const inp = $("new-subtask-input");
    const val = inp.value.trim();
    if (!val) return;
    state.modalSubtasks.push({ id: null, title: val, done: false });
    inp.value = "";
    renderModalSubtasks();
    inp.focus();
  }

  function setPriority(p) {
    $("task-priority").value = p;
    document.querySelectorAll("#prio-picker .prio-opt").forEach((b) => {
      const on = b.dataset.prio === p;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    });
  }

  function allTags() {
    const set = new Map();
    state.board.tasks.forEach((t) => (t.tags || []).forEach((tag) => {
      const k = tag.toLowerCase();
      if (!set.has(k)) set.set(k, tag);
    }));
    return [...set.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }

  function renderTagSuggestions() {
    $("tag-suggestions").innerHTML = allTags().map((t) => `<option value="${escapeHtml(t)}"></option>`).join("");
  }

  const currentTags = () => $("task-tags").value.split(",").map((t) => t.trim()).filter(Boolean);

  function renderTagChips() {
    const wrap = $("tag-chips");
    const active = new Set(currentTags().map((t) => t.toLowerCase()));
    wrap.innerHTML = "";
    allTags().slice(0, 12).forEach((tag) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `preset-btn tag-chip ${active.has(tag.toLowerCase()) ? "on" : ""}`;
      b.textContent = tag;
      b.setAttribute("aria-pressed", String(active.has(tag.toLowerCase())));
      b.addEventListener("click", () => {
        let tags = currentTags();
        if (active.has(tag.toLowerCase())) tags = tags.filter((t) => t.toLowerCase() !== tag.toLowerCase());
        else tags.push(tag);
        $("task-tags").value = tags.join(", ");
        renderTagChips();
      });
      wrap.appendChild(b);
    });
  }

  function taskFormSnapshot() {
    return JSON.stringify([
      $("task-title").value, $("task-stage").value, $("task-priority").value, $("task-description").value,
      $("task-due").value, $("task-reminder").value, $("task-tags").value, state.modalSubtasks
    ]);
  }

  function openTaskModal(task = null, preferredStageId = null) {
    closeAllModals();
    const stageSelect = $("task-stage");
    stageSelect.innerHTML = "";
    state.board.stages.forEach((s) => {
      const opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = `${s.icon} ${s.name}`;
      stageSelect.appendChild(opt);
    });

    if (task) {
      $("task-modal-title").textContent = "Editar tarefa";
      $("task-id").value = task.id;
      $("task-title").value = task.title;
      stageSelect.value = task.stageId;
      setPriority(task.priority || "medium");
      $("task-description").value = task.description || "";
      $("task-due").value = task.dueAt ? task.dueAt.slice(0, 16) : "";
      $("task-reminder").value = task.reminderAt ? task.reminderAt.slice(0, 16) : "";
      $("task-tags").value = (task.tags || []).join(", ");
      state.modalSubtasks = (task.subtasks || []).map((s) => ({ id: s.id, title: s.title, done: s.done }));
      $("btn-delete-task").classList.remove("hidden");
    } else {
      $("task-modal-title").textContent = "Nova tarefa";
      $("task-id").value = "";
      $("task-title").value = "";
      stageSelect.value = preferredStageId || (state.board.stages.find((s) => !s.isDone)?.id ?? state.board.stages[0]?.id ?? "");
      setPriority("medium");
      $("task-description").value = "";
      $("task-due").value = "";
      $("task-reminder").value = "";
      $("task-tags").value = "";
      state.modalSubtasks = [];
      $("btn-delete-task").classList.add("hidden");
    }

    $("new-subtask-input").value = "";
    renderModalSubtasks();
    renderTagChips();
    openModal("task-modal-backdrop");
    state.taskModalSnapshot = taskFormSnapshot();
    setTimeout(() => $("task-title").focus(), 30);
  }

  function requestCloseTaskModal() {
    const dirty = taskFormSnapshot() !== state.taskModalSnapshot;
    if (!dirty || state.discardArmed) { closeAllModals(); return; }
    state.discardArmed = true;
    clearTimeout(discardTimer);
    discardTimer = setTimeout(() => { state.discardArmed = false; }, 3000);
    showToast({
      title: "Alterações não salvas",
      body: "Pressione Esc de novo (ou clique em Descartar) para sair sem salvar.",
      type: "reminder",
      duration: 3000,
      actions: [{ label: "Descartar", onClick: () => closeAllModals() }]
    });
  }

  async function submitTaskForm() {
    const id = $("task-id").value.trim();
    const title = $("task-title").value.trim();
    if (!title) {
      $("task-title").focus();
      showToast({ title: "Dê um título à tarefa", type: "reminder", duration: 2200 });
      return;
    }
    const input = {
      stageId: $("task-stage").value,
      title,
      description: $("task-description").value.trim(),
      priority: $("task-priority").value,
      tags: currentTags(),
      dueAt: $("task-due").value || null,
      reminderAt: $("task-reminder").value || null,
      subtasks: state.modalSubtasks
    };

    try {
      if (id) {
        await invoke("update_task", { input: { id, ...input } });
        showToast({ title: "Tarefa atualizada", body: title, type: "success", duration: 2500 });
      } else {
        await invoke("create_task", { input });
        showToast({ title: "Tarefa criada!", body: title, type: "success", duration: 2500 });
      }
      closeAllModals();
      await loadBoard();
    } catch (err) {
      showToast({ title: "Erro ao salvar tarefa", body: String(err), type: "error" });
    }
  }

  function applyPreset(target, preset) {
    const field = $(target === "due" ? "task-due" : "task-reminder");
    if (preset === "clear") { field.value = ""; return; }
    const d = new Date();
    switch (preset) {
      case "15m": d.setMinutes(d.getMinutes() + 15); break;
      case "1h": d.setHours(d.getHours() + 1); break;
      case "today17": d.setHours(17, 0, 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); break;
      case "tomorrow9": d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); break;
      case "today18": d.setHours(18, 0, 0, 0); break;
      case "tomorrow18": d.setDate(d.getDate() + 1); d.setHours(18, 0, 0, 0); break;
      case "nextweek": d.setDate(d.getDate() + 7); d.setHours(18, 0, 0, 0); break;
    }
    field.value = toLocalInputValue(d);
  }

  // ---------- Settings ----------
  async function toggleTheme() {
    const next = state.board.settings.theme === "dark" ? "light" : "dark";
    state.board.settings.theme = next;
    applyTheme(next);
    try { await invoke("update_settings", { settings: state.board.settings }); } catch (_) { /* ignore */ }
  }

  function openSettingsModal() {
    closeAllModals();
    $("setting-minimize-tray").checked = Boolean(state.board.settings.minimizeToTray);
    $("setting-sound").checked = Boolean(state.board.settings.soundEnabled);
    $("setting-db-path").textContent = state.board.dbPath || "%APPDATA%\\FocoKanban\\foco_kanban.db";
    openModal("settings-modal-backdrop");
  }

  async function saveSettings() {
    const next = { ...state.board.settings, minimizeToTray: $("setting-minimize-tray").checked, soundEnabled: $("setting-sound").checked };
    try {
      state.board.settings = await invoke("update_settings", { settings: next });
      closeAllModals();
      showToast({ title: "Configurações salvas", type: "success", duration: 2200 });
    } catch (err) {
      showToast({ title: "Erro ao salvar", body: String(err), type: "error" });
    }
  }

  async function testWindowsToast() {
    try {
      await invoke("test_notification");
      showToast({ title: "Aviso enviado ao Windows!", body: "Confira a central de notificações.", type: "success" });
    } catch (err) {
      showToast({ title: "Falha ao enviar aviso", body: String(err), type: "error" });
    }
  }

  function setView(view) {
    state.view = view;
    render();
  }

  function trapTab(e, modalBackdrop) {
    const focusables = [...modalBackdrop.querySelectorAll("button, input, select, textarea, [tabindex]:not([tabindex='-1'])")]
      .filter((el) => !el.disabled && el.offsetParent !== null && el.type !== "hidden");
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  // ---------- Events ----------
  function bindEvents() {
    $("search-input").addEventListener("input", (e) => { state.search = e.target.value; render(); });

    document.querySelectorAll(".filter-pills .chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        document.querySelectorAll(".filter-pills .chip").forEach((c) => { c.classList.remove("active"); c.setAttribute("aria-pressed", "false"); });
        chip.classList.add("active");
        chip.setAttribute("aria-pressed", "true");
        state.filter = chip.dataset.filter;
        render();
      });
    });

    document.querySelectorAll(".view-tab").forEach((t) => t.addEventListener("click", () => setView(t.dataset.view)));

    $("btn-new-task").addEventListener("click", () => openTaskModal(null));
        $("btn-theme").addEventListener("click", toggleTheme);
    $("btn-settings-test-toast").addEventListener("click", testWindowsToast);
    $("btn-shortcuts").addEventListener("click", () => { closeAllModals(); openModal("shortcuts-modal-backdrop"); });
    $("btn-settings").addEventListener("click", openSettingsModal);

    // Task modal
    $("task-modal-close").addEventListener("click", requestCloseTaskModal);
    $("btn-cancel-task").addEventListener("click", requestCloseTaskModal);
    $("task-form").addEventListener("submit", (e) => { e.preventDefault(); submitTaskForm(); });
    $("btn-delete-task").addEventListener("click", () => {
      const task = state.board.tasks.find((t) => t.id === $("task-id").value);
      if (task) deleteTask(task);
    });
    $("btn-add-subtask").addEventListener("click", addModalSubtaskFromInput);
    $("new-subtask-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); addModalSubtaskFromInput(); }
    });
    $("task-tags").addEventListener("input", renderTagChips);
    document.querySelectorAll("#prio-picker .prio-opt").forEach((b) => b.addEventListener("click", () => setPriority(b.dataset.prio)));
    document.querySelectorAll(".preset-btn[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => applyPreset(btn.dataset.target || "reminder", btn.dataset.preset));
    });

    // Stage modal
    $("stage-modal-close").addEventListener("click", closeAllModals);
    $("btn-cancel-stage").addEventListener("click", closeAllModals);
    $("stage-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = $("stage-id").value.trim();
      const name = $("stage-name").value.trim();
      if (!name) return;
      const input = { name, color: state.selectedStageColor, icon: state.selectedStageIcon, isDone: $("stage-is-done").checked };
      try {
        if (id) await invoke("update_stage", { input: { id, ...input } });
        else await invoke("create_stage", { input });
        closeAllModals();
        await loadBoard();
      } catch (err) {
        showToast({ title: "Erro ao salvar estágio", body: String(err), type: "error" });
      }
    });

    $("btn-delete-stage").addEventListener("click", async () => {
      const id = $("stage-id").value;
      if (!id) return;
      const btn = $("btn-delete-stage");
      const fallback = $("stage-fallback-select").value || null;
      const count = state.board.tasks.filter((t) => t.stageId === id).length;
      if (!btn.classList.contains("confirm")) {
        btn.classList.add("confirm");
        btn.textContent = !fallback && count ? `Confirmar: apagar ${count} ${count === 1 ? "tarefa" : "tarefas"}` : "Clique para confirmar";
        setTimeout(resetDeleteStageButton, 4000);
        return;
      }
      try {
        await invoke("delete_stage", { id, fallbackStageId: fallback });
        closeAllModals();
        await loadBoard();
        showToast({ title: "Estágio removido", type: "success", duration: 2500 });
      } catch (err) {
        showToast({ title: "Erro ao remover estágio", body: String(err), type: "error" });
      }
    });
    $("stage-fallback-select").addEventListener("change", resetDeleteStageButton);

    $("shortcuts-modal-close").addEventListener("click", closeAllModals);
    $("settings-modal-close").addEventListener("click", closeAllModals);
    $("btn-save-settings").addEventListener("click", saveSettings);

    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("mousedown", (e) => {
        if (e.target !== backdrop) return;
        if (backdrop.id === "task-modal-backdrop") requestCloseTaskModal();
        else closeAllModals();
      });
    });

    document.addEventListener("keydown", (e) => {
      const tag = document.activeElement?.tagName;
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      const taskModalOpen = !$("task-modal-backdrop").classList.contains("hidden");

      if (e.key === "Tab") {
        const open = MODALS.map($).find((m) => !m.classList.contains("hidden"));
        if (open) trapTab(e, open);
        return;
      }

      if (e.key === "Escape") {
        if (taskModalOpen) requestCloseTaskModal();
        else if (isAnyModalOpen()) closeAllModals();
        else if (state.search) { state.search = ""; $("search-input").value = ""; render(); }
        else if (isTyping) document.activeElement.blur();
        return;
      }

      if (taskModalOpen && e.ctrlKey && e.key === "Enter") { e.preventDefault(); submitTaskForm(); return; }

      if (taskModalOpen && !isTyping && ["1", "2", "3", "4"].includes(e.key)) {
        setPriority({ 1: "low", 2: "medium", 3: "high", 4: "urgent" }[e.key]);
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "k") {
        e.preventDefault(); closeAllModals();
        $("search-input").focus(); $("search-input").select();
        return;
      }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "e") { e.preventDefault(); openStageModal(null); return; }
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "d") { e.preventDefault(); toggleTheme(); return; }
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "z" && !isTyping && !isAnyModalOpen()) { e.preventDefault(); runUndo(); return; }

      if (isTyping || isAnyModalOpen() || e.ctrlKey || e.metaKey || e.altKey) return;

      const k = e.key.toLowerCase();
      if (e.key === "/") { e.preventDefault(); $("search-input").focus(); }
      else if (k === "n") { e.preventDefault(); openTaskModal(null); }
      else if (k === "t") { e.preventDefault(); setView(state.view === "today" ? "board" : "today"); }
      else if (e.key === "?") { e.preventDefault(); openModal("shortcuts-modal-backdrop"); }
    });
  }

  async function bindTauriEvents() {
    await listen("open-quick-add", () => openTaskModal(null));

    await listen("reminder-fired", async (event) => {
      const p = event.payload;
      await loadBoard();
      showToast({
        title: `⏰ ${p.title}`,
        body: `Estágio: ${p.stageName}`,
        type: "reminder",
        duration: 0,
        actions: [
          { label: "Adiar 15 min", onClick: async () => {
            await invoke("snooze_reminder", { taskId: p.taskId, minutes: 15 });
            await loadBoard();
            showToast({ title: "Lembrete adiado em 15 minutos", duration: 2500 });
          } },
          { label: "Concluir", primary: true, onClick: async () => {
            const t = state.board.tasks.find((x) => x.id === p.taskId);
            if (t) await completeTask(t, null);
          } },
          { label: "Abrir", onClick: async () => {
            const t = state.board.tasks.find((x) => x.id === p.taskId);
            if (t) openTaskModal(t, t.stageId);
          } }
        ]
      });
    });
  }

  // refresh "today"/overdue state as time passes
  setInterval(() => { if (!dragState && !isAnyModalOpen() && document.activeElement?.tagName !== "INPUT") render(); }, 60000);

  bindEvents();
  bindTauriEvents();
  loadBoard();
})();
