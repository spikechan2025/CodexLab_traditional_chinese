from __future__ import annotations

from pathlib import Path
from typing import Annotated

from fastapi import Body, FastAPI, HTTPException, Query, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .schemas import Task, TaskCreate, TaskOrderChange, TaskStatus, TaskStatusChange
from .service import (
    DuplicateTaskTitleError,
    TaskOrderConflictError,
    complete_task,
    create_task,
    delete_task,
    get_task,
    list_tasks,
    reorder_task,
    update_task,
    update_task_status,
)


app = FastAPI(
    title="Codex Task Tracker API",
    description="Codex 工作坊使用的任務管理 API，提供任務查詢、新增、編輯、完成與刪除操作。",
    version="0.1.0",
)

STATIC_DIR = Path(__file__).resolve().parent / "static"
app.mount("/task-board-assets", StaticFiles(directory=STATIC_DIR), name="task_board_assets")


@app.get("/", include_in_schema=False)
def task_board() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get(
    "/health",
    summary="健康檢查",
    description='確認 API 是否可連線。服務正常回應時會回傳 `{"status": "ok"}`。',
)
def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.get(
    "/tasks",
    response_model=list[Task],
    summary="列出任務",
    description=(
        "列出任務，可用 `status` 篩選未完成或已完成的任務。"
        "可用 `q` 搜尋標題或描述，也可以同時指定狀態。"
    ),
)
def read_tasks(
    status: TaskStatus | None = Query(
        default=None,
        description="任務狀態。open 表示未完成，done 表示已完成。",
    ),
    q: str | None = Query(
        default=None,
        min_length=1,
        description="搜尋任務標題或描述中的文字，不區分大小寫，至少輸入 1 個字元。",
    ),
) -> list[Task]:
    return list_tasks(status=status, q=q)


@app.get(
    "/tasks/{task_id}",
    response_model=Task,
    summary="查詢單筆任務",
    description="依任務 ID 回傳一筆任務的詳細資料。找不到該 ID 時回傳 HTTP 404。",
)
def read_task(task_id: int) -> Task:
    task = get_task(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@app.post(
    "/tasks",
    response_model=Task,
    status_code=201,
    summary="新增任務",
    description=(
        "標題必填，長度為 3 到 80 個字元。描述選填，最多 200 個字元。"
        "優先級可填 `low`、`medium` 或 `high`，省略時預設為 `medium`。"
        "標題比對忽略大小寫及前後空白，與現有任務重複時回傳 HTTP 409。"
        "新任務的狀態為 `open`，成功時回傳 HTTP 201 與任務資料。"
    ),
    responses={409: {"description": "已有相同標題的任務。"}},
)
def add_task(
    payload: Annotated[
        TaskCreate,
        Body(
            openapi_examples={
                "new_task": {
                    "summary": "新增任務範例",
                    "value": {
                        "title": "整理會議記錄",
                        "description": "彙整會議決議與待辦事項。",
                        "priority": "medium",
                    },
                },
            },
        ),
    ],
) -> Task:
    try:
        return create_task(payload.model_dump())
    except DuplicateTaskTitleError as exc:
        raise HTTPException(status_code=409, detail="已有相同標題的任務。") from exc


@app.put(
    "/tasks/{task_id}",
    response_model=Task,
    summary="編輯任務",
    description=(
        "更新指定任務的標題、描述與優先級，並回傳更新後的任務資料。"
        "與其他任務的標題比對時，忽略大小寫及前後空白。"
    ),
    responses={
        404: {"description": "找不到指定 ID 的任務。"},
        409: {"description": "已有其他任務使用相同標題。"},
    },
)
def edit_existing_task(task_id: int, payload: TaskCreate) -> Task:
    try:
        task = update_task(task_id, payload.model_dump())
    except DuplicateTaskTitleError as exc:
        raise HTTPException(status_code=409, detail="已有其他任務使用相同標題。") from exc
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@app.post(
    "/tasks/{task_id}/complete",
    response_model=Task,
    summary="標記任務為完成",
    description=(
        "依任務 ID 儲存完成狀態和完成時間，並回傳更新後的任務資料。"
        "已完成且有完成時間的任務會保留原本的完成時間。"
        "找不到該 ID 時回傳 HTTP 404。"
    ),
)
def complete_existing_task(task_id: int) -> Task:
    task = complete_task(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@app.patch(
    "/tasks/{task_id}/status",
    response_model=Task,
    summary="更新任務狀態",
    description=(
        "將任務移到未完成（open）或已完成（done）。"
        "移回未完成時清除完成時間，重複標記已完成時保留原有時間。"
    ),
    responses={404: {"description": "找不到指定 ID 的任務。"}},
)
def set_task_status(task_id: int, payload: TaskStatusChange) -> Task:
    task = update_task_status(task_id, payload.status)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@app.patch(
    "/tasks/{task_id}/position",
    status_code=204,
    response_class=Response,
    summary="調整同欄任務順序",
    description="將任務移到同欄指定任務的前方（before）或後方（after）。",
    responses={
        404: {"description": "找不到要移動的任務或作為定位的任務。"},
        409: {"description": "兩筆任務的狀態不同。"},
    },
)
def set_task_position(task_id: int, payload: TaskOrderChange) -> None:
    try:
        reordered = reorder_task(task_id, payload.anchor_id, payload.placement)
    except TaskOrderConflictError as exc:
        raise HTTPException(status_code=409, detail="只能在同一欄內調整任務順序。") from exc
    if not reordered:
        raise HTTPException(status_code=404, detail="Task not found")


@app.delete(
    "/tasks/{task_id}",
    status_code=204,
    response_class=Response,
    summary="依 ID 刪除任務",
    description="將指定 ID 的任務從資料檔移除。成功時回傳 HTTP 204。",
    responses={404: {"description": "找不到指定 ID 的任務。"}},
)
def delete_existing_task(task_id: int) -> None:
    if not delete_task(task_id):
        raise HTTPException(status_code=404, detail="Task not found")
