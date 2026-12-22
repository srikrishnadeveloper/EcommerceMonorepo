// Behavioral contract born 2026-12-22: during the Render mass-suspension every
// valid product page rendered "Product not found" because getProductById
// collapsed ALL failures into null. Only a genuine 404 may mean "not found";
// network/5xx failures must propagate so the page can say what actually
// happened and offer a retry.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { getProductById } from '../dataService';

function mockFetchOnce(status: number, body: unknown = {}) {
  vi.stubGlobal('fetch', async () => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: 'x',
    json: async () => body,
  }));
}

describe('getProductById error contract', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns null for a genuine 404 — the product does not exist', async () => {
    mockFetchOnce(404, { success: false, message: 'Product not found' });
    const result = await getProductById('000000000000000000000000');
    expect(result).toBeNull();
  });

  it('throws for server errors — failure is not nonexistence', async () => {
    // 500 is not in the cold-start retry set, so this rejects immediately.
    mockFetchOnce(500);
    await expect(getProductById('abc')).rejects.toThrow();
  });

  it('returns the product when the fetch succeeds', async () => {
    mockFetchOnce(200, { data: { _id: 'p1', name: 'Almonds' } });
    const result = await getProductById('p1');
    expect((result as { name?: string } | null)?.name).toBe('Almonds');
  });

  it('thrown HTTP errors carry their status — discrimination depends on it', async () => {
    mockFetchOnce(500);
    const err = await getProductById('abc').catch((e: unknown) => e);
    expect((err as { status?: number }).status).toBe(500);
  });
});
