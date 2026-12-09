import logging
from time import perf_counter
from uuid import uuid4

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from structlog.contextvars import bound_contextvars, get_contextvars, merge_contextvars
from structlog.processors import JSONRenderer, TimeStamper, format_exc_info
from structlog.stdlib import (
    ExtraAdder,
    ProcessorFormatter,
    add_log_level,
    add_logger_name,
)
from structlog.typing import EventDict

from app.core.metrics import INTERNAL_HTTP_PATHS

logger = logging.getLogger(__name__)


def configure_logging(service: str) -> None:
    def add_service(_logger: object, _method: str, event: EventDict) -> EventDict:
        event["service"] = service
        return event

    handler = logging.StreamHandler()
    handler.setFormatter(
        ProcessorFormatter(
            foreign_pre_chain=[
                merge_contextvars,
                ExtraAdder(),
                add_log_level,
                add_logger_name,
                add_service,
                TimeStamper(fmt="iso"),
            ],
            processors=[
                ProcessorFormatter.remove_processors_meta,
                format_exc_info,
                JSONRenderer(ensure_ascii=False),
            ],
        )
    )
    root = logging.getLogger("app")
    root.setLevel(logging.INFO)
    root.handlers = [handler]
    root.propagate = False


def current_request_id() -> str | None:
    value = get_contextvars().get("request_id")
    return value if isinstance(value, str) else None


class RequestLoggingMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = uuid4().hex
        scope.setdefault("state", {})["request_id"] = request_id
        response_status: int | None = None

        async def send_with_request_id(message: Message) -> None:
            nonlocal response_status
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["X-Request-ID"] = request_id
                response_status = message["status"]
            await send(message)

        started_at = perf_counter()
        error_type = None
        with bound_contextvars(request_id=request_id):
            try:
                await self.app(scope, receive, send_with_request_id)
            except Exception as exc:
                if response_status is None:
                    response_status = 500
                error_type = type(exc).__name__
                raise
            finally:
                # Keep health check and scrape traffic out of the access log.
                if scope["path"] not in INTERNAL_HTTP_PATHS or error_type:
                    logger.log(
                        logging.ERROR if error_type else logging.INFO,
                        "http_request",
                        extra={
                            "method": scope["method"],
                            "route": getattr(scope.get("route"), "path", "unmatched"),
                            "status": response_status,
                            "duration_ms": round(
                                (perf_counter() - started_at) * 1000, 2
                            ),
                            "error_type": error_type,
                        },
                    )
