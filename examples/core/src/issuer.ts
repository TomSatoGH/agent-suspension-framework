import { randomUUID } from "node:crypto";
import { MLE, WISE } from "./uris.js";
import type { OrderClaim, SecurityEventToken } from "./types.js";

export interface IssuerOptions {
  issuer: string;
  now?: () => number;
  newId?: () => string;
}

interface IssuedMandate {
  id: string;
  workload: string;
  parent?: string;
  status: "active" | "revoked";
  /** Open suspensions: suspension_id -> reason. */
  open: Map<string, string | undefined>;
}

export interface StopOptions {
  /** Audience of the SETs: one Receiver. Call once per Receiver. */
  aud: string;
  reason?: string;
  order?: OrderClaim;
  initiatingEntity?: "admin" | "user" | "policy" | "system";
}

/**
 * The Issuer (agent platform) side: keeps the mandates it issued, and builds the SETs that stop and
 * resume them. A cascade produces one SET per affected mandate, all sharing one `txn`, built only
 * after the whole cascade is computed (framework Section 7.2; MLE Sections 4.6, 4.7).
 *
 * The SETs returned are unsigned payloads: signing and delivery belong to the transport layer.
 */
export class Issuer {
  readonly issuer: string;
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly mandates = new Map<string, IssuedMandate>();

  constructor(options: IssuerOptions) {
    this.issuer = options.issuer;
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
    this.newId = options.newId ?? (() => randomUUID());
  }

  grant(mandateId: string, workload: string, parent?: string): void {
    if (parent && !this.mandates.has(parent)) throw new Error(`unknown parent mandate ${parent}`);
    this.mandates.set(mandateId, { id: mandateId, workload, parent, status: "active", open: new Map() });
  }

  /** Suspend a mandate and every descendant. Returns one SET per affected mandate. */
  suspend(rootId: string, opts: StopOptions): SecurityEventToken[] {
    const affected = this.affected(rootId);
    const cascade = affected.length > 1;
    const txn = this.newId();
    const ts = this.now();
    return affected.map((m) => {
      const suspensionId = `susp-${this.newId()}`;
      m.open.set(suspensionId, opts.reason);
      return this.set(opts, m, txn, MLE.suspended, {
        mandate_id: m.id,
        suspension_id: suspensionId,
        suspension_type: cascade ? "cascade" : "direct",
        ...(cascade ? { cascade_root_mandate_id: rootId } : {}),
        ...(opts.reason ? { reason: opts.reason } : {}),
        event_timestamp: ts,
      });
    });
  }

  /** Lift every open suspension on a mandate and its descendants. */
  resume(rootId: string, opts: Omit<StopOptions, "reason">): SecurityEventToken[] {
    const affected = this.affected(rootId);
    const cascade = affected.length > 1;
    const txn = this.newId();
    const ts = this.now();
    const out: SecurityEventToken[] = [];
    for (const m of affected) {
      for (const suspensionId of m.open.keys()) {
        out.push(
          this.set(opts, m, txn, MLE.resumed, {
            mandate_id: m.id,
            suspension_id: suspensionId,
            suspension_type: cascade ? "cascade" : "direct",
            ...(cascade ? { cascade_root_mandate_id: rootId } : {}),
            event_timestamp: ts,
          }),
        );
      }
      m.open.clear();
    }
    return out;
  }

  /** Revoke a mandate and every descendant. Concludes any open suspension. */
  revoke(rootId: string, opts: StopOptions): SecurityEventToken[] {
    const affected = this.affected(rootId);
    const cascade = affected.length > 1;
    const txn = this.newId();
    const ts = this.now();
    return affected.map((m) => {
      const concluded = [...m.open.keys()][0];
      m.open.clear();
      m.status = "revoked";
      return this.set(opts, m, txn, MLE.revoked, {
        mandate_id: m.id,
        revocation_type: cascade ? "cascade" : "direct",
        ...(cascade ? { cascade_root_mandate_id: rootId } : {}),
        ...(opts.reason ? { reason: opts.reason } : {}),
        ...(concluded ? { suspension_id: concluded } : {}),
        event_timestamp: ts,
      });
    });
  }

  /** WISE workload-disabled or workload-enabled for a workload. */
  setWorkloadEnabled(workload: string, enabled: boolean, opts: Omit<StopOptions, "reason">): SecurityEventToken {
    return {
      iss: this.issuer,
      jti: this.newId(),
      iat: this.now(),
      aud: opts.aud,
      txn: this.newId(),
      sub_id: { format: "uri", uri: workload },
      events: {
        [enabled ? WISE.workloadEnabled : WISE.workloadDisabled]: {
          event_timestamp: this.now(),
          ...(opts.initiatingEntity ? { initiating_entity: opts.initiatingEntity } : {}),
          ...(opts.order ? { order: opts.order } : {}),
        },
      },
    };
  }

  private affected(rootId: string): IssuedMandate[] {
    const root = this.mandates.get(rootId);
    if (!root) throw new Error(`unknown mandate ${rootId}`);
    if (root.status === "revoked") throw new Error(`mandate ${rootId} is already revoked`);
    const out = [root];
    for (let i = 0; i < out.length; i++) {
      for (const m of this.mandates.values()) {
        if (m.parent === out[i]!.id && m.status === "active" && !out.includes(m)) out.push(m);
      }
    }
    return out;
  }

  private set(
    opts: Omit<StopOptions, "reason"> & { reason?: string },
    m: IssuedMandate,
    txn: string,
    eventType: string,
    body: Record<string, unknown>,
  ): SecurityEventToken {
    return {
      iss: this.issuer,
      jti: this.newId(),
      iat: this.now(),
      aud: opts.aud,
      txn,
      sub_id: { format: "uri", uri: m.workload },
      events: {
        [eventType]: {
          ...body,
          ...(opts.initiatingEntity ? { initiating_entity: opts.initiatingEntity } : {}),
          ...(opts.order ? { order: opts.order } : {}),
        },
      },
    };
  }
}
