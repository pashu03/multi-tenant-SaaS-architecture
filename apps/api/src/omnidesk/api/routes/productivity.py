"""AI memory, tasks, calendar and notifications (Phase 6)."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, time, timedelta
from typing import Annotated, Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import JSONResponse
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.api import schemas as s
from omnidesk.api.deps import MetaDep, ServicesDep, SessionDep, WorkspaceContext, require
from omnidesk.api.pagination import page_of, paginate
from omnidesk.api.serializers import executions_out, users_by_id
from omnidesk.assistant.llm import ProviderError
from omnidesk.assistant.service import Caller
from omnidesk.core.errors import AppError, Conflict, Forbidden, NotFound, PaymentRequired, Unprocessable
from omnidesk.core.security import utcnow
from omnidesk.models import (
    AssistantConversation,
    AssistantMessage,
    CalendarEvent,
    MemberPreferences,
    Memory,
    Notification,
    Task,
    User,
    WorkspaceMember,
)
from omnidesk.services import audit, entitlements
from omnidesk.services.notifications import merged_preferences
from omnidesk.services.productivity import looks_sensitive

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["productivity"])
Member = Annotated[WorkspaceContext, Depends(require("workspace.read"))]
MAX_MEMORIES = 200


def _caller(ctx: WorkspaceContext) -> Caller:
    return Caller(user_id=ctx.user.id, workspace_id=ctx.workspace_id, permissions=ctx.permissions, meta=None)


async def _prefs(session: AsyncSession, ctx: WorkspaceContext) -> MemberPreferences:
    prefs = await session.get(MemberPreferences, (ctx.workspace_id, ctx.user.id))
    if prefs is None:
        prefs = MemberPreferences(workspace_id=ctx.workspace_id, user_id=ctx.user.id, memory_enabled=True,
                                  notifications={})
        session.add(prefs)
        await session.flush()
    return prefs


def _ai_error(err: ProviderError) -> AppError:
    return AppError(err.message, code=err.code, status=503)


# ====================================================================== AI memory
def _memory_out(m: Memory) -> s.MemoryOut:
    return s.MemoryOut(id=m.id, kind=m.kind, content=m.content, enabled=m.enabled,  # type: ignore[arg-type]
                       source=m.source, agent_id=m.agent_id, created_at=m.created_at,  # type: ignore[arg-type]
                       updated_at=m.updated_at)


def _guard(content: str) -> None:
    if looks_sensitive(content):
        raise Unprocessable("Memories can't contain passwords, keys, tokens or card numbers.",
                            code="sensitive_content", errors=[{"loc": ["body", "content"], "msg": "sensitive"}])


async def _own_memory(session: AsyncSession, memory_id: uuid.UUID, ctx: WorkspaceContext) -> Memory:
    memory = (await session.execute(select(Memory).where(Memory.id == memory_id, Memory.user_id == ctx.user.id))
              ).scalar_one_or_none()
    if memory is None:
        raise NotFound("Memory not found.", code="memory_not_found")
    return memory


@router.get("/memories", response_model=s.MemoryListOut)
async def list_memories(ctx: Member, session: SessionDep) -> s.MemoryListOut:
    prefs = await session.get(MemberPreferences, (ctx.workspace_id, ctx.user.id))
    rows = (await session.execute(select(Memory).where(Memory.user_id == ctx.user.id)
                                  .order_by(Memory.updated_at.desc()))).scalars().all()
    return s.MemoryListOut(enabled=prefs.memory_enabled if prefs else True, items=[_memory_out(m) for m in rows])


@router.post("/memories", status_code=201, response_model=s.MemoryOut)
async def add_memory(body: s.MemoryIn, ctx: Member, session: SessionDep, meta: MetaDep) -> s.MemoryOut:
    _guard(body.content)
    count = int((await session.execute(select(func.count()).select_from(Memory).where(
        Memory.user_id == ctx.user.id))).scalar_one())
    if count >= MAX_MEMORIES:
        raise PaymentRequired(f"You can keep up to {MAX_MEMORIES} memories in a workspace.", code="plan_limit")
    memory = Memory(workspace_id=ctx.workspace_id, user_id=ctx.user.id, kind=body.kind, content=body.content,
                    agent_id=body.agent_id, source=body.source, enabled=True)
    session.add(memory)
    await session.flush()
    await audit.record(session, "memory.added", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="memory", target_id=memory.id, metadata={"kind": body.kind}, meta=meta)
    return _memory_out(memory)


@router.patch("/memories/settings", response_model=s.MemorySettingsOut)
async def memory_settings(body: s.MemorySettingsIn, ctx: Member, session: SessionDep) -> s.MemorySettingsOut:
    prefs = await _prefs(session, ctx)
    prefs.memory_enabled = body.enabled
    return s.MemorySettingsOut(enabled=prefs.memory_enabled)


@router.get("/memories/export")
async def export_memories(ctx: Member, session: SessionDep) -> Response:
    rows = (await session.execute(select(Memory).where(Memory.user_id == ctx.user.id)
                                  .order_by(Memory.created_at))).scalars().all()
    data = [_memory_out(m).model_dump(mode="json") for m in rows]
    return Response(json.dumps({"memories": data}, indent=2), media_type="application/json",
                    headers={"Content-Disposition": 'attachment; filename="omnidesk-memories.json"'})


@router.post("/memories/suggest", response_model=s.MemorySuggestOut)
async def suggest_memories(body: s.MemorySuggestIn, ctx: Member, services: ServicesDep,
                           session: SessionDep) -> s.MemorySuggestOut:
    conv = (await session.execute(select(AssistantConversation).where(
        AssistantConversation.id == body.conversation_id, AssistantConversation.user_id == ctx.user.id))
    ).scalar_one_or_none()
    if conv is None:
        raise NotFound("Conversation not found.", code="conversation_not_found")
    messages = (await session.execute(select(AssistantMessage).where(
        AssistantMessage.conversation_id == conv.id, AssistantMessage.kind.in_(("text", "assistant")))
        .order_by(AssistantMessage.seq))).scalars().all()
    lines = []
    for m in messages:
        text = "".join(b.get("text", "") for b in m.content if isinstance(b, dict) and b.get("type") == "text")
        if text.strip():
            lines.append(f"{'Person' if m.role == 'user' else 'Assistant'}: {text.strip()}")
    if not lines:
        return s.MemorySuggestOut(suggestions=[])
    try:
        items = await services.productivity.suggest_memories(session, workspace_id=ctx.workspace_id,
                                                             user_id=ctx.user.id, transcript="\n".join(lines))
    except ProviderError as err:
        raise _ai_error(err) from err
    return s.MemorySuggestOut(suggestions=[s.MemorySuggestionOut(**i) for i in items])  # type: ignore[arg-type]


@router.patch("/memories/{memory_id}", response_model=s.MemoryOut)
async def update_memory(memory_id: uuid.UUID, body: s.MemoryUpdateIn, ctx: Member, session: SessionDep,
                        ) -> s.MemoryOut:
    memory = await _own_memory(session, memory_id, ctx)
    if body.content is not None:
        _guard(body.content)
        memory.content = body.content
    if body.kind is not None:
        memory.kind = body.kind
    if body.enabled is not None:
        memory.enabled = body.enabled
    await session.flush()
    return _memory_out(memory)


@router.delete("/memories/{memory_id}", status_code=204)
async def delete_memory(memory_id: uuid.UUID, ctx: Member, session: SessionDep) -> Response:
    await session.delete(await _own_memory(session, memory_id, ctx))
    return Response(status_code=204)


@router.delete("/memories", status_code=204)
async def delete_all_memories(ctx: Member, session: SessionDep, meta: MetaDep) -> Response:
    await session.execute(delete(Memory).where(Memory.user_id == ctx.user.id))
    await audit.record(session, "memory.cleared", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       meta=meta)
    return Response(status_code=204)


# ====================================================================== tasks
def _task_visible(ctx: WorkspaceContext) -> Any:
    return or_(Task.visibility == "workspace", Task.created_by == ctx.user.id, Task.assignee_id == ctx.user.id)


async def _task_outs(session: AsyncSession, tasks: list[Task]) -> list[s.TaskOut]:
    users = await users_by_id(session, [u for t in tasks for u in (t.assignee_id, t.created_by)])
    now = utcnow()
    return [s.TaskOut(
        id=t.id, title=t.title, description=t.description, status=t.status, priority=t.priority,  # type: ignore[arg-type]
        due_at=t.due_at, remind_at=t.remind_at, assignee=users.get(t.assignee_id) if t.assignee_id else None,
        created_by=users.get(t.created_by) if t.created_by else None, visibility=t.visibility,  # type: ignore[arg-type]
        position=t.position, source=s.TaskSourceIn(type=t.source_type, url=t.source_url,  # type: ignore[arg-type]
                                                   label=t.source_label),
        overdue=bool(t.due_at and t.due_at < now and t.status != "done"), completed_at=t.completed_at,
        created_at=t.created_at, updated_at=t.updated_at) for t in tasks]


async def _get_task(session: AsyncSession, task_id: uuid.UUID, ctx: WorkspaceContext) -> Task:
    task = (await session.execute(select(Task).where(Task.id == task_id, _task_visible(ctx)))).scalar_one_or_none()
    if task is None:
        raise NotFound("Task not found.", code="task_not_found")
    return task


async def _check_assignee(session: AsyncSession, ctx: WorkspaceContext, assignee_id: uuid.UUID | None) -> None:
    if assignee_id is not None and await session.get(WorkspaceMember, (ctx.workspace_id, assignee_id)) is None:
        raise Unprocessable("The assignee isn't a member of this workspace.", code="invalid_assignee",
                            errors=[{"loc": ["body", "assignee_id"], "msg": "not a member"}])


async def _notify_assigned(services: ServicesDep, session: AsyncSession, ctx: WorkspaceContext, task: Task) -> None:
    if task.assignee_id and task.assignee_id != ctx.user.id:
        await services.notifier.notify(
            session, workspace_id=ctx.workspace_id, user_id=task.assignee_id, kind="task_assigned",
            title=f"{ctx.user.full_name} assigned you a task"[:200], body=task.title[:500],
            link=f"/w/{ctx.workspace_id}/tasks?task={task.id}", dedupe_key=f"assigned:{task.id}:{task.assignee_id}")


@router.get("/tasks", response_model=list[s.TaskOut])
async def list_tasks(ctx: Member, session: SessionDep, status: str | None = None, assignee: str | None = None,
                     q: str | None = None, due: str | None = None) -> list[s.TaskOut]:
    stmt = select(Task).where(_task_visible(ctx))
    if status:
        stmt = stmt.where(Task.status.in_([x.strip() for x in status.split(",")][:4]))
    if assignee == "me":
        stmt = stmt.where(Task.assignee_id == ctx.user.id)
    if q:
        stmt = stmt.where(or_(Task.title.ilike(f"%{q[:100]}%"), Task.description.ilike(f"%{q[:100]}%")))
    if due:
        now = utcnow()
        if due == "overdue":
            stmt = stmt.where(Task.due_at < now, Task.status != "done")
        elif due == "today":
            stmt = stmt.where(Task.due_at < now.replace(hour=23, minute=59, second=59), Task.status != "done")
        elif due == "week":
            stmt = stmt.where(Task.due_at < now + timedelta(days=7), Task.status != "done")
    tasks = list((await session.execute(stmt.order_by(Task.status, Task.position, Task.created_at))).scalars())
    return await _task_outs(session, tasks)


@router.post("/tasks", status_code=201, response_model=s.TaskOut)
async def create_task(body: s.TaskIn, ctx: Member, services: ServicesDep, session: SessionDep,
                      meta: MetaDep) -> s.TaskOut:
    await _check_assignee(session, ctx, body.assignee_id)
    top = (await session.execute(select(func.max(Task.position)).where(Task.status == body.status))).scalar_one()
    source = body.source or s.TaskSourceIn()
    task = Task(workspace_id=ctx.workspace_id, created_by=ctx.user.id, assignee_id=body.assignee_id,
                title=body.title, description=body.description, status=body.status, priority=body.priority,
                due_at=body.due_at, remind_at=body.remind_at, visibility=body.visibility,
                position=(top or 0) + 1024, source_type=source.type, source_url=source.url,
                source_label=source.label, completed_at=utcnow() if body.status == "done" else None)
    session.add(task)
    await session.flush()
    await _notify_assigned(services, session, ctx, task)
    await audit.record(session, "task.created", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="task", target_id=task.id, meta=meta)
    return (await _task_outs(session, [task]))[0]


@router.post("/tasks/suggest", response_model=s.TaskSuggestOut)
async def suggest_tasks(body: s.TaskSuggestIn, ctx: Member, services: ServicesDep,
                        session: SessionDep) -> s.TaskSuggestOut:
    user = await session.get(User, ctx.user.id)
    tz = ZoneInfo(user.timezone if user and user.timezone else "UTC")
    try:
        items = await services.productivity.suggest_tasks(session, workspace_id=ctx.workspace_id,
                                                          user_id=ctx.user.id, text=body.text,
                                                          today=datetime.now(tz).strftime("%A %d %B %Y"))
    except ProviderError as err:
        raise _ai_error(err) from err
    return s.TaskSuggestOut(suggestions=[s.TaskSuggestionOut(**i) for i in items])


@router.post("/tasks/reorder", response_model=list[s.TaskOut])
async def reorder_tasks(body: s.TaskReorderIn, ctx: Member, session: SessionDep) -> list[s.TaskOut]:
    tasks = {t.id: t for t in (await session.execute(select(Task).where(
        Task.id.in_([m.id for m in body.moves]), _task_visible(ctx)))).scalars()}
    for move in body.moves:
        task = tasks.get(move.id)
        if task is None:
            raise NotFound("Task not found.", code="task_not_found")
        if task.status != move.status:
            task.completed_at = utcnow() if move.status == "done" else None
        task.status, task.position = move.status, move.position
    await session.flush()
    return await _task_outs(session, list(tasks.values()))


@router.patch("/tasks/{task_id}", response_model=s.TaskOut)
async def update_task(task_id: uuid.UUID, body: s.TaskUpdateIn, ctx: Member, services: ServicesDep,
                      session: SessionDep) -> s.TaskOut:
    task = await _get_task(session, task_id, ctx)
    changes = body.model_dump(exclude_unset=True)
    if "assignee_id" in changes:
        await _check_assignee(session, ctx, body.assignee_id)
    previous_assignee = task.assignee_id
    for key, value in changes.items():
        if key in ("title", "status", "priority", "visibility", "description") and value is None:
            continue
        setattr(task, key, value)
    if "status" in changes and body.status:
        task.completed_at = utcnow() if body.status == "done" else None
    if "remind_at" in changes:
        task.reminded_at = None  # a new reminder time fires again
    await session.flush()
    if task.assignee_id != previous_assignee:
        await _notify_assigned(services, session, ctx, task)
    return (await _task_outs(session, [task]))[0]


@router.delete("/tasks/{task_id}", status_code=204)
async def delete_task(task_id: uuid.UUID, ctx: Member, session: SessionDep, meta: MetaDep) -> Response:
    task = await _get_task(session, task_id, ctx)
    if ctx.user.id not in (task.created_by, task.assignee_id) and ctx.role not in ("owner", "admin"):
        raise Forbidden("Only the creator, the assignee or an admin can delete this task.", code="forbidden")
    await audit.record(session, "task.deleted", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="task", target_id=task.id, meta=meta)
    await session.delete(task)
    return Response(status_code=204)


# ====================================================================== calendar
def _local_out(e: CalendarEvent, me: uuid.UUID) -> s.CalendarEventOut:
    return s.CalendarEventOut(id=str(e.id), source="omnidesk", title=e.title, description=e.description,
                              location=e.location, start=e.start_at, end=e.end_at, all_day=e.all_day,
                              visibility=e.visibility, url=None, editable=e.owner_id == me,  # type: ignore[arg-type]
                              conflicts_with=[])


def _parse_google_time(value: str | None) -> tuple[datetime, bool] | None:
    if not value:
        return None
    try:
        if len(value) == 10:  # all-day: a date
            return datetime.fromisoformat(value).replace(tzinfo=UTC), True
        return datetime.fromisoformat(value.replace("Z", "+00:00")), False
    except ValueError:
        return None


async def _google_events(services: ServicesDep, session: AsyncSession, ctx: WorkspaceContext, start: datetime,
                         end: datetime) -> tuple[list[s.CalendarEventOut], s.CalendarSourceOut]:
    box = {e.key: e for e in (await services.assistant.toolbox(session, _caller(ctx))).values()}
    entry = box.get("app:google_calendar/list_events")
    if entry is None:
        return [], s.CalendarSourceOut(source="google", status="not_connected")
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    try:
        execution = await services.mcp.request_execution(
            session, tool=entry.tool, connection=entry.connection, server=entry.server, user_id=ctx.user.id,
            source="search", entitlements=ent, source_name=entry.source_name,
            arguments={"time_min": start.isoformat(), "time_max": end.isoformat(), "max_results": 50})
    except AppError as err:
        return [], s.CalendarSourceOut(source="google", status="error", error=err.detail)
    if execution.status == "pending_approval":
        execution.status, execution.error_code = "rejected", "lookup_requires_approval"
        return [], s.CalendarSourceOut(source="google", status="error",
                                       error="Reading your Google Calendar requires approval, so it was skipped.")
    await services.mcp.run(session, execution, entry.tool, server=entry.server, connection=entry.connection)
    if execution.status != "succeeded":
        return [], s.CalendarSourceOut(source="google", status="error", error=execution.error_message)
    events = []
    for item in ((execution.result or {}).get("structured_content") or {}).get("events") or []:
        st, en = _parse_google_time(item.get("start")), _parse_google_time(item.get("end"))
        if st is None or en is None or item.get("status") == "cancelled":
            continue
        events.append(s.CalendarEventOut(
            id=f"google:{item.get('id')}", source="google", title=item.get("summary") or "(busy)",
            description="", location=item.get("location") or "", start=st[0], end=en[0], all_day=st[1],
            visibility="private", url=item.get("url"), editable=False, conflicts_with=[]))
    return events, s.CalendarSourceOut(source="google", status="ok")


def _mark_conflicts(events: list[s.CalendarEventOut]) -> None:
    timed = [e for e in events if not e.all_day]
    for i, a in enumerate(timed):
        for b in timed[i + 1:]:
            if a.start < b.end and b.start < a.end:
                a.conflicts_with.append(b.id)
                b.conflicts_with.append(a.id)


async def _collect(services: ServicesDep, session: AsyncSession, ctx: WorkspaceContext, start: datetime,
                   end: datetime, sources: set[str]) -> s.CalendarEventsOut:
    events: list[s.CalendarEventOut] = []
    statuses: list[s.CalendarSourceOut] = []
    if "omnidesk" in sources:
        rows = (await session.execute(select(CalendarEvent).where(
            or_(CalendarEvent.visibility == "workspace", CalendarEvent.owner_id == ctx.user.id),
            CalendarEvent.start_at < end, CalendarEvent.end_at > start).order_by(CalendarEvent.start_at))
        ).scalars().all()
        events += [_local_out(e, ctx.user.id) for e in rows]
    if "google" in sources:
        google, status = await _google_events(services, session, ctx, start, end)
        events += google
        statuses.append(status)
    events.sort(key=lambda e: e.start)
    _mark_conflicts(events)
    return s.CalendarEventsOut(events=events, sources=statuses)


@router.get("/calendar/events", response_model=s.CalendarEventsOut)
async def calendar_events(ctx: Member, services: ServicesDep, session: SessionDep, start: datetime, end: datetime,
                          sources: str = "omnidesk,google") -> s.CalendarEventsOut:
    start, end = _aware(start), _aware(end)
    if end <= start or end - start > timedelta(days=62):
        raise Unprocessable("Choose a range of at most 62 days.", code="invalid_range")
    return await _collect(services, session, ctx, start, end, {x.strip() for x in sources.split(",")})


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _all_day_range(start: datetime, end: datetime) -> tuple[datetime, datetime]:
    """All-day events are stored like Google's: midnight UTC of the date, end date exclusive."""
    first = datetime.combine(start.date(), time.min, tzinfo=UTC)
    last = datetime.combine(end.date(), time.min, tzinfo=UTC)
    return first, max(last, first + timedelta(days=1))


