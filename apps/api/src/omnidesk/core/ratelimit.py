"""Rate limiting and concurrency limiting backed by Redis.

When `REDIS_URL` is not configured (local tests, single-process development) an in-memory
implementation with identical semantics is used. It is not shared between processes and must not be
used in production; `/readyz` reports it.
"""

from __future__ import annotations

import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Protocol

from redis.asyncio import Redis


class LimitExceeded(Exception):
    def __init__(self, retry_after: int) -> None:
        super().__init__(f"retry after {retry_after}s")
        self.retry_after = retry_after


class Limiter(Protocol):
    backend: str

    async def hit(self, key: str, limit: int, window_seconds: int) -> None: ...

    def concurrency(self, key: str, limit: int, ttl_seconds: int) -> AsyncIterator[None]: ...

    async def ping(self) -> None: ...

    async def close(self) -> None: ...


class RedisLimiter:
    backend = "redis"

    def __init__(self, url: str) -> None:
        self.redis: Redis = Redis.from_url(url, decode_responses=True)

    async def hit(self, key: str, limit: int, window_seconds: int) -> None:
        window = int(time.time() // window_seconds)
        rkey = f"rl:{key}:{window}"
        async with self.redis.pipeline(transaction=True) as pipe:
            pipe.incr(rkey)
            pipe.expire(rkey, window_seconds + 5)
            count, _ = await pipe.execute()
        if int(count) > limit:
            raise LimitExceeded(window_seconds - int(time.time() % window_seconds))

    @asynccontextmanager
    async def concurrency(self, key: str, limit: int, ttl_seconds: int) -> AsyncIterator[None]:
        rkey = f"cc:{key}"
        count = await self.redis.incr(rkey)
        await self.redis.expire(rkey, ttl_seconds)  # self-heals if a worker dies mid-flight
        if int(count) > limit:
            await self.redis.decr(rkey)
            raise LimitExceeded(1)
        try:
            yield
        finally:
            await self.redis.decr(rkey)

    async def ping(self) -> None:
        await self.redis.ping()

    async def close(self) -> None:
        await self.redis.aclose()


class MemoryLimiter:
    backend = "memory"

    def __init__(self) -> None:
        self._hits: dict[str, int] = {}
        self._active: dict[str, int] = {}

    async def hit(self, key: str, limit: int, window_seconds: int) -> None:
        window = int(time.time() // window_seconds)
        rkey = f"{key}:{window}"
        self._hits[rkey] = self._hits.get(rkey, 0) + 1
        if self._hits[rkey] > limit:
            raise LimitExceeded(window_seconds - int(time.time() % window_seconds))

    @asynccontextmanager
    async def concurrency(self, key: str, limit: int, ttl_seconds: int) -> AsyncIterator[None]:
        if self._active.get(key, 0) >= limit:
            raise LimitExceeded(1)
        self._active[key] = self._active.get(key, 0) + 1
        try:
            yield
        finally:
            self._active[key] -= 1

    def reset(self) -> None:
        self._hits.clear()
        self._active.clear()

    async def ping(self) -> None:
        return None

    async def close(self) -> None:
        return None


def build_limiter(redis_url: str | None) -> Limiter:
    return RedisLimiter(redis_url) if redis_url else MemoryLimiter()
