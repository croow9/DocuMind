from datetime import date
from uuid import UUID

from sqlalchemy import BigInteger, CheckConstraint, Date, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class SiteVisitorORM(Base):
    __tablename__ = "site_visitors"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    last_seen_on: Mapped[date] = mapped_column(Date, index=True)


class SiteCounterORM(Base):
    __tablename__ = "site_counters"
    __table_args__ = (
        CheckConstraint("value >= 0", name="ck_site_counters_nonnegative"),
    )

    name: Mapped[str] = mapped_column(String(32), primary_key=True)
    value: Mapped[int] = mapped_column(BigInteger)
