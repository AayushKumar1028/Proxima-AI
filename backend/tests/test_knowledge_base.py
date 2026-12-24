"""Knowledge Base backend: folders, FTS5 highlights, auto-organize, and migrations."""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import server


def _payload(conv_id: str, title: str = "Chat", updated_at: int = 1000, messages: list | None = None, **extra):
    body = {
        "id": conv_id,
        "title": title,
        "updated_at": updated_at,
        "created_at": updated_at,
        "messages": messages if messages is not None else [],
    }
    body.update(extra)
    return body


def _message(msg_id: str, content: str = "hello", role: str = "user", created_at: int = 900, **extra):
    body = {"id": msg_id, "role": role, "content": content, "created_at": created_at}
    body.update(extra)
    return body


def _highlight_slice(highlight: dict) -> list[str]:
    text = highlight["text"]
    return [text[start:end] for start, end in highlight["ranges"]]


def test_default_folders_seeded_and_folder_crud_validation(client):
    initial = client.get("/api/folders")
    assert initial.status_code == 200
    body = initial.json()
    assert body["count"] == 4
    names = [folder["name"] for folder in body["folders"]]
    assert names == ["School", "Coding", "3D Printing", "Personal"]
    assert all(set(folder) >= {"id", "name", "color", "icon", "sort_order", "created_at", "updated_at"} for folder in body["folders"])

    created = client.post(
        "/api/folders",
        json={"name": "Reading List", "color": "#123ABC", "icon": "star"},
    )
    assert created.status_code == 200, created.text
    folder = created.json()["folder"]
    folder_id = folder["id"]
    assert folder_id.startswith("folder-")
    assert folder["color"] == "#123abc"
    assert folder["icon"] == "star"
    assert folder["sort_order"] == 4

    explicit = client.put(
        "/api/folders/folder-research-notes",
        json={"name": "Research ' OR 1=1 --", "color": "#abcdef", "icon": "flask", "sort_order": 9},
    )
    assert explicit.status_code == 200, explicit.text
    assert explicit.json()["name"] == "Research ' OR 1=1 --"
    assert explicit.json()["icon"] == "flask"

    patched = client.patch("/api/folders/" + folder_id, json={"name": "Reading Queue", "color": "#E0A84F", "icon": "note"})
    assert patched.status_code == 200, patched.text
    assert patched.json()["name"] == "Reading Queue"
    assert patched.json()["color"] == "#e0a84f"
    assert patched.json()["icon"] == "note"

    # Every folder write stays parameterized and literal.
    hostile = client.post(
        "/api/folders",
        json={"name": "'); DROP TABLE folders; --", "color": "#ff00aa", "icon": "folder"},
    )
    assert hostile.status_code == 200
    assert hostile.json()["name"] == "'); DROP TABLE folders; --"
    assert client.get("/api/folders").status_code == 200

    duplicate = client.post("/api/folders", json={"id": folder_id, "name": "Duplicate"})
    assert duplicate.status_code == 409
    assert client.post("/api/folders", json={"name": "Bad Color", "color": "red"}).status_code == 422
    assert client.post("/api/folders", json={"name": "Bad Icon", "icon": "rocket"}).status_code == 422
    assert client.post("/api/folders", json={"name": ""}).status_code == 422
    assert client.post("/api/folders", json={"name": "Bad", "id": "folder id with spaces"}).status_code == 422
    assert client.patch("/api/folders/missing-folder", json={"name": "Nope"}).status_code == 404
    assert client.patch("/api/folders/" + folder_id, json={}).status_code == 422
    assert client.put("/api/folders/bad.id", json={"name": "Bad ID"}).status_code == 422
    assert client.get("/api/folders").status_code == 200

    # Deleting a folder moves its chats to Unfiled and bumps them for sync.
    assigned = client.put(
        "/api/conversations/folder-chat",
        json=_payload("folder-chat", title="Folder chat", folder_id=folder_id, messages=[_message("m1", "inside folder")]),
    )
    assert assigned.status_code == 200
    assert assigned.json()["folder_id"] == folder_id
    deleted = client.delete("/api/folders/" + folder_id)
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True, "id": folder_id, "moved_conversations": 1}
    moved = client.get("/api/conversations/folder-chat").json()
    assert moved["folder_id"] == ""
    assert moved["updated_at"] > assigned.json()["updated_at"]
    assert client.delete("/api/folders/" + folder_id).status_code == 404

    # Starter folders are seeded once; deleting one survives a restart rebuild.
    assert client.delete("/api/folders/folder-school").status_code == 200
    server.init_history_db()
    remaining = [entry["name"] for entry in client.get("/api/folders").json()["folders"]]
    assert "School" not in remaining
    assert "Coding" in remaining


