# Cross-Domain Agent Suspension and Revocation Framework

**A framework for stopping AI agents across organisational boundaries using the Shared Signals Framework**

**Draft:** draft-sato-ssf-agent-suspension-framework-00
**Author:** T. Sato, MyAuberge K.K.
**Date:** 31 December 2026
**Status:** Individual discussion draft, intended for the OpenID Shared Signals Working Group. Not adopted by any working group.
**Category:** Informational framework. It defines no event types, claims or protocols.

## Abstract

An organisation that runs or issues authority to an AI agent can stop that agent inside its own
systems. It has no standard way to stop the agent where the agent acts in other organisations'
systems, under credentials and delegated authority those systems accept. This document describes
how existing Shared Signals Framework (SSF) profiles combine to do that: who takes part, which
signal each party sends, what each party does on receipt, and what evidence remains afterwards.
The stop is enforced by the parties that rely on the agent's authority, not by the agent or the
model behind it. This document composes CAEP, RISC, WISE and Mandate Lifecycle Events (MLE); it
does not modify them.

## 1. Introduction

An AI agent acting for an organisation typically holds three kinds of standing state at other
organisations' services:

- **credentials** that those services accept, valid until they expire;
- **delegated authority** (a mandate) to act on a principal's behalf, sometimes passed on to
  sub-agents;
- **work in flight**: sessions, pending transactions and queued operations, some of them
  irreversible.

When the organisation responsible for the agent decides the agent must stop, stopping the
agent's own process, or the model service it calls, ends none of this. The services that
accept the agent's credentials and authority continue to do so until they learn otherwise.
Today they learn otherwise by email, telephone or status page, if at all.

The Shared Signals Framework [SSF] already provides authenticated, real-time delivery of
security events between organisations. Its profiles cover user sessions [CAEP], user accounts
[RISC], workload credentials and posture [WISE], and grants of authority to workloads [MLE].
Together they can carry every stop an agent needs. What has been missing is a description of
how they fit together for this purpose, and of what each participant must do for a stop to
take effect. This document provides it.

A stop travels three different ways, and this framework covers only the first:

| Path | Question it answers | Covered by |
| --- | --- | --- |
| Issuer to Relying Party | Should I still accept this agent's actions? | This framework |
| Agent to agent | Must I stop, and tell the agents I delegated to? | Agent protocols and proposals such as [DELEGATION-REVOCATION] |
| Platform to its own agent | How is the agent itself stopped? | The platform's own controls |

The three complement each other. A Relying Party that has been told of a stop refuses the agent
whether or not the other two worked.

### 1.1. Scope

This document covers:

- the roles that take part in stopping an agent across organisations (Section 3);
- the layers at which an agent can be stopped (Section 4);
- a reference flow from the decision to stop to the evidence that it happened (Section 5);
- which existing event carries which stop measure (Section 6);
- requirements on deployments that claim to follow this framework (Section 7);
- who may stop what (Section 8).

### 1.2. Non-Goals

This document does not:

- define new event types, claims or subject identifier formats [RFC9493]. Where a need is found, it is
  listed in Appendix A for the profile that should address it;
- define how a model operator stops its own inference or service (layer L0);
- define how an external authority, such as a regulator, delivers an order to an operator
  (layer L4). [MLE] Section 4.12 covers how such an order is reflected in events once received;
- decide when an agent should be stopped. That is a policy decision for the parties concerned;
- make any party enforce a stop. A relying party that does not take part is not reached.

### 1.3. Notational Conventions

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT",
"RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as
described in BCP 14 [RFC2119] [RFC8174] when, and only when, they appear in all capitals, as
shown here. In this document they state what a deployment does to follow the framework; they
add no requirement to the profiles it composes.

## 2. Terminology

**Agent**: an AI workload that acts with some autonomy on behalf of a principal, identified by a
workload identity [WIMSE-ARCH].

**Mandate**: a standing grant of authority from a principal to an agent, as defined in [MLE].

**Stop**: any change that reduces what a relying party accepts from or on behalf of an agent.
Stops are graduated (Section 6): restriction, suspension and revocation.

**Suspension**: a reversible stop. The relying party keeps the state needed to resume.

**Revocation**: a terminal stop. Authority, once revoked, is restored only by a new grant.

**Stop Initiator**: the party that decides a stop is needed (Section 3).

**Issuer**: the party authoritative for an object that can be stopped: the trust domain that
issued an agent's credential, or the authority that issued a mandate.

