/* Simulação do backend para abrir a interface num navegador comum (testes/desenvolvimento).
   Só ativa quando NÃO está dentro do Tauri — no app real este arquivo não faz nada. */
(() => {
  if (window.__TAURI__) return;

  const KEY = "foco-kanban-mock-v1";
  const uid = () => Math.random().toString(36).slice(2, 10);
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const at = (days, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return iso(d); };
  const nowIso = () => new Date().toISOString();

  function seed() {
    const stages = [
      { id: "s1", name: "A Fazer", color: "#6366F1", icon: "📥", position: 0, isDone: false, createdAt: nowIso() },
      { id: "s2", name: "Em Andamento", color: "#F59E0B", icon: "⚡", position: 1, isDone: false, createdAt: nowIso() },
      { id: "s3", name: "Aguardando", color: "#8B5CF6", icon: "👀", position: 2, isDone: false, createdAt: nowIso() },
      { id: "s4", name: "Concluído", color: "#10B981", icon: "✅", position: 3, isDone: true, createdAt: nowIso() }
    ];
    const mk = (stageId, position, title, extra = {}) => ({
      id: uid(), stageId, title, description: "", priority: "medium", tags: [], dueAt: null,
      reminderAt: null, reminderSent: false, position, createdAt: nowIso(), updatedAt: nowIso(), subtasks: [], ...extra
    });
    const sub = (title, done) => ({ id: uid(), taskId: "", title, done, position: 0 });
    const tasks = [
      mk("s1", 0, "Organizar prioridades da semana", { priority: "high", tags: ["Planejamento", "Rotina"], description: "Clique neste cartão para editar, definir um aviso no Windows ou adicionar um checklist.", dueAt: at(0, 18), subtasks: [sub("Revisar pendências urgentes", true), sub("Definir horário dos lembretes", false)] }),
      mk("s1", 1, "Pagar conta de luz", { priority: "urgent", tags: ["Casa", "Financeiro"], dueAt: at(-1, 12), reminderAt: at(0, 17) }),
      mk("s1", 2, "Marcar consulta de rotina", { tags: ["Saúde"], dueAt: at(3, 10) }),
      mk("s2", 0, "Dica: use Ctrl+Shift+N de qualquer lugar", { description: "Mesmo com o app na bandeja do sistema, o atalho abre a criação instantânea de tarefas.", tags: ["Atalho"] }),
      mk("s2", 1, "Planejar festa de aniversário", { priority: "high", tags: ["Família"], dueAt: at(5, 9), subtasks: [sub("Lista de convidados", true), sub("Escolher o bolo", true), sub("Comprar decoração", false), sub("Enviar convites", false)] }),
      mk("s3", 0, "Aguardar retorno do encanador", { priority: "low", tags: ["Casa"] }),
      mk("s4", 0, "Personalizar estágios do quadro", { priority: "low", tags: ["Dica"], description: "Crie novas colunas, mude cores e ícones conforme o seu fluxo." }),
      mk("s4", 1, "Comprar presente da Ana", { priority: "medium", tags: ["Família"] })
    ];
    tasks.forEach((t) => t.subtasks.forEach((s, i) => { s.taskId = t.id; s.position = i; }));
    return { stages, tasks, settings: { theme: "light", minimizeToTray: true, soundEnabled: true, globalShortcut: "Ctrl+Shift+N" }, dbPath: "(modo de teste no navegador)" };
  }

  let db;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch (_) { db = null; }
  if (!db || !db.stages) db = seed();
  const save = () => localStorage.setItem(KEY, JSON.stringify(db));
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const reindex = (stageId) => db.tasks.filter((t) => t.stageId === stageId).sort((a, b) => a.position - b.position).forEach((t, i) => { t.position = i; });

  function setSubs(task, subs = []) {
    task.subtasks = subs.map((s, i) => ({ id: s.id || uid(), taskId: task.id, title: s.title, done: !!s.done, position: i }));
  }

  const handlers = {
    get_board: () => clone(db),
    create_stage: ({ input }) => {
      const s = { id: uid(), name: input.name, color: input.color, icon: input.icon, position: db.stages.length, isDone: input.isDone, createdAt: nowIso() };
      db.stages.push(s); return s;
    },
    update_stage: ({ input }) => { Object.assign(db.stages.find((s) => s.id === input.id), { name: input.name, color: input.color, icon: input.icon, isDone: input.isDone }); },
    reorder_stages: ({ stageIds }) => { stageIds.forEach((id, i) => { db.stages.find((s) => s.id === id).position = i; }); db.stages.sort((a, b) => a.position - b.position); },
    delete_stage: ({ id, fallbackStageId }) => {
      if (fallbackStageId) db.tasks.filter((t) => t.stageId === id).forEach((t) => { t.stageId = fallbackStageId; t.position = 999; });
      else db.tasks = db.tasks.filter((t) => t.stageId !== id);
      db.stages = db.stages.filter((s) => s.id !== id);
      db.stages.forEach((s, i) => { s.position = i; });
      if (fallbackStageId) reindex(fallbackStageId);
    },
    create_task: ({ input }) => {
      const pos = db.tasks.filter((t) => t.stageId === input.stageId).length;
      const t = { id: uid(), stageId: input.stageId, title: input.title, description: input.description || "", priority: input.priority || "medium", tags: input.tags || [], dueAt: input.dueAt || null, reminderAt: input.reminderAt || null, reminderSent: false, position: pos, createdAt: nowIso(), updatedAt: nowIso(), subtasks: [] };
      setSubs(t, input.subtasks); db.tasks.push(t); return clone(t);
    },
    update_task: ({ input }) => {
      const t = db.tasks.find((x) => x.id === input.id);
      const moved = t.stageId !== input.stageId;
      const reminderChanged = t.reminderAt !== input.reminderAt;
      Object.assign(t, { stageId: input.stageId, title: input.title, description: input.description, priority: input.priority, tags: input.tags, dueAt: input.dueAt, reminderAt: input.reminderAt, updatedAt: nowIso() });
      if (reminderChanged) t.reminderSent = false;
      if (moved) t.position = 999;
      setSubs(t, input.subtasks); reindex(t.stageId); return clone(t);
    },
    delete_task: ({ id }) => { const t = db.tasks.find((x) => x.id === id); db.tasks = db.tasks.filter((x) => x.id !== id); if (t) reindex(t.stageId); },
    move_task: ({ input }) => {
      const t = db.tasks.find((x) => x.id === input.taskId);
      const src = t.stageId;
      const dst = db.tasks.filter((x) => x.stageId === input.targetStageId && x.id !== t.id).sort((a, b) => a.position - b.position);
      dst.splice(Math.min(Math.max(0, input.targetPosition), dst.length), 0, t);
      t.stageId = input.targetStageId;
      dst.forEach((x, i) => { x.position = i; });
      reindex(src);
    },
    snooze_reminder: ({ taskId, minutes }) => {
      const t = db.tasks.find((x) => x.id === taskId);
      t.reminderAt = iso(new Date(Date.now() + minutes * 60000)); t.reminderSent = false; return t.reminderAt;
    },
    complete_task: ({ taskId }) => {
      const done = db.stages.find((s) => s.isDone); const t = db.tasks.find((x) => x.id === taskId);
      const src = t.stageId;
      if (done) { t.stageId = done.id; t.position = 999; reindex(done.id); reindex(src); }
      t.reminderSent = true;
    },
    update_settings: ({ settings }) => { db.settings = settings; return settings; },
    test_notification: () => {}
  };

  const listeners = {};
  window.__TAURI__ = {
    core: {
      invoke: async (cmd, args = {}) => {
        const fn = handlers[cmd];
        if (!fn) throw new Error("Comando desconhecido: " + cmd);
        const res = fn(args); save(); return res;
      }
    },
    event: {
      listen: async (name, cb) => { (listeners[name] ||= []).push(cb); return () => {}; }
    }
  };
  window.__mockEmit = (name, payload) => (listeners[name] || []).forEach((cb) => cb({ payload }));
  window.__mockReset = () => { localStorage.removeItem(KEY); location.reload(); };
})();
