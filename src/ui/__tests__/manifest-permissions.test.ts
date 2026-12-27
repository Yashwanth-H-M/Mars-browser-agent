// The manifest's permission lists. The product must not require a permission that adds an install warning the old
// Nanobrowser did not have, or Chrome turns it off on update until the user accepts; the autorun build requires them,
// so its checks run without a click.
import { describe, expect, it, vi } from 'vitest';
import { grantedPermissions, requestOptionalPermissions } from '../optional-permissions';
import { OPTIONAL_PERMISSIONS, permissionLists } from '../manifest-permissions';

const FOUR = ['tabGroups', 'notifications', 'downloads', 'downloads.open'];

describe('manifest permission lists', () => {
  it('respects a refused request, a revoked grant and an unavailable permission service', async () => {
    const request = vi.fn().mockResolvedValueOnce(false).mockRejectedValue(new Error('unavailable'));
    const contains = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('chrome', { permissions: { request, contains } });
    try {
      expect(await requestOptionalPermissions(['downloads'])).toBe(false);
      expect(request).toHaveBeenCalledWith({ permissions: ['downloads'] });
      expect((await grantedPermissions()).downloads).toBe(true);
      contains.mockResolvedValue(false);
      expect((await grantedPermissions()).downloads).toBe(false);
      contains.mockRejectedValue(new Error('unavailable'));
      expect((await grantedPermissions()).downloads).toBe(false);
      expect(await requestOptionalPermissions(['downloads'])).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the product makes the four optional and requires none of them', () => {
    const product = permissionLists('product');
    expect([...OPTIONAL_PERMISSIONS].sort()).toEqual([...FOUR].sort());
    for (const p of FOUR) expect(product.permissions).not.toContain(p);
    expect([...product.optional_permissions].sort()).toEqual([...FOUR].sort());
  });

  it('the product requires scripting, for the page border, and does not ask for activeTab', () => {
    const product = permissionLists('product');
    expect(product.permissions).toContain('scripting');
    expect(product.permissions).not.toContain('activeTab');
    expect(product.optional_permissions).not.toContain('activeTab');
  });

  it('the autorun build requires the four and has nothing optional', () => {
    const autorun = permissionLists('autorun');
    for (const p of FOUR) expect(autorun.permissions).toContain(p);
    expect(autorun.optional_permissions).toEqual([]);
  });

  it('both builds require the same other permissions', () => {
    const others = (list: string[]) => list.filter(p => !FOUR.includes(p)).sort();
    expect(others(permissionLists('product').permissions)).toEqual(others(permissionLists('autorun').permissions));
  });
});
