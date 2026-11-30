"""Google connectors: Gmail, Google Calendar, Google Drive and Google Sheets.

All four use the same Google OAuth client, but each is connected separately and asks only for its
own scopes, so a person can, for example, connect Calendar without granting access to their email.
"""

from __future__ import annotations

import asyncio
import base64
import re
from datetime import UTC, datetime
from email.message import EmailMessage
from email.utils import getaddresses
from html import unescape
from typing import Any
from urllib.parse import quote

from omnidesk.integrations.base import (
    AccountIdentity,
    CallContext,
    Connector,
    ConnectorDefinition,
    ConnectorTool,
    OAuthProviderKey,
    integer,
    obj,
    register,
    string,
)
from omnidesk.integrations.http import ApiClient, ConnectorError

IDENTITY_SCOPES = ("openid", "email", "profile")
USERINFO = "https://openidconnect.googleapis.com/v1/userinfo"
GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me"
CALENDAR = "https://www.googleapis.com/calendar/v3"
DRIVE = "https://www.googleapis.com/drive/v3"
SHEETS = "https://sheets.googleapis.com/v4/spreadsheets"
MAX_TEXT = 20_000
EMAIL_RE = re.compile(r"^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$")


class _GoogleBase:
    oauth_provider: OAuthProviderKey | None = "google"
    scopes: tuple[str, ...] = IDENTITY_SCOPES

    def client_headers(self) -> dict[str, str]:
        return {}

    async def identify(self, api: ApiClient) -> AccountIdentity:
        info = await api.get_json(USERINFO)
        if not info.get("sub"):
            raise ConnectorError("identity_failed", "Google did not return the account identity.")
        return AccountIdentity(str(info["sub"]), str(info.get("email") or info.get("name") or info["sub"]))


def _no_newlines(value: str, field: str) -> str:
    if "\r" in value or "\n" in value:
        raise ConnectorError("invalid_arguments", f"{field} must be a single line.")
    return value


def _recipients(value: Any, field: str) -> list[str]:
    raw = value if isinstance(value, list) else [value] if value else []
    out: list[str] = []
    for item in raw:
        for _name, address in getaddresses([_no_newlines(str(item), field)]):
            if not EMAIL_RE.match(address):
                raise ConnectorError("invalid_arguments", f"{field}: {address or item!r} is not an email address.")
            out.append(address)
    return out


def _b64url_decode(data: str) -> str:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)).decode("utf-8", errors="replace")


def _html_to_text(html: str) -> str:
    html = re.sub(r"(?is)<(script|style).*?</\1>", "", html)
    html = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</li>", "\n", html)
    return unescape(re.sub(r"<[^>]+>", "", html)).strip()


def _walk_parts(part: dict[str, Any]) -> list[dict[str, Any]]:
    parts = [part]
    for child in part.get("parts") or []:
        parts.extend(_walk_parts(child))
    return parts


def _headers(payload: dict[str, Any]) -> dict[str, str]:
    return {h.get("name", "").lower(): h.get("value", "") for h in payload.get("headers") or []}


