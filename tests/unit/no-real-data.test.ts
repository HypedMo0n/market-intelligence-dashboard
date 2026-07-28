/**
 * Guards the repository against committed secrets and real personal data.
 *
 * This suite runs in CI on every change. It is deliberately paranoid: the cost
 * of a false positive is renaming a variable, and the cost of a false negative
 * is someone's account credentials in a public git history.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_FIXTURES } from '../../fixtures/screenshots';

const ROOT = join(__dirname, '..', '..');

/** Files tracked by git, excluding lockfiles and this test itself. */
function trackedFiles(): string[] {
  const out = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' });
  return out
    .split('\n')
    .filter(Boolean)
    .filter((f) => !f.endsWith('package-lock.json'))
    .filter((f) => !f.includes('no-real-data.test.ts'));
}

describe('fixtures contain no real data', () => {
  it('uses obviously-fake account numbers', () => {
    for (const fixture of ALL_FIXTURES) {
      for (const [text] of fixture.blocks) {
        const match = /\b\d{7,}\b/.exec(text);
        if (!match) continue;
        // Every long digit run in a fixture must be one of our known-fake
        // placeholders or a date.
        expect(['50123456', '20260517']).toContain(match[0]);
      }
    }
  });

  it('uses example.com for any email address', () => {
    for (const fixture of ALL_FIXTURES) {
      for (const [text] of fixture.blocks) {
        const emails = text.match(/[\w.+-]+@[\w.-]+\.\w+/g) ?? [];
        for (const email of emails) {
          expect(email.endsWith('@example.com')).toBe(true);
        }
      }
    }
  });

  it('uses round, obviously-synthetic balances', () => {
    const balances = ALL_FIXTURES.flatMap((f) =>
      f.blocks
        .map(([text]) => text)
        .filter((t) => /balance|equity|free margin/i.test(t)),
    );
    for (const line of balances) {
      expect(line).toMatch(/(10 000\.00|10 042\.30|9 800\.00)/);
    }
  });

  it('documents the purpose of every fixture', () => {
    for (const fixture of ALL_FIXTURES) {
      expect(fixture.purpose.length).toBeGreaterThan(10);
      expect(fixture.description.length).toBeGreaterThan(10);
    }
  });

  it('uses placeholder hashes, not hashes of real images', () => {
    for (const fixture of ALL_FIXTURES) {
      // Every sha256 is a repeated two-character pattern, which no real hash is.
      expect(fixture.sha256).toMatch(/^(..)\1{31}$/);
    }
  });

  it('covers every scenario the test plan requires', () => {
    const ids = ALL_FIXTURES.map((f) => f.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'mt-light-chart',
        'mt-dark-positions',
        'tv-light-chart',
        'tv-dark-position',
        'cropped-chart',
        'multiple-entries',
        'missing-target',
        'missing-stop',
        'localized-decimals',
        'duplicate-of-mt-light',
        'low-quality-photo',
        'unsupported-platform',
        'with-notification',
      ]),
    );
  });
});

describe('no secrets are committed', () => {
  const SECRET_PATTERNS: { name: string; pattern: RegExp }[] = [
    { name: 'Supabase service role JWT', pattern: /eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\./ },
    { name: 'AWS access key id', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
    { name: 'Anthropic API key', pattern: /\bsk-ant-[0-9A-Za-z_-]{20,}/ },
    { name: 'OpenAI API key', pattern: /\bsk-[A-Za-z0-9]{32,}\b/ },
    { name: 'private key block', pattern: /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
    { name: 'Sentry DSN with a key', pattern: /https:\/\/[0-9a-f]{32}@[\w.-]+\/\d+/ },
  ];

  it('finds no secret-shaped strings in tracked files', () => {
    const findings: string[] = [];
    for (const file of trackedFiles()) {
      let content: string;
      try {
        content = readFileSync(join(ROOT, file), 'utf8');
      } catch {
        continue; // binary or unreadable
      }
      for (const { name, pattern } of SECRET_PATTERNS) {
        if (pattern.test(content)) findings.push(`${file}: ${name}`);
      }
    }
    expect(findings).toEqual([]);
  });

  it('does not track any .env file other than the example', () => {
    const envFiles = trackedFiles().filter((f) => /(^|\/)\.env/.test(f));
    expect(envFiles).toEqual(envFiles.filter((f) => f.endsWith('.env.example')));
  });

  it('ships an env example with no credential-shaped values', () => {
    // Non-secret defaults (`false`, a public host, a bundle id) are fine and
    // useful. What must never appear is anything that could BE a credential:
    // a long opaque token with no spaces and no recognisable structure.
    const example = readFileSync(join(ROOT, '.env.example'), 'utf8');
    const offenders: string[] = [];

    for (const line of example.split('\n')) {
      const trimmed = line.trim();
      if (trimmed === '' || trimmed.startsWith('#') || !trimmed.includes('=')) continue;

      const eq = trimmed.indexOf('=');
      const key = trimmed.slice(0, eq);
      const value = trimmed.slice(eq + 1).trim();
      if (value === '') continue;

      const isUrl = /^https?:\/\//.test(value);
      const isBoolean = value === 'true' || value === 'false';
      const isDottedIdentifier = /^[a-z0-9]+(\.[a-z0-9-]+)+$/i.test(value);
      const isShortWord = /^[a-z0-9_-]{1,24}$/i.test(value);
      const looksOpaque = value.length >= 20 && !isUrl && !isDottedIdentifier;

      if (looksOpaque && !isBoolean && !isShortWord) offenders.push(key);
    }

    expect(offenders).toEqual([]);
  });
});
