"""Repositories — thin subclasses of the shared generic BaseRepository."""

from __future__ import annotations

from skolar_common.repository import BaseRepository

from app import models


class CourseRepository(BaseRepository[models.Course]):
    model = models.Course


class LessonRepository(BaseRepository[models.Lesson]):
    model = models.Lesson


class AssignmentRepository(BaseRepository[models.Assignment]):
    model = models.Assignment


class SubmissionRepository(BaseRepository[models.Submission]):
    model = models.Submission


class GradeRepository(BaseRepository[models.Grade]):
    model = models.Grade


class ExamRepository(BaseRepository[models.Exam]):
    model = models.Exam


class ExamResultRepository(BaseRepository[models.ExamResult]):
    model = models.ExamResult
