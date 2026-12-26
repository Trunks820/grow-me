"""Pick a gap-check reviewer through the real page: the confirmed host survives re-detection and the model defaults or comes from a menu."""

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


def pick_flow(browser, work, viewport, final):
    service = Service(work, seed([node('scope', '先做什么？', answered=True)]))
    page = browser.new_page(viewport=viewport, reduced_motion='reduce')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    readers = [{'tool': 'grok', 'readOnly': True, 'onUse': True},
               {'tool': 'dsh', 'readOnly': True, 'onUse': True},
               {'tool': 'codex', 'readOnly': True, 'authorized': True, 'models': ['gpt-6.3-astra', 'gpt-6.2-sol'],
                'efforts': [{'model': 'gpt-6.3-astra', 'levels': ['low','medium','high','xhigh','max','ultra']},
                            {'model': 'gpt-6.2-sol', 'levels': ['low','high']}]},
               {'tool': 'claude', 'readOnly': True, 'authorized': True, 'models': ['fable', 'opus', 'sonnet', 'haiku']}]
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

        model = picker.get_by_role('combobox', name='审查模型')
        expect(model).to_be_disabled()
        picker.get_by_role('radio', name='Grok').check()
        expect(model).to_have_value('')
        expect(picker.get_by_role('button', name='确认并查漏')).to_be_enabled()
        assert 'ACP' not in picker.inner_text() and 'CLI' not in picker.inner_text()
        picker.get_by_role('radio', name='Claude Code').check()
        expect(model.locator('option')).to_have_text(
            ['默认（Claude Code 自己选）', 'fable', 'opus', 'sonnet', 'haiku', '其他（自己填）'])
        picker.get_by_role('radio', name='Codex').check()
        expect(model.locator('option')).to_have_text(
            ['默认（Codex 自己选）', 'gpt-6.3-astra', 'gpt-6.2-sol', '其他（自己填）'])
        # The default is picked already; confirming needs no typing.
        expect(model).to_have_value('')
        submit = picker.get_by_role('button', name='确认并查漏', exact=True)
        effort = picker.get_by_role('combobox', name='思考强度')
        expect(effort).to_have_value('')
        model.select_option(value='gpt-6.3-astra')
        effort.select_option(value='ultra')
        model.select_option(value='gpt-6.2-sol')
        expect(effort).to_have_value('')
        expect(effort.locator('option')).to_have_count(3)
        expect(submit).to_be_enabled()
        typed = picker.get_by_role('textbox', name='模型名')
        expect(typed).to_be_hidden()
        model.select_option(label='其他（自己填）')
        expect(effort).to_be_hidden()
        expect(typed).to_be_focused()
        expect(submit).to_be_disabled()
        typed.fill('two words')
        expect(submit).to_be_disabled()
        typed.fill('gpt-7')
        expect(submit).to_be_enabled()
        model.select_option(value=final)
        effort.select_option(value='high')
        expect(typed).to_be_hidden()
        no_overflow(page)
        page.screenshot(path=str(work / 'picker.png'))
        submit.click()
        chosen = wait_for(page, service, 'chosen')
        assert chosen['effort'] == 'high'
        assert (chosen['tool'], chosen['model'], chosen['host']) == ('codex', final or 'default', 'agy'), chosen
        host_post(service, 'ready', fingerprint='a' * 64)
        host_post(service, 'begin')
        expect(page.get_by_text('单次调用限时 3 分钟', exact=False)).to_be_visible()
        no_overflow(page)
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


def auth_flow(browser, work):
    service = Service(work, seed([node('scope', '先做什么？', answered=True)]))
    page = browser.new_page(viewport={'width': 390, 'height': 740}, reduced_motion='reduce')
    try:
        for action in ['enable', 'start']:
            request(service.url, '/gap-check', {'action': action, 'expected_revision': service.state()['revision']})
        host_post(service, 'catalog', host='codex', options=[
            {'tool': name, 'readOnly': True, 'onUse': True} for name in ['grok', 'agy', 'dsh']])
        page.goto(service.url)
        page.get_by_role('radio', name='DeepSeek Harness').check()
        page.get_by_role('button', name='确认并查漏').click()
        wait_for(page, service, 'chosen')
        host_post(service, 'ready', fingerprint='a' * 64)
        host_post(service, 'begin')
        host_post(service, 'failed', reason='cli_auth')
        expect(page.get_by_text('DEEPSEEK_API_KEY', exact=False)).to_be_visible()
        no_overflow(page)
        page.get_by_role('button', name='跳过查漏，继续整理', exact=True).click()
        expect(page.get_by_text('保存并生成任务文档', exact=True)).to_be_visible()
        expect(page.locator('#ideas-sheet')).to_be_hidden()
    finally:
        page.close()
        service.close()


