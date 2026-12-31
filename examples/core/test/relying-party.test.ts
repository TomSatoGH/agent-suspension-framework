import { test } from "node:test";
import assert from "node:assert/strict";
import { Issuer, RelyingParty, MLE, SSF } from "../src/index.js";
import type { SecurityEventToken } from "../src/index.js";

const PLATFORM = "https://platform.example.com";
const AGENT = "wimse://platform.example.com/agent/negotiator";
const SUB_AGENT = "wimse://platform.example.com/agent/pricing";
const RP_AUD = "https://vendor.example.net/ssf";

function setup(options: { statusCheck?: () => "active" | "unknown"; maxStreamSilence?: number } = {}) {
  const clock = { t: 1_000 };
  const now = () => clock.t;
  let n = 0;
  const issuer = new Issuer({ issuer: PLATFORM, now, newId: () => `id-${++n}` });
  issuer.grant("m-root", AGENT);
  issuer.grant("m-child", SUB_AGENT, "m-root");
  const rp = new RelyingParty({ now, ...options });
  rp.subscribeMandate(PLATFORM, "m-root", { workload: AGENT });
  rp.subscribeMandate(PLATFORM, "m-child", { workload: SUB_AGENT, parent: "m-root" });
  const deliver = (sets: SecurityEventToken[]) => sets.map((s) => rp.receive(s));
  return { clock, issuer, rp, deliver };
}

test("a direct suspension stops the mandate, and resumption restores it", () => {
  const { issuer, rp, deliver } = setup();
  issuer.grant("m-solo", AGENT);
  rp.subscribeMandate(PLATFORM, "m-solo", { workload: AGENT });

  const acks = deliver(issuer.suspend("m-solo", { aud: RP_AUD, reason: "pending_review" }));
  assert.deepEqual(acks.map((a) => a.status), [202]);
  assert.deepEqual(rp.check({ workload: AGENT, mandateId: "m-solo" }), { allowed: false, reason: "suspended" });

  deliver(issuer.resume("m-solo", { aud: RP_AUD }));
  assert.equal(rp.check({ workload: AGENT, mandateId: "m-solo" }).allowed, true);
});

test("a cascade suspension reaches descendants, with one SET per mandate sharing one txn", () => {
  const { issuer, rp, deliver } = setup();
  const sets = issuer.suspend("m-root", { aud: RP_AUD, reason: "pending_review" });
  assert.equal(sets.length, 2);
  assert.equal(new Set(sets.map((s) => s.txn)).size, 1);

  deliver(sets);
  assert.equal(rp.check({ mandateId: "m-root" }).allowed, false);
  assert.equal(rp.check({ mandateId: "m-child" }).allowed, false);

  deliver(issuer.resume("m-root", { aud: RP_AUD }));
  assert.equal(rp.check({ mandateId: "m-root" }).allowed, true);
  assert.equal(rp.check({ mandateId: "m-child" }).allowed, true);
});

test("a resumption that arrives before its suspension wins (MLE 5.8)", () => {
  const { clock, issuer, rp } = setup();
  issuer.grant("m-solo", AGENT);
  rp.subscribeMandate(PLATFORM, "m-solo", { workload: AGENT });
  clock.t = 100;
  const suspended = issuer.suspend("m-solo", { aud: RP_AUD });
  clock.t = 110;
  const resumed = issuer.resume("m-solo", { aud: RP_AUD });

  for (const s of [...resumed, ...suspended]) rp.receive(s);
  assert.equal(rp.check({ mandateId: "m-solo" }).allowed, true);
});

test("revocation is terminal: later events cannot restore the mandate", () => {
  const { issuer, rp, deliver } = setup();
  const suspended = issuer.suspend("m-root", { aud: RP_AUD });
  deliver(issuer.revoke("m-root", { aud: RP_AUD, reason: "principal_revoked" }));
  deliver(suspended);
  assert.deepEqual(rp.check({ mandateId: "m-root" }), { allowed: false, reason: "revoked" });
  assert.deepEqual(rp.check({ mandateId: "m-child" }), { allowed: false, reason: "revoked" });
});

