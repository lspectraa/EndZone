import { relative, resolve, sep } from 'node:path';

/** A file inside `root` for a URL path, or null when the path escapes or won't decode. */
export function resolveStatic(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const file = resolve(root, `.${decoded.startsWith('/') ? decoded : `/${decoded}`}`);
  const rel = relative(resolve(root), file);
  if (rel.startsWith(`..${sep}`) || rel === '..' || rel.startsWith('../')) return null;
  return file;
}