**Relying Party**: any service that accepts an agent's credentials, actions, proposals or
mandated authority. Relying parties are where stops are enforced.

**Transmitter, Receiver, Stream**: as defined in [SSF].

**Consequential action**: an action whose effect a relying party cannot readily reverse, such as
a payment, a signed contract, a deletion or a physical operation.

## 3. Roles

A stop involves up to five roles. One organisation may hold several of them.

| Role | Does | Typically |
| --- | --- | --- |
| Stop Initiator | Decides that an agent, a set of agents or a pattern of use must be restricted, suspended or stopped | The model operator's or agent platform's own safety function; a principal; an administrator; an external authority |
| Model Operator | Serves the model the agent uses, through an API or hosted service; stops inference and its own credentials (L0, L1) | An AI developer or cloud AI service |
| Agent Platform | Runs the agent; is the SSF Transmitter for the workload credentials and mandates it issues | The deploying organisation, or a hosted agent service |
| Relying Party | Accepts the agent's credentials and authority; is the SSF Receiver; enforces the stop | Any counterparty service: commerce, payments, SaaS, infrastructure |
| Verifier | Checks afterwards that a stop was signalled, received and applied, or that an action followed a stop; its findings are advisory (Section 8.2) | The initiator itself, a customer, an insurer, an auditor or a regulator |

The Transmitter for an object is always its Issuer (Section 8), not simply whoever runs the agent.
An Agent Platform is usually the Issuer of its agents' credentials. It is the Issuer of their
mandates only where it grants them itself. Where a mandate was granted elsewhere, for example at a
customer's authorization server, that service is the Issuer and Transmitter for the mandate.

The Model Operator and the Agent Platform are the same organisation when a model operator also
hosts the agent. The two-party case (Agent Platform and Relying Party only) is the simplest
complete deployment of this framework.

## 4. Control Layers

An agent can be stopped at five layers. Only L1 to L3 cross organisational boundaries, and only
they are the subject of this framework.

| Layer | Stops | Mechanism | In scope |
| --- | --- | --- | --- |
| L0 Inference | The model itself | Operator-internal controls | No |
| L1 Access and credential | The agent's credentials and the workload as a whole | [WISE]; [CAEP] and [RISC] for human sessions and accounts | Yes |
| L2 Authority | What the agent is allowed to do, independent of its credentials | [MLE] | Yes |
| L3 Evidence | Proof that a stop was signalled, received and applied | Signed SETs [RFC8417], delivery acknowledgement [RFC8935] [RFC8936], transparency services [SCITT-ARCH], verifiers' findings [AMEP-EVENTS] | Yes |
| L4 Order intake | Delivery of an external order to an operator | None standardised | No |

L1 and L2 are independent. An agent whose credential is valid may have no authority left (L2
stop, L1 unchanged), and an agent may need to be stopped entirely regardless of its mandates (L1
stop). A stop of an agent that holds mandates SHOULD use L2 where the intent is to end what the
agent may do, so that the agent's other legitimate uses of its identity are unaffected.

## 5. Reference Flow

The flow below follows one suspension from decision to evidence. Section 7 states the
requirements behind each step.

1. **Establish.** When a Relying Party first accepts an agent, it verifies the agent's workload
   identity and, where presented, its mandate. It then adds the agent as a subject of
   its SSF Stream from each Issuer's Transmitter (the credential's and the mandate's), using SSF
   subject management. Where the mandate was delegated from another organisation's, it does the
   same for the agents and Issuers above it in the chain. From this point the Relying Party will learn of stops.
2. **Decide.** A Stop Initiator decides that a stop is needed, and at which layer and scope.
3. **Stop at source.** Where the Model Operator is involved, it applies L0 measures and stops
   the credentials it issued. It notifies each affected Agent Platform with events about the
   objects it is the Issuer of.
4. **Signal.** Each Issuer resolves which of the agents and mandates it issued are affected and,
   as Transmitter, sends the events of Section 6 to every Relying Party subscribed to them. All
   SETs arising from one decision share one SET `txn` value [RFC8417].
5. **Enforce.** Each Relying Party, on receipt, stops accepting what the event withdraws, holds
   consequential actions in flight, and acknowledges delivery.
6. **Record.** Transmitters retain each SET with its acknowledgement; Relying Parties retain each
   SET with the time they applied it.
