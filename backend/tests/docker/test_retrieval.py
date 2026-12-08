import pytest
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.config import settings
from app.ingestion.embedder import FakeEmbedder
from app.models import ChunkORM, DocumentORM, UserORM
from app.models.document import DocumentStatus, SourceType
from app.repositories.chunk_repo import ChunkRepository

pytestmark = pytest.mark.docker


async def test_real_postgres_retrieval_respects_owner_status_and_scope(
    postgres_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "embedding_dimensions", 1536)
    embedder = FakeEmbedder()
    text = "Индексация документов требуется перед поиском."
    unrelated = "Модуль оплаты формирует отчёт."
    engine = create_async_engine(postgres_url)

    try:
        async with AsyncSession(engine) as session:
            owner = UserORM(email="owner@retrieval.test", hashed_password="test-hash")
            other = UserORM(email="other@retrieval.test", hashed_password="test-hash")
            session.add_all([owner, other])
            await session.flush()
            documents = [
                DocumentORM(
                    owner_id=user.id,
                    title=title,
                    source_type=SourceType.UPLOAD,
                    status=status,
                )
                for user, title, status in (
                    (owner, "Совпадение", DocumentStatus.READY),
                    (owner, "Другая тема", DocumentStatus.READY),
                    (owner, "Ещё обрабатывается", DocumentStatus.PENDING),
                    (other, "Чужой документ", DocumentStatus.READY),
                )
            ]
            session.add_all(documents)
            await session.flush()
            texts = [text, unrelated, text, text]
            vectors = await embedder.embed(texts)
            repository = ChunkRepository(session)
            await repository.create_all(
                [
                    ChunkORM(
                        document_id=document.id,
                        ordinal=0,
                        content=content,
                        embedding=vector,
                    )
                    for document, content, vector in zip(
                        documents, texts, vectors, strict=True
                    )
                ]
            )

            vector_matches = await repository.search_by_vector(
                vectors[0], owner.id, None, 10
            )
            assert [match.document_id for match in vector_matches] == [
                documents[0].id,
                documents[1].id,
            ]
            assert vector_matches[0].similarity == pytest.approx(1.0)

            # The stored document says «индексация» and the question uses a different word form.
            text_matches = await repository.search_by_text(
                "индексации", owner.id, None, 10
            )
            assert [match.document_id for match in text_matches] == [documents[0].id]

            foreign_scope = [documents[2].id, documents[3].id]
            assert not await repository.search_by_vector(
                vectors[0], owner.id, foreign_scope, 10
            )
            assert not await repository.search_by_text(
                "индексации", owner.id, foreign_scope, 10
            )
    finally:
        await engine.dispose()
