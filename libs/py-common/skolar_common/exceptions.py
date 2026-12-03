"""App exception hierarchy + FastAPI handlers producing a consistent error shape.

All error responses share the envelope:
    {"error": {"code": "not_found", "message": "...", "details": {...}}}
"""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI, Request, status
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class AppError(Exception):
    status_code: int = status.HTTP_400_BAD_REQUEST
    code: str = "bad_request"

    def __init__(self, message: str, *, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.details = details or {}


class NotFoundError(AppError):
    status_code = status.HTTP_404_NOT_FOUND
    code = "not_found"


class ValidationError(AppError):
    """A well-formed request carrying a value the domain refuses.

    Distinct from FastAPI's own ``RequestValidationError``, which fires when the
    body does not match the schema. This is for the rules a schema cannot state:
    a mark above the paper's maximum, an exam ending before it starts,
    attendance dated next Christmas. Those reached the database and were stored
    (150 out of 100 persisted as 150.00) or crashed the handler (a mark of -5
    returned a 500), because there was no exception between "the JSON parsed"
    and "the row was written".

    Answers 422, matching the schema-level failures, so a client has one status
    to handle for "you sent something we can't accept".
    """

    # UNPROCESSABLE_CONTENT is the current spelling; the ENTITY alias is
    # deprecated and warns on access. Read at class-definition time, so the old
    # name would have warned on every import of this module rather than only
    # when an error was raised. Same 422 either way.
    status_code = status.HTTP_422_UNPROCESSABLE_CONTENT
    code = "validation_error"


class ConflictError(AppError):
    status_code = status.HTTP_409_CONFLICT
    code = "conflict"


class UnauthorizedError(AppError):
    status_code = status.HTTP_401_UNAUTHORIZED
    code = "unauthorized"


class ForbiddenError(AppError):
    status_code = status.HTTP_403_FORBIDDEN
    code = "forbidden"


class TooManyRequestsError(AppError):
    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    code = "rate_limited"


def _envelope(
    code: str, message: str, request_id: str | None, details: dict[str, Any] | None = None
) -> dict:
    return {
        "error": {
            "code": code,
            "message": message,
            "request_id": request_id,
            "details": details or {},
        }
    }


def _request_id(request: Request) -> str | None:
    return getattr(request.state, "request_id", None)


def register_exception_handlers(app: FastAPI) -> None:
    import structlog

    log = structlog.get_logger("errors")

    @app.exception_handler(AppError)
    async def _app_error(request: Request, exc: AppError) -> JSONResponse:
        headers = {}
        # Rate-limit errors carry a retry hint.
        if "retry_after" in exc.details:
            headers["Retry-After"] = str(exc.details["retry_after"])
        return JSONResponse(
            status_code=exc.status_code,
            content=_envelope(exc.code, exc.message, _request_id(request), exc.details),
            headers=headers,
        )

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        # `exc.errors()` is not always JSON-serialisable. When a field_validator
        # or model_validator rejects a value, pydantic puts the raised exception
        # OBJECT into the error's `ctx`, and serialising that threw — so the 422
        # became a 500 and the caller was told "An unexpected error occurred"
        # instead of what was wrong with their input. Schema-level failures (a
        # bad type, a too-long string) carry no `ctx` and were unaffected, which
        # is why this only showed up on endpoints with a custom rule.
        errors = []
        for err in exc.errors():
            err = dict(err)
            ctx = err.get("ctx")
            if isinstance(ctx, dict):
                err["ctx"] = {k: str(v) for k, v in ctx.items()}
            if "input" in err and not isinstance(err["input"], (str, int, float, bool, type(None))):
                err["input"] = str(err["input"])
            errors.append(err)

        # Lead with the first field's own message rather than a generic line.
        # These are written to be read by the person who typed the value —
        # "Enter a phone number using digits, spaces, + - ( ) only" tells them
        # what to change; "Request validation failed" does not.
        first = errors[0] if errors else None
        message = "Request validation failed"
        if first and first.get("msg"):
            field = ".".join(str(p) for p in first.get("loc", ()) if p != "body")
            detail = str(first["msg"]).removeprefix("Value error, ")
            message = f"{field}: {detail}" if field else detail

        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content=_envelope("validation_error", message,
                              _request_id(request),
                              # Encoded as well: ``ctx`` can also hold a Decimal (``Field(gt=0)``
                              # on a money amount) or a date bound, which str()-ing only the
                              # ctx dict above does not reach in every shape.
                              {"errors": jsonable_encoder(errors, custom_encoder={Exception: str})}),
        )

    from sqlalchemy.exc import IntegrityError

    @app.exception_handler(IntegrityError)
    async def _integrity(request: Request, exc: IntegrityError) -> JSONResponse:
        # A unique/foreign-key violation is a client conflict, not a 500.
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content=_envelope("conflict", "This record conflicts with an existing one",
                              _request_id(request)),
        )

    from sqlalchemy.exc import DBAPIError

    @app.exception_handler(DBAPIError)
    async def _bad_identifier(request: Request, exc: DBAPIError) -> JSONResponse:
        # asyncpg raises "invalid UUID '…'" while BINDING a malformed id to a uuid
        # column, and SQLAlchemy re-raises it wrapped as a DBAPIError — so it comes
        # from under the ORM, long after any validation layer could have caught it,
        # and a typo'd or stale URL answered 500. It is a client error: no row can
        # have that id, so say 404.
        #
        # Matched on the message, because every other DBAPIError is a genuine
        # database fault that must keep reaching the 500 handler below.
        # IntegrityError is a DBAPIError too, but its own handler above is more
        # specific and still wins.
        if "invalid UUID" in str(exc):
            return JSONResponse(
                status_code=status.HTTP_404_NOT_FOUND,
                content=_envelope("not_found", "No such record", _request_id(request)),
            )
        log.exception("database_error")
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content=_envelope("internal_error", "An unexpected error occurred",
                              _request_id(request)),
        )

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception) -> JSONResponse:
        # Never leak internals to the client; the full traceback goes to logs only.
        log.exception("unhandled_exception")
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content=_envelope("internal_error", "An unexpected error occurred",
                              _request_id(request)),
        )
