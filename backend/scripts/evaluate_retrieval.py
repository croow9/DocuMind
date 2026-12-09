"""Measure ranking of known documents via DocuMind's real upload and chat endpoints."""

import argparse
import json
import time
from pathlib import Path
from uuid import uuid4

import httpx
from pydantic import BaseModel, Field, model_validator

from app.rag.retrieval import TOP_K


class Document(BaseModel):
    id: str
    text: str


class Question(BaseModel):
    id: str
    question: str
    expected: list[str]


class Dataset(BaseModel):
    documents: list[Document] = Field(min_length=1)
    questions: list[Question] = Field(min_length=1)

    @model_validator(mode="after")
    def check_references(self) -> "Dataset":
        ids = {document.id for document in self.documents}
        if len(ids) != len(self.documents):
            raise ValueError("ID документов должны быть уникальными")
        if len({question.id for question in self.questions}) != len(self.questions):
            raise ValueError("ID вопросов должны быть уникальными")
        for question in self.questions:
            if not set(question.expected) <= ids:
                raise ValueError(f"{question.id}: ссылка на неизвестный документ")
        return self


def login(client: httpx.Client) -> None:
    email = f"documind-eval-{uuid4().hex}@example.com"
    password = uuid4().hex
    client.post(
        "/auth/register", json={"email": email, "password": password}
    ).raise_for_status()
    response = client.post(
        "/auth/login", data={"username": email, "password": password}
    )
    response.raise_for_status()
    client.headers["Authorization"] = f"Bearer {response.json()['access_token']}"


def upload_corpus(client: httpx.Client, dataset: Dataset) -> dict[str, str]:
    documents: dict[str, str] = {}
    for document in dataset.documents:
        response = client.post(
            "/documents/upload",
            files={
                "file": (f"{document.id}.md", document.text.encode(), "text/markdown")
            },
        )
        response.raise_for_status()
        documents[response.json()["id"]] = document.id

    pending = set(documents)
    deadline = time.monotonic() + 60
    while pending and time.monotonic() < deadline:
        for document_id in sorted(pending):
            response = client.get(f"/documents/{document_id}")
            response.raise_for_status()
            state = response.json()
            if state["status"] == "failed":
                raise RuntimeError(f"{documents[document_id]}: {state['error']}")
            if state["status"] == "ready":
                pending.remove(document_id)
        if pending:
            time.sleep(0.25)
    if pending:
        raise RuntimeError(
            f"Индексация не завершилась: {[documents[key] for key in sorted(pending)]}"
        )
    return documents


def rank_documents(
    client: httpx.Client, question: str, documents: dict[str, str]
) -> list[str]:
    conversation = client.post("/conversations")
    conversation.raise_for_status()
    url = f"/conversations/{conversation.json()['id']}/messages"
    ranking: list[str] | None = None
    with client.stream("POST", url, json={"question": question}) as response:
        if response.is_error:
            response.read()
        response.raise_for_status()
        event = ""
        for line in response.iter_lines():
            if line.startswith("event:"):
                event = line.removeprefix("event:").strip()
            elif line.startswith("data:"):
                data = json.loads(line.removeprefix("data:"))
                if event == "sources":
                    ranking = list(
                        dict.fromkeys(
                            documents[source["document_id"]] for source in data
                        )
                    )
                elif event == "error":
                    raise RuntimeError(data["detail"])
                elif event == "done" and ranking is not None:
                    return ranking
    raise RuntimeError("Ответ завершился без списка источников или события done")


def report(
    dataset: Dataset, client: httpx.Client, documents: dict[str, str], top_k: int
) -> None:
    ranks: list[int | None] = []
    negatives: list[bool] = []
    for case in dataset.questions:
        ranking = rank_documents(client, case.question, documents)
        expected = set(case.expected)
        if not expected:
            negatives.append(not ranking)
            result = "корректный отказ" if not ranking else "лишние источники"
        else:
            rank = next(
                (
                    index
                    for index, name in enumerate(ranking, start=1)
                    if name in expected
                ),
                None,
            )
            ranks.append(rank)
            result = "нет совпадения" if rank is None else f"место {rank}"
        print(
            f"{case.id:<20} {result:<20} топ-{top_k}: {', '.join(ranking[:top_k]) or '—'}",
            flush=True,
        )

    if ranks:
        for k in sorted({1, min(3, top_k), top_k}):
            hits = sum(rank is not None and rank <= k for rank in ranks)
            print(f"Hit@{k}: {hits}/{len(ranks)} ({hits / len(ranks):.1%})")
        reciprocal = sum(
            1 / rank for rank in ranks if rank is not None and rank <= top_k
        )
        print(f"MRR@{top_k}: {reciprocal / len(ranks):.3f}")
    if negatives:
        print(
            f"Без подходящих документов: {sum(negatives)}/{len(negatives)} корректных отказов"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://localhost:8081")
    parser.add_argument(
        "--dataset",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "eval/retrieval.json",
    )
    parser.add_argument("--top-k", type=int, choices=range(1, TOP_K + 1), default=5)
    args = parser.parse_args()
    dataset = Dataset.model_validate_json(args.dataset.read_text(encoding="utf-8"))
    try:
        with httpx.Client(
            base_url=args.base_url.rstrip("/") + "/api/v1", timeout=60, trust_env=False
        ) as client:
            login(client)
            documents = upload_corpus(client, dataset)
            report(dataset, client, documents, args.top_k)
    except httpx.HTTPStatusError as exc:
        parser.exit(1, f"HTTP {exc.response.status_code}: {exc.response.text}\n")
    except (httpx.RequestError, RuntimeError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
