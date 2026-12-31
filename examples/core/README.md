# asf-core: event model and relying-party enforcement

A reference sample of the framework's layer 1: what an Issuer sends to stop or resume an agent,
and what a Relying Party does when it receives it. It has no transport: SETs go in and out as
plain objects, already verified. Signing and delivery (RFC 8935 push) are a separate layer.

**This is sample code for discussion, not production code.**

## What it covers

| Framework section | Behaviour | Test |
| --- | --- | --- |
| 6 | Suspend, resume, revoke, narrow; WISE workload-disabled/enabled, credential-revoked | 1, 2, 4, 13, 14 |
| 7.1 | No consequential action without a subscription | 16 |
| 7.2 | One SET per affected mandate, one shared `txn` | 2 |
| 7.4 | Stop at once; hold consequential transactions; abort on revocation; confirm before restoring after a reported compromise or external order; silent streams block consequential actions | 8, 9, 10, 15 |
| 7.4 | Continued use of a stopped mandate reported as `ended_mandate_use` | 12 |
| 7.5 | Evidence log with `jti` and `txn` for every received event | 17 |
| 8 | An unrelated issuer cannot stop a mandate or workload | 5, 6 |
| 8.1 | A stop reaches mandates that other companies issued below the stopped one, and only those; a child's issuer cannot stop the parent; replacing a mandate keeps its descendants | 18, 19, 20, 21 |
| 9.3 / MLE 5.8 | Replay ignored; ordering by `event_timestamp`; revocation terminal; a resumption arriving before its suspension wins; independent suspensions | 3, 4, 7, 11 |

## Run

```
npm install
npm test
```

Requires Node.js 22 or later.

## Use

```ts
import { Issuer, RelyingParty } from "./src/index.js";

const platform = new Issuer({ issuer: "https://platform.example.com" });
platform.grant("m-1", "wimse://platform.example.com/agent/negotiator");

const vendor = new RelyingParty();
vendor.subscribeMandate("https://platform.example.com", "m-1", {
  workload: "wimse://platform.example.com/agent/negotiator",
});

for (const set of platform.suspend("m-1", { aud: "https://vendor.example.net/ssf" })) {
  vendor.receive(set); // { status: 202 }
}
vendor.check({ mandateId: "m-1" }); // { allowed: false, reason: "suspended" }
```

## Assumptions to check

- The WISE event type base URI in `src/uris.ts` is an assumption; check it against the WISE draft
  in use before interoperating. MLE's base URI is itself a placeholder in the MLE draft.
- Re-enabling a workload (WISE `workload-enabled`) is applied without a status check.
