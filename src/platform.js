'use strict';

// The one filesystem gate.
//
// Obsidian-free on purpose: the adapter supplies the platform fact and a
// factory, so this can be tested without an App or a real disk. On anything
// other than a desktop app the factory is never called, so no filesystem
// module is ever reached on mobile.

/**
 * @param {Object} options
 * @param {boolean} options.isDesktop  Obsidian's `Platform.isDesktopApp`
 * @param {() => T} options.create     called only after the desktop check
 * @returns {T|null} whatever the factory builds, or null when unavailable
 * @template T
 */
function desktopOnly({ isDesktop, create }) {
  if (isDesktop !== true) return null;
  return create();
}

module.exports = {
  desktopOnly,
};
