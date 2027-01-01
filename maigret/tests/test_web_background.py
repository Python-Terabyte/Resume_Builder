"""Background scans: run without an open connection, read by polling."""

import threading
import time

import pytest

from maigret.web import app as web

from .test_web import client, web_app  # noqa: F401  (fixtures)


@pytest.fixture(autouse=True)
def clean_jobs(monkeypatch):
    monkeypatch.setattr(web, 'live_jobs', {})


def start(client):
    return client.post('/api/scan', data={'usernames': 'alice', 'background': '1'})


def wait_until(condition):
    deadline = time.time() + 10
    while not condition():
        assert time.time() < deadline, 'timed out'
        time.sleep(0.01)


def test_scan_runs_unattended_and_is_readable_after_a_restart(
    client, web_app, monkeypatch  # noqa: F811
):
    async def search(username, options, query_notify=None):
        query_notify.set_total(3)
        for n in range(3):
            query_notify.q.put({'type': 'progress', 'checked': n + 1, 'total': 3})
        query_notify.q.put({'type': 'found', 'site': 'X'})
        return {}

    monkeypatch.setattr(web, 'maigret_search', search)
    monkeypatch.setattr(
        web, 'build_reports', lambda *a, **k: {'session_folder': 'search_x'}
    )
    job_id = start(client).get_json()['job_id']
    wait_until(lambda: job_id not in web.live_jobs)
    web.job_results.clear()  # what a restart does

    page = client.get(f'/api/scan/{job_id}/events').get_json()
    assert [e['type'] for e in page['events']] == ['start', 'found', 'reporting', 'done']
    assert page['progress'] == {'checked': 3, 'total': 3}
    assert page['next'] == 4 and page['more'] is False
    later = client.get(f'/api/scan/{job_id}/events?after=3').get_json()
    assert [e['type'] for e in later['events']] == ['done']


def test_limit_and_stop(client, web_app, monkeypatch):  # noqa: F811
    release = threading.Event()

    async def search(username, options, query_notify=None):
        import asyncio

        while not release.is_set():
            await asyncio.sleep(0.01)
        return {}

    monkeypatch.setattr(web, 'maigret_search', search)
    monkeypatch.setattr(
        web, 'build_reports', lambda *a, **k: {'session_folder': 'search_x'}
    )
    jobs = [start(client).get_json()['job_id'] for _ in range(web.MAX_BACKGROUND_SCANS)]
    try:
        assert start(client).status_code == 429
        assert client.get(f'/api/scan/{jobs[0]}/stream').status_code == 404
        wait_until(lambda: web.live_jobs[jobs[0]].get('task'))
        assert client.post(f'/api/scan/{jobs[0]}/stop').status_code == 200
        wait_until(lambda: jobs[0] not in web.live_jobs)
        page = client.get(f'/api/scan/{jobs[0]}/events').get_json()
        assert 'stopped' in [e['type'] for e in page['events']]
        assert page['events'][-1]['type'] == 'done'
    finally:
        release.set()
    wait_until(lambda: not web.live_jobs)


def test_scan_of_chosen_sites_ignores_saved_filters(
    client, web_app, monkeypatch  # noqa: F811
):
    seen = []
    monkeypatch.setattr(
        web, 'start_live_job', lambda u, options, background: seen.append(options)
    )
    monkeypatch.setattr(
        web, 'load_settings', lambda: {**web.DEFAULT_SETTINGS, 'tags': ['coding']}
    )
    data = {'usernames': 'alice', 'background': '1'}
    client.post('/api/scan', data={**data, 'sites': ['GitHub', 'DEV Community']})
    client.post('/api/scan', data=data)
    assert seen[0]['site_list'] == ['GitHub', 'DEV Community']
    assert seen[0]['tags'] == []
    assert seen[1]['site_list'] == [] and seen[1]['tags'] == ['coding']


def test_events_come_in_pages():
    log = web.EventLog()
    for n in range(web.EVENTS_PAGE + 1):
        log.put({'type': 'found', 'n': n})
    first = log.page(0)
    assert len(first['events']) == web.EVENTS_PAGE and first['more']
    rest = log.page(first['next'])
    assert [e['n'] for e in rest['events']] == [web.EVENTS_PAGE] and not rest['more']


@pytest.mark.parametrize('job_id', ['f' * 32, 'nope', '..%2f..%2fx'])
def test_unknown_job_is_404(client, web_app, job_id):  # noqa: F811
    assert client.get(f'/api/scan/{job_id}/events').status_code == 404
