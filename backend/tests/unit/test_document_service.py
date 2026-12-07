from pathlib import Path
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from aiokafka.errors import KafkaConnectionError
from fastapi import HTTPException

from app.messaging.topics import IngestionTopics
from app.models import DocumentORM, UserORM
from app.models.document import DocumentStatus, SourceType
from app.services.document_service import DocumentService


def make_document() -> DocumentORM:
    # объект создаётся в памяти, без базы: нужны только id и статус
    return DocumentORM(id=uuid4(), status=DocumentStatus.PENDING)


async def test_request_indexing_sends_event_and_keeps_document_pending() -> None:
    session = AsyncMock()
    producer = AsyncMock()
    document = make_document()

    await DocumentService(session).request_indexing(document, producer)

    producer.send.assert_awaited_once()
    assert producer.send.await_args.args[0] == IngestionTopics.REQUESTED
    assert producer.send.await_args.kwargs["key"] == str(document.id)
    assert document.status is DocumentStatus.PENDING
    session.commit.assert_not_awaited()


async def test_request_indexing_marks_document_failed_when_kafka_is_down() -> None:
    session = AsyncMock()
    producer = AsyncMock()
    producer.send.side_effect = KafkaConnectionError("брокер недоступен")
    document = make_document()

    with pytest.raises(HTTPException) as exc_info:
        await DocumentService(session).request_indexing(document, producer)

    assert exc_info.value.status_code == 503
    assert document.status is DocumentStatus.FAILED
    assert document.error
    session.commit.assert_awaited_once()


async def test_text_preview_resolves_original_upload_for_owner(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    owner = UserORM(id=uuid4())
    document = DocumentORM(
        id=uuid4(), source_type=SourceType.UPLOAD, original_filename="README.MD"
    )
    path = tmp_path / f"{document.id}.md"
    path.write_text("# Текст", encoding="utf-8")
    monkeypatch.setattr("app.ingestion.storage.DATA_DIR", tmp_path)
    service = DocumentService(AsyncMock())
    service.repo = AsyncMock()
    service.repo.get_by_id.return_value = document

    assert await service.text_file(owner, document.id) == path
    service.repo.get_by_id.assert_awaited_once_with(document.id, owner.id)


async def test_text_preview_cannot_read_a_file_without_an_owned_record(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    document_id = uuid4()
    owner = UserORM(id=uuid4())
    (tmp_path / f"{document_id}.txt").write_text("Private", encoding="utf-8")
    monkeypatch.setattr("app.ingestion.storage.DATA_DIR", tmp_path)
    service = DocumentService(AsyncMock())
    service.repo = AsyncMock()
    service.repo.get_by_id.return_value = None

    with pytest.raises(HTTPException) as error:
        await service.text_file(owner, document_id)

    assert error.value.status_code == 404
    service.repo.get_by_id.assert_awaited_once_with(document_id, owner.id)
