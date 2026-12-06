/**
 * Event type URIs.
 *
 * MLE's base URI is a placeholder in the MLE draft itself. The WISE base URI
 * below is also an assumption for this sample: check it against the WISE
 * draft in use before interoperating with another implementation.
 */
export const MLE_BASE = "https://schemas.openid.net/secevent/mandate/event-type/";
export const WISE_BASE = "https://schemas.openid.net/secevent/wise/event-type/";
export const SSF_BASE = "https://schemas.openid.net/secevent/ssf/event-type/";

export const MLE = {
  suspended: `${MLE_BASE}mandate-suspended`,
  resumed: `${MLE_BASE}mandate-resumed`,
  revoked: `${MLE_BASE}mandate-revoked`,
  rotated: `${MLE_BASE}mandate-rotated`,
  violationDetected: `${MLE_BASE}mandate-violation-detected`,
} as const;

export const WISE = {
  workloadDisabled: `${WISE_BASE}workload-disabled`,
  workloadEnabled: `${WISE_BASE}workload-enabled`,
  credentialRevoked: `${WISE_BASE}credential-revoked`,
} as const;

export const SSF = {
  verification: `${SSF_BASE}verification`,
} as const;