7. **Conclude.** The Issuer later resumes (`mandate-resumed`, `workload-enabled`) or makes the
   stop final (`mandate-revoked`, `credential-revoked`). Relying Parties confirm status before
   restoring anything (Section 7.4).

```
 Stop Initiator
      |  decision
      v
 Model Operator --(L0: stop inference; L1: stop own credentials)
      |  events about objects it issued
      v
 Agent Platform or other Issuer --(resolve affected agents and mandates)
      |  WISE / MLE SETs, one shared txn
      v
 Relying Parties --(refuse; hold consequential actions; acknowledge)
      |  acknowledgements, retained SETs
      v
 Verifier
```

## 6. Stop Measures and Their Signals

Stop measures are graduated. The table maps each measure to the existing event that carries it.
A deployment SHOULD use the least drastic measure that addresses the risk, and SHOULD prefer
reversible measures while facts are unconfirmed.

| Measure | Effect at the Relying Party | Signal | Layer |
| --- | --- | --- | --- |
| Restrict | Accept less: fewer actions, lower limits, shorter validity | MLE `mandate-rotated`, `change_class: narrowed` | L2 |
| Suspend authority | Accept nothing under the mandate, and its descendants for a cascade, until resumed | MLE `mandate-suspended` | L2 |
| Suspend agent | Accept nothing from the workload until re-enabled | WISE `workload-disabled` | L1 |
| Revoke authority | End the mandate permanently | MLE `mandate-revoked` | L2 |
| Revoke credential | Reject the credential | WISE `credential-revoked` | L1 |
| Report misuse | Evaluate pending actions; no automatic effect | MLE `mandate-violation-detected`; WISE `anomalous-behavior-detected` | L1, L2 |
| End human sessions | End sessions of human users of an affected service | CAEP `session-revoked`; RISC account events | L1 |
| Resume | Restore exactly what a suspension removed | MLE `mandate-resumed`; WISE `workload-enabled` | L1, L2 |

Measures that change neither credentials nor authority, such as throttling an operator's
inference rate or moving an operation to an earlier model version, are not signalled by this
framework. Where such a change affects whether a mandate should continue, the Issuer decides and
signals the result as a restriction or suspension.

A stop aimed at a pattern of use rather than a named account or agent (for example, all agents
using a capability in a particular way) has no subject of its own in SSF. The Issuer resolves the
pattern to the agents and mandates it covers, and signals each.

### 6.1. Stops Triggered by Account Recovery

An attacker who takes over a principal's account, for example through account recovery, can grant
mandates to an agent. Those mandates remain in force at other organisations after the account is
returned to its owner, because nothing about the agent or its credentials changed. Account
recovery is therefore a reason to stop an agent even though the agent itself did nothing wrong.

Where the Issuer of a mandate receives recovery outcome events about the principal, such as those
proposed in [RECOVERY-EVENTS], it SHOULD:

| Recovery outcome | Issuer's action on the principal's mandates | Signal |
| --- | --- | --- |
| Granted or completed | Apply stricter checks to new mandates for a period set by local policy | None |
| Contested | Suspend mandates granted since the recovery began, pending a decision | MLE `mandate-suspended`, reason `pending_review` |
| Reversed | Revoke mandates granted between completion and reversal; review changes made to older ones in that interval | MLE `mandate-revoked` |
| Cancelled, or a contest settled in the account holder's favour | Lift any suspension placed for this recovery | MLE `mandate-resumed` |

The recovery event itself is not passed on to Relying Parties. They learn only that a mandate
changed.

## 7. Requirements

These requirements apply to a deployment that claims to follow this framework. They add nothing
to the composed profiles; they say which of those profiles' options this purpose needs.

### 7.1. Stream Establishment

- A Relying Party MUST verify an agent's workload identity, and SHOULD verify any mandate the
  agent presents, before accepting a consequential action from it.
- A Relying Party MUST add the agent as a subject of a Stream from the Transmitter authoritative for
  its credential, and from the Transmitter authoritative for each mandate it relies on (Section 8),
  before accepting a consequential action, or MUST treat its reliance on that agent as unprotected
  by this framework. The subject is the agent in both cases; [MLE] events name the mandate in
  their payload.
- Where a mandate it relies on was delegated from another Issuer's mandate, a Relying Party SHOULD
  verify the chain, and SHOULD subscribe in the same way to the agents and Issuers above it, so that
  it learns of a stop at the top directly (Section 8.1).
