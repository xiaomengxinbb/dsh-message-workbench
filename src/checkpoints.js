import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { EditError } from './history.js';
import {
  digest,
  equal,
  file,
  ref,
  maxBytes,
  inverse,
  readState,
  replaceChecked,
  missingParents,
  createParents,
  removeEmptyParents,
  restoreScratch,
  textOfState,
  workspace,
} from './file-state.js';

export class Checkpoints {
  constructor(
    directory = path.join(
      process.env.DSH_HOME || path.join(os.homedir(), '.dsh'),
      'message-workbench',
    ),
  ) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.directory = fs.realpathSync(directory);
    this.db = new DatabaseSync(path.join(this.directory, 'checkpoints.sqlite'));
    fs.chmodSync(path.join(this.directory, 'checkpoints.sqlite'), 0o600);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS turns(session TEXT,turn INTEGER,root TEXT,identity TEXT,warning TEXT, PRIMARY KEY(session,turn));
      CREATE TABLE IF NOT EXISTS blobs(hash TEXT PRIMARY KEY, bytes BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS changes(id INTEGER PRIMARY KEY,session TEXT,turn INTEGER,path TEXT,prior TEXT,result TEXT,source TEXT,undone INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS by_turn ON changes(session,turn);
      CREATE TABLE IF NOT EXISTS jobs(session TEXT,request TEXT,root TEXT,identity TEXT,plan TEXT,phase TEXT,progress INTEGER DEFAULT 0,PRIMARY KEY(session,request));`);
  }
  run(sql, ...args) {
    return this.db.prepare(sql).run(...args);
  }
  rows(sql, ...args) {
    return this.db.prepare(sql).all(...args);
  }
  atomic(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  start(session, turn, cwd) {
    const { root, identity } = workspace(cwd);
    this.run('INSERT OR IGNORE INTO turns VALUES(?,?,?,?,NULL)', session, turn, root, identity);
    return { session, turn, root, identity };
  }
  warn(t, reason) {
    this.run(
      'UPDATE turns SET warning=CASE WHEN warning IS NULL THEN ? WHEN instr(warning,?)=0 THEN warning||char(10)||? ELSE warning END WHERE session=? AND turn=?',
      reason,
      reason,
      reason,
      t.session,
      t.turn,
    );
  }
  save(state) {
    if (state.bytes) this.run('INSERT OR IGNORE INTO blobs VALUES(?,?)', state.hash, state.bytes);
    return ref(state);
  }
  load = (hash) => {
    const record = this.db.prepare('SELECT bytes FROM blobs WHERE hash=?').get(hash);
    if (!record) throw new EditError('缺少这个文件的快照，请保留现有文件。');
    const bytes = Buffer.from(record.bytes);
    if (digest(bytes) !== hash) throw new EditError('快照校验失败，请保留现有文件。');
    return bytes;
  };
  record(t, name, before, after, source) {
    if (equal(before, after)) return;
    return this.atomic(() =>
      Number(
        this.run(
          'INSERT INTO changes(session,turn,path,prior,result,source) VALUES(?,?,?,?,?,?)',
          t.session,
          t.turn,
          name,
          JSON.stringify(this.save(before)),
          JSON.stringify(this.save(after)),
          source,
        ).lastInsertRowid,
      ),
    );
  }
  finish(id, state) {
    this.atomic(() =>
      this.run('UPDATE changes SET result=? WHERE id=?', JSON.stringify(this.save(state)), id),
    );
  }
  forget(id) {
    this.run('DELETE FROM changes WHERE id=?', id);
  }
  async preview(session, cwd, from, to, revision) {
    const loc = workspace(cwd);
    const turns = this.rows(
      'SELECT * FROM turns WHERE session=? AND turn BETWEEN ? AND ? ORDER BY turn',
      session,
      from,
      to,
    );
    const warnings = new Set();
    if (turns.length !== to - from + 1)
      warnings.add('部分轮次没有文件快照，只能回退有记录的改动。');
    if (turns.some((t) => t.root !== loc.root || t.identity !== loc.identity))
      throw new EditError('工作区目录已被移动或替换。可以选择保留文件并重发。');
    for (const t of turns) if (t.warning) for (const w of t.warning.split('\n')) warnings.add(w);
    const records = this.rows(
      'SELECT * FROM changes WHERE session=? AND turn BETWEEN ? AND ? AND undone=0 ORDER BY id DESC',
      session,
      from,
      to,
    );
    const grouped = new Map();
    for (const rec of records) {
      rec.before = JSON.parse(rec.prior);
      rec.after = JSON.parse(rec.result);
      if (equal(rec.before, rec.after)) continue;
      if (!grouped.has(rec.path)) grouped.set(rec.path, []);
      grouped.get(rec.path).push(rec);
    }
    const files = [];
    for (const [name, chain] of grouped) {
      const current = readState(loc.root, name),
        before = chain.at(-1).before,
        after = chain[0].after;
      const ids = chain.map((r) => r.id);
      let proposed = current,
        status = 'ready',
        draft;
      if (
        current.kind === 'unknown' ||
        chain.some((r) => r.before.kind === 'unknown' || r.after.kind === 'unknown')
      )
        status = 'unavailable';
      else {
        for (const r of chain) {
          const next = await inverse(proposed, r.after, r.before, this.load);
          if (next.conflict) {
            status = 'conflict';
            if (r === chain.at(-1)) draft = next.draft;
            break;
          }
          proposed = next.state;
        }
        if (status === 'ready' && equal(current, proposed)) continue;
        if (status === 'ready' && chain.some((r) => r.source === 'observed')) status = 'review';
      }
      const dirs =
        current.kind === 'absent' && status !== 'unavailable' ? missingParents(loc.root, name) : [];
      if (dirs.length && status === 'ready') status = 'review';
      const canMerge =
        status === 'conflict' &&
        [current, before, after].every(
          (s) => s.kind === 'absent' || textOfState(s, this.load) !== null,
        );
      files.push({ name, ids, current, proposed, before, after, status, draft, canMerge, dirs });
    }
    const token = digest(
      JSON.stringify([
        session,
        loc,
        from,
        to,
        revision,
        [...warnings],
        files.map((f) => [
          f.name,
          f.ids,
          ref(f.before),
          ref(f.after),
          ref(f.current),
          ref(f.proposed),
          f.status,
          f.dirs,
        ]),
      ]),
    );
    return { session, ...loc, files, warnings: [...warnings], token };
  }
  publicPreview(plan, detail) {
    return {
      token: plan.token,
      warnings: plan.warnings,
      files: plan.files.map((f) => ({
        name: f.name,
        status: f.status,
        canMerge: f.canMerge,
        dirs: f.dirs,
        action:
          f.before.kind === 'absent'
            ? '撤销新增'
            : f.after.kind === 'absent'
              ? '恢复删除'
              : '撤销修改',
        ...(detail === f.name
          ? {
              current: textOfState(f.current, this.load),
              before: textOfState(f.before, this.load),
              after: textOfState(f.after, this.load),
              draft: f.draft ?? textOfState(f.proposed, this.load),
              exists: { current: f.current.kind, before: f.before.kind, after: f.after.kind },
            }
          : {}),
      })),
    };
  }
  stage(plan, request, choices) {
    if (!choices || typeof choices !== 'object' || Array.isArray(choices))
      throw new EditError('文件回退选项无效。', 400);
    const ops = [];
    for (const f of plan.files) {
      const choice = Object.hasOwn(choices, f.name) ? choices[f.name] : null;
      if (f.status === 'unavailable' || choice?.mode === 'keep') continue;
      let next;
      if (
        (f.status === 'ready' && (!choice || choice.mode === 'undo')) ||
        (f.status === 'review' && choice?.mode === 'undo')
      )
        next = f.proposed;
      else if (f.status === 'conflict' && choice?.mode === 'original') next = f.before;
      else if (
        f.status === 'conflict' &&
        f.canMerge &&
        choice?.mode === 'manual' &&
        typeof choice.text === 'string' &&
        Buffer.byteLength(choice.text) <= maxBytes
      ) {
        if (/^(<<<<<<<|\|\|\|\|\|\|\||=======|>>>>>>>)( |$)/m.test(choice.text))
          throw new EditError('请先解决合并标记，再发送。');
        next = file(Buffer.from(choice.text), f.current.mode ?? f.before.mode ?? 0o644);
      } else throw new EditError('请决定如何处理 ' + f.name);
      ops.push({
        name: f.name,
        ids: f.ids,
        old: this.save(f.current),
        next: this.save(next),
        dirs: next.kind === 'file' ? f.dirs : [],
      });
    }
    if (ops.length)
      this.run(
        'INSERT OR REPLACE INTO jobs(session,request,root,identity,plan,phase) VALUES(?,?,?,?,?,?)',
        plan.session,
        request,
        plan.root,
        plan.identity,
        JSON.stringify(ops),
        'staged',
      );
    return ops.length > 0;
  }
  job(session, request) {
    return this.db
      .prepare('SELECT * FROM jobs WHERE session=? AND request=?')
      .get(session, request);
  }
  complete(job) {
    const ops = JSON.parse(job.plan);
    this.atomic(() => {
      for (const op of ops)
        for (const id of op.ids)
          this.run('UPDATE changes SET undone=1 WHERE id=? AND session=?', id, job.session);
      this.run('DELETE FROM jobs WHERE session=? AND request=?', job.session, job.request);
    });
  }
  // The durable intent precedes filesystem writes. On restart, the admitted
  // user/message decides whether to finish or compensate a partial transaction.
  scratchKey(job, op) {
    return digest(JSON.stringify([job.session, job.request, op.name])).slice(0, 32);
  }
  begin(job) {
    if (workspace(job.root).identity !== job.identity || fs.realpathSync(job.root) !== job.root)
      throw new EditError('工作区已被替换。');
    const ops = JSON.parse(job.plan);
    for (const op of ops)
      if (
        !equal(readState(job.root, op.name), op.old) ||
        (op.dirs?.length &&
          JSON.stringify(missingParents(job.root, op.name)) !== JSON.stringify(op.dirs))
      )
        throw new EditError('确认后文件发生变化，请重新预览：' + op.name);
    this.run(
      "UPDATE jobs SET phase='applying' WHERE session=? AND request=?",
      job.session,
      job.request,
    );
    const done = [];
    try {
      for (const [index, op] of ops.entries()) {
        this.run(
          'UPDATE jobs SET progress=? WHERE session=? AND request=?',
          index + 1,
          job.session,
          job.request,
        );
        try {
          createParents(job.root, op.dirs ?? []);
          replaceChecked(job.root, op.name, op.old, op.next, this.load, this.scratchKey(job, op));
        } catch (e) {
          removeEmptyParents(job.root, op.dirs ?? []);
          throw e;
        }
        done.push(op);
      }
    } catch (e) {
      this.compensate(job, done);
      throw e;
    }
  }
  compensate(job, ops) {
    ops ??= JSON.parse(job.plan).slice(0, this.job(job.session, job.request)?.progress ?? 0);
    if (workspace(job.root).identity !== job.identity || fs.realpathSync(job.root) !== job.root)
      throw new EditError('恢复中断的操作时发现工作区已被替换。');
    for (const op of [...ops].reverse()) {
      restoreScratch(job.root, op.name, this.scratchKey(job, op));
      restoreScratch(job.root, op.name, this.scratchKey(job, op) + '-restore');
      const now = readState(job.root, op.name);
      if (equal(now, op.next))
        replaceChecked(
          job.root,
          op.name,
          now,
          op.old,
          this.load,
          this.scratchKey(job, op) + '-restore',
        );
      else if (!equal(now, op.old)) {
        const turn = this.db.prepare('SELECT turn FROM changes WHERE id=?').get(op.ids[0])?.turn;
        if (turn)
          this.warn(
            { session: job.session, turn },
            '上次回退中断，已保留之后手动修改的文件：' + op.name,
          );
      }
      removeEmptyParents(job.root, op.dirs ?? []);
    }
    this.run('DELETE FROM jobs WHERE session=? AND request=?', job.session, job.request);
  }
  recover(session, events) {
    for (const job of this.rows(
      "SELECT * FROM jobs WHERE session=? AND phase='applying'",
      session,
    )) {
      if (events.some((e) => e.type === 'user/message' && e.data.source.rpcId === job.request))
        this.complete(job);
      else this.compensate(job);
    }
  }
  close() {
    this.db.close();
  }
}
