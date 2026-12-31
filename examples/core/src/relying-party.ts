import { parseEvent, ParseError } from "./parse.js";
import type { Ack, ParsedEvent, SecurityEventToken } from "./types.js";

/** Answer from an authoritative status check (framework Section 7.4). */
export type StatusAnswer = "active" | "suspended" | "revoked" | "unknown";

export interface RelyingPartyOptions {
  /** Current time in seconds (NumericDate). Defaults to the system clock. */
  now?: () => number;
  /**
   * Authoritative pull check with the Issuer, such as a Token Status List or a mandate's scope_ref.
   * Used before resuming after an unconfirmed compromise or an external order, and when a stream has
   * been silent too long. Without it, those cases stay stopped.
   */
  statusCheck?: (issuer: string, mandateId: string) => StatusAnswer;
  /** Longest stream silence, in seconds, before consequential actions need a status check. */
  maxStreamSilence?: number;
}

export interface ActionRequest {
  workload?: string;
  mandateId?: string;
  credentialId?: string;
  /** A payment, signature, deletion or other action that cannot readily be reversed. */
  consequential?: boolean;
}

export type Decision = { allowed: true; note?: string } | { allowed: false; reason: string };

export interface EvidenceEntry {
  at: number;
  kind: "received" | "applied" | "ignored" | "rejected" | "decision" | "transaction" | "report";
  iss?: string;
  jti?: string;
  txn?: string;
  detail: string;
}

/** A report of continued use of a stopped mandate (`ended_mandate_use`), for the Issuer. */
export interface MisuseReport {
  at: number;
  issuer: string;
  mandateId: string;
  workload?: string;
  action: string;
  reason: string;
}

export type TransactionStatus = "pending" | "held" | "completed" | "aborted";

interface MandateState {
  id: string;
  issuer: string;
  workload?: string;
  parent?: string;
  children: Set<string>;
  status: "active" | "revoked" | "superseded";
  supersededAt?: number;
  verified: boolean;
  /** Open suspensions: suspension_id -> reason. */
  open: Map<string, string | undefined>;
  /** Suspension ids already lifted, so a late-arriving suspension with that id is ignored. */
  lifted: Set<string>;
  /** Resumptions waiting for an authoritative status confirmation. */
  awaitingConfirmation: Set<string>;
  lastTs: number;
}

interface WorkloadState {
  issuer: string;
  disabled: boolean;
  lastTs: number;
}

interface Transaction {
  id: string;
  request: ActionRequest;
  status: TransactionStatus;
}

const SENSITIVE_SUSPENSION_REASONS = new Set(["reported_compromise", "external_order"]);
const STOPPED_REASONS = new Set(["suspended", "revoked", "superseded"]);

/**
 * Relying-party enforcement for the Cross-Domain Agent Suspension and Revocation Framework.
 *
 * It takes SETs that the transport has already verified (signature, audience) and decides what the
 * relying party accepts. It implements the framework's Sections 7.1, 7.4, 7.5 and 8, and the MLE
 * processing rules it relies on (Sections 4.5 to 4.8, 5.8 and 5.9).
 */
export class RelyingParty {
  readonly evidence: EvidenceEntry[] = [];
  readonly outbox: MisuseReport[] = [];

  private readonly now: () => number;
  private readonly statusCheck?: RelyingPartyOptions["statusCheck"];
  private readonly maxStreamSilence?: number;

  private readonly issuers = new Map<string, { lastVerified: number; seen: Set<string> }>();
  private readonly mandates = new Map<string, MandateState>();
  private readonly workloads = new Map<string, WorkloadState>();
  private readonly revokedCredentials = new Set<string>();
  private readonly transactions = new Map<string, Transaction>();

  constructor(options: RelyingPartyOptions = {}) {
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
    this.statusCheck = options.statusCheck;
    this.maxStreamSilence = options.maxStreamSilence;
  }

  // ---- Stream establishment (Section 7.1) ----

  /** Record that a stream from this Issuer's Transmitter is established. */
  trust(issuer: string): void {
    if (!this.issuers.has(issuer)) this.issuers.set(issuer, { lastVerified: this.now(), seen: new Set() });
  }

  /** Add a workload as a subject, with the Issuer authoritative for it (Section 8). */
  subscribeWorkload(issuer: string, workload: string): void {
    this.trust(issuer);
    if (!this.workloads.has(workload)) this.workloads.set(workload, { issuer, disabled: false, lastTs: 0 });
  }

  /** Add a mandate the relying party relies on, after verifying it. */
  subscribeMandate(issuer: string, mandateId: string, info: { workload?: string; parent?: string } = {}): void {
    this.trust(issuer);
    if (info.workload) this.subscribeWorkload(issuer, info.workload);
    if (this.mandates.has(mandateId)) return;
    this.mandates.set(mandateId, this.newMandate(mandateId, issuer, info.workload, info.parent, true));
  }

