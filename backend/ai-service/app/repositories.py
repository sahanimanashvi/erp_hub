"""Repositories — thin subclasses of the shared generic BaseRepository."""

from __future__ import annotations

from skolar_common.repository import BaseRepository

from app import models


class DocumentRepository(BaseRepository[models.AiDocument]):
    model = models.AiDocument


class ChunkRepository(BaseRepository[models.AiDocumentChunk]):
    model = models.AiDocumentChunk


class ConversationRepository(BaseRepository[models.AiConversation]):
    model = models.AiConversation


class MessageRepository(BaseRepository[models.AiMessage]):
    model = models.AiMessage


class ReportRepository(BaseRepository[models.AiReport]):
    model = models.AiReport
