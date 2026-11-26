import { randomUUID } from 'node:crypto';

export class EditError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

export const editKey = 'messageWorkbenchEdit';
export const textOf = (message) =>
  message.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n');

function editable(message) {
  return message.content.every((b) => ['text', 'file', 'image'].includes(b.type));
}

// A claim can be durable before the first model token or even before user/message.
export function history(events, surface) {
  const rows = new Map(),
    receipts = new Map(),
    hidden = [],
    queue = [];
  let turn = 0,
    step = 0,
    revision = -1,
    firstHuman = null;
  const markers = [];
  let openTurn = false;
  const nodes = surface ? null : [];
  const human = (message) => message?.source?.kind === 'user';
  for (const e of events) {
    if (nodes && e.surfaceOp) {
      if (e.surfaceOp === 'append') nodes.push(e.seq);
      else {
        const a = nodes.indexOf(e.surfaceOp.startSeq),
          z = nodes.indexOf(e.surfaceOp.endSeq);
        if (a >= 0 && z >= a) nodes.splice(a, z - a + 1, e.seq);
      }
    }
    if (e.type === 'turn/start') {
      openTurn = true;
      turn = e.data.turn;
      step = 0;
      firstHuman = null;
      revision = e.seq;
    }
    if (e.type === 'turn/end') openTurn = false;
    if (e.type === 'step/start') step = e.data.step;
    if (e.type === 'turn/end' || e.surfaceOp) revision = e.seq;
    if (e.type === 'agent/inbox/spliced' && e.data.target === 'next-turn') {
      const { start, removedCount = 0, inserted, outcome } = e.data;
      const removed = queue.splice(start, removedCount, ...inserted);
      for (const m of inserted) if (m.source?.[editKey]) receipts.set(m.source.rpcId, m);
      if (openTurn && !step && (!outcome || removed.length === 1))
        for (const m of removed) {
          if (human(m) && !m.source[editKey])
            rows.set(m.id, { message: m, turn, seq: null, claim: e.seq });
        }
    }
    if (e.type === 'developer/message' && e.data.message.source.kind === 'message-workbench')
      markers.push(e.data.message.id);
    if (e.type !== 'user/message' || !human(e.data)) continue;
    const m = e.data,
      edit = m.source[editKey];
    if (edit) {
      hidden.push([edit.from, edit.to]);
      receipts.set(m.source.rpcId, m);
    }
    // Steering later within a turn needs its own finer-grained history editing.
    if (step <= 1 && (rows.has(m.id) || firstHuman === null)) {
      firstHuman = m.id;
      rows.set(m.id, { message: m, turn, seq: e.seq });
    }
  }
  const active = surface ?? nodes;
  const activeSet = new Set(active);
  const visible = [...rows.values()].filter(
    (r) => !hidden.some(([a, b]) => r.turn >= a && r.turn <= b),
  );
  const messages = visible.map(({ message, turn, seq }) => ({
    id: message.id,
    turn,
    text: textOf(message),
    pendingOnly: seq === null,
    editable: editable(message) && (seq === null || activeSet.has(seq)),
    attachments: message.content
      .filter((b) => b.type === 'file' || b.type === 'image')
      .map((b) => ({
        type: b.type,
        name: b.attachment?.name ?? b.name ?? (b.type === 'image' ? '图片' : '文件'),
      })),
  }));
  return { rows, receipts, messages, hidden, markers, revision, turn, active };
}

export function prepareEdit(state, data) {
  const duplicate = state.receipts.get(data.requestId);
  if (duplicate) {
    if (duplicate.source[editKey].id !== data.target || textOf(duplicate) !== data.text)
      throw new EditError('这次发送的内容已变化，请重新打开编辑器。');
    return { duplicate: true, id: duplicate.id };
  }
  if (!Number.isSafeInteger(data.revision) || data.revision !== state.revision)
    throw new EditError('聊天记录已经更新，请重新打开这条消息再编辑。');
  const target = state.messages.find((m) => m.id === data.target);
  if (!target?.editable) throw new EditError('此消息已被替换、压缩，或包含仅 DSH 能编辑的内容。');
  const original = state.rows.get(data.target);
  if (!data.text.trim() && !target.attachments.length) throw new EditError('请输入消息内容。', 400);
  const content = [];
  let written = false;
  for (const block of original.message.content) {
    if (block.type !== 'text') content.push(block);
    else if (!written) {
      if (data.text) content.push({ type: 'text', text: data.text });
      written = true;
    }
  }
  if (!written && data.text) content.unshift({ type: 'text', text: data.text });
  const edit = {
    id: data.target,
    seq: original.seq,
    claim: original.claim ?? null,
    from: target.turn,
    to: state.turn,
  };
  return {
    message: {
      id: randomUUID(),
      role: 'user',
      source: { kind: 'user', rpcId: data.requestId, [editKey]: edit },
      content,
    },
  };
}

export function cutFor(session, edit) {
  const nodes = session.surface.nodes;
  if (edit.seq === null) {
    // No original admitted message. Preserve the anchored system prompt.
    return nodes.slice(1).filter((seq) => seq >= edit.claim);
  }
  const at = nodes.indexOf(edit.seq);
  if (at < 0) throw new EditError('原消息已被上下文压缩，请重新打开会话。');
  return nodes.slice(at);
}

export function commitEdit(session, message, turn, step) {
  const edit = message.source[editKey],
    cut = cutFor(session, edit);
  const batch = [];
  if (cut.length) {
    batch.push([
      'developer/message',
      {
        turn,
        step,
        message: {
          id: randomUUID(),
          role: 'developer',
          source: { kind: 'message-workbench', requestId: message.source.rpcId },
          content: [],
        },
      },
      {
        surfaceOp: { op: 'replace', startSeq: cut[0], endSeq: cut.at(-1) },
        sourceEventSeqs: [...cut].sort((a, b) => a - b),
      },
    ]);
  }
  batch.push(['user/message', message, { surfaceOp: 'append' }]);
  session.append(batch);
}
