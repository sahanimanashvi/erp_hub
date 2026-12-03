"""Sheet Pushkar BUG-170 and BUG-171: Import Students (Bulk Import).

BUG-170, "i import 400 student data but it dosent showing 200 student data and
also all data of pipeline summary is wrong". On UAT the tester's 400-row sheet
and the two 200-row sheets after it brought in no student: every row was
refused with "bad guardian phone: 0000000166 (a 10-digit mobile number)" - a
reason that contradicts itself, since the number is ten digits (the rule is a
mobile starting 6-9). Approve then moved those batches to "deduped" although
not one row had passed, so the Pipeline Summary - which counted batches by
status, from the first 100 - showed them as Approved with Failed 0. Now the
reason names the rule, Approve refuses a batch with nothing that passed and
says why, and the summary is counted from the rows of every batch.

BUG-171, "the import batch overview list there is no edit and delete option".
Edit renames a batch (its rows are corrected one by one, as before); Delete
removes the batch and its rows, and never students: while students it brought
in (or class records it added) are still in the school it is refused with a
pointer to Rollback - the school's choice.

Driven with fake sessions, as the other bulk-import tests are.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import migration  # noqa: E402
from app.schemas import BatchUpdate  # noqa: E402


# --------------------------------------------------------------------------- #
# BUG-170: why the rows were refused, and what the summary counts
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_a_refused_mobile_says_what_a_mobile_is() -> None:
    row = {"admission_no": "ADM20260001", "first_name": "Ishita", "gender": "Female",
           "date_of_birth": "2016-04-12", "class_name": "Class 5", "section_name": "A",
           "guardian_name": "Rekha Roy", "guardian_phone": "0000000166"}

    async def no_section(_db, _c, _s, _y=None):
        return "sec-1", None

    mp = pytest.MonkeyPatch()
    mp.setattr(migration, "_resolve_section", no_section)
    try:
        errs = await migration._validate_row(None, row, {}, 0, True)
    finally:
        mp.undo()
    assert errs == ["bad guardian phone: 0000000166 (a 10-digit mobile number starting with 6, 7, 8 or 9)"]


@dataclass
class Row:
    status: str
    validation_errors: list | None = None
    dedup_status: str = "new"
    matched_student_id: str | None = None
    raw: dict = field(default_factory=dict)
    row_index: int = 0
    student_id: str | None = None
    provisioning: dict | None = None


def test_the_top_problem_counts_one_rule_once_whatever_the_value() -> None:
    rows = [Row("invalid", [f"bad guardian phone: 0000000{i:03d} (a 10-digit mobile number starting with 6, 7, 8 or 9)"])
            for i in range(400)]
    rows += [Row("invalid", ["section not found: Class 1-C"]), Row("committed")]
    assert migration._top_problem(rows) == "bad guardian phone (400 rows)"
    assert migration._top_problem([Row("committed"), Row("valid")]) is None


def test_rows_are_counted_where_they_are_in_the_pipeline() -> None:
    counts = [
        ("deduped", "invalid", 400),      # the tester's batch: all refused, then "approved"
        ("committed", "committed", 93),   # 93 of 400 provisioned...
        ("committed", "invalid", 307),    # ...the rest refused
        ("validated", "valid", 5),        # passed, waiting for Approve
        ("uploaded", "uploaded", 7),
        ("staged", "staged", 3),
        ("staged", "valid", 2),           # already in the school: not staged
        ("committed", "failed", 1),
        ("rolled_back", "rolled_back", 15),
    ]
    assert migration._row_buckets(counts) == {
        "uploaded": 7, "validated": 5, "approved": 3, "provisioned": 93,
        "failed": 708, "skipped": 2, "rolled_back": 15,
    }


@dataclass
class Batch:
    id: str = "batch-1"
    status: str = "validated"
    source_system: str = "students_import_400"
    total_rows: int = 400
    uploaded_by: str | None = None
    file_name: str | None = "students_import_400.csv"


@pytest.fixture
def patched(monkeypatch):
    """The module's DB helpers replaced; returns (batch, rows, updates, logs)."""
    batch = Batch()
    rows: list[Row] = []
    updates: list[dict] = []
    logs: list[tuple[str, str]] = []

    class FakeBatchRepo:
        def __init__(self, _db):
            pass

        async def update(self, b, **kw):
            for k, v in kw.items():
                setattr(b, k, v)
            updates.append(kw)
            return b

    async def get_batch(_db, _id):
        return batch

    async def get_rows(_db, _id):
        return rows

    async def log(_db, _p, _b, action, summary):
        logs.append((action, summary))

    async def names(_db, _ids):
        return {}

    monkeypatch.setattr(migration, "_get_batch", get_batch)
    monkeypatch.setattr(migration, "_rows", get_rows)
    monkeypatch.setattr(migration, "MigrationBatchRepository", FakeBatchRepo)
    monkeypatch.setattr(migration, "_log", log)
    monkeypatch.setattr(migration, "_user_names", names)
    monkeypatch.setattr(migration, "_batch_out", lambda b, *_a: b)
    monkeypatch.setattr(migration, "active_school_id", lambda _p: "school-1")
    return batch, rows, updates, logs


