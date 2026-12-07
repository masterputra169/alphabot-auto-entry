import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ECOSYSTEM_BUILDERS,
  DEFAULT_INVESTIGATOR_ACCOUNTS,
  DEFAULT_NFT_CT_KOLS,
  mergeCtDatabase,
} from '../../src/research/ct-database.js';

describe('ct-database', () => {
  it('provides at least 300 curated valid X handles with zero overlap across tiers', () => {
    const db = mergeCtDatabase();

    expect(db.totalCount).toBeGreaterThanOrEqual(300);
    expect(DEFAULT_ECOSYSTEM_BUILDERS.length).toBeGreaterThan(80);
    expect(DEFAULT_NFT_CT_KOLS.length).toBeGreaterThan(150);
    expect(DEFAULT_INVESTIGATOR_ACCOUNTS.length).toBeGreaterThanOrEqual(20);

    const all = [
      ...db.investigatorAccounts,
      ...db.ecosystemBuilders,
      ...db.watchedKols,
    ];
    expect(new Set(all).size).toBe(db.totalCount);

    for (const handle of all) {
      expect(handle).toMatch(/^[a-z0-9_]{2,15}$/);
    }
  });

  it('merges custom handles and enforces strict tier priority (investigator > builder > nft kol)', () => {
    const db = mergeCtDatabase({
      investigatorAccounts: ['@CustomSleuth'],
      ecosystemBuilders: ['@CustomSleuth', '@CustomBuilder'],
      watchedKols: ['@CustomBuilder', '@CustomNftKol'],
    });

    expect(db.investigatorAccounts).toContain('customsleuth');
    expect(db.ecosystemBuilders).not.toContain('customsleuth');
    expect(db.ecosystemBuilders).toContain('custombuilder');
    expect(db.watchedKols).not.toContain('custombuilder');
    expect(db.watchedKols).toContain('customnftkol');
  });
});