def test_conversation_folder_assignment_filter_and_camelcase_sync(client):
    first = client.put(
        "/api/conversations/code-1",
        json=_payload("code-1", title="Python parser", updated_at=3000, folder_id="folder-coding", messages=[_message("m1", "parse csv")]),
    )
    assert first.status_code == 200, first.text
    assert first.json()["folder_id"] == "folder-coding"
    second = client.put(
        "/api/conversations/school-1",
        json=_payload("school-1", title="Physics notes", updated_at=2000, folderId="folder-school", messages=[_message("m1", "newton")]),
    )
    assert second.status_code == 200, second.text
    assert second.json()["folder_id"] == "folder-school"
    synced = client.post(
        "/api/conversations/sync",
        json=[_payload("sync-1", title="Synced CAD", updated_at=4000, folderId="folder-3d-printing", messages=[_message("m1", "bracket")])],
    )
    assert synced.status_code == 200, synced.text
    assert synced.json()["conversations"][0]["folder_id"] == "folder-3d-printing"

    filtered = client.get("/api/conversations", params={"folder": "folder-coding"}).json()
    assert [item["id"] for item in filtered["conversations"]] == ["code-1"]
    assert filtered["folder"] == "folder-coding"
    alias = client.get("/api/conversations", params={"folder_id": "folder-3d-printing"}).json()
    assert [item["id"] for item in alias["conversations"]] == ["sync-1"]
    combined = client.get("/api/conversations", params={"folder": "folder-coding", "tag": "python"}).json()
    assert combined["conversations"] == []

    patched = client.patch("/api/conversations/code-1", json={"folder_id": "folder-school"})
    assert patched.status_code == 200, patched.text
    assert patched.json()["folder_id"] == "folder-school"
    assert [item["id"] for item in client.get("/api/conversations", params={"folder": "folder-coding"}).json()["conversations"]] == []
    cleared = client.patch("/api/conversations/code-1", json={"folder_id": ""})
    assert cleared.status_code == 200
    assert cleared.json()["folder_id"] == ""

    # Injection text in folder filters and folder ids is literal or rejected, never SQL.
    injected = client.get("/api/conversations", params={"folder": "x' OR '1'='1"}).json()
    assert injected["conversations"] == []
    assert client.patch("/api/conversations/code-1", json={"folder_id": "x'; DROP TABLE folders; --"}).status_code == 422
    assert client.put(
        "/api/conversations/bad-folder",
        json=_payload("bad-folder", folder_id="bad folder id"),
    ).status_code == 422
    assert client.get("/api/folders").status_code == 200


