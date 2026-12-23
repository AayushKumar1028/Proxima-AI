"""Conversation history SQLite API: CRUD, search, pin sorting, cascade, and sync."""
from __future__ import annotations

import sqlite3

import server


def _payload(conv_id: str, title: str = "Chat", updated_at: int = 1000, created_at: int | None = None, messages: list | None = None, **extra):
    body = {
        "id": conv_id,
        "title": title,
        "updated_at": updated_at,
        "created_at": created_at if created_at is not None else updated_at,
        "messages": messages if messages is not None else [],
    }
    body.update(extra)
    return body


def _message(msg_id: str, content: str = "hello", role: str = "user", created_at: int = 900, **extra):
    body = {
        "id": msg_id,
        "role": role,
        "content": content,
        "created_at": created_at,
    }
    body.update(extra)
    return body


def test_conversation_crud_lifecycle(client):
    put = client.put(
        "/api/conversations/lifecycle-1",
        json=_payload(
            "lifecycle-1",
            title="Build notes",
            updated_at=2000,
            messages=[
                _message("m1", "First question", created_at=1800, route="chat", artifacts=[{"name": "a.txt"}]),
                _message("m2", "First answer", role="assistant", created_at=1900, route="research"),
            ],
            tags=["coding"],
            route_summary="RESEARCH",
        ),
    )
    assert put.status_code == 200, put.text
    body = put.json()
    assert body["id"] == "lifecycle-1"
    assert body["conversation"]["title"] == "Build notes"
    assert body["pinned"] is False
    assert body["tags"] == ["coding"]
    assert body["route_summary"] == "RESEARCH"
    assert [m["id"] for m in body["messages"]] == ["m1", "m2"]
    assert body["messages"][0]["content"] == "First question"
    assert body["messages"][0]["artifacts"] == [{"name": "a.txt"}]

    detail = client.get("/api/conversations/lifecycle-1")
    assert detail.status_code == 200
    detail_body = detail.json()
    assert detail_body["conversation"]["id"] == "lifecycle-1"
    assert [m["role"] for m in detail_body["messages"]] == ["user", "assistant"]
    assert detail_body["message_count"] == 2

    listed = client.get("/api/conversations")
    assert listed.status_code == 200
    listing = listed.json()
    assert listing["count"] == 1
    assert listing["conversations"][0]["id"] == "lifecycle-1"
    assert listing["conversations"][0]["message_count"] == 2

    # Repeated PUT is idempotent and must not duplicate message rows.
    again = client.put(
        "/api/conversations/lifecycle-1",
        json=_payload(
            "lifecycle-1",
            title="Build notes",
            updated_at=2000,
            messages=[_message("m1", "First question"), _message("m2", "First answer", role="assistant")],
        ),
    )
    assert again.status_code == 200
    assert again.json()["message_count"] == 2

    patched = client.patch("/api/conversations/lifecycle-1", json={"title": "Renamed notes", "pinned": True, "tags": ["school", "research"]})
    assert patched.status_code == 200
    patched_body = patched.json()
    assert patched_body["title"] == "Renamed notes"
    assert patched_body["pinned"] is True
    assert patched_body["tags"] == ["school", "research"]
    assert patched_body["conversation"]["pinned"] is True

    deleted = client.delete("/api/conversations/lifecycle-1")
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True, "id": "lifecycle-1"}
    assert client.get("/api/conversations/lifecycle-1").status_code == 404
    assert client.delete("/api/conversations/lifecycle-1").status_code == 404


