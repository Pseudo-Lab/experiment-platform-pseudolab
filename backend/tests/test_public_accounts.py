import asyncio
import base64
import hashlib
import json
import re
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app.core.auth import hash_password
from app.core.account_sessions import create_account_session
from app.core.config import settings
from app.core import google_oidc
from app.main import app


@pytest.fixture
def clients(monkeypatch, mock_d1):
    monkeypatch.setattr(settings, "ADMIN_USERNAME", "admin")
    monkeypatch.setattr(settings, "ADMIN_PASSWORD_HASH", hash_password("synthetic", iterations=1000))
    monkeypatch.setattr(settings, "AUTH_SESSION_SECRET", "synthetic-session-secret")
    monkeypatch.setattr(settings, "AUTH_COOKIE_SECURE", True)
    monkeypatch.setattr(settings, "GOOGLE_OAUTH_CLIENT_ID", "test-client")
    monkeypatch.setattr(settings, "GOOGLE_OAUTH_CLIENT_SECRET", "synthetic-secret")
    monkeypatch.setattr(settings, "GOOGLE_OAUTH_REDIRECT_URI", "https://testserver/api/v1/auth/google/callback")
    out = []
    for name in ['a', 'b']:
        mock_d1.execute("INSERT INTO platform_account VALUES (?, ?, ?)", [name, 'google-' + name, int(time.time())])
        token = asyncio.run(create_account_session(name))
        c = TestClient(app, base_url="https://testserver")
        c.cookies.set(settings.AUTH_COOKIE_NAME, token)
        out.append(c)
    admin = TestClient(app, base_url="https://testserver")
    assert admin.post('/api/v1/auth/login', json={'username': 'admin', 'password': 'synthetic'}).status_code == 200
    return *out, admin


def project(client, name):
    r = client.post('/api/v1/projects/', json={'id': name, 'name': name})
    assert r.status_code == 201, r.text
    return client.get(f'/api/v1/projects/{name}/api-key').json()['api_key']


@pytest.mark.parametrize('method,path,body', [
    ('GET', '/projects/', None), ('GET', '/experiments/', None),
    ('GET', '/experiments/missing/result', None), ('GET', '/segments/', None),
    ('GET', '/dashboard/github/overview', None), ('GET', '/placements/', None),
    ('GET', '/sdk/demo-config', None), ('POST', '/decide', {'key': 'missing', 'user_id': 'qa'}),
    ('POST', '/capture', {'event_type': 'view', 'user_id': 'qa'}),
    ('POST', '/projects/', {'id': 'forbidden', 'name': 'Forbidden'}),
])
def test_operations_workspace_requires_operator_even_for_sdk_routes(clients, method, path, body):
    a, _, _ = clients
    anonymous = TestClient(app, base_url='https://testserver')
    for client, expected in [(a, 403), (anonymous, 401)]:
        response = client.request(method, '/api/v1/admin/workspace' + path, json=body)
        assert response.status_code == expected, response.text
        assert response.headers['cache-control'] == 'no-store'


def test_operations_workspace_restores_legacy_features_without_normal_admin_bypass(clients, monkeypatch):
    a, b, password_admin = clients
    project(a, 'workspace-own')
    foreign_key = project(b, 'workspace-other')
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    assert b.post('/api/v1/feature-flags/', json={
        'flag_key': 'ops-flag', 'project_id': 'workspace-other', 'enabled': True,
    }).status_code == 201
    assert b.post('/api/v1/experiments/', json={
        'id': 'ops-exp', 'name': 'Other experiment', 'project_id': 'workspace-other',
        'flag_key': 'ops-flag', 'event_model': 'sdk_v1', 'primary_metric': 'purchase',
    }).status_code == 201
    base = '/api/v1/admin/workspace'
    assert {p['id'] for p in a.get(base + '/projects/').json()} == {'workspace-own', 'workspace-other'}
    assert a.get(base + '/projects/workspace-other').status_code == 200
    assert a.get(base + '/projects/workspace-other/api-key').json()['api_key'] == foreign_key
    for path in ['/experiments/ops-exp', '/experiments/ops-exp/result',
                 '/experiments/ops-exp/decisions', '/segments/', '/placements/',
                 '/dashboard/github/overview?window=7d', '/dashboard/discord/overview?window=7d']:
        actual = a.get(base + path)
        legacy = password_admin.get('/api/v1' + path)
        assert actual.status_code == legacy.status_code == 200, (path, actual.text, legacy.text)
    patched = a.patch(base + '/projects/workspace-other', json={'base_url': 'https://example.invalid'})
    assert patched.status_code == 200
    assert patched.json()['base_url'] == 'https://example.invalid'
    assert a.get('/api/v1/projects/workspace-other').status_code == 404
    assert [p['id'] for p in a.get('/api/v1/projects/').json()] == ['workspace-own']
    assert a.get('/api/v1/experiments/ops-exp').status_code == 404
    assert a.get('/api/v1/experiments/ops-exp/result').status_code == 403
    assert a.post('/api/v1/decide', json={'key': 'ops-flag', 'user_id': 'qa'}).status_code == 401
    assert a.post(base + '/decide', json={'key': 'ops-flag', 'user_id': 'qa'}).status_code == 404
    assert a.post(base + '/decide', headers={'X-API-Key': foreign_key}, json={'key': 'ops-flag', 'user_id': 'qa'}).status_code == 200
    assert a.get('/api/v1/auth/me').json()['user']['is_admin'] is True
    assert a.get(base + '/auth/me').status_code == 404
    assert a.post(base + '/bug-reports/upload', content=b'x' * (1024 * 1024 + 1)).status_code == 404
    assert a.patch(base + '/projects/workspace-other', json={'base_url': 'https://evil.invalid'},
                   headers={'Origin': 'https://evil.invalid'}).status_code == 403
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', '')
    assert a.get(base + '/projects/').status_code == 403



def test_operations_sdk_retains_tenant_guards_and_owned_event_storage(clients, mock_d1, monkeypatch):
    a, b, recovery = clients
    owned_key = project(b, 'private-sdk')
    demo_key = project(recovery, 'legacy-demo')
    assert b.post('/api/v1/feature-flags/', json={'flag_key': 'private-sdk-flag', 'project_id': 'private-sdk'}).status_code == 201
    assert recovery.post('/api/v1/feature-flags/', json={'flag_key': 'demo-flag', 'project_id': 'legacy-demo'}).status_code == 201
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    base = '/api/v1/admin/workspace'
    legacy_event = {'type': 'impression', 'key': 'private-sdk-flag', 'user_id': 'qa', 'variant': 'control'}
    assert a.post(base + '/events', json=legacy_event).status_code == 401
    assert a.post(base + '/events', headers={'X-API-Key': demo_key}, json=legacy_event).status_code == 404
    forged = {'user_id': 'qa', 'event_name': 'purchase', 'properties': {'key': 'private-sdk-flag'}}
    for path, payload in [('/capture', forged), ('/ingest/events', {'events': [forged]})]:
        assert a.post(base + path, headers={'X-API-Key': demo_key}, json=payload).status_code == 404
    assert a.post(base + '/decide', headers={'X-API-Key': demo_key}, json={'key': 'private-sdk-flag', 'user_id': 'qa'}).status_code == 404
    assert a.post(base + '/decide', json={'key': 'demo-flag', 'user_id': 'qa'}).status_code == 200
    assert a.post(base + '/events', headers={'X-API-Key': owned_key}, json=legacy_event).status_code == 202
    assert mock_d1.execute('SELECT project_id FROM project_experiment_event').fetchall()[0][0] == 'private-sdk'
    assert mock_d1.execute('SELECT COUNT(*) FROM experiment_event').fetchone()[0] == 0
    assert mock_d1.execute('SELECT COUNT(*) FROM event_log').fetchone()[0] == 0
    assert a.post('/api/v1/events', headers={'X-API-Key': owned_key}, json=legacy_event).status_code == 403
    assert mock_d1.execute('SELECT COUNT(*) FROM project_experiment_event').fetchone()[0] == 1


def test_accounts_projects_and_revocation(clients, mock_d1):
    a, b, admin = clients
    project(admin, 'legacy')
    project(a, 'project-a')
    project(b, 'project-b')
    assert [p['id'] for p in a.get('/api/v1/projects/').json()] == ['project-a']
    for path in ['legacy', 'project-b', 'project-b/api-key', 'project-b/sdk-status']:
        assert a.get('/api/v1/projects/' + path).status_code == 404
    assert a.patch('/api/v1/projects/project-b', json={'base_url': 'https://example.com'}).status_code == 404
    assert a.delete('/api/v1/projects/project-b').status_code == 404
    assert len(admin.get('/api/v1/projects/').json()) == 3
    token = a.cookies.get(settings.AUTH_COOKIE_NAME)
    assert a.post('/api/v1/auth/logout').status_code == 200
    assert a.get('/api/v1/projects/', headers={'Cookie': f'{settings.AUTH_COOKIE_NAME}={token}'}).status_code == 401
    admin_token = admin.cookies.get(settings.AUTH_COOKIE_NAME)
    assert admin.post('/api/v1/auth/logout').status_code == 200
    assert admin.get('/api/v1/projects/', headers={'Cookie': f'{settings.AUTH_COOKIE_NAME}={admin_token}'}).status_code == 401


