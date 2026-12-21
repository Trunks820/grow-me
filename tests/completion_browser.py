"""Check the saved chapter grid and its matching fruit at desktop and phone sizes."""

import argparse
from pathlib import Path
from tempfile import mkdtemp

from playwright.sync_api import expect, sync_playwright

from browser_acceptance import Service, capture, document_fixture, no_overflow, node, request, seed


TITLES = [
    '等 AI 回复时，页面上要显示什么？',
    '答到一半关掉页面，再回来时怎么接着答？',
    '每一轮的问题由谁来确定？',
    '提交前怎么回看和修改这一轮的答案？',
    '方案生成得慢时，可以先看哪些内容？',
    '这一版做到什么程度算完成？',
    '没想好的问题怎么记下来，之后从哪里补上答案？',
    '已经写好的章节怎样和原来的问题对应起来？',
    '分享方案给其他人时，他们需要看到哪些内容才能接着做？',
    '旧答案改了以后，怎么知道有哪些后续决定也要重新确认？',
    '很长的英文标识 ' + 'CompletedChapterTitleThatMustWrap' * 3 + ' 怎么显示？',
    '验收时怎样检查最后一项也能用键盘打开？',
]


def exercise(page, service, chapters, columns, out, label):
    page.goto(service.url)
    expect(page.get_by_role('heading', name='问过的，都结成了果。')).to_be_visible()
    expect(page.get_by_text(
        f'{len(chapters)} 颗果子＝方案的 {len(chapters)} 章，点果子或章名都能打开',
        exact=True,
    )).to_be_visible()
    expect(page.locator('#completion-mascot')).to_be_visible()
    expect(page.locator('#completion-mascot')).to_have_attribute('src', '/mascot-bloom.svg')
    page.wait_for_function("document.querySelector('#completion-mascot').naturalWidth > 0")
    expect(page.locator('#tree-canvas')).to_have_attribute('data-growing', 'false')

    grid = page.locator('.chapters')
    entries = grid.get_by_role('link')
    fruits = page.locator('.tree-fruit')
    expect(entries).to_have_count(len(chapters))
    expect(fruits).to_have_count(len(chapters))
    assert fruits.evaluate_all("""fruits => fruits.every(fruit => {
        const {x, y, width, height} = fruit.querySelector('.fruit-body').getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2)
            ?.closest('.tree-fruit') === fruit;
    })"""), 'A fruit is covered at its center'
    assert grid.evaluate("grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length") == columns
    assert grid.evaluate("""grid => {
        const card = grid.closest('#card');
        const rect = grid.getBoundingClientRect();
        return card.scrollHeight === card.clientHeight &&
            rect.bottom <= card.getBoundingClientRect().bottom &&
            [...grid.querySelectorAll('.chapter-title')].every(title => {
                const text = document.createRange();
                text.selectNodeContents(title);
                const row = title.closest('a').getBoundingClientRect();
                return [...text.getClientRects()].every(line =>
                    line.left >= row.left && line.right <= row.right &&
                    line.top >= row.top && line.bottom <= row.bottom);
            });
    }"""), 'The card or title text clips a chapter'
    no_overflow(page)

    for i, chapter in enumerate(chapters):
        entry, fruit = entries.nth(i), fruits.nth(i)
        expect(entry.locator('.chapter-number')).to_have_text(str(i + 1))
        expect(entry.locator('.chapter-title')).to_have_text(chapter['title'])
        expect(entry).to_have_attribute('href', '/document#' + chapter['anchor'])
        expect(fruit).to_have_attribute('data-fruit-id', chapter['id'])
        expect(fruit.locator('title')).to_have_text(f"打开章节：第 {i + 1} 章 · {chapter['title']}")
        expect(fruit.locator('.fruit-number')).to_have_text(str(i + 1))
        expect(fruit.locator('.fruit-body')).to_have_attribute('r', '9')
        expect(fruit.locator('.fruit-growth')).to_have_attribute('transform', 'scale(1)')

    last = entries.last
    capture(page, out, label)
    if columns == 2:
        box = grid.bounding_box()
        assert 0 <= box['y'] <= box['y'] + box['height'] <= page.viewport_size['height'], box
        fruits.last.locator('.fruit-body').hover()
        assert fruits.last.evaluate("fruit => fruit.matches(':hover')")
        page.mouse.move(0, 0)

    fruits.last.focus()
    expect(fruits.last).to_be_focused()
    with page.expect_popup() as opened:
        page.keyboard.press('Space')
    assert opened.value.url.endswith('/document#' + chapters[-1]['anchor'])
    opened.value.close()

    entries.first.focus()
    expect(entries.first).to_be_focused()
    for i in range(1, len(chapters)):
        page.keyboard.press('Tab')
        expect(entries.nth(i)).to_be_focused()
        expect(entries.nth(i)).to_be_in_viewport(ratio=0.99)
    with page.expect_popup() as opened:
        page.keyboard.press('Enter')
    assert opened.value.url.endswith('/document#' + chapters[-1]['anchor'])
    opened.value.close()
    page.keyboard.press('Tab')
    full = page.get_by_role('link', name='打开完整方案', exact=True)
    expect(full).to_be_focused()
    expect(full).to_be_in_viewport(ratio=1)
    assert last.bounding_box()['y'] + last.bounding_box()['height'] <= full.bounding_box()['y']
    with page.expect_popup() as opened:
        page.keyboard.press('Enter')
    assert opened.value.url.endswith('/document')
    opened.value.close()