test("an unrelated issuer cannot stop a mandate (Section 8)", () => {
  const { rp } = setup();
  const intruder = new Issuer({ issuer: "https://intruder.example", now: () => 1_000 });
  intruder.grant("m-root", AGENT);
  rp.trust("https://intruder.example");

  const [ack] = intruder.suspend("m-root", { aud: RP_AUD }).map((s) => rp.receive(s));
  assert.equal(ack?.status, 400);
  assert.equal(ack?.status === 400 && ack.err, "access_denied");
  assert.equal(rp.check({ mandateId: "m-root" }).allowed, true);
});

test("events from an issuer with no established stream are rejected", () => {
  const { rp } = setup();
  const stranger = new Issuer({ issuer: "https://stranger.example" });
  stranger.grant("m-root", AGENT);
  const [ack] = stranger.suspend("m-root", { aud: RP_AUD }).map((s) => rp.receive(s));
  assert.equal(ack?.status === 400 && ack.err, "invalid_issuer");
});

test("a replayed SET has no further effect", () => {
  const { issuer, rp } = setup();
  issuer.grant("m-solo", AGENT);
  rp.subscribeMandate(PLATFORM, "m-solo", { workload: AGENT });
  const [s] = issuer.suspend("m-solo", { aud: RP_AUD });
  rp.receive(s!);
  rp.receive(issuer.resume("m-solo", { aud: RP_AUD })[0]!);
  const ack = rp.receive(s!);
  assert.deepEqual(ack, { status: 202, note: "duplicate" });
  assert.equal(rp.check({ mandateId: "m-solo" }).allowed, true);
});

test("a consequential transaction is held during a suspension and completes after resumption", () => {
  const { issuer, rp, deliver } = setup();
  assert.equal(rp.beginTransaction("tx-1", { workload: AGENT, mandateId: "m-root" }).allowed, true);

  deliver(issuer.suspend("m-root", { aud: RP_AUD }));
  assert.equal(rp.transactionStatus("tx-1"), "held");
  assert.deepEqual(rp.completeTransaction("tx-1"), { allowed: false, reason: "transaction_held" });

  deliver(issuer.resume("m-root", { aud: RP_AUD }));
  assert.equal(rp.transactionStatus("tx-1"), "pending");
  assert.equal(rp.completeTransaction("tx-1").allowed, true);
  assert.equal(rp.transactionStatus("tx-1"), "completed");
});

test("a revocation aborts a held transaction", () => {
  const { issuer, rp, deliver } = setup();
  rp.beginTransaction("tx-2", { workload: AGENT, mandateId: "m-root" });
  deliver(issuer.suspend("m-root", { aud: RP_AUD }));
  deliver(issuer.revoke("m-root", { aud: RP_AUD }));
  assert.equal(rp.transactionStatus("tx-2"), "aborted");
});

test("after a reported compromise, resumption needs the issuer's confirmation", () => {
  let answer: "active" | "unknown" = "unknown";
  const { issuer, rp, deliver } = setup({ statusCheck: () => answer });
  deliver(issuer.suspend("m-root", { aud: RP_AUD, reason: "reported_compromise" }));
  deliver(issuer.resume("m-root", { aud: RP_AUD }));
  assert.equal(rp.check({ mandateId: "m-root" }).allowed, false, "unconfirmed resumption must not restore");

  answer = "active";
  rp.confirmPendingResumptions();
  assert.equal(rp.check({ mandateId: "m-root" }).allowed, true);
});

