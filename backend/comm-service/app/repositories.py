"""Repositories — thin subclasses of the shared generic BaseRepository."""

from __future__ import annotations

from skolar_common.repository import BaseRepository

from app import models


class AnnouncementRepository(BaseRepository[models.Announcement]):
    model = models.Announcement


class ConversationRepository(BaseRepository[models.Conversation]):
    model = models.Conversation


class MessageRepository(BaseRepository[models.Message]):
    model = models.Message


class NotificationRepository(BaseRepository[models.Notification]):
    model = models.Notification


class TeacherFeedbackRepository(BaseRepository[models.TeacherFeedback]):
    model = models.TeacherFeedback


class MessageReportRepository(BaseRepository[models.MessageReport]):
    model = models.MessageReport
