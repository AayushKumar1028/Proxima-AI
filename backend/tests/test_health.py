"""Health, CORS, static serving, and vendor asset checks."""
from __future__ import annotations


def test_health_endpoint(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["service"] == "proxima"
    assert data["version"] == "1.1.0"
    assert data["mode"] == "web"
    assert client.get("/api/health", headers={"X-Proxima-Mode": "desktop"}).json()["mode"] == "desktop"
    assert data["python"]
    assert data["memory"] is False


LAN_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:8000",
    "http://192.168.1.20:8000",
    "http://192.168.0.5:8000",
    "http://10.0.0.42:8000",
    "http://172.16.4.9:8000",
    "http://172.31.255.1:8000",
    "http://169.254.10.2:8000",
    "http://proxima.local:8000",
    "http://100.123.97.38:8000",  # optional Tailscale CGNAT range still works
)


def test_cors_allows_local_and_lan_origins(client):
    for origin in LAN_ORIGINS:
        response = client.get("/api/health", headers={"Origin": origin})
        assert response.status_code == 200
        assert response.headers.get("access-control-allow-origin") == origin
    preflight = client.options(
        "/api/chat",
        headers={
            "Origin": "http://192.168.1.20:8000",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert preflight.status_code in (200, 204)
    assert preflight.headers.get("access-control-allow-origin") == "http://192.168.1.20:8000"


def test_cors_rejects_untrusted_origins(client):
    for origin in (
        "https://evil.example",
        "http://8.8.8.8:8000",
        "http://172.32.0.1:8000",
        "http://192.169.1.5:8000",
        "http://100.128.0.5:8000",
        "http://100.63.1.1:8000",
        "http://notlocal.evil",
    ):
        response = client.get("/api/health", headers={"Origin": origin})
        assert response.status_code == 200
        assert response.headers.get("access-control-allow-origin") is None
    preflight = client.options(
        "/api/run-python",
        headers={
            "Origin": "https://evil.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert preflight.headers.get("access-control-allow-origin") is None
    assert preflight.status_code == 400


def test_index_and_manifest_served(client):
    index = client.get("/")
    assert index.status_code == 200
    assert "text/html" in index.headers["content-type"]
    manifest = client.get("/manifest.json")
    assert manifest.status_code == 200
    sw = client.get("/sw.js")
    assert sw.status_code == 200
    assert "proxima-v8" in sw.text


def test_vendor_three_is_local(client):
    response = client.get("/vendor/three.module.min.js")
    assert response.status_code == 200
    assert "javascript" in response.headers["content-type"]
    assert response.content.startswith(b"/**")
    assert len(response.content) > 500_000
