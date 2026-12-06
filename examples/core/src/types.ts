/** A Security Event Token payload (RFC 8417), already verified by the transport layer. */
export interface SecurityEventToken {
  iss: string;
  jti: string;
  iat: number;
  aud: string | string[];
  sub_id?: SubjectId;
  txn?: string;
  events: Record<string, Record<string, unknown>>;
}

export interface SubjectId {
  format: string;
  [member: string]: unknown;
}

/** The optional MLE `order` claim (MLE Section 2.2). */
export interface OrderClaim {
  authority: string;
  order_ref?: string;
}

export type ChangeClass = "renewal" | "narrowed" | "expanded";

/** A parsed, validated event. One SET carries exactly one event. */
export type ParsedEvent =
  | {
      kind: "mandate-suspended";
      mandateId: string;
      suspensionId: string;
      cascade: boolean;
      cascadeRoot?: string;
      reason?: string;
      ts: number;
    }
  | {
      kind: "mandate-resumed";
      mandateId: string;
      suspensionId: string;
      cascade: boolean;
      cascadeRoot?: string;
      ts: number;
    }
  | {
      kind: "mandate-revoked";
      mandateId: string;
      cascade: boolean;
      cascadeRoot?: string;
      reason?: string;
      suspensionId?: string;
      ts: number;
    }
  | {
      kind: "mandate-rotated";
      previousMandateId: string;
      newMandateId: string;
      changeClass: ChangeClass;
      gracePeriodEnd?: number;
      ts: number;
    }
  | {
      kind: "mandate-violation-detected";
      mandateId: string;
      violationType?: string;
      ts: number;
    }
  | { kind: "workload-disabled"; workload: string; ts: number }
  | { kind: "workload-enabled"; workload: string; ts: number }
  | { kind: "credential-revoked"; workload: string; credentialId?: string; ts: number }
  | { kind: "verification"; ts: number };

/** Result returned to the transport, mirroring RFC 8935 delivery responses. */
export type Ack =
  | { status: 202; note?: string }
  | { status: 400; err: "invalid_request" | "invalid_issuer" | "access_denied"; description: string };
