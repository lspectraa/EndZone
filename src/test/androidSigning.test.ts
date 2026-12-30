import { describe, expect, it } from 'vitest';
import { releaseSigning, SIGNING_ENV } from '../../scripts/android-signing.mjs';

const full = Object.fromEntries(SIGNING_ENV.map((name) => [name, `value of ${name}`]));

describe('releaseSigning (npm run android:build)', () => {
  it('has no key without the file and the variables, so a release needs the debug opt-in', () => {
    expect(releaseSigning({ hasPropertiesFile: false, env: {} })).toEqual({ given: false, problem: null });
    // CI passes a secret that isn't there as an empty string.
    const blank = Object.fromEntries(SIGNING_ENV.map((name) => [name, ' ']));
    expect(releaseSigning({ hasPropertiesFile: false, env: blank })).toEqual({ given: false, problem: null });
  });

  it('takes the key from the environment when all four are set', () => {
    expect(releaseSigning({ hasPropertiesFile: false, env: full })).toEqual({ given: true, problem: null });
  });

  it.each(SIGNING_ENV)('a half-set environment is an error that names %s and no value', (name) => {
    const r = releaseSigning({ hasPropertiesFile: false, env: { ...full, [name]: undefined } });
    expect(r.given).toBe(true);
    expect(r.problem).toContain(`is missing ${name}.`);
    expect(r.problem).not.toContain('value of');
  });

  it('the file wins, whatever the environment says', () => {
    const env = { [SIGNING_ENV[0]!]: '/tmp/other.jks' };
    expect(releaseSigning({ hasPropertiesFile: true, env })).toEqual({ given: true, problem: null });
  });
});