@router.post("/calendar/events", status_code=201, response_model=s.CalendarEventEnvelope,
             responses={202: {"description": "Google event awaiting approval"}})
async def create_event(body: s.CalendarEventIn, ctx: Member, services: ServicesDep, session: SessionDep,
                       meta: MetaDep) -> Any:
    start, end = _aware(body.start), _aware(body.end)
    if end < start:
        raise Unprocessable("The event must end after it starts.", code="invalid_range")
    if body.all_day:
        start, end = _all_day_range(start, end)
    if body.target == "google":
        box = {e.key: e for e in (await services.assistant.toolbox(session, _caller(ctx))).values()}
        entry = box.get("app:google_calendar/create_event")
        if entry is None:
            raise Conflict("Connect Google Calendar first.", code="not_connected")
        ent = await entitlements.for_workspace(session, ctx.workspace_id)
        args: dict[str, Any] = {"summary": body.title, "start": start.isoformat(), "end": end.isoformat()}
        if body.description:
            args["description"] = body.description
        if body.location:
            args["location"] = body.location
        execution = await services.mcp.request_execution(
            session, tool=entry.tool, connection=entry.connection, server=entry.server, arguments=args,
            user_id=ctx.user.id, source="manual", entitlements=ent, source_name=entry.source_name)
        if execution.status != "pending_approval":
            await services.mcp.run(session, execution, entry.tool, server=entry.server, connection=entry.connection)
        await session.flush()
        out = (await executions_out(session, [execution]))[0]
        return JSONResponse({"execution": out.model_dump(mode="json")}, status_code=202)
    event = CalendarEvent(workspace_id=ctx.workspace_id, owner_id=ctx.user.id, title=body.title,
                          description=body.description, location=body.location, start_at=start, end_at=end,
                          all_day=body.all_day, visibility=body.visibility)
    session.add(event)
    await session.flush()
    await audit.record(session, "calendar.event_created", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="calendar_event", target_id=event.id, meta=meta)
    return s.CalendarEventEnvelope(event=_local_out(event, ctx.user.id))


