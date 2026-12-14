# Cross-Domain Agent Suspension and Revocation Framework

How to stop an AI agent everywhere it does business, not just inside the organisation that runs
it, using the OpenID Shared Signals Framework (SSF).

**Draft:** draft-sato-ssf-agent-suspension-framework-00 (14 December 2026): [HTML](draft-sato-ssf-agent-suspension-framework-00.html) · [text](draft-sato-ssf-agent-suspension-framework-00.txt) · [XML](draft-sato-ssf-agent-suspension-framework-00.xml) · [Markdown source](draft-sato-ssf-agent-suspension-framework.md)
**Status:** Discussion draft, intended for the OpenID Shared Signals Working Group. Not adopted by any working group.

## The problem

An organisation can stop an AI agent inside its own systems. It has no standard way to stop the
agent where the agent acts in other organisations' systems, using credentials and delegated
authority those systems accept. Today those parties find out by email, phone or status page, if
at all.

## The approach

This framework adds no new protocol. It shows how existing SSF profiles combine to do the job:

- **SSF** carries signed security events between organisations in real time.
- **WISE** stops the agent itself: disable the workload, revoke its credentials.
- **MLE** ([Mandate Lifecycle Events](https://github.com/soosproject/MLE)) stops what the agent is allowed to do: suspend, resume or revoke its mandate, even while its identity stays valid.
- **CAEP / RISC** cover the human sessions and accounts involved.

The stop is enforced by the services that rely on the agent, outside anything the agent or its
model controls. Signed events and delivery acknowledgements show who was told, and when.

## Help wanted

Comments and contributions are especially welcome from:

1. **Implementers** who already run SSF Transmitters or Receivers.
2. **Relying parties**: operators of services that accept agents' credentials or authority (payments, commerce, SaaS, infrastructure). You are where a stop takes effect.
3. **Agent platforms and model providers** who need to stop agents they run or serve.
4. **Security reviewers**, above all on false or malicious stops (Sections 8 and 9.1).

The open questions are in Appendix A of the draft. Please open an issue for each point, one point
per issue. See [CONTRIBUTING.md](CONTRIBUTING.md) for how contributions are credited, and
[NOTICE.md](NOTICE.md) for copyright and the OpenID Foundation IPR terms.

## Related work

- [OpenID Shared Signals Framework](https://openid.net/specs/openid-sharedsignals-framework-1_0.html)
- [OpenID WISE Profile](https://openid.github.io/ssf-wise-profile/events-rework/)
- [Mandate Lifecycle Events (MLE)](https://github.com/soosproject/MLE)
- [Agent Liveness: Problem Statement and Requirements](https://github.com/TomSatoGH/agent-liveness): the companion draft on showing that a stopped agent actually stopped running

## Contact

Tom Sato, MyAuberge K.K. · tomsato@myauberge.jp · [LinkedIn](https://www.linkedin.com/in/tomsato/)