# ---- Gmail -------------------------------------------------------------------
class GmailConnector(_GoogleBase):
    definition = ConnectorDefinition(
        "gmail", "Gmail", "Search, read, draft and send email.", "communication", "oauth2",
        ("search", "read_email", "drafts", "send"), "available",
        "Gmail scopes are restricted: Google must verify the app before it can be offered publicly.",
        "https://developers.google.com/gmail/api")
    scopes = (*IDENTITY_SCOPES, "https://www.googleapis.com/auth/gmail.readonly",
              "https://www.googleapis.com/auth/gmail.compose")

    def tools(self) -> list[ConnectorTool]:
        message = {"to": {"description": "Recipient email address(es).",
                          "anyOf": [{"type": "string", "maxLength": 320},
                                    {"type": "array", "items": {"type": "string", "maxLength": 320},
                                     "minItems": 1, "maxItems": 50}]},
                   "subject": string("Subject line.", maxLength=500),
                   "body": string("Plain-text message body.", maxLength=100_000),
                   "cc": {"type": "array", "items": {"type": "string", "maxLength": 320}, "maxItems": 50,
                          "description": "CC addresses."}}
        return [
            ConnectorTool("search_emails", "Search emails",
                          "Find messages using Gmail search syntax (e.g. 'from:alice is:unread newer_than:7d').",
                          obj({"query": string("Gmail search query.", maxLength=500, default="in:inbox"),
                               "max_results": integer("Maximum messages to return.", 1, 25, 10)}),
                          read_only=True),
            ConnectorTool("read_email", "Read email", "The full text of one message.",
                          obj({"message_id": string("Message id from search_emails.",
                                                    pattern=r"^[A-Za-z0-9_-]{1,64}$")}, ["message_id"]),
                          read_only=True),
            ConnectorTool("create_draft", "Create draft", "Save a draft in Gmail without sending it.",
                          obj(message, ["to", "subject", "body"]), read_only=False, open_world=False),
            ConnectorTool("send_email", "Send email", "Send an email from your Gmail account.",
                          obj(message, ["to", "subject", "body"]), read_only=False),
        ]

    def _raw(self, args: dict[str, Any], sender: str) -> str:
        msg = EmailMessage()
        msg["To"] = ", ".join(_recipients(args.get("to"), "to"))
        if args.get("cc"):
            msg["Cc"] = ", ".join(_recipients(args["cc"], "cc"))
        msg["From"] = sender
        msg["Subject"] = _no_newlines(args.get("subject", ""), "subject")
        msg.set_content(args.get("body", ""))
        return base64.urlsafe_b64encode(msg.as_bytes()).decode()

    async def call(self, tool: str, args: dict[str, Any], api: ApiClient, ctx: CallContext) -> Any:
        if tool == "search_emails":
            listing = await api.get_json(f"{GMAIL}/messages", params={
                "q": args.get("query", "in:inbox"), "maxResults": args.get("max_results", 10)})
            ids = [m["id"] for m in listing.get("messages") or []]
            params = [("format", "metadata"), *[("metadataHeaders", h) for h in ("From", "To", "Subject", "Date")]]

            async def fetch(mid: str) -> dict[str, Any]:
                m = await api.get_json(f"{GMAIL}/messages/{quote(mid, safe='')}", params=params)
                h = _headers(m.get("payload") or {})
                labels = m.get("labelIds") or []
                return {"id": m.get("id"), "thread_id": m.get("threadId"), "from": h.get("from"),
                        "to": h.get("to"), "subject": h.get("subject"), "date": h.get("date"),
                        "snippet": unescape(m.get("snippet") or ""), "unread": "UNREAD" in labels}

            return {"messages": await asyncio.gather(*(fetch(i) for i in ids)),
                    "result_size_estimate": listing.get("resultSizeEstimate", 0)}
        if tool == "read_email":
            m = await api.get_json(f"{GMAIL}/messages/{quote(args['message_id'], safe='')}", params={"format": "full"})
            payload = m.get("payload") or {}
            h = _headers(payload)
            parts = _walk_parts(payload)
            plain = [p for p in parts if p.get("mimeType") == "text/plain" and (p.get("body") or {}).get("data")]
            html = [p for p in parts if p.get("mimeType") == "text/html" and (p.get("body") or {}).get("data")]
            if plain:
                body = "\n".join(_b64url_decode(p["body"]["data"]) for p in plain)
            elif html:
                body = _html_to_text("\n".join(_b64url_decode(p["body"]["data"]) for p in html))
            else:
                body = ""
            return {"id": m.get("id"), "thread_id": m.get("threadId"), "from": h.get("from"), "to": h.get("to"),
                    "cc": h.get("cc"), "subject": h.get("subject"), "date": h.get("date"),
                    "body": body[:MAX_TEXT], "body_truncated": len(body) > MAX_TEXT,
                    "attachments": [p.get("filename") for p in parts if p.get("filename")]}
        if tool in ("send_email", "create_draft"):
            profile = await api.get_json(f"{GMAIL}/profile")
            raw = self._raw(args, profile.get("emailAddress", ""))
            if tool == "create_draft":
                draft = await api.post_json(f"{GMAIL}/drafts", json={"message": {"raw": raw}})
                return {"draft_id": draft.get("id"), "message_id": (draft.get("message") or {}).get("id")}
            sent = await api.post_json(f"{GMAIL}/messages/send", json={"raw": raw})
            return {"message_id": sent.get("id"), "thread_id": sent.get("threadId"), "sent": True}
        raise ConnectorError("unknown_tool", f"Gmail has no tool named {tool!r}.")