async def _own_event(session: AsyncSession, event_id: uuid.UUID, ctx: WorkspaceContext) -> CalendarEvent:
    event = (await session.execute(select(CalendarEvent).where(
        CalendarEvent.id == event_id, CalendarEvent.owner_id == ctx.user.id))).scalar_one_or_none()
    if event is None:
        raise NotFound("Event not found.", code="event_not_found")
    return event


@router.patch("/calendar/events/{event_id}", response_model=s.CalendarEventEnvelope)
async def update_event(event_id: uuid.UUID, body: s.CalendarEventUpdateIn, ctx: Member,
                       session: SessionDep) -> s.CalendarEventEnvelope:
    event = await _own_event(session, event_id, ctx)
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    mapping = {"start": "start_at", "end": "end_at"}
    for key, value in changes.items():
        setattr(event, mapping.get(key, key), _aware(value) if key in mapping else value)
    if event.end_at < event.start_at:
        raise Unprocessable("The event must end after it starts.", code="invalid_range")
    if event.all_day:
        event.start_at, event.end_at = _all_day_range(event.start_at, event.end_at)
    if event.end_at < event.start_at:
        raise Unprocessable("The event must end after it starts.", code="invalid_range")
    await session.flush()
    return s.CalendarEventEnvelope(event=_local_out(event, ctx.user.id))