def check_long_prompt(browser, runtime, out):
    question = '如果一轮访谈刚刚提交，你又想起有个答案需要修改，这时希望已经回答过的其他问题怎么处理？'
    options = [
        {'id': 'a', 'label': '只把受这次修改影响的问题标出来，保留其他回答'},
        {'id': 'b', 'label': '先让我看一遍所有回答，再决定哪些问题需要重新确认'}
    ]
    service = Service(runtime / 'long', seed([node('long', question, options=options)]))
    try:
        for width, height in [(1366, 820), (320, 640)]:
            page = browser.new_page(viewport={'width': width, 'height': height}, reduced_motion='reduce')
            page.goto(service.url)
            note = page.locator('#node-dialog')
            expect(note).to_be_visible()
            expect(note).to_have_attribute('data-long', '')
            expect(note.locator('#node-question')).to_have_text(question)
            expect(note.locator('.option')).to_have_count(2)
            assert note.evaluate('n => n.scrollWidth <= n.clientWidth')
            if width > 720:
                assert note.bounding_box()['width'] >= 400
            no_overflow(page)
            capture(page, out, f'long-{width}')
            page.close()
    finally:
        service.close()


def check_ideas(browser, runtime, out, width, height):
    tree = seed([node(f'q{i + 1}', title, answered=True) for i, title in enumerate(TITLES[:10])])
    tree['topic'] = '访谈体验优化'
    tree['nodes'][4]['answer']['text'] = '哪一章写好了就先让我看哪一章，不想等整份方案。'
    tree['nodes'][0]['answer']['text'] = '用户不必盯着倒计时。只要知道系统还在工作，就可以安心等待。'
    ideas = [
        {'id': 'I1', 'title': '让等待有回应', 'reason': '当访谈需要一点时间，麻薯会告诉你正在做什么，避免重复提交。', 'sources': ['q1', 'q5']},
        {'id': 'I2', 'title': '随时回来，接着上次的思路', 'reason': '刷新或关掉页面后，已经提交的回答和未提交的草稿都能找回来。', 'sources': ['q2']},
        {'id': 'I3', 'title': '只有你能决定最终方案', 'reason': '遇到之前没想过的选择，先一起核实，再由你决定是否改变原有约定。', 'sources': ['q3', 'q4']}
    ]
    service = Service(runtime / f'ideas-{width}', tree)
    page = browser.new_page(viewport={'width': width, 'height': height}, reduced_motion='reduce')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    try:
        control = '/document/control'
        assert request(service.url, control, {'action': 'offer', 'ideas': ideas, 'expected_revision': 0})[0] == 200
        page.goto(service.url)
        panel = page.locator('#ideas-sheet')
        expect(page.get_by_text('保存并生成任务文档', exact=True)).to_be_visible()
        expect(panel).to_be_hidden()
        if width > 720:
            page.get_by_text('新会话查漏', exact=True).click()
            expect(panel).to_be_hidden()
            page.get_by_text('跳过查漏，继续整理', exact=True).click()
        expect(panel).to_be_hidden()
        page.get_by_text('核对核心想法', exact=True).click()
        expect(panel).to_be_visible()
        expect(panel.locator('li')).to_have_count(3)
        capture(page, out, f'ideas-{width}')
        first = panel.locator('li').first
        expect(first.get_by_text(ideas[0]['reason'],exact=True)).to_be_hidden()
        first.locator('summary').click()
        expect(first.get_by_text(ideas[0]['reason'],exact=True)).to_be_visible()
        expect(first.locator('blockquote').first).to_have_text(tree['nodes'][0]['answer']['text'])
        expect(page.locator('.tree-node.idea-source')).to_have_count(2)
        capture(page, out, f'sources-{width}')
        first.get_by_text('修改', exact=True).click()
        first.get_by_label('结论').fill('等候时保留进度')
        capture(page, out, f'editing-{width}')
        expect(panel.locator('.idea-confirm')).to_be_hidden()
        page.reload()
        expect(first.get_by_label('结论')).to_have_value('等候时保留进度')
        first.get_by_text('改好了').click()
        expect(panel.locator('.idea-check')).to_have_count(0)
        expect(first.locator('h3')).to_have_text('等候时保留进度')
        second = panel.locator('li').nth(1)
        second.get_by_text('移除', exact=True).click()
        second.get_by_text('撤销移除').click()
        second.get_by_text('移除', exact=True).click()
        panel.locator('.idea-add').click()
        panel.get_by_label('结论').fill('保留现有操作')
        panel.get_by_label('理由').fill('A' * 150 + '换行' * 70)
        panel.get_by_text('改好了').click()
        no_overflow(page)
        assert panel.evaluate('p => [...p.querySelectorAll("li, .ideas-scroll, footer")].every(el => el.scrollWidth <= el.clientWidth)')
        assert service.state()['status'] == 'active'
        if width > 720:
            page.keyboard.press('Escape')
            rev = service.state()['revision']
            assert request(service.url, '/decision', {'expected_revision': rev, 'id': 'q3',
                'answer': {'text': '更正第三题', 'option_ids': []}})[0] == 200
            assert request(service.url, control, {'action': 'offer', 'ideas': ideas, 'expected_revision': rev + 1})[0] == 200
            expect(panel.locator('.idea-change')).to_have_count(1)
            expect(panel.locator('.idea-confirm')).to_be_disabled()
            panel.get_by_text('核对无误').click()
            panel.locator('.idea-confirm').click()
        else:
            panel.locator('.idea-skip').click()
            expect(panel.locator('.idea-skip')).to_have_text('放弃改动，先出方案')
            assert service.state()['status'] == 'active'
            panel.locator('.idea-skip').click()
        expect(panel).to_be_hidden()
        frozen = service.state()
        assert not errors, errors
        assert frozen['status'] == 'complete'
        core = frozen['core_ideas']
        assert core['proposed'] == ideas
        assert core['confirmed'] == (width > 720)
        assert [i['title'] for i in core['items']] == (['等候时保留进度', ideas[2]['title'], '保留现有操作'] if width > 720 else [])
        print(f'ideas-{width} passed')
    finally:
        page.close()
        service.close()