def test_sdk_diagnostics_preserves_project_and_result_authorization(clients, mock_d1):
    a, b, _ = clients
    key = project(a, 'diagnostic-a')
    project(b, 'diagnostic-b')
    assert a.post('/api/v1/feature-flags/', json={
        'flag_key': 'diag-flag', 'project_id': 'diagnostic-a', 'enabled': True,
    }).status_code == 201
    assert a.post('/api/v1/experiments/', json={
        'id': 'diag-exp', 'name': 'Diagnostic', 'project_id': 'diagnostic-a',
        'flag_key': 'diag-flag', 'event_model': 'sdk_v1', 'primary_metric': 'purchase',
    }).status_code == 201
    path = '/api/v1/projects/diagnostic-a/sdk-status?experiment_id=diag-exp'
    assert a.get(path).json()['diagnostics']['supported'] is True
    assert b.get(path).status_code == 404
    assert b.get('/api/v1/projects/diagnostic-b/sdk-status?experiment_id=diag-exp').status_code == 404
    anonymous = TestClient(app, base_url='https://testserver')
    assert anonymous.get(path, headers={'X-API-Key': key}).status_code == 401
    mock_d1.execute("INSERT INTO project_member(project_id,account_id,role) VALUES ('diagnostic-a','b','viewer')")
    # sdk-status already allows members to read aggregates; keys and /result remain protected.
    assert b.get(path).status_code == 200
    assert b.get('/api/v1/projects/diagnostic-a/api-key').status_code == 403
    assert b.get('/api/v1/experiments/diag-exp/result').status_code == 403
    mock_d1.execute("DELETE FROM project_member WHERE project_id='diagnostic-a' AND account_id='b'")
    assert b.get(path).status_code == 404


def test_automatic_project_id_keeps_ownership_and_sdk_scope(clients, mock_d1):
    a, b, _ = clients
    response = a.post('/api/v1/projects/', json={'name': 'Automatic'})
    assert response.status_code == 201
    project_id = response.json()['id']
    assert mock_d1.execute("SELECT account_id FROM project_owner WHERE project_id=?", [project_id]).fetchone()[0] == 'a'
    assert a.get('/api/v1/projects/' + project_id).status_code == 200
    assert b.get('/api/v1/projects/' + project_id).status_code == 404
    assert b.get('/api/v1/projects/' + project_id + '/api-key').status_code == 404
    assert b.get('/api/v1/projects/').json() == []
    key = a.get('/api/v1/projects/' + project_id + '/api-key').json()['api_key']
    sdk = TestClient(app, base_url='https://testserver')
    assert sdk.post('/api/v1/capture', json={'event_name': 'click', 'user_id': 'visitor'}, headers={'X-API-Key': key}).status_code == 202
    assert mock_d1.execute("SELECT project_id FROM event_log WHERE user_id='visitor'").fetchone()[0] == project_id


def test_resource_payloads_sdk_and_server_keys(clients):
    a, b, admin = clients
    ka, kb = project(a, 'project-a'), project(b, 'project-b')
    for c, name in [(a, 'a'), (b, 'b')]:
        r = c.post('/api/v1/feature-flags/', json={'flag_key': 'flag-' + name, 'project_id': 'project-' + name, 'enabled': True})
        assert r.status_code == 201, r.text
        r = c.post('/api/v1/experiments/', json={'id': 'exp-' + name, 'name': name, 'project_id': 'project-' + name, 'flag_key': 'flag-' + name})
        assert r.status_code == 201, r.text
    assert [f['flag_key'] for f in a.get('/api/v1/feature-flags/').json()] == ['flag-a']
    assert [e['id'] for e in a.get('/api/v1/experiments/').json()] == ['exp-a']
    for path in ['/experiments/exp-b', '/experiments/exp-b/visual-changes', '/feature-flags/flag-b/rules', '/feature-flags/flag-b/exposures']:
        assert a.get('/api/v1' + path).status_code == 404
    assert a.patch('/api/v1/experiments/exp-a', json={'project_id': 'project-b'}).status_code == 403
    assert a.patch('/api/v1/experiments/exp-a', json={'flag_key': 'flag-b'}).status_code == 404
    assert a.post('/api/v1/feature-flags/flag-a/rules', json={'segment_id': 'internal'}).status_code == 403
    for path in ['/dashboard/summary', '/segments/', '/analytics/events', '/admin/srm-check', '/visual-changes/id', '/reflections/summary']:
        assert a.get('/api/v1' + path).status_code == 403
    sdk = TestClient(app, base_url='https://testserver')
    for key in [None, kb]:
        headers = {'X-API-Key': key} if key else {}
        assert sdk.post('/api/v1/decide', json={'key': 'flag-a', 'user_id': 'visitor'}, headers=headers).status_code == (401 if key is None else 404)
        assert sdk.get('/api/v1/experiments/assignment?experiment_id=exp-a&uid=visitor', headers=headers).status_code == (401 if key is None else 404)
    assert sdk.post('/api/v1/decide', json={'key': 'flag-a', 'user_id': 'visitor'}, headers={'X-API-Key': ka}).status_code == 200
    for payload in [{'experiment_id': 'exp-b'}, {'properties': {'experiment_id': 'exp-b'}}]:
        assert sdk.post('/api/v1/capture', json={'event_name': 'click', 'user_id': 'visitor', **payload}, headers={'X-API-Key': ka}).status_code == 404
    assert sdk.post('/api/v1/capture', json={'event_name': 'click', 'user_id': 'visitor'}, headers={'X-API-Key': ka}).status_code == 202
    assert sdk.post('/api/v1/identify', json={'user_id': 'internal'}, headers={'X-API-Key': ka}).status_code == 403
    assert sdk.post('/api/v1/access/decide', json={}, headers={'Authorization': 'Bearer ' + ka}).status_code == 401
    server = a.post('/api/v1/projects/project-a/server-key').json()['server_key']
    assert sdk.post('/api/v1/access/decide', json={}, headers={'Authorization': 'Bearer ' + server}).status_code == 422
    assert sdk.post('/api/v1/capture', json={}, headers={'X-API-Key': server}).status_code == 401
    assert a.delete('/api/v1/projects/project-a/server-key').status_code == 204
    assert sdk.post('/api/v1/access/decide', json={}, headers={'Authorization': 'Bearer ' + server}).status_code == 401


@pytest.fixture
def provider(monkeypatch):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
    public.update(kid='test-key', alg='RS256', use='sig')
    state = {'nonce': '', 'claims': {}, 'exchange_count': 0}
    def handle(request):
        if str(request.url) == google_oidc.JWKS_URL:
            return httpx.Response(200, json={'keys': [public]})
        assert str(request.url) == google_oidc.TOKEN_URL
        body = parse_qs(request.content.decode())
        assert body['code_verifier'] and body['client_secret'] == ['synthetic-secret']
        challenge = base64.urlsafe_b64encode(hashlib.sha256(body['code_verifier'][0].encode()).digest()).decode().rstrip('=')
        assert challenge == state['challenge']
        state['exchange_count'] += 1
        claims = {'iss': 'https://accounts.google.com', 'aud': 'test-client', 'sub': 'new-google-sub',
                  'exp': int(time.time()) + 300, 'iat': int(time.time()), 'nonce': state['nonce'], **state['claims']}
        return httpx.Response(200, json={'id_token': jwt.encode(claims, key, algorithm='RS256', headers={'kid': 'test-key'})})
    original = httpx.AsyncClient
    monkeypatch.setattr(google_oidc.httpx, 'AsyncClient', lambda **kwargs: original(transport=httpx.MockTransport(handle), **kwargs))
    return state


def start(client, provider):
    r = client.get('/api/v1/auth/google/start', follow_redirects=False)
    assert r.status_code == 303
    assert r.headers['cache-control'] == 'no-store'
    assert 'HttpOnly' in r.headers['set-cookie'] and 'Secure' in r.headers['set-cookie']
    query = parse_qs(urlsplit(r.headers['location']).query)
    assert query['code_challenge_method'] == ['S256'] and query['scope'] == ['openid profile email']
    provider['nonce'] = query['nonce'][0]
    provider['challenge'] = query['code_challenge'][0]
    return query['state'][0]


