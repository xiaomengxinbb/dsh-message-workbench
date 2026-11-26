import fs from 'node:fs';
import path from 'node:path';
import { absent, unknown, equal, inside, readState } from './file-state.js';

const direct = new Set([
  'write',
  'edit',
  'apply_patch',
  'str_replace_editor',
  'str_replace_based_edit_tool',
]);
const readOnly = new Set([
  'read',
  'read_image',
  'glob',
  'grep',
  'ls',
  'list_directory',
  'ask_user',
  'ask_user_question',
  'get_goal',
  'job_list',
  'job_output',
  'list_agents',
  'list_subagent_models',
  'schedule_list',
  'schedule_view',
  'web_search',
  'web_fetch',
  'run_code',
]);
const ignored = new Set(['.git', 'node_modules', '.venv', '__pycache__', '.next', '.cache']);
async function tree(root, privateDir) {
  const files = new Map(),
    stack = [''];
  let budget = 64 * 1024 * 1024,
    seen = 0,
    partial = false;
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      partial = true;
      continue;
    }
    for (const entry of entries) {
      if (seen && seen % 64 === 0) await new Promise((resolve) => setImmediate(resolve));
      if (++seen > 6000) return { files, partial: true };
      const name = path.join(dir, entry.name);
      if (
        ignored.has(entry.name) ||
        entry.name.startsWith('.dsh-edit-') ||
        inside(privateDir, path.join(root, name))
      )
        continue;
      if (entry.isDirectory()) {
        stack.push(name);
        continue;
      }
      if (!entry.isFile()) continue;
      let state = unknown;
      if (budget > 0) state = readState(root, name);
      if (state.kind === 'file') budget -= state.bytes.length;
      else partial = true;
      files.set(name, state);
    }
  }
  return { files, partial };
}
export function recordFiles(ctx, store) {
  const turns = new WeakMap(),
    pending = new WeakMap();
  const note = (t, message) => {
    try {
      store.warn(t, message);
    } catch (e) {
      ctx.logger?.warn?.('文件快照不可用：%s', e.message);
    }
  };
  ctx.on('session/event', (session, e) => {
    if (e.type === 'turn/start' && session.header.cwd && session.header.origin !== 'subagent') {
      try {
        turns.set(session, store.start(session.id, e.data.turn, session.header.cwd));
      } catch (error) {
        ctx.logger?.warn?.('无法记录本轮文件快照：%s', error.message);
      }
    }
    if (e.type === 'turn/end') turns.delete(session);
  });
  for (const kind of ['write', 'edit', 'delete']) {
    ctx.on(
      'fs/' + kind + '-intent',
      async (target, actor, next) => {
        const intent = await next();
        const t = turns.get(actor?.agent?.session);
        if (!t || !actor.token) return intent;
        try {
          const location = ctx.fs.processPath(target),
            name = path.relative(t.root, location);
          if (
            !inside(t.root, location) ||
            !name ||
            inside(store.directory, location) ||
            ctx.fs.processPathFromHostPath(location) !== location
          ) {
            note(t, '涉及工作区以外或非本机的路径，这些路径由你另行处理。');
            return intent;
          }
          // Patch preflight and commit may both announce intent for one path.
          let paths = pending.get(actor.token);
          if (!paths) {
            paths = new Map();
            pending.set(actor.token, paths);
          }
          const old = paths.get(name);
          if (old) store.forget(old.id);
          const before = readState(t.root, name);
          const id = store.record(t, name, before, unknown, 'direct');
          paths.set(name, { id, t, name, before });
        } catch (e) {
          note(t, '部分文件操作缺少完整快照。');
        }
        return intent;
      },
      { prepend: true },
    );
  }
  ctx.on('fs/observed', (target, observation, actor) => {
    const paths = pending.get(actor?.token);
    if (!paths) return;
    const t = turns.get(actor?.agent?.session);
    if (!t) return;
    const name = path.relative(t.root, ctx.fs.processPath(target));
    const item = paths.get(name);
    if (!item) return;
    try {
      const after = readState(t.root, name);
      // Read the matching version again before treating these bytes as DSH's output.
      // A manual save racing this check forces explicit review.
      const verify = ctx.fs
        .stat(target)
        .then((info) => {
          const matches =
            observation.kind === 'present'
              ? info?.version === observation.version && after.kind === 'file'
              : !info && after.kind === 'absent';
          if (matches) store.finish(item.id, after);
          else note(t, '有文件在工具写入时同时变化，缺少可靠的结束快照。');
        })
        .catch(() => note(t, '部分文件无法核对写入版本。'));
      paths.delete(name);
      (t.verifications ??= new Set()).add(verify);
      verify.finally(() => t.verifications.delete(verify));
    } catch {
      note(t, '部分文件操作缺少完整快照。');
    }
  });
  ctx.on('tools/execute', async (exec, next) => {
    const t = turns.get(exec.agent?.session);
    if (!t) return next();
    const broad =
      !direct.has(exec.name) &&
      !readOnly.has(exec.name) &&
      ctx.fs.processPathFromHostPath(t.root) === t.root;
    const before = broad ? await tree(t.root, store.directory) : null;
    try {
      return await next();
    } finally {
      if (t.verifications?.size) await Promise.allSettled([...t.verifications]);
      const paths = pending.get(exec.token);
      if (paths)
        for (const item of paths.values()) {
          if (equal(readState(t.root, item.name), item.before)) store.forget(item.id);
        }
      pending.delete(exec.token);
      if (before) {
        try {
          const after = await tree(t.root, store.directory);
          if (before.partial || after.partial)
            note(t, '命令涉及的部分文件超出了扫描范围，可能有未记录的改动。');
          for (const name of new Set([...before.files.keys(), ...after.files.keys()])) {
            const old = before.files.get(name) ?? (before.partial ? unknown : absent);
            const now = after.files.get(name) ?? (after.partial ? unknown : absent);
            if (old.kind === 'unknown' && now.kind === 'unknown') continue;
            store.record(t, name, old, now, 'observed');
          }
        } catch {
          note(t, '此次命令的文件变化未能完整记录。');
        }
      }
    }
  });
}