  /** Mark a successor mandate as verified against the authoritative mandate (MLE Section 4.5). */
  verifySuccessor(mandateId: string): void {
    const m = this.mandates.get(mandateId);
    if (m) m.verified = true;
  }

  // ---- Receiving events (Sections 7.4, 8) ----

  receive(set: SecurityEventToken): Ack {
    const at = this.now();
    const issuer = this.issuers.get(set.iss);
    if (!issuer) {
      this.log("rejected", set, `no stream established with issuer ${set.iss}`);
      return { status: 400, err: "invalid_issuer", description: "issuer not configured for this receiver" };
    }
    if (issuer.seen.has(set.jti)) {
      this.log("ignored", set, "duplicate jti (replay)");
      return { status: 202, note: "duplicate" };
    }
    let ev: ParsedEvent;
    try {
      ev = parseEvent(set);
    } catch (e) {
      const description = e instanceof ParseError ? e.message : "unparseable event";
      this.log("rejected", set, description);
      return { status: 400, err: "invalid_request", description };
    }
    issuer.seen.add(set.jti);
    this.log("received", set, ev.kind);

    if (ev.kind === "verification") {
      issuer.lastVerified = at;
      this.log("applied", set, "stream verified");
      return { status: 202 };
    }

    if (ev.kind === "workload-disabled" || ev.kind === "workload-enabled" || ev.kind === "credential-revoked") {
      const w = this.workloads.get(ev.workload);
      if (!w) return this.ignore(set, `not subscribed to workload ${ev.workload}`);
      if (w.issuer !== set.iss) return this.deny(set, `issuer is not authoritative for workload ${ev.workload}`);
      if (ev.ts < w.lastTs) return this.ignore(set, "older than the latest event applied for this workload");
      w.lastTs = ev.ts;
      if (ev.kind === "credential-revoked") {
        this.revokedCredentials.add(`${ev.workload}#${ev.credentialId ?? "*"}`);
        this.abortWhere((t) => t.request.workload === ev.workload && (!ev.credentialId || t.request.credentialId === ev.credentialId), set);
      } else if (ev.kind === "workload-disabled") {
        w.disabled = true;
        this.holdWhere((t) => t.request.workload === ev.workload, set);
      } else {
        w.disabled = false;
        this.releaseWhere((t) => t.request.workload === ev.workload, set);
      }
      this.log("applied", set, `${ev.kind} ${ev.workload}`);
      return { status: 202 };
    }

    const subjectId = ev.kind === "mandate-rotated" ? ev.previousMandateId : ev.mandateId;
    const m = this.mandates.get(subjectId);
    if (!m) return this.ignore(set, `not subscribed to mandate ${subjectId}`);
    if (m.issuer !== set.iss) return this.deny(set, `issuer is not authoritative for mandate ${subjectId}`);

    if (ev.kind === "mandate-violation-detected") {
      // Advisory: information to evaluate, not a directive (MLE Section 4.9).
      this.log("applied", set, `advisory: ${ev.violationType ?? "violation"} on ${m.id}`);
      return { status: 202 };
    }
    if (m.status === "revoked") return this.ignore(set, "mandate already revoked (terminal)");
    if (ev.ts < m.lastTs) return this.ignore(set, "older than the latest event applied for this mandate");
    m.lastTs = ev.ts;

    switch (ev.kind) {
      case "mandate-suspended":
        for (const t of this.targets(m)) this.applySuspension(t, ev.suspensionId, ev.reason, set);
        break;
      case "mandate-resumed":
        for (const t of this.targets(m)) this.applyResumption(t, ev.suspensionId, set);
        break;
      case "mandate-revoked":
        for (const t of this.targets(m)) this.applyRevocation(t, set);
        break;
      case "mandate-rotated":
        this.applyRotation(m, ev, set);
        break;
    }
    return { status: 202 };
  }

  /** Retry resumptions that were waiting for an authoritative confirmation. */
  confirmPendingResumptions(): void {
    for (const m of this.mandates.values()) {
      for (const sid of [...m.awaitingConfirmation]) this.tryLift(m, sid, undefined);
    }
  }

  // ---- Decisions (Sections 7.1, 7.4) ----

