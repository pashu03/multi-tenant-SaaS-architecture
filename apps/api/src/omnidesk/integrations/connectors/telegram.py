"""Telegram connector (Bot API).

Telegram has no OAuth for personal accounts: you create a bot with @BotFather and paste its token.
The bot can send messages to chats it belongs to and read messages sent to it; it cannot read your
personal chats.
"""

from __future__ import annotations

import re
from typing import Any

from omnidesk.integrations.base import (
    AccountIdentity,
    CallContext,
    ConnectorDefinition,
    ConnectorTool,
    OAuthProviderKey,
    integer,
    obj,
    register,
    string,
)
from omnidesk.integrations.http import ApiClient, ConnectorError

TOKEN_RE = re.compile(r"^\d{5,15}:[A-Za-z0-9_-]{30,60}$")
CHAT_REF = {"type": "string", "pattern": r"^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$"}


def _chat(c: dict[str, Any]) -> dict[str, Any]:
    name = c.get("title") or " ".join(x for x in (c.get("first_name"), c.get("last_name")) if x) or None
    return {"id": c.get("id"), "type": c.get("type"), "name": name,
            "username": f"@{c['username']}" if c.get("username") else None}


class TelegramConnector:
    definition = ConnectorDefinition(
        "telegram", "Telegram", "Send messages and read what people send to your bot.", "communication",
        "api_key", ("messages", "chats", "send"), "available",
        "Uses a bot you create with @BotFather. Bots can't read your personal chats.",
        "https://core.telegram.org/bots/api")
    oauth_provider: OAuthProviderKey | None = None
    scopes: tuple[str, ...] = ()

    def client_headers(self) -> dict[str, str]:
        return {}

    def validate_token(self, token: str) -> str | None:
        return None if TOKEN_RE.match(token.strip()) else "That doesn't look like a bot token from @BotFather."

    def credentials_from_token(self, token: str) -> dict[str, Any]:
        return {"bot_token": token.strip()}

    def tools(self) -> list[ConnectorTool]:
        return [
            ConnectorTool("get_bot_info", "Get bot info", "Your bot's name and username.", obj({}), read_only=True),
            ConnectorTool("get_recent_messages", "Get recent messages",
                          "Messages people recently sent to your bot (Telegram keeps them for 24 hours).",
                          obj({"limit": integer("Maximum messages to return.", 1, 100, 20)}), read_only=True),
            ConnectorTool("list_chats", "List chats", "Chats your bot recently received messages from, with their ids.",
                          obj({}), read_only=True),
            ConnectorTool("send_message", "Send message", "Send a text message from your bot.",
                          obj({"chat_id": {"description": "Chat id (from list_chats) or @channelusername.",
                                           "anyOf": [{"type": "integer"}, CHAT_REF]},
                               "text": string("Message text.", minLength=1, maxLength=4096),
                               "silent": {"type": "boolean", "default": False,
                                          "description": "Deliver without a notification sound."}},
                              ["chat_id", "text"]), read_only=False),
        ]

    async def _method(self, api: ApiClient, method: str, **params: Any) -> Any:
        url = f"https://api.telegram.org/bot{api.credentials['bot_token']}/{method}"
        try:
            response = await api.request("POST", url, json=params or None, authorize=False)
        except ConnectorError as err:
            if err.status == 404:  # Telegram answers 404 for an unknown token
                raise ConnectorError("auth_failed", "Telegram rejected the bot token. Reconnect the app.",
                                     status=401) from err
            if err.status == 409:
                raise ConnectorError("provider_rejected", "This bot uses a webhook, so OmniDesk can't read its "
                                     "messages. Remove the webhook to use this action.", status=409) from err
            raise
        body = response.json()
        if not body.get("ok"):
            raise ConnectorError("provider_rejected", f"Telegram: {body.get('description', 'request failed')}")
        return body.get("result")

    async def identify(self, api: ApiClient) -> AccountIdentity:
        me = await self._method(api, "getMe")
        return AccountIdentity(str(me["id"]), f"@{me.get('username')}")

    async def _updates(self, api: ApiClient, limit: int) -> list[dict[str, Any]]:
        # No offset: reading does not acknowledge (delete) updates on Telegram's side.
        updates = await self._method(api, "getUpdates", limit=limit, timeout=0,
                                     allowed_updates=["message", "channel_post"])
        return [u.get("message") or u.get("channel_post") for u in updates or []
                if u.get("message") or u.get("channel_post")]

    async def call(self, tool: str, args: dict[str, Any], api: ApiClient, ctx: CallContext) -> Any:
        if tool == "get_bot_info":
            me = await self._method(api, "getMe")
            return {"id": me.get("id"), "name": me.get("first_name"), "username": f"@{me.get('username')}",
                    "can_join_groups": me.get("can_join_groups")}
        if tool == "get_recent_messages":
            messages = await self._updates(api, args.get("limit", 20))
            return {"messages": [{"message_id": m.get("message_id"), "chat": _chat(m.get("chat") or {}),
                                  "from": _chat(m.get("from") or {}) if m.get("from") else None,
                                  "text": m.get("text") or m.get("caption"), "date": m.get("date")}
                                 for m in messages]}
        if tool == "list_chats":
            chats: dict[Any, dict[str, Any]] = {}
            for m in await self._updates(api, 100):
                chat = _chat(m.get("chat") or {})
                chats[chat["id"]] = chat
            return {"chats": list(chats.values()),
                    "hint": "Send your bot a message (or add it to a group) if a chat is missing."}
        if tool == "send_message":
            sent = await self._method(api, "sendMessage", chat_id=args["chat_id"], text=args["text"],
                                      disable_notification=bool(args.get("silent")))
            return {"message_id": sent.get("message_id"), "chat": _chat(sent.get("chat") or {}), "sent": True}
        raise ConnectorError("unknown_tool", f"Telegram has no tool named {tool!r}.")


register(TelegramConnector())
