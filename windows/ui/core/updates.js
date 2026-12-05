// Finds a newer Windows release. Windows releases are tagged windows-v1.2.3.

const parts = version => version.split('.').map(Number);

export function newer(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

const RELEASES = 'https://api.github.com/repos/amnotpopichu/kopi/releases?per_page=100';
/** GitHub's largest page. A full page means there may be more releases, so the next page is read too. */
const PAGE = 100;
const MOST_PAGES = 10;

/** The newest version above `installed` on GitHub, or null. Throws when GitHub cannot be reached. */
export async function findUpdate(installed, request = fetch) {
  const releases = [];
  for (let page = 1; page <= MOST_PAGES; page += 1) {
    const reply = await request(`${RELEASES}&page=${page}`, { signal: AbortSignal.timeout(10_000) });
    if (!reply.ok) throw new Error(`${reply.status}`);
    const batch = await reply.json();
    releases.push(...batch);
    if (batch.length < PAGE) break;
  }
  return newestAfter(installed, releases);
}

/** The newest published version above `installed`, or null. Drafts and prereleases are never offered. */
export function newestAfter(installed, releases) {
  const best = releases.filter(release => !release.draft && !release.prerelease)
    .map(release => /^windows-v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1])
    .filter(Boolean)
    .reduce((found, version) => (newer(version, found) ? version : found), installed);
  return best === installed ? null : best;
}