  check(req: ActionRequest): Decision {
    const at = this.now();
    if (req.workload) {
      const w = this.workloads.get(req.workload);
      if (w?.disabled) return { allowed: false, reason: "workload_disabled" };
      if (
        this.revokedCredentials.has(`${req.workload}#*`) ||
        (req.credentialId && this.revokedCredentials.has(`${req.workload}#${req.credentialId}`))
      ) {
        return { allowed: false, reason: "credential_revoked" };
      }
    }
    if (!req.mandateId) {
      if (req.consequential && (!req.workload || !this.workloads.has(req.workload))) {
        return { allowed: false, reason: "not_subscribed" };
      }
      return { allowed: true };
    }
    const m = this.mandates.get(req.mandateId);
    if (!m) {
      return req.consequential
        ? { allowed: false, reason: "not_subscribed" }
        : { allowed: true, note: "unprotected: no stream for this mandate" };
    }
    if (req.workload && m.workload && req.workload !== m.workload) return { allowed: false, reason: "workload_mismatch" };
    if (m.status === "revoked") return { allowed: false, reason: "revoked" };
    if (m.status === "superseded" && at >= (m.supersededAt ?? 0)) return { allowed: false, reason: "superseded" };
    if (!m.verified) return { allowed: false, reason: "successor_unverified" };
    if (m.open.size > 0 || m.awaitingConfirmation.size > 0) return { allowed: false, reason: "suspended" };
    if (req.consequential && this.maxStreamSilence !== undefined) {
      const lastVerified = this.issuers.get(m.issuer)?.lastVerified ?? 0;
      if (at - lastVerified > this.maxStreamSilence) {
        const answer = this.statusCheck?.(m.issuer, m.id);
        if (answer !== "active") return { allowed: false, reason: "stream_unhealthy" };
        return { allowed: true, note: "stream silent; status confirmed by pull" };
      }
    }
    return { allowed: true };
  }

  /** Decide an action, and report continued use of a stopped mandate to the Issuer. */
  attempt(req: ActionRequest & { action: string }): Decision {
    const d = this.check(req);
    this.evidence.push({ at: this.now(), kind: "decision", detail: `${req.action}: ${d.allowed ? "allowed" : d.reason}` });
    if (!d.allowed && req.mandateId && STOPPED_REASONS.has(d.reason)) {
      const m = this.mandates.get(req.mandateId);
      if (m) {
        const report: MisuseReport = {
          at: this.now(),
          issuer: m.issuer,
          mandateId: m.id,
          workload: req.workload,
          action: req.action,
          reason: d.reason,
        };
        this.outbox.push(report);
        this.evidence.push({ at: report.at, kind: "report", detail: `ended_mandate_use: ${req.action} under ${m.id} (${d.reason})` });
      }
    }
    return d;
  }

  // ---- Consequential transactions (Section 7.4: hold rather than complete) ----

  beginTransaction(id: string, req: ActionRequest): Decision {
    const d = this.check({ ...req, consequential: true });
    if (d.allowed) {
      this.transactions.set(id, { id, request: { ...req, consequential: true }, status: "pending" });
      this.evidence.push({ at: this.now(), kind: "transaction", detail: `${id} pending` });
    }
    return d;
  }

  completeTransaction(id: string): Decision {
    const t = this.transactions.get(id);
    if (!t) return { allowed: false, reason: "unknown_transaction" };
    if (t.status !== "pending") return { allowed: false, reason: `transaction_${t.status}` };
    const d = this.check(t.request);
    if (d.allowed) {
      t.status = "completed";
      this.evidence.push({ at: this.now(), kind: "transaction", detail: `${id} completed` });
    }
    return d;
  }

  transactionStatus(id: string): TransactionStatus | undefined {
    return this.transactions.get(id)?.status;
  }

  // ---- Internals ----

  private newMandate(id: string, issuer: string, workload: string | undefined, parent: string | undefined, verified: boolean): MandateState {
    const m: MandateState = {
      id, issuer, workload, parent, verified,
      children: new Set(), status: "active", open: new Map(), lifted: new Set(), awaitingConfirmation: new Set(), lastTs: 0,
    };
    if (parent) this.mandates.get(parent)?.children.add(id);
    for (const other of this.mandates.values()) if (other.parent === id) m.children.add(other.id);
    return m;
  }

  /**
   * The named mandate and every descendant the relying party knows of, whoever issued it
   * (framework Section 8.1; MLE Section 1.6).
   */
  private targets(m: MandateState): MandateState[] {
    const out = [m];
    const queue = [...m.children];
    while (queue.length) {
      const id = queue.shift()!;
      const c = this.mandates.get(id);
      if (!c || out.includes(c)) continue;
      out.push(c);
      queue.push(...c.children);
    }
    return out.filter((t) => t.status !== "revoked");
  }

