import { randomUUID } from 'node:crypto';
import { Checkpoints } from './checkpoints.js';
import { recordFiles } from './record-files.js';
import { history, prepareEdit, cutFor, commitEdit, EditError, editKey } from './history.js';

export const inject = [
  'connection',
  'sessions',
  'sessionQuery',
  'sessionController',
  'agents',
  'llm',
  'fs',
];
const path = '/api/message-workbench.edit';
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export function apply(ctx) {
  const admitted = new WeakMap(),
    failures = new WeakMap();
  const store = new Checkpoints();
  recordFiles(ctx, store);
  ctx.on('ready', async () => {
    // Only the owning host, under the native session writer reservation, may
    // repair an interruption. Another running host will refuse resolveAgent.
    for (const { session } of store.rows(
      "SELECT DISTINCT session FROM jobs WHERE phase='applying'",
    )) {
      try {
        const { agent } = await ctx.sessionController.resolveAgent(session);
        if (agent?.status === 'idle')
          await agent.runMaintenance(async () =>
            store.recover(session, agent.session.snapshotEvents()),
          );
      } catch (e) {
        ctx.logger?.warn?.('中断的文件回退等待会话恢复：%s', e.message);
      }
    }
  });
  ctx.on('dispose', () => store.close());
  ctx.on('agent/pre-step', async ({ agent, messages, turn, step, signal }, next) => {
    if (step === 1) store.recover(agent.session.id, agent.session.snapshotEvents());
    const decision = await next();
    const requested = messages.find((m) => m.source?.[editKey]);
    if (!requested || decision.kind !== 'enter') return decision;
    const message = decision.messages.find((m) => m.id === requested.id);
    if (!message) return decision;
    signal.throwIfAborted();
    if (!cutFor(agent.session, message.source[editKey]).length && !message.source[editKey].files)
      return decision;
    admitted.set(agent, { message, turn, step });
    // The loop always refreshes runtime-context itself before appending input.
    // Keep the step open while the request hook commits the actual prompt exactly once.
    const rest = decision.messages.filter((m) => m.id !== message.id);
    if (!rest.length)
      rest.push({
        role: 'user',
        id: randomUUID(),
        source: { kind: 'runtime-context' },
        content: [],
      });
    return { ...decision, messages: rest, startsRequestSeries: true };
  });
  ctx.on(
    'agent/request',
    async ({ agent, turn, step, signal }, next) => {
      const config = await next();
      const pending = admitted.get(agent);
      if (pending?.turn === turn && pending.step === step) {
        signal.throwIfAborted();
        const session = agent.session,
          request = pending.message.source.rpcId;
        const hasFiles = pending.message.source[editKey].files;
        const job = hasFiles ? store.job(session.id, request) : null;
        let written = false,
          committed = false;
        try {
          if (hasFiles && !job) throw new EditError('文件回退记录已失效，请重新预览。');
          if (job) {
            store.begin(job);
            written = true;
          }
          commitEdit(session, pending.message, turn, step);
          committed = true;
          admitted.delete(agent);
          await ctx.sessions.flush(session);
          if (job) store.complete(job);
        } catch (e) {
          failures.set(session, {
            request,
            error: e instanceof EditError ? e.message : '文件和消息未能一起提交，请核对后再试。',
          });
          if (written && !committed) store.compensate(job);
          throw e;
        }
      }
      return config;
    },
    true,
  );
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle') admitted.delete(agent);
  });

  ctx.connection.fetch.register({
    path,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const url = new URL(request.url);
        const sessionId = url.searchParams.get('session');
        if (!sessionId || !/^[\w-]{1,128}$/.test(sessionId))
          throw new EditError('会话编号无效。', 400);
        if (request.method === 'GET') {
          const live = ctx.sessions.get(sessionId);
          const snap = live
            ? { events: live.snapshotEvents(), session: live.header }
            : await ctx.sessionQuery.readSession(sessionId);
          if (snap.session.origin === 'subagent') throw new EditError('请在主会话中编辑。', 400);
          const { messages, hidden, markers, revision } = history(snap.events, live?.surface.nodes);
          return json({
            messages,
            hidden,
            markers,
            revision,
            running: ctx.agents.get(sessionId)?.status === 'running',
            fileFailure: live && failures.get(live),
          });
        }
        if (!request.headers.get('content-type')?.startsWith('application/json'))
          throw new EditError('需要 JSON 请求。', 415);
        const raw = await request.text();
        if (raw.length > 16 * 1024 * 1024) throw new EditError('消息太长。', 413);
        let data;
        try {
          data = JSON.parse(raw);
        } catch {
          throw new EditError('请求格式错误。', 400);
        }
        if (
          !data ||
          !uuid.test(data.requestId) ||
          typeof data.target !== 'string' ||
          typeof data.text !== 'string'
        )
          throw new EditError('消息参数无效。', 400);
        const found = await ctx.sessionController.resolveAgent(sessionId);
        if (!found.agent) throw new EditError('无法编辑该会话。', 404);
        const agent = found.agent;
        const state = () => history(agent.session.snapshotEvents(), agent.session.surface.nodes);
        const observed = state();
        if (observed.receipts.has(data.requestId)) {
          const receipt = prepareEdit(observed, data);
          return json(data.action === 'preview' ? { submitted: receipt.id } : { id: receipt.id });
        }
        if (data.action === 'preview') {
          if (agent.status !== 'idle') throw new EditError('请等待当前回复停止，再预览文件。');
          prepareEdit(observed, data);
          if (observed.revision !== data.revision)
            throw new EditError('聊天记录已经更新，请重新打开编辑器。');
          return await agent.runMaintenance(async () => {
            const snapshot = state(),
              item = snapshot.messages.find((m) => m.id === data.target);
            if (!item?.editable || data.revision !== snapshot.revision)
              throw new EditError('聊天记录已经更新。');
            try {
              const plan = await store.preview(
                sessionId,
                agent.session.header.cwd,
                item.turn,
                snapshot.turn,
                snapshot.revision,
              );
              return json(store.publicPreview(plan, data.detail));
            } catch (e) {
              return json({
                token: null,
                files: [],
                warnings: [e instanceof EditError ? e.message : '这个工作区的文件快照暂不可用。'],
              });
            }
          });
        }
        if (agent.status !== 'idle') throw new EditError('请先停止当前回复，再发送修改。');
        return await agent.runMaintenance(async (signal) => {
          store.recover(sessionId, agent.session.snapshotEvents());
          const snapshot = state();
          const edit = prepareEdit(snapshot, data);
          if (edit.duplicate) return json({ id: edit.id });
          if (edit.message.content.some((b) => b.type === 'image')) {
            const route = agent.model.current();
            if (route) {
              const model = await ctx.llm.resolveModelInfo(route.provider, route.model);
              if (model.inputModalities && !model.inputModalities.includes('image'))
                throw new EditError('当前模型不支持图片，请先切换到可读取图片的模型。', 400);
            }
          }
          if (agent.inbox.hasPending) throw new EditError('队列中还有消息，请先处理后再编辑。');
          signal.throwIfAborted();
          if (data.files?.mode === 'undo') {
            const meta = edit.message.source[editKey];
            const plan = await store.preview(
              sessionId,
              agent.session.header.cwd,
              meta.from,
              meta.to,
              snapshot.revision,
            );
            if (data.files.token !== plan.token)
              throw new EditError('文件已变化，请重新预览后发送。');
            if (store.stage(plan, data.requestId, data.files.choices)) meta.files = true;
          } else if (data.files?.mode !== 'keep') {
            throw new EditError('请先预览文件，再选择发送方式。');
          }
          if (agent.inbox.hasPending) throw new EditError('队列中还有消息，请先处理后再编辑。');
          signal.throwIfAborted();
          agent.followup(edit.message);
          await ctx.sessions.flush(agent.session);
          return json({ id: edit.message.id }, 202);
        });
      } catch (e) {
        if (!(e instanceof EditError)) ctx.logger?.warn?.('message-workbench: %s', e.message);
        return json(
          { error: e instanceof EditError ? e.message : 'DSH 暂时无法读取或更新这个会话。' },
          e.status ?? 503,
        );
      }
    },
  });
}
