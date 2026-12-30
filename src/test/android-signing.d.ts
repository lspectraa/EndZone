declare module '../../scripts/android-signing.mjs' {
  export const SIGNING_ENV: string[];
  export function releaseSigning(input: {
    hasPropertiesFile: boolean;
    env: Record<string, string | undefined>;
  }): { given: boolean; problem: string | null };
}
