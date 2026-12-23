'''Prompt template library: defaults, CRUD, validation, persistence, and path safety.'''
from __future__ import annotations

import json
import re

import pytest
from fastapi.testclient import TestClient

import server


NL = chr(10)
CR = chr(13)
NUL = chr(0)
ESC = chr(27)

DEFAULT_BODIES = {
    'Explain Simply': 'Explain {{topic}} clearly for a high-school student using one concrete analogy and a 3-bullet summary.',
    'Debug Traceback': 'Analyze this error traceback, identify the exact root cause, and give the minimal fix:' + NL + NL + '```' + NL + '{{error}}' + NL + '```',
    'Study Kit from Notes': '/study Turn these notes into a concise summary, 8 flashcards, and a 5-question quiz:' + NL + NL + '{{notes}}',
    '3D Print Bracket': '/cad Design a parametric OpenSCAD part for {{part}} with wall thickness {{thickness}}mm and clean mounting holes.',
    'Compare Options': '/research Compare {{option_a}} vs {{option_b}} in a concise table covering pros, cons, cost, and best use case.',
    'Build Website': "Build a complete, responsive website for {{brand_or_product}} with the main goal: {{goal}}. Automatically include the full Proxima 5-part creative & motion stack: p5.js 2.4.0 generative canvas background, Three.js r188+ WebGPURenderer hero with WebGL 2 fallback, GSAP 3.15.1 ScrollTrigger + SplitText choreography, Magic UI component patterns, and Motion v15 micro-interactions. Add the prefers-reduced-motion guard, cap devicePixelRatio at 2, pause offscreen loops with IntersectionObserver, keep GSAP on scroll/timelines and Motion on component state/gestures with no same-property conflicts, and return complete working single-file HTML (or React + Tailwind with real Magic UI components if requested) using verified CDN URLs and zero console errors.",
}


def _titles(client) -> list[str]:
    response = client.get('/api/templates')
    assert response.status_code == 200
    return [entry['title'] for entry in response.json()['templates']]


def _create(client, **overrides):
    payload = {
        'title': 'Release Notes',
        'body': 'Write concise release notes for {{version}} from these changes:' + NL + NL + '{{changes}}',
    }
    payload.update(overrides)
    return client.post('/api/templates', json=payload)


def test_default_templates_are_exact_and_built_in(client):
    response = client.get('/api/templates')
    assert response.status_code == 200
    data = response.json()
    templates = data['templates']
    assert [entry['title'] for entry in templates] == list(DEFAULT_BODIES)
    for entry in templates:
        assert entry['builtIn'] is True
        assert entry['pinned'] is False
        assert entry['body'] == DEFAULT_BODIES[entry['title']]
        assert re.fullmatch(server.TEMPLATE_ID_PATTERN, entry['id'])
    assert len({entry['id'] for entry in templates}) == 6
    assert data['count'] == 6
    assert data['max_title_length'] == server.TEMPLATE_TITLE_MAX
    assert data['max_body_length'] == server.TEMPLATE_BODY_MAX
    assert data['path'] == 'backend/templates.json'
    assert not server.TEMPLATES_FILE.exists()


def test_create_template_writes_json_and_survives_reload(client):
    body = 'Write concise release notes for {{version}} from these changes:' + NL + NL + '{{changes}}'
    response = _create(
        client,
        title='  Release Notes  ',
        body='  ' + body.replace(NL, CR + NL) + '  ',
        pinned=True,
    )
    assert response.status_code == 201, response.text
    data = response.json()
    created = data['template']
    assert re.fullmatch(r'tpl-[0-9a-f]{12}', created['id'])
    assert created == {
        'id': created['id'],
        'title': 'Release Notes',
        'body': body,
        'builtIn': False,
        'pinned': True,
    }
    assert data['templates'][-1] == created
    assert server.TEMPLATES_FILE.is_file()
    stored = json.loads(server.TEMPLATES_FILE.read_text(encoding='utf-8'))
    assert stored['version'] == 1
    assert stored['templates'][-1] == created

    # A fresh client (and a fresh read from disk) still sees the saved template.
    with TestClient(server.app) as fresh:
        fetched = fresh.get('/api/templates').json()['templates']
    assert fetched[-1] == created
    assert len(fetched) == 7


def test_duplicate_via_post_gets_new_id_and_is_not_built_in(client):
    original = client.get('/api/templates').json()['templates'][0]
    response = _create(client, title=original['title'] + ' (copy)', body=original['body'], pinned=False)
    assert response.status_code == 201
    duplicate = response.json()['template']
    assert duplicate['id'] != original['id']
    assert duplicate['builtIn'] is False
    assert duplicate['title'] == 'Explain Simply (copy)'
    assert duplicate['body'] == original['body']
    titles = _titles(client)
    assert titles.count('Explain Simply') == 1
    assert titles[-1] == 'Explain Simply (copy)'


