# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the label strings used in this repo's local-markdown issue tracker.

| Canonical role    | Our label         | Meaning                                  |
| ----------------- | ----------------- | ---------------------------------------- |
| `needs-triage`    | `needs-triage`    | Maintainer needs to evaluate this issue  |
| `needs-info`      | `needs-info`      | Waiting on reporter for more information |
| `ready-for-agent` | `ready-for-agent` | Fully specified, ready for an AFK agent  |
| `ready-for-human` | `ready-for-human` | Requires human implementation            |
| `wontfix`         | `wontfix`         | Will not be actioned                     |

On a local tracker the label lives in the issue file's `Status:` line, e.g. `Status: ready-for-agent`. When a skill says "apply the AFK-ready triage label", write that role's string there.

Edit the "Our label" column to match whatever vocabulary you actually use.
