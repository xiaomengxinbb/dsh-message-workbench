import { useState } from 'react';
import { Dialog } from './annotate.jsx';

function difference(left, right) {
  if (left === null && right === null) return '文件内容无法按文本显示。';
  const a = left === null ? [] : left.split('\n'),
    b = right === null ? [] : right.split('\n');
  let first = 0,
    tail = 0;
  while (first < a.length && first < b.length && a[first] === b[first]) first++;
  while (
    tail < a.length - first &&
    tail < b.length - first &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  if (first === a.length && first === b.length) return '文本内容相同。';
  const removed = a.slice(first, a.length - tail),
    inserted = b.slice(first, b.length - tail);
  const bounded = (lines, sign) => [
    ...lines.slice(0, 120).map((l) => sign + ' ' + l.slice(0, 1000)),
    ...(lines.length > 120 ? ['… 另有 ' + (lines.length - 120) + ' 行'] : []),
  ];
  return ['第 ' + (first + 1) + ' 行起', ...bounded(removed, '−'), ...bounded(inserted, '+')].join(
    '\n',
  );
}
const labels = {
  ready: '可回退',
  conflict: '与当前文件冲突',
  review: '命令执行期间发生变化，需确认归属',
  unavailable: '缺少完整快照，保留当前文件',
};
export function FileReview({ plan, load, send, close }) {
  const [mode, setMode] = useState(
      plan.token && plan.files.some((f) => f.status !== 'unavailable') ? 'undo' : 'keep',
    ),
    [choices, setChoices] = useState(new Map()),
    [details, setDetails] = useState(new Map()),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(null);
  function choose(name, value) {
    setChoices((prev) => new Map(prev).set(name, value));
  }
  async function inspect(name) {
    if (details.has(name)) return details.get(name);
    setLoading(name);
    setError('');
    try {
      const fresh = await load(name);
      if (fresh.token !== plan.token)
        throw new Error('文件已更新，请返回编辑器，再点发送以刷新预览。');
      const item = fresh.files.find((f) => f.name === name);
      if (!item) throw new Error('文件记录已变化。');
      setDetails((prev) => new Map(prev).set(name, item));
      return item;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setLoading(null);
    }
  }
  const ready =
    mode === 'keep' ||
    plan.files.every((f) => {
      const c = choices.get(f.name);
      return (
        f.status === 'ready' ||
        f.status === 'unavailable' ||
        (c &&
          (c.mode !== 'manual' ||
            (typeof c.text === 'string' &&
              !/^(<<<<<<<|\|\|\|\|\|\|\||=======|>>>>>>>)( |$)/m.test(c.text))))
      );
    });
  return (
    <Dialog label="确认文件回退" onCancel={close} className="mw-files">
      <header>
        <strong>重发前的文件改动</strong>
        <span>{plan.files.length} 个文件</span>
      </header>
      <fieldset>
        <legend>发送方式</legend>
        <label>
          <input
            type="radio"
            name="mw-file-mode"
            checked={mode === 'undo'}
            disabled={!plan.token || !plan.files.some((f) => f.status !== 'unavailable')}
            onChange={() => setMode('undo')}
          />{' '}
          回退文件并重发
        </label>
        <label>
          <input
            type="radio"
            name="mw-file-mode"
            checked={mode === 'keep'}
            onChange={() => setMode('keep')}
          />{' '}
          保留文件并重发
        </label>
      </fieldset>
      {plan.warnings.map((w) => (
        <p key={w}>{w}</p>
      ))}
      <ul>
        {plan.files.map((f) => {
          const detail = details.get(f.name),
            c = choices.get(f.name);
          return (
            <li key={f.name}>
              <strong>{f.name}</strong>
              <small>
                {f.action} ·{' '}
                {f.dirs?.length ? '需确认重建目录：' + f.dirs.join('、') : labels[f.status]}
              </small>
              {mode === 'undo' && f.status !== 'unavailable' && (
                <select
                  aria-label={f.name + ' 的处理方式'}
                  value={c?.mode ?? (f.status === 'ready' ? 'undo' : '')}
                  onChange={async (e) => {
                    const choice = e.target.value;
                    if (choice === 'manual') {
                      const d = await inspect(f.name);
                      if (d) choose(f.name, { mode: 'manual', text: d.draft ?? d.current ?? '' });
                    } else choose(f.name, { mode: choice });
                  }}
                >
                  {f.status !== 'ready' && (
                    <option value="" disabled>
                      请选择处理方式
                    </option>
                  )}
                  {f.status !== 'conflict' && <option value="undo">回退这项改动</option>}
                  <option value="keep">保留当前文件</option>
                  {f.status === 'conflict' && (
                    <option value="original">{'恢复整份文件到改动前（覆盖当前版本）'}</option>
                  )}
                  {f.canMerge && <option value="manual">手动合并文本</option>}
                </select>
              )}
              {f.status !== 'unavailable' && (
                <details
                  onToggle={(e) => {
                    if (e.currentTarget.open) void inspect(f.name);
                  }}
                >
                  <summary>查看差异</summary>
                  {detail ? (
                    <>
                      <p>首个快照与最后写入时的差异</p>
                      <pre>{difference(detail.before, detail.after)}</pre>
                      <p>工具写入后与当前版本的差异</p>
                      <pre>{difference(detail.after, detail.current)}</pre>
                    </>
                  ) : (
                    <small>读取中…</small>
                  )}
                </details>
              )}
              {mode === 'undo' && c?.mode === 'manual' && (
                <textarea
                  aria-label={f.name + ' 的合并结果'}
                  value={c.text}
                  onChange={(e) => choose(f.name, { mode: 'manual', text: e.target.value })}
                />
              )}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button onClick={close}>返回编辑</button>
        <button
          className="mw-primary"
          disabled={!ready || !!loading}
          onClick={() => send({ mode, token: plan.token, choices: Object.fromEntries(choices) })}
        >
          {mode === 'keep' ? '保留文件并发送' : '确认回退并发送'}
        </button>
      </footer>
    </Dialog>
  );
}