def test_edit_built_in_keeps_built_in_flag_and_pin(client):
    response = client.put(
        '/api/templates/explain-simply',
        json={
            'title': 'Explain Like I Am Five',
            'body': 'Explain {{topic}} with one everyday analogy.',
            'pinned': True,
        },
    )
    assert response.status_code == 200, response.text
    updated = response.json()['template']
    assert updated == {
        'id': 'explain-simply',
        'title': 'Explain Like I Am Five',
        'body': 'Explain {{topic}} with one everyday analogy.',
        'builtIn': True,
        'pinned': True,
    }
    stored = json.loads(server.TEMPLATES_FILE.read_text(encoding='utf-8'))['templates']
    assert stored[0] == updated
    fetched = client.get('/api/templates').json()['templates'][0]
    assert fetched == updated


def test_edit_custom_template_without_pinned_keeps_existing_pin(client):
    created = _create(client, pinned=True).json()['template']
    response = client.put(
        '/api/templates/' + created['id'],
        json={'title': 'Ship Notes', 'body': 'Summarize changes for {{audience}}.'},
    )
    assert response.status_code == 200, response.text
    updated = response.json()['template']
    assert updated['title'] == 'Ship Notes'
    assert updated['body'] == 'Summarize changes for {{audience}}.'
    assert updated['builtIn'] is False
    assert updated['pinned'] is True
    unpinned = client.put(
        '/api/templates/' + created['id'],
        json={'title': 'Ship Notes', 'body': 'Summarize changes for {{audience}}.', 'pinned': False},
    )
    assert unpinned.status_code == 200
    assert unpinned.json()['template']['pinned'] is False


def test_delete_template_persists_and_protects_built_in_defaults(client):
    created = _create(client).json()['template']
    response = client.delete('/api/templates/' + created['id'])
    assert response.status_code == 200
    data = response.json()
    assert data['deleted'] == created['id']
    assert all(entry['id'] != created['id'] for entry in data['templates'])
    stored = json.loads(server.TEMPLATES_FILE.read_text(encoding='utf-8'))['templates']
    assert all(entry['id'] != created['id'] for entry in stored)
    assert len(stored) == 6

    for template_id in ('explain-simply', 'debug-traceback', 'study-kit-from-notes', '3d-print-bracket', 'compare-options', 'build-website'):
        blocked = client.delete('/api/templates/' + template_id)
        assert blocked.status_code == 409
        assert 'Built-in templates can be edited or duplicated' in blocked.json()['detail']
    assert len(client.get('/api/templates').json()['templates']) == 6
    assert len(json.loads(server.TEMPLATES_FILE.read_text(encoding='utf-8'))['templates']) == 6

    missing = client.delete('/api/templates/does-not-exist')
    assert missing.status_code == 404
    missing_put = client.put(
        '/api/templates/does-not-exist',
        json={'title': 'Gone', 'body': 'Missing template.'},
    )
    assert missing_put.status_code == 404


@pytest.mark.parametrize(
    'payload',
    [
        {'title': '', 'body': 'Body'},
        {'title': '   ', 'body': 'Body'},
        {'title': 'x' * 81, 'body': 'Body'},
        {'title': 'Line' + NL + 'Break', 'body': 'Body'},
        {'title': 'Tab' + chr(9) + 'Title', 'body': 'Body'},
        {'title': 'Null' + NUL + 'Title', 'body': 'Body'},
        {'title': 123, 'body': 'Body'},
        {'title': 'Ok', 'body': ''},
        {'title': 'Ok', 'body': '   ' + NL + chr(9) + '  '},
        {'title': 'Ok', 'body': 'x' * 4001},
        {'title': 'Ok', 'body': 'Bad' + NUL + 'Body'},
        {'title': 'Ok', 'body': 'Bad' + ESC + 'Body'},
        {'title': 'Ok'},
        {'body': 'Body'},
        {'title': 'Ok', 'body': 'Body', 'extra': 1},
        {'title': 'Ok', 'body': 'Body', 'builtIn': True},
        {'title': 'Ok', 'body': 'Body', 'id': 'chosen-id'},
        {'title': 'Ok', 'body': 'Body', 'pinned': 'yes'},
    ],
)
def test_create_rejects_invalid_payloads(client, payload):
    response = client.post('/api/templates', json=payload)
    assert response.status_code == 422, (payload, response.text)
    assert not server.TEMPLATES_FILE.exists()
    assert len(_titles(client)) == 6


