"""Importing this package registers every native connector in `omnidesk.integrations.base.REGISTRY`."""

from omnidesk.integrations.connectors import github, google, linkedin, telegram

__all__ = ["github", "google", "linkedin", "telegram"]
