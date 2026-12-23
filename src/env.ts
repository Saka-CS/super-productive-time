// The engine's environment contract.
//
// `createEngine(env)` receives one object. The adapter builds it from Obsidian,
// and tests build the same object by hand. Getters are functions because the
// values are live: the settings tab mutates the plugin settings object in
// place, and the engine reads no other plugin.

import type moment from 'moment';
import type { PluginSettings } from './settings.ts';

/** The moment library itself, as opposed to one moment. */
export type MomentLibrary = typeof moment;

/** Vault paths are vault-relative, forward slashes, no leading slash. */
export interface VaultAdapter {
  /** Resolves to the file's text, or null when the file does not exist. */
  read(path: string): Promise<string | null>;
  /**
   * Replaces the file's content; creates the file when absent. Used for new
   * notes, where there is no prior content to race against.
   */
  write(path: string, data: string): Promise<void>;
  /**
   * Atomically rewrites an existing file: reads the latest text, applies
   * `transform`, and writes the returned text. Resolves to the new text, or
   * null when the file no longer exists. It never creates a file. Used for
   * every existing-note write, so a concurrent change is re-checked against
   * the latest bytes instead of overwriting them.
   */
  process(path: string, transform: (data: string) => string): Promise<string | null>;
  exists(path: string): Promise<boolean>;
  /** Idempotent: creating an existing folder is not an error. */
  createFolder(path: string): Promise<void>;
  /** All file paths under `prefix` (recursive). Reserved for backfill and bulk refresh. */
  list(prefix: string): Promise<string[]>;
}

/**
 * The hours snapshot's own file. The engine reads and writes the snapshot
 * only through this capability and never through `vault`; the adapter alone
 * decides where the file lives.
 */
export interface SnapshotFile {
  /** where the file lives, as shown to the person */
  path: string;
  /** Resolves to the file's text, or null when the file does not exist. */
  read(): Promise<string | null>;
  /** Writes the whole file, creating any missing parent folder first. */
  write(text: string): Promise<void>;
}

/** What a file's stat reports; a time that is not a positive number counts as none. */
export interface FileStats {
  mtimeMs: number;
}

/** One backups directory. */
export interface BackupsCapability {
  /** backup filenames, not paths */
  list(): Promise<string[]>;
  /** raw JSON text */
  read(name: string): Promise<string>;
  /** Optional: when absent, backups are ordered by filename. */
  stat?: (name: string) => Promise<FileStats>;
}

/** The local profile backup detection looks through. */
export interface DiscoveryCapability {
  /** `linux`, `darwin`, `win32` or another Node platform name */
  platform: string;
  /** the person's home directory */
  home: string;
  /** environment-variable map */
  env: Record<string, string | undefined>;
  /** entry names in an absolute directory; rejects when unreadable */
  listDir(directory: string): Promise<string[]>;
  readFile(directory: string, name: string): Promise<string>;
  /** Optional: when absent, backups are ordered by filename. */
  stat?: (directory: string, name: string) => Promise<FileStats>;
}

export interface EngineEnv {
  vault: VaultAdapter;

  snapshotFile: SnapshotFile;

  /**
   * Live capability for Super Productivity's backups directory. `null` means
   * "this platform cannot reach the filesystem" (mobile) — the engine then
   * never builds a snapshot and renders only from the existing snapshot file.
   * Optional: only an environment without `discovery` needs it.
   */
  backups?: () => BackupsCapability | null;

  /**
   * Live local-profile capability for backup detection, or `null` when the
   * platform cannot reach the filesystem (mobile). Optional: when absent the
   * engine keeps using the pre-bound `backups` capability above, which is what
   * tests and older adapters provide. The engine never reads `process`,
   * `os.homedir()` or platform globals itself.
   */
  discovery?: () => DiscoveryCapability | null;

  /**
   * Whether Obsidian runs as a desktop app (`Platform.isDesktopApp`). Shared
   * rendering asks this before ever touching `backups`, so mobile never calls
   * into a filesystem capability at all. Optional for older environments: when
   * absent, `backups()` remains the signal.
   */
  isDesktop?: () => boolean;

  /**
   * The text of an import source's saved settings, by source id
   * ('daily-notes'), or null when nothing is saved. Read-only: only the adapter
   * knows where those files live, and they are never written. Only the import
   * operations call it. Optional: when absent no source is offered.
   */
  readImportSource?: (id: string) => Promise<string | null>;

  /**
   * The plugin's own settings (see settings.ts), including each period's
   * `{ enabled, folder, format }`. Read live on every operation; only
   * `readCalendarConfiguration` (calendar.ts) turns the period fields into the
   * operation's calendar configuration.
   */
  settings: () => PluginSettings;

  /**
   * Obsidian's display language (e.g. `en`, `ar`, `zh-TW`). Period keys use its
   * digits; an unknown language, or no getter at all, means `en`.
   */
  language?: () => string;

  /** The clock, as the app's moment instance. */
  now: () => moment.Moment;

  /**
   * The app's moment library (the one Obsidian exposes). calendar.ts builds a
   * private locale from the week-start setting and `language()`, and every
   * period key, span and week goes through that. The shared locale is touched
   * only when a private locale is first defined: moment's `defineLocale`
   * switches the shared locale as a side effect, so calendar.ts restores it at
   * once, within that one synchronous call. It is never otherwise read or
   * changed.
   */
  moment: MomentLibrary;
}
