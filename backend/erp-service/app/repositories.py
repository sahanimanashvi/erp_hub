"""Repositories — thin subclasses of the shared generic BaseRepository."""

from __future__ import annotations

from skolar_common.repository import BaseRepository

from app import models


class AcademicYearRepository(BaseRepository[models.AcademicYear]):
    model = models.AcademicYear


class ClassRepository(BaseRepository[models.SchoolClass]):
    model = models.SchoolClass


class SectionRepository(BaseRepository[models.Section]):
    model = models.Section


class SubjectRepository(BaseRepository[models.Subject]):
    model = models.Subject


class StaffRepository(BaseRepository[models.Staff]):
    model = models.Staff


class StudentRepository(BaseRepository[models.Student]):
    model = models.Student


class GuardianRepository(BaseRepository[models.Guardian]):
    model = models.Guardian


class StudentGuardianRepository(BaseRepository[models.StudentGuardian]):
    model = models.StudentGuardian


class TimetableRepository(BaseRepository[models.TimetableSlot]):
    model = models.TimetableSlot


class MigrationBatchRepository(BaseRepository[models.MigrationBatch]):
    model = models.MigrationBatch


class MigrationRowRepository(BaseRepository[models.MigrationRow]):
    model = models.MigrationRow


class IdCardRepository(BaseRepository[models.IdCard]):
    model = models.IdCard


# ---- Setup module ----
class SchoolSettingRepository(BaseRepository[models.SchoolSetting]):
    model = models.SchoolSetting


class HouseRepository(BaseRepository[models.House]):
    model = models.House


class SetupAuditLogRepository(BaseRepository[models.SetupAuditLog]):
    model = models.SetupAuditLog


class AttendanceRepository(BaseRepository[models.AttendanceRecord]):
    model = models.AttendanceRecord


# ---- HR: leave & payroll ----
class LeaveRequestRepository(BaseRepository[models.LeaveRequest]):
    model = models.LeaveRequest


class PayrollRunRepository(BaseRepository[models.PayrollRun]):
    model = models.PayrollRun


class PayslipRepository(BaseRepository[models.Payslip]):
    model = models.Payslip


class AdmissionRepository(BaseRepository[models.AdmissionApplication]):
    model = models.AdmissionApplication


class CertificateRepository(BaseRepository[models.Certificate]):
    model = models.Certificate


class HomeworkRepository(BaseRepository[models.HomeworkTask]):
    model = models.HomeworkTask


class HomeworkSubmissionRepository(BaseRepository[models.HomeworkSubmission]):
    model = models.HomeworkSubmission


class OnlineExamRepository(BaseRepository[models.OnlineExam]):
    model = models.OnlineExam


class ExamRepository(BaseRepository[models.Exam]):
    model = models.Exam


class ExamPaperRepository(BaseRepository[models.ExamPaper]):
    model = models.ExamPaper


class ExamMarkRepository(BaseRepository[models.ExamMark]):
    model = models.ExamMark


class GradingSchemeRepository(BaseRepository[models.GradingScheme]):
    model = models.GradingScheme


class StudentRecordRepository(BaseRepository[models.StudentRecordEntry]):
    model = models.StudentRecordEntry


class CourseMaterialRepository(BaseRepository[models.CourseMaterial]):
    model = models.CourseMaterial


class ExamQuestionRepository(BaseRepository[models.ExamQuestion]):
    model = models.ExamQuestion


class ExamAttemptRepository(BaseRepository[models.ExamAttempt]):
    model = models.ExamAttempt
