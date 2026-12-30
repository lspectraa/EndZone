/** Where a release build gets its signing key. Same rules as gen/android/app/build.gradle.kts. */

/** Used when there is no keystore.properties. All four are needed. */
export const SIGNING_ENV = [
  'ENDZONE_ANDROID_KEYSTORE_FILE',
  'ENDZONE_ANDROID_KEYSTORE_PASSWORD',
  'ENDZONE_ANDROID_KEY_ALIAS',
  'ENDZONE_ANDROID_KEY_PASSWORD',
];

/**
 * `given`: someone set up a release key, so the debug key is out, also when `problem` says the setup is
 * incomplete. Only names are reported, never values. Gradle checks what is inside keystore.properties.
 */
export function releaseSigning({ hasPropertiesFile, env }) {
  if (hasPropertiesFile) return { given: true, problem: null };
  const missing = SIGNING_ENV.filter((name) => !env[name]?.trim());
  if (missing.length === SIGNING_ENV.length) return { given: false, problem: null };
  return {
    given: true,
    problem: missing.length
      ? `The release signing environment is missing ${missing.join(', ')}. It needs all of: ${SIGNING_ENV.join(', ')}.`
      : null,
  };
}
