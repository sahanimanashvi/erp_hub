"""payment-service entrypoint.

Module 16: Payments — a fee catalog, student invoices, and payment transactions
with derived invoice status + a collection summary. School-scoped (RLS). The
'online' method simulates an instant-success gateway; a real provider slots in
behind the pay endpoint.
"""

from skolar_common.app_factory import create_app
from skolar_common.database import create_engine, create_session_factory
from skolar_common.health import build_health_router
from skolar_common.redis import create_redis

from app.api import deps
from app.api.routes import college_fees, fee_advance, group_fees, fee_cheques, fee_config, fee_estimate, fee_hostel, fee_imprest, fee_reports, fee_submissions, fees, payments
from app.settings import get_settings

settings = get_settings()

engine = create_engine(settings.database_url)
session_factory = create_session_factory(engine)
redis_client = create_redis(settings.redis_url)

deps.configure(session_factory=session_factory)


async def _shutdown() -> None:
    await engine.dispose()
    await redis_client.aclose()


app = create_app(settings=settings, version="0.16.0", on_shutdown=_shutdown,
                 redis=redis_client)
app.include_router(
    build_health_router(service_name=settings.service_name, version="0.16.0",
                        engine=engine, redis_client=redis_client)
)
app.include_router(fees.router)
app.include_router(fee_config.router)
app.include_router(fee_estimate.router)
app.include_router(fee_reports.router)
app.include_router(fee_cheques.router)
app.include_router(fee_advance.router)
app.include_router(fee_imprest.router)
app.include_router(fee_hostel.router)
app.include_router(college_fees.router)
app.include_router(group_fees.router)
app.include_router(payments.router)
app.include_router(fee_submissions.router)


@app.get("/", tags=["meta"])
async def root() -> dict:
    return {"service": settings.service_name, "status": "running", "docs": "/docs"}