# ---- Google Calendar --------------------------------------------------------
DATETIME = string("RFC 3339 date-time, e.g. 2026-12-01T10:00:00+05:30.", maxLength=40,
                  pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$")
CAL_ID = string("Calendar id; 'primary' is your main calendar.", maxLength=255, default="primary")


def _event(e: dict[str, Any]) -> dict[str, Any]:
    start, end = e.get("start") or {}, e.get("end") or {}
    return {"id": e.get("id"), "summary": e.get("summary"), "status": e.get("status"),
            "start": start.get("dateTime") or start.get("date"), "end": end.get("dateTime") or end.get("date"),
            "location": e.get("location"), "organizer": (e.get("organizer") or {}).get("email"),
            "attendees": [a.get("email") for a in e.get("attendees") or []], "meet_link": e.get("hangoutLink"),
            "url": e.get("htmlLink")}


class GoogleCalendarConnector(_GoogleBase):
    definition = ConnectorDefinition(
        "google_calendar", "Google Calendar", "See your schedule, create and cancel events.", "productivity",
        "oauth2", ("calendars", "events", "create_event"), "available", None,
        "https://developers.google.com/calendar/api")
    scopes = (*IDENTITY_SCOPES, "https://www.googleapis.com/auth/calendar.readonly",
              "https://www.googleapis.com/auth/calendar.events")

    def tools(self) -> list[ConnectorTool]:
        return [
            ConnectorTool("list_calendars", "List calendars", "Calendars in your Google account.", obj({}),
                          read_only=True),
            ConnectorTool("list_events", "List events",
                          "Upcoming events, optionally within a time range or matching text.",
                          obj({"calendar_id": CAL_ID, "time_min": DATETIME, "time_max": DATETIME,
                               "query": string("Free-text search.", maxLength=200),
                               "max_results": integer("Maximum events to return.", 1, 50, 10)}), read_only=True),
            ConnectorTool("create_event", "Create event", "Add an event to a calendar.",
                          obj({"calendar_id": CAL_ID, "summary": string("Event title.", minLength=1, maxLength=500),
                               "start": DATETIME, "end": DATETIME,
                               "description": string("Event details.", maxLength=8000),
                               "location": string("Where it happens.", maxLength=500),
                               "attendees": {"type": "array", "items": {"type": "string", "maxLength": 320},
                                             "maxItems": 50, "description": "Guest email addresses."},
                               "notify_attendees": {"type": "boolean", "default": False,
                                                    "description": "Email invitations to the guests."}},
                              ["summary", "start", "end"]), read_only=False),
            ConnectorTool("delete_event", "Delete event", "Cancel and remove an event.",
                          obj({"calendar_id": CAL_ID, "event_id": string("Event id.", maxLength=1024)},
                              ["event_id"]), read_only=False, destructive=True),
        ]

    async def call(self, tool: str, args: dict[str, Any], api: ApiClient, ctx: CallContext) -> Any:
        cal = quote(args.get("calendar_id") or "primary", safe="")
        if tool == "list_calendars":
            data = await api.get_json(f"{CALENDAR}/users/me/calendarList")
            return {"calendars": [{"id": c.get("id"), "summary": c.get("summary"), "primary": bool(c.get("primary")),
                                   "time_zone": c.get("timeZone"), "access_role": c.get("accessRole")}
                                  for c in data.get("items") or []]}
        if tool == "list_events":
            params: dict[str, Any] = {"singleEvents": "true", "orderBy": "startTime",
                                      "maxResults": args.get("max_results", 10),
                                      "timeMin": args.get("time_min") or datetime.now(UTC).isoformat()}
            if args.get("time_max"):
                params["timeMax"] = args["time_max"]
            if args.get("query"):
                params["q"] = args["query"]
            data = await api.get_json(f"{CALENDAR}/calendars/{cal}/events", params=params)
            return {"time_zone": data.get("timeZone"), "events": [_event(e) for e in data.get("items") or []]}
        if tool == "create_event":
            body: dict[str, Any] = {"summary": args["summary"], "start": {"dateTime": args["start"]},
                                    "end": {"dateTime": args["end"]}}
            for key in ("description", "location"):
                if args.get(key):
                    body[key] = args[key]
            if args.get("attendees"):
                body["attendees"] = [{"email": a} for a in _recipients(args["attendees"], "attendees")]
            event = await api.post_json(f"{CALENDAR}/calendars/{cal}/events", json=body, params={
                "sendUpdates": "all" if args.get("notify_attendees") else "none"})
            return _event(event)
        if tool == "delete_event":
            await api.request("DELETE", f"{CALENDAR}/calendars/{cal}/events/{quote(args['event_id'], safe='')}",
                              params={"sendUpdates": "none"})
            return {"deleted": True, "event_id": args["event_id"]}
        raise ConnectorError("unknown_tool", f"Google Calendar has no tool named {tool!r}.")


# ---- Google Drive -----------------------------------------------------------
FILE_FIELDS = "id,name,mimeType,modifiedTime,size,webViewLink,owners(displayName,emailAddress)"
EXPORTS = {"application/vnd.google-apps.document": "text/plain",
           "application/vnd.google-apps.spreadsheet": "text/csv",
           "application/vnd.google-apps.presentation": "text/plain"}
MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024


def _drive_literal(value: str) -> str:
    return value.replace("\\", "\\\\").replace("'", "\\'")


def _file(f: dict[str, Any]) -> dict[str, Any]:
    return {"id": f.get("id"), "name": f.get("name"), "mime_type": f.get("mimeType"),
            "modified_at": f.get("modifiedTime"), "size_bytes": int(f["size"]) if f.get("size") else None,
            "owners": [o.get("emailAddress") or o.get("displayName") for o in f.get("owners") or []],
            "url": f.get("webViewLink")}


class GoogleDriveConnector(_GoogleBase):
    definition = ConnectorDefinition(
        "google_drive", "Google Drive", "Search your files and read documents.", "productivity", "oauth2",
        ("search", "files", "read_content"), "available",
        "Read-only. Drive read access is a restricted scope that Google verifies before public launch.",
        "https://developers.google.com/drive/api")
    scopes = (*IDENTITY_SCOPES, "https://www.googleapis.com/auth/drive.readonly")

    def tools(self) -> list[ConnectorTool]:
        file_id = string("File id from search_files.", pattern=r"^[A-Za-z0-9_-]{1,200}$")
        return [
            ConnectorTool("search_files", "Search files", "Find files by name or content.",
                          obj({"query": string("Words to look for in file names and contents.", maxLength=200),
                               "max_results": integer("Maximum files to return.", 1, 50, 20)}), read_only=True),
            ConnectorTool("get_file", "Get file details", "Metadata for one file.", obj({"file_id": file_id},
                                                                                          ["file_id"]),
                          read_only=True),
            ConnectorTool("read_file_text", "Read file text",
                          "Text of a Google Doc, Sheet (as CSV), Slides deck or plain-text file.",
                          obj({"file_id": file_id}, ["file_id"]), read_only=True),
        ]

    async def call(self, tool: str, args: dict[str, Any], api: ApiClient, ctx: CallContext) -> Any:
        if tool == "search_files":
            q = "trashed = false"
            if args.get("query"):
                text = _drive_literal(args["query"])
                q += f" and (name contains '{text}' or fullText contains '{text}')"
            params: dict[str, Any] = {"q": q, "pageSize": args.get("max_results", 20),
                                      "fields": f"files({FILE_FIELDS})", "supportsAllDrives": "true",
                                      "includeItemsFromAllDrives": "true"}
            if not args.get("query"):  # Drive rejects orderBy together with fullText search
                params["orderBy"] = "modifiedTime desc"
            data = await api.get_json(f"{DRIVE}/files", params=params)
            return {"files": [_file(f) for f in data.get("files") or []]}
        fid = quote(args["file_id"], safe="")
        meta = await api.get_json(f"{DRIVE}/files/{fid}", params={"fields": FILE_FIELDS,
                                                                  "supportsAllDrives": "true"})
        if tool == "get_file":
            return _file(meta)
        if tool == "read_file_text":
            mime = meta.get("mimeType", "")
            if mime in EXPORTS:
                resp = await api.request("GET", f"{DRIVE}/files/{fid}/export", params={"mimeType": EXPORTS[mime]})
            elif mime.startswith("text/") or mime in ("application/json", "application/xml"):
                if int(meta.get("size") or 0) > MAX_DOWNLOAD_BYTES:
                    raise ConnectorError("file_too_large", "This file is larger than 2 MB.")
                resp = await api.request("GET", f"{DRIVE}/files/{fid}", params={"alt": "media",
                                                                                "supportsAllDrives": "true"})
            else:
                raise ConnectorError("unsupported_file", f"Can't extract text from {mime or 'this file type'}.")
            text = resp.content[:MAX_DOWNLOAD_BYTES].decode("utf-8", errors="replace")
            return {**_file(meta), "text": text[:MAX_TEXT], "text_truncated": len(text) > MAX_TEXT}
        raise ConnectorError("unknown_tool", f"Google Drive has no tool named {tool!r}.")


# ---- Google Sheets ----------------------------------------------------------
SHEET_URL = re.compile(r"/spreadsheets/d/([A-Za-z0-9_-]+)")
SHEET_ID = re.compile(r"^[A-Za-z0-9_-]{20,200}$")
CELL = {"anyOf": [{"type": "string", "maxLength": 50_000}, {"type": "number"}, {"type": "boolean"},
                  {"type": "null"}]}
ROWS = {"type": "array", "minItems": 1, "maxItems": 1000, "description": "Rows of cell values.",
        "items": {"type": "array", "maxItems": 200, "items": CELL}}


def _sheet_id(value: str) -> str:
    match = SHEET_URL.search(value)
    candidate = match.group(1) if match else value.strip()
    if not SHEET_ID.match(candidate):
        raise ConnectorError("invalid_arguments", "Give a spreadsheet id or its full Google Sheets URL.")
    return candidate


class GoogleSheetsConnector(_GoogleBase):
    definition = ConnectorDefinition(
        "google_sheets", "Google Sheets", "Read and update spreadsheets.", "productivity", "oauth2",
        ("read", "append", "update", "create"), "available", None,
        "https://developers.google.com/sheets/api")
    scopes = (*IDENTITY_SCOPES, "https://www.googleapis.com/auth/spreadsheets")

    def tools(self) -> list[ConnectorTool]:
        sheet = string("Spreadsheet id or URL.", minLength=10, maxLength=500)
        rng = string("A1 range, e.g. 'Sheet1!A1:D20' or 'Sheet1'.", minLength=1, maxLength=200)
        return [
            ConnectorTool("get_spreadsheet", "Get spreadsheet", "Title and tabs of a spreadsheet.",
                          obj({"spreadsheet": sheet}, ["spreadsheet"]), read_only=True),
            ConnectorTool("read_range", "Read range", "Cell values in a range.",
                          obj({"spreadsheet": sheet, "range": rng}, ["spreadsheet", "range"]), read_only=True),
            ConnectorTool("append_rows", "Append rows", "Add rows after the last row of a table.",
                          obj({"spreadsheet": sheet, "range": rng, "values": ROWS},
                              ["spreadsheet", "range", "values"]), read_only=False),
            ConnectorTool("update_range", "Update range", "Overwrite the cells in a range.",
                          obj({"spreadsheet": sheet, "range": rng, "values": ROWS},
                              ["spreadsheet", "range", "values"]), read_only=False, destructive=True,
                          idempotent=True),
            ConnectorTool("create_spreadsheet", "Create spreadsheet", "Create a new, empty spreadsheet.",
                          obj({"title": string("Spreadsheet title.", minLength=1, maxLength=200)}, ["title"]),
                          read_only=False, open_world=False),
        ]

    async def call(self, tool: str, args: dict[str, Any], api: ApiClient, ctx: CallContext) -> Any:
        if tool == "create_spreadsheet":
            created = await api.post_json(SHEETS, json={"properties": {"title": args["title"]}})
            return {"spreadsheet_id": created.get("spreadsheetId"), "url": created.get("spreadsheetUrl")}
        sid = _sheet_id(args["spreadsheet"])
        if tool == "get_spreadsheet":
            data = await api.get_json(f"{SHEETS}/{sid}", params={
                "fields": "spreadsheetId,spreadsheetUrl,properties.title,sheets.properties"})
            return {"spreadsheet_id": data.get("spreadsheetId"), "title": (data.get("properties") or {}).get("title"),
                    "url": data.get("spreadsheetUrl"),
                    "sheets": [{"title": (sh.get("properties") or {}).get("title"),
                                "rows": ((sh.get("properties") or {}).get("gridProperties") or {}).get("rowCount"),
                                "columns": ((sh.get("properties") or {}).get("gridProperties") or {})
                                .get("columnCount")} for sh in data.get("sheets") or []]}
        rng = quote(args["range"], safe="")
        if tool == "read_range":
            data = await api.get_json(f"{SHEETS}/{sid}/values/{rng}")
            return {"range": data.get("range"), "values": data.get("values") or []}
        if tool == "append_rows":
            data = await api.post_json(f"{SHEETS}/{sid}/values/{rng}:append", json={"values": args["values"]},
                                       params={"valueInputOption": "USER_ENTERED", "insertDataOption": "INSERT_ROWS"})
            updates = data.get("updates") or {}
            return {"updated_range": updates.get("updatedRange"), "updated_rows": updates.get("updatedRows")}
        if tool == "update_range":
            resp = await api.request("PUT", f"{SHEETS}/{sid}/values/{rng}", json={"values": args["values"]},
                                     params={"valueInputOption": "USER_ENTERED"})
            data = resp.json()
            return {"updated_range": data.get("updatedRange"), "updated_cells": data.get("updatedCells")}
        raise ConnectorError("unknown_tool", f"Google Sheets has no tool named {tool!r}.")


_GOOGLE: tuple[Connector, ...] = (GmailConnector(), GoogleCalendarConnector(), GoogleDriveConnector(),
                                  GoogleSheetsConnector())
for _connector in _GOOGLE:
    register(_connector)