- A Transmitter that issues credentials or mandates to agents acting outside its own trust
  domain SHOULD offer SSF Streams to Relying Parties for those subjects, with the event types of
  Section 6 available.

### 7.2. Transmitters

- A Transmitter MUST deliver every stop event for a subject to every Receiver with that subject
  in its Stream, whatever its other disclosure policy ([MLE] Section 4.11.4).
- All SETs arising from one stop decision SHOULD carry the same SET `txn` value, across event
  types and across Receivers.
- For a cascade, a Transmitter SHOULD emit events only once the whole cascade is committed, so no
  Receiver sees a stopped parent with apparently live descendants ([MLE] Section 4.6).
- A Transmitter SHOULD retry delivery of an unacknowledged stop event according to the delivery
  method in use, and SHOULD retain each stop event with its acknowledgement status (Section 7.5).
- Where a stop carries out an order from outside the Issuer's trust domain, the Transmitter
  follows [MLE] Section 4.12, including carrying the `order` claim.

### 7.3. Agent Platforms

- An Agent Platform MUST be able to determine, for a stop it receives or decides, which of its
  agents and mandates it affects, including mandates delegated to sub-agents it issued.
- Where it cannot determine whether a mandate is affected, it MUST treat the mandate as affected.
- An Agent Platform that receives a stop from a Model Operator about an object the Model Operator
  issued MUST NOT forward that event as its own; it signals the consequences for the objects it
  issued (Section 8).

### 7.4. Relying Parties

On receiving a valid stop event from the Transmitter authoritative for its subject, a Relying
Party:

- MUST stop accepting what the event withdraws, from the event's `effective_at` or immediately,
  without first fetching or confirming anything ([MLE] Section 5.9);
- SHOULD hold, rather than complete, a consequential action already in progress under the
  stopped credential or mandate, and MAY abort it where holding is impractical;
- MUST acknowledge delivery as the delivery method requires;
- SHOULD report continued attempts to act under a stopped mandate to the Issuer, as
  `ended_mandate_use` evidence, by whatever channel the parties have (Appendix A);
- MUST NOT restore anything on a resumption event alone after a suspension for an unconfirmed
  compromise or an external order, and SHOULD otherwise confirm status with the Issuer before
  restoring ([MLE] Section 4.8).

A Relying Party MUST treat loss of contact as a risk, not as a clean bill of health. Where its
Stream from an Issuer fails SSF stream verification, or has been paused or disabled, for longer
than its local policy allows, it SHOULD confirm the status of an agent's credentials and
mandates by an authoritative pull mechanism (for example [STATUS-LIST] or the mandate's
`scope_ref`) before accepting a consequential action from that agent.

Where that confirmation is needed and cannot be obtained, for example because the Issuer has ceased
to operate, the Relying Party MUST NOT accept a consequential action from that agent. Nobody is left to send a
stop, so silence cannot be read as permission. For the same reason, Issuers SHOULD give credentials
and mandates an expiry.

Stream silence, as used here, is the loss of the event channel from an Issuer. It is distinct
from the silence of an agent or its host, meaning the absence of the agent's own liveness
evidence, which is the subject of [LIVENESS] (requirement R11 there). Neither implies the other:
a healthy Stream says nothing about whether an agent is still running, and a running agent says
nothing about whether stop events can reach the Relying Party.

### 7.5. Evidence

- A Transmitter SHOULD retain, for each stop event: the SET as signed, the Receiver it was
  addressed to, and whether and when delivery was acknowledged.
- A Relying Party SHOULD retain each stop event it received and the time it applied it.
- Records MAY be registered with a transparency service [SCITT-ARCH] to make them tamper-evident.
- Retained records show that a stop was signalled and received. They do not show that it was
  enforced. A verifier's finding that an action followed a stop [AMEP-EVENTS] is evidence that the
  stop was not enforced there. The absence of such a finding is not evidence that it was: that
  would need a complete record of the agent's actions, from a party other than the agent. Evidence that the agent itself, and any sub-agents it
  started, stopped running is the subject of agent liveness work [LIVENESS].

## 8. Who May Stop What

The authority to stop follows the authority to issue:

- an agent's credential and workload state are stopped by the trust domain that issued the
  credential;
- a mandate is stopped by the authority that issued it, or by the authority that issued a mandate it
  was delegated from (Section 8.1);
- a human session or account is stopped by the identity provider responsible for it.

