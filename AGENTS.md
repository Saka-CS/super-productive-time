## Vault safety (hard rule)

- **Never modify a real Obsidian vault.** No writes of any kind: no notes, templates, attachments, `.obsidian` config, plugin folders, or plugin data. This includes `/home/saka/Documents/Obsidian` and any other vault a person actually uses.
- **Reading is allowed** when a task needs facts (vault layout, plugin config, templates, note contents).
- **All writes happen in test vaults** created for that purpose — disposable copies, skeleton vaults, or fixture trees under `/tmp/opencode/` or the repo. Installing, configuring, and exercising plugins is allowed there.
- If a task appears to require a write to a real vault, stop and ask the person to perform it themselves.
- Super Productivity's data is likewise **read-only**: never modify its data directory, backups, or sync settings.

## Agent skills

### Issue tracker

Issues and specs live as GitHub issues in `Saka-CS/super-productive-time` (`gh` CLI); a spec is a parent issue with its tickets as sub-issues. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical roles mapped 1:1 to their own names (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. See `docs/agents/domain.md`.

## Release status: unpublished (no compatibility burden)

- **This plugin has not been published.** There are no users, so there is no installed base to protect.
- **Never weigh existing notes or data when considering a breaking change.** Do not add migrations, compatibility shims, legacy-key handling or "leave old blocks byte-identical" rules for the sake of notes, snapshots or settings that already exist. Choose the design that is right on its own; the owner's vault and snapshot are rebuilt or fixed by hand.
- This rule does not relax **Vault safety** above: never write to a real vault.
