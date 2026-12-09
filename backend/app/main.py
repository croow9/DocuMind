from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.responses import PlainTextResponse
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest

from app.api.v1.auth import router as auth_router
from app.api.v1.conversations import router as conversations_router
from app.api.v1.documents import router as documents_router
from app.api.v1.my_web_profiles import router as my_web_profiles_router
from app.api.v1.site_usage import router as site_usage_router
from app.api.v1.site_usage import usage_metrics
from app.api.v1.web_profiles import router as web_profiles_router
from app.core.body_limit import MULTIPART_OVERHEAD_BYTES, BodySizeLimitMiddleware
from app.core.cache import build_cache
from app.core.config import settings
from app.core.logging import RequestLoggingMiddleware, configure_logging
from app.core.metrics import API_REGISTRY, HttpMetricsMiddleware
from app.db.session import engine
from app.ingestion.embedder import build_embedder
from app.messaging.producer import KafkaProducerManager
from app.rag.llm import build_chat_client
from app.rag.web_profiles import load_web_profiles
from app.services.web_search_service import (
    build_http_client,
    build_web_search_service,
)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    configure_logging("api")
    producer = KafkaProducerManager(bootstrap_servers=settings.kafka_bootstrap_servers)
    await producer.start()
    app.state.kafka_producer = producer
    # клиенты OpenAI держат пул соединений: создаём один раз, а не на каждый запрос
    app.state.embedder = build_embedder()
    app.state.chat_client = build_chat_client()
    # профили читаются и проверяются при запуске: ошибка в файле остановит его сразу
    app.state.web_profiles = load_web_profiles(settings.web_default_profile)
    http_client = build_http_client()
    # один кэш на всё приложение: его берут и поиск по интернету, и зависимости
    # запросов (ограничение частоты, кэш ответов)
    cache = build_cache()
    app.state.cache = cache
    app.state.web_search = build_web_search_service(
        app.state.embedder, http_client, cache
    )

    try:
        yield
    finally:
        try:
            await producer.stop()
        finally:
            try:
                await http_client.aclose()
            finally:
                try:
                    await cache.close()
                finally:
                    await engine.dispose()


app = FastAPI(lifespan=lifespan)
# тело запроса больше файла на запас под служебную часть multipart: см. BodySizeLimitMiddleware
app.add_middleware(
    BodySizeLimitMiddleware,
    max_bytes=settings.max_upload_bytes + MULTIPART_OVERHEAD_BYTES,
)
app.add_middleware(HttpMetricsMiddleware)
app.add_middleware(RequestLoggingMiddleware)

app.include_router(auth_router, prefix="/api/v1")
app.include_router(documents_router, prefix="/api/v1")
app.include_router(conversations_router, prefix="/api/v1")
app.include_router(web_profiles_router, prefix="/api/v1")
app.include_router(my_web_profiles_router, prefix="/api/v1")
app.include_router(site_usage_router, prefix="/api/v1")
app.add_api_route(
    "/metrics/usage", usage_metrics, methods=["GET"], include_in_schema=False
)


@app.get("/")
def health() -> dict[str, str]:
    return {"message": "I'm a live!"}


@app.get("/metrics", include_in_schema=False)
def metrics() -> Response:
    return Response(generate_latest(API_REGISTRY), media_type=CONTENT_TYPE_LATEST)


@app.exception_handler(500)
async def internal_error(request: Request, _exc: Exception) -> Response:
    return PlainTextResponse(
        "Internal Server Error",
        status_code=500,
        headers={"X-Request-ID": request.state.request_id},
    )