def test_put_legacy_camelcase_aliases_and_message_update(client):
    response = client.put(
        "/api/conversations/alias-1",
        json={
            "id": "alias-1",
            "title": "Legacy shape",
            "updatedAt": 5000,
            "createdAt": 4000,
            "routeSummary": "CHAT",
            "messages": [
                {"id": "u1", "role": "user", "text": "hello there", "createdAt": 4100},
                {"id": "a1", "role": "assistant", "text": "general kenobi", "createdAt": 4200},
            ],
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["updated_at"] == 5000
    assert body["created_at"] == 4000
    assert body["route_summary"] == "CHAT"
    assert body["messages"][0]["content"] == "hello there"
    assert body["messages"][1]["content"] == "general kenobi"

    updated = client.put(
        "/api/conversations/alias-1",
        json={
            "title": "Legacy shape",
            "updatedAt": 6000,
            "messages": [{"id": "u1", "role": "user", "text": "edited text", "createdAt": 6100}],
        },
    )
    assert updated.status_code == 200, updated.text
    body = updated.json()
    assert body["created_at"] == 4000
    assert body["messages"] == [
        {
            "id": "u1",
            "conversation_id": "alias-1",
            "role": "user",
            "content": "edited text",
            "route": "",
            "artifacts": [],
            "created_at": 6100,
        }
    ]


def test_validation_rejects_bad_payloads_and_bounds(client):
    assert client.put("/api/conversations/bad", json={"title": "x", "unknown": 1}).status_code == 422
    assert client.put("/api/conversations/bad", json=_payload("other-id")).status_code == 422
    assert client.put("/api/conversations/bad", json={"title": "", "updated_at": 1}).status_code == 422
    assert client.put("/api/conversations/bad", json={"title": "x", "pinned": "yes"}).status_code == 422
    assert client.put("/api/conversations/bad", json={"title": "x", "updated_at": True}).status_code == 422
    assert client.put("/api/conversations/bad", json={"title": "x", "updated_at": 1, "tags": ["a"] * 13}).status_code == 422
    assert client.put("/api/conversations/bad", json={"title": "x", "updated_at": 1, "tags": [""]}).status_code == 422
    duplicate_messages = {
        "title": "x",
        "updated_at": 1,
        "messages": [_message("same"), _message("same")],
    }
    assert client.put("/api/conversations/bad", json=duplicate_messages).status_code == 422
    assert client.patch("/api/conversations/missing", json={}).status_code == 422
    assert client.patch("/api/conversations/missing", json={"bogus": True}).status_code == 422
    assert client.get("/api/conversations?limit=0").status_code == 422
    assert client.get("/api/conversations?limit=101").status_code == 422
    assert client.get("/api/conversations?limit=abc").status_code == 422
    assert client.get("/api/conversations?limit=2").status_code == 200
    assert client.post("/api/conversations/sync", json={"not": "a list"}).status_code == 422


def test_sql_injection_strings_are_treated_as_plain_text(client):
    evil_id = "x' OR '1'='1"
    evil_title = "'); DROP TABLE conversations; --"
    evil_body = "' OR 1=1 -- %_; DELETE FROM messages;"
    evil_tag = "tag'); DROP TABLE messages; --"
    evil_search = "' OR 1=1 --"

    put = client.put(
        "/api/conversations/" + evil_id.replace("?", "%3F").replace("#", "%23"),
        json={
            "title": evil_title,
            "updated_at": 1500,
            "tags": [evil_tag],
            "messages": [_message("m1", evil_body, created_at=1400)],
        },
    )
    assert put.status_code == 200, put.text
    stored = put.json()
    assert stored["id"] == evil_id
    assert stored["title"] == evil_title
    assert stored["messages"][0]["content"] == evil_body
    assert stored["tags"] == [evil_tag]

    # Tables still exist and hold exactly the one conversation/message.
    conn = sqlite3.connect(server.HISTORY_DB_FILE)
    try:
        assert conn.execute("SELECT COUNT(*) FROM conversations").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM messages").fetchone()[0] == 1
    finally:
        conn.close()

    # Injection-style text is only treated as literal text, never executed as SQL.
    assert [c["id"] for c in client.get("/api/conversations", params={"q": evil_search}).json()["conversations"]] == [evil_id]
    assert [c["id"] for c in client.get("/api/conversations", params={"q": "' OR '9'='9"}).json()["conversations"]] == []
    assert [c["id"] for c in client.get("/api/conversations", params={"q": "DROP TABLE"}).json()["conversations"]] == [evil_id]
    assert [c["id"] for c in client.get("/api/conversations", params={"q": "DELETE FROM messages"}).json()["conversations"]] == [evil_id]
    assert [c["id"] for c in client.get("/api/conversations", params={"tag": evil_tag}).json()["conversations"]] == [evil_id]
    assert [c["id"] for c in client.get("/api/conversations", params={"tag": "tag')"}).json()["conversations"]] == []
    # A single "%" matches the literal percent inside the body, not every row; "%%" matches nothing.
    assert [c["id"] for c in client.get("/api/conversations", params={"q": "%"}).json()["conversations"]] == [evil_id]
    assert client.get("/api/conversations", params={"q": "%%"}).json()["conversations"] == []

    # Suffix injection in the path must not affect other rows.
    assert client.get("/api/conversations/x' OR '1'='1' --").status_code == 404
    assert client.delete("/api/conversations/" + evil_id.replace("?", "%3F").replace("#", "%23")).status_code == 200


def test_full_text_search_covers_titles_and_message_bodies(client):
    conversations = [
        _payload(
            "search-1",
            title="Weekend hike plan",
            updated_at=3000,
            messages=[_message("m1", "We should bring the terracotta thermos along the ridge.", created_at=2900)],
        ),
        _payload(
            "search-2",
            title="Quantum notes",
            updated_at=2000,
            messages=[_message("m1", "The eigenvalues converge quickly.", created_at=1900, role="assistant")],
        ),
        _payload(
            "search-3",
            title="Today menu",
            updated_at=1000,
            messages=[_message("m1", "Coffee and toast", created_at=900)],
        ),
    ]
    for item in conversations:
        assert client.put("/api/conversations/" + item["id"], json=item).status_code == 200

    # Search in a message body, not only in titles.
    found = client.get("/api/conversations", params={"q": "terracotta thermos"}).json()["conversations"]
    assert [c["id"] for c in found] == ["search-1"]
    # Search in a title.
    found = client.get("/api/conversations", params={"q": "Quantum"}).json()["conversations"]
    assert [c["id"] for c in found] == ["search-2"]
    # Search is case-insensitive and combines with normal ordering.
    found = client.get("/api/conversations", params={"q": "eigenvalues"}).json()["conversations"]
    assert [c["id"] for c in found] == ["search-2"]
    # Multi-word query matches across whitespace in body.
    found = client.get("/api/conversations", params={"q": "Coffee AND toast"}).json()["conversations"]
    assert [c["id"] for c in found] == ["search-3"]
    # Unmatched query returns empty list cleanly.
    none = client.get("/api/conversations", params={"q": "no-such-token"}).json()
    assert none["conversations"] == [] and none["count"] == 0 and none["total"] == 0
    # LIKE wildcards are escaped.
    assert client.get("/api/conversations", params={"q": "Coff_e"}).json()["conversations"] == []


def test_tag_filter_and_pinned_only_filter(client):
    for conv_id, tags, pinned in [
        ("tag-a", ["school", "research"], False),
        ("tag-b", ["coding"], False),
        ("tag-c", ["School"], True),
    ]:
        resp = client.put(
            "/api/conversations/" + conv_id,
            json=_payload(conv_id, title=conv_id, updated_at={"tag-a": 3000, "tag-b": 2000, "tag-c": 1000}[conv_id], tags=tags, pinned=pinned),
        )
        assert resp.status_code == 200
    school = client.get("/api/conversations", params={"tag": "school"}).json()["conversations"]
    assert [c["id"] for c in school] == ["tag-c", "tag-a"]
    pinned = client.get("/api/conversations", params={"pinned_only": "true"}).json()["conversations"]
    assert [c["id"] for c in pinned] == ["tag-c"]
    both = client.get("/api/conversations", params={"tag": "school", "pinned_only": "true"}).json()["conversations"]
    assert [c["id"] for c in both] == ["tag-c"]


def test_pin_sorting_and_bounded_pagination(client):
    for conv_id, pinned, updated_at in [
        ("c-old-pinned", True, 1000),
        ("c-newest", False, 5000),
        ("c-middle", False, 3000),
        ("c-new-pinned", True, 4000),
        ("c-oldest", False, 500),
    ]:
        resp = client.put(
            "/api/conversations/" + conv_id,
            json=_payload(conv_id, title=conv_id, pinned=pinned, updated_at=updated_at, created_at=updated_at - 1),
        )
        assert resp.status_code == 200

    listed = client.get("/api/conversations").json()
    assert [c["id"] for c in listed["conversations"]] == [
        "c-new-pinned",
        "c-old-pinned",
        "c-newest",
        "c-middle",
        "c-oldest",
    ]
    assert all(c["pinned"] for c in listed["conversations"][:2])
    assert not any(c["pinned"] for c in listed["conversations"][2:])

    limited = client.get("/api/conversations", params={"limit": 2}).json()
    assert limited["limit"] == 2
    assert limited["count"] == 2
    assert limited["total"] == 5
    assert [c["id"] for c in limited["conversations"]] == ["c-new-pinned", "c-old-pinned"]

    # Unpinning the top pinned row updates the order and bumps updated_at.
    patched = client.patch("/api/conversations/c-new-pinned", json={"pinned": False})
    assert patched.status_code == 200
    assert patched.json()["pinned"] is False
    reordered = client.get("/api/conversations").json()["conversations"]
    assert reordered[0]["id"] == "c-old-pinned"
    assert reordered[1]["id"] == "c-new-pinned"


def test_delete_cascades_messages(client):
    resp = client.put(
        "/api/conversations/cascade-1",
        json=_payload(
            "cascade-1",
            title="Cascade",
            updated_at=1000,
            messages=[_message("m1", "one"), _message("m2", "two", role="assistant"), _message("m3", "three")],
        ),
    )
    assert resp.status_code == 200

    def message_count() -> int:
        conn = sqlite3.connect(server.HISTORY_DB_FILE)
        try:
            conn.execute("PRAGMA foreign_keys = ON")
            return conn.execute("SELECT COUNT(*) FROM messages WHERE conversation_id = ?", ("cascade-1",)).fetchone()[0]
        finally:
            conn.close()

    assert message_count() == 3
    assert client.delete("/api/conversations/cascade-1").status_code == 200
    assert message_count() == 0
    conn = sqlite3.connect(server.HISTORY_DB_FILE)
    try:
        assert conn.execute("SELECT COUNT(*) FROM conversations WHERE id = ?", ("cascade-1",)).fetchone()[0] == 0
    finally:
        conn.close()


def test_sync_merges_bulk_last_write_wins(client):
    initial_batch = [
        _payload(
            "sync-old",
            title="Old local snapshot",
            updated_at=1000,
            created_at=500,
            messages=[_message("m1", "stale message", created_at=600)],
        ),
        _payload(
            "sync-existing",
            title="Mid version",
            updated_at=2000,
            messages=[_message("m1", "mid body", created_at=1900)],
        ),
        _payload(
            "sync-new",
            title="Newer local",
            updated_at=9000,
            messages=[_message("n1", "fresh local history", created_at=8000)],
        ),
    ]
    # Seed the server with a newer version of sync-old and sync-new, and an older sync-existing.
    server_batch = [
        _payload(
            "sync-old",
            title="Newer server snapshot",
            updated_at=5000,
            messages=[_message("s1", "server wins", created_at=4500), _message("s2", "second server msg", role="assistant", created_at=4600)],
        ),
        _payload(
            "sync-existing",
            title="Older server version",
            updated_at=1500,
            messages=[_message("old1", "old server body", created_at=1400)],
        ),
    ]
    seed = client.post("/api/conversations/sync", json=server_batch)
    assert seed.status_code == 200, seed.text
    assert seed.json()["created"] == 2

    merged = client.post("/api/conversations/sync", json=initial_batch)
    assert merged.status_code == 200, merged.text
    data = merged.json()
    assert data["total"] == 3
    # sync-old skipped (server newer), sync-existing updated, sync-new created.
    actions = {item["id"]: item["action"] for item in data["results"]}
    assert actions == {"sync-old": "skipped", "sync-existing": "updated", "sync-new": "created"}
    assert data["created"] == 1
    assert data["updated"] == 1
    assert data["skipped"] == 1
    assert data["synced"] == 2

    old = client.get("/api/conversations/sync-old").json()
    assert old["title"] == "Newer server snapshot"
    assert [m["content"] for m in old["messages"]] == ["server wins", "second server msg"]

    existing = client.get("/api/conversations/sync-existing").json()
    assert existing["title"] == "Mid version"
    assert [m["content"] for m in existing["messages"]] == ["mid body"]
    assert existing["messages"][0]["id"] == "m1"

    new = client.get("/api/conversations/sync-new").json()
    assert new["title"] == "Newer local"
    assert [m["content"] for m in new["messages"]] == ["fresh local history"]

    # Returned merged snapshot includes all conversations sorted pinned then newest.
    returned_ids = [c["id"] for c in data["conversations"]]
    assert returned_ids == ["sync-new", "sync-old", "sync-existing"]

    # Replaying the same stale batch is idempotent and never duplicates messages.
    replay = client.post("/api/conversations/sync", json=initial_batch)
    assert replay.status_code == 200
    assert replay.json()["created"] == 0
    assert replay.json()["updated"] == 0
    assert replay.json()["skipped"] == 3
    old_after = client.get("/api/conversations/sync-old").json()
    assert old_after["message_count"] == 2
    assert [m["id"] for m in old_after["messages"]] == ["s1", "s2"]

    # A newer single update via PUT still works through the standard sync endpoint.
    newer = client.put(
        "/api/conversations/sync-old",
        json=_payload(
            "sync-old",
            title="Newest edit",
            updated_at=10000,
            pinned=True,
            tags=["cad"],
            messages=[_message("final", "latest body", created_at=9500)],
        ),
    )
    assert newer.status_code == 200
    top = client.get("/api/conversations").json()["conversations"][0]
    assert top["id"] == "sync-old"
    assert top["pinned"] is True
    assert top["title"] == "Newest edit"


def test_sync_treats_empty_batch_and_partial_errors_safely(client):
    empty = client.post("/api/conversations/sync", json=[])
    assert empty.status_code == 200
    assert empty.json()["total"] == 0
    assert empty.json()["conversations"] == []

    good = _payload("atomic-good", title="Should roll back", updated_at=1000, messages=[_message("g1", "good")])
    bad = {
        "id": "atomic-bad",
        "title": "Bad",
        "updated_at": 1000,
        "messages": [{"id": "x", "role": "user", "content": "ok", "conversation_id": "different-id"}],
    }
    response = client.post("/api/conversations/sync", json=[good, bad])
    assert response.status_code == 422
    assert client.get("/api/conversations/atomic-good").status_code == 404


def test_database_initialized_on_startup_and_gitignored():
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    gitignore = (root / ".gitignore").read_text(encoding="utf-8")
    assert "backend/proxima_history.db" in gitignore.splitlines()


def test_delete_tombstone_prevents_stale_sync_and_allows_newer_recreate(client):
    put = client.put(
        "/api/conversations/tomb-1",
        json=_payload("tomb-1", title="Original", updated_at=1000, messages=[_message("m1", "old")]),
    )
    assert put.status_code == 200
    assert client.delete("/api/conversations/tomb-1").status_code == 200

    listed = client.get("/api/conversations").json()
    assert listed["conversations"] == []
    tombstones = {item["id"]: item["deleted_at"] for item in listed["tombstones"]}
    assert "tomb-1" in tombstones
    deleted_at = tombstones["tomb-1"]

    # An older offline snapshot cannot resurrect a conversation deleted on another device.
    stale = client.post(
        "/api/conversations/sync",
        json=[_payload("tomb-1", title="Stale", updated_at=1000, messages=[_message("m1", "stale")])],
    )
    assert stale.status_code == 200
    assert stale.json()["skipped"] == 1
    assert stale.json()["results"] == [{"id": "tomb-1", "action": "deleted", "updated_at": deleted_at}]
    assert client.get("/api/conversations/tomb-1").status_code == 404
    assert all(item["id"] != "tomb-1" for item in client.get("/api/conversations").json()["conversations"])

    # A genuinely newer edit wins over the tombstone and clears it.
    newer = client.post(
        "/api/conversations/sync",
        json=[_payload("tomb-1", title="Reborn", updated_at=deleted_at + 5, messages=[_message("m2", "new")])],
    )
    assert newer.status_code == 200
    assert newer.json()["created"] == 1
    assert client.get("/api/conversations/tomb-1").json()["title"] == "Reborn"
    assert all(item["id"] != "tomb-1" for item in client.get("/api/conversations").json()["tombstones"])

    # PUT remains an unconditional upsert and also clears a prior tombstone.
    assert client.delete("/api/conversations/tomb-1").status_code == 200
    restored = client.put(
        "/api/conversations/tomb-1",
        json=_payload("tomb-1", title="PUT back", updated_at=1000, messages=[_message("m3", "put")]),
    )
    assert restored.status_code == 200
    assert client.get("/api/conversations/tomb-1").json()["title"] == "PUT back"
    assert all(item["id"] != "tomb-1" for item in client.get("/api/conversations").json()["tombstones"])
