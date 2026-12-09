import asyncio
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response, status
from prometheus_client import CONTENT_TYPE_LATEST, CollectorRegistry, generate_latest
from prometheus_client.core import CounterMetricFamily, GaugeMetricFamily
from pydantic import BaseModel, ConfigDict
from sqlalchemy.exc import SQLAlchemyError

from app.api.deps import CacheDep, SessionDep
from app.api.rate_limit import MINUTE, RateLimit, client_ip
from app.repositories.site_usage_repo import SiteUsage, SiteUsageRepository

router = APIRouter(prefix="/analytics", tags=["Site analytics"])
visit_limit = RateLimit("site-visit", 120, MINUTE, "статистика посещений")


class Visit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    visitor_id: UUID


@router.post("/visits", status_code=status.HTTP_204_NO_CONTENT)
async def record_visit(
    payload: Visit, request: Request, db: SessionDep, cache: CacheDep
) -> None:
    await visit_limit.check(cache, client_ip(request))
    await SiteUsageRepository(db).record_visit(payload.visitor_id)
    await db.commit()


class SiteUsageCollector:
    def __init__(self, usage: SiteUsage) -> None:
        self.usage = usage

    def collect(self) -> list[GaugeMetricFamily | CounterMetricFamily]:
        return [
            GaugeMetricFamily(
                "documind_site_visitors",
                "Distinct browsers recorded since collection began.",
                value=self.usage.visitors,
            ),
            GaugeMetricFamily(
                "documind_site_visitors_today",
                "Distinct browsers seen on the current UTC date.",
                value=self.usage.visitors_today,
            ),
            GaugeMetricFamily(
                "documind_site_accounts",
                "Registered accounts currently present in the database.",
                value=self.usage.accounts,
            ),
            CounterMetricFamily(
                "documind_site_questions_total",
                "Questions saved to the chat, including those later deleted.",
                value=self.usage.questions,
            ),
        ]


async def usage_metrics(db: SessionDep) -> Response:
    try:
        async with asyncio.timeout(3):
            usage = await SiteUsageRepository(db).read()
    except (SQLAlchemyError, OSError, TimeoutError) as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Статистика сайта недоступна"
        ) from exc

    registry = CollectorRegistry()
    registry.register(SiteUsageCollector(usage))
    return Response(generate_latest(registry), media_type=CONTENT_TYPE_LATEST)