def test_fts5_highlights_titles_messages_tags_and_artifact_names(client):
    conversations = [
        _payload(
            "kb-hike",
            title="Weekend hike plan",
            updated_at=3000,
            tags=["school", "outdoors"],
            folder_id="folder-personal",
            messages=[
                _message(
                    "m1",
                    "We should bring the terracotta thermos along the ridge.",
                    created_at=2900,
                    artifacts=[{"name": "packing-list.pdf", "kind": "file"}, {"name": "ridge-map.png"}],
                )
            ],
        ),
        _payload(
            "kb-quantum",
            title="Quantum notes",
            updated_at=2000,
            tags=["school"],
            messages=[
                _message(
                    "m1",
                    "The eigenvalues converge quickly.",
                    role="assistant",
                    created_at=1900,
                    artifacts=[{"name": "lecture-slides.pdf"}],
                )
            ],
        ),
        _payload(
            "kb-report",
            title="Quarterly review",
            updated_at=1000,
            messages=[_message("m1", "Nothing special in the body text.", artifacts=[{"filename": "quarterly-report.pdf"}])],
        ),
    ]
    for item in conversations:
        assert client.put("/api/conversations/" + item["id"], json=item).status_code == 200

    # Message-body match with ranges and snippet context.
    body_hit = client.get("/api/conversations", params={"q": "terracotta"}).json()
    assert body_hit["search_engine"] == "fts5"
    assert [item["id"] for item in body_hit["conversations"]] == ["kb-hike"]
    highlight = next(item for item in body_hit["conversations"][0]["highlights"] if item["field"] == "message")
    assert [part.lower() for part in _highlight_slice(highlight)] == ["terracotta"]
    assert body_hit["conversations"][0]["folder_id"] == "folder-personal"

    # Title highlight.
    title_hit = client.get("/api/conversations", params={"q": "weekend"}).json()
    title_highlights = [h for h in title_hit["conversations"][0]["highlights"] if h["field"] == "title"]
    assert title_highlights and [part.lower() for part in _highlight_slice(title_highlights[0])] == ["weekend"]

    # Artifact-name highlight from both "name" and "filename" keys.
    artifact_hit = client.get("/api/conversations", params={"q": "quarterly"}).json()
    assert [item["id"] for item in artifact_hit["conversations"]] == ["kb-report"]
    artifact_highlight = next(h for h in artifact_hit["conversations"][0]["highlights"] if h["field"] == "artifact")
    assert "report.pdf" in artifact_highlight["text"]
    assert [part.lower() for part in _highlight_slice(artifact_highlight)] == ["quarterly"]

    packing = client.get("/api/conversations", params={"q": "packing"}).json()
    assert [item["id"] for item in packing["conversations"]] == ["kb-hike"]
    assert any(h["field"] == "artifact" for h in packing["conversations"][0]["highlights"])

    # Tag highlight.
    tag_hit = client.get("/api/conversations", params={"q": "outdoors"}).json()
    assert [item["id"] for item in tag_hit["conversations"]] == ["kb-hike"]
    tag_highlight = next(h for h in tag_hit["conversations"][0]["highlights"] if h["field"] == "tag")
    assert [part.lower() for part in _highlight_slice(tag_highlight)] == ["outdoors"]

    # AND tokens can match across title and message columns.
    cross = client.get("/api/conversations", params={"q": "quantum eigenvalues"}).json()
    assert [item["id"] for item in cross["conversations"]] == ["kb-quantum"]
    fields = {h["field"] for h in cross["conversations"][0]["highlights"]}
    assert {"title", "message"} <= fields

    # Tag, folder, and pinned filters combine with FTS parameters.
    scoped = client.get("/api/conversations", params={"q": "school", "folder": "folder-personal", "tag": "school"}).json()
    assert [item["id"] for item in scoped["conversations"]] == ["kb-hike"]

    # Index stays in sync after PUT, PATCH, and DELETE.
    assert client.put(
        "/api/conversations/kb-hike",
        json=_payload("kb-hike", title="Weekend hike plan", updated_at=3100, messages=[_message("m1", "Bring water instead.")]),
    ).status_code == 200
    assert client.get("/api/conversations", params={"q": "terracotta"}).json()["conversations"] == []
    assert [item["id"] for item in client.get("/api/conversations", params={"q": "water"}).json()["conversations"]] == ["kb-hike"]
    assert client.patch("/api/conversations/kb-hike", json={"title": "Mountain trail checklist"}).status_code == 200
    assert [item["id"] for item in client.get("/api/conversations", params={"q": "mountain"}).json()["conversations"]] == ["kb-hike"]
    assert client.delete("/api/conversations/kb-hike").status_code == 200
    assert client.get("/api/conversations", params={"q": "mountain"}).json()["conversations"] == []


