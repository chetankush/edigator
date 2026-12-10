// Payment webhook: the provider tells us when a customer pays, renews or stops, and we move their plan.
// Written for Lemon Squeezy (merchant of record, handles tax): header X-Signature = hex HMAC-SHA256 of the raw body
// with the signing secret, payload { meta: { event_name, custom_data: { user_id } }, data: { id, attributes } }.
// The checkout link carries the user id (checkout[custom][user_id]=…), set by the app's Upgrade button.
// TODO(seller): create the store and product, set its webhook to https://<host>/api/billing/webhook with the events
// below, and put the signing secret in EDIGATOR_WEBHOOK_SECRET. Another provider needs its own verify + mapping here.
import { createHmac, timingSafeEqual } from "node:crypto";
import * as accounts from "./accounts.ts";

const UPGRADE = new Set(["order_created", "subscription_created", "subscription_resumed", "subscription_unpaused"]);
const DOWNGRADE = new Set(["subscription_expired", "order_refunded"]); // a cancelled subscription runs to the end of its period, then expires
const PLAN: accounts.PlanId = "pro";

export function verifySignature(raw: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const want = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(want, Buffer.from(signature, "hex"));
}

export function handleWebhook(raw: unknown, signature: string | undefined, secret = process.env.EDIGATOR_WEBHOOK_SECRET ?? ""): { status: number; body: object } {
  if (!secret) return { status: 503, body: { error: "billing is not configured" } };
  if (!Buffer.isBuffer(raw) || !verifySignature(raw, signature, secret)) return { status: 401, body: { error: "bad signature" } };
  let e: any;
  try { e = JSON.parse(raw.toString("utf8")); } catch { return { status: 400, body: { error: "not JSON" } }; }
  const name = String(e?.meta?.event_name ?? "");
  const a = e?.data?.attributes ?? {};
  // subscription_updated carries the status: active/on_trial keep Pro, expired drops it
  const up = UPGRADE.has(name) || (name === "subscription_updated" && ["active", "on_trial"].includes(a.status));
  const down = DOWNGRADE.has(name) || (name === "subscription_updated" && ["expired", "unpaid"].includes(a.status));
  if (!up && !down) return { status: 200, body: { ignored: name } };
  const eventId = `${name}:${e?.data?.id ?? ""}:${a.updated_at ?? a.created_at ?? ""}`;
  if (!accounts.firstBillingEvent(eventId)) return { status: 200, body: { duplicate: true } };
  const userId = String(e?.meta?.custom_data?.user_id ?? "");
  const plan = up ? PLAN : "free";
  let done = !!userId && !!accounts.userById(userId) && accounts.setPlanById(userId, plan);
  try { done ||= !!a.user_email && accounts.setPlan(String(a.user_email), plan); } catch { /* not an email */ }
  // 200 even when no account matches, or the provider retries forever; the seller sees it in the log
  if (!done) console.error(`[billing] ${name}: no account for user ${userId || "?"} / ${a.user_email ?? "?"}`);
  return { status: 200, body: { plan, matched: !!done } };
}
