"""GitHub connector (REST API v3) — repositories, issues, pull requests and notifications."""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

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

API = "https://api.github.com"
HEADERS = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
REPO = string("Repository as owner/name, e.g. octocat/hello-world.",
              pattern=r"^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$")
STATE = {"type": "string", "enum": ["open", "closed", "all"], "default": "open", "description": "Filter by state."}
PER_PAGE = integer("How many results to return.", 1, 100, 20)


def _repo_path(repo: str) -> str:
    owner, name = repo.split("/", 1)
    return f"{API}/repos/{quote(owner, safe='')}/{quote(name, safe='')}"


def _user(u: dict[str, Any] | None) -> str | None:
    return (u or {}).get("login")


def _issue(i: dict[str, Any]) -> dict[str, Any]:
    return {"number": i.get("number"), "title": i.get("title"), "state": i.get("state"), "author": _user(i.get("user")),
            "labels": [lbl.get("name") for lbl in i.get("labels") or [] if isinstance(lbl, dict)],
            "comments": i.get("comments"), "created_at": i.get("created_at"), "updated_at": i.get("updated_at"),
            "url": i.get("html_url")}


class GitHubConnector:
    definition = ConnectorDefinition(
        "github", "GitHub", "Repositories, issues, pull requests and notifications.", "developer", "oauth2",
        ("repositories", "issues", "pull_requests", "notifications"), "available",
        "Grants access to the repositories your GitHub account can see, including private ones.",
        "https://docs.github.com/rest")
    oauth_provider: OAuthProviderKey | None = "github"
    scopes: tuple[str, ...] = ("repo", "read:user", "user:email", "notifications")

    def tools(self) -> list[ConnectorTool]:
        return [
            ConnectorTool("list_repositories", "List repositories",
                          "Repositories you own or can access, most recently updated first.",
                          obj({"visibility": {"type": "string", "enum": ["all", "public", "private"], "default": "all",
                                              "description": "Which repositories to include."},
                               "per_page": PER_PAGE}), read_only=True),
            ConnectorTool("list_issues", "List issues", "Issues in a repository (pull requests excluded).",
                          obj({"repo": REPO, "state": STATE, "per_page": PER_PAGE}, ["repo"]), read_only=True),
            ConnectorTool("get_issue", "Get issue", "One issue with its full description.",
                          obj({"repo": REPO, "number": integer("Issue number.", 1, 10_000_000, 1)},
                              ["repo", "number"]), read_only=True),
            ConnectorTool("list_pull_requests", "List pull requests", "Pull requests in a repository.",
                          obj({"repo": REPO, "state": STATE, "per_page": PER_PAGE}, ["repo"]), read_only=True),
            ConnectorTool("list_notifications", "List notifications", "Your unread GitHub notifications.",
                          obj({"include_read": {"type": "boolean", "default": False,
                                                "description": "Also include notifications already read."}}),
                          read_only=True),
            ConnectorTool("create_issue", "Create issue", "Open a new issue in a repository.",
                          obj({"repo": REPO, "title": string("Issue title.", minLength=1, maxLength=256),
                               "body": string("Issue description (Markdown).", maxLength=65_000),
                               "labels": {"type": "array", "items": {"type": "string", "maxLength": 50},
                                          "maxItems": 10, "description": "Label names to apply."}},
                              ["repo", "title"]), read_only=False),
            ConnectorTool("comment_on_issue", "Comment on issue or pull request",
                          "Add a comment to an issue or pull request.",
                          obj({"repo": REPO, "number": integer("Issue or pull request number.", 1, 10_000_000, 1),
                               "body": string("Comment text (Markdown).", minLength=1, maxLength=65_000)},
                              ["repo", "number", "body"]), read_only=False),
        ]

    def client_headers(self) -> dict[str, str]:
        return HEADERS

    async def identify(self, api: ApiClient) -> AccountIdentity:
        user = await api.get_json(f"{API}/user")
        return AccountIdentity(str(user["id"]), "@" + str(user.get("login")))

    async def call(self, tool: str, args: dict[str, Any], api: ApiClient, ctx: CallContext) -> Any:
        per_page = args.get("per_page", 20)
        if tool == "list_repositories":
            repos = await api.get_json(f"{API}/user/repos", params={
                "visibility": args.get("visibility", "all"), "sort": "updated", "per_page": per_page})
            return {"repositories": [
                {"full_name": r.get("full_name"), "private": r.get("private"), "description": r.get("description"),
                 "language": r.get("language"), "default_branch": r.get("default_branch"),
                 "stars": r.get("stargazers_count"), "open_issues": r.get("open_issues_count"),
                 "updated_at": r.get("updated_at"), "url": r.get("html_url")} for r in repos]}
        if tool == "list_issues":
            items = await api.get_json(f"{_repo_path(args['repo'])}/issues",
                                       params={"state": args.get("state", "open"), "per_page": per_page})
            return {"issues": [_issue(i) for i in items if "pull_request" not in i]}
        if tool == "get_issue":
            issue = await api.get_json(f"{_repo_path(args['repo'])}/issues/{int(args['number'])}")
            return {**_issue(issue), "body": (issue.get("body") or "")[:20_000],
                    "is_pull_request": "pull_request" in issue}
        if tool == "list_pull_requests":
            pulls = await api.get_json(f"{_repo_path(args['repo'])}/pulls",
                                       params={"state": args.get("state", "open"), "per_page": per_page})
            return {"pull_requests": [
                {"number": p.get("number"), "title": p.get("title"), "state": p.get("state"),
                 "author": _user(p.get("user")), "draft": p.get("draft"),
                 "head": (p.get("head") or {}).get("ref"), "base": (p.get("base") or {}).get("ref"),
                 "updated_at": p.get("updated_at"), "url": p.get("html_url")} for p in pulls]}
        if tool == "list_notifications":
            notes = await api.get_json(f"{API}/notifications",
                                       params={"all": "true" if args.get("include_read") else "false"})
            return {"notifications": [
                {"repository": (n.get("repository") or {}).get("full_name"), "reason": n.get("reason"),
                 "title": (n.get("subject") or {}).get("title"), "type": (n.get("subject") or {}).get("type"),
                 "unread": n.get("unread"), "updated_at": n.get("updated_at")} for n in notes]}
        if tool == "create_issue":
            body: dict[str, Any] = {"title": args["title"]}
            if args.get("body"):
                body["body"] = args["body"]
            if args.get("labels"):
                body["labels"] = args["labels"]
            issue = await api.post_json(f"{_repo_path(args['repo'])}/issues", json=body)
            return _issue(issue)
        if tool == "comment_on_issue":
            comment = await api.post_json(f"{_repo_path(args['repo'])}/issues/{int(args['number'])}/comments",
                                          json={"body": args["body"]})
            return {"id": comment.get("id"), "url": comment.get("html_url"), "created_at": comment.get("created_at")}
        raise ConnectorError("unknown_tool", f"GitHub has no tool named {tool!r}.")


register(GitHubConnector())
