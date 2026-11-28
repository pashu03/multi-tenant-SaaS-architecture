"""Transactional email delivery (SMTP), with a clearly-labelled console sender for development."""

from __future__ import annotations

import asyncio
import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import make_msgid
from html import escape
from typing import Protocol

import structlog

from omnidesk.core.config import Settings

log = structlog.get_logger(__name__)


@dataclass(frozen=True)
class Email:
    to: str
    subject: str
    text: str
    html: str


class EmailSender(Protocol):
    async def send(self, email: Email) -> None: ...


class SmtpEmailSender:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def _send_sync(self, email: Email) -> None:
        msg = EmailMessage()
        msg["From"] = self.settings.email_from
        msg["To"] = email.to
        msg["Subject"] = email.subject
        msg["Message-ID"] = make_msgid(domain="omnidesk.local")
        msg.set_content(email.text)
        msg.add_alternative(email.html, subtype="html")
        assert self.settings.smtp_host
        with smtplib.SMTP(self.settings.smtp_host, self.settings.smtp_port, timeout=15) as smtp:
            if self.settings.smtp_starttls:
                smtp.starttls(context=ssl.create_default_context())
            if self.settings.smtp_username and self.settings.smtp_password:
                smtp.login(self.settings.smtp_username, self.settings.smtp_password.get_secret_value())
            smtp.send_message(msg)

    async def send(self, email: Email) -> None:
        await asyncio.to_thread(self._send_sync, email)


class ConsoleEmailSender:
    """DEVELOPMENT ONLY: logs emails instead of sending them (used when SMTP_HOST is unset)."""

    async def send(self, email: Email) -> None:
        log.warning("dev_email_not_sent", to=email.to, subject=email.subject, body=email.text)


class CapturingEmailSender:
    """Test double that records outgoing email."""

    def __init__(self) -> None:
        self.outbox: list[Email] = []

    async def send(self, email: Email) -> None:
        self.outbox.append(email)


def build_email_sender(settings: Settings) -> EmailSender:
    return SmtpEmailSender(settings) if settings.smtp_host else ConsoleEmailSender()


async def deliver(sender: EmailSender, email: Email) -> None:
    """Send an email without letting delivery failures break the calling request."""
    try:
        await sender.send(email)
    except Exception:
        log.exception("email_delivery_failed", subject=email.subject)


def _layout(title: str, paragraphs: list[str], action_label: str, action_url: str, footer: str) -> tuple[str, str]:
    text = "\n\n".join([*paragraphs, f"{action_label}: {action_url}", footer])
    body = "".join(f"<p style='margin:0 0 16px'>{escape(p)}</p>" for p in paragraphs)
    html = (
        "<!doctype html><html><body style='margin:0;background:#f4f4f5;font-family:-apple-system,Segoe UI,"
        "Roboto,Helvetica,Arial,sans-serif;color:#18181b'>"
        "<div style='max-width:520px;margin:32px auto;background:#fff;border:1px solid #e4e4e7;"
        "border-radius:8px;padding:32px'>"
        f"<p style='margin:0 0 24px;font-weight:600;font-size:14px;color:#4f46e5'>OmniDesk AI</p>"
        f"<h1 style='margin:0 0 16px;font-size:20px'>{escape(title)}</h1>{body}"
        f"<p style='margin:24px 0'><a href='{escape(action_url, quote=True)}' style='background:#4f46e5;"
        "color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;font-weight:500;"
        f"font-size:14px'>{escape(action_label)}</a></p>"
        f"<p style='margin:24px 0 0;font-size:12px;color:#71717a'>{escape(footer)}</p></div></body></html>"
    )
    return text, html


def verification_email(to: str, name: str, url: str) -> Email:
    text, html = _layout(
        "Verify your email", [f"Hi {name},", "Confirm your email address to activate your OmniDesk AI account."],
        "Verify email", url, "This link expires in 24 hours. If you did not sign up, you can ignore this email.",
    )
    return Email(to=to, subject="Verify your OmniDesk AI email", text=text, html=html)


def password_reset_email(to: str, name: str, url: str) -> Email:
    text, html = _layout(
        "Reset your password", [f"Hi {name},", "We received a request to reset your OmniDesk AI password."],
        "Reset password", url, "This link expires in 1 hour. If you did not request it, no action is needed.",
    )
    return Email(to=to, subject="Reset your OmniDesk AI password", text=text, html=html)


def invitation_email(to: str, inviter: str, workspace: str, role: str, url: str) -> Email:
    text, html = _layout(
        f"Join {workspace} on OmniDesk AI",
        [f"{inviter} invited you to the workspace “{workspace}” as {role}."],
        "Accept invitation", url, "This invitation expires in 7 days.",
    )
    return Email(to=to, subject=f"{inviter} invited you to {workspace} on OmniDesk AI", text=text, html=html)