@pytest.mark.asyncio
async def test_approve_refuses_a_batch_with_no_row_that_passed(patched) -> None:
    batch, rows, updates, _logs = patched
    rows += [Row("invalid", [f"bad guardian phone: 0000000{i:03d} (x)"]) for i in range(400)]
    with pytest.raises(AppError) as exc:
        await migration.dedupe_batch("batch-1", object(), db=None)
    msg = str(exc.value.message if hasattr(exc.value, "message") else exc.value)
    assert "none of the 400 rows passed validation" in msg
    assert "bad guardian phone (400 rows)" in msg
    # The batch stays where it was: not "deduped", not counted as Approved.
    assert batch.status == "validated" and not updates


# --------------------------------------------------------------------------- #
# BUG-171: Edit and Delete
# --------------------------------------------------------------------------- #
def test_a_batch_name_is_tidied_and_cannot_be_blank() -> None:
    assert BatchUpdate(source_system="  Class   8  intake ").source_system == "Class 8 intake"
    with pytest.raises(ValueError):
        BatchUpdate(source_system="   ")


@pytest.mark.asyncio
async def test_edit_renames_the_batch_and_logs_it(patched) -> None:
    batch, _rows, updates, logs = patched
    await migration.rename_batch("batch-1", BatchUpdate(source_system="April intake"), object(), db=None)
    assert batch.source_system == "April intake"
    assert updates == [{"source_system": "April intake"}]
    assert logs == [("renamed", "Renamed the batch students_import_400 -> April intake")]
    # Saving the same name changes and logs nothing.
    await migration.rename_batch("batch-1", BatchUpdate(source_system="April intake"), object(), db=None)
    assert len(updates) == 1 and len(logs) == 1


class Result:
    def __init__(self, value=None, rows=None):
        self.value, self.rows = value, rows or []

    def scalar_one(self):
        return self.value

    def scalar_one_or_none(self):
        return self.value

    def scalars(self):
        return self

    def all(self):
        return self.rows


@dataclass
class Session:
    """Answers the impact counts, and records every statement in order."""

    students: int = 0
    class_records: int = 0
    parents: int = 0
    sql: list[str] = field(default_factory=list)
    flushed_at: list[int] = field(default_factory=list)

    async def execute(self, stmt, params=None):
        q = str(stmt)
        self.sql.append(q)
        low = q.lower()
        if low.startswith("select count(distinct sg.guardian_id)"):
            return Result(self.parents)
        if low.startswith("select count(*) from students"):
            return Result(self.students)
        if low.startswith("select count(*) from student_enrollments"):
            return Result(self.class_records)
        if "select distinct sg.guardian_id" in low:
            return Result(rows=["g1"] if self.parents else [])
        return Result()

    async def flush(self):
        self.flushed_at.append(len(self.sql))


def _at(sql: list[str], needle: str) -> int:
    return next(i for i, s in enumerate(sql) if needle.lower() in s.lower())


@pytest.mark.asyncio
@pytest.mark.parametrize(("students", "class_records", "says"), [
    (93, 0, "93 students"), (0, 2, "2 past-session class records"), (1, 1, "1 student and 1 past-session class record"),
])
async def test_delete_is_refused_while_its_students_are_in_the_school(patched, students, class_records, says) -> None:
    batch, rows, _updates, logs = patched
    batch.status = "committed"
    rows += [Row("committed", student_id="s1")]
    db = Session(students=students, class_records=class_records, parents=1)
    with pytest.raises(migration.AppError) as err:
        await migration.delete_batch("batch-1", object(), db=db)
    assert says in str(err.value) and "Roll the batch back first" in str(err.value)
    # Nothing was removed or logged, and the row still points at its student.
    assert not [q for q in db.sql if q.lower().lstrip().startswith("delete")]
    assert logs == [] and rows[0].student_id == "s1"


@pytest.mark.asyncio
async def test_delete_of_a_batch_that_imported_nobody_removes_no_student(patched) -> None:
    batch, rows, _updates, logs = patched
    batch.status = "deduped"
    rows += [Row("invalid", ["bad guardian phone: 0000000001 (x)"])]
    db = Session()
    out = await migration.delete_batch("batch-1", object(), db=db)
    assert out.students == 0 and out.removed == []
    assert not [s for s in db.sql if "delete from students" in s.lower()]
    assert not [s for s in db.sql if "delete from student_enrollments" in s.lower()]
    assert "delete from migration_batches" in db.sql[-1].lower()
    assert logs == [("deleted", "Deleted the batch students_import_400 (400 rows)")]


@pytest.mark.asyncio
async def test_the_impact_is_what_delete_would_remove(patched) -> None:
    out = await migration.batch_impact("batch-1", object(), db=Session(students=12, class_records=0, parents=3))
    assert (out.rows, out.students, out.class_records, out.parents) == (400, 12, 0, 3)


def test_the_routes_are_there() -> None:
    have = {(m, r.path) for r in migration.router.routes for m in r.methods}
    for want in (("PATCH", "/api/erp/migration/batches/{batch_id}"),
                 ("DELETE", "/api/erp/migration/batches/{batch_id}"),
                 ("GET", "/api/erp/migration/batches/{batch_id}/impact"),
                 ("GET", "/api/erp/migration/summary")):
        assert want in have, want
