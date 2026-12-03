"""Pydantic contracts for analytics-service."""

from __future__ import annotations

from pydantic import BaseModel


class Fees(BaseModel):
    total_billed: str
    total_collected: str
    outstanding: str
    paid_count: int
    pending_count: int


class Overview(BaseModel):
    students: int
    staff: int
    classes: int
    courses: int
    exam_avg_pct: float
    announcements: int
    fees: Fees


class Enrollment(BaseModel):
    students: int
    staff: int
    classes: int
    courses: int


class ExamPerf(BaseModel):
    title: str
    avg_pct: float
    results: int


class Academic(BaseModel):
    enrollment: Enrollment
    exam_performance: list[ExamPerf]
    overall_avg_pct: float


class PlatformOverview(BaseModel):
    schools: int                 # live tenants (archived excluded)
    active_schools: int
    archived_schools: int = 0
    users: int                   # distinct people, not memberships
    memberships: int = 0
    students: int
    staff: int
    courses: int
    revenue: str                 # collected, across every invoice
    billed: str = "0"
    outstanding: str
    invoices: int = 0
    # Sources that did not answer ("tenancy", "erp", "lms", "payments"); their
    # figures above are zero because they are missing, not because they are zero.
    unavailable: list[str] = []


class Finance(BaseModel):
    total_billed: str
    total_collected: str
    outstanding: str
    invoices: int
    paid_count: int
    pending_count: int
    collection_rate_pct: float