A Relying Party MUST act on a stop event only when it comes from a Transmitter it has configured
as authoritative for that subject (Section 7.1), or for a mandate above it (Section 8.1). A party
that is neither, but has reason to stop an agent, such as a Model Operator that is not the agent's platform, or any third party that
detects misuse, does not send events about objects it did not issue. It does one of:

- stop what it does control (its own inference, its own credentials), and inform the Issuer;
- ask the Issuer to stop, which the Issuer may do as a suspension with reason
  `reported_compromise` or `reported_violation` while it investigates ([MLE] Section 4.7).

This rule keeps a stop authenticated end to end: every event a Relying Party acts on is signed by
the party entitled to withdraw what it withdraws. It also confines the damage a compromised or
malicious party can do to the objects that party issued and what was delegated from them.

### 8.1. Stops Across Delegated Mandates

Suppose company A authorises its agent to buy parts. A's agent delegates to an agent of company B,
under a mandate B issues, and B's agent places an order with a supplier. A then cancels the
purchase.

The supplier MUST stop accepting B's agent for that work when it receives A's stop, without waiting
for B, if it knows that B's mandate was delegated from A's. B's agent was acting only because A
allowed it. Otherwise a slow or unwilling intermediary would keep alive an authority that its source
has withdrawn.

- A's stop reaches only what was delegated from A's mandate. It has no effect on B's agent's work for
  anyone else.
- A can lift only a suspension that A placed.
- A supplier that does not know of A cannot act on A's stop. B therefore MUST signal the consequences
  for the mandates it issued when it learns that A's mandate has stopped (Section 9.4).

### 8.2. Findings From Verifiers

A Verifier may send events of its own, for example that an action fell outside the authority
delegated for it [AMEP-EVENTS]. Such an event is a finding, not a stop. A Relying Party MAY use it
in its own decisions about pending actions, but MUST NOT treat it as a suspension or revocation,
because the Verifier did not issue the agent's credential or mandate. The Issuer, on receiving the
finding, decides whether to stop the agent, and signals that with the events of Section 6.

A finding SHOULD carry a reference to evidence that the recipient can check independently. The
Issuer SHOULD use suspension rather than revocation while it checks.

### 8.3. Reports From Relying Parties

A Relying Party that reports misuse to the Issuer (Section 7.4) can be mistaken, or can have its own
reasons to want an agent stopped. It could refuse legitimate actions and then report the agent for
repeating them. An Issuer SHOULD check a report against its own records of the agent's actions.
Until it has done so, or has consistent reports from unrelated Relying Parties, it SHOULD limit any
stop to what the agent does at the reporting party.

## 9. Security Considerations

### 9.1. False Stops

Stop events are acted on without confirmation (Section 7.4), so a forged or mistaken stop causes
a refusal of service. This is the intended trade-off: a false stop refuses legitimate actions,
while a missed stop permits illegitimate ones, possibly irreversible ones. The framework limits
false stops by:

- authenticating every event to the Issuer of its subject (Section 8), using SSF's signed SETs
  and stream configuration;
- preferring suspension to revocation while facts are unconfirmed, so a mistaken stop can be
  undone (Section 6);
- keeping stops scoped to the objects named, so a stop of one mandate does not reject the agent's
  credential or other mandates ([MLE] Section 5.4).

A compromised Transmitter can still stop everything it is authoritative for. Relying Parties
SHOULD watch for stop volumes far outside an Issuer's normal pattern and MAY confirm such stops
out of band before treating them as revocations, while still honouring them as suspensions.

### 9.2. Relaxing Signals

Resumption, re-enabling and widening restore or add authority. They are subject to the stricter
rules of [MLE] Section 5.9: a Relying Party never accepts more on the strength of an event alone
where an unconfirmed compromise or an external order was involved.

### 9.3. Replay, Ordering and Missed Events

Receivers MUST validate `iat` and track `jti` to detect replay [RFC8417], and MUST order state
changes per subject by `event_timestamp` as the composed profiles require. A missed stop is the
most dangerous failure in this framework; Section 7.4's treatment of unhealthy Streams is the
main mitigation.

### 9.4. Incomplete Cascades

An Issuer can signal only the mandates it knows of. Where a sub-agent's mandate was issued by
another organisation, a stop at the top takes effect in one of two ways: the Relying Party knows the
chain and applies the stop itself (Section 8.1), or the other organisation receives the parent's
events and signals the stop of its own mandate. If neither holds, the stop does not reach that
Relying Party. Deployments that allow delegation across organisations SHOULD require every
organisation that issues a delegated mandate to subscribe to the events of the mandate above it.

