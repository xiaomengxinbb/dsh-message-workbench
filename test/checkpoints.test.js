import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Checkpoints } from '../src/checkpoints.js';
import { absent, file, readState } from '../src/file-state.js';

const state = (s) => (s === null ? absent : file(Buffer.from(s)));
function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mw-check-')),
    root = path.join(temp, 'project'),
    db = path.join(temp, 'store');
  fs.mkdirSync(root);
  let store = new Checkpoints(db),
    turn = store.start('s', 1, root);
  t.after(() => {
    store.close();
    fs.rmSync(temp, { recursive: true, force: true });
  });
  return {
    root,
    get store() {
      return store;
    },
    turn(n) {
      turn = store.start('s', n, root);
    },
    record(name, b, a, source = 'direct') {
      store.record(turn, name, state(b), state(a), source);
      this.write(name, a);
    },
    write(name, a) {
      const loc = path.join(root, name);
      if (a === null) fs.rmSync(loc, { force: true });
      else fs.writeFileSync(loc, a, { mode: 0o644 });
    },
    read: (name) => fs.readFileSync(path.join(root, name), 'utf8'),
    preview: (from = 1, to = 1) => store.preview('s', root, from, to, 9),
    stage(plan, choices = {}) {
      store.stage(plan, 'request', choices);
      return store.job('s', 'request');
    },
    reopen() {
      store.close();
      store = new Checkpoints(db);
    },
  };
}
test('preview, cancel and keep do not change disk; confirmed reversal restores create, delete, and edits over several turns', async (t) => {
  const f = fixture(t);
  f.record('new', null, 'new');
  f.record('edited', 'old', 'v1');
  f.turn(2);
  f.record('removed', 'restore', null);
  f.record('edited', 'v1', 'v2');
  const plan = await f.preview(1, 2);
  assert.equal(plan.files.length, 3);
  assert.equal(f.read('edited'), 'v2');
  const job = f.stage(plan, { new: { mode: 'keep' } });
  assert.equal(f.read('edited'), 'v2');
  f.store.begin(job);
  f.store.complete(job);
  assert.equal(f.read('edited'), 'old');
  assert.equal(f.read('removed'), 'restore');
  assert.equal(f.read('new'), 'new');
  f.reopen();
  assert.deepEqual(
    (await f.preview(1, 2)).files.map((x) => x.name),
    ['new'],
  );
});
test('inverse merges retain manual edits before, between and after agent edits', async (t) => {
  const f = fixture(t),
    base = 'first\n1\n2\n3\n4\n5\n6\n7\nlast\n';
  const one = base.replace('first', 'FIRST'),
    manual = one.replace('3', 'THREE'),
    two = manual.replace('last', 'LAST');
  f.record('x', base, one);
  f.turn(2);
  f.record('x', manual, two);
  f.write('x', two.replace('6', 'SIX'));
  const p = await f.preview(1, 2);
  assert.equal(p.files[0].status, 'ready');
  const job = f.stage(p);
  f.store.begin(job);
  f.store.complete(job);
  assert.equal(f.read('x'), base.replace('3', 'THREE').replace('6', 'SIX'));
});
test('overlap requires a decision and a newer on-disk edit invalidates the decision', async (t) => {
  const f = fixture(t);
  f.record('x', 'base\n', 'agent\n');
  f.write('x', 'human\n');
  const p = await f.preview();
  assert.equal(p.files[0].status, 'conflict');
  assert.equal(f.store.publicPreview(p, 'x').files[0].current, 'human\n');
  assert.throws(() => f.stage(p), /决定/);
  assert.throws(() => f.stage(p, { x: { mode: 'manual', text: '<<<<<<< 当前内容' } }), /合并标记/);
  const job = f.stage(p, { x: { mode: 'manual', text: 'chosen\n' } });
  f.write('x', 'saved again');
  assert.throws(() => f.store.begin(job), /已变化|发生变化/);
  assert.equal(f.read('x'), 'saved again');
});
test('shell-time changes require explicit attribution and can be left intact', async (t) => {
  const f = fixture(t);
  f.record('x', null, 'agent or human', 'observed');
  const p = await f.preview();
  assert.equal(p.files[0].status, 'review');
  assert.throws(() => f.stage(p), /决定/);
  const job = f.stage(p, { x: { mode: 'undo' } });
  f.store.begin(job);
  f.store.complete(job);
  assert.equal(readState(f.root, 'x').kind, 'absent');
});
test('recovery after interrupt compensates before admission or finalizes committed changes', async (t) => {
  const f = fixture(t);
  f.record('x', 'before', 'after');
  let job = f.stage(await f.preview());
  f.store.begin(job);
  f.reopen();
  f.store.recover('s', []);
  assert.equal(f.read('x'), 'after');
  job = f.stage(await f.preview());
  f.store.begin(job);
  f.reopen();
  f.store.recover('s', [{ type: 'user/message', data: { source: { rpcId: 'request' } } }]);
  assert.equal(f.read('x'), 'before');
  assert.equal((await f.preview()).files.length, 0);
});
test('symlinks and absent historical snapshots are never a guessed restore', async (t) => {
  const f = fixture(t);
  f.record('x', 'one', 'two');
  fs.symlinkSync('x', path.join(f.root, 'link'));
  assert.equal(readState(f.root, 'link').kind, 'unknown');
  assert.equal(readState(f.root, '../outside').kind, 'unknown');
  assert.ok((await f.preview(1, 2)).warnings.length);
});
test('recreation of a missing parent requires review and is compensated if submission fails', async (t) => {
  const f = fixture(t);
  f.store.record(
    f.store.start('s', 1, f.root),
    'nested/file.txt',
    state('saved'),
    absent,
    'direct',
  );
  const p = await f.preview();
  assert.deepEqual(p.files[0].dirs, ['nested']);
  assert.equal(p.files[0].status, 'review');
  const job = f.stage(p, { 'nested/file.txt': { mode: 'undo' } });
  f.store.begin(job);
  assert.equal(f.read('nested/file.txt'), 'saved');
  f.store.compensate(job);
  assert.equal(fs.existsSync(path.join(f.root, 'nested')), false);
});
test('cold recovery repairs a crash between displacing and publishing one file', async (t) => {
  const f = fixture(t);
  f.record('x', 'base', 'bot');
  const job = f.stage(await f.preview()),
    op = JSON.parse(job.plan)[0];
  f.store.run("UPDATE jobs SET phase='applying',progress=1 WHERE session=?", 's');
  const scratch = path.join(f.root, '.dsh-edit-' + f.store.scratchKey(job, op));
  fs.mkdirSync(scratch);
  fs.renameSync(path.join(f.root, 'x'), path.join(scratch, 'original'));
  fs.writeFileSync(path.join(scratch, 'new'), 'base');
  f.reopen();
  f.store.recover('s', []);
  assert.equal(f.read('x'), 'bot');
  assert.ok(!fs.existsSync(scratch));
});
test('an unrelated save after an interrupted rollback is preserved during recovery', async (t) => {
  const f = fixture(t);
  f.record('x', 'base', 'bot');
  const job = f.stage(await f.preview(), { x: { mode: 'undo' } });
  f.store.begin(job);
  f.write('x', 'new human work');
  f.reopen();
  f.store.recover('s', []);
  assert.equal(f.read('x'), 'new human work');
  assert.match((await f.preview()).warnings.join(' '), /保留/);
});
