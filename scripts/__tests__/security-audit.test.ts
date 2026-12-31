import { describe, expect, it } from 'vitest';
import { AUDIT_EXCEPTIONS, evaluateAudit } from '../security-audit.mjs';

const allowed = AUDIT_EXCEPTIONS[0] as {
  id: string;
  url: string;
  expiresOn: string;
  reason: string;
};
const now = new Date('2026-11-17T00:00:00Z');
const options = { now, exceptions: [allowed] };

function reportWith(...via: unknown[]) {
  return {
    vulnerabilities: {
      sample: {
        severity: 'high',
        via,
      },
    },
  };
}

describe('security audit exception gate', () => {
  it('passes a clean audit', () => {
    expect(evaluateAudit({ vulnerabilities: {} }, options)).toMatchObject({
      ok: true,
      code: 'AUDIT_CLEAN',
    });
  });

  it('applies the documented exception to the allowed advisory and its chain', () => {
    const result = evaluateAudit(
      {
        vulnerabilities: {
          picomatch: {
            severity: 'high',
            via: [
              {
                severity: 'high',
                url: allowed.url,
                title: 'picomatch ReDoS',
                range: '<=4.0.7',
              },
            ],
          },
          fdir: { severity: 'high', via: ['picomatch'] },
        },
      },
      options,
    );

    expect(result).toMatchObject({
      ok: true,
      code: 'AUDIT_EXCEPTION_APPLIED',
      exception: { id: allowed.id },
    });
  });

  it('fails an unrelated high advisory', () => {
    expect(
      evaluateAudit(
        reportWith({
          severity: 'high',
          url: 'https://github.com/advisories/GHSA-other',
          title: 'other',
          range: '*',
        }),
        options,
      ),
    ).toMatchObject({ ok: false, code: 'AUDIT_UNEXCEPTED_HIGH' });
  });

  it('fails when the allowed advisory is mixed with an unrelated high advisory', () => {
    expect(
      evaluateAudit(
        reportWith(
          {
            severity: 'high',
            url: allowed.url,
            title: 'allowed',
            range: '<=4.0.7',
          },
          {
            severity: 'high',
            url: 'https://github.com/advisories/GHSA-other',
            title: 'other',
            range: '*',
          },
        ),
        options,
      ),
    ).toMatchObject({ ok: false, code: 'AUDIT_UNEXCEPTED_ADVISORY' });
  });

  it('never applies an exception to a critical advisory', () => {
    expect(
      evaluateAudit(
        reportWith({
          severity: 'critical',
          url: allowed.url,
          title: 'allowed but critical',
          range: '<=4.0.7',
        }),
        options,
      ),
    ).toMatchObject({ ok: false, code: 'AUDIT_CRITICAL' });
  });

  it('fails an expired exception', () => {
    expect(
      evaluateAudit(
        reportWith({
          severity: 'high',
          url: allowed.url,
          title: 'allowed',
          range: '<=4.0.7',
        }),
        { now: new Date('2026-12-18T00:00:00Z'), exceptions: [allowed] },
      ),
    ).toMatchObject({ ok: false, code: 'AUDIT_UNEXCEPTED_HIGH' });
  });

  it('fails closed when a high vulnerability has no identifiable advisory', () => {
    expect(evaluateAudit(reportWith('dependency-chain'), options)).toMatchObject({
      ok: false,
      code: 'AUDIT_HIGH_UNATTRIBUTABLE',
    });
  });

  it('fails a critical entry even when its via is only a string', () => {
    expect(
      evaluateAudit(
        {
          vulnerabilities: {
            picomatch: {
              severity: 'high',
              via: [
                {
                  severity: 'high',
                  url: allowed.url,
                  title: 'allowed',
                  range: '<=4.0.7',
                },
              ],
            },
            mystery: { severity: 'critical', via: ['picomatch'] },
          },
        },
        options,
      ),
    ).toMatchObject({ ok: false, code: 'AUDIT_CRITICAL' });
  });

  it('fails a high entry that cannot be traced to the allowed advisory', () => {
    expect(
      evaluateAudit(
        {
          vulnerabilities: {
            picomatch: {
              severity: 'high',
              via: [
                {
                  severity: 'high',
                  url: allowed.url,
                  title: 'allowed',
                  range: '<=4.0.7',
                },
              ],
            },
            mystery: { severity: 'high', via: ['unknown-package'] },
          },
        },
        options,
      ),
    ).toMatchObject({ ok: false, code: 'AUDIT_HIGH_UNATTRIBUTABLE' });
  });

  it.each([null, {}, { vulnerabilities: null }, { vulnerabilities: [] }])(
    'fails closed on an invalid audit report: %j',
    (invalid) => {
      expect(evaluateAudit(invalid, options)).toMatchObject({
        ok: false,
        code: 'AUDIT_INVALID_REPORT',
      });
    },
  );

  it('applies a grouped package exception only when every advisory URL is listed', () => {
    const grouped = AUDIT_EXCEPTIONS.find((entry) => entry.id === 'tar-node20-advisories');
    if (!grouped?.urls) throw new TypeError('missing tar-node20-advisories exception');
    const via = grouped.urls.map((url) => ({
      severity: 'high',
      url,
      title: 'node-tar advisory',
      range: '*',
    }));

    expect(
      evaluateAudit(
        { vulnerabilities: { tar: { severity: 'high', via } } },
        { now, exceptions: [grouped] },
      ),
    ).toMatchObject({
      ok: true,
      code: 'AUDIT_EXCEPTION_APPLIED',
      exception: { id: 'tar-node20-advisories' },
    });

    expect(
      evaluateAudit(
        {
          vulnerabilities: {
            tar: {
              severity: 'high',
              via: [
                ...via,
                {
                  severity: 'high',
                  url: 'https://github.com/advisories/GHSA-outside-exception',
                  title: 'outside',
                  range: '*',
                },
              ],
            },
          },
        },
        { now, exceptions: [grouped] },
      ),
    ).toMatchObject({ ok: false, code: 'AUDIT_UNEXCEPTED_ADVISORY' });

    expect(
      evaluateAudit(
        { vulnerabilities: { other: { severity: 'high', via } } },
        { now, exceptions: [grouped] },
      ),
    ).toMatchObject({ ok: false, code: 'AUDIT_UNEXCEPTED_ADVISORY' });
  });
});