### 9.5. Enforcement Outside the Agent

The framework does not rely on the agent, or the model behind it, cooperating with a stop.
Enforcement happens at Relying Parties, which the agent does not control. An agent that ignores
or resists a stop is refused at its next action, and its attempts become evidence (Section 7.4).
This property holds only at Relying Parties that take part.

Enforcement can also be placed in front of the agent, at a point its platform controls. [TRAIL]
describes one such design, in which an edge outside the agent stops actions on a published hold.
That approach covers what passes through the edge; this framework covers what other organisations
accept.

### 9.6. Denial of Service by Volume

A stop that cascades to many mandates produces many events. Receivers SHOULD perform the cheap
checks (subject match, `txn` correlation, cascade root) before expensive processing, as [MLE]
Section 5.3 recommends.

## 10. Privacy Considerations

Stop events reveal that something went wrong with a named agent, and may reveal its principal.

- Event payloads SHOULD carry identifiers and structured reasons, not incident details. Incident
  reports and orders often have their own confidentiality obligations.
- The principal behind a mandate SHOULD be disclosed only to Relying Parties that need it, using
  pairwise identifiers where possible ([MLE] Section 6).
- Retained evidence (Section 7.5) SHOULD be kept only as long as its purpose requires, unless a
  legal preservation obligation applies.

## 11. Known Limits

- **Participation is voluntary.** A Relying Party that does not subscribe, or ignores events, is
  not stopped.
- **Acknowledgement is not enforcement.** Delivery evidence shows receipt only. Evidence of
  enforcement comes from Relying Parties' own records (Section 7.5), and evidence that the agent
  stopped running from liveness mechanisms [LIVENESS].
- **Self-hosted models.** An agent running on model weights outside any operator is reached only
  where it uses credentials and mandates that Relying Parties check.
- **Order intake (L4)** is not addressed.

## 12. References

### 12.1. Normative References

[RFC2119] Bradner, S., "Key words for use in RFCs to Indicate Requirement Levels", BCP 14,
RFC 2119, March 1997, <https://www.rfc-editor.org/rfc/rfc2119>.

[RFC8174] Leiba, B., "Ambiguity of Uppercase vs Lowercase in RFC 2119 Key Words", BCP 14,
RFC 8174, May 2017, <https://www.rfc-editor.org/rfc/rfc8174>.

[RFC8417] Hunt, P., Ed., Jones, M., Denniss, W., and M. Ansari, "Security Event Token (SET)",
RFC 8417, July 2018, <https://www.rfc-editor.org/rfc/rfc8417>.

[SSF] Tulshibagwale, A., et al., "OpenID Shared Signals Framework Specification 1.0", 2025,
<https://openid.net/specs/openid-sharedsignals-framework-1_0.html>.

[CAEP] Cappalli, T. and A. Tulshibagwale, "OpenID Continuous Access Evaluation Profile 1.0",
2025, <https://openid.net/specs/openid-caep-1_0.html>.

[WISE] Lombardo, J., et al., "OpenID WISE Profile Specification 1.0", draft 04, OpenID Foundation Shared Signals Working Group, work in progress, <https://openid.github.io/ssf-wise-profile/events-rework/>.

[MLE] Sato, T., "Mandate Lifecycle Events (MLE)", revision of 31 December 2026,
<https://github.com/soosproject/MLE>.

### 12.2. Informative References

[RISC] Scurtescu, M., et al., "OpenID RISC Profile Specification 1.0", 2025,
<https://openid.net/specs/openid-risc-1_0-final.html>.

[RFC8935] Backman, A., Ed., Jones, M., Ed., Scurtescu, M., Ansari, M., and A. Nadalin,
"Push-Based Security Event Token (SET) Delivery Using HTTP", RFC 8935, November 2020,
<https://www.rfc-editor.org/rfc/rfc8935>.

[RFC8936] Backman, A., Ed., Jones, M., Ed., Scurtescu, M., Ansari, M., and A. Nadalin,
"Poll-Based Security Event Token (SET) Delivery Using HTTP", RFC 8936, November 2020,
<https://www.rfc-editor.org/rfc/rfc8936>.