def test_oidc_success_replay_sub_identity(clients, provider, mock_d1):
    client = TestClient(app, base_url='https://testserver')
    state = start(client, provider)
    callback = f'/api/v1/auth/google/callback?state={state}&code=synthetic'
    r = client.get(callback, follow_redirects=False)
    assert r.headers['location'] == '/login?oauth=success'
    assert client.get('/api/v1/auth/me').json()['user']['is_admin'] is False
    assert client.get('/api/v1/projects/').json() == []
    assert client.get(callback, follow_redirects=False).headers['location'] == '/login?oauth=failed'
    assert provider['exchange_count'] == 1
    assert mock_d1.execute("SELECT count(*) FROM platform_account WHERE google_sub='new-google-sub'").fetchone()[0] == 1


@pytest.mark.parametrize('claims', [
    {'iss': 'https://evil.example'}, {'aud': 'another-client'}, {'exp': 1},
    {'aud': ['test-client', 'other']}, {'nonce': 'wrong'}, {'sub': ''}, {'azp': 'evil-client'}, {'iat': int(time.time()) + 3600},
])
def test_oidc_rejects_claims(clients, provider, claims):
    provider['claims'] = claims
    c = TestClient(app, base_url='https://testserver')
    state = start(c, provider)
    r = c.get(f'/api/v1/auth/google/callback?state={state}&code=synthetic', follow_redirects=False)
    assert r.headers['location'] == '/login?oauth=failed'
    assert c.get('/api/v1/auth/me').json()['authenticated'] is False


def test_oidc_state_refusal_missing_config(clients, provider, monkeypatch):
    c = TestClient(app, base_url='https://testserver')
    state = start(c, provider)
    other = TestClient(app, base_url='https://testserver')
    assert other.get(f'/api/v1/auth/google/callback?state={state}&code=x', follow_redirects=False).headers['location'].endswith('failed')
    assert c.get(f'/api/v1/auth/google/callback?state={state}&error=access_denied', follow_redirects=False).headers['location'].endswith('failed')
    assert provider['exchange_count'] == 0
    assert c.get('/api/v1/auth/google/start', headers={'Origin': 'https://evil.example'}, follow_redirects=False).status_code == 403
    monkeypatch.setattr(settings, 'GOOGLE_OAUTH_CLIENT_SECRET', None)
    assert c.get('/api/v1/auth/providers').json() == {'google': False}
    assert c.get('/api/v1/auth/google/start').status_code == 503


def test_migration_replay_preservation_constraints(clients, mock_d1):
    a, b, admin = clients
    project(admin, 'legacy')
    project(a, 'project-a')
    before = list(mock_d1.execute('SELECT * FROM projects'))
    migration = (Path(__file__).parents[1] / 'migrations/034_public_accounts.sql').read_text()
    mock_d1.commit()
    mock_d1.executescript(migration)
    mock_d1.executescript(migration)
    assert list(mock_d1.execute('SELECT * FROM projects')) == before
    assert mock_d1.execute("SELECT 1 FROM project_owner WHERE project_id='legacy'").fetchone() is None
    assert list(mock_d1.execute('PRAGMA foreign_key_check')) == []
    assert mock_d1.execute("SELECT 1 FROM sqlite_master WHERE name='idx_project_owner_account'").fetchone()
    with pytest.raises(Exception):
        mock_d1.execute("INSERT INTO project_owner VALUES ('missing', 'a')")


def test_server_key_cannot_probe_internal_segment(clients, mock_d1):
    a, _, _ = clients
    project(a, 'project-a')
    assert a.post('/api/v1/feature-flags/', json={'flag_key': 'access-a', 'project_id': 'project-a', 'enabled': True,
        'payload': {'access_mode': 'committee', 'committee_segment_id': 'internal'}}).status_code == 201
    server = a.post('/api/v1/projects/project-a/server-key').json()['server_key']
    c = TestClient(app, base_url='https://testserver')
    r = c.post('/api/v1/access/decide', headers={'Authorization': 'Bearer ' + server}, json={'user_id': 'internal-user', 'flag_key': 'access-a'})
    assert r.status_code == 200, r.text
    assert r.json()['allow'] is False


def test_signature_and_unknown_key_rejected(clients):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    wrong = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
    public['kid'] = 'trusted'
    async def verify():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200, json={'keys': [public]}))) as c:
            claims = {'iss': 'https://accounts.google.com', 'aud': 'test-client', 'exp': int(time.time()) + 300,
                      'iat': int(time.time()), 'sub': 's', 'nonce': 'n'}
            for signing_key, kid in [(wrong, 'trusted'), (key, 'unknown')]:
                encoded = jwt.encode(claims, signing_key, algorithm='RS256', headers={'kid': kid})
                with pytest.raises((jwt.PyJWTError, ValueError)):
                    await google_oidc.verify_id_token(encoded, 'n', c)
            forged = jwt.encode(claims, 'attacker-secret', algorithm='HS256', headers={'kid': 'trusted'})
            with pytest.raises(ValueError):
                await google_oidc.verify_id_token(forged, 'n', c)
    asyncio.run(verify())


def test_security_storage_failure_blocks_admin(clients, monkeypatch):
    _, _, admin = clients
    from fastapi import HTTPException
    from app.db import d1
    async def unavailable(*args, **kwargs):
        raise HTTPException(503, 'Security storage unavailable')
    monkeypatch.setattr(d1, 'security_query', unavailable)
    r = admin.get('/api/v1/projects/')
    assert r.status_code == 503 and r.headers['cache-control'] == 'no-store'


def test_invalid_logout_does_not_create_revocation(clients, mock_d1):
    from app.core.auth import create_session_token
    c = TestClient(app, base_url='https://testserver')
    for token in [None, 'forged', 'a.b', create_session_token('admin', now=1)]:
        headers = {'Cookie': f'{settings.AUTH_COOKIE_NAME}={token}'} if token else {}
        response = c.post('/api/v1/auth/logout', headers=headers)
        assert response.status_code == 200
        assert 'Max-Age=0' in response.headers['set-cookie']
    assert mock_d1.execute('SELECT count(*) FROM revoked_admin_session').fetchone()[0] == 0


def test_capture_owner_lookup_failure_never_reads_person(clients, monkeypatch):
    from app.db import d1
    from app.services.event import event_service
    from app.schemas.event import EventCapture
    from fastapi import HTTPException
    async def unavailable(*args, **kwargs):
        raise HTTPException(503, 'unavailable')
    async def forbidden(*args, **kwargs):
        pytest.fail('Legacy lookup or write after security lookup failure')
    monkeypatch.setattr(d1, 'security_query', unavailable)
    monkeypatch.setattr(d1, 'query', forbidden)
    monkeypatch.setattr(d1, 'execute', forbidden)
    with pytest.raises(HTTPException) as error:
        asyncio.run(event_service.capture(EventCapture(event_name='click', user_id='u'), project_id='project-a'))
    assert error.value.status_code == 503


def test_owned_sdk_events_results_and_future_key_isolation(clients, mock_d1):
    a, b, admin = clients
    ka, kb = project(a, 'project-a'), project(b, 'project-b')
    sdk = TestClient(app, base_url='https://testserver')
    def track(key, event, headers):
        return sdk.post('/api/v1/events', json={'type': event, 'key': key, 'user_id': 'visitor', 'variant': 'control'}, headers=headers)
    assert track('future-b', 'impression', {'X-API-Key': ka}).status_code == 202
    for client, name in [(a, 'a'), (b, 'b')]:
        flag = 'flag-a' if name == 'a' else 'future-b'
        assert client.post('/api/v1/feature-flags/', json={'flag_key': flag, 'project_id': 'project-' + name, 'enabled': True}).status_code == 201
        assert client.post('/api/v1/experiments/', json={'id': 'exp-' + name, 'name': name, 'project_id': 'project-' + name, 'flag_key': flag, 'experiment_type': 'ab_test'}).status_code == 201
    assert b.get('/api/v1/experiments/exp-b/analytics').json()['impressions']['total'] == 0
    assert track('future-b', 'conversion', {'X-API-Key': ka}).status_code == 404
    assert a.get('/api/v1/experiments/exp-b/analytics').status_code == 404
    for event in ['impression', 'conversion']:
        assert track('flag-a', event, {'X-API-Key': ka}).status_code == 202
    assert sdk.post('/api/v1/decide', json={'key': 'flag-a', 'user_id': 'visitor'}, headers={'X-API-Key': ka}).status_code == 200
    result = a.get('/api/v1/experiments/exp-a/analytics')
    assert result.status_code == 200, result.text
    assert result.json()['impressions']['total'] == 1
    assert result.json()['conversions']['total'] == 1
    assert a.get('/api/v1/experiments/exp-a/available-events').json()['total_events'] == 2
    assert mock_d1.execute('SELECT count(*) FROM experiment_event').fetchone()[0] == 0
    assert mock_d1.execute('SELECT count(*) FROM project_experiment_event').fetchone()[0] == 3
    legacy_key = project(admin, 'legacy-sdk')
    assert track('legacy-custom', 'conversion', {'X-API-Key': legacy_key}).status_code == 202
    assert mock_d1.execute('SELECT count(*) FROM experiment_event').fetchone()[0] == 1
    for kind in ['quasi_experiment', 'rollout']:
        assert a.patch('/api/v1/experiments/exp-a', json={'experiment_type': kind}).status_code == 403
    migration = (Path(__file__).parents[1] / 'migrations/035_project_experiment_events.sql').read_text()
    mock_d1.executescript(migration)
    mock_d1.executescript(migration)
    assert mock_d1.execute('SELECT count(*) FROM project_experiment_event').fetchone()[0] == 3
    assert list(mock_d1.execute('PRAGMA foreign_key_check')) == []


