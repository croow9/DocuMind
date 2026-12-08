import base64
import hashlib
from collections.abc import Iterator
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from pydantic import SecretStr
from starlette.testclient import TestClient

from app.api.deps import get_cache
from app.core.cache import InMemoryCache
from app.core.config import settings
from app.db.session import get_db
from app.main import app
from app.schemas.auth import OAuthProvider, OAuthSession

ORIGIN = "https://workspace.example.com"
OAUTH = "/api/v1/auth/oauth"


class OAuthTestAccounts:
    def __init__(self, _db: object) -> None:
        pass

    async def sign_in_with_provider(
        self, provider: OAuthProvider, subject: str, email: str
    ) -> OAuthSession:
        return OAuthSession(email=email, access_token=f"local:{provider}:{subject}")


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setattr(settings, "oauth_public_origin", ORIGIN)
    monkeypatch.setattr(settings, "google_oauth_client_id", "google-test")
    monkeypatch.setattr(settings, "google_oauth_client_secret", SecretStr("secret"))
    monkeypatch.setattr(settings, "github_oauth_client_id", "github-test")
    monkeypatch.setattr(settings, "github_oauth_client_secret", SecretStr("secret"))
    monkeypatch.setattr("app.api.v1.auth.AuthService", OAuthTestAccounts)
    cache = InMemoryCache()
    app.dependency_overrides[get_cache] = lambda: cache
    app.dependency_overrides[get_db] = object
    yield TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})
    app.dependency_overrides.clear()


@pytest.mark.parametrize("provider", ["google", "github"])
def test_oauth_exchanges_the_code_with_pkce_and_validated_email(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, provider: str
) -> None:
    start = client.post(f"{OAUTH}/{provider}/start")
    assert start.is_success
    assert "HttpOnly" in start.headers["set-cookie"]
    assert "Secure" in start.headers["set-cookie"]
    assert "SameSite=lax" in start.headers["set-cookie"]
    query = parse_qs(urlsplit(start.json()["authorization_url"]).query)
    assert query["redirect_uri"] == [f"{ORIGIN}/auth/callback/{provider}"]
    assert query["code_challenge_method"] == ["S256"]

    def exchange(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            data = parse_qs(request.content.decode())
            assert data["code"] == ["provider-code"]
            verifier = data["code_verifier"][0]
            digest = hashlib.sha256(verifier.encode()).digest()
            assert query["code_challenge"] == [
                base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
            ]
            return httpx.Response(200, json={"access_token": "provider-token"})
        assert request.headers["authorization"] == "Bearer provider-token"
        if request.url.path.endswith("/userinfo"):
            return httpx.Response(
                200,
                json={
                    "sub": "google-person",
                    "email": "Person@example.com",
                    "email_verified": True,
                },
            )
        if request.url.path == "/user":
            return httpx.Response(200, json={"id": 42, "email": "unused@example.com"})
        assert request.url.path == "/user/emails"
        return httpx.Response(
            200,
            json=[
                {"email": "other@example.com", "primary": False, "verified": True},
                {"email": "Person@example.com", "primary": True, "verified": True},
            ],
        )

    cls = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: cls(transport=httpx.MockTransport(exchange), **kwargs),
    )
    result = client.post(
        f"{OAUTH}/{provider}/complete",
        json={"code": "provider-code", "state": query["state"][0]},
    )
    assert result.status_code == 200
    assert result.headers["cache-control"] == "no-store"
    assert result.json()["email"] == "person@example.com"
    subject = "google-person" if provider == "google" else "42"
    assert result.json()["access_token"] == f"local:{provider}:{subject}"
    assert not list(client.cookies.jar)
    assert (
        client.post(
            f"{OAUTH}/{provider}/complete",
            json={"code": "provider-code", "state": query["state"][0]},
        ).status_code
        == 400
    )


def test_oauth_rejects_mismatched_state_and_cross_origin_start(
    client: TestClient,
) -> None:
    assert (
        client.post(
            f"{OAUTH}/google/start", headers={"Origin": "https://other.example.com"}
        ).status_code
        == 403
    )
    assert client.post(f"{OAUTH}/google/start").status_code == 200
    assert (
        client.post(
            f"{OAUTH}/google/complete",
            json={"code": "provider-code", "state": "a" * 43},
        ).status_code
        == 400
    )


def test_unconfigured_oauth_provider_is_not_available(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "google_oauth_client_secret", SecretStr(""))
    assert client.get(f"{OAUTH}/providers").json() == ["github"]
    assert client.post(f"{OAUTH}/google/start").status_code == 503
