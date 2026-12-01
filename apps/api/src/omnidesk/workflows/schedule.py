"""Schedule triggers: next occurrence and a human-readable summary."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

DAY_NAMES = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")


def next_run(schedule: dict[str, Any], after: datetime) -> datetime:
    """The first scheduled time strictly after `after` (UTC-aware)."""
    if schedule.get("mode") == "interval":
        minutes = int(schedule["every_minutes"])
        # Align to the interval grid so restarts don't drift (e.g. every 15 min -> :00, :15, :30, :45 UTC).
        epoch = datetime(2020, 1, 1, tzinfo=UTC)
        slots = int((after - epoch).total_seconds() // (minutes * 60)) + 1
        return epoch + timedelta(minutes=minutes * slots)
    tz = ZoneInfo(schedule.get("timezone") or "UTC")
    hour, minute = (int(p) for p in schedule["time"].split(":"))
    weekdays = set(schedule.get("weekdays") or range(7))
    local = after.astimezone(tz)
    for offset in range(0, 8):
        day = (local + timedelta(days=offset)).date()
        candidate = datetime(day.year, day.month, day.day, hour, minute, tzinfo=tz)
        if candidate.weekday() in weekdays and candidate.astimezone(UTC) > after:
            return candidate.astimezone(UTC)
    raise ValueError("schedule has no valid weekday")  # pragma: no cover - validation prevents this


def summary(trigger: dict[str, Any]) -> str:
    kind = trigger.get("kind")
    if kind == "webhook":
        return "When the webhook URL is called"
    if kind != "schedule" or not isinstance(trigger.get("schedule"), dict):
        return "Run manually"
    schedule = trigger["schedule"]
    if schedule.get("mode") == "interval":
        minutes = int(schedule.get("every_minutes") or 0)
        if minutes and minutes % 1440 == 0:
            days = minutes // 1440
            return "Every day" if days == 1 else f"Every {days} days"
        if minutes and minutes % 60 == 0:
            hours = minutes // 60
            return "Every hour" if hours == 1 else f"Every {hours} hours"
        return f"Every {minutes} minutes"
    days = sorted(set(schedule.get("weekdays") or []))
    if not days or len(days) == 7:
        when = "Every day"
    elif days == [0, 1, 2, 3, 4]:
        when = "Every weekday"
    elif days == [5, 6]:
        when = "Every weekend day"
    else:
        when = "Every " + ", ".join(DAY_NAMES[d] for d in days)
    return f"{when} at {schedule.get('time')} ({schedule.get('timezone') or 'UTC'})"