def closing_flow(browser, work, review, followup=False, ideas=False):
    service = Service(work, seed([node('scope', '先做什么？', answered=True)]))
    page = browser.new_page(viewport={'width': 390 if review else 1280, 'height': 740}, reduced_motion='reduce')
    try:
        page.goto(service.url)
        assert request(service.url, '/document/control', {'action':'offer', 'expected_revision':0})[0] == 200
        direct = page.get_by_text('保存并生成任务文档', exact=True)
        expect(direct).to_be_visible()
        page.reload()
        expect(direct).to_be_visible()
        panel = page.locator('#ideas-sheet')
        expect(panel).to_be_hidden()
        no_overflow(page)
        page.screenshot(path=str(work / 'decision.png'))
        if review:
            page.get_by_text('新会话查漏', exact=True).click()
            wait_for(page, service, 'discover')
            host_post(service, 'catalog', host='agy', options=[
                {'tool':'codex', 'readOnly':True, 'authorized':True}])
            page.get_by_role('radio', name='Codex').check()
            page.get_by_role('button', name='确认并查漏').click()
            wait_for(page, service, 'chosen')
            host_post(service,'ready',fingerprint='a'*64)
            host_post(service,'begin')
            expect(panel).to_be_hidden()
            host_post(service,'reviewed')
            if followup:
                assert request(service.url,'/gap-check',{'action':'ask','expected_revision':1,
                    'round':2,'nodes':[node('timeout','逾期怎么办？',round=2)]})[0] == 200
                expect(page.locator('#node-dialog')).to_be_visible()
                assert request(service.url,'/submit',{'round':2,'expected_revision':2,
                    'answers':[{'id':'timeout','answer':{'option_ids':[],'text':'递补下一位'}}]})[0] == 200
                expect(page.locator('#node-dialog')).to_be_hidden()
                assert request(service.url,'/document/control',{'action':'offer','expected_revision':3})[0] == 200
            else:
                assert request(service.url,'/gap-check',{'action':'clear','expected_revision':1})[0] == 200
        expect(direct).to_be_visible()
        expect(panel).to_be_hidden()
        assert not request(service.url,'/progress')[1].get('ideas_requested')
        if not ideas:
            direct.click()
            expect(direct).to_be_hidden()
            frozen=service.state()
            assert frozen['status']=='complete' and not frozen['core_ideas']['confirmed']
            assert not frozen['core_ideas']['proposed'] and frozen['nodes'][0]['answer']['text']
            return
        page.get_by_text('核对核心想法',exact=True).click()
        expect(page.get_by_text('正在整理核心想法…',exact=True)).to_be_visible()
        assert request(service.url,'/progress')[1]['ideas_requested']
        assert 'core_ideas' not in service.state()
        assert request(service.url, '/document/control', {'action':'offer','expected_revision':service.state()['revision'],
            'ideas':[{'id':'I1','title':'先定范围','reason':'用户已明确','sources':['scope']}]})[0] == 200
        expect(panel).to_be_visible()
        expect(page.get_by_text('新会话查漏',exact=True)).to_have_count(0)
        panel.locator('.idea-confirm').click()
        expect(panel).to_be_hidden()
        assert service.state()['core_ideas']['confirmed']
    finally:
        page.close()
        service.close()


def same_host_flow(browser, work, viewport):
    service = Service(work, seed([node('scope', '先做什么？', answered=True)]))
    page = browser.new_page(viewport=viewport, reduced_motion='reduce')
    try:
        for action in ['enable','start']:
            assert request(service.url, '/gap-check', {'action':action,'expected_revision':0})[0] == 200
        host_post(service, 'catalog', host='codex', hostModel='gpt-6.3-astra', options=[
            {'tool':'codex','readOnly':True,'authorized':True,'models':['gpt-6.3-astra','gpt-6.2-sol']},
            {'tool':'claude','readOnly':True,'authorized':True,'models':['sonnet']}])
        page.goto(service.url)
        picker = page.locator('#review-picker')
        expect(picker.get_by_role('radio').first).to_have_value('claude')
        picker.get_by_role('radio',name='Codex').check()
        expect(picker.get_by_text('当前工具 · 新会话')).to_be_visible()
        expect(picker.get_by_text('无法确认是否',exact=False)).to_be_visible()
        model = picker.get_by_role('combobox', name='审查模型')
        model.select_option('gpt-6.2-sol')
        expect(picker.get_by_text('模型名称不同',exact=False)).to_be_visible()
        model.select_option('gpt-6.3-astra')
        expect(picker.get_by_text('模型名称相同',exact=False)).to_be_visible()
        expect(picker.locator('.review-reuse')).to_be_hidden()
        no_overflow(page)
        page.screenshot(path=str(work/'same.png'))
        picker.get_by_role('button',name='确认并查漏').click()
        choice = wait_for(page, service, 'chosen')
        assert choice['tool']==choice['host']=='codex' and not choice['remember']
    finally:
        page.close()
        service.close()


def run(work):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        for width,height in [(320,568),(844,390),(1440,900)]:
            same_host_flow(browser,work / f'same-{width}',{'width':width,'height':height})
        closing_flow(browser, work / 'direct', False)
        closing_flow(browser, work / 'review', True)
        closing_flow(browser, work / 'ideas', False, ideas=True)
        closing_flow(browser, work / 'followup', True, True, ideas=True)
        auth_flow(browser, work / 'auth')
        pick_flow(browser, work / 'desktop', {'width': 1280, 'height': 720}, '')
        pick_flow(browser, work / 'mobile', {'width': 390, 'height': 844}, 'gpt-6.2-sol')
        rehost_flow(browser, work / 'rehost')
        browser.close()
    report = json.dumps({'status': 'passed', 'check': 'reviewer host kept on refresh, rehost, model menu with default'})
    (work / 'report.json').write_text(report, encoding='utf-8')
    print(report)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--work', type=Path, required=True)
    run(parser.parse_args().work.resolve())