@router.delete("/calendar/events/{event_id}", status_code=204)
async def delete_event(event_id: uuid.UUID, ctx: Member, session: SessionDep) -> Response:
    await session.delete(await _own_event(session, event_id, ctx))
    return Response(status_code=204)


@router.post("/calendar/availability", response_model=s.AvailabilityOut)
async def availability(body: s.AvailabilityIn, ctx: Member, services: ServicesDep,
                       session: SessionDep) -> s.AvailabilityOut:
    if body.end_date < body.start_date or (body.end_date - body.start_date).days > 31:
        raise Unprocessable("Choose a range of at most 31 days.", code="invalid_range")
    user = await session.get(User, ctx.user.id)
    tz = ZoneInfo(user.timezone if user and user.timezone else "UTC")
    work_start, work_end = (time.fromisoformat(body.working_hours.start), time.fromisoformat(body.working_hours.end))
    range_start = datetime.combine(body.start_date, time.min, tz).astimezone(UTC)
    range_end = datetime.combine(body.end_date + timedelta(days=1), time.min, tz).astimezone(UTC)
    busy = [(e.start, e.end) for e in (await _collect(services, session, ctx, range_start, range_end,
                                                       set(body.sources))).events if not e.all_day]
    busy.sort()
    duration = timedelta(minutes=body.duration_minutes)
    now = utcnow()
    slots: list[s.SlotOut] = []
    day = body.start_date
    while day <= body.end_date and len(slots) < 20:
        if day.weekday() in set(body.weekdays):
            cursor = datetime.combine(day, work_start, tz).astimezone(UTC)
            window_end = datetime.combine(day, work_end, tz).astimezone(UTC)
            if cursor < now:  # never propose a time in the past; round up to the next half hour
                cursor = now.replace(second=0, microsecond=0) + timedelta(minutes=(30 - now.minute % 30) % 30 or 30)
            while cursor + duration <= window_end and len(slots) < 20:
                clash = next((b for b in busy if b[0] < cursor + duration and cursor < b[1]), None)
                if clash is None:
                    slots.append(s.SlotOut(start=cursor, end=cursor + duration))
                    cursor += duration
                else:
                    cursor = clash[1]
                    if cursor.minute % 15:
                        cursor += timedelta(minutes=15 - cursor.minute % 15)
                    cursor = cursor.replace(second=0, microsecond=0)
        day += timedelta(days=1)
    return s.AvailabilityOut(slots=slots, timezone=str(tz))