def test_fts5_query_syntax_injection_and_like_fallback_are_safe(client):
    evil_id = "fts-evil"
    evil_body = "Use '%' literally; ' OR 1=1 --; DROP TABLE conversations; DELETE FROM messages;"
    put = client.put(
        "/api/conversations/" + evil_id,
        json=_payload(
            evil_id,
            title="'); DROP TABLE conversations; --",
            updated_at=5000,
            messages=[_message("m1", evil_body, created_at=4900)],
        ),
    )
    assert put.status_code == 200
    for query, expected in [
        ("' OR 1=1 --", [evil_id]),
        ("DROP TABLE", [evil_id]),
        ("DELETE FROM messages", [evil_id]),
        ('" OR title:*', []),
        ("NEAR(", []),
        ("' OR '9'='9", []),
    ]:
        response = client.get("/api/conversations", params={"q": query})
        assert response.status_code == 200, (query, response.text)
        assert [item["id"] for item in response.json()["conversations"]] == expected, query
    drop_table = client.get("/api/conversations").json()
    assert [item["id"] for item in drop_table["conversations"]] == [evil_id]

    # Punctuation-only searches fall back to escaped LIKE and keep literal wildcard behavior.
    percent = client.get("/api/conversations", params={"q": "%"})
    assert percent.status_code == 200
    assert percent.json()["search_engine"] == "like"
    assert [item["id"] for item in percent.json()["conversations"]] == [evil_id]
    assert client.get("/api/conversations", params={"q": "%%"}).json()["conversations"] == []
    assert client.get("/api/conversations", params={"q": "Coff_e"}).json()["conversations"] == []
    assert client.get("/api/conversations", params={"q": "Coff_e"}).json()["search_engine"] == "fts5"


def test_auto_organize_title_tags_and_fts_refresh(client):
    created = client.put(
        "/api/conversations/auto-code",
        json=_payload(
            "auto-code",
            title="New chat",
            updated_at=1000,
            route_summary="PYTHON",
            folder_id="folder-coding",
            messages=[
                _message("m1", "Please write a python script to parse CSV files", created_at=900),
                _message("m2", "Here is a pandas script.", role="assistant", created_at=950, artifacts=[{"name": "parse_csv.py"}]),
            ],
        ),
    )
    assert created.status_code == 200
    organized = client.post("/api/conversations/auto-code/auto-organize")
    assert organized.status_code == 200, organized.text
    payload = organized.json()
    assert payload["auto"]["title"] == "Write Python Script Parse CSV Files"
    assert "coding" in payload["auto"]["tags"]
    assert payload["title"] == "Write Python Script Parse CSV Files"
    assert payload["conversation"]["title"] == payload["title"]
    assert payload["tags"] == payload["auto"]["tags"]
    assert payload["folder_id"] == "folder-coding"
    assert payload["updated_at"] > 1000
    assert payload["messages"][0]["content"] == "Please write a python script to parse CSV files"

    found = client.get("/api/conversations", params={"q": "parse"}).json()
    assert [item["id"] for item in found["conversations"]] == ["auto-code"]
    assert any(h["field"] == "artifact" for h in found["conversations"][0]["highlights"])
    assert [item["id"] for item in client.get("/api/conversations", params={"q": "python"}).json()["conversations"]] == ["auto-code"]

    cad = client.put(
        "/api/conversations/auto-cad",
        json=_payload(
            "auto-cad",
            title="New chat",
            updated_at=2000,
            route_summary="3D CAD",
            messages=[_message("m1", "Design a 3D printable bracket in OpenSCAD")],
        ),
    )
    assert cad.status_code == 200
    cad_auto = client.post("/api/conversations/auto-cad/auto-organize").json()
    assert cad_auto["auto"]["title"] == "Design 3D Printable Bracket OpenSCAD"
    assert "3d-printing" in cad_auto["auto"]["tags"]

    study = client.put(
        "/api/conversations/auto-study",
        json=_payload(
            "auto-study",
            title="New chat",
            updated_at=3000,
            route_summary="CHAT",
            messages=[_message("m1", "Help me revise for my math exam with flashcards")],
        ),
    ).json()
    study_auto = client.post("/api/conversations/auto-study/auto-organize").json()
    assert study_auto["auto"]["title"] == "Revise Math Exam Flashcards"
    assert study_auto["auto"]["tags"] == ["study", "school"]

    general = client.put(
        "/api/conversations/auto-general",
        json=_payload("auto-general", title="New chat", updated_at=3500, messages=[_message("m1", "Hello there")]),
    ).json()
    assert general["title"] == "New chat"
    general_auto = client.post("/api/conversations/auto-general/auto-organize").json()
    assert general_auto["auto"]["title"] == "Hello There"
    assert general_auto["auto"]["tags"] == ["general"]

    empty = client.put("/api/conversations/auto-empty", json=_payload("auto-empty", title="Empty chat")).json()
    assert empty["title"] == "Empty chat"
    assert client.post("/api/conversations/auto-empty/auto-organize").status_code == 422
    assert client.post("/api/conversations/missing-chat/auto-organize").status_code == 404

    hostile = client.put(
        "/api/conversations/auto-hostile",
        json=_payload(
            "auto-hostile",
            title="New chat",
            updated_at=4000,
            messages=[_message("m1", "'); DROP TABLE conversations; -- python notes")],
        ),
    ).json()
    hostile_auto = client.post("/api/conversations/auto-hostile/auto-organize")
    assert hostile_auto.status_code == 200
    assert "DROP TABLE" in hostile_auto.json()["title"]
    assert client.get("/api/conversations").status_code == 200


