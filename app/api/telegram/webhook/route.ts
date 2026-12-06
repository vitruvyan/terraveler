import { NextResponse } from "next/server";
import { sb, rpc, editorEmail } from "@/lib/deskAuth";
import { CARTA_VERSION } from "@/lib/carta";
import { resolveVerdict } from "@/lib/deskVerdict";
import { answerCallbackQuery, closeMessage, telegramConfigured, verifyWebhookSecret } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Answers the buttons on a source-proposal or escalated-submission notification.
 * A source proposal can be rejected here but never approved: an approval rules on
 * a whole host and is decided on the Desk (the "Decide on the desk" button is a
 * plain URL button that never reaches here; an old "src:approve" is refused).
 *
 * Callback data is "<domain>:<action>:<id>" — "src:approve:123" or
 * "sub:reject:47" — kept short because Telegram caps callback_data at 64
 * bytes. The domain lets one webhook answer both queues without guessing
 * which table an id belongs to.
 */

const RIGHTS_FALLBACK = "unknown";

async function editorPrincipalId(): Promise<number | null> {
  const rows = await sb("GET", `human_principals?email=eq.${encodeURIComponent(editorEmail())}&select=id`);
  return rows[0]?.id ?? null;
}

type Outcome = { toast: string; alert: boolean; outcome: string };

async function handleSourceCallback(action: "approve" | "reject", proposalId: number): Promise<Outcome> {
  // An approval applies its trust mode to the WHOLE host (on 2026-12-04 one narrowed all of .wikisource.org). That
  // decision is made on the Desk, where the scope warning is in front of the editor; there is no one-tap approve.
  // Messages sent before this change may still carry the old button, so it is answered, never acted on.
  if (action === "approve") {
    return {
      toast: "Approving a source rules on a whole host, so it is decided on the Desk, where the scope is shown. Use the Review button.",
      alert: true, outcome: "approval is a Desk decision",
    };
  }

  const rows = await sb("GET", `source_proposals?id=eq.${proposalId}&select=id,status`);
  const proposal = rows[0];
  if (!proposal) return { toast: "Proposta non trovata.", alert: true, outcome: "not found" };
  if (proposal.status !== "submitted") {
    return { toast: `Già risolta (${proposal.status}).`, alert: true, outcome: `Già risolta (${proposal.status}).` };
  }

  const editorId = await editorPrincipalId();
  if (!editorId) return { toast: "Nessun editor registrato in human_principals.", alert: true, outcome: "no editor principal" };

  // Refusing widens nothing, so it stays one tap.
  const result = await rpc("mcp_resolve_source_proposal", {
    p_proposal_id: proposalId,
    p_decision: "reject",
    p_trust_mode: null,
    p_rights_class: RIGHTS_FALLBACK,
    p_reason: "Rifiutato via Telegram.",
    p_decided_by_actor_type: "human",
    p_decided_by_actor_id: editorId,
    p_carta_version: CARTA_VERSION,
  });
  if (result?.error) return { toast: String(result.error).slice(0, 190), alert: true, outcome: `Errore: ${result.error}` };

  return { toast: "❌ Fonte rifiutata.", alert: false, outcome: "❌ Rifiutata via Telegram." };
}

async function handleSubmissionCallback(action: "approve" | "reject", submissionId: number): Promise<Outcome> {
  const rows = await sb("GET", `submissions?id=eq.${submissionId}&select=status`);
  if (!rows.length) return { toast: "Submission non trovata.", alert: true, outcome: "not found" };
  const from = String(rows[0].status);
  if (["approved", "rejected"].includes(from)) {
    return { toast: `Già decisa (${from}).`, alert: true, outcome: `Già decisa (${from}).` };
  }

  const result = await resolveVerdict(submissionId, action, {
    override: action === "approve"
      ? "Approvato via Telegram in risposta all'escalation del Curatore."
      : undefined,
    origin: "telegram",
  });
  if (!result.ok) return { toast: result.error.slice(0, 190), alert: true, outcome: `Errore: ${result.error}` };

  return action === "approve"
    ? { toast: "✅ Submission approvata.", alert: false, outcome: "✅ Approvata via Telegram." }
    : { toast: "❌ Submission rifiutata.", alert: false, outcome: "❌ Rifiutata via Telegram." };
}

export async function POST(req: Request) {
  if (!verifyWebhookSecret(req.headers.get("x-telegram-bot-api-secret-token"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!telegramConfigured()) {
    return NextResponse.json({ error: "TELEGRAM_TOKEN not configured" }, { status: 500 });
  }

  const update = await req.json().catch(() => null);
  const cq = update?.callback_query;
  // Telegram expects 200 for any update type it isn't told to retry — only
  // callback_query with the shape a button press produces is ours to act on.
  if (!cq?.id || !cq?.data || !cq?.message?.chat?.id || !cq?.message?.message_id) {
    return NextResponse.json({ ok: true });
  }

  const [domain, action, idStr] = String(cq.data).split(":");
  const id = Number(idStr);
  const chatId = cq.message.chat.id;
  const messageId = cq.message.message_id;
  const originalText = String(cq.message.text ?? "");

  // verifyWebhookSecret only proves the request came from Telegram, not that
  // it came from the configured editor chat — the secret is the same for
  // every chat the bot is in. Without this, anyone with access to that chat
  // (or the bot added elsewhere) could tap Approve/Reject and have it
  // attributed to the editor-in-capo. Ignored silently on Telegram's side
  // (same pattern as the malformed-update guard above), logged server-side
  // since this is exactly the kind of event that should leave a trace.
  const expectedChatId = (process.env.TELEGRAM_CHAT_ID ?? "").trim();
  if (expectedChatId && String(chatId) !== expectedChatId) {
    console.warn(`telegram webhook: callback from unauthorized chat ${chatId}, expected ${expectedChatId}`);
    return NextResponse.json({ ok: true });
  }

  let result: Outcome | null = null;
  let resolveError: string | null = null;
  if (!["approve", "reject"].includes(action) || !Number.isInteger(id)) {
    result = { toast: "Azione non riconosciuta.", alert: true, outcome: "unrecognized action" };
  } else {
    try {
      result =
        domain === "src" ? await handleSourceCallback(action as "approve" | "reject", id) :
        domain === "sub" ? await handleSubmissionCallback(action as "approve" | "reject", id) :
        { toast: "Tipo di proposta non riconosciuto.", alert: true, outcome: "unrecognized domain" };
    } catch (e: any) {
      resolveError = String(e?.message || e).slice(0, 150);
    }
  }

  // The governance decision (or its refusal) has already landed by this
  // point — everything past here is Telegram UI, best-effort. If it fails
  // (an expired callback query, a transient API blip), swallow it rather
  // than 500 the whole request: a 500 makes Telegram retry the same
  // update, and a retry after a *successful* resolution would just re-hit
  // the "already resolved" guard and fail acknowledgment a second time.
  try {
    if (resolveError) {
      await answerCallbackQuery(cq.id, `Errore: ${resolveError}`, true);
    } else if (result) {
      await answerCallbackQuery(cq.id, result.toast, result.alert);
      if (!result.alert) {
        await closeMessage(chatId, messageId, originalText, result.outcome);
      }
    }
  } catch (e: any) {
    console.error("telegram webhook: failed to acknowledge callback_query", e);
  }

  return NextResponse.json({ ok: true });
}
