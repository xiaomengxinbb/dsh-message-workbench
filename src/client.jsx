import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Annotation, Dialog } from './annotate.jsx';
import { FileReview } from './file-review.jsx';

const empty = { messages: [], hidden: [], markers: [], revision: -1 };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const modeKey = 'dsh-message-workbench.multiline';
const ime = (e) => e.isComposing || e.nativeEvent?.isComposing || e.keyCode === 229;
const consume = (e) => {
  e.preventDefault();
  e.stopPropagation();
};
const prefix = '13:input-message';
async function api(id, data, signal) {
  const response = await fetch('api/message-workbench.edit?session=' + encodeURIComponent(id), {
    method: data ? 'POST' : 'GET',
    signal,
    cache: 'no-store',
    ...(data
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }
      : {}),
  });
  const content = await response
    .json()
    .catch(() => ({ error: '插件服务未连接（HTTP ' + response.status + '）。' }));
  if (!response.ok) throw new Error(content.error);
  return content;
}
function Pencil() {
  return (
    <svg
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m14.5 5.5 4 4M4 20l4.5-1 12-12a2.8 2.8 0 0 0-4-4l-12 12L4 20Z" />
    </svg>
  );
}

function Inline({ edit, change, close, send, mode, waiting }) {
  const [expanded, setExpanded] = useState(false);
  const text = useRef(null);
  useLayoutEffect(() => {
    const el = text.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [expanded]);
  const form = (
    <div className="mw-edit" aria-label="编辑已发送的消息">
      <textarea
        ref={text}
        aria-label="编辑消息内容"
        value={edit.text}
        disabled={edit.sending}
        rows={expanded ? 15 : Math.min(8, Math.max(3, edit.text.split('\n').length + 1))}
        onChange={(e) =>
          change({ text: e.target.value, requestId: crypto.randomUUID(), error: '' })
        }
        onKeyDown={(e) => {
          if (ime(e)) return;
          if (e.key === 'Escape') {
            consume(e);
            if (!edit.sending) {
              if (expanded) setExpanded(false);
              else close();
            }
          } else if (
            e.key === 'Enter' &&
            !e.shiftKey &&
            !e.altKey &&
            (e.metaKey || e.ctrlKey || !mode)
          ) {
            consume(e);
            if (!waiting) send();
          }
        }}
      />
      {edit.item.attachments.length > 0 && (
        <small>{edit.item.attachments.map((a) => a.name).join(' · ')}（随消息保留）</small>
      )}
      {edit.later > 0 && <small>发送后将替换这条消息和后面的 {edit.later} 轮对话。</small>}
      {edit.error && <small role="alert">{edit.error}</small>}
      <footer>
        <button
          className="mw-expand"
          onClick={() => setExpanded(!expanded)}
          disabled={edit.sending}
        >
          {expanded ? '收起' : '展开'}
        </button>
        <button onClick={close} disabled={edit.sending}>
          取消
        </button>
        <button
          className="mw-primary"
          onClick={() => send()}
          disabled={waiting || edit.sending || (!edit.text.trim() && !edit.item.attachments.length)}
        >
          {waiting ? '停止中…' : edit.sending ? '发送中…' : '发送'}
        </button>
      </footer>
    </div>
  );
  return expanded ? (
    <Dialog
      label="展开编辑消息"
      onCancel={() => {
        if (!edit.sending) setExpanded(false);
      }}
    >
      {form}
    </Dialog>
  ) : (
    form
  );
}

function SessionTools({ id, service, useSession, useInput, inputActions }) {
  const input = useInput((s) => s),
    running = useSession((s) => s.running),
    child = useSession((s) => s.subagent);
  const anchor = useRef(null),
    current = useRef({}),
    alive = useRef(false),
    epoch = useRef(0),
    pendingSubmit = useRef(false);
  const [state, setState] = useState(empty),
    [edit, setEdit] = useState(null),
    [mounts, setMounts] = useState([]);
  const [large, setLarge] = useState(false),
    [menu, setMenu] = useState(false),
    [image, setImage] = useState(null),
    [notice, setNotice] = useState('');
  const [mode, setMode] = useState(() => localStorage.getItem(modeKey) !== 'off');
  current.current = { input, state, running, edit, mode, large };
  const root = () => anchor.current?.closest('[data-conversation-content]');
  const card = () => anchor.current?.closest('[data-composer-card]');
  const refresh = useCallback(async () => {
    const token = ++epoch.current;
    const result = await api(id);
    if (alive.current && epoch.current === token) setState(result);
    return result;
  }, [id]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      epoch.current++;
    };
  }, []);
  useEffect(() => {
    if (child) return;
    let live = true;
    refresh()
      .then((result) => {
        if (!live || running) return;
        setEdit((old) =>
          old?.stopping ? { ...old, revision: result.revision, stopping: false } : old,
        );
      })
      .catch((e) => {
        if (live) setNotice(e.message);
      });
    return () => {
      live = false;
    };
  }, [refresh, running, child]);
  // The host virtualizes chat rows. Only create mounts for actual user rows.
  useLayoutEffect(() => {
    const host = root();
    if (!host || child) return;
    const seats = new Map();
    let frame = 0;
    function scan() {
      frame = 0;
      let changed = false;
      for (const [row, mount] of seats)
        if (!host.contains(row)) {
          seats.delete(row);
          mount.remove();
          changed = true;
        }
      for (const row of host.querySelectorAll('[data-chat-flow-kind="user"][data-chat-node-key]')) {
        if (seats.has(row)) continue;
        const key = row.dataset.chatNodeKey;
        if (!key.startsWith(prefix)) continue;
        const mount = document.createElement('div');
        mount.className = 'mw-mount';
        row.append(mount);
        seats.set(row, mount);
        changed = true;
      }
      if (changed) {
        const mounted = [...seats].map(([row, seat]) => ({
          row,
          seat,
          id: row.dataset.chatNodeKey.slice(prefix.length),
        }));
        setMounts(mounted);
        if (mounted.some((m) => !current.current.state.messages.some((item) => item.id === m.id)))
          refresh().catch(() => {});
      }
    }
    scan();
    const observer = new MutationObserver((records) => {
      if (
        !frame &&
        records.some((r) =>
          [...r.addedNodes, ...r.removedNodes].some(
            (n) =>
              n.nodeType === 1 &&
              (n.matches?.('[data-chat-node-key]') || n.querySelector?.('[data-chat-node-key]')),
          ),
        )
      )
        frame = requestAnimationFrame(scan);
    });
    observer.observe(host, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      for (const seat of seats.values()) seat.remove();
    };
  }, [id, child, refresh]);
  useEffect(() => {
    const el = card();
    if (!el || !large) return;
    el.setAttribute('popover', 'manual');
    try {
      el.showPopover();
    } catch {
      /* Fixed layout remains available. */
    }
    el.classList.add('mw-large');
    el.querySelector('[data-composer-input]')?.focus();
    const close = (e) => {
      if (e.key === 'Escape' && !ime(e) && !document.querySelector('dialog[open]')) {
        consume(e);
        setLarge(false);
      }
    };
    el.addEventListener('keydown', close, true);
    return () => {
      el.removeEventListener('keydown', close, true);
      el.classList.remove('mw-large');
      if (el.matches(':popover-open')) el.hidePopover();
      el.removeAttribute('popover');
      el.querySelector('[data-composer-input]')?.focus();
    };
  }, [large]);
  useEffect(() => {
    const el = card();
    if (!el) return;
    let composedAt = -Infinity;
    const ended = () => {
      composedAt = performance.now();
    };
    const onKey = (e) => {
      const { input, state, mode } = current.current;
      if (
        !e.target.closest?.('[data-composer-input]') ||
        ime(e) ||
        performance.now() - composedAt < 30 ||
        input.phase !== 'plain' ||
        el.querySelector('[aria-expanded="true"], [role="listbox"]') ||
        e.target.closest('[data-composer-composing]')
      )
        return;
      if (
        e.key === 'ArrowUp' &&
        !(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) &&
        !input.draft &&
        !input.attachmentIds.length &&
        !input.occurrences?.length
      ) {
        const last = state.messages.at(-1);
        if (last?.text) {
          consume(e);
          inputActions.setDraft(last.text);
          inputActions.persistDraft();
        }
      }
      if (e.key !== 'Enter' || e.altKey || e.shiftKey || !mode) return;
      if (e.metaKey || e.ctrlKey) {
        consume(e);
        if (input.draft.trim() || input.attachmentIds.length) inputActions.submit();
      } else {
        consume(e);
        const handled = !e.target.dispatchEvent(
          new InputEvent('beforeinput', {
            inputType: 'insertLineBreak',
            bubbles: true,
            cancelable: true,
          }),
        );
        if (!handled) document.execCommand('insertLineBreak');
      }
    };
    el.addEventListener('keydown', onKey, true);
    el.addEventListener('compositionend', ended, true);
    return () => {
      el.removeEventListener('keydown', onKey, true);
      el.removeEventListener('compositionend', ended, true);
    };
  }, [inputActions]);
  async function open(item) {
    try {
      setNotice('');
      const stopping = current.current.running === true;
      if (stopping) {
        // Use the native cancellation button, including its ownership/permission checks.
        const stop = [...card().querySelectorAll('button[aria-label]')].find(
          (b) => !b.disabled && /停止|中断|stop|interrupt/i.test(b.getAttribute('aria-label')),
        );
        if (!stop) throw new Error('请先用 DSH 的停止按钮结束当前回复。');
        stop.click();
      }
      const fresh = await refresh();
      if (!alive.current) return;
      const target = fresh.messages.find((m) => m.id === item.id);
      if (!target?.editable) throw new Error('当前消息已经过期或被压缩。');
      setEdit({
        item: target,
        text: target.text,
        requestId: crypto.randomUUID(),
        revision: fresh.revision,
        later: fresh.messages.filter((m) => m.turn > target.turn).length,
        stopping: stopping && current.current.running === true,
      });
    } catch (e) {
      if (alive.current) setNotice(e.message);
    }
  }
  const change = (patch) => setEdit((value) => value && { ...value, ...patch });
  const preview = (item, detail) =>
    api(id, {
      action: 'preview',
      target: item.item.id,
      text: item.text,
      revision: item.revision,
      requestId: item.requestId,
      detail,
    });
  async function send(selection) {
    const item = current.current.edit;
    if (!item || pendingSubmit.current || current.current.running || item.stopping) return;
    pendingSubmit.current = true;
    change({ sending: true, error: '' });
    try {
      let receipt;
      if (!selection) {
        const plan = await preview(item);
        if (!alive.current) return;
        if (plan.submitted) receipt = { id: plan.submitted };
        else if (plan.files.length || plan.warnings.length) {
          change({ plan, sending: false });
          return;
        }
        selection = { mode: 'undo', token: plan.token, choices: {} };
      }
      change({ plan: null });
      receipt ??= await api(id, {
        files: selection,
        target: item.item.id,
        text: item.text,
        revision: item.revision,
        requestId: item.requestId,
      });
      for (let i = 0; i < 45 && alive.current; i++) {
        const result = await refresh();
        if (result.messages.some((m) => m.id === receipt.id && !m.pendingOnly)) {
          setEdit(null);
          return;
        }
        if (
          i >= 4 &&
          result.running === false &&
          result.messages.some((m) => m.id === item.item.id)
        ) {
          change({ revision: result.revision, requestId: crypto.randomUUID() });
          throw new Error(
            result.fileFailure?.request === item.requestId
              ? result.fileFailure.error
              : '这一轮在模型接收前结束了，可以重新发送。',
          );
        }
        await wait(200);
      }
      throw new Error('DSH 尚未确认新消息，请检查会话和模型状态。');
    } catch (e) {
      if (alive.current) change({ error: e.message, sending: false });
    } finally {
      pendingSubmit.current = false;
    }
  }
  async function replaceImage(old, file) {
    const [next] = service.createDrafts(id, [file], true);
    try {
      // Keep the original attached until the host has durably accepted the PNG.
      for (let i = 0; i < 300; i++) {
        const upload = service.fileUploads.getSnapshot()[next.id];
        if (!alive.current || !upload) throw new Error('已离开这个会话。');
        if (upload.status === 'error') throw new Error(upload.message || '上传失败。');
        if (upload.status === 'ready') break;
        if (i === 299) throw new Error('批注图上传超时。');
        await wait(200);
      }
      const latest = current.current.input;
      if (
        latest.phase !== 'plain' ||
        !latest.attachmentIds.includes(old.id) ||
        !inputActions.addAttachments([next.id])
      )
        throw new Error('草稿已更新，请重新选择图片。');
      const tail = latest.attachmentIds.slice(latest.attachmentIds.indexOf(old.id) + 1);
      inputActions.removeAttachment(old.id);
      for (const id of tail) inputActions.removeAttachment(id);
      inputActions.addAttachments(tail);
      service.releaseDraftAttachment(old.id);
    } catch (e) {
      service.releaseDraftAttachment(next.id);
      throw e;
    }
  }
  if (child) return null;
  const images = service
    .resolveDraftAttachments(input.attachmentIds)
    .filter((a) => a.kind === 'image');
  const byId = new Map(state.messages.map((m) => [m.id, m]));
  const editing = edit && mounts.find((m) => m.id === edit.item.id);
  const scope = '[data-conversation-session="' + CSS.escape(id) + '"] ';
  const markerRules = (state.markers ?? [])
    .map(
      (id) =>
        scope +
        '[data-chat-node-key="17:developer-message' +
        CSS.escape(id) +
        '"]{display:none!important}',
    )
    .join('\n');
  // Ranges can span thousands of turns. Use data attributes on just the mounted rows.
  const editor = edit && (
    <Inline
      edit={edit}
      change={change}
      close={() => setEdit(null)}
      send={send}
      mode={mode}
      waiting={edit.stopping}
    />
  );
  return (
    <span ref={anchor} className="mw-tools">
      <HiddenTurns root={root()} ranges={state.hidden} />
      {edit?.plan && (
        <FileReview
          plan={edit.plan}
          load={(name) => preview(edit, name)}
          close={() => change({ plan: null })}
          send={send}
        />
      )}
      {markerRules && <style>{markerRules}</style>}
      {editing && (
        <style>
          {scope +
            '[data-chat-node-key="' +
            CSS.escape(editing.row.dataset.chatNodeKey) +
            '"] [data-message-bubble]{display:none}'}
        </style>
      )}
      {mounts.map((m) => {
        const item = byId.get(m.id);
        if (!item?.editable) return null;
        return createPortal(
          edit?.item.id === m.id ? (
            editor
          ) : (
            <button
              type="button"
              className="mw-pencil"
              title={running ? '停止并编辑' : '编辑并重发'}
              aria-label={running ? '停止并编辑' : '编辑并重发'}
              onClick={() => open(item)}
            >
              <Pencil />
            </button>
          ),
          m.seat,
          m.id,
        );
      })}
      {edit && !editing && (
        <Dialog
          label="编辑消息"
          onCancel={() => {
            if (!edit.sending) setEdit(null);
          }}
        >
          {editor}
        </Dialog>
      )}
      {state.messages.at(-1)?.pendingOnly && !running && (
        <button onClick={() => open(state.messages.at(-1))}>编辑刚停止的消息</button>
      )}
      <button
        type="button"
        className="mw-tool"
        aria-label={large ? '收起输入框' : '展开输入框'}
        title={large ? '收起输入框' : '展开输入框'}
        onClick={() => setLarge(!large)}
      >
        {large ? '↙' : '⤢'}
      </button>
      <button
        type="button"
        className="mw-tool"
        aria-label="消息编辑选项"
        title="消息编辑选项"
        onClick={() => setMenu(true)}
      >
        ···
      </button>
      {menu && (
        <Dialog label="消息编辑选项" className="mw-settings" onCancel={() => setMenu(false)}>
          <header>
            <strong>消息编辑</strong>
          </header>
          <label>
            <input
              type="checkbox"
              checked={mode}
              onChange={(e) => {
                setMode(e.target.checked);
                localStorage.setItem(modeKey, e.target.checked ? 'on' : 'off');
              }}
            />{' '}
            Enter 换行，⌘ / Ctrl + Enter 发送
          </label>
          <p>输入框为空时，按 ↑ 找回上一条消息的文字。</p>
          {images.map((a) => (
            <button
              key={a.id}
              onClick={() => {
                setMenu(false);
                setImage(a);
              }}
            >
              批注 {a.file.name}
            </button>
          ))}
          <footer>
            <button onClick={() => setMenu(false)}>完成</button>
          </footer>
        </Dialog>
      )}
      {images.length > 0 && (
        <button
          type="button"
          className="mw-tool"
          aria-label="批注图片"
          title="批注图片"
          onClick={() => (images.length === 1 ? setImage(images[0]) : setMenu(true))}
        >
          标注
        </button>
      )}
      {image && (
        <Annotation attachment={image} onApply={replaceImage} onClose={() => setImage(null)} />
      )}
      {notice && (
        <span className="mw-notice" role="status">
          {notice}{' '}
          <button aria-label="关闭提示" onClick={() => setNotice('')}>
            ×
          </button>
        </span>
      )}
    </span>
  );
}