def test_legacy_database_migrates_folder_column_folders_and_fts(tmp_path):
    legacy = tmp_path / "legacy_history.db"
    conn = sqlite3.connect(str(legacy))
    try:
        conn.executescript(
            """
            CREATE TABLE conversations (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                tags_json TEXT NOT NULL DEFAULT '[]',
                updated_at INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                route_summary TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE messages (
                id TEXT NOT NULL,
                conversation_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL DEFAULT '',
                route TEXT NOT NULL DEFAULT '',
                artifacts_json TEXT NOT NULL DEFAULT '[]',
                created_at INTEGER NOT NULL,
                PRIMARY KEY (conversation_id, id)
            );
            """
        )
        conn.execute(
            "INSERT INTO conversations (id, title, pinned, tags_json, updated_at, created_at, route_summary) VALUES (?, ?, 0, ?, ?, ?, ?)",
            ("legacy-1", "Legacy solar notes", json.dumps(["school"]), 1000, 900, "CHAT"),
        )
        conn.execute(
            "INSERT INTO messages (id, conversation_id, role, content, route, artifacts_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            ("m1", "legacy-1", "assistant", "Photovoltaic cells convert sunlight.", "chat", json.dumps([{"name": "solar-panel.pdf"}]), 950),
        )
        conn.commit()
    finally:
        conn.close()

    server.init_history_db(legacy)
    conn = sqlite3.connect(str(legacy))
    conn.row_factory = sqlite3.Row
    try:
        columns = {row[1] for row in conn.execute("PRAGMA table_info(conversations)").fetchall()}
        assert "folder_id" in columns
        message_columns = {row[1] for row in conn.execute("PRAGMA table_info(messages)").fetchall()}
        assert "search_text" in message_columns
        assert conn.execute("SELECT folder_id FROM conversations WHERE id = ?", ("legacy-1",)).fetchone()[0] == ""
        folder_names = [row["name"] for row in conn.execute("SELECT name FROM folders ORDER BY sort_order ASC").fetchall()]
        assert folder_names == ["School", "Coding", "3D Printing", "Personal"]
        fts_row = conn.execute("SELECT title, content, artifacts FROM conversation_fts WHERE conversation_id = ?", ("legacy-1",)).fetchone()
        assert fts_row is not None
        assert "Legacy solar notes" in fts_row["title"]
        assert "Photovoltaic" in fts_row["content"]
        assert "solar-panel.pdf" in fts_row["artifacts"]
        fts_sql = conn.execute("SELECT sql FROM sqlite_master WHERE name = ?", ("conversation_fts",)).fetchone()["sql"]
        assert "fts5" in fts_sql.lower()
    finally:
        conn.close()

    # Restore the application's configured DB path for later fixtures.
    server._HISTORY_DB_READY = None