test("two independent suspensions: lifting one keeps the mandate stopped", () => {
  const { issuer, rp } = setup();
  issuer.grant("m-solo", AGENT);
  rp.subscribeMandate(PLATFORM, "m-solo", { workload: AGENT });
  const first = issuer.suspend("m-solo", { aud: RP_AUD });
  const second = issuer.suspend("m-solo", { aud: RP_AUD });
  for (const s of [...first, ...second]) rp.receive(s);

  const resumeFirst: SecurityEventToken = {
    ...first[0]!,
    jti: "resume-first",
    events: {
      [MLE.resumed]: {
        mandate_id: "m-solo",
        suspension_id: (first[0]!.events[MLE.suspended] as { suspension_id: string }).suspension_id,
        suspension_type: "direct",
        event_timestamp: 1_000,
      },
    },
  };
  rp.receive(resumeFirst);
  assert.deepEqual(rp.check({ mandateId: "m-solo" }), { allowed: false, reason: "suspended" });
});

test("continued use of a stopped mandate is reported to the issuer as ended_mandate_use", () => {
  const { issuer, rp, deliver } = setup();
  deliver(issuer.suspend("m-root", { aud: RP_AUD }));
  const d = rp.attempt({ workload: AGENT, mandateId: "m-root", action: "counter-offer" });
  assert.equal(d.allowed, false);
  assert.equal(rp.outbox.length, 1);
  assert.equal(rp.outbox[0]?.issuer, PLATFORM);
  assert.equal(rp.outbox[0]?.action, "counter-offer");
});

test("a narrowed rotation stops the old mandate; the successor waits for verification", () => {
  const { rp } = setup();
  const rotated: SecurityEventToken = {
    iss: PLATFORM,
    jti: "rot-1",
    iat: 1_000,
    aud: RP_AUD,
    sub_id: { format: "uri", uri: AGENT },
    events: {
      [MLE.rotated]: {
        previous_mandate_id: "m-root",
        new_mandate_id: "m-root-v2",
        change_class: "narrowed",
        grace_period_end: 9_999,
        event_timestamp: 1_000,
      },
    },
  };
  assert.equal(rp.receive(rotated).status, 202);
  assert.deepEqual(rp.check({ mandateId: "m-root" }), { allowed: false, reason: "superseded" });
  assert.deepEqual(rp.check({ mandateId: "m-root-v2" }), { allowed: false, reason: "successor_unverified" });
  rp.verifySuccessor("m-root-v2");
  assert.equal(rp.check({ mandateId: "m-root-v2" }).allowed, true);
});

test("WISE workload-disabled stops the agent whatever its mandates", () => {
  const { issuer, rp } = setup();
  rp.receive(issuer.setWorkloadEnabled(AGENT, false, { aud: RP_AUD }));
  assert.deepEqual(rp.check({ workload: AGENT, mandateId: "m-root" }), { allowed: false, reason: "workload_disabled" });
  rp.receive(issuer.setWorkloadEnabled(AGENT, true, { aud: RP_AUD }));
  assert.equal(rp.check({ workload: AGENT, mandateId: "m-root" }).allowed, true);
});

test("a silent stream blocks consequential actions until verified or confirmed (Section 7.4)", () => {
  const { clock, rp } = setup({ maxStreamSilence: 60 });
  clock.t += 120;
  assert.deepEqual(rp.check({ mandateId: "m-root", consequential: true }), { allowed: false, reason: "stream_unhealthy" });
  assert.equal(rp.check({ mandateId: "m-root" }).allowed, true, "non-consequential actions are not blocked");

  const verification: SecurityEventToken = { iss: PLATFORM, jti: "ver-1", iat: clock.t, aud: RP_AUD, events: { [SSF.verification]: {} } };
  rp.receive(verification);
  assert.equal(rp.check({ mandateId: "m-root", consequential: true }).allowed, true);
});

test("consequential actions need a subscription first (Section 7.1)", () => {
  const { rp } = setup();
  assert.deepEqual(rp.check({ mandateId: "m-unknown", consequential: true }), { allowed: false, reason: "not_subscribed" });
});