# Use CSS viewport sizes including both sides of every responsive breakpoint.
# Run the wide sweep locally with --screens, keeping the default smoke run short.
SCREENS = [
    (320, 480), (320, 568), (360, 640), (375, 667), (390, 844), (430, 932),
    (540, 720), (560, 620), (561, 620), (568, 320), (640, 360), (667, 375),
    (720, 480), (721, 480), (768, 1024), (820, 1180), (844, 390), (896, 414),
    (960, 540), (961, 540), (1024, 576), (1024, 768), (1093, 614), (1280, 720),
    (1366, 768), (1440, 900), (1536, 864), (1920, 1080), (2560, 1440),
]


def check_screens(browser, runtime, out):
    question = '上一轮刚刚提交，你又想起有个答案需要修改。你希望已经回答过的其他问题怎么处理？'
    options = [
        {'id': 'a', 'label': '只标出需要复核的问题，保留其他回答'},
        {'id': 'b', 'label': '让我看一遍所有回答，再决定哪些需要重新确认'},
    ]
    prompt = Service(runtime / 'screen-prompt', seed([node('long', question, options=options)]))
    tree = seed([node(f'q{i}', title, answered=True) for i, title in enumerate(TITLES)])
    tree['nodes'][4]['answer']['text'] = '保留原先的操作。' * 18
    ideas = [{'id': f'I{i}', 'title': title, 'reason': '只复核会受到影响的内容，保留其他原话。' * (1 + i),
              'sources': [f'q{i}']} for i, title in enumerate(TITLES[:5])]
    ideas[4]['title'] += ' LongUnbrokenIdentifier' * 3
    sheet = Service(runtime / 'screen-sheet', tree)
    assert request(sheet.url, '/document/control', {'action': 'offer', 'ideas': ideas, 'expected_revision': 0})[0] == 200
    failures = []
    try:
        for width, height in SCREENS:
            label = f'{width}x{height}'
            page = browser.new_page(viewport={'width': width, 'height': height}, reduced_motion='reduce',
                                    device_scale_factor=2 if width <= 430 else 1.25 if width <= 1280 else 1)
            page.set_default_timeout(3000)
            page.on('pageerror', lambda e: failures.append((label, str(e))))
            try:
                page.goto(prompt.url)
                note = page.locator('#node-dialog')
                expect(note).to_be_visible()
                no_overflow(page)
                assert note.evaluate("""el => {
                    const r = el.getBoundingClientRect();
                    return r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 &&
                        r.bottom <= innerHeight + 1 && el.clientWidth >= el.scrollWidth && r.height >= 105;
                }"""), 'question clipped'
                expect(note.locator('#node-question')).to_be_in_viewport()
                if 540 <= width <= 960 and height <= 520:
                    expect(note).to_have_attribute('data-placement', 'split')
                    expect(note.locator('.option').first).to_be_in_viewport()
                    assert page.locator('#decision-tree').bounding_box()['width'] >= 150
                    mascot = page.locator('#mascot').bounding_box()
                    assert mascot['x'] + mascot['width'] <= note.bounding_box()['x']
                    assert mascot['y'] + mascot['height'] <= page.locator('.tree-controls').bounding_box()['y']
                if width in (320, 568, 721, 844, 961, 1366):
                    capture(page, out, 'question-' + label)
                note.get_by_text('没看懂，换个说法', exact=True).click()
                expect(note.locator('textarea:visible').last).to_be_in_viewport()
                page.goto(sheet.url)
                panel = page.locator('#ideas-sheet')
                if (width,height) == SCREENS[0]:
                    page.get_by_text('核对核心想法', exact=True).click()
                expect(panel).to_be_visible()
                no_overflow(page)
                assert panel.evaluate("""p => {
                    const r = p.getBoundingClientRect();
                    return r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 &&
                        r.right <= innerWidth + 1 && p.scrollHeight <= p.clientHeight + 1 &&
                        p.querySelector('.ideas-scroll').clientHeight >= 95 &&
                        [...p.querySelectorAll('li, .ideas-scroll, footer')].every(e => e.scrollWidth <= e.clientWidth + 1);
                }"""), 'sheet clipped'
                for action in panel.locator('footer button:visible').all():
                    expect(action).to_be_in_viewport(ratio=0.99)
                if width in (320, 375, 560, 561, 568, 721, 844, 960, 961, 1024, 1440, 2560):
                    capture(page, out, 'ideas-' + label)
                last = panel.locator('li').last
                last.locator('summary').click()
                expect(last.locator('blockquote')).to_be_visible()
                last.get_by_text('修改', exact=True).click()
                editor = last.get_by_label('结论')
                editor.fill('修正后的结论')
                if width in (375, 768, 844):
                    page.set_viewport_size({'width': height, 'height': width})
                    expect(editor).to_be_in_viewport(ratio=0.98)
                    expect(editor).to_have_value('修正后的结论')
                    page.set_viewport_size({'width': width, 'height': height})
                if width <= 430 or width in (768, 820):
                    # Constrain the visible space while the field has focus, as when a keyboard opens.
                    page.set_viewport_size({'width': width, 'height': max(230, height // 2)})
                    expect(editor).to_be_in_viewport(ratio=0.98)
                    if width in (390, 768):
                        capture(page, out, 'keyboard-' + label)
                last.get_by_label('理由').fill('X' * 300)
                last.get_by_text('改好了', exact=True).click()
                expect(last.locator('h3')).to_have_text('修正后的结论')
                page.set_viewport_size({'width': width, 'height': height})
                last.get_by_text('移除', exact=True).click()
                last.get_by_text('撤销移除').click()
                panel.locator('.idea-add').click()
                panel.get_by_text('取消', exact=True).click()
                expect(panel.locator('.idea-confirm')).to_be_in_viewport(ratio=0.99)
                panel.locator('.ideas-close').click()
                page.get_by_text('确认核心想法', exact=True).click()
                expect(panel.locator('li').last.locator('h3')).to_have_text('修正后的结论')
                print(label, 'passed', flush=True)
            except Exception as error:
                capture(page, out, 'failed-' + label)
                failures.append((label, str(error)[:300]))
                print(label, 'failed', str(error)[:160], flush=True)
            finally:
                page.close()
    finally:
        prompt.close()
        sheet.close()
    assert not failures, failures
    print(len(SCREENS), 'screens passed')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--work', type=Path, required=True)
    parser.add_argument('--screens', action='store_true')
    args = parser.parse_args()
    out = args.work.resolve()
    out.mkdir(parents=True, exist_ok=True)
    runtime = Path(mkdtemp(prefix='runtime-', dir=out))
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        if args.screens:
            check_screens(browser, runtime, out)
            browser.close()
            return
        check_long_prompt(browser, runtime, out)
        for width, height in [(1440, 900), (375, 740)]:
            check_ideas(browser, runtime, out, width, height)
        for count in (6, 12):
            rounds = count // 3
            tree = seed([
                node(f'chapter-{i + 1}', title, round=i // 3 + 1, answered=True)
                for i, title in enumerate(TITLES[:count])
            ], round=rounds)
            tree.update(status='complete', session_id=f'completion-{count}')
            service = Service(runtime / str(count), tree)
            try:
                code, status = request(service.url, '/document/control', {
                    'action': 'retry', 'expected_revision': 0,
                })
                assert code == 200
                job = {'job_id': status['job_id'], 'expected_revision': 0}
                assert request(service.url, '/document/control', {'action': 'claim', **job})[0] == 200
                document = Path(service.startup['document_file'])
                document.parent.mkdir(parents=True, exist_ok=True)
                document.write_text(document_fixture(status), encoding='utf-8')
                assert request(service.url, '/document/control', {'action': 'ready', **job})[0] == 200
                for width, height, columns in [(1280, 860, 2), (390, 844, 1)]:
                    page = browser.new_page(
                        viewport={'width': width, 'height': height}, reduced_motion='reduce',
                    )
                    label = f'completion-{count}-{width}x{height}'
                    exercise(page, service, status['source']['chapters'], columns, out, label)
                    page.close()
                    print(f'{label} passed')
            finally:
                service.close()
        browser.close()


if __name__ == '__main__':
    main()
