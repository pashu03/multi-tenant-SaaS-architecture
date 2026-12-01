"""Built-in workflow templates (start points; every template is created disabled)."""

from __future__ import annotations

from typing import Any


def _node(nid: str, ntype: str, y: int, label: str, config: dict[str, Any], x: int = 0,
          retry: dict[str, int] | None = None) -> dict[str, Any]:
    node: dict[str, Any] = {"id": nid, "type": ntype, "position": {"x": x, "y": y}, "label": label, "config": config}
    if retry:
        node["retry"] = retry
    return node


def _edge(source: str, target: str, handle: str | None = None) -> dict[str, Any]:
    return {"id": f"{source}-{target}", "source": source, "target": target, "source_handle": handle}


TEMPLATES: list[dict[str, Any]] = [
    {
        "key": "pr_digest",
        "name": "Daily pull request digest",
        "description": "Every weekday morning, summarise a repository's open pull requests and email you the digest.",
        "apps": ["GitHub"],
        "graph": {
            "nodes": [
                _node("trigger", "trigger", 0, "Weekdays at 09:00", {
                    "kind": "schedule",
                    "schedule": {"mode": "daily", "time": "09:00", "weekdays": [0, 1, 2, 3, 4], "timezone": "UTC"}}),
                _node("pull_requests", "tool", 150, "Open pull requests", {
                    "tool_key": "app:github/list_pull_requests",
                    "arguments": {"repo": "owner/repository", "state": "open"}}, retry={"max_attempts": 3,
                                                                                      "backoff_seconds": 30}),
                _node("summary", "ai", 300, "Summarise", {
                    "prompt": "Summarise these open pull requests for a morning stand-up. Group them by author, "
                              "flag anything stale or blocked, keep it under 150 words.\n\n"
                              "{{steps.pull_requests.data.pull_requests}}",
                    "output": "text"}),
                _node("email_me", "notify", 450, "Email me", {
                    "subject": "Open pull requests digest", "body": "{{steps.summary.text}}"}),
            ],
            "edges": [_edge("trigger", "pull_requests"), _edge("pull_requests", "summary"),
                      _edge("summary", "email_me")],
        },
    },
    {
        "key": "weekly_dev_report",
        "name": "Weekly development report to your manager",
        "description": "Every Friday afternoon, write a report from the week's closed pull requests, ask you to "
                       "approve it, then send it from your Gmail.",
        "apps": ["GitHub", "Gmail"],
        "graph": {
            "nodes": [
                _node("trigger", "trigger", 0, "Fridays at 17:00", {
                    "kind": "schedule",
                    "schedule": {"mode": "daily", "time": "17:00", "weekdays": [4], "timezone": "UTC"}}),
                _node("closed_prs", "tool", 150, "Closed pull requests", {
                    "tool_key": "app:github/list_pull_requests",
                    "arguments": {"repo": "owner/repository", "state": "closed", "per_page": 30}}),
                _node("report", "ai", 300, "Write the report", {
                    "prompt": "Write a short weekly development report (Markdown is fine) from these pull "
                              "requests: what shipped, what's in review, risks. Address it to my manager.\n\n"
                              "{{steps.closed_prs.data.pull_requests}}",
                    "output": "text"}),
                _node("review", "approval", 450, "Review before sending", {
                    "message": "Send this report to your manager?\n\n{{steps.report.text}}"}),
                _node("send", "tool", 600, "Send with Gmail", {
                    "tool_key": "app:gmail/send_email",
                    "arguments": {"to": "manager@example.com", "subject": "Weekly development report",
                                  "body": "{{steps.report.text}}"}}),
                _node("done", "output", 750, "Result", {"value": "{{steps.send.data}}"}),
            ],
            "edges": [_edge("trigger", "closed_prs"), _edge("closed_prs", "report"), _edge("report", "review"),
                      _edge("review", "send"), _edge("send", "done")],
        },
    },
    {
        "key": "meeting_triage",
        "name": "Meeting request triage",
        "description": "Send incoming messages to a webhook; AI detects meeting requests and, after your approval, "
                       "adds the meeting to Google Calendar.",
        "apps": ["Google Calendar"],
        "graph": {
            "nodes": [
                _node("trigger", "trigger", 0, "Incoming message (webhook)", {"kind": "webhook"}),
                _node("intent", "ai", 150, "Detect meeting request", {
                    "prompt": "Decide whether this message asks for a meeting. Reply as JSON: "
                              "{\"is_meeting\": true|false, \"title\": \"…\", \"start\": \"ISO 8601 date-time\", "
                              "\"end\": \"ISO 8601 date-time\", \"summary\": \"one sentence\"}. Today is {{now}}.\n\n"
                              "Message:\n{{trigger.body}}",
                    "output": "json"}, retry={"max_attempts": 2, "backoff_seconds": 10}),
                _node("is_meeting", "condition", 300, "Is it a meeting request?", {
                    "left": "{{steps.intent.json.is_meeting}}", "operator": "is_true", "right": ""}),
                _node("confirm", "approval", 450, "Confirm the meeting", {
                    "message": "Add \"{{steps.intent.json.title}}\" from {{steps.intent.json.start}} to "
                               "{{steps.intent.json.end}}?"}, x=-200),
                _node("create_event", "tool", 600, "Create calendar event", {
                    "tool_key": "app:google_calendar/create_event",
                    "arguments": {"summary": "{{steps.intent.json.title}}", "start": "{{steps.intent.json.start}}",
                                  "end": "{{steps.intent.json.end}}",
                                  "description": "{{steps.intent.json.summary}}"}}, x=-200),
                _node("not_meeting", "output", 450, "Not a meeting", {"value": "{{steps.intent.json.summary}}"},
                      x=200),
            ],
            "edges": [_edge("trigger", "intent"), _edge("intent", "is_meeting"),
                      _edge("is_meeting", "confirm", "true"), _edge("is_meeting", "not_meeting", "false"),
                      _edge("confirm", "create_event")],
        },
    },
    {
        "key": "api_business_report",
        "name": "Daily business report from an API",
        "description": "Each morning, fetch figures from your own API, have AI analyse them and email you the report.",
        "apps": [],
        "graph": {
            "nodes": [
                _node("trigger", "trigger", 0, "Every day at 08:00", {
                    "kind": "schedule", "schedule": {"mode": "daily", "time": "08:00", "weekdays": [],
                                                     "timezone": "UTC"}}),
                _node("fetch", "http", 150, "Fetch metrics", {
                    "method": "GET", "url": "https://api.example.com/metrics/daily", "headers": {},
                    "timeout_seconds": 20, "fail_on_error": True}, retry={"max_attempts": 3, "backoff_seconds": 60}),
                _node("analyse", "ai", 300, "Analyse", {
                    "prompt": "Write a brief business report from these figures: key changes versus the previous "
                              "period, anything unusual, and one suggested action.\n\n{{steps.fetch.body}}",
                    "output": "text"}),
                _node("email_me", "notify", 450, "Email me", {"subject": "Daily business report",
                                                              "body": "{{steps.analyse.text}}"}),
            ],
            "edges": [_edge("trigger", "fetch"), _edge("fetch", "analyse"), _edge("analyse", "email_me")],
        },
    },
    {
        "key": "critical_alerts",
        "name": "Critical alert summary",
        "description": "When a monitoring system posts to the webhook, keep only critical events, summarise them "
                       "with AI and email you.",
        "apps": [],
        "graph": {
            "nodes": [
                _node("trigger", "trigger", 0, "Alert received (webhook)", {"kind": "webhook"}),
                _node("only_critical", "filter", 150, "Only critical", {
                    "left": "{{trigger.body.severity}}", "operator": "equals", "right": "critical"}),
                _node("summary", "ai", 300, "Summarise the alert", {
                    "prompt": "Explain this alert in two sentences for an on-call engineer and suggest the first "
                              "thing to check.\n\n{{trigger.body}}", "output": "text"}),
                _node("email_me", "notify", 450, "Email me", {
                    "subject": "Critical alert: {{trigger.body.title}}", "body": "{{steps.summary.text}}"}),
            ],
            "edges": [_edge("trigger", "only_critical"), _edge("only_critical", "summary"),
                      _edge("summary", "email_me")],
        },
    },
]


def get_template(key: str) -> dict[str, Any] | None:
    return next((t for t in TEMPLATES if t["key"] == key), None)
