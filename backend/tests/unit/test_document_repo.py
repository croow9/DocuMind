from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

from app.models.document import DocumentStatus
from app.repositories.document_repo import DocumentRepository

OWNER_ID = uuid4()


def make_repo(
    count: int, latest: datetime | None
) -> tuple[DocumentRepository, AsyncMock]:
    session = AsyncMock()
    session.execute.return_value = MagicMock()
    session.execute.return_value.one.return_value = (count, latest)
    return DocumentRepository(session), session


async def test_without_ready_documents_there_is_no_fingerprint() -> None:
    repo, _ = make_repo(0, None)

    assert await repo.library_fingerprint(OWNER_ID) is None


async def test_the_fingerprint_is_the_count_and_the_latest_update() -> None:
    latest = datetime(2026, 1, 2, 10, 30, 15, 123456, tzinfo=UTC)
    repo, _ = make_repo(3, latest)

    assert await repo.library_fingerprint(OWNER_ID) == (
        "3:2026-01-02T10:30:15.123456+00:00"
    )


async def test_the_fingerprint_changes_when_either_number_changes() -> None:
    base = datetime(2026, 1, 2, tzinfo=UTC)
    later = datetime(2026, 1, 3, tzinfo=UTC)

    prints = {
        await make_repo(3, base)[0].library_fingerprint(OWNER_ID),
        await make_repo(2, base)[0].library_fingerprint(OWNER_ID),  # удалили документ
        await make_repo(3, later)[0].library_fingerprint(OWNER_ID),  # заменили документ
    }

    assert len(prints) == 3


async def test_only_the_owners_ready_documents_are_counted() -> None:
    # от этого запроса зависит, не увидит ли кэш чужие документы или недоиндексированные
    repo, session = make_repo(1, datetime(2026, 1, 2, tzinfo=UTC))

    await repo.library_fingerprint(OWNER_ID)

    [call] = session.execute.await_args_list
    statement = call.args[0]
    text = str(statement)
    assert "documents.owner_id = " in text
    assert "documents.status = " in text
    assert "count" in text.lower()
    assert "max(documents.updated_at)" in text
    values = list(statement.compile().params.values())
    assert OWNER_ID in values
    assert DocumentStatus.READY in values