test("every received event leaves evidence with its jti and txn", () => {
  const { issuer, rp, deliver } = setup();
  const sets = issuer.suspend("m-root", { aud: RP_AUD });
  deliver(sets);
  const received = rp.evidence.filter((e) => e.kind === "received");
  assert.equal(received.length, 2);
  assert.ok(received.every((e) => e.txn === sets[0]!.txn && e.jti));
});

const PARTNER = "https://partner.example.org";
const PARTNER_AGENT = "wimse://partner.example.org/agent/buyer";

/** Company A's mandate, a child issued by company B, and an unrelated mandate of B's (Section 8.1). */
function crossCompany() {
  const s = setup();
  const partner = new Issuer({ issuer: PARTNER, now: () => s.clock.t });
  partner.grant("b-child", PARTNER_AGENT);
  partner.grant("b-other", PARTNER_AGENT);
  s.rp.subscribeMandate(PARTNER, "b-child", { workload: PARTNER_AGENT, parent: "m-root" });
  s.rp.subscribeMandate(PARTNER, "b-other", { workload: PARTNER_AGENT });
  return { ...s, partner };
}

test("revoking a mandate stops a child another company issued, and nothing else of theirs (Section 8.1)", () => {
  const { issuer, rp } = crossCompany();
  rp.beginTransaction("order", { workload: PARTNER_AGENT, mandateId: "b-child" });
  // Only the event for company A's own mandate arrives; company B says nothing.
  const [root] = issuer.revoke("m-root", { aud: RP_AUD, reason: "principal_revoked" });
  rp.receive(root!);
  assert.deepEqual(rp.check({ mandateId: "b-child" }), { allowed: false, reason: "revoked" });
  assert.equal(rp.transactionStatus("order"), "aborted");
  assert.equal(rp.check({ mandateId: "b-other" }).allowed, true);
});

test("company A lifts only the suspension it placed on company B's mandate (Section 8.1)", () => {
  const { issuer, partner, rp, deliver } = crossCompany();
  deliver(issuer.suspend("m-root", { aud: RP_AUD, reason: "pending_review" }));
  deliver(partner.suspend("b-child", { aud: RP_AUD, reason: "pending_review" }));
  deliver(issuer.resume("m-root", { aud: RP_AUD }));
  assert.equal(rp.check({ mandateId: "m-root" }).allowed, true);
  assert.equal(rp.check({ mandateId: "b-child" }).allowed, false, "company B's own suspension still applies");
  deliver(partner.resume("b-child", { aud: RP_AUD }));
  assert.equal(rp.check({ mandateId: "b-child" }).allowed, true);
});

test("a child's issuer cannot stop the parent mandate (Section 8.1)", () => {
  const { partner, rp } = crossCompany();
  partner.grant("m-root", PARTNER_AGENT);
  const [set] = partner.revoke("m-root", { aud: RP_AUD });
  assert.equal(rp.receive(set!).status, 400);
  assert.equal(rp.check({ mandateId: "m-root" }).allowed, true);
});

test("a stop still reaches descendants after the parent was replaced (MLE 4.5)", () => {
  const { issuer, rp } = crossCompany();
  const [template] = issuer.suspend("m-root", { aud: RP_AUD });
  const event = (jti: string, type: string, body: Record<string, unknown>): SecurityEventToken => ({
    ...template!, jti, events: { [type]: { event_timestamp: 1_000, ...body } },
  });
  rp.receive(event("rot", MLE.rotated, { previous_mandate_id: "m-root", new_mandate_id: "m-root-2", change_class: "renewal" }));
  assert.equal(rp.check({ mandateId: "b-child" }).allowed, true);
  rp.receive(event("rev", MLE.revoked, { mandate_id: "m-root-2", revocation_type: "direct" }));
  assert.deepEqual(rp.check({ mandateId: "b-child" }), { allowed: false, reason: "revoked" });
});
