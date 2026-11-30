"""LinkedIn connector — your profile and publishing posts ("Sign In with LinkedIn" + "Share on LinkedIn").

LinkedIn's public API does not let third-party apps read the feed, messages or connections, so those
capabilities are intentionally absent rather than faked.
"""

from __future__ import annotations

from typing import Any

from omnidesk.integrations.base import (
    AccountIdentity,
    CallContext,
    ConnectorDefinition,
    ConnectorTool,
    OAuthProviderKey,
    obj,
    register,
    string,
)
from omnidesk.integrations.http import ApiClient, ConnectorError

USERINFO = "https://api.linkedin.com/v2/userinfo"
UGC_POSTS = "https://api.linkedin.com/v2/ugcPosts"


class LinkedInConnector:
    definition = ConnectorDefinition(
        "linkedin", "LinkedIn", "See your profile and publish posts to your feed.", "marketing", "oauth2",
        ("profile", "share_post"), "available",
        "LinkedIn's API doesn't allow apps to read your feed, messages or connections.",
        "https://learn.microsoft.com/linkedin/consumer/integrations/self-serve/share-on-linkedin")
    oauth_provider: OAuthProviderKey | None = "linkedin"
    scopes: tuple[str, ...] = ("openid", "profile", "email", "w_member_social")

    def client_headers(self) -> dict[str, str]:
        return {}

    def tools(self) -> list[ConnectorTool]:
        return [
            ConnectorTool("get_profile", "Get profile", "Your LinkedIn name, email and photo.", obj({}),
                          read_only=True),
            ConnectorTool("create_post", "Publish post", "Publish a text post on your LinkedIn profile.",
                          obj({"text": string("What to post.", minLength=1, maxLength=3000),
                               "visibility": {"type": "string", "enum": ["PUBLIC", "CONNECTIONS"],
                                              "default": "PUBLIC", "description": "Who can see the post."}},
                              ["text"]), read_only=False),
        ]

    async def identify(self, api: ApiClient) -> AccountIdentity:
        info = await api.get_json(USERINFO)
        if not info.get("sub"):
            raise ConnectorError("identity_failed", "LinkedIn did not return the account identity.")
        return AccountIdentity(str(info["sub"]), str(info.get("email") or info.get("name") or info["sub"]))

    async def call(self, tool: str, args: dict[str, Any], api: ApiClient, ctx: CallContext) -> Any:
        if tool == "get_profile":
            info = await api.get_json(USERINFO)
            return {"name": info.get("name"), "email": info.get("email"), "picture": info.get("picture"),
                    "locale": info.get("locale")}
        if tool == "create_post":
            body = {
                "author": f"urn:li:person:{ctx.account_id}",
                "lifecycleState": "PUBLISHED",
                "specificContent": {"com.linkedin.ugc.ShareContent": {
                    "shareCommentary": {"text": args["text"]}, "shareMediaCategory": "NONE"}},
                "visibility": {"com.linkedin.ugc.MemberNetworkVisibility": args.get("visibility", "PUBLIC")},
            }
            resp = await api.request("POST", UGC_POSTS, json=body, headers={"X-Restli-Protocol-Version": "2.0.0"})
            post_id = resp.headers.get("x-restli-id") or (resp.json().get("id") if resp.content else None)
            return {"published": True, "post_id": post_id,
                    "url": f"https://www.linkedin.com/feed/update/{post_id}/" if post_id else None}
        raise ConnectorError("unknown_tool", f"LinkedIn has no tool named {tool!r}.")


register(LinkedInConnector())