# ====================================================================== notifications
def _notification_out(n: Notification) -> s.NotificationOut:
    return s.NotificationOut(id=n.id, kind=n.kind, title=n.title, body=n.body, link=n.link,  # type: ignore[arg-type]
                             read=n.read_at is not None, created_at=n.created_at)


@router.get("/notifications", response_model=s.Page[s.NotificationOut])
async def list_notifications(ctx: Member, session: SessionDep, unread: bool = False,
                             limit: Annotated[int, Query(ge=1, le=100)] = 25,
                             cursor: str | None = None) -> s.Page[s.NotificationOut]:
    stmt = select(Notification).where(Notification.user_id == ctx.user.id)
    if unread:
        stmt = stmt.where(Notification.read_at.is_(None))
    rows = (await session.execute(paginate(stmt, Notification, cursor, limit))).scalars().all()
    items, next_cursor = page_of(list(rows), limit)
    return s.Page[s.NotificationOut](items=[_notification_out(n) for n in items], next_cursor=next_cursor)


@router.get("/notifications/count", response_model=s.NotificationCountOut)
async def count_notifications(ctx: Member, session: SessionDep) -> s.NotificationCountOut:
    unread = (await session.execute(select(func.count()).select_from(Notification).where(
        Notification.user_id == ctx.user.id, Notification.read_at.is_(None)))).scalar_one()
    return s.NotificationCountOut(unread=int(unread))


