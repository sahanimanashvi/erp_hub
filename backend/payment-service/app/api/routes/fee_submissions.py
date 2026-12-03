"""Fee submission forms.

A parent fills a short form after paying and sends it to the fee department; the
department (FEE_MANAGE) reads every submission for the school, a parent reads
their own. Self-contained — no cross-service calls.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from skolar_common.exceptions import ForbiddenError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.models import FeeSubmission
from app.repositories import FeeSubmissionRepository
from app.schemas import FeeSubmissionCreate, FeeSubmissionOut

router = APIRouter(prefix="/api/payments/fee-submissions", tags=["fee-submissions"])

_read = require(Permission.FEE_READ)


@router.post("", response_model=FeeSubmissionOut, status_code=status.HTTP_201_CREATED)
async def create_submission(
    body: FeeSubmissionCreate,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> FeeSubmissionOut:
    row = await FeeSubmissionRepository(db).create(
        school_id=active_school_id(principal),
        submitted_by=principal.user_id,
        status="new",
        **body.model_dump(),
    )
    return FeeSubmissionOut.model_validate(_ser(row))


@router.get("", response_model=Page[FeeSubmissionOut])
async def list_submissions(
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[FeeSubmissionOut]:
    repo = FeeSubmissionRepository(db)
    order = FeeSubmission.created_at.desc()
    # The fee department sees everything; a parent sees only what they submitted.
    if principal.has(Permission.FEE_MANAGE):
        rows, total = await repo.list_paginated(limit=pg.limit, offset=pg.offset, order_by=order)
    else:
        rows, total = await repo.list_paginated(
            limit=pg.limit, offset=pg.offset, order_by=order, submitted_by=principal.user_id
        )
    return Page.create([FeeSubmissionOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.patch("/{submission_id}", response_model=FeeSubmissionOut)
async def update_status(
    submission_id: str,
    principal: Principal = Depends(require(Permission.FEE_MANAGE)),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    new_status: str = "acknowledged",
) -> FeeSubmissionOut:
    repo = FeeSubmissionRepository(db)
    row = await repo.get(submission_id)
    if row is None:
        raise NotFoundError("Submission not found")
    if new_status not in ("new", "acknowledged", "resolved"):
        raise ForbiddenError("Invalid status")
    await repo.update(row, status=new_status)
    return FeeSubmissionOut.model_validate(_ser(row))
