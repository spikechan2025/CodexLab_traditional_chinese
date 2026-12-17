import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import RLock
from typing import Any


DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "tasks.json"
task_file_lock = RLock()


def load_tasks() -> list[dict[str, Any]]:
    """Read all task records from the local JSON data file."""
    with task_file_lock:
        if not DATA_FILE.exists():
            return []

        with DATA_FILE.open("r", encoding="utf-8") as handle:
            return json.load(handle)


def save_tasks(tasks: list[dict[str, Any]]) -> None:
    """Replace the data file after the new JSON has been written."""
    with task_file_lock:
        _replace_json(DATA_FILE, tasks)


def next_task_id(tasks: list[dict[str, Any]]) -> int:
    """Allocate above both the existing IDs and the recorded high-water mark."""
    highest_existing_id = max((task["id"] for task in tasks), default=0)
    return max(highest_existing_id, _read_last_task_id(_last_task_id_file())) + 1


def remember_task_id(task_id: int) -> None:
    """Record an ID before writing a change that issues or removes it."""
    with task_file_lock:
        path = _last_task_id_file()
        if task_id > _read_last_task_id(path):
            _replace_json(path, task_id)


def _last_task_id_file() -> Path:
    return DATA_FILE.with_suffix(".last-id")


def _read_last_task_id(path: Path) -> int:
    try:
        return int(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return 0


def _replace_json(path: Path, value: list[dict[str, Any]] | int) -> None:
    handle = NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=path.parent, delete=False
    )
    temporary_file = Path(handle.name)
    try:
        with handle:
            json.dump(value, handle, indent=2)
        temporary_file.replace(path)
    finally:
        temporary_file.unlink(missing_ok=True)