@router.post("/notifications/read-all", status_code=204)
async def read_all(ctx: Member, session: SessionDep) -> Response:
    await session.execute(update(Notification).where(Notification.user_id == ctx.user.id,
                                                     Notification.read_at.is_(None)).values(read_at=utcnow()))
    return Response(status_code=204)


@router.get("/notifications/preferences", response_model=dict[str, s.ChannelPrefs])
async def get_preferences(ctx: Member, session: SessionDep) -> dict[str, s.ChannelPrefs]:
    prefs = await session.get(MemberPreferences, (ctx.workspace_id, ctx.user.id))
    return {k: s.ChannelPrefs(**v) for k, v in merged_preferences(prefs.notifications if prefs else None).items()}


@router.patch("/notifications/preferences", response_model=dict[str, s.ChannelPrefs])
async def update_preferences(body: dict[str, dict[str, bool]], ctx: Member,
                             session: SessionDep) -> dict[str, s.ChannelPrefs]:
    prefs = await _prefs(session, ctx)
    current = merged_preferences(prefs.notifications)
    for kind, channels in body.items():
        if kind not in current:
            raise Unprocessable(f"Unknown notification type {kind!r}.", code="validation_error")
        current[kind].update({k: bool(v) for k, v in channels.items() if k in ("in_app", "email")})
    prefs.notifications = current
    await session.flush()
    return {k: s.ChannelPrefs(**v) for k, v in current.items()}


async def _own_notification(session: AsyncSession, notification_id: uuid.UUID, ctx: WorkspaceContext,
                            ) -> Notification:
    n = (await session.execute(select(Notification).where(
        Notification.id == notification_id, Notification.user_id == ctx.user.id))).scalar_one_or_none()
    if n is None:
        raise NotFound("Notification not found.", code="notification_not_found")
    return n


@router.post("/notifications/{notification_id}/read", status_code=204)
async def read_notification(notification_id: uuid.UUID, ctx: Member, session: SessionDep) -> Response:
    n = await _own_notification(session, notification_id, ctx)
    n.read_at = n.read_at or utcnow()
    return Response(status_code=204)


@router.delete("/notifications/{notification_id}", status_code=204)
async def delete_notification(notification_id: uuid.UUID, ctx: Member, session: SessionDep) -> Response:
    await session.delete(await _own_notification(session, notification_id, ctx))
    return Response(status_code=204)
