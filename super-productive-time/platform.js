'use strict';

// The one filesystem gate.
//
// Obsidian-free on purpose: the adapter supplies the platform fact and the
// opener, so this can be tested without an App or a real disk. On anything
// other than a desktop app — or with no directory configured — no capability
// exists and `openFilesystem` is never called.

/**
 * @param {Object} options
 * @param {boolean} options.isDesktop  Obsidian's `Platform.isDesktopApp`
 * @param {string} [options.directory] the configured backups directory
 * @param {(directory: string) => object} options.openFilesystem
 *   Called only after the desktop check, with the trimmed directory.
 * @returns {object|null} the backups capability, or null when unavailable
 */
function backupsCapability({ isDesktop, directory, openFilesystem }) {
  if (isDesktop !== true) return null;

  const trimmed = String(directory == null ? '' : directory).trim();
  if (!trimmed) return null;

  return openFilesystem(trimmed);
}

module.exports = {
  backupsCapability,
};
