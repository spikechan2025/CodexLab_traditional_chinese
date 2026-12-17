"use strict";

const byId = (id) => document.getElementById(id);
const searchForm = byId("search-form");
const queryInput = byId("query");
const createForm = byId("create-form");
const taskBoard = byId("task-board");
const lanes = taskBoard.querySelectorAll("[data-lane]");
const detailDialog = byId("detail-dialog");
const editDialog = byId("edit-dialog");
const editForm = byId("edit-form");
const deleteDialog = byId("delete-dialog");
const deleteForm = byId("delete-form");
const statusButtons = document.querySelectorAll("[data-status]");
const statusLabels = { open: "未完成", done: "已完成" };
const priorityLabels = { low: "低", medium: "中", high: "高" };
const dateFormat = new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" });
let statusFilter = "";
let activeQuery = "";
let listRequest = 0;
let taskToEdit = null;
let taskToDelete = null;
let activeDrag = null;
const pendingMoves = new Set();

async function api(path, options) {
  const response = await fetch(path, options);
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 404) throw new Error("找不到這筆任務，請更新列表。");
    if (response.status === 422) throw new Error("請檢查輸入欄位是否符合格式。");
    if (typeof data?.detail === "string") throw new Error(data.detail);
    throw new Error(`請求失敗（HTTP ${response.status}）。`);
  }
  return data;
}

function setMessage(id, text = "") {
  const element = byId(id);
  element.textContent = text;
  element.hidden = !text;
}

function displayError(id, error) {
  const text = error instanceof TypeError ? "無法連線至任務服務，請稍後重試。" : error.message;
  setMessage(id, text);
}

function pill(label, modifier = "") {
  const element = document.createElement("span");
  element.className = `pill ${modifier}`;
  element.textContent = label;
  return element;
}

function actionButton(label, style, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `button ${style}`;
  button.textContent = label;
  button.addEventListener("click", action);
  return button;
}

function taskCard(task) {
  const card = document.createElement("li");
  card.className = "task-card";
  card.dataset.taskId = task.id;
  const content = document.createElement("div");
  const heading = document.createElement("div");
  heading.className = "task-card-heading";
  const title = actionButton(task.title, "", (event) => showDetail(task.id, event.currentTarget));
  title.className = "task-title";
  const handle = document.createElement("span");
  handle.className = "drag-handle";
  handle.setAttribute("aria-hidden", "true");
  handle.title = "拖曳以移動任務";
  heading.append(title, handle);
  content.append(heading);
  card.addEventListener("pointerdown", (event) => startTaskDrag(event, card, task));
  if (task.description) {
    const description = document.createElement("p");
    description.className = "task-description";
    description.textContent = task.description;
    content.append(description);
  }
  const meta = document.createElement("div");
  meta.className = "task-meta";
  meta.append(
    pill(`#${task.id}`),
    pill(`優先級 ${priorityLabels[task.priority]}`, task.priority),
  );
  content.append(meta);
  const actions = document.createElement("div");
  actions.className = "task-actions";
  const edit = actionButton("編輯", "secondary", () => openEditor(task));
  edit.setAttribute("aria-label", `編輯：${task.title}`);
  actions.append(edit);
  const targetStatus = task.status === "open" ? "done" : "open";
  const moveLabel = targetStatus === "done" ? "完成" : "移回未完成";
  const move = actionButton(moveLabel, "secondary", (event) => moveTask(task.id, targetStatus, event.currentTarget));
  move.setAttribute("aria-label", `${moveLabel}：${task.title}`);
  actions.append(move);
  const remove = actionButton("刪除", "delete-link", () => confirmDelete(task));
  remove.setAttribute("aria-label", `刪除：${task.title}`);
  actions.append(remove);
  card.append(content, actions);
  return card;
}

function renderBoard(tasks) {
  clearTaskDrag();
  taskBoard.dataset.filter = statusFilter;
  for (const lane of lanes) {
    const status = lane.dataset.lane;
    const matches = tasks.filter((task) => task.status === status);
    lane.hidden = Boolean(statusFilter && statusFilter !== status);
    lane.querySelector(".lane-count").textContent = `${matches.length} 筆`;
    lane.querySelector(".task-list").replaceChildren(...matches.map(taskCard));
    const empty = lane.querySelector(".empty-state");
    empty.textContent = activeQuery ? "這欄沒有符合搜尋的任務。" : `目前沒有${statusLabels[status]}的任務。`;
    empty.hidden = matches.length > 0;
  }
  taskBoard.hidden = false;
}