def test_create_accepts_max_lengths(client):
    response = _create(client, title='t' * server.TEMPLATE_TITLE_MAX, body='b' * server.TEMPLATE_BODY_MAX)
    assert response.status_code == 201
    assert len(response.json()['template']['title']) == server.TEMPLATE_TITLE_MAX
    assert len(response.json()['template']['body']) == server.TEMPLATE_BODY_MAX


@pytest.mark.parametrize(
    'payload',
    [
        {'title': '', 'body': 'Body'},
        {'title': '   ', 'body': 'Body'},
        {'title': 'x' * 81, 'body': 'Body'},
        {'title': 'Bad' + NL + 'Title', 'body': 'Body'},
        {'title': 'Ok', 'body': '   '},
        {'title': 'Ok', 'body': 'x' * 4001},
        {'title': 'Ok', 'body': 'Bad' + NUL + 'Body'},
        {'title': 'Ok', 'body': 'Body', 'builtIn': False},
        {'title': 'Ok', 'body': 'Body', 'id': 'other'},
        {'title': 'Ok', 'body': 'Body', 'extra': True},
        {'title': 'Ok', 'body': 'Body', 'pinned': 'true'},
        {'body': 'Body'},
        {'title': 'Ok'},
    ],
)
def test_update_rejects_invalid_payloads_without_changing_defaults(client, payload):
    response = client.put('/api/templates/explain-simply', json=payload)
    assert response.status_code == 422, (payload, response.text)
    assert not server.TEMPLATES_FILE.exists()
    first = client.get('/api/templates').json()['templates'][0]
    assert first['body'] == DEFAULT_BODIES['Explain Simply']


@pytest.mark.parametrize(
    'bad_id',
    [
        '..',
        '.',
        '..%2F..%2Fetc%2Fpasswd',
        '..%5C..%5Cserver.py',
        '%2e%2e%2f%2e%2e%2fserver.py',
        'Bad_ID',
        'UPPER',
        'bad.id',
        'bad%20id',
        'a' * 65,
        '-leading',
        'bad%00id',
        'bad%2Fid',
    ],
)
def test_ids_reject_traversal_and_unsafe_characters(client, bad_id):
    created = _create(client).json()['template']
    before = server.TEMPLATES_FILE.read_bytes()
    put_response = client.put(
        '/api/templates/' + bad_id,
        json={'title': 'Injected', 'body': 'Injected body.'},
    )
    delete_response = client.delete('/api/templates/' + bad_id)
    assert put_response.status_code in (404, 405, 422), (bad_id, put_response.status_code, put_response.text[:200])
    assert delete_response.status_code in (404, 405, 422), (bad_id, delete_response.status_code, delete_response.text[:200])
    assert server.TEMPLATES_FILE.read_bytes() == before
    remaining = client.get('/api/templates').json()['templates']
    assert [entry['id'] for entry in remaining if entry['id'] == created['id']] == [created['id']]
    for path in server.TEMPLATES_FILE.parent.iterdir():
        if path.name.startswith('templates-') and path.suffix == '.json':
            raise AssertionError('Leftover temp file: ' + path.name)


def test_template_limit_returns_conflict(client, monkeypatch):
    monkeypatch.setattr(server, 'TEMPLATES_MAX', 7)
    assert _create(client).status_code == 201
    blocked = _create(client, title='One Too Many')
    assert blocked.status_code == 409
    assert 'Template limit reached' in blocked.json()['detail']
    assert len(client.get('/api/templates').json()['templates']) == 7


def test_corrupt_templates_file_falls_back_to_defaults(client):
    server.TEMPLATES_FILE.write_text('{not json', encoding='utf-8')
    response = client.get('/api/templates')
    assert response.status_code == 200
    assert [entry['title'] for entry in response.json()['templates']] == list(DEFAULT_BODIES)


def test_stored_file_ignores_unsafe_or_malformed_entries(client):
    created = _create(client).json()['template']
    server.TEMPLATES_FILE.write_text(
        json.dumps(
            {
                'version': 1,
                'templates': [
                    {'id': '../../server.py', 'title': 'Bad', 'body': 'Bad'},
                    {'id': 'BAD_ID', 'title': 'Bad', 'body': 'Bad'},
                    {'id': created['id'], 'title': created['title'], 'body': created['body'], 'pinned': True},
                    {'id': created['id'], 'title': 'Duplicate', 'body': 'Duplicate'},
                    {'id': 'bad-body', 'title': 'Bad body', 'body': ''},
                ],
            }
        ),
        encoding='utf-8',
    )
    templates = client.get('/api/templates').json()['templates']
    assert len(templates) == 1
    assert templates[0]['id'] == created['id']
    assert templates[0]['pinned'] is True