  private applySuspension(m: MandateState, sid: string, reason: string | undefined, set: SecurityEventToken): void {
    if (m.lifted.has(sid)) {
      this.log("ignored", set, `suspension ${sid} on ${m.id} was already lifted`);
      return;
    }
    m.open.set(sid, reason);
    this.holdWhere((t) => t.request.mandateId === m.id, set);
    this.log("applied", set, `${m.id} suspended (${sid}${reason ? `, ${reason}` : ""})`);
  }

  private applyResumption(m: MandateState, sid: string, set: SecurityEventToken): void {
    if (!m.open.has(sid)) {
      // The suspension may still be in transit (MLE Section 5.8): record the lift.
      m.lifted.add(sid);
      this.log("applied", set, `resumption of ${sid} on ${m.id} recorded before its suspension`);
      return;
    }
    this.tryLift(m, sid, set);
  }

  private tryLift(m: MandateState, sid: string, set: SecurityEventToken | undefined): void {
    const reason = m.open.get(sid);
    const sensitive = (reason !== undefined && SENSITIVE_SUSPENSION_REASONS.has(reason)) || m.awaitingConfirmation.has(sid);
    if (sensitive) {
      const answer = this.statusCheck?.(m.issuer, m.id);
      if (answer !== "active") {
        m.open.delete(sid);
        m.awaitingConfirmation.add(sid);
        this.log("ignored", set, `resumption of ${m.id} not confirmed by issuer; stays suspended`);
        return;
      }
    }
    m.open.delete(sid);
    m.awaitingConfirmation.delete(sid);
    m.lifted.add(sid);
    this.log("applied", set, `${m.id} suspension ${sid} lifted`);
    if (m.open.size === 0 && m.awaitingConfirmation.size === 0) this.releaseWhere((t) => t.request.mandateId === m.id, set);
  }

  private applyRevocation(m: MandateState, set: SecurityEventToken): void {
    m.status = "revoked";
    m.open.clear();
    m.awaitingConfirmation.clear();
    this.abortWhere((t) => t.request.mandateId === m.id, set);
    this.log("applied", set, `${m.id} revoked`);
  }

  private applyRotation(prev: MandateState, ev: Extract<ParsedEvent, { kind: "mandate-rotated" }>, set: SecurityEventToken): void {
    const at = this.now();
    prev.status = "superseded";
    prev.supersededAt = ev.changeClass === "narrowed" ? at : Math.max(at, ev.gracePeriodEnd ?? at);
    if (!this.mandates.has(ev.newMandateId)) {
      // The successor is accepted only after it is verified (MLE Sections 4.5, 5.9).
      this.mandates.set(ev.newMandateId, this.newMandate(ev.newMandateId, prev.issuer, prev.workload, prev.parent, false));
    }
    // Descendants of the replaced mandate now descend from its successor (MLE Section 4.5).
    const next = this.mandates.get(ev.newMandateId)!;
    for (const id of prev.children) {
      const child = this.mandates.get(id);
      if (!child || child === next) continue;
      child.parent = next.id;
      next.children.add(id);
    }
    prev.children.clear();
    if (ev.changeClass === "narrowed") this.holdWhere((t) => t.request.mandateId === prev.id, set);
    this.log("applied", set, `${prev.id} superseded by ${ev.newMandateId} (${ev.changeClass})`);
  }

  private holdWhere(pred: (t: Transaction) => boolean, set: SecurityEventToken | undefined): void {
    for (const t of this.transactions.values()) {
      if (t.status === "pending" && pred(t)) {
        t.status = "held";
        this.log("transaction", set, `${t.id} held`);
      }
    }
  }

  private releaseWhere(pred: (t: Transaction) => boolean, set: SecurityEventToken | undefined): void {
    for (const t of this.transactions.values()) {
      if (t.status === "held" && pred(t) && this.check(t.request).allowed) {
        t.status = "pending";
        this.log("transaction", set, `${t.id} released`);
      }
    }
  }

  private abortWhere(pred: (t: Transaction) => boolean, set: SecurityEventToken | undefined): void {
    for (const t of this.transactions.values()) {
      if ((t.status === "pending" || t.status === "held") && pred(t)) {
        t.status = "aborted";
        this.log("transaction", set, `${t.id} aborted`);
      }
    }
  }

  private ignore(set: SecurityEventToken, detail: string): Ack {
    this.log("ignored", set, detail);
    return { status: 202, note: detail };
  }

  private deny(set: SecurityEventToken, detail: string): Ack {
    this.log("rejected", set, detail);
    return { status: 400, err: "access_denied", description: detail };
  }

  private log(kind: EvidenceEntry["kind"], set: SecurityEventToken | undefined, detail: string): void {
    this.evidence.push({ at: this.now(), kind, iss: set?.iss, jti: set?.jti, txn: set?.txn, detail });
  }
}