from app.db.d1 import security_query as real_d1_query

@pytest.mark.parametrize('payload,fail', [
    ({'success': True, 'result': [{'success': True, 'results': []}]}, False),
    ({'success': True, 'result': []}, True),
    ({'success': True, 'result': {}}, True),
    ({'success': True, 'result': [{'success': True, 'results': []}] * 2}, True),
    ({'success': True, 'result': [None]}, True),
    ({'success': True, 'result': [{'results': []}]}, True),
    ({'success': True, 'result': [{'success': True, 'results': [None]}]}, True),
    ({'success': False, 'result': []}, True),
    ({'success': True, 'result': [{'success': False, 'results': []}]}, True),
    ({'success': True, 'result': [{'success': True}]}, True),
])
def test_real_security_transport_distinguishes_empty_and_failure(monkeypatch, payload, fail):
    from app.db import d1
    from fastapi import HTTPException
    monkeypatch.setattr(d1, '_get_endpoint', lambda *args: ('https://synthetic.invalid', 'synthetic'))
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=payload))) as client:
            async def get_client(): return client
            monkeypatch.setattr(d1, 'get_client', get_client)
            if fail:
                with pytest.raises(HTTPException) as error:
                    await real_d1_query('SELECT 1')
                assert error.value.status_code == 503
            else:
                assert await real_d1_query('SELECT 1') == []
    asyncio.run(run())


@pytest.mark.parametrize('failure', ['network', 'http', 'missing'])
def test_security_transport_failures_closed(monkeypatch, failure):
    from app.db import d1
    from fastapi import HTTPException
    monkeypatch.setattr(d1, '_get_endpoint', lambda *args: None if failure == 'missing' else ('https://synthetic.invalid', 'synthetic'))
    def handle(request):
        if failure == 'network': raise httpx.ConnectError('offline')
        return httpx.Response(500)
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            async def get_client(): return client
            monkeypatch.setattr(d1, 'get_client', get_client)
            with pytest.raises(HTTPException) as error:
                await real_d1_query('SELECT 1')
            assert error.value.status_code == 503
    asyncio.run(run())


def test_sdk_owner_storage_failure_does_not_fall_back_to_legacy(clients, monkeypatch):
    from app.db import d1
    from fastapi import HTTPException
    a, _, _ = clients
    key = project(a, 'project-a')
    original = d1.security_query
    async def query(sql, params=None):
        if 'project_owner' in sql: raise HTTPException(503, 'unavailable')
        return await original(sql, params)
    monkeypatch.setattr(d1, 'security_query', query)
    c = TestClient(app, base_url='https://testserver')
    assert c.post('/api/v1/events', headers={'X-API-Key': key}, json={'key':'unknown','type':'conversion','user_id':'u'}).status_code == 503


def test_email_and_role_claims_never_link_or_promote(clients, provider, mock_d1):
    for subject in ['separate-a', 'separate-b', 'separate-a']:
        provider['claims'] = {'sub': subject, 'email': 'same@example.invalid', 'email_verified': True,
                              'name': 'Same Name', 'is_admin': True, 'role': 'admin'}
        c = TestClient(app, base_url='https://testserver')
        state = start(c, provider)
        response = c.get(f'/api/v1/auth/google/callback?state={state}&code=synthetic', follow_redirects=False)
        assert response.headers['location'] == '/login?oauth=success'
        assert c.get('/api/v1/auth/me').json()['user']['is_admin'] is False
        assert c.get('/api/v1/segments/').status_code == 403
    assert mock_d1.execute("SELECT count(*) FROM platform_account WHERE google_sub LIKE 'separate-%'").fetchone()[0] == 2
    assert mock_d1.execute("SELECT count(*) FROM platform_account_profile WHERE email='same@example.invalid'").fetchone()[0] == 2


@pytest.mark.parametrize('field,value', [
    ('GOOGLE_OAUTH_CLIENT_ID', ''), ('GOOGLE_OAUTH_CLIENT_SECRET', ''),
    ('AUTH_SESSION_SECRET', ''), ('AUTH_COOKIE_SECURE', False),
    ('GOOGLE_OAUTH_REDIRECT_URI', 'http://testserver/api/v1/auth/google/callback'),
    ('GOOGLE_OAUTH_REDIRECT_URI', 'https://testserver/elsewhere'),
    ('GOOGLE_OAUTH_REDIRECT_URI', 'https://['),
    ('GOOGLE_OAUTH_REDIRECT_URI', 'https://user@testserver/api/v1/auth/google/callback'),
    ('GOOGLE_OAUTH_REDIRECT_URI', 'https://testserver/api/v1/auth/google/callback?next=evil'),
])
def test_partial_config_disables_provider(clients, monkeypatch, field, value):
    monkeypatch.setattr(settings, field, value)
    c = TestClient(app, base_url='https://testserver')
    assert c.get('/api/v1/auth/providers').json() == {'google': False}
    assert c.get('/api/v1/auth/google/start').status_code == 503


def test_expired_attempt_and_member_session(clients, provider, mock_d1):
    a, _, _ = clients
    mock_d1.execute('UPDATE platform_session SET expires_at = 1')
    assert a.get('/api/v1/auth/me').json()['authenticated'] is False
    assert a.get('/api/v1/projects/').status_code == 401
    c = TestClient(app, base_url='https://testserver')
    state = start(c, provider)
    mock_d1.execute('UPDATE oauth_attempt SET expires_at = 1')
    assert c.get(f'/api/v1/auth/google/callback?state={state}&code=x', follow_redirects=False).headers['location'].endswith('failed')
    assert provider['exchange_count'] == 0


def test_owned_v1_readout_and_nested_reference_isolation(clients, mock_d1):
    a, b, admin = clients
    ka, kb = project(a, 'project-a'), project(b, 'project-b')
    sdk = TestClient(app, base_url='https://testserver')
    for member, name in [(a, 'a'), (b, 'b')]:
        assert member.post('/api/v1/feature-flags/', json={
            'flag_key': 'flag-' + name, 'project_id': 'project-' + name, 'enabled': True,
        }).status_code == 201
        mock_d1.execute("""INSERT INTO experiments
            (id, name, project_id, flag_key, status, primary_metric, event_model, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'running', 'purchase', 'sdk_v1', '2026-01-01', '2026-01-01')""",
            ['exp-' + name, name, 'project-' + name, 'flag-' + name])
    response = sdk.post('/api/v1/decide', headers={'X-API-Key': ka}, json={
        'key': 'flag-a', 'user_id': 'visitor', 'event_model': 'sdk_v1', 'experiment_id': 'exp-a',
    })
    assert response.status_code == 200, response.text
    context = {**response.json()['tracking_context'], 'impression_id': 'view', 'session_id': 'tab'}
    payload = {'user_id': 'visitor', 'event_name': 'exp_exposure', 'event_id': 'view',
               'experiment_id': 'exp-a', 'variant': context['variant'], 'session_id': 'tab',
               'tracking_context': context, 'sdk_event_type': 'exposure'}
    for _ in range(2):
        assert sdk.post('/api/v1/capture', headers={'X-API-Key': ka}, json=payload).status_code == 202
    assert sdk.post('/api/v1/capture', headers={'X-API-Key': kb}, json=payload).status_code == 404
    forged = {**payload, 'tracking_context': {**context, 'experiment_id': 'exp-b'}}
    assert sdk.post('/api/v1/capture', headers={'X-API-Key': ka}, json=forged).status_code == 404
    assert sdk.post('/api/v1/ingest/events', headers={'X-API-Key': ka}, json={'events': [forged]}).status_code == 404
    # Legacy rows must never override an owned v1 experiment's explicit source.
    assert sdk.post('/api/v1/events', headers={'X-API-Key': ka}, json={
        'user_id': 'visitor', 'type': 'impression', 'key': 'flag-a', 'experiment_id': 'exp-a', 'variant': 'control',
    }).status_code == 202
    analytics = a.get('/api/v1/experiments/exp-a/analytics').json()
    assert analytics['impressions']['total'] == 1
    assert analytics['statistical_significance']['p_value'] is None
    assert a.get('/api/v1/experiments/exp-a/available-events').json()['event_types'] == ['exp_exposure']
    assert b.get('/api/v1/experiments/exp-b/analytics').json()['impressions']['total'] == 0
    assert b.get('/api/v1/experiments/exp-a/analytics').status_code == 404
    assert a.get('/api/v1/experiments/exp-a/result').status_code == 403
    row = mock_d1.execute('SELECT event_id, cohort_id FROM event_log').fetchone()
    assert row['event_id'].startswith('sdk_v1:') and row['cohort_id'] is None
    for endpoint in ['/projects/', '/projects/project-a']:
        assert 'api_key' not in a.get('/api/v1' + endpoint).text


