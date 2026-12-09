from time import perf_counter

from prometheus_client import CollectorRegistry, Counter, Gauge, Histogram
from prometheus_client.process_collector import ProcessCollector
from starlette.types import ASGIApp, Message, Receive, Scope, Send

API_REGISTRY = CollectorRegistry()
WORKER_REGISTRY = CollectorRegistry()
ProcessCollector(registry=API_REGISTRY)
ProcessCollector(registry=WORKER_REGISTRY)

HTTP_REQUESTS = Counter(
    "documind_http_requests_total",
    "HTTP responses by route, method and status.",
    ("route", "method", "status"),
    registry=API_REGISTRY,
)
HTTP_DURATION = Histogram(
    "documind_http_duration_seconds",
    "HTTP request duration, including streaming.",
    ("route", "method"),
    buckets=(0.01, 0.05, 0.1, 0.25, 0.5, 1, 3, 10, 30, 60, 120, 300),
    registry=API_REGISTRY,
)

CHAT_BUCKETS = (0.05, 0.2, 0.5, 1, 3, 5, 10, 20, 45, 90, 180, 300)
CHAT_STREAMS = Counter(
    "documind_chat_streams_total",
    "Completed or interrupted chat streams.",
    ("mode", "cache", "outcome"),
    registry=API_REGISTRY,
)
CHAT_ACTIVE = Gauge(
    "documind_chat_active",
    "Chat streams currently in progress.",
    ("mode",),
    registry=API_REGISTRY,
)
CHAT_FIRST_TEXT = Histogram(
    "documind_chat_first_text_seconds",
    "Server time from request start to first non-empty answer text.",
    ("mode", "cache"),
    buckets=CHAT_BUCKETS,
    registry=API_REGISTRY,
)
CHAT_DURATION = Histogram(
    "documind_chat_duration_seconds",
    "Server time from request start to chat stream completion.",
    ("mode", "cache", "outcome"),
    buckets=CHAT_BUCKETS,
    registry=API_REGISTRY,
)
CHAT_STAGE = Histogram(
    "documind_chat_stage_seconds",
    "Time spent retrieving documents, searching the web or generating the answer.",
    ("stage",),
    buckets=CHAT_BUCKETS,
    registry=API_REGISTRY,
)

INDEX_JOBS = Counter(
    "documind_index_jobs_total",
    "Ingestion messages processed by the worker.",
    ("outcome",),
    registry=WORKER_REGISTRY,
)
INDEX_DURATION = Histogram(
    "documind_index_duration_seconds",
    "Ingestion time, including wait between retries.",
    ("outcome",),
    buckets=(0.1, 0.5, 1, 3, 5, 10, 30, 60, 120, 300, 600),
    registry=WORKER_REGISTRY,
)
INDEX_ACTIVE = Gauge(
    "documind_index_active",
    "Ingestion messages currently being processed.",
    registry=WORKER_REGISTRY,
)
INDEX_RETRIES = Counter(
    "documind_index_retries_total",
    "Additional attempts to index a document.",
    registry=WORKER_REGISTRY,
)
INDEX_DLQ = Counter(
    "documind_index_dlq_total",
    "Ingestion messages published to the dead-letter queue.",
    registry=WORKER_REGISTRY,
)

_HTTP_METHODS = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"})
INTERNAL_HTTP_PATHS = frozenset(
    {"/", "/metrics", "/metrics/", "/metrics/usage", "/metrics/usage/"}
)


class ChatObservation:
    def __init__(self, mode: str, cache: str, started_at: float) -> None:
        self.mode = mode
        self.cache = cache
        self.started_at = started_at
        self.outcome = "cancelled"
        self.first_text_seen = False
        CHAT_ACTIVE.labels(mode).inc()

    def first_text(self) -> None:
        if not self.first_text_seen:
            self.first_text_seen = True
            CHAT_FIRST_TEXT.labels(self.mode, self.cache).observe(
                perf_counter() - self.started_at
            )

    def finish(self) -> None:
        labels = self.mode, self.cache, self.outcome
        CHAT_ACTIVE.labels(self.mode).dec()
        CHAT_STREAMS.labels(*labels).inc()
        CHAT_DURATION.labels(*labels).observe(perf_counter() - self.started_at)


class HttpMetricsMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["path"] in INTERNAL_HTTP_PATHS:
            await self.app(scope, receive, send)
            return

        started_at = perf_counter()
        state = scope.setdefault("state", {})
        state["metrics_started_at"] = started_at
        status: int | None = None

        async def record_response(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        try:
            await self.app(scope, receive, record_response)
        except Exception:
            if status is None:
                status = 500
            raise
        finally:
            # The request lifetime includes the SSE producer's teardown on disconnect.
            if observation := state.get("chat_observation"):
                observation.finish()
            if status is not None:
                route = getattr(scope.get("route"), "path", "unmatched")
                method = scope["method"]
                method = method if method in _HTTP_METHODS else "OTHER"
                HTTP_REQUESTS.labels(route, method, status).inc()
                HTTP_DURATION.labels(route, method).observe(perf_counter() - started_at)
