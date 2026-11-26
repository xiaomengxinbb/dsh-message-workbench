import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { EditError } from './history.js';

const exec = promisify(execFile);
export const maxBytes = 2 * 1024 * 1024;
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const absent = { kind: 'absent' };
export const unknown = { kind: 'unknown' };
export const file = (bytes, mode = 0o644) => ({ kind: 'file', hash: digest(bytes), mode, bytes });
export const ref = ({ bytes, ...state }) => state;
export const equal = (a, b) =>
  a.kind !== 'unknown' && a.kind === b.kind && a.hash === b.hash && a.mode === b.mode;
export const inside = (root, child) => {
  const rel = path.relative(root, child);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
};
export function workspace(cwd) {
  const root = fs.realpathSync(cwd),
    st = fs.statSync(root, { bigint: true });
  return { root, identity: String(st.dev) + ':' + String(st.ino) };
}
function safePath(root, name) {
  const parts = name.split(path.sep);
  if (
    !name ||
    path.isAbsolute(name) ||
    parts.some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')
  )
    throw new EditError('文件路径不在可回退的工作区内。');
  let location = root;
  for (const part of parts) {
    location = path.join(location, part);
    const st = fs.lstatSync(location, { throwIfNoEntry: false });
    if (st?.isSymbolicLink()) throw new EditError('文件路径包含符号链接，已保留：' + name);
  }
  return location;
}
export function missingParents(root, name) {
  safePath(root, name);
  const result = [];
  let rel = '';
  for (const part of name.split(path.sep).slice(0, -1)) {
    rel = path.join(rel, part);
    const st = fs.lstatSync(path.join(root, rel), { throwIfNoEntry: false });
    if (!st) result.push(rel);
    else if (!st.isDirectory()) throw new EditError('父路径不是目录：' + rel);
  }
  return result;
}
export function createParents(root, names) {
  for (const name of names) {
    const loc = safePath(root, name),
      st = fs.lstatSync(loc, { throwIfNoEntry: false });
    if (!st) fs.mkdirSync(loc);
    else if (!st.isDirectory()) throw new EditError('目录已被替换：' + name);
  }
}
export function removeEmptyParents(root, names) {
  for (const name of [...names].reverse()) {
    try {
      fs.rmdirSync(safePath(root, name));
    } catch (e) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e;
    }
  }
}
export function readState(root, name) {
  try {
    const loc = safePath(root, name),
      st = fs.lstatSync(loc, { throwIfNoEntry: false });
    if (!st) return absent;
    if (!st.isFile() || st.nlink !== 1 || st.size > maxBytes || st.mode & 0o7000) return unknown;
    const fd = fs.openSync(
      loc,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
    try {
      const opened = fs.fstatSync(fd, { bigint: true });
      if (!opened.isFile() || opened.size > BigInt(maxBytes) || opened.nlink !== 1n) return unknown;
      const buf = Buffer.alloc(Number(opened.size));
      let at = 0;
      while (at < buf.length) {
        const count = fs.readSync(fd, buf, at, buf.length - at, at);
        if (!count) return unknown;
        at += count;
      }
      const done = fs.fstatSync(fd, { bigint: true });
      if (done.ctimeNs !== opened.ctimeNs) return unknown;
      return file(buf, Number(opened.mode) & 0o777);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return unknown;
  }
}
export function textOfState(state, load) {
  if (state.kind !== 'file') return null;
  const bytes = state.bytes ?? load(state.hash);
  if (bytes.includes(0)) return null;
  const text = bytes.toString('utf8');
  return Buffer.from(text).equals(bytes) ? text : null;
}
// Merge the inverse of each tool mutation separately; manual changes between two
// tool calls on the same file must survive just like changes made after the turn.
export async function inverse(current, after, before, load) {
  if (equal(current, before) || equal(after, before)) return { state: current };
  if (equal(current, after)) return { state: before };
  if ([current, after, before].some((s) => s.kind !== 'file')) return { conflict: true };
  const mode = current.mode === after.mode ? before.mode : current.mode;
  if (current.mode !== after.mode && before.mode !== after.mode && before.mode !== current.mode)
    return { conflict: true };
  if (current.hash === after.hash) return { state: { ...before, mode } };
  if (after.hash === before.hash || current.hash === before.hash)
    return { state: { ...current, mode } };
  const values = [current, after, before].map((s) => textOfState(s, load));
  if (values.some((t) => t === null)) return { conflict: true };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-edit-merge-'));
  try {
    const names = ['current', 'after', 'before'];
    for (let i = 0; i < 3; i++)
      fs.writeFileSync(path.join(tmp, names[i]), values[i], { mode: 0o600 });
    const { stdout } = await exec(
      'git',
      [
        'merge-file',
        '-p',
        '--diff3',
        '-L',
        '当前内容',
        '-L',
        'DSH 修改后',
        '-L',
        'DSH 修改前',
        ...names,
      ],
      { cwd: tmp, maxBuffer: 4 * maxBytes, timeout: 5000 },
    );
    const bytes = Buffer.from(stdout);
    return bytes.length <= maxBytes ? { state: file(bytes, mode) } : { conflict: true };
  } catch (e) {
    return {
      conflict: true,
      draft: typeof e.code === 'number' && e.code > 0 && e.code < 128 ? e.stdout : undefined,
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
// Pin the old entry by rename, verify the displaced bytes, and publish the
// replacement without clobbering a concurrent create. Never follow symlinks.
export function restoreScratch(root, name, key) {
  const loc = safePath(root, name),
    dir = path.join(path.dirname(loc), '.dsh-edit-' + key);
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!st) return;
  if (!st.isDirectory() || st.isSymbolicLink()) throw new EditError('文件回退临时目录已被替换。');
  const staged = path.join(dir, 'new'),
    saved = path.join(dir, 'original');
  // A crash after publishing can leave the new file and its staging link
  // pointing at the same inode. Drop the staging link before comparing bytes.
  if (fs.lstatSync(staged, { throwIfNoEntry: false })?.isFile()) fs.unlinkSync(staged);
  if (fs.lstatSync(saved, { throwIfNoEntry: false })) {
    if (!fs.lstatSync(loc, { throwIfNoEntry: false })) fs.linkSync(saved, loc);
    fs.unlinkSync(saved);
  }
  fs.rmdirSync(dir);
}
export function replaceChecked(root, name, old, next, load, key = randomUUID()) {
  const loc = safePath(root, name);
  if (!equal(readState(root, name), old)) throw new EditError('文件已变化，请重新预览：' + name);
  if (equal(old, next)) return;
  const dir = path.dirname(loc);
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory())
    throw new EditError('父目录已移动或删除，请先处理：' + name);
  const tmp = path.join(dir, '.dsh-edit-' + key),
    saved = path.join(tmp, 'original'),
    staged = path.join(tmp, 'new');
  fs.mkdirSync(tmp, { mode: 0o700 });
  let displaced = false;
  try {
    if (next.kind === 'file') {
      fs.writeFileSync(staged, next.bytes ?? load(next.hash), { mode: 0o600, flag: 'wx' });
      fs.chmodSync(staged, next.mode);
    }
    if (old.kind === 'file') {
      fs.renameSync(loc, saved);
      displaced = true;
      if (!equal(readState(tmp, 'original'), old))
        throw new EditError('文件在回退时被修改：' + name);
    }
    if (next.kind === 'file') fs.linkSync(staged, loc);
    displaced = false;
  } finally {
    if (displaced) {
      try {
        fs.linkSync(saved, loc);
      } catch {
        throw new EditError('文件同时被修改，原文件保存在 ' + saved);
      }
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
