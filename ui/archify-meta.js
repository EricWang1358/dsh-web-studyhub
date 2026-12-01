/* Archify: pure metadata & install command (one owner for ui/archify.js and ui/agent-prompts/skeleton.js
   so prompt builders never pull ui/storage.js into the client chunk graph). */

export const ARCHIFY = Object.freeze({
  name: 'Archify',
  author: 'tt-a1i',
  license: 'MIT',
  repo: 'https://github.com/tt-a1i/archify',
  home: 'https://tt-a1i.github.io/archify/',
  gallery: 'https://tt-a1i.github.io/archify/gallery.html',
  // The DeepSeek Harness plugin of its README; the version is the one this page was written against.
  plugin: '@tt-a1i/archify-dsh@1.0.0',
  skill: 'archify',
});

/** The DSH command that installs it. `profile` is the DSH profile in use: `web` in the browser, usually `desktop` in the desktop app. */
export function installCommand(profile = 'web') {
  const name = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(String(profile)) ? profile : 'web';
  return `dsh plugin --profile ${name} add ${ARCHIFY.plugin}`;
}
