import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ECOSYSTEM_BUILDERS,
  DEFAULT_INVESTIGATOR_ACCOUNTS,
  DEFAULT_NFT_CT_KOLS,
  mergeCtDatabase,
  normalizeHandleList,
} from '../../src/research/ct-database.js';

describe('ct-database', () => {
  it('provides at least 500 curated valid X handles with zero overlap across tiers', () => {
    const db = mergeCtDatabase();

    expect(db.totalCount).toBeGreaterThanOrEqual(500);
    expect(db.ecosystemBuilders.length).toBeGreaterThanOrEqual(140);
    expect(db.watchedKols.length).toBeGreaterThanOrEqual(320);
    expect(db.investigatorAccounts.length).toBeGreaterThanOrEqual(30);

    // Every source array must be clean and deduplicated (no invalid/dropped entries)
    expect(normalizeHandleList(DEFAULT_INVESTIGATOR_ACCOUNTS).length).toBe(
      DEFAULT_INVESTIGATOR_ACCOUNTS.length
    );
    expect(normalizeHandleList(DEFAULT_ECOSYSTEM_BUILDERS).length).toBe(
      DEFAULT_ECOSYSTEM_BUILDERS.length
    );
    expect(normalizeHandleList(DEFAULT_NFT_CT_KOLS).length).toBe(
      DEFAULT_NFT_CT_KOLS.length
    );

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

  it('includes requested global, Indonesian CT, builder, and investigator handles in expected tiers', () => {
    const db = mergeCtDatabase();

    for (const kol of [
      'guaremperor',
      'idnft_',
      'coinvestasi',
      'yunepto',
      'yanzero_',
      'pintuid',
      'ansem',
    ]) {
      expect(db.watchedKols).toContain(kol);
    }
    expect(db.ecosystemBuilders).not.toContain('ansem');

    for (const builder of ['jessepollak', 'keonehd', 'delphi_digital']) {
      expect(db.ecosystemBuilders).toContain(builder);
    }

    for (const investigator of ['zachxbt', 'scamsniffer', 'misttrack_io']) {
      expect(db.investigatorAccounts).toContain(investigator);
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
