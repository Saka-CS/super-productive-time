# Does Obsidian Sync carry plugin `data.json` by default?

Researched 2026-12-19. Context: whether the hours snapshot could move from the vault file
`super-productive-time/snapshot.json` into plugin data (`loadData`/`saveData`), against
[ADR-0002](../adr/0002-rendering-reads-a-derived-snapshot.md).

## Question

Do Obsidian Sync users commonly leave plugin settings (`.obsidian/plugins/<id>/data.json`)
unsynced? What are the defaults, and how do other sync methods treat `.obsidian`?

## Short answer

- **Yes, plugin data is off by default in Obsidian Sync.** The official docs list the default
  vault-configuration toggles, and the two community-plugin toggles are not among them. The docs
  say you must "manually enable" them. The toggles are **per device**, so a phone needs them
  turned on separately.
- When "Installed community plugins" is on, a plugin's `data.json` does travel. Obsidian
  provides `Plugin.onExternalSettingsChange` (API 1.5.7) for the case where Sync rewrites it.
- **Catch:** a `.json` file in the vault (today's snapshot) is an "other" file type. The FAQ
  says other files are also outside Sync's default set. So the current design also seems to need
  a non-default toggle ("Sync all other types"). The official pages disagree with each other on
  this point (see Open points).
- Anecdotally, many users deliberately keep plugins unsynced between desktop and mobile.
  Remotely Save skips `.obsidian` by default. Folder-level tools (iCloud, Syncthing, OneDrive,
  git) carry it unless the user excludes it.

## Findings

### 1. Default toggle states and per-device scope

- Official "Sync settings and selective syncing" page
  ([source](https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Sync%20settings%20and%20selective%20syncing.md),
  published at https://help.obsidian.md/sync/settings):
  - Default **vault configuration sync**: "Other file types, Main settings, Appearance, Themes
    and snippets, Hotkeys, Active core plugin list, Core plugin settings."
  - "To sync community plugins, manually enable **Active community plugin list** and
    **Installed community plugin list**." So both are **off by default**. The same sentence
    appears in the 2024 revision of the page
    ([source](https://github.com/obsidianmd/obsidian-help/blob/19cf7bebc9fee6db7af510bd89cde901ac66443c/en/Obsidian%20Sync/Select%20files%20and%20settings%20to%20sync.md)).
  - "Sync settings do not sync across devices. You need to configure them separately on each
    device." The "Secondary device(s)" steps tell you to enable the same toggles on the phone.
  - Default **selective sync** file types: Images, Audio, Videos, PDFs. "To sync additional file
    types, toggle the `Sync all other types` option."
- Obsidian Headless's `ob sync-config --configs` names the categories `app`, `appearance`,
  `appearance-data`, `hotkey`, `core-plugin`, `core-plugin-data`, `community-plugin`,
  `community-plugin-data`
  ([source](https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Headless%20Sync.md)).
  The page does not state Headless defaults.
- Secondary, consistent: Elastic Security Labs describes both community-plugin toggles as
  "disabled by default" and "local client-side preferences that do not propagate through sync"
  ([source](https://www.elastic.co/security-labs/threat-command/phantom-in-the-vault)).

### 2. What "Installed community plugins" carries, and its caveats

- **`data.json` is included.** Headless has a separate `community-plugin-data` category
  ([source](https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Headless%20Sync.md)).
  Elastic observed a plugin "and its data.json configuration synced automatically" once the
  toggles were on
  ([source](https://www.elastic.co/security-labs/threat-command/phantom-in-the-vault)).
  The Feed plugin relies on this: "enable Settings → Sync → Vault configuration → Installed
  community plugins" to sync its `data.json`
  ([source](https://community.obsidian.md/plugins/feed)).
  *Not verified:* no official page says in so many words that this toggle includes `data.json`.
- **Reload:** "Community plugins typically do not support hot reloading and require a restart
  when new settings are applied". On mobile "a force-quit may be required"
  ([source](https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Sync%20settings%20and%20selective%20syncing.md),
  [troubleshoot](https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Troubleshoot%20Obsidian%20Sync.md)).
  For plugin developers, the docs point to `onExternalSettingsChange`.
- **`Plugin.onExternalSettingsChange`**: "Called when the `data.json` file is modified on disk
  externally from Obsidian. This usually means that a Sync service or external program has
  modified the plugin settings." It is marked `@since 1.5.7`
  ([obsidian.d.ts](https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts)) and
  was added in v1.5.7, early access 2024-02-20
  ([CHANGELOG](https://github.com/obsidianmd/obsidian-api/blob/master/CHANGELOG.md)).
- **Conflicts:** Markdown is merged with diff-match-patch, and other files use "last modified
  wins". "For conflicts in Obsidian settings, such as plugin settings, Obsidian Sync merges the
  JSON files. It applies keys from the local JSON on top of the remote JSON"
  ([source](https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Troubleshoot%20Obsidian%20Sync.md)).
  *Not verified:* whether that merge is top-level only or deep.
- **Size:** the Standard plan caps files at 5 MB and Plus at 200 MB
  ([source](https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Sync%20settings%20and%20selective%20syncing.md)).
- **Known rough edges (anecdotal):** plugin settings changes sometimes do not show up on the
  other device until a restart or "refresh community plugins". This was reported in 2024 and
  still reported in 2026
  ([forum](https://forum.obsidian.md/t/plugin-installations-and-changes-to-plugin-settings-do-not-always-sync-between-devices/85937)).

### 3. How common is "plugin data not syncing"? (anecdotal unless noted)

- No usage statistics exist publicly. Not verified either way.
- **Structural (official):** the toggles are off by default and per device, so every new device
  starts without plugin sync until the user opts in
  ([source](https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Sync%20settings%20and%20selective%20syncing.md)).
- **Users opting out on purpose (anecdotal):**
  - A user turned the toggles on for desktop but not Android, because "I don't want to push the
    settings from mobile to my desktop version"
    ([forum](https://forum.obsidian.md/t/obsidian-sync-how-to-sync-only-some-community-plugins-to-mobile/62804)).
  - A user syncs plugins between two desktops but not to a tablet or phone
    ([forum](https://forum.obsidian.md/t/how-to-start-syncing-plugin-settings-without-messing-them-up/114447)).
  - A git user excludes `.obsidian/plugins` because they use different plugins on mobile
    ([dev.to](https://dev.to/dss99911/free-synchronization-of-obsidian-notes-between-desktop-and-android-devices-f1a)).
  - The "Device Extensions Switcher" plugin exists to split plugins between desktop and mobile
    ([source](https://community.obsidian.md/plugins/device-plugin-switcher)).
  - Obsidian also supports per-device config folders such as `.obsidian-mobile` (settings
    profiles), and syncing those means settings are not shared
    ([source](https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Sync%20settings%20and%20selective%20syncing.md)).
- **Plugin READMEs that tell users to enable the toggle:** Feed
  ([source](https://community.obsidian.md/plugins/feed)) and RSS Dashboard
  ([issue](https://github.com/amatya-aditya/obsidian-rss-dashboard/issues/1453)).
- **Other sync methods:**
  - iCloud, OneDrive, Google Drive, Syncthing and Git sync the vault folder, which includes
    `.obsidian` ([help](https://github.com/obsidianmd/obsidian-help/blob/master/en/Getting%20started/Sync%20your%20notes%20across%20devices.md)).
    The help suggests git-ignoring `workspace.json`
    ([help](https://github.com/obsidianmd/obsidian-help/blob/master/en/Files%20and%20folders/How%20Obsidian%20stores%20data.md)).
    Users of these tools often exclude plugins by hand (dev.to above).
  - **Remotely Save:** "By default, the plugin doesn't sync config folder … (normally
    `.obsidian` folder)". Syncing it is "an experimental feature", and modified times are
    unreliable
    ([README](https://github.com/remotely-save/remotely-save/blob/master/README.md)).

### 4. Vault files vs `data.json` for cross-device data

- **No official guidance found** on storing synced data in vault files versus `data.json`. The
  developer docs present `loadData`/`saveData` as the way to store settings
  ([Settings guide](https://github.com/obsidianmd/obsidian-developer-docs/blob/main/en/Plugins/User%20interface/Settings.md)).
  They add `onExternalSettingsChange` for Sync. The plugin guidelines say nothing on the topic.
  The SecretStorage guide tells developers to keep secrets out of `data.json`, for security
  reasons rather than sync reasons
  ([source](https://github.com/obsidianmd/obsidian-developer-docs/blob/main/en/Plugins/Guides/Store%20secrets.md)).
- **Practice is mixed (anecdotal):** Feed keeps synced state in `data.json` and asks users to
  enable plugin sync. RSS Dashboard keeps JSON data files in the vault, and its own issue shows
  those need "Sync all other types" on Obsidian Sync
  ([issue](https://github.com/amatya-aditya/obsidian-rss-dashboard/issues/1453)).

## Implications for moving the snapshot into plugin data

- **Reach on Obsidian Sync:** neither location syncs out of the box. `data.json` needs
  "Installed community plugins" on every device. A vault `.json` file probably needs "Sync all
  other types" on every device (see Open points). Users who keep plugin sync off for mobile on
  purpose would still get a vault file, but not `data.json`.
- **Reach on other methods:** folder-level sync carries both locations unless `.obsidian` or
  plugin folders are excluded, which is a common choice. Remotely Save carries a vault `.json`
  by default but not `.obsidian`. So the vault file reaches more setups.
- **Write clobbering (the biggest design risk):** today mobile never writes the snapshot
  (ADR-0002). If the snapshot shared `data.json` with settings, any `saveData` on mobile (such
  as changing a setting) would write the whole file back, stale snapshot included. Obsidian's
  JSON merge applies local keys over remote on conflict, so a phone could overwrite a newer
  desktop snapshot. Keeping the snapshot in a separate key does not help with top-level-key
  merges. A separate file under the plugin folder (not `data.json`) avoids that, but then it
  gets no `onExternalSettingsChange` and its sync behaviour is not documented.
- **Settings pollution:** `data.json` also holds the desktop backup directory path. Syncing
  that across two desktops with different paths would make them overwrite each other's settings.
  That is a separate problem, but it comes with turning plugin sync on.
- **Reload:** the snapshot in `data.json` would need an `onExternalSettingsChange` handler. Even
  so, the docs say mobile may need a force-quit before synced config applies.
- **Net:** ADR-0002's rejection reason ("plugin data is device-local in a way that is not
  guaranteed to sync") is confirmed for the defaults. Also worth recording: the vault file is
  not synced by Obsidian Sync's defaults either. The README should tell Obsidian Sync users
  which toggle to enable, whichever location is chosen.

## Open / unverified points

- **Do vault `.json` files sync on Obsidian Sync's defaults?** The official docs disagree. The
  FAQ says only notes, images and the config folder sync by default, and "other files" must be
  added ([FAQ](https://github.com/obsidianmd/obsidian-help/blob/master/en/Obsidian%20Sync/Frequently%20asked%20questions.md)).
  The settings page puts "Other file types" in the default vault-configuration list. A test in
  a throwaway vault with a fresh remote vault would settle it.
- No official page says in exact words "Installed community plugins includes `data.json`".
  This is inferred from Headless's `community-plugin-data` category and from observed
  behaviour.
- Whether the settings JSON merge is shallow or deep.
- No data on what share of users enable plugin sync.
