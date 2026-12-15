"""Pick a gap-check reviewer through the real page: the confirmed host survives re-detection and the model may stay empty."""

import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from browser_acceptance import Service, no_overflow, node, request, seed


def host_post(service, action, **detail):
    """Act as the host CLI: no Origin header, current ticket, revision and instance."""
    progress = request(service.url, '/progress')[1]
    instance = request(service.url, '/recovery')[1]['instance_id']
    status, body = request(service.url, '/ai/reviewer', {
        'action': action, 'ticket': progress['reviewer']['ticket'],
        'expected_revision': progress['revision'], 'expected_instance_id': instance, **detail
    })
    assert status == 200, body
    return body['reviewer']


def reviewer(service):
    return request(service.url, '/progress')[1]['reviewer']


def wait_for(page, service, stage):
    for _ in range(50):
        current = reviewer(service)
        if current['stage'] == stage:
            return current
        page.wait_for_timeout(100)
    raise AssertionError(f'reviewer stayed at {current["stage"]}, expected {stage}')


def pick_flow(browser, work, viewport):
    service = Service(work, seed([node('scope', '先做什么？', answered=True)]))
    page = browser.new_page(viewport=viewport, reduced_motion='reduce')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    readers = [{'tool': 'codex', 'readOnly': True, 'authorized': True},
               {'tool': 'claude', 'readOnly': True, 'authorized': True}]
    try:
        for action in ['enable', 'start']:
            status, body = request(service.url, '/gap-check', {
                'action': action, 'expected_revision': service.state()['revision']})
            assert status == 200, body
        # The host could not tell which assistant it runs in.
        host_post(service, 'catalog', host=None, options=[])
        page.goto(service.url)
        picker = page.get_by_role('dialog', name='当前对话用的是哪个助手？')
        expect(picker).to_be_visible()
        no_overflow(page)
        picker.get_by_role('button', name='Antigravity', exact=True).click()
        assert wait_for(page, service, 'discover').get('explicitHost') == 'agy'
        host_post(service, 'catalog', host='agy', options=readers)

        picker = page.get_by_role('dialog', name='请谁来查漏？')
        expect(picker).to_be_visible()
        expect(picker.get_by_role('button', name='当前助手不是 Antigravity？改选')).to_be_visible()
        # Re-detecting tools must not ask for the assistant again.
        picker.get_by_role('button', name='重新检测', exact=True).click()
        assert wait_for(page, service, 'discover').get('explicitHost') == 'agy'
        host_post(service, 'catalog', host='agy', options=readers)
        picker = page.get_by_role('dialog', name='请谁来查漏？')
        expect(picker).to_be_visible()

        picker.get_by_role('radio', name='Codex').check()
        model = picker.get_by_role('combobox', name='审查模型（可不填）')
        expect(model).to_have_value('')
        expect(model).to_have_attribute('placeholder', '留空用 Codex 的默认模型')
        submit = picker.get_by_role('button', name='确认并查漏', exact=True)
        expect(submit).to_be_enabled()
        model.fill('two words')
        expect(submit).to_be_disabled()
        model.fill('')
        no_overflow(page)
        page.screenshot(path=str(work / 'picker.png'))
        submit.click()
        chosen = wait_for(page, service, 'chosen')
        assert (chosen['tool'], chosen['model'], chosen['host']) == ('codex', 'default', 'agy'), chosen
        assert not errors, errors
    finally:
        page.close()
        service.close()


def rehost_flow(browser, work):
    service = Service(work, seed([node('scope', '先做什么？', answered=True)]))
    page = browser.new_page(viewport={'width': 1280, 'height': 720}, reduced_motion='reduce')
    try:
        for action in ['enable', 'start']:
            request(service.url, '/gap-check', {
                'action': action, 'expected_revision': service.state()['revision']})
        host_post(service, 'catalog', host=None, options=[])
        page.goto(service.url)
        page.get_by_role('dialog', name='当前对话用的是哪个助手？').get_by_role(
            'button', name='Codex', exact=True).click()
        wait_for(page, service, 'discover')
        host_post(service, 'catalog', host='codex', options=[
            {'tool': 'claude', 'readOnly': True, 'authorized': True}])
        page.get_by_role('button', name='当前助手不是 Codex？改选').click()
        assert 'explicitHost' not in wait_for(page, service, 'discover')
        host_post(service, 'catalog', host=None, options=[])
        expect(page.get_by_role('dialog', name='当前对话用的是哪个助手？')).to_be_visible()
    finally:
        page.close()
        service.close()


def run(work):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        pick_flow(browser, work / 'desktop', {'width': 1280, 'height': 720})
        pick_flow(browser, work / 'mobile', {'width': 390, 'height': 844})
        rehost_flow(browser, work / 'rehost')
        browser.close()
    report = json.dumps({'status': 'passed', 'check': 'reviewer host kept on refresh, rehost, default model'})
    (work / 'report.json').write_text(report, encoding='utf-8')
    print(report)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--work', type=Path, required=True)
    run(parser.parse_args().work.resolve())