[RFC9493] Backman, A., Ed., Scurtescu, M., and P. Jain, "Subject Identifiers for Security Event
Tokens", RFC 9493, December 2023, <https://www.rfc-editor.org/rfc/rfc9493>.

[WIMSE-ARCH] Salowey, J., Rosomakho, Y., and H. Tschofenig, "Workload Identity in a Multi
System Environment (WIMSE) Architecture", 2026,
<https://datatracker.ietf.org/doc/draft-ietf-wimse-arch/>.

[SCITT-ARCH] Birkholz, H., et al., "An Architecture for Trustworthy and Transparent Digital
Supply Chains", work in progress,
<https://datatracker.ietf.org/doc/draft-ietf-scitt-architecture/>.

[STATUS-LIST] Looker, T., Bastian, P., and C. Bormann, "Token Status List (TSL)",
draft-ietf-oauth-status-list, work in progress,
<https://datatracker.ietf.org/doc/draft-ietf-oauth-status-list/>.

[AMEP-EVENTS] Titus Selvaraj, S., "SSF profile for AMEP events: strawman, draft 0",
29 December 2026, <https://github.com/stafordtituss/amep/pull/304>.

[DELEGATION-REVOCATION] Nandakumar, S. and C. Jennings, "Security Events for Revocation of Agent
Delegations", draft-nandakumar-oauth-delegation-revocation, work in progress,
<https://datatracker.ietf.org/doc/draft-nandakumar-oauth-delegation-revocation/>.

[RECOVERY-EVENTS] Enudeme, U., "OpenID Recovery Events", individual draft 01, 8 December 2026,
<https://trustaige.github.io/openid-recovery-events/>.

[TRAIL] Nassar, K., Nandakumar, S., and C. Jennings, "TRAIL: Tamper-evident Records for Agent
Interactions and Liveness", draft-nassar-agentproto-trail, work in progress,
<https://datatracker.ietf.org/doc/draft-nassar-agentproto-trail/>.

[LIVENESS] Sato, T., "Agent Liveness: Problem Statement and Requirements",
draft-sato-agent-liveness-problem, work in progress,
<https://datatracker.ietf.org/doc/draft-sato-agent-liveness-problem/>.

## Appendix A. Open Questions

These are needs the framework found that belong to the composed profiles or to the working group.

- **Use-pattern subjects.** Stops may target a pattern of use. Should SSF define a subject format
  for it, or is resolution by the Issuer (Section 6) the right boundary?
- **Upstream reports.** Relying Parties see continued use of a stopped mandate first, but SSF
  Streams flow toward them. Should this framework recommend a reverse Stream, from Relying Party
  to Issuer, for misuse reports? If so, what should a report contain so that the Issuer can check it
  (Section 8.3)?
- **Shared `order` claim.** WISE events can also carry out external orders. Should the `order`
  claim of [MLE] be defined once for WISE and MLE?
- **Stream health.** Section 7.4 relies on SSF stream verification to detect a silent Stream.
  Is a recommended verification interval for Streams carrying stop events needed?
- **Matching a recovery to mandates.** Section 6.1 needs the time at which a recovery completed, to
  find the mandates granted since. An Issuer whose Stream began later does not have it. Should
  [RECOVERY-EVENTS] carry the completion time in its reversed event?
- **Knowing the chain.** Section 8.1 depends on the Relying Party knowing which mandate another was
  delegated from. How should it learn this without exposing more of the chain than it needs?
- **An Issuer or principal that no longer exists.** Section 7.4 covers an Issuer that cannot be
  reached. A principal, such as a company, can also cease to exist while its Issuer still operates.
  Which source should tell the Issuer, or the Relying Party?

## Appendix B. Document History

**-00, 31 December 2026**: first numbered version. Separates three paths a stop can take
(Section 1). States that the Transmitter for a mandate is its Issuer, which may not be the Agent
Platform (Sections 3 and 5). Corrects Stream subjects: the subject is the agent, not the mandate
(Sections 5 and 7.1). Adds stops across delegated mandates (Section 8.1), stops triggered by account
recovery (Section 6.1), verifiers' findings (Section 8.2), reports from Relying Parties (Section
8.3), and an Issuer that cannot be reached (Section 7.4). Adds references to agent liveness work
[LIVENESS] and [TRAIL], and distinguishes Stream silence from the silence of an agent's host
(Section 7.4). Removes the reference to revocation closure.

**pre-00, 1 December 2026**: initial discussion draft.
