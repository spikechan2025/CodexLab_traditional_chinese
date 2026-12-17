from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from .schemas import TaskPlacement, TaskStatus
from .store import load_tasks, next_task_id, remember_task_id, save_tasks, task_file_lock


class DuplicateTaskTitleError(ValueError):
    """An existing task already has the requested title."""


class TaskOrderConflictError(ValueError):
    """Tasks in different status lanes cannot be ordered relative to each other."""


def list_tasks(status: str | None = None, q: str | None = None) -> list[dict[str, Any]]:
    """Return tasks filtered by status and keyword, when supplied."""
    tasks = load_tasks()
    keyword = q.casefold() if q is not None else ""
    filtered: list[dict[str, Any]] = []

    for task in tasks:
        if status and task["status"] != status:
            continue

        if (
            keyword
            and keyword not in task["title"].casefold()
            and keyword not in task["description"].casefold()
        ):
            continue

        filtered.append(task)

    return filtered


def get_task(task_id: int) -> dict[str, Any] | None:
    """Find a single task by ID."""
    tasks = load_tasks()
    return next((task for task in tasks if task["id"] == task_id), None)


def _check_unique_title(
    tasks: list[dict[str, Any]], title: str, *, exclude_id: int | None = None
) -> None:
    normalized_title = title.strip().casefold()
    if any(
        task["id"] != exclude_id and task["title"].strip().casefold() == normalized_title
        for task in tasks
    ):
        raise DuplicateTaskTitleError(title)


def create_task(payload: dict[str, Any]) -> dict[str, Any]:
    """Create a new task and persist it."""
    with task_file_lock:
        tasks = load_tasks()
        title = payload["title"]
        _check_unique_title(tasks, title)

        task = {
            "id": next_task_id(tasks),
            "title": title,
            "description": payload["description"],
            "status": "open",
            "priority": payload["priority"],
            "created_at": datetime.now(timezone.utc).isoformat(),
            "completed_at": None,
        }
        tasks.append(task)
        remember_task_id(task["id"])
        save_tasks(tasks)
        return task


def update_task(task_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    """Update the editable fields of an existing task."""
    with task_file_lock:
        tasks = load_tasks()
        for task in tasks:
            if task["id"] == task_id:
                _check_unique_title(tasks, payload["title"], exclude_id=task_id)
                task["title"] = payload["title"]
                task["description"] = payload["description"]
                task["priority"] = payload["priority"]
                save_tasks(tasks)
                return task

    return None


def complete_task(task_id: int) -> dict[str, Any] | None:
    """Mark a task as completed and persist it."""
    return update_task_status(task_id, TaskStatus.done)


def update_task_status(task_id: int, status: TaskStatus) -> dict[str, Any] | None:
    """Move a task to the requested status and keep its completion time consistent."""
    with task_file_lock:
        tasks = load_tasks()
        for task in tasks:
            if task["id"] == task_id:
                was_completed = task.get("completed_at") is not None
                is_completed = status is TaskStatus.done
                if task["status"] == status.value and was_completed == is_completed:
                    return task
                task["status"] = status.value
                task["completed_at"] = datetime.now(timezone.utc).isoformat() if is_completed else None
                save_tasks(tasks)
                return task

    return None


def reorder_task(task_id: int, anchor_id: int, placement: TaskPlacement) -> bool:
    """Move a task before or after another task in the same status lane."""
    with task_file_lock:
        tasks = load_tasks()
        task = next((record for record in tasks if record["id"] == task_id), None)
        anchor = next((record for record in tasks if record["id"] == anchor_id), None)
        if task is None or anchor is None:
            return False
        if task["status"] != anchor["status"]:
            raise TaskOrderConflictError()
        if task_id == anchor_id:
            return True

        ordered = tasks.copy()
        ordered.remove(task)
        index = ordered.index(anchor)
        if placement == "after":
            index += 1
        ordered.insert(index, task)
        if ordered != tasks:
            save_tasks(ordered)
        return True


def delete_task(task_id: int) -> bool:
    """Delete a task by ID and persist the remaining tasks."""
    with task_file_lock:
        tasks = load_tasks()
        for index, task in enumerate(tasks):
            if task["id"] == task_id:
                remember_task_id(task_id)
                del tasks[index]
                save_tasks(tasks)
                return True

    return False