def test_tool_output_search_text_and_like_fallback_fields(client):
    payload = _payload(
        "conv-tool-search",
        title="Study session",
        updated_at=2000,
        route_summary="STUDY · LOCAL",
        tags=["alpha_beta"],
        messages=[
            _message("m-user", "Make study notes", role="user", created_at=1000),
            {
                "id": "m-assistant",
                "role": "assistant",
                "content": "Study kit ready.",
                "search_text": "Photosynthesis converts light energy into glucose inside chloroplasts. Flashcards and quiz included.",
                "route": "study",
                "artifacts": [],
                "created_at": 1100,
            },
        ],
    )
    saved = client.put("/api/conversations/conv-tool-search", json=payload)
    assert saved.status_code == 200, saved.text

    found = client.get("/api/conversations", params={"q": "chloroplasts"})
    assert found.status_code == 200
    body = found.json()
    assert body["search_engine"] == "fts5"
    match = next((item for item in body["conversations"] if item["id"] == "conv-tool-search"), None)
    assert match is not None
    message_highlights = [item for item in match["highlights"] if item["field"] == "message"]
    assert any("chloroplasts" in item["text"] and _highlight_slice(item) == ["chloroplasts"] for item in message_highlights), match["highlights"]

    like = client.get("/api/conversations", params={"q": "_"})
    assert like.status_code == 200
    like_body = like.json()
    assert like_body["search_engine"] == "like"
    assert any(item["id"] == "conv-tool-search" for item in like_body["conversations"]), like_body["conversations"]

    auto = client.post("/api/conversations/conv-tool-search/auto-organize")
    assert auto.status_code == 200, auto.text
    auto_body = auto.json()
    assert "study" in auto_body["tags"], auto_body["tags"]
    assert "study" in auto_body["auto"]["tags"], auto_body["auto"]


def test_knowledge_base_source_keeps_history_queries_parameterized():
    source = (Path(__file__).resolve().parents[1] / "server.py").read_text(encoding="utf-8")
    assert "conversation_fts MATCH ?" in source
    assert "ESCAPE" in source and "LIKE ?" in source
    assert "ORDER BY c.pinned DESC, c.updated_at DESC, c.id ASC LIMIT ?" in source
    assert "WHERE folder_id = ?" in source
    assert "def _history_fts_match_query" in source
    assert "def api_conversation_auto_organize" in source
    assert "def api_folders_list" in source
    assert "search_text" in source
    assert "LOWER(c.tags_json) LIKE ? ESCAPE" in source
    assert "LOWER(m.search_text) LIKE ? ESCAPE" in source


def test_web_knowledge_base_ui_contracts():
    html = (Path(__file__).resolve().parents[2] / "web" / "index.html").read_text(encoding="utf-8")
    required = [
        'id="new-folder-button"',
        'id="history-search-status"',
        'placeholder="Search knowledge base"',
        'id="folder-dialog"',
        'id="folder-name-input"',
        'id="folder-color-options"',
        'id="folder-custom-color"',
        'id="folder-icon-options"',
        'id="auto-organize-button"',
        'id="export-html-button"',
        '>Export as clean HTML<',
        'proxima-folders-v1',
        'proxima-folder-collapsed-v1',
        "var DEFAULT_FOLDERS = [",
        "id: 'folder-school'",
        "id: 'folder-3d-printing'",
        'function localChatSearchHighlights',
        'function fetchHistorySearch',
        'function buildChatHtml',
        'function exportCurrentChatHtml',
        'function autoOrganizeChat',
        'function autoTitleForChat',
        'function autoTagsForChat',
        'function openFolderDialog',
        'function openHistoryMenu',
        'function openFolderMenu',
        'function moveChatToFolder',
        'function bindFolderDropTarget',
        '/api/folders',
        '/auto-organize',
        'Auto-title & tag current chat',
        'Export current chat (clean HTML)',
        'kb-folder-section',
        'kb-folder-header',
        'is-drop-target',
        'draggable = true',
        "addEventListener('contextmenu'",
        'search_engine',
        'paletteFetchSearch',
        'ensurePaletteSearchForQuery',
        'Knowledge Base · FTS5',
        'Local fallback',
        'palette-option-field',
        'palette-option-folder',
        'folder_id: normalizeChatFolderId(chat.folderId)',
        'historySync.folderFingerprints',
        'historySync.dirtyFolders',
        'historySync.deletedFolders',
    ]
    missing = [token for token in required if token not in html]
    assert not missing, missing
