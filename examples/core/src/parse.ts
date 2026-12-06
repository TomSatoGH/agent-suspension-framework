import { MLE, SSF, WISE } from "./uris.js";
import type { ChangeClass, ParsedEvent, SecurityEventToken, SubjectId } from "./types.js";

export class ParseError extends Error {}

function str(o: Record<string, unknown>, key: string, required: true): string;
function str(o: Record<string, unknown>, key: string, required?: false): string | undefined;
function str(o: Record<string, unknown>, key: string, required = false): string | undefined {
  const v = o[key];
  if (v === undefined) {
    if (required) throw new ParseError(`missing ${key}`);
    return undefined;
  }
  if (typeof v !== "string" || v.length === 0) throw new ParseError(`${key} must be a non-empty string`);
  return v;
}

function num(o: Record<string, unknown>, key: string, required = false): number | undefined {
  const v = o[key];
  if (v === undefined) {
    if (required) throw new ParseError(`missing ${key}`);
    return undefined;
  }
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ParseError(`${key} must be a number`);
  return v;
}

function cascadeOf(o: Record<string, unknown>, key: string): { cascade: boolean; cascadeRoot?: string } {
  const t = str(o, key, true);
  if (t !== "direct" && t !== "cascade") throw new ParseError(`${key} must be direct or cascade`);
  if (t === "cascade") return { cascade: true, cascadeRoot: str(o, "cascade_root_mandate_id", true) };
  return { cascade: false };
}

/** The workload identifier from a simple `uri` subject or the `workload` member of a complex subject. */
export function workloadOf(sub: SubjectId | undefined): string | undefined {
  if (!sub) return undefined;
  if (sub.format === "uri" && typeof sub["uri"] === "string") return sub["uri"];
  if (sub.format === "complex") {
    const w = sub["workload"] as SubjectId | undefined;
    if (w && w.format === "uri" && typeof w["uri"] === "string") return w["uri"];
  }
  return undefined;
}

/**
 * Parse and validate the single event in a SET.
 * This sample requires `mandate_id` on mandate events, although MLE makes it OPTIONAL:
 * a relying party needs it to know which grant of authority changed.
 */
export function parseEvent(set: SecurityEventToken): ParsedEvent {
  const entries = Object.entries(set.events ?? {});
  if (entries.length !== 1) throw new ParseError("a SET must carry exactly one event");
  const [uri, body] = entries[0]!;
  if (typeof body !== "object" || body === null) throw new ParseError("event payload must be an object");
  const ts = num(body, "event_timestamp", uri !== SSF.verification) ?? set.iat;

  switch (uri) {
    case MLE.suspended:
      return {
        kind: "mandate-suspended",
        mandateId: str(body, "mandate_id", true),
        suspensionId: str(body, "suspension_id", true),
        ...cascadeOf(body, "suspension_type"),
        reason: str(body, "reason"),
        ts,
      };
    case MLE.resumed:
      return {
        kind: "mandate-resumed",
        mandateId: str(body, "mandate_id", true),
        suspensionId: str(body, "suspension_id", true),
        ...cascadeOf(body, "suspension_type"),
        ts,
      };
    case MLE.revoked:
      return {
        kind: "mandate-revoked",
        mandateId: str(body, "mandate_id", true),
        ...cascadeOf(body, "revocation_type"),
        reason: str(body, "reason"),
        suspensionId: str(body, "suspension_id"),
        ts,
      };
    case MLE.rotated: {
      const cc = str(body, "change_class", true);
      if (cc !== "renewal" && cc !== "narrowed" && cc !== "expanded") {
        throw new ParseError("change_class must be renewal, narrowed or expanded");
      }
      return {
        kind: "mandate-rotated",
        previousMandateId: str(body, "previous_mandate_id", true),
        newMandateId: str(body, "new_mandate_id", true),
        changeClass: cc as ChangeClass,
        // MLE: grace_period_end MUST be ignored on a narrowed rotation.
        gracePeriodEnd: cc === "narrowed" ? undefined : num(body, "grace_period_end"),
        ts,
      };
    }
    case MLE.violationDetected:
      return {
        kind: "mandate-violation-detected",
        mandateId: str(body, "mandate_id", true),
        violationType: str(body, "violation_type"),
        ts,
      };
    case WISE.workloadDisabled:
    case WISE.workloadEnabled:
    case WISE.credentialRevoked: {
      const workload = workloadOf(set.sub_id);
      if (!workload) throw new ParseError("WISE events need a uri workload subject");
      if (uri === WISE.credentialRevoked) {
        return { kind: "credential-revoked", workload, credentialId: str(body, "credential_id"), ts };
      }
      return { kind: uri === WISE.workloadDisabled ? "workload-disabled" : "workload-enabled", workload, ts };
    }
    case SSF.verification:
      return { kind: "verification", ts };
    default:
      throw new ParseError(`unsupported event type ${uri}`);
  }
}