@pytest.mark.parametrize('event_model', ['legacy', 'sdk_v1'])
def test_member_starts_flag_experiment_without_shared_placements(clients, mock_d1, event_model):
    a, b, _ = clients
    key = project(a, 'project-a')
    other_key = project(b, 'project-b')
    assert a.post('/api/v1/feature-flags/', json={
        'flag_key': 'launch-flag', 'project_id': 'project-a', 'enabled': True, 'rollout_pct': 100,
    }).status_code == 201
    assert a.post('/api/v1/feature-flags/launch-flag/rules', json={
        'variant': 'treatment', 'rollout_pct': 50,
    }).status_code == 201
    created = a.post('/api/v1/experiments/', json={
        'id': 'launch-exp', 'name': 'Member launch', 'project_id': 'project-a',
        'flag_key': 'launch-flag', 'event_model': event_model,
    })
    assert created.status_code == 201
    assert a.post('/api/v1/experiments/launch-exp/placements', json={}).status_code == 403
    assert a.patch('/api/v1/experiments/launch-exp', json={'status': 'running'}).status_code == 422
    assert b.patch('/api/v1/experiments/launch-exp', json={'status': 'running', 'primary_metric': 'purchase'}).status_code == 404
    response = a.patch('/api/v1/experiments/launch-exp', json={'status': 'running', 'primary_metric': 'purchase'})
    assert response.status_code == 200, response.text
    assert response.json()['status'] == 'running'
    assert mock_d1.execute('SELECT count(*) FROM experiment_placement_config').fetchone()[0] == 0
    sdk = TestClient(app, base_url='https://testserver')
    decision = sdk.post('/api/v1/decide', headers={'X-API-Key': key}, json={
        'key': 'launch-flag', 'user_id': 'visitor', 'experiment_id': 'launch-exp',
        **({'event_model': 'sdk_v1'} if event_model == 'sdk_v1' else {}),
    })
    assert decision.status_code == 200
    assert decision.json()['variant'] in {'control', 'treatment'}
    assert sdk.post('/api/v1/decide', headers={'X-API-Key': other_key}, json={
        'key': 'launch-flag', 'user_id': 'visitor',
    }).status_code == 404
    if event_model == 'sdk_v1':
        context = {**decision.json()['tracking_context'], 'impression_id': 'launch-view', 'session_id': 'tab'}
        payload = {'user_id': 'visitor', 'event_name': 'exp_exposure', 'event_id': 'launch-view',
                   'experiment_id': 'launch-exp', 'variant': context['variant'], 'session_id': 'tab',
                   'tracking_context': context, 'sdk_event_type': 'exposure'}
        endpoint = '/api/v1/capture'
        action = {**payload, 'event_name': 'purchase', 'event_id': 'purchase-event', 'sdk_event_type': 'conversion'}
    else:
        endpoint = '/api/v1/events'
        payload = {'user_id': 'visitor', 'key': 'launch-flag', 'experiment_id': 'launch-exp',
                   'variant': decision.json()['variant'], 'type': 'impression'}
        action = {**payload, 'type': 'conversion'}
    assert sdk.post(endpoint, headers={'X-API-Key': other_key}, json=payload).status_code == 404
    assert sdk.post(endpoint, headers={'X-API-Key': key}, json=payload).status_code == 202
    assert sdk.post(endpoint, headers={'X-API-Key': key}, json=action).status_code == 202
    analytics = a.get('/api/v1/experiments/launch-exp/analytics').json()
    assert analytics['impressions']['total'] == 1
    assert analytics['conversions']['total'] == 1
    assert b.get('/api/v1/experiments/launch-exp/analytics').status_code == 404
    assert a.patch('/api/v1/experiments/launch-exp', json={'status': 'paused'}).status_code == 200
    assert a.patch('/api/v1/experiments/launch-exp', json={'status': 'running'}).status_code == 200


@pytest.mark.parametrize("invalid", [
    {"status": "running", "primary_metric": " \t "},
    {"status": "running", "end_at": "2026-05-26T15:00:00Z"},
])
def test_owned_sdk_launch_rejects_invalid_input_without_writes(clients, invalid):
    a, b, _ = clients
    project(a, "validation-project")
    assert a.post("/api/v1/feature-flags/", json={
        "flag_key": "validation-flag", "project_id": "validation-project",
        "enabled": True, "rollout_pct": 50,
    }).status_code == 201
    created = a.post("/api/v1/experiments/", json={
        "id": "validation-exp", "name": "Validation", "event_model": "sdk_v1",
        "project_id": "validation-project", "flag_key": "validation-flag",
        "primary_metric": "purchase", "start_at": "2026-05-27T15:00:00Z",
        "end_at": "2026-05-28T15:00:00Z",
    })
    assert created.status_code == 201
    path = "/api/v1/experiments/validation-exp"
    assert b.patch(path, json=invalid).status_code == 404
    assert a.patch(path, json=invalid).status_code == 422
    assert a.get(path).json() == created.json()


def test_owned_launch_requires_active_same_project_flag(clients, mock_d1):
    a, b, admin = clients
    project(a, 'project-a')
    project(b, 'project-b')
    assert a.post('/api/v1/experiments/', json={
        'id': 'launch-exp', 'name': 'Launch', 'project_id': 'project-a', 'primary_metric': 'purchase',
    }).status_code == 201
    assert a.patch('/api/v1/experiments/launch-exp', json={'status': 'running'}).status_code == 400
    assert b.post('/api/v1/feature-flags/', json={'flag_key': 'other-flag', 'project_id': 'project-b'}).status_code == 201
    # Even an administrator cannot use the owned-project exception with a foreign flag.
    assert admin.patch('/api/v1/experiments/launch-exp', json={
        'status': 'running', 'flag_key': 'other-flag',
    }).status_code == 400
    assert a.post('/api/v1/feature-flags/', json={'flag_key': 'own-flag', 'project_id': 'project-a'}).status_code == 201
    assert a.patch('/api/v1/experiments/launch-exp', json={'flag_key': 'own-flag'}).status_code == 200
    assert a.post('/api/v1/feature-flags/own-flag/archive').status_code == 200
    assert a.patch('/api/v1/experiments/launch-exp', json={'status': 'running'}).status_code == 400
    assert a.get('/api/v1/experiments/launch-exp').json()['status'] == 'draft'
    assert b.post('/api/v1/feature-flags/own-flag/restore').status_code == 404
    assert a.post('/api/v1/feature-flags/own-flag/restore').status_code == 200
    assert a.patch('/api/v1/experiments/launch-exp', json={'status': 'running'}).status_code == 400
    assert a.patch('/api/v1/feature-flags/own-flag', json={'enabled': True}).status_code == 200
    assert a.patch('/api/v1/experiments/launch-exp', json={'status': 'running'}).status_code == 200
    assert a.post('/api/v1/feature-flags/own-flag/archive', content='not-json').status_code == 422
    assert a.post('/api/v1/feature-flags/', content='').status_code == 404


def test_owned_launch_storage_failure_does_not_bypass_checks(clients, monkeypatch):
    from app.db import d1
    from fastapi import HTTPException
    a, _, admin = clients
    project(a, 'project-a')
    assert a.post('/api/v1/feature-flags/', json={'flag_key': 'launch-flag', 'project_id': 'project-a'}).status_code == 201
    assert a.post('/api/v1/experiments/', json={
        'id': 'launch-exp', 'name': 'Launch', 'project_id': 'project-a',
        'flag_key': 'launch-flag', 'primary_metric': 'purchase',
    }).status_code == 201
    original = d1.security_query
    async def unavailable(sql, params=None):
        if 'project_owner' in sql:
            raise HTTPException(503, 'Unavailable')
        return await original(sql, params)
    monkeypatch.setattr(d1, 'security_query', unavailable)
    assert admin.patch('/api/v1/experiments/launch-exp', json={'status': 'running'}).status_code == 503
    assert admin.get('/api/v1/experiments/launch-exp').json()['status'] == 'draft'


def test_canonical_start_uses_fixed_origin_without_attempt_on_other_host(clients, mock_d1):
    other = TestClient(app, base_url='https://other.example')
    r = other.get('/api/v1/auth/google/start', params={'return_to': '/api-key', 'next': 'https://evil.example'}, headers={'Host': 'evil.example'}, follow_redirects=False)
    assert r.status_code == 303
    assert r.headers['location'] == 'https://testserver/api/v1/auth/google/start'
    assert 'set-cookie' not in r.headers
    assert mock_d1.execute('SELECT count(*) FROM oauth_attempt').fetchone()[0] == 0
    assert other.post('/api/v1/auth/login', json={'username': 'admin', 'password': 'synthetic'}).status_code == 200
    assert other.get('/api/v1/auth/google/callback', follow_redirects=False).headers['location'] == '/login?oauth=failed'


