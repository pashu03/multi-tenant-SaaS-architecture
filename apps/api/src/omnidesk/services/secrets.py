"""SecretStore: encrypted, tenant-bound credential storage.

Backends implement the same interface; `DatabaseSecretStore` (envelope encryption in PostgreSQL) is
the default. A HashiCorp Vault / cloud KMS backend can be added behind this interface without
changes to callers.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.core.crypto import EncryptedBlob, KeyRing
from omnidesk.core.ids import uuid7
from omnidesk.core.security import utcnow
from omnidesk.models import Secret


def secret_hint(value: str) -> str:
    return "••••" + value[-4:] if len(value) >= 12 else "••••"


def _aad(workspace_id: uuid.UUID, secret_id: uuid.UUID, purpose: str) -> bytes:
    return f"omnidesk:secret:v1:{workspace_id}:{secret_id}:{purpose}".encode()


class DatabaseSecretStore:
    def __init__(self, keyring: KeyRing) -> None:
        self.keyring = keyring

    async def put(self, session: AsyncSession, *, workspace_id: uuid.UUID, purpose: str, value: Any,
                  hint: str | None = None) -> Secret:
        secret_id = uuid7()
        blob = self.keyring.encrypt(json.dumps(value).encode(), _aad(workspace_id, secret_id, purpose))
        secret = Secret(
            id=secret_id, workspace_id=workspace_id, purpose=purpose, key_id=blob.key_id,
            wrapped_dek=blob.wrapped_dek, dek_nonce=blob.dek_nonce, nonce=blob.nonce,
            ciphertext=blob.ciphertext, hint=hint,
        )
        session.add(secret)
        await session.flush()
        return secret

    async def get(self, session: AsyncSession, secret_id: uuid.UUID) -> Any:
        secret = await session.get(Secret, secret_id)
        if secret is None:
            raise KeyError(f"secret {secret_id} not found")
        return self.decrypt(secret)

    def decrypt(self, secret: Secret) -> Any:
        blob = EncryptedBlob(secret.key_id, secret.wrapped_dek, secret.dek_nonce, secret.nonce, secret.ciphertext)
        return json.loads(self.keyring.decrypt(blob, _aad(secret.workspace_id, secret.id, secret.purpose)))

    async def delete(self, session: AsyncSession, secret_id: uuid.UUID | None) -> None:
        if secret_id is None:
            return
        secret = await session.get(Secret, secret_id)
        if secret is not None:
            await session.delete(secret)

    async def rotate_all(self, session: AsyncSession) -> int:
        """Re-wrap every data key with the active key. Must run in a system (RLS-bypassing) session."""
        rotated = 0
        result = await session.execute(select(Secret).where(Secret.key_id != self.keyring.active_key_id))
        for secret in result.scalars():
            blob = EncryptedBlob(secret.key_id, secret.wrapped_dek, secret.dek_nonce, secret.nonce,
                                 secret.ciphertext)
            new = self.keyring.rewrap(blob, _aad(secret.workspace_id, secret.id, secret.purpose))
            secret.key_id, secret.wrapped_dek, secret.dek_nonce = new.key_id, new.wrapped_dek, new.dek_nonce
            secret.rotated_at = utcnow()
            rotated += 1
        return rotated
