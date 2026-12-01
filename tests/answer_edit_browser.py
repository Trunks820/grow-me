"""Own-words answers to choice questions, changing an answer, and the way on to the next question."""

import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from browser_acceptance import Service, no_overflow, node, open_question, seed


def options(*labels):
    return [{'id': f'o{i}', 'label': label} for i, label in enumerate(labels, 1)]


def run(work):
    questions = [
        node('scope', '第一版做到哪一步？', options=options('只能看', '从头走到底', '再加并行')),
        node('pitch', '介绍时用哪一句？', options=options('遥控器', '工地')),
        node('shape', '做成什么样的程序？', options=options('本机网页', '桌面应用')),
        dict(node('bar', '可以要求先装好什么？', options=options('Node.js', 'git', '什么都不要求')), input='multi_choice'),
        node('last', '还有要补充的吗？'),
    ]
    service = Service(work / 'runtime', seed(questions))
    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page(viewport={'width': 1440, 'height': 1000})
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(service.url)
            dialog = page.locator('#node-dialog')
            confirm = page.locator('#confirm-answer')
            note = page.locator('#answer-note')
            next_button = page.get_by_role('button', name='打开下一道要答的题', exact=True)
            session = service.state()['session_id']

            def draft(id):
                saved = page.evaluate(f"JSON.parse(localStorage.getItem('grow-me:drafts:{session}'))")
                return saved['answers'].get(id)

            def expect_open(id, mode='edit'):
                expect(dialog).to_have_attribute('data-node-id', id, timeout=5000)
                expect(dialog).to_have_attribute('data-mode', mode, timeout=5000)

            # A single choice keeps its one-click answer; 好了 appears once there are the user's own words.
            expect_open('scope')
            expect(confirm).to_be_hidden()
            expect(next_button).to_be_hidden()
            expect(note).to_have_attribute('placeholder', '补一句；都不合适就不选，直接写想法')
            note.fill('都不合适：先给自己用')
            expect(confirm).to_be_visible()
            expect(confirm).to_be_enabled()
            confirm.click()
            expect_open('scope', 'reply')
            expect_open('pitch')
            assert draft('scope') == {'option_ids': [], 'text': '都不合适：先给自己用'}
            page.get_by_role('radio', name='遥控器', exact=True).click()
            expect_open('shape')

            # Changing an answer: clicking the chosen option again clears it, then 好了 keeps the note alone.
            open_question(page, 'pitch', edit=True)
            chosen = page.get_by_role('radio', name='遥控器', exact=True)
            expect(chosen).to_be_checked()
            expect(confirm).to_be_visible()
            chosen.click()
            expect(chosen).not_to_be_checked()
            expect(dialog).to_have_attribute('data-mode', 'edit')
            expect(confirm).to_be_disabled()
            note.fill('两句都不像，叫 grow-yard 就行')
            expect(confirm).to_be_enabled()
            confirm.click()
            expect_open('shape')
            assert draft('pitch') == {'option_ids': [], 'text': '两句都不像，叫 grow-yard 就行'}

            # Closing a changed answer keeps a note added without 好了 and moves on to the waiting question.
            open_question(page, 'scope', edit=True)
            expect(note).to_have_value('都不合适：先给自己用')
            note.fill('都不合适：先给自己用，论坛的人晚点再说')
            page.locator('#close-node').click()
            expect_open('shape')
            assert draft('scope')['text'] == '都不合适：先给自己用，论坛的人晚点再说'

            # Closing it unchanged also moves on.
            open_question(page, 'scope', edit=True)
            page.locator('#close-node').click()
            expect_open('shape')

            # Escape closes in place, keeps the change, and the bar offers the question still waiting.
            open_question(page, 'scope', edit=True)
            note.fill('只给自己用')
            page.keyboard.press('Escape')
            expect(dialog).to_be_hidden()
            assert draft('scope')['text'] == '只给自己用'
            expect(page.locator('.tree-node.is-next')).to_have_attribute('data-node-id', 'shape')
            expect(next_button).to_be_visible()
            expect(next_button).to_have_text('下一题')
            for width, height in [(320, 700), (390, 844)]:
                page.set_viewport_size({'width': width, 'height': height})
                expect(next_button).to_be_visible()
                expect(page.locator('#request-plan')).to_be_visible()
                no_overflow(page)
                box, bar = next_button.bounding_box(), page.locator('#card').bounding_box()
                assert box['x'] >= 0 and box['x'] + box['width'] <= width, box
                assert bar['y'] + bar['height'] <= height, bar
            page.set_viewport_size({'width': 1440, 'height': 1000})
            next_button.click()
            expect_open('shape')
            expect(next_button).to_be_hidden()

            # Closing a question not yet answered leaves the button to come back to it.
            page.locator('#close-node').click()
            expect(dialog).to_be_hidden()
            next_button.click()
            expect_open('shape')
            page.get_by_role('radio', name='本机网页', exact=True).click()
            expect_open('bar')

            # Skip ahead to the last question, then change an earlier answer: × comes back to the skipped-to question.
            page.locator('.tree-node[data-node-id="last"]').click()
            expect_open('last')
            page.get_by_role('textbox').fill('还要')
            open_question(page, 'shape', edit=True)
            expect(page.get_by_role('radio', name='本机网页', exact=True)).to_be_checked()
            note.fill('不过先别做桌面版')
            page.locator('#close-node').click()
            expect_open('last')
            expect(page.get_by_role('textbox')).to_have_value('还要')
            assert draft('shape') == {'option_ids': ['o1'], 'text': '不过先别做桌面版'}

            # Opening another flower in the middle of a change keeps the change too.
            open_question(page, 'shape', edit=True)
            note.fill('不过先别做桌面版，网页够用')
            page.locator('.tree-node[data-node-id="shape"]').click()
            expect_open('shape')
            expect(note).to_have_value('不过先别做桌面版，网页够用')
            page.locator('.tree-node[data-node-id="bar"]').click()
            expect_open('bar')
            assert draft('shape')['text'] == '不过先别做桌面版，网页够用'

            # A multi choice can also take the note alone.
            expect(confirm).to_be_disabled()
            note.fill('Node 和 git 都要，AI 工具可以晚点')
            expect(confirm).to_be_enabled()
            confirm.click()
            expect_open('last')
            expect(page.get_by_role('textbox')).to_have_value('还要')
            page.get_by_role('textbox').fill('没有了')
            confirm.click()

            # Submitting from the bar in the middle of a change sends the change.
            expect(page.locator('#round-delivery')).to_be_visible(timeout=5000)
            expect(next_button).to_have_count(0)
            page.get_by_role('button', name='等等，我再看看', exact=True).click()
            open_question(page, 'shape', edit=True)
            note.fill('网页够用，桌面版以后再说')
            page.get_by_role('button', name='这一轮交给 AI', exact=True).click()
            expect(page.get_by_role('heading', name='正在想下一轮的问题…', exact=True)).to_be_visible(timeout=10000)
            saved = {n['id']: n['answer'] for n in service.state()['nodes']}
            assert saved == {
                'scope': {'option_ids': [], 'text': '只给自己用'},
                'pitch': {'option_ids': [], 'text': '两句都不像，叫 grow-yard 就行'},
                'shape': {'option_ids': ['o1'], 'text': '网页够用，桌面版以后再说'},
                'bar': {'option_ids': [], 'text': 'Node 和 git 都要，AI 工具可以晚点'},
                'last': {'option_ids': [], 'text': '没有了'},
            }, saved

            open_question(page, 'pitch')
            expect(page.locator('#node-body .answer')).to_have_text('两句都不像，叫 grow-yard 就行')
            expect(page.locator('#node-body .draft-hint')).to_have_text('第 1 轮 · 已确认')

            # Keyboard: a held number key clears the chosen option once, and Space clears it as a click does.
            keys = Service(work / 'keys', seed([node('pick', '选哪个？', options=options('甲', '乙')), node('after', '还有吗？')]))
            try:
                page.goto(keys.url)
                expect_open('pick')
                page.keyboard.press('1')
                expect_open('after')
                open_question(page, 'pick', edit=True)
                first = page.get_by_role('radio', name='甲', exact=True)
                expect(first).to_be_checked()
                page.keyboard.down('1')
                page.keyboard.down('1')
                page.keyboard.up('1')
                expect(first).not_to_be_checked()
                expect(dialog).to_have_attribute('data-mode', 'edit')
                first.focus()
                page.keyboard.press(' ')
                expect_open('after')
                open_question(page, 'pick', edit=True)
                expect(first).to_be_checked()
                first.focus()
                page.keyboard.press(' ')
                expect(first).not_to_be_checked()
                expect(dialog).to_have_attribute('data-mode', 'edit')
                assert keys.state()['revision'] == 0
            finally:
                keys.close()
            assert not errors, errors
            browser.close()
    finally:
        service.close()

    report = json.dumps({'status': 'passed', 'check': 'own-words choice answers, answer changes and next question'})
    (work / 'report.json').write_text(report, encoding='utf-8')
    print(report)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--work', type=Path, required=True)
    run(parser.parse_args().work.resolve())