@pytest.mark.parametrize('uri', [None, 'https://testserver:bad/api/v1/auth/google/callback', 'https://testserver:0/api/v1/auth/google/callback', 'https://testserver:99999/api/v1/auth/google/callback', 'https://test server/api/v1/auth/google/callback', 'https://testserver\\evil/api/v1/auth/google/callback', 'https://testserver/api/v1/auth/google/callback\n', 'https://%65vil/api/v1/auth/google/callback'])
def test_canonical_invalid_config_fails_closed(clients, monkeypatch, uri):
    monkeypatch.setattr(settings, 'GOOGLE_OAUTH_REDIRECT_URI', uri)
    c = TestClient(app, base_url='https://other.example')
    assert c.get('/api/v1/auth/providers').json() == {'google': False}
    r = c.get('/api/v1/auth/google/start', follow_redirects=False)
    assert r.status_code == 503 and 'location' not in r.headers and 'set-cookie' not in r.headers


def test_canonical_origin_normalizes_default_port_and_case(clients, monkeypatch):
    monkeypatch.setattr(settings, 'GOOGLE_OAUTH_REDIRECT_URI', 'https://TESTSERVER:443/api/v1/auth/google/callback')
    c = TestClient(app, base_url='https://testserver')
    r = c.get('/api/v1/auth/google/start', follow_redirects=False)
    assert r.headers['location'].startswith(google_oidc.AUTHORIZE_URL)


@pytest.mark.parametrize('forwarded', [{}, {'X-Forwarded-Proto': 'https'}, {'X-Forwarded-Proto': 'http', 'X-Forwarded-Host': 'evil.example'}])
def test_canonical_start_behind_tls_terminating_proxy(clients, monkeypatch, forwarded):
    origin = 'https://iterglow.pseudolab-devfactory.com'
    monkeypatch.setattr(settings, 'GOOGLE_OAUTH_REDIRECT_URI', origin + '/api/v1/auth/google/callback')
    monkeypatch.setattr(settings, 'BACKEND_CORS_ORIGINS', [origin])
    # TestClient does not turn these forwarding headers into a trusted external scheme.
    c = TestClient(app, base_url='http://iterglow.pseudolab-devfactory.com')
    r = c.get('/api/v1/auth/google/start', headers={'Origin': origin, **forwarded}, follow_redirects=False)
    assert r.status_code == 303 and r.headers['location'].startswith(google_oidc.AUTHORIZE_URL)
    assert parse_qs(urlsplit(r.headers['location']).query)['redirect_uri'] == [origin + '/api/v1/auth/google/callback']
    assert 'Secure' in r.headers['set-cookie'] and 'Domain=' not in r.headers['set-cookie']


def test_explicit_google_admin_scope_preserves_identity_and_owners(clients, monkeypatch, mock_d1):
    a, b, password_admin = clients
    project(password_admin, 'legacy')
    project(a, 'own')
    project(b, 'other')
    for c, key, pid in [(password_admin, 'legacy-flag', 'legacy'), (b, 'other-flag', 'other'), (a, 'own-flag', 'own')]:
        assert c.post('/api/v1/feature-flags/', json={'flag_key': key, 'project_id': pid, 'enabled': True}).status_code == 201
        assert c.post('/api/v1/experiments/', json={'id': key, 'name': key, 'project_id': pid, 'flag_key': key}).status_code == 201
    mock_d1.execute("INSERT INTO project_member(project_id, account_id, role) VALUES ('other', 'a', 'viewer')")
    mock_d1.commit()
    before = [tuple(r) for r in mock_d1.execute('SELECT * FROM project_owner')]
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    me = a.get('/api/v1/auth/me').json()['user']
    assert me['is_admin'] is True and me['account_id'] == 'a'
    assert {p['id']: p['access_role'] for p in a.get('/api/v1/projects/').json()} == {'own': 'owner', 'other': 'viewer'}
    assert {e['id'] for e in a.get('/api/v1/experiments/').json()} == {'own-flag', 'other-flag'}
    assert {f['flag_key'] for f in a.get('/api/v1/feature-flags/').json()} == {'own-flag', 'other-flag'}
    for suffix in ['', '/api-key', '/sdk-status']:
        assert a.get('/api/v1/projects/legacy' + suffix).status_code == 404
    assert a.get('/api/v1/projects/other/api-key').status_code == 403
    assert a.patch('/api/v1/experiments/other-flag', json={'name': 'forbidden'}).status_code == 403
    assert a.delete('/api/v1/projects/legacy').status_code == 404
    assert a.get('/api/v1/experiments/legacy-flag').status_code == 404
    assert a.get('/api/v1/experiments/own-flag/result').status_code == 403
    assert a.get('/api/v1/segments/').status_code == 403
    r = a.get('/api/v1/admin/projects')
    assert r.status_code == 200 and {p['id'] for p in r.json()} == {'own', 'other', 'legacy'}
    assert all('api_key' not in p and 'access_role' not in p for p in r.json())
    assert len(a.get('/api/v1/admin/experiments').json()) == 3
    assert a.get('/api/v1/admin/experiments?status=running').json() == []
    assert a.post('/api/v1/admin/projects', json={'name': 'forbidden'}).status_code == 405
    assert [tuple(r) for r in mock_d1.execute('SELECT * FROM project_owner')] == before
    project(a, 'admin-created')
    assert mock_d1.execute("SELECT account_id FROM project_owner WHERE project_id='admin-created'").fetchone()[0] == 'a'
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', None)
    assert a.get('/api/v1/admin/projects').status_code == 403
    assert a.get('/api/v1/auth/me').json()['user']['is_admin'] is False
    assert a.get('/api/v1/projects/admin-created').status_code == 200


@pytest.mark.parametrize('path', ['/admin/projects', '/admin/projects/', '/admin/experiments', '/admin/bug-reports/', '/admin/bug-reports/missing', '/admin/srm-check'])
def test_operations_api_rejects_members_and_anonymous(clients, path):
    _, b, _ = clients
    method = 'post' if path.endswith('srm-check') else 'get'
    assert getattr(b, method)('/api/v1' + path, headers={'X-Role': 'admin'}).status_code == 403
    anonymous = TestClient(app, base_url='https://testserver')
    assert getattr(anonymous, method)('/api/v1' + path).status_code == 401


def test_google_operator_feedback_uses_operations_scope_only(clients, monkeypatch):
    a, b, _ = clients
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    r = b.post('/api/v1/bug-reports/', json={'title': 'Public feedback', 'description': 'Steps', 'category': 'functional', 'severity': 'minor'})
    assert r.status_code == 201, r.text
    rid = r.json()['id']
    normal = '/api/v1/bug-reports/' + rid
    operations = '/api/v1/admin/bug-reports/' + rid
    assert a.patch(normal, json={'status': 'resolved'}).status_code == 403
    assert a.delete(normal).status_code == 403
    assert b.patch(operations, json={'status': 'resolved'}).status_code == 403
    assert a.patch(operations, json={'status': 'resolved', 'severity': 'major'}).json()['status'] == 'resolved'
    assert a.get('/api/v1/admin/bug-reports/?status=resolved').json()[0]['id'] == rid
    assert a.post(operations + '/comments', json={'content': 'Done', 'author': 'forged'}).json()['comments'][0]['author'] == 'Administrator'
    assert a.delete(operations).status_code == 204
    assert a.get(operations).status_code == 404


def test_google_admin_without_password_and_explicit_password_retirement(clients, monkeypatch):
    a, b, old_admin = clients
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    monkeypatch.setattr(settings, 'PASSWORD_LOGIN_ENABLED', False)
    assert old_admin.get('/api/v1/auth/me').json()['authenticated'] is False
    assert old_admin.get('/api/v1/projects/').status_code == 401
    assert old_admin.post('/api/v1/auth/login', json={'username': 'admin', 'password': 'synthetic'}).status_code == 503
    monkeypatch.setattr(settings, 'ADMIN_PASSWORD_HASH', None)
    monkeypatch.setattr(settings, 'ADMIN_USERNAME', None)
    assert a.get('/api/v1/projects/').status_code == 200
    assert a.get('/api/v1/admin/projects').status_code == 200
    assert b.get('/api/v1/projects/').status_code == 200
    assert b.get('/api/v1/segments/').status_code == 403
    token = a.cookies.get(settings.AUTH_COOKIE_NAME)
    assert a.post('/api/v1/auth/logout').status_code == 200
    assert a.get('/api/v1/projects/', headers={'Cookie': settings.AUTH_COOKIE_NAME + '=' + token}).status_code == 401


