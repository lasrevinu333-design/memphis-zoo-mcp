import { esc } from "./memphis-ai-utils.js";

export function mergeContextJson(threadContext = {}, patch = {}) {
  return {
    ...(threadContext?.context_json && typeof threadContext.context_json === "object" ? threadContext.context_json : {}),
    ...(patch && typeof patch === "object" ? patch : {}),
  };
}

const uuid = value => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value ?? '');

function ownedTurn({ threadId, userId, sourceMessageId } = {}) {
  if (![threadId, userId, sourceMessageId].every(uuid)) return null;
  return `select m.thread_id, m.sender_user_id, m.id, coalesce(m.sent_at,m.created_at) as sent_at,
    coalesce((select max(v.hidden_before) from public.msg_thread_visibility v
      where v.thread_id=m.thread_id and v.user_id=m.sender_user_id and v.device_identifier is null),'-infinity'::timestamptz) as hidden_before
    from public.msg_messages m
    join public.msg_threads t on t.id=m.thread_id and t.is_active and t.thread_type='bot'
    join public.msg_users u on u.id=m.sender_user_id and u.is_active
    join public.msg_thread_participants p on p.thread_id=t.id and p.user_id=u.id and p.left_at is null
    join public.msg_thread_participants bot on bot.thread_id=t.id and bot.user_id=public.msg_get_memphis_user_id() and bot.left_at is null
    where m.id='${esc(sourceMessageId)}'::uuid and m.thread_id='${esc(threadId)}'::uuid
      and m.sender_user_id='${esc(userId)}'::uuid and m.message_type='text' and not m.is_deleted
      and (select count(*) from public.msg_thread_participants x where x.thread_id=t.id and x.left_at is null)=2`;
}

export async function fetchThreadContext(runReadOnlySql, turn) {
  const original = ownedTurn(turn);
  if (!original) return {};
  const rows = await runReadOnlySql(`
    with origin as (${original})
    select to_jsonb(ctx) as data
    from origin o
    join public.msg_memphis_thread_context ctx on ctx.thread_id=o.thread_id
    join public.msg_messages prior on prior.id::text=ctx.context_json->>'source_message_id'
      and prior.thread_id=o.thread_id and prior.sender_user_id=o.sender_user_id and not prior.is_deleted
    where o.sent_at>o.hidden_before and coalesce(prior.sent_at,prior.created_at)>o.hidden_before
      and (coalesce(prior.sent_at,prior.created_at),prior.id)<(o.sent_at,o.id)
  `);
  return Array.isArray(rows) && rows.length === 1 && rows[0].data ? rows[0].data : {};
}

export async function fetchRecentThreadMessages(runReadOnlySql, turn, limit = 10) {
  const original = ownedTurn(turn);
  if (!original) return [];
  const safeLimit = Math.min(Math.max(Number.parseInt(String(limit), 10) || 10, 2), 20);
  const rows = await runReadOnlySql(`
    with origin as (${original}), eligible as (
      select prior.body as user_body, reply.body as reply_body,
        coalesce(prior.sent_at,prior.created_at) as sent_at,prior.id
      from origin o
      join public.msg_messages prior on prior.thread_id=o.thread_id
        and prior.sender_user_id=o.sender_user_id and prior.message_type='text' and not prior.is_deleted
      join public.msg_messages reply on reply.thread_id=o.thread_id and reply.sender_user_id=public.msg_get_memphis_user_id()
        and reply.message_type='bot_response' and not reply.is_deleted
        and reply.metadata_json->>'reply_to_message_id'=prior.id::text
        and reply.metadata_json->>'mode'='conversation_first' and reply.metadata_json->>'provider'='gemini'
      where o.sent_at>o.hidden_before and coalesce(prior.sent_at,prior.created_at)>o.hidden_before
        and (coalesce(prior.sent_at,prior.created_at),prior.id)<(o.sent_at,o.id)
        and (coalesce(reply.sent_at,reply.created_at),reply.id)<(o.sent_at,o.id)
      order by coalesce(prior.sent_at,prior.created_at) desc,prior.id desc
      limit ${Math.floor(safeLimit / 2)}
    )
    select user_body,reply_body from eligible order by sent_at,id
  `);
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(row => [
    { message_type: 'text', body: row.user_body },
    { message_type: 'bot_response', body: row.reply_body },
  ]);
}

export function formatRecentThreadMessages(messages = []) {
  const lines = messages
    .map((row) => {
      const speaker = row.message_type === "bot_response" ? "Memphis" : "User";
      const body = String(row.body || "").replace(/\s+/g, " ").trim();
      return body ? `${speaker}: ${body}` : "";
    })
    .filter(Boolean)
    .slice(-10);
  return lines.length ? `Recent thread context:\n${lines.join("\n")}` : "";
}

export async function saveThreadContext(runRpc, { threadId, userId, sourceMessageId } = {}, context = {}) {
  if (![threadId, userId, sourceMessageId].every(uuid)) return null;
  return runRpc('msg_set_memphis_thread_context_for_turn', {
    p_thread_id: threadId,
    p_user_id: userId,
    p_source_message_id: sourceMessageId,
    p_last_intent: context.last_intent ?? null,
    p_last_employee_name: context.last_employee_name ?? null,
    p_last_group_name: context.last_group_name ?? null,
    p_last_location_code: context.last_location_code ?? null,
    p_last_service_date: context.last_service_date ?? null,
    p_last_subject_type: context.last_subject_type ?? null,
    p_context_json: context.context_json ?? {},
  });
}
