"""Envelope encryption for credentials (AES-256-GCM).

Each secret gets its own random data-encryption key (DEK). The DEK is wrapped by a key-encryption
key (KEK) from the key ring in `SECRET_ENCRYPTION_KEYS` ("kid:base64key[,kid:base64key...]", first
key active). Ciphertext and wrapped DEK are bound to their owner via AES-GCM associated data
(workspace + secret id + purpose), so a ciphertext copied to another tenant or record fails to decrypt.

Key rotation: add a new key at the front of the ring, then run `omnidesk rotate-secrets`, which
re-wraps every DEK with the new KEK (secret plaintext is never re-encrypted or logged).
"""

from __future__ import annotations

import base64
import os
from dataclasses import dataclass

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


class CryptoError(Exception):
    pass


@dataclass(frozen=True)
class EncryptedBlob:
    key_id: str
    wrapped_dek: bytes
    dek_nonce: bytes
    nonce: bytes
    ciphertext: bytes


class KeyRing:
    def __init__(self, spec: str) -> None:
        keys: dict[str, bytes] = {}
        order: list[str] = []
        for part in (p.strip() for p in spec.split(",")):
            if not part:
                continue
            if ":" not in part:
                raise CryptoError("SECRET_ENCRYPTION_KEYS entries must look like 'kid:base64key'")
            kid, b64 = part.split(":", 1)
            try:
                key = base64.b64decode(b64 + "=" * (-len(b64) % 4))
            except ValueError as exc:  # pragma: no cover - defensive
                raise CryptoError(f"key {kid!r} is not valid base64") from exc
            if len(key) != 32:
                raise CryptoError(f"key {kid!r} must be 32 bytes (AES-256)")
            if kid in keys:
                raise CryptoError(f"duplicate key id {kid!r}")
            keys[kid] = key
            order.append(kid)
        if not order:
            raise CryptoError("SECRET_ENCRYPTION_KEYS is empty")
        self._keys = keys
        self.active_key_id = order[0]

    def kek(self, key_id: str) -> bytes:
        try:
            return self._keys[key_id]
        except KeyError as exc:
            raise CryptoError(f"unknown key id {key_id!r}; is it still in SECRET_ENCRYPTION_KEYS?") from exc

    def encrypt(self, plaintext: bytes, aad: bytes) -> EncryptedBlob:
        dek = AESGCM.generate_key(bit_length=256)
        nonce = os.urandom(12)
        ciphertext = AESGCM(dek).encrypt(nonce, plaintext, aad)
        dek_nonce = os.urandom(12)
        wrapped = AESGCM(self.kek(self.active_key_id)).encrypt(dek_nonce, dek, aad)
        return EncryptedBlob(self.active_key_id, wrapped, dek_nonce, nonce, ciphertext)

    def decrypt(self, blob: EncryptedBlob, aad: bytes) -> bytes:
        try:
            dek = AESGCM(self.kek(blob.key_id)).decrypt(blob.dek_nonce, blob.wrapped_dek, aad)
            return AESGCM(dek).decrypt(blob.nonce, blob.ciphertext, aad)
        except InvalidTag as exc:
            raise CryptoError("secret failed authentication (wrong key or tampered/misbound ciphertext)") from exc

    def rewrap(self, blob: EncryptedBlob, aad: bytes) -> EncryptedBlob:
        """Re-wrap the DEK with the active KEK without touching the secret ciphertext."""
        if blob.key_id == self.active_key_id:
            return blob
        try:
            dek = AESGCM(self.kek(blob.key_id)).decrypt(blob.dek_nonce, blob.wrapped_dek, aad)
        except InvalidTag as exc:
            raise CryptoError("cannot unwrap data key") from exc
        dek_nonce = os.urandom(12)
        wrapped = AESGCM(self.kek(self.active_key_id)).encrypt(dek_nonce, dek, aad)
        return EncryptedBlob(self.active_key_id, wrapped, dek_nonce, blob.nonce, blob.ciphertext)