async function loadTasks() {
  const currentRequest = ++listRequest;
  const params = new URLSearchParams();
  if (statusFilter) params.set("status", statusFilter);
  if (activeQuery) params.set("q", activeQuery);
  setMessage("list-error");
  byId("result-count").textContent = "讀取中…";
  try {
    const allRequest = api("/tasks");
    const filteredRequest = params.size ? api(`/tasks?${params}`) : allRequest;
    const [all, visible] = await Promise.all([allRequest, filteredRequest]);
    if (currentRequest !== listRequest) return;
    const doneCount = all.filter((task) => task.status === "done").length;
    byId("count-all").textContent = all.length;
    byId("count-open").textContent = all.length - doneCount;
    byId("count-done").textContent = doneCount;
    byId("result-count").textContent = `顯示 ${visible.length} 筆`;
    renderBoard(visible);
  } catch (error) {
    if (currentRequest !== listRequest) return;
    byId("result-count").textContent = "";
    clearTaskDrag();
    taskBoard.hidden = true;
    displayError("list-error", error);
  }
}

async function showDetail(id, button) {
  button.disabled = true;
  setMessage("list-error");
  try {
    const task = await api(`/tasks/${id}`);
    byId("detail-title").textContent = task.title;
    byId("detail-description").textContent = task.description || "沒有描述";
    const fields = [
      ["任務 ID", task.id],
      ["狀態", statusLabels[task.status]],
      ["優先級", priorityLabels[task.priority]],
      ["建立時間", dateFormat.format(new Date(task.created_at))],
      ["完成時間", task.completed_at ? dateFormat.format(new Date(task.completed_at)) : "—"],
    ];
    byId("detail-fields").replaceChildren(...fields.flatMap(([label, value]) => {
      const term = document.createElement("dt");
      const definition = document.createElement("dd");
      term.textContent = label;
      definition.textContent = value;
      return [term, definition];
    }));
    detailDialog.showModal();
  } catch (error) {
    displayError("list-error", error);
  } finally {
    button.disabled = false;
  }
}

function moveTask(id, status, button) {
  const notice = status === "done" ? `任務 #${id} 已完成。` : `任務 #${id} 已移回未完成。`;
  return persistCardMove(id, "status", { status }, notice, button);
}

function reorderTask(id, anchorId, placement) {
  return persistCardMove(id, "position", { anchor_id: anchorId, placement }, `已儲存任務 #${id} 的順序。`);
}

