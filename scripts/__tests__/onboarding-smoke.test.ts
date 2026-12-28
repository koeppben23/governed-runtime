import { describe, expect, it } from 'vitest';
import { assertExpectedCommit, assertMinimumNpmVersion } from '../onboarding-smoke.mjs';

const actual = '0123456789abcdef0123456789abcdef01234567';

describe('onboarding smoke expected SHA', () => {
  it('does not require an expectation for an exploratory run', () => {
    expect(() => assertExpectedCommit(actual, undefined)).not.toThrow();
  });

  it('accepts the exact full commit SHA case-insensitively', () => {
    expect(() => assertExpectedCommit(actual, actual.toUpperCase())).not.toThrow();
  });

  it('fails closed when the branch moved to another commit', () => {
    expect(() => assertExpectedCommit(actual, 'fedcba9876543210fedcba9876543210fedcba98')).toThrow(
      /expected commit .* but the clone checked out/,
    );
  });

  it('rejects a short SHA instead of accepting an ambiguous prefix', () => {
    expect(() => assertExpectedCommit(actual, actual.slice(0, 12))).toThrow(
      /full 40-character hexadecimal commit SHA/,
    );
  });
});

describe('onboarding smoke npm minimum', () => {
  it('accepts the documented minimum and newer versions', () => {
    expect(assertMinimumNpmVersion('10.9.2')).toBe('10.9.2');
    expect(assertMinimumNpmVersion('10.9.7')).toBe('10.9.7');
    expect(assertMinimumNpmVersion('11.0.0')).toBe('11.0.0');
  });

  it('rejects older or malformed npm versions with an actionable message', () => {
    expect(() => assertMinimumNpmVersion('10.8.2')).toThrow(/requires npm >= 10\.9\.2/);
    expect(() => assertMinimumNpmVersion('not-a-version')).toThrow(/invalid npm version/);
  });
});
