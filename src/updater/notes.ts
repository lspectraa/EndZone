/**
 * Release notes in the update banner (Texture Manager 2's `shouldShowReleaseNotes`). The release
 * workflow writes a fixed body ("which file to download"); that is not release notes, so it is hidden.
 */
export function shouldShowReleaseNotes(notes: string | null): boolean {
  if (!notes?.trim()) {
    return false;
  }
  const normalized = notes.trim().toLowerCase();
  if (normalized.includes('review assets, then publish when ready')) {
    return false;
  }
  if (
    normalized.includes('windows msi') &&
    normalized.includes('macos dmg') &&
    normalized.includes('android apk')
  ) {
    return false;
  }
  return true;
}
