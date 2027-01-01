"""Reports and web pages must not contact third parties for their own assets."""

import re

import pytest

from maigret.report import (
    generate_report_context,
    generate_report_template,
    save_graph_report,
)
from maigret.web.app import app

EXTERNAL_ASSET = re.compile(
    r'<(?:script|link|iframe)\b[^>]*(?:src|href)=["\']?(?:https?:)?//', re.I
)


@pytest.mark.parametrize('is_pdf', [False, True])
def test_report_loads_nothing_external(is_pdf):
    template, _ = generate_report_template(is_pdf=is_pdf)
    context = generate_report_context([('alice', 'username', {})])
    html = template.render(**context)
    assert not EXTERNAL_ASSET.search(html)
    assert template.globals['default_photo'].startswith('data:image/')


def test_graph_report_loads_nothing_external(tmp_path, default_db):
    target = tmp_path / 'graph.html'
    save_graph_report(str(target), [], default_db)
    html = target.read_text(encoding='utf-8')
    assert not EXTERNAL_ASSET.search(html)
    assert 'Bootstrap  v5.3.0' in html


def test_web_page_assets_are_local_and_served():
    client = app.test_client()
    response = client.get('/')
    html = response.get_data(as_text=True)
    assert not EXTERNAL_ASSET.search(html)
    assert response.headers['Referrer-Policy'] == 'no-referrer'
    assert "default-src 'self'" in response.headers['Content-Security-Policy']
    for name in (
        'bootstrap-5.3.0.min.css',
        'bootstrap-5.3.0.bundle.min.js',
        'vis-network-9.1.9.min.js',
    ):
        with client.get(f'/static/vendor/{name}') as asset:
            assert asset.status_code == 200


def test_database_is_not_updated_unless_asked(settings):
    assert settings.no_autoupdate is True
