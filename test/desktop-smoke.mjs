import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const requests = [];
let wroteFixture = false,
  observedRestored = false,
  testWorkspace;
const undoFile = 'mw-remove-on-edit.txt',
  keepFile = 'mw-keep-manual.txt';
const server = http.createServer(async (req, res) => {
  if (req.url === '/models') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ data: [{ id: 'deepseek-flash' }] }));
    return;
  }
  if (req.url.endsWith('/files') && req.method === 'POST') {
    const bytes = [];
    for await (const c of req) bytes.push(c);
    const form = await new Response(Buffer.concat(bytes), {
      headers: { 'content-type': req.headers['content-type'] },
    }).formData();
    const file = form.get('file');
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        id: 'file-test-image',
        type: 'file',
        mime_type: file.type,
        size_bytes: file.size,
        created_at: new Date().toISOString(),
        filename: file.name,
      }),
    );
    return;
  }
  if (!req.url.endsWith('/messages')) {
    res.writeHead(404);
    res.end();
    return;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = JSON.parse(Buffer.concat(chunks));
  requests.push(body);
  const contents = JSON.stringify(body.messages);
  console.log(
    'model received',
    requests.length,
    'gull',
    contents.includes('海鸥-WB'),
    'pine',
    contents.includes('松树-WB'),
  );
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const out = (e) => res.write('event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n');
  out({ type: 'message_start', message: { usage: { input_tokens: 3, output_tokens: 0 } } });
  const schemas = body.tools?.map((t) => t.name) ?? [];
  if (!wroteFixture && contents.includes('WRITE-RB1') && schemas.length) {
    const input =
      '*** Begin Patch\n*** Add File: ' +
      undoFile +
      '\n+agent one\n*** Add File: ' +
      keepFile +
      '\n+agent two\n*** End Patch';
    const calls = schemas.includes('write')
      ? [
          { name: 'write', args: { file_path: undoFile, content: 'agent one\n' } },
          { name: 'write', args: { file_path: keepFile, content: 'agent two\n' } },
        ]
      : [
          {
            name: schemas.includes('apply_patch') ? 'apply_patch' : 'run_code',
            args: schemas.includes('apply_patch')
              ? { input }
              : {
                  description: '在临时工作区创建两个测试文件',
                  code: 'console.log(await tools.apply_patch(' + JSON.stringify({ input }) + '))',
                },
          },
        ];
    wroteFixture = true;
    calls.forEach(({ name, args }, index) => {
      out({
        type: 'content_block_start',
        index,
        content_block: { type: 'tool_use', id: 'tool-file-fixture-' + index, name, input: {} },
      });
      out({
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json: JSON.stringify(args) },
      });
      out({ type: 'content_block_stop', index });
    });
    out({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 8 } });
    out({ type: 'message_stop' });
    res.end();
    return;
  }
  if (contents.includes('EDIT-RB1') && schemas.length)
    observedRestored =
      !fs.existsSync(join(testWorkspace, undoFile)) &&
      fs.readFileSync(join(testWorkspace, keepFile), 'utf8') === 'human edit';
  out({
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'text', text: '本地测试回复' },
  });
  if (contents.includes('海鸥-WB') && !contents.includes('松树-WB'))
    await new Promise((r) => {
      const t = setTimeout(r, 12000);
      res.on('close', () => {
        clearTimeout(t);
        r();
      });
    });
  if (res.destroyed) return;
  out({ type: 'content_block_stop', index: 0 });
  out({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } });
  out({ type: 'message_stop' });
  res.end();
});
async function main() {
  await new Promise((r, j) => server.once('error', j).listen(0, '127.0.0.1', r));
  const cli = process.env.DSH_TEST_CLI,
    chrome = process.env.CHROME_PATH;
  if (!cli || !chrome) throw Error('请设置 DSH_TEST_CLI 和 CHROME_PATH。');
  const tmp = fs.mkdtempSync(join(tmpdir(), 'dsh-message-test-'));
  testWorkspace = join(tmp, 'deepseek-harness', 'default-workspace');
  const env = {
    PATH: process.env.PATH,
    DSH_HOME: tmp,
    DEEPSEEK_BASE_URL: 'http://127.0.0.1:' + server.address().port,
    DEEPSEEK_API_KEY: 'offline-smoke-test',
    LANG: 'zh_CN.UTF-8',
  };
  const node = process.env.DSH_TEST_NODE ?? process.execPath;
  const prep = spawnSync(node, [cli, 'web', '--help'], { cwd: tmp, env, encoding: 'utf8' });
  if (prep.status !== 0) throw Error('无法初始化测试配置：' + prep.stderr);
  const dir = join(tmp, 'profiles', 'web'),
    file = join(dir, 'package.json'),
    manifest = JSON.parse(fs.readFileSync(file));
  const root = fileURLToPath(new URL('..', import.meta.url));
  manifest.dependencies['dsh-message-workbench'] = 'file:' + root;
  manifest.dsh.profile.bundles.push('dsh-message-workbench');
  fs.writeFileSync(file, JSON.stringify(manifest));
  fs.writeFileSync(
    join(dir, 'cordis.patch.yml'),
    JSON.stringify([{ id: 'workspace-controller', config: { documentsDirectory: tmp } }]),
  );
  fs.mkdirSync(join(dir, 'node_modules'), { recursive: true });
  fs.symlinkSync(root, join(dir, 'node_modules', 'dsh-message-workbench'), 'dir');
  let host;
  async function boot() {
    host = spawn(node, [cli, 'web', '--no-open', '--port', '0'], {
      cwd: tmp,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    host.stdout.on('data', (c) => {
      output += c;
    });
    host.stderr.on('data', (c) => {
      output += c;
    });
    for (let i = 0; i < 1200; i++) {
      const address = output.match(/https?:\/\/127\.0\.0\.1:\d+[^\s]*/)?.[0];
      if (address) return address;
      if (host.exitCode !== null) throw Error(output.replace(/https?:\/\/\S+/g, '[本机地址]'));
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error('隔离 DSH 启动超时。');
  }
  async function stop() {
    if (!host || host.exitCode !== null || host.signalCode) return;
    const done = new Promise((r) => host.once('exit', r));
    host.kill('SIGTERM');
    const timer = setTimeout(() => host.kill('SIGKILL'), 10000);
    try {
      await done;
    } finally {
      clearTimeout(timer);
    }
  }
  console.log('Isolated profile ready');
  const browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    timeout: 120000,
    args: ['--disable-background-networking', '--disable-gpu'],
  });
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  page.setDefaultTimeout(45000);
  try {
    await page.route('**/*', (r) =>
      ['127.0.0.1', 'localhost', ''].includes(new URL(r.request().url()).hostname)
        ? r.continue()
        : r.abort(),
    );
    page.on('pageerror', (e) => console.log('PageError', e.message));
    page.on('response', async (r) => {
      if (r.url().includes('api/message-workbench') && r.request().method() === 'POST')
        console.log('EDIT', r.status(), await r.text().catch(() => ''));
    });
    await page.goto(await boot());
    await page.getByRole('button', { name: '继续', exact: true }).click();
    const composer = page.locator('[data-composer-input]').last();
    if ((await composer.getAttribute('data-phase')) === 'inert') {
      await page.getByRole('button', { name: '选择工作区', exact: true }).click();
      await page.getByText('默认工作区', { exact: true }).last().click();
    }
    await page.locator('[data-composer-input][contenteditable="true"]').last().waitFor();
    let sid;
    const inspect = async () => {
      sid ??= await page
        .locator('[data-conversation-content]')
        .getAttribute('data-conversation-session');
      return page.evaluate(
        async (id) => (await fetch('api/message-workbench.edit?session=' + id)).json(),
        sid,
      );
    };
    const filesOnly = process.argv.includes('--files');
    if (!filesOnly) {
      const options = page.getByRole('button', { name: '消息编辑选项' });
      const multiline = page.getByRole('checkbox', { name: /Enter 换行/ });
      await composer.fill('海鸥-WB');
      const imeEnter = { key: 'Enter', code: 'Enter', isComposing: true, keyCode: 229 };
      await composer.dispatchEvent('keydown', imeEnter);
      await composer.press('Shift+Enter');
      await composer.press('B');
      assert.match(await composer.innerText(), /海鸥-WB\s*\n\s*[bB]/);
      await options.click();
      assert.equal(await multiline.isChecked(), false);
      await multiline.check();
      await page.getByRole('button', { name: '完成', exact: true }).click();
      await composer.fill('海鸥-WB');
      await composer.press('Enter');
      await composer.press('C');
      assert.match(await composer.innerText(), /海鸥-WB\s*\n\s*[cC]/);
      await options.click();
      await multiline.uncheck();
      await page.getByRole('button', { name: '完成', exact: true }).click();
      await page.getByRole('button', { name: '展开输入框' }).click();
      assert.equal(await page.locator('.mw-large:popover-open').count(), 1);
      await page.getByRole('button', { name: '收起输入框' }).click();
      assert.equal(requests.length, 0, 'IME confirmation and newlines leave the message unsent');
      await composer.press('Enter');
      await page.waitForFunction(() => document.querySelector('[data-chat-flow-kind=user]'));
      const row = page.locator('[data-chat-flow-kind=user]').last();
      await row.hover();
      const pencil = row.getByRole('button', { name: /编辑/ });
      await pencil.waitFor();
      const copy = row.getByRole('button', { name: '复制', exact: true });
      const [copyBox, editBox] = await Promise.all([copy.boundingBox(), pencil.boundingBox()]);
      assert.ok(copyBox && editBox, 'both message actions are visible');
      assert.ok(editBox.x >= copyBox.x + copyBox.width - 1, 'edit is to the right of copy');
      assert.ok(Math.abs(editBox.y - copyBox.y) <= 1, 'message actions share a row');
      assert.equal(editBox.width, copyBox.width);
      assert.equal(editBox.height, copyBox.height);
      for (const action of [copy, pencil]) {
        await action.hover();
        await page.getByRole('tooltip')
          .filter({ hasText: action === copy ? '复制' : /编辑/ }).waitFor();
        // The stream can move the row. Measure both painted glyphs in the same frame.
        const [copyCenter, editCenter] = await row.locator('[data-clock="start"] button svg')
          .evaluateAll((icons) => icons.map((icon) => {
            const { top, height } = icon.querySelector('use, path').getBoundingClientRect();
            return top + height / 2;
          }));
        assert.ok(Math.abs(copyCenter - editCenter) < 0.25,
          `hovered glyph centers should align: copy=${copyCenter}, edit=${editCenter}`);
      }
      console.log(
        'first row',
        await row.getAttribute('data-chat-node-key'),
        await pencil.getAttribute('aria-label'),
      );
      await pencil.click();
      const edit = page.getByRole('textbox', { name: '编辑消息内容' });
      assert.match(await edit.inputValue(), /海鸥/);
      await page.waitForFunction(() => !document.querySelector('.mw-edit .mw-primary')?.disabled);
      await edit.dispatchEvent('keydown', imeEnter);
      await edit.press('Shift+Enter');
      assert.match(await edit.inputValue(), /\n$/);
      await edit.fill('松树-WB');
      await edit.press('Enter');
      await page.waitForFunction(
        () => !document.querySelector('textarea[aria-label="编辑消息内容"]'),
      );
      await page.waitForTimeout(400);
      const correct = requests.find((b) => JSON.stringify(b.messages).includes('松树-WB'));
      assert.ok(correct, 'model received edited prompt');
      assert.ok(!JSON.stringify(correct.messages).includes('海鸥-WB'), 'old prompt removed');
      assert.equal((JSON.stringify(correct.messages).match(/松树-WB/g) || []).length, 1);
      assert.equal(
        await page
          .locator('[data-chat-flow-kind=user]:visible')
          .filter({ hasText: '海鸥-WB' })
          .count(),
        0,
      );
      await composer.focus();
      await composer.press('ArrowUp');
      assert.match(await composer.innerText(), /松树-WB/);
      await page.reload();
      await page.waitForTimeout(1600);
      assert.equal(
        await page
          .locator('[data-chat-flow-kind=user]:visible')
          .filter({ hasText: '海鸥-WB' })
          .count(),
        0,
      );
      // Two annotations on a native pasted draft. Confirm both survive a second edit.
      await composer.fill('看这张图');
      await composer.evaluate(async (el) => {
        const canvas = document.createElement('canvas');
        canvas.width = 360;
        canvas.height = 200;
        const g = canvas.getContext('2d');
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, 360, 200);
        const blob = await new Promise((r) => canvas.toBlob(r));
        const transfer = new DataTransfer();
        transfer.items.add(new File([blob], 'fixture.png', { type: 'image/png' }));
        el.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
        );
      });
      await page.getByRole('button', { name: '批注图片', exact: true }).click();
      const img = page.locator('.mw-image img');
      await img.waitFor();
      await img.evaluate((i) => i.decode());
      const box = await img.boundingBox();
      for (const [i, note] of ['第一处需要放大', '第二处移到右边'].entries()) {
        const x = box.x + 15 + i * 75,
          y = box.y + 14 + i * 20;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 45, y + 25, { steps: 5 });
        await page.mouse.up();
        await page.getByRole('textbox', { name: '批注 ' + (i + 1), exact: true }).fill(note);
      }
      await page.getByRole('button', { name: '使用批注图' }).click();
      await page.locator('.mw-dialog').waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: '批注图片', exact: true }).click();
      assert.equal(
        await page.getByRole('textbox', { name: '批注 2', exact: true }).inputValue(),
        '第二处移到右边',
      );
      await page.getByRole('button', { name: '取消', exact: true }).click();
      await composer.press('Meta+Enter');
      await page.waitForFunction(
        () =>
          document.body.innerText.includes('看这张图') &&
          document.querySelectorAll('[data-chat-flow-kind=user]:not([data-mw-hidden])').length >= 2,
      );
      for (let i = 0; i < 60; i++) {
        if (!(await inspect()).running) break;
        await page.waitForTimeout(100);
      }
      const imageBlock = (label) =>
        requests
          .filter((b) => JSON.stringify(b.messages).includes(label))
          .flatMap((b) => b.messages)
          .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
          .find((b) => b.type === 'image');
      assert.ok(imageBlock('看这张图'), 'model receives the annotated image');
      const before = await inspect();
      assert.equal(before.messages.at(-1).attachments.length, 1);
      const attached = page
        .locator('[data-chat-flow-kind=user]:visible')
        .filter({ hasText: '看这张图' })
        .last();
      await attached.hover();
      await attached.getByRole('button', { name: '编辑并重发' }).click();
      await page.getByRole('textbox', { name: '编辑消息内容' }).fill('这张图已改好');
      await page.getByRole('button', { name: '发送', exact: true }).click();
      await page.waitForFunction(
        () => !document.querySelector('textarea[aria-label="编辑消息内容"]'),
      );
      assert.equal((await inspect()).messages.at(-1).attachments.length, 1);
      for (let i = 0; i < 60; i++) {
        if (!(await inspect()).running) break;
        await page.waitForTimeout(100);
      }
      assert.deepEqual(
        imageBlock('这张图已改好'),
        imageBlock('看这张图'),
        'same model-facing attachment after edit',
      );
      const pressHistory = async (key, expected) => {
        await composer.press(key);
        assert.equal((await composer.innerText()).trimEnd(), expected, key + ' in composer history');
      };
      await pressHistory('ArrowDown', '');
      await pressHistory('ArrowUp', '这张图已改好');
      await pressHistory('ArrowUp', '松树-WB');
      await pressHistory('ArrowUp', '松树-WB');
      await pressHistory('ArrowDown', '这张图已改好');
      await pressHistory('ArrowDown', '');
      await composer.fill('未发出的草稿');
      await composer.press('Meta+ArrowLeft');
      assert.equal(await composer.evaluate(() => getSelection().anchorOffset), 0);
      await pressHistory('ArrowUp', '这张图已改好');
      await pressHistory('ArrowUp', '松树-WB');
      await pressHistory('ArrowDown', '这张图已改好');
      await pressHistory('ArrowDown', '未发出的草稿');
      await composer.press('Meta+a');
      await composer.press('Backspace');
      assert.equal((await composer.innerText()).trim(), '');
      await pressHistory('ArrowUp', '这张图已改好');
      await composer.press('ArrowRight');
      await page.keyboard.insertText('！');
      await pressHistory('ArrowDown', '这张图已改好！');
      await composer.press('Meta+a');
      await composer.press('Backspace');
      const earlier = page
        .locator('[data-chat-flow-kind=user]:visible')
        .filter({ hasText: '松树-WB' })
        .first();
      await earlier.hover();
      await earlier.getByRole('button', { name: '编辑并重发' }).click();
      assert.match(await page.locator('.mw-edit').innerText(), /1 轮/);
      await page.getByRole('textbox', { name: '编辑消息内容' }).fill('最终版本-WB');
      await page.getByRole('button', { name: '发送', exact: true }).click();
      await page.waitForFunction(
        () => !document.querySelector('textarea[aria-label="编辑消息内容"]'),
      );
      const final = requests.find((b) => JSON.stringify(b.messages).includes('最终版本-WB'));
      assert.ok(final);
      assert.doesNotMatch(JSON.stringify(final.messages), /海鸥-WB|松树-WB|这张图已改好/);
    }
    console.log('Exercising native file tools and rollback');
    await composer.fill('WRITE-RB1');
    await composer.press('Meta+Enter');
    for (let i = 0; i < 1200; i++) {
      if (fs.existsSync(join(testWorkspace, keepFile)) && !(await inspect()).running) break;
      await page.waitForTimeout(100);
    }
    assert.equal(fs.readFileSync(join(testWorkspace, undoFile), 'utf8').trim(), 'agent one');
    const inspectEdit = page
      .locator('[data-chat-flow-kind=user]:visible')
      .filter({ hasText: 'WRITE-RB1' })
      .last();
    await inspectEdit.hover();
    await inspectEdit.getByRole('button', { name: '编辑并重发' }).click();
    await page.getByRole('textbox', { name: '编辑消息内容' }).fill('EDIT-RB1');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    let dialog = page.getByRole('dialog', { name: '确认文件回退' });
    await dialog.waitFor();
    assert.equal(await dialog.getByLabel('回退文件并重发').isChecked(), true);
    await dialog.getByRole('button', { name: '返回编辑' }).click();
    assert.ok(fs.existsSync(join(testWorkspace, undoFile)));
    fs.writeFileSync(join(testWorkspace, keepFile), 'human edit');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /与当前文件冲突/);
    const conflict = dialog.locator('li').filter({ hasText: keepFile });
    await conflict.locator('summary').click();
    await conflict
      .getByText(/human edit/)
      .first()
      .waitFor();
    await dialog.getByLabel(keepFile + ' 的处理方式').selectOption('keep');
    await dialog.getByRole('button', { name: '确认回退并发送' }).click();
    await page.waitForFunction(
      () => !document.querySelector('textarea[aria-label="编辑消息内容"]'),
    );
    for (let i = 0; i < 30 && !observedRestored; i++) await page.waitForTimeout(100);
    assert.equal(observedRestored, true, 'filesystem rollback precedes edited model request');
    if (!filesOnly) {
      for (let i = 0; i < 150 && (await inspect()).running; i++) await page.waitForTimeout(100);
      const first = page
        .locator('[data-chat-flow-kind=user]:visible')
        .filter({ hasText: '最终版本-WB' })
        .first();
      await first.hover();
      await first.getByRole('button', { name: '编辑并重发' }).click();
      await page.getByRole('textbox', { name: '编辑消息内容' }).fill('KEEP-ALL-WB');
      await page.getByRole('button', { name: '发送', exact: true }).click();
      await dialog.getByLabel('保留文件并重发').check();
      await dialog.getByRole('button', { name: '保留文件并发送' }).click();
      await page.waitForFunction(
        () => !document.querySelector('textarea[aria-label="编辑消息内容"]'),
      );
      assert.equal(fs.readFileSync(join(testWorkspace, keepFile), 'utf8'), 'human edit');
      assert.equal(fs.existsSync(join(testWorkspace, undoFile)), false);
    }
    await page.goto('about:blank');
    await stop();
    await page.goto(await boot());
    await page.waitForTimeout(1200);
    const restored = await inspect();
    assert.deepEqual(
      restored.messages.map((m) => m.text),
      filesOnly ? ['EDIT-RB1'] : ['KEEP-ALL-WB'],
    );
    console.log(
      filesOnly
        ? 'PASS file review, cancel, rollback before inference, manual changes and cold restart.'
        : 'PASS full desktop regression including file rollback, keep-all and cold restart.',
    );
  } catch (e) {
    console.log(
      'DIAGNOSTIC',
      (await page.locator('body').innerText()).slice(-2500),
      'rows',
      await page
        .locator('[data-chat-node-key]')
        .evaluateAll((els) =>
          els
            .map((e) => [e.dataset.chatNodeKey, e.dataset.chatTurn, e.dataset.chatFlowKind])
            .slice(-14),
        ),
    );
    throw e;
  } finally {
    await browser.close();
    await stop();
    fs.rmSync(tmp, { recursive: true, force: true });
    server.closeAllConnections();
    server.close();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
  server.close();
});
