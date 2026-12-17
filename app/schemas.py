from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field, field_validator


class TaskStatus(str, Enum):
    open = "open"
    done = "done"


class TaskPriority(str, Enum):
    low = "low"
    medium = "medium"
    high = "high"


class Task(BaseModel):
    id: int
    title: str
    description: str
    status: TaskStatus
    priority: TaskPriority
    created_at: datetime
    completed_at: datetime | None = None


class TaskCreate(BaseModel):
    title: str = Field(min_length=3, max_length=80, description="標題至少須包含一個非空白字元。")
    description: str = Field(default="", max_length=200)
    priority: TaskPriority = TaskPriority.medium

    @field_validator("title")
    @classmethod
    def reject_blank_title(cls, title: str) -> str:
        if not title.strip():
            raise ValueError("標題不能全是空白。")
        return title


class TaskStatusChange(BaseModel):
    status: TaskStatus


TaskPlacement = Literal["before", "after"]


class TaskOrderChange(BaseModel):
    anchor_id: int
    placement: TaskPlacement
