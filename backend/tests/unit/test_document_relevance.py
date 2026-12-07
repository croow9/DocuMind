from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.schemas.search import RetrievedChunk
from app.services.search_service import SearchService


def fragment(content: str, similarity: float) -> RetrievedChunk:
    return RetrievedChunk(
        chunk_id=uuid4(),
        document_id=uuid4(),
        document_title="Руководство",
        heading_path=None,
        content=content,
        similarity=similarity,
    )


@pytest.mark.asyncio
async def test_http_status_question_refuses_a_selected_release_guide() -> None:
    embedder = AsyncMock()
    embedder.embed.return_value = [[1.0]]
    service = SearchService(AsyncMock(), embedder)
    owner = uuid4()
    wrong = fragment(
        "Проверьте API на стенде перед релизом. После ошибки откатите выкладку.", 0.79
    )
    service.repo = AsyncMock()
    service.repo.search_by_vector.return_value = [wrong]
    service.repo.search_by_text.return_value = []

    assert (
        await service.search(
            owner, "Что делать, если API вернул HTTP 429?", [wrong.document_id]
        )
        == []
    )


@pytest.mark.asyncio
async def test_http_status_can_be_found_by_its_code_in_the_library() -> None:
    embedder = AsyncMock()
    embedder.embed.return_value = [[1.0]]
    service = SearchService(AsyncMock(), embedder)
    right = fragment("При HTTP 429 используйте Retry-After.", 0.24)
    wrong = fragment("HTTP 503 означает, что сервис недоступен.", 0.8)
    service.repo = AsyncMock()
    service.repo.search_by_vector.return_value = [wrong, right]
    service.repo.search_by_text.side_effect = [[], [right]]

    assert await service.search(uuid4(), "Что делать при HTTP 429?") == [right]