async function persistCardMove(id, path, payload, notice, button) {
  if (pendingMoves.has(id)) return;
  pendingMoves.add(id);
  if (button) button.disabled = true;
  setMessage("notice");
  setMessage("list-error");
  try {
    await api(`/tasks/${id}/${path}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setMessage("notice", notice);
    await loadTasks();
  } catch (error) {
    displayError("list-error", error);
  } finally {
    pendingMoves.delete(id);
    if (button) button.disabled = false;
  }
}

function startTaskDrag(event, card, task) {
  if (activeDrag || pendingMoves.has(task.id) || !event.isPrimary || event.button !== 0) return;
  if (event.target.closest("button")) return;
  if (event.pointerType !== "mouse" && !event.target.closest(".drag-handle")) return;

  event.preventDefault();
  card.setPointerCapture(event.pointerId);
  const preview = document.createElement("div");
  preview.className = "drag-preview";
  preview.textContent = task.title;
  preview.setAttribute("aria-hidden", "true");
  document.body.append(preview);
  card.classList.add("dragging");
  activeDrag = { card, task, preview, pointerId: event.pointerId, target: null };
  trackTaskDrag(event);
  activeDrag.frame = requestAnimationFrame(scrollDuringDrag);
}

function dropTargetAt(x, y) {
  const lane = document.elementFromPoint(x, y)?.closest("[data-lane]");
  if (!lane) return null;
  if (lane.dataset.lane !== activeDrag.task.status) return { lane };

  const cards = [...lane.querySelectorAll(".task-card")].filter((card) => card !== activeDrag.card);
  const next = cards.find((card) => {
    const bounds = card.getBoundingClientRect();
    return y < bounds.top + bounds.height / 2;
  });
  const anchor = next ?? cards.at(-1);
  return anchor ? { lane, anchor, placement: next ? "before" : "after" } : null;
}

function markDropTarget(target, visible) {
  if (!target) return;
  if (target.anchor) {
    target.anchor.classList.toggle(`drop-${target.placement}`, visible);
  } else {
    target.lane.classList.toggle("drop-target", visible);
  }
}

function highlightDropTarget() {
  const target = dropTargetAt(activeDrag.x, activeDrag.y);
  const previous = activeDrag.target;
  if (target?.lane === previous?.lane && target?.anchor === previous?.anchor && target?.placement === previous?.placement) return;
  markDropTarget(previous, false);
  markDropTarget(target, true);
  activeDrag.target = target;
}

function trackTaskDrag(event) {
  if (event.pointerId !== activeDrag?.pointerId) return;
  activeDrag.x = event.clientX;
  activeDrag.y = event.clientY;
  activeDrag.preview.style.left = `${activeDrag.x}px`;
  activeDrag.preview.style.top = `${activeDrag.y}px`;
  highlightDropTarget();
}

function scrollDuringDrag() {
  const edge = 64;
  const delta = activeDrag.y < edge ? -12 : activeDrag.y > window.innerHeight - edge ? 12 : 0;
  if (delta) {
    window.scrollBy(0, delta);
    highlightDropTarget();
  }
  activeDrag.frame = requestAnimationFrame(scrollDuringDrag);
}

function clearTaskDrag() {
  if (!activeDrag) return;
  const { card, preview, target, frame, pointerId } = activeDrag;
  activeDrag = null;
  cancelAnimationFrame(frame);
  card.classList.remove("dragging");
  markDropTarget(target, false);
  preview.remove();
  if (card.hasPointerCapture(pointerId)) card.releasePointerCapture(pointerId);
}

taskBoard.addEventListener("pointermove", trackTaskDrag);
taskBoard.addEventListener("pointerup", (event) => {
  if (event.pointerId !== activeDrag?.pointerId) return;
  const id = activeDrag.task.id;
  const destination = dropTargetAt(event.clientX, event.clientY);
  clearTaskDrag();
  if (!destination) return;
  if (destination.anchor) {
    reorderTask(id, Number(destination.anchor.dataset.taskId), destination.placement);
  } else {
    moveTask(id, destination.lane.dataset.lane);
  }
});

for (const eventName of ["pointercancel", "lostpointercapture"]) {
  taskBoard.addEventListener(eventName, (event) => {
    if (event.pointerId === activeDrag?.pointerId) clearTaskDrag();
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") clearTaskDrag();
});

function openEditor(task) {
  taskToEdit = task.id;
  byId("edit-heading").textContent = `編輯任務 #${task.id}`;
  byId("edit-title").value = task.title;
  byId("edit-description").value = task.description;
  byId("edit-priority").value = task.priority;
  setMessage("edit-error");
  editDialog.showModal();
}

function saveTask(form, path, method) {
  const payload = Object.fromEntries(new FormData(form));
  payload.title = payload.title.trim();
  if (payload.title.length < 3) throw new Error("請輸入至少 3 個字元的標題。");
  return api(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function confirmDelete(task) {
  taskToDelete = task.id;
  byId("delete-name").textContent = `將刪除 #${task.id}「${task.title}」。`;
  setMessage("delete-error");
  deleteDialog.showModal();
}

statusButtons.forEach((button) => button.addEventListener("click", () => {
  statusFilter = button.dataset.status;
  statusButtons.forEach((option) => option.setAttribute("aria-pressed", String(option === button)));
  loadTasks();
}));

searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  activeQuery = queryInput.value.trim();
  loadTasks();
});

queryInput.addEventListener("input", () => {
  if (!queryInput.value && activeQuery) {
    activeQuery = "";
    loadTasks();
  }
});

createForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = createForm.querySelector("button[type='submit']");
  button.disabled = true;
  setMessage("create-error");
  setMessage("notice");
  try {
    const task = await saveTask(createForm, "/tasks", "POST");
    createForm.reset();
    setMessage("notice", `已新增任務 #${task.id}。`);
    await loadTasks();
  } catch (error) {
    displayError("create-error", error);
  } finally {
    button.disabled = false;
  }
});

byId("cancel-edit").addEventListener("click", () => editDialog.close());
editDialog.addEventListener("cancel", (event) => {
  if (editForm.querySelector("button[type='submit']").disabled) event.preventDefault();
});
editForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const id = taskToEdit;
  const buttons = [...editForm.querySelectorAll("button")];
  buttons.forEach((button) => { button.disabled = true; });
  setMessage("edit-error");
  try {
    await saveTask(editForm, `/tasks/${id}`, "PUT");
    editDialog.close();
    setMessage("notice", `已更新任務 #${id}。`);
    await loadTasks();
  } catch (error) {
    displayError("edit-error", error);
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
});

byId("cancel-delete").addEventListener("click", () => deleteDialog.close());
deleteDialog.addEventListener("cancel", (event) => {
  if (deleteForm.querySelector("button[type='submit']").disabled) event.preventDefault();
});
deleteForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const id = taskToDelete;
  const buttons = [...deleteForm.querySelectorAll("button")];
  buttons.forEach((button) => { button.disabled = true; });
  setMessage("delete-error");
  try {
    await api(`/tasks/${id}`, { method: "DELETE" });
    deleteDialog.close();
    setMessage("notice", `已刪除任務 #${id}。`);
    await loadTasks();
  } catch (error) {
    displayError("delete-error", error);
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
});

async function checkService() {
  const status = byId("service-status");
  try {
    await api("/health");
    status.textContent = "服務正常";
    status.classList.add("online");
  } catch {
    status.textContent = "服務未連線";
    status.classList.add("offline");
  }
}

checkService();
loadTasks();