function HiddenTurns({ root, ranges }) {
  useLayoutEffect(() => {
    if (!root || !ranges.length) return;
    const update = (el) => {
      if (el.matches('[data-chat-turn]')) {
        const turn = Number(el.dataset.chatTurn);
        el.toggleAttribute(
          'data-mw-hidden',
          ranges.some(([a, b]) => turn >= a && turn <= b),
        );
      }
    };
    const scan = (el) => {
      if (el.nodeType === 1) {
        update(el);
        el.querySelectorAll('[data-chat-turn]').forEach(update);
      }
    };
    scan(root);
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'attributes') update(r.target);
        else r.addedNodes.forEach(scan);
      }
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-chat-turn'],
    });
    return () => {
      observer.disconnect();
      root
        .querySelectorAll('[data-mw-hidden]')
        .forEach((el) => el.removeAttribute('data-mw-hidden'));
    };
  }, [root, ranges]);
  return null;
}

export const inject = ['slots', 'conversation'];
export function apply(ctx) {
  const style = document.createElement('style');
  style.textContent = PLUGIN_STYLES;
  document.head.append(style);
  ctx.on('dispose', () => style.remove());
  ctx.slots.inject('conversation.input.left', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.left',
        id: 'message-workbench',
        order: 90,
        inject: (id) => ({ id, service: ctx.conversation }),
      },
      (props) => <SessionTools key={props.id} {...props} />,
    ),
  );
}