@pytest.mark.parametrize('selected', [None, '', 'missing-account', ' a ', 'google-a'])
def test_no_implicit_or_claim_based_admin_selection(clients, monkeypatch, selected):
    a, b, _ = clients
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', selected)
    for c in [a, b]:
        assert c.get('/api/v1/auth/me').json()['user']['is_admin'] is False
        assert c.get('/api/v1/segments/', headers={'X-Admin-Account-Id': 'a', 'X-Role': 'admin'}).status_code == 403
    r = a.post('/api/v1/projects/', json={'id': 'ordinary', 'name': 'Ordinary', 'is_admin': True, 'account_id': 'a'})
    assert r.status_code == 201
    assert a.get('/api/v1/auth/me').json()['user']['is_admin'] is False


def test_incomplete_google_configuration_preserves_enabled_recovery(clients, monkeypatch):
    a, _, admin = clients
    monkeypatch.setattr(settings, 'GOOGLE_OAUTH_CLIENT_SECRET', None)
    assert admin.get('/api/v1/auth/providers').json() == {'google': False}
    assert admin.post('/api/v1/auth/login', json={'username': 'admin', 'password': 'synthetic'}).status_code == 200
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    monkeypatch.setattr(settings, 'PASSWORD_LOGIN_ENABLED', False)
    # Existing Google sessions remain usable during provider outage; fresh login fails closed.
    assert a.get('/api/v1/admin/projects').status_code == 200
    c = TestClient(app, base_url='https://testserver')
    assert c.get('/api/v1/projects/').status_code == 503
    assert c.get('/api/v1/auth/google/start', follow_redirects=False).status_code == 503


def test_client_switch_reuses_sub_account_owner_and_session(clients, provider, monkeypatch, mock_d1):
    c = TestClient(app, base_url='https://testserver')
    state = start(c, provider)
    assert c.get('/api/v1/auth/google/callback', params={'state': state, 'code': 'synthetic'}, follow_redirects=False).headers['location'] == '/login?oauth=success'
    account_id = c.get('/api/v1/auth/me').json()['user']['account_id']
    project(c, 'client-switch-project')
    copied = c.cookies.get(settings.AUTH_COOKIE_NAME)
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', account_id)
    monkeypatch.setattr(settings, 'GOOGLE_OAUTH_CLIENT_ID', 'new-synthetic-client')
    assert c.get('/api/v1/projects/').status_code == 200
    assert c.get('/api/v1/auth/me').json()['user']['is_admin'] is True
    c.cookies.clear()
    state = start(c, provider)
    # The old audience is rejected even though the sub is the same.
    assert c.get('/api/v1/auth/google/callback', params={'state': state, 'code': 'synthetic'}, follow_redirects=False).headers['location'] == '/login?oauth=failed'
    provider['claims'] = {'aud': 'new-synthetic-client', 'email': 'irrelevant@example.invalid', 'role': 'member'}
    state = start(c, provider)
    assert c.get('/api/v1/auth/google/callback', params={'state': state, 'code': 'synthetic'}, follow_redirects=False).headers['location'] == '/login?oauth=success'
    assert c.get('/api/v1/auth/me').json()['user']['account_id'] == account_id
    assert mock_d1.execute("SELECT count(*) FROM platform_account WHERE google_sub='new-google-sub'").fetchone()[0] == 1
    assert mock_d1.execute("SELECT account_id FROM project_owner WHERE project_id='client-switch-project'").fetchone()[0] == account_id
    assert c.get('/api/v1/auth/me', headers={'Cookie': settings.AUTH_COOKIE_NAME + '=' + copied}).json()['authenticated'] is True


def test_provider_claims_cannot_promote_google_account(clients, provider, monkeypatch):
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    provider['claims'] = {'role': 'admin', 'is_admin': True, 'account_id': 'a', 'email': 'admin@example.invalid'}
    c = TestClient(app, base_url='https://testserver')
    state = start(c, provider)
    assert c.get('/api/v1/auth/google/callback', params={'state': state, 'code': 'synthetic'}, follow_redirects=False).headers['location'] == '/login?oauth=success'
    user = c.get('/api/v1/auth/me').json()['user']
    assert user['account_id'] != 'a' and user['is_admin'] is False
    assert c.get('/api/v1/segments/').status_code == 403


def test_google_admin_fails_closed_without_account_or_security_storage(clients, monkeypatch, mock_d1):
    from fastapi import HTTPException
    from app.db import d1
    a, _, _ = clients
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    async def unavailable(*args, **kwargs):
        raise HTTPException(503, 'Security storage unavailable')
    with monkeypatch.context() as patch:
        patch.setattr(d1, 'security_query', unavailable)
        assert a.get('/api/v1/projects/').status_code == 503
    mock_d1.execute("DELETE FROM platform_account WHERE id='a'")
    mock_d1.commit()
    assert a.get('/api/v1/projects/').status_code == 401


def test_google_operator_sdk_routes_keep_member_credential_boundary(clients, monkeypatch):
    a, b, _ = clients
    foreign_key = project(b, 'sdk-foreign')
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    assert a.post('/api/v1/decide', json={'flag_key': 'x', 'user_id': 'visitor'}).status_code == 401
    for path in ['/feature-flags/decide?flag_key=x&user_id=v', '/experiments/assignment?experiment_id=x&uid=v', '/experiments/x/assign/v']:
        assert a.get('/api/v1' + path).status_code == 401
    assert a.post('/api/v1/capture', headers={'X-API-Key': foreign_key}, json={'event_name': 'click', 'user_id': 'v'}).status_code == 403
    assert a.get('/api/v1/auth/me').json()['user']['is_admin'] is True


@pytest.mark.parametrize('path,fragment', [('/admin/projects', 'FROM projects p LEFT JOIN'), ('/admin/experiments', 'FROM experiments')])
def test_operations_database_failure_is_not_empty_success(clients, monkeypatch, path, fragment):
    from app.db import d1
    from fastapi import HTTPException
    a, _, _ = clients
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    original = d1.security_query
    async def fail_summary(sql, params=None):
        if fragment in sql:
            raise HTTPException(503, 'Security storage unavailable')
        return await original(sql, params)
    monkeypatch.setattr(d1, 'security_query', fail_summary)
    r = a.get('/api/v1' + path)
    assert r.status_code == 503
    assert r.headers['cache-control'] == 'no-store'


def test_operations_owner_registrant_and_users_are_distinct_and_read_only(clients, monkeypatch, mock_d1):
    a, b, password_admin = clients
    project(a, 'ops-owned')
    project(b, 'ops-other')
    project(password_admin, 'ops-legacy')
    mock_d1.execute("INSERT INTO platform_account VALUES ('no-profile','google-no-profile',1)")
    mock_d1.execute("INSERT INTO projects(id,name,api_key) VALUES ('ops-no-profile','Unprofiled owner','synthetic-profile-key')")
    mock_d1.execute("INSERT INTO project_owner(project_id,account_id) VALUES ('ops-no-profile','no-profile')")
    mock_d1.execute("INSERT INTO platform_account_profile VALUES ('a','Same name','a@example.invalid',0)")
    mock_d1.execute("INSERT INTO platform_account_profile VALUES ('b','Same name','b@example.invalid',0)")
    mock_d1.execute("INSERT INTO project_member(project_id,account_id,role) VALUES ('ops-owned','b','editor')")
    mock_d1.commit()
    r = b.post('/api/v1/experiments/', json={'id': 'member-created', 'name': 'By editor', 'project_id': 'ops-owned', 'owner_id': 'a'})
    assert r.status_code == 201 and r.json()['owner_id'] == 'b'
    assert password_admin.post('/api/v1/experiments/', json={'id': 'legacy-created', 'name': 'Legacy', 'project_id': 'ops-legacy', 'owner_id': 'b@example.invalid'}).status_code == 201
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    projects = {p['id']: p for p in a.get('/api/v1/admin/projects').json()}
    assert projects['ops-owned']['owner_email'] == 'a@example.invalid'
    assert projects['ops-legacy']['owner_account_id'] is None
    assert 'access_role' not in projects['ops-legacy']
    assert projects['ops-no-profile']['owner_account_id'] == 'no-profile'
    assert projects['ops-no-profile']['owner_email'] is None
    experiments = {e['id']: e for e in a.get('/api/v1/admin/experiments').json()}
    assert experiments['member-created']['registrant_email'] == 'b@example.invalid'
    assert experiments['member-created']['registrant_account_id'] == 'b'
    assert experiments['member-created']['registrant_source'] == 'account'
    assert experiments['legacy-created']['registrant_source'] == 'legacy'
    assert experiments['legacy-created']['registrant_account_id'] is None  # Never match a legacy string by email.
    accounts = a.get('/api/v1/admin/accounts')
    assert accounts.status_code == 200
    users = {u['id']: u for u in accounts.json()}
    assert set(users) == {'a', 'b', 'no-profile'}
    assert users['a']['is_admin'] is True and users['b']['is_admin'] is False
    assert users['a']['owned_projects'] == 1 and users['a']['shared_projects'] == 0
    assert users['b']['owned_projects'] == 1 and users['b']['shared_projects'] == 1
    assert users['no-profile']['display_name'] is None and users['no-profile']['email'] is None
    assert all(set(u) == {'id','display_name','email','created_at','is_admin','owned_projects','shared_projects'} for u in users.values())
    assert a.get('/api/v1/admin/accounts/b').json() == users['b']
    memberships = a.get('/api/v1/admin/accounts/b/projects')
    assert memberships.status_code == 200
    assert {p['id']: p['access_role'] for p in memberships.json()} == {'ops-owned': 'editor', 'ops-other': 'owner'}
    assert all('api_key' not in p for p in memberships.json())
    assert a.post('/api/v1/admin/accounts').status_code == 405
    assert a.get('/api/v1/admin/accounts/missing').status_code == 404
    assert a.get('/api/v1/admin/accounts/missing/projects').status_code == 404
    for method in ['post','patch','delete']:
        assert getattr(a, method)('/api/v1/admin/accounts/b').status_code == 405
    assert all(not any(k.startswith('registrant_') for k in e) for e in a.get('/api/v1/experiments/').json())
    normal_project = a.get('/api/v1/projects/ops-owned').json()
    assert not any(key.startswith('owner_') for key in normal_project)
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', None)
    assert a.get('/api/v1/admin/accounts').status_code == 403


