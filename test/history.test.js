import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { history, prepareEdit, commitEdit, cutFor } from '../src/history.js';

function fixture() {
  const events = [],
    nodes = [];
  function add(type, data, opts = {}) {
    const seq = events.length;
    events.push({ seq, type, data, ...opts });
    if (opts.surfaceOp === 'append') nodes.push(seq);
    else if (opts.surfaceOp) {
      const a = nodes.indexOf(opts.surfaceOp.startSeq),
        z = nodes.indexOf(opts.surfaceOp.endSeq);
      nodes.splice(a, z - a + 1, seq);
    }
    return seq;
  }
  const session = { surface: { nodes }, append: (batch) => batch.forEach((args) => add(...args)) };
  function turn(n, text, extra = []) {
    add('turn/start', { turn: n });
    add('step/start', { turn: n, step: 1 });
    if (n === 1) add('system/message', {}, { surfaceOp: 'append' });
    const message = {
      id: randomUUID(),
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text }, ...extra],
    };
    add('user/message', message, { surfaceOp: 'append' });
    add('assistant/message', {}, { surfaceOp: 'append' });
    add('turn/end', { turn: n });
    return message;
  }
  function edit(target, text) {
    const state = history(events, nodes);
    return { target: target.id, text, revision: state.revision, requestId: randomUUID() };
  }
  return { events, nodes, add, session, turn, edit, state: () => history(events, nodes) };
}
test('replacing an earlier turn retains its prefix, attachment identity and the raw log', () => {
  const f = fixture(),
    kept = f.turn(1, '前文'),
    attachment = { type: 'image', attachment: { name: '地图.png', id: 'original' } };
  const target = f.turn(2, '海鸥', [attachment]);
  f.turn(3, '旧追问');
  const data = f.edit(target, '松树'),
    { message } = prepareEdit(f.state(), data);
  assert.deepEqual(message.content, [{ type: 'text', text: '松树' }, attachment]);
  f.add('turn/start', { turn: 4 });
  f.add('step/start', { step: 1, turn: 4 });
  commitEdit(f.session, message, 4, 1);
  assert.deepEqual(
    f.state().messages.map((m) => m.text),
    ['前文', '松树'],
  );
  assert.deepEqual(f.state().messages, history(f.events).messages);
  const visible = f.nodes.map((s) => f.events[s]);
  assert.deepEqual(
    visible.filter((e) => e.type === 'user/message').map((e) => e.data.id),
    [kept.id, message.id],
  );
  assert.ok(f.events.some((e) => e.data?.id === target.id));
  assert.deepEqual(prepareEdit(f.state(), data), { duplicate: true, id: message.id });
  assert.throws(() => prepareEdit(f.state(), { ...data, text: '不同版本' }), /已变化/);
});
test('a second edit of the replacement does not resurrect either previous version', () => {
  const f = fixture(),
    original = f.turn(1, 'A');
  let target = original;
  for (const [n, text] of [
    [2, 'B'],
    [3, 'C'],
  ]) {
    const { message } = prepareEdit(f.state(), f.edit(target, text));
    f.add('turn/start', { turn: n });
    f.add('step/start', { turn: n, step: 1 });
    commitEdit(f.session, message, n, 1);
    f.add('turn/end', { turn: n });
    target = message;
  }
  assert.deepEqual(
    f.state().messages.map((m) => m.text),
    ['C'],
  );
  assert.deepEqual(
    f.nodes
      .map((s) => f.events[s])
      .filter((e) => e.type === 'user/message')
      .map((e) => e.data.content[0].text),
    ['C'],
  );
});
test('a stale editor or compacted target cannot overwrite newer work', () => {
  const f = fixture(),
    target = f.turn(1, 'A'),
    stale = f.edit(target, 'B');
  f.turn(2, 'C');
  assert.throws(() => prepareEdit(f.state(), stale), /更新/);
  const edit = prepareEdit(f.state(), f.edit(target, 'D')).message.source.messageWorkbenchEdit;
  f.nodes.splice(f.nodes.indexOf(edit.seq), 1);
  assert.throws(() => cutFor(f.session, edit), /压缩/);
  assert.throws(() => prepareEdit(f.state(), f.edit(target, 'D')), /压缩/);
});
test('a first-step cancellation before admission recovers the claimed draft', () => {
  const f = fixture();
  f.turn(1, '前文');
  const m = {
    id: randomUUID(),
    source: { kind: 'user' },
    content: [{ type: 'text', text: '发错了' }],
  };
  f.add('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [m] });
  f.add('turn/start', { turn: 2 });
  f.add('agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] });
  f.add('turn/end', { turn: 2 });
  assert.equal(f.state().messages.at(-1).pendingOnly, true);
  const { message } = prepareEdit(f.state(), f.edit(m, '修正'));
  assert.deepEqual(cutFor(f.session, message.source.messageWorkbenchEdit), []);
  f.add('turn/start', { turn: 3 });
  f.add('step/start', { turn: 3, step: 1 });
  f.add('user/message', message, { surfaceOp: 'append' });
  assert.deepEqual(
    f.state().messages.map((m) => m.text),
    ['前文', '修正'],
  );
});
test('attachments-only input stays valid, unsupported blocks and blank text are guarded', () => {
  const f = fixture(),
    plain = f.turn(1, 'one');
  assert.throws(() => prepareEdit(f.state(), f.edit(plain, '  ')), /输入/);
  const file = { type: 'file', attachment: { name: 'data.pdf' } },
    withFile = f.turn(2, 'two', [file]);
  assert.deepEqual(prepareEdit(f.state(), f.edit(withFile, '')).message.content, [file]);
  const unknown = f.turn(3, 'three', [{ type: 'external-context' }]);
  assert.throws(() => prepareEdit(f.state(), f.edit(unknown, 'X')), /仅 DSH/);
});
