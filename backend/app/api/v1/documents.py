import asyncio
from typing import Annotated
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from pypdf.errors import PdfReadError

from app.api.deps import ProducerDep, SessionDep, UserDep
from app.api.rate_limit import UPLOAD_PER_MINUTE
from app.ingestion.parser import locate_pdf_quote
from app.repositories.chunk_repo import ChunkRepository
from app.schemas.document import DocumentCreate, DocumentRead, SourceFragment
from app.services.document_service import DocumentService

router = APIRouter(prefix="/documents", tags=["Documents"])
PRIVATE_PREVIEW_HEADERS = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
}


class PdfPreview(BaseModel):
    quote: str | None = Field(default=None, max_length=800)


@router.post(
    "",
    response_model=DocumentRead,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(UPLOAD_PER_MINUTE)],
)
async def create_document(
    payload: DocumentCreate, producer: ProducerDep, user: UserDep, db: SessionDep
) -> DocumentRead:
    """Документ по ссылке. Частота ограничена на пользователя: сверх лимита 429 с `Retry-After`."""
    service = DocumentService(db)
    document = await service.create_from_url(user, payload)
    await service.request_indexing(document, producer)
    return DocumentRead.model_validate(document)


@router.post(
    "/upload",
    response_model=DocumentRead,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(UPLOAD_PER_MINUTE)],
)
async def upload_document(
    producer: ProducerDep,
    file: UploadFile,
    user: UserDep,
    db: SessionDep,
) -> DocumentRead:
    """Загрузка файла. Частота ограничена на пользователя: сверх лимита 429 с `Retry-After`."""
    service = DocumentService(db)
    document = await service.create_from_file(user, file)
    await service.request_indexing(document, producer)
    return DocumentRead.model_validate(document)


@router.get("", response_model=list[DocumentRead])
async def list_documents(
    user: UserDep,
    db: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[DocumentRead]:
    service = DocumentService(db)
    documents = await service.list_documents(user, limit=limit, offset=offset)
    return [DocumentRead.model_validate(d) for d in documents]


@router.get("/{document_id}", response_model=DocumentRead)
async def get_document(
    document_id: UUID, user: UserDep, db: SessionDep
) -> DocumentRead:
    service = DocumentService(db)
    document = await service.get(user, document_id)
    return DocumentRead.model_validate(document)


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(document_id: UUID, user: UserDep, db: SessionDep) -> None:
    service = DocumentService(db)
    await service.delete(user, document_id)


@router.get("/{document_id}/text", response_class=FileResponse)
async def preview_text(
    document_id: UUID, user: UserDep, db: SessionDep
) -> FileResponse:
    path = await DocumentService(db).text_file(user, document_id)
    await db.close()
    return FileResponse(path, media_type="text/plain", headers=PRIVATE_PREVIEW_HEADERS)


@router.get("/{document_id}/fragments")
async def list_source_fragments(
    document_id: UUID,
    response: Response,
    user: UserDep,
    db: SessionDep,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[SourceFragment]:
    await DocumentService(db).get(user, document_id)
    fragments = await ChunkRepository(db).list_fragments(document_id, limit, offset)
    response.headers["Cache-Control"] = "private, no-store"
    return [SourceFragment.model_validate(fragment) for fragment in fragments]


@router.get("/{document_id}/fragments/{chunk_id}")
async def read_source_context(
    document_id: UUID, chunk_id: UUID, response: Response, user: UserDep, db: SessionDep
) -> list[SourceFragment]:
    await DocumentService(db).get(user, document_id)
    fragments = await ChunkRepository(db).adjacent_fragments(document_id, chunk_id)
    if not fragments:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Фрагмент источника недоступен")
    response.headers["Cache-Control"] = "private, no-store"
    return [SourceFragment.model_validate(fragment) for fragment in fragments]


@router.post("/{document_id}/pdf", response_class=FileResponse)
async def preview_pdf(
    document_id: UUID, payload: PdfPreview, user: UserDep, db: SessionDep
) -> FileResponse:
    path = await DocumentService(db).pdf_file(user, document_id)
    await db.close()
    headers = PRIVATE_PREVIEW_HEADERS.copy()
    if payload.quote:
        try:
            page = await asyncio.to_thread(locate_pdf_quote, path, payload.quote)
        except PdfReadError:
            page = None
        if page:
            headers["X-PDF-Page"] = str(page)
    return FileResponse(path, media_type="application/pdf", headers=headers)