@pytest.mark.parametrize('path', ['/admin/accounts', '/admin/accounts/a', '/admin/accounts/a/projects'])
def test_operations_users_deny_members_anonymous_and_storage_failure(clients, monkeypatch, path):
    from app.db import d1
    from fastapi import HTTPException
    a, b, _ = clients
    assert b.get('/api/v1' + path).status_code == 403
    assert TestClient(app, base_url='https://testserver').get('/api/v1' + path).status_code == 401
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    original = d1.security_query
    async def unavailable(sql, params=None):
        if 'FROM platform_account a LEFT JOIN platform_account_profile' in sql or 'FROM projects p JOIN project_access' in sql:
            raise HTTPException(503, 'Security storage unavailable')
        return await original(sql, params)
    monkeypatch.setattr(d1, 'security_query', unavailable)
    response = a.get('/api/v1' + path)
    assert response.status_code == 503
    assert response.headers['cache-control'] == 'no-store'



def test_every_admin_operation_rejects_anonymous_and_forged_member_authority(clients, mock_d1):
    member, _, _ = clients
    key = project(member, 'security-probe')
    anonymous = TestClient(app, base_url='https://testserver')
    operations = [(method.upper(), re.sub(r"\{[^}]+\}", '0', path))
                  for path, methods in app.openapi()['paths'].items()
                  if path.startswith('/api/v1/admin/')
                  for method in methods if method in {'get', 'post', 'put', 'patch', 'delete', 'head'}]
    assert len(operations) >= 90  # Includes the complete workspace aliases, not just summary endpoints.
    writes_before = mock_d1.total_changes
    for client, expected in [(member, 403), (anonymous, 401)]:
        for method, path in operations:
            response = client.request(method, path, json={'is_admin': True, 'role': 'admin', 'account_id': 'a'}, headers={
                'X-Admin': 'true', 'X-Account-ID': 'a', 'X-User-Role': 'admin',
                'X-API-Key': key, 'Authorization': 'Bearer fake', 'Origin': 'https://testserver',
            })
            assert response.status_code == expected, (method, path, response.status_code, response.text)
            assert response.headers['cache-control'] == 'no-store'
            assert set(response.json()) == {'detail'}
    assert mock_d1.total_changes == writes_before


@pytest.mark.parametrize('path', [
    '/api/v1/%61dmin/accounts', '/api/v1/admin%2Faccounts',
    '/api/v1/admin//accounts', '/api/v1/admin/accounts/',
    '/api/v1/admin/workspace/../accounts',
    '/api/v1/admin/workspace/%2e%2e/accounts',
    '/api/v1/admin%2fworkspace/projects/',
    '/api/v1/admin/workspace/projects%2fsecurity-probe%2fapi-key',
    '/api/v1//admin/accounts', '/api/v1/admin/workspace/experiments/%2e%2e/result',
])
def test_admin_path_encodings_do_not_bypass_member_authorization(clients, path):
    member, _, _ = clients
    response = member.get(path, follow_redirects=True)
    assert response.status_code in {401, 403, 404}, (path, response.text)
    assert response.headers['cache-control'] == 'no-store'


@pytest.mark.parametrize('failure', ['expired', 'revoked', 'tampered', 'role_removed', 'recovery_disabled'])
def test_admin_rechecks_session_and_role_on_every_request(clients, mock_d1, monkeypatch, failure):
    operator, _, recovery = clients
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    client = recovery if failure == 'recovery_disabled' else operator
    token = client.cookies.get(settings.AUTH_COOKIE_NAME)
    url = '/api/v1/admin/accounts'
    assert client.get(url).status_code == 200
    if failure == 'expired':
        mock_d1.execute('UPDATE platform_session SET expires_at=1 WHERE account_id=?', ['a'])
    elif failure == 'revoked':
        assert client.post('/api/v1/auth/logout').status_code == 200
    elif failure == 'tampered':
        token += '-forged'
    elif failure == 'role_removed':
        monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', None)
    else:
        monkeypatch.setattr(settings, 'PASSWORD_LOGIN_ENABLED', False)
    replay = TestClient(app, base_url='https://testserver')
    replay.cookies.set(settings.AUTH_COOKIE_NAME, token)
    for path in ['/api/v1/admin/accounts', '/api/v1/admin/workspace/projects/']:
        response = replay.get(path)
        assert response.status_code == (403 if failure == 'role_removed' else 401)
        assert response.headers['cache-control'] == 'no-store'


@pytest.mark.parametrize('origin', ['https://attacker.invalid', 'null', 'https://testserver.attacker.invalid'])
def test_admin_origin_checks_cover_mutations_and_private_reads(clients, monkeypatch, mock_d1, origin):
    operator, _, _ = clients
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    writes_before = mock_d1.total_changes
    for method, path, body in [
        ('GET', '/api/v1/admin/accounts', None),
        ('POST', '/api/v1/admin/srm-check', {}),
        ('POST', '/api/v1/admin/workspace/projects/', {'id': 'should-not-exist', 'name': 'Blocked'}),
        ('DELETE', '/api/v1/admin/bug-reports/anything', None),
        ('PATCH', '/api/v1/admin/workspace/projects/anything', {'base_url': 'https://attacker.invalid'}),
    ]:
        response = operator.request(method, path, json=body, headers={'Origin': origin})
        assert response.status_code == 403, (path, response.text)
        assert response.headers['cache-control'] == 'no-store'
    assert mock_d1.total_changes == writes_before


def test_admin_identity_storage_failure_cannot_return_cached_authority(clients, monkeypatch):
    from app.db import d1
    from fastapi import HTTPException
    operator, _, _ = clients
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    assert operator.get('/api/v1/admin/accounts').status_code == 200
    async def unavailable(*args, **kwargs):
        raise HTTPException(503, 'Credential storage unavailable')
    monkeypatch.setattr(d1, 'security_query', unavailable)
    for path in ['/api/v1/admin/accounts', '/api/v1/admin/workspace/projects/', '/api/v1/auth/me']:
        response = operator.get(path)
        assert response.status_code == 503
        assert response.json() == {'detail': 'Credential storage unavailable'}
        assert response.headers['cache-control'] == 'no-store'


@pytest.mark.parametrize('site', [None, 'cross-site', 'same-site', 'none'])
def test_ops_cookie_get_cannot_write_exposures_from_untrusted_navigation(clients, monkeypatch, mock_d1, site):
    operator, _, recovery = clients
    project(recovery, 'legacy-csrf')
    assert recovery.post('/api/v1/feature-flags/', json={
        'flag_key': 'csrf-flag', 'project_id': 'legacy-csrf', 'enabled': True,
    }).status_code == 201
    monkeypatch.setattr(settings, 'ADMIN_ACCOUNT_ID', 'a')
    headers = {} if site is None else {'Sec-Fetch-Site': site}
    path = '/api/v1/admin/workspace/feature-flags/decide?flag_key=csrf-flag&user_id=navigation'
    before = mock_d1.total_changes
    for blocked in [path, path.replace('/decide?', '/decide/?'),
                    '/api/v1/admin/workspace/experiments/assignment?experiment_id=probe&uid=navigation',
                    '/api/v1/admin/workspace/experiments/probe/assign/navigation/']:
        response = operator.get(blocked, headers=headers)
        assert response.status_code == 403, (blocked, response.text)
        assert response.headers['cache-control'] == 'no-store'
    assert mock_d1.total_changes == before
    # The actual same-origin UI request still evaluates and records one exposure.
    valid = operator.get(path, headers={'Sec-Fetch-Site': 'same-origin'})
    assert valid.status_code == 200, valid.text
    assert mock_d1.execute("SELECT COUNT(*) FROM feature_flag_exposure WHERE flag_key='csrf-flag'").fetchone()[0] == 1
