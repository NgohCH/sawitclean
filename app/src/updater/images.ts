/**
 * Release images built on GitHub (theme G spec).
 *
 * For each release the PO signs a second annotated tag `images/vX.Y.Z` on the release
 * commit. Its message lists the images' fingerprints, in a format shared by the
 * updater, scripts/release-images.mjs and scripts/use-release-images.sh:
 *
 *   Images for vX.Y.Z
 *   commit <release commit>
 *
 *   kainow-app ghcr.io/ngohch/kainow-app@sha256:<64 hex>
 *   kainow-ops ghcr.io/ngohch/kainow-ops@sha256:<64 hex>
 *   ...
 *
 * Images are pulled only by fingerprint, so what was signed is exactly what runs.
 */

export const IMAGE_REGISTRY = 'ghcr.io/ngohch';
export const IMAGE_NAMES = ['kainow-app', 'kainow-ops', 'kainow-updater', 'kainow-proxy'] as const;
export type ImageName = typeof IMAGE_NAMES[number];

/** The images tag for a release tag: `v1.2.3` → `images/v1.2.3`. */
export const imagesTagFor = (tag: string): string => `images/${tag}`;

const COMMIT_LINE = /^commit ([0-9a-fA-F]{40}(?:[0-9a-fA-F]{24})?)$/;
const IMAGE_LINE = /^(\S+) ghcr\.io\/ngohch\/(\S+)@sha256:[0-9a-f]{64}$/;

/**
 * The images a signed list names, or null when the list is not for `commit` or has any
 * line that is not exactly `<name> ghcr.io/ngohch/<same name>@sha256:<64 lowercase hex>`
 * (an unknown or repeated name included). Lines before the commit line are the title.
 * Not all four need be listed: the caller decides which it needs.
 */
export function parseImagesList(message: string, commit: string): Map<ImageName, string> | null {
  const lines = message.split('\n').map((l) => l.replace(/\r$/, ''));
  const at = lines.findIndex((l) => l.startsWith('commit '));
  if (at === -1) return null;
  const c = COMMIT_LINE.exec(lines[at]);
  if (!c || c[1].toLowerCase() !== commit.trim().toLowerCase()) return null;

  const images = new Map<ImageName, string>();
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === '') continue;
    const m = IMAGE_LINE.exec(line);
    if (!m || m[1] !== m[2]) return null;
    const name = m[1] as ImageName;
    if (!IMAGE_NAMES.includes(name) || images.has(name)) return null;
    images.set(name, line.slice(name.length + 1));
  }
  return images;
}
