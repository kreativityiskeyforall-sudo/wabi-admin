/**
 * draftDiff.ts
 * Shared logic for comparing a draft against its live article.
 * Used by the list route (contentChanged boolean) and the detail route (full diff).
 * No Sanity calls — pure data comparison.
 */

export interface ContentSig {
  body?: any[] | null;
  shopBlocks?: any[] | null;
  productItems?: any[] | null;
  featuredRef?: string | null;
  pullQuote?: string | null;
}

// ── Block extraction helpers ──────────────────────────────────────────────

export function getLinkHrefs(body: any[]): string[] {
  const hrefs: string[] = [];
  for (const block of body ?? []) {
    if (block._type !== 'block') continue;
    for (const md of block.markDefs ?? []) {
      if (md._type === 'link' && md.href) hrefs.push(md.href);
    }
  }
  return hrefs;
}

export function getImageRefs(body: any[]): string[] {
  return (body ?? [])
    .filter(b => b._type === 'image')
    .map(b => b.assetRef ?? b.asset?._ref ?? '')
    .filter(Boolean);
}

export function getImageAlts(body: any[]): string[] {
  return (body ?? [])
    .filter(b => b._type === 'image')
    .map(b => String(b.alt ?? ''));
}

/** All paragraph + heading texts, joining spans within each block. */
export function getParaTexts(body: any[]): string[] {
  return (body ?? [])
    .filter(b => b._type === 'block')
    .map(b => (b.children ?? []).map((c: any) => c.text ?? '').join(''));
}

/** Map from amazonUrl → product name for all products in shopBlocks + productItems. */
export function getProductMap(shopBlocks: any[], productItems: any[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const sb of shopBlocks ?? []) {
    for (const p of sb.products ?? []) {
      if (p.amazonUrl) map.set(p.amazonUrl, p.name ?? p.amazonUrl);
    }
  }
  for (const p of productItems ?? []) {
    if (p.amazonUrl) map.set(p.amazonUrl, p.name ?? p.amazonUrl);
  }
  return map;
}

// ── Fingerprint for list-page comparison ─────────────────────────────────

/**
 * Returns a canonical string representation of article content.
 * Ignores _key values and timestamps.
 * Paragraph order is preserved. Link/image/product sets are sorted (order irrelevant).
 */
export function contentFingerprint(sig: ContentSig): string {
  const sortUniq = (arr: string[]) => Array.from(new Set(arr)).sort().join('\x00');
  const prodUrls = Array.from(getProductMap(sig.shopBlocks ?? [], sig.productItems ?? []).keys());
  return [
    getParaTexts(sig.body ?? []).join('\x01'),
    sortUniq(getLinkHrefs(sig.body ?? [])),
    sortUniq(getImageRefs(sig.body ?? [])),
    getImageAlts(sig.body ?? []).join('\x01'),
    sortUniq(prodUrls),
    sig.featuredRef ?? '',
    sig.pullQuote ?? '',
  ].join('\x02');
}

export function isContentChanged(draft: ContentSig, live: ContentSig): boolean {
  return contentFingerprint(draft) !== contentFingerprint(live);
}

// ── Detailed diff for review page ─────────────────────────────────────────

export interface LiveDiff {
  /** hrefs that are in the live article but missing from the draft. */
  lostLinks: string[];
  /** Product names/URLs in the live article but missing from the draft. */
  lostProducts: string[];
  /** Number of images in the live article not present in the draft. */
  lostImageCount: number;
  /** Number of paragraphs/headings in the live article not present in the draft. */
  changedParaCount: number;
  /** True if draft._id minus "drafts." equals live._id (safe to update). */
  sameId: boolean;
  /** The live article's actual Sanity document ID. */
  liveId: string;
  /** The live article's original publishedAt (to preserve on updates). */
  livePublishedAt: string | null;
  /** True if the live article was updated more recently than the draft. */
  liveUpdatedAfterDraft: boolean;
  /**
   * True if the user must tick "I understand" before publishing.
   * Triggered by any losses OR by the live article being newer than the draft.
   */
  requiresConfirmation: boolean;
  /** Overall content-changed flag (same as isContentChanged but pre-computed). */
  contentChanged: boolean;
}

export function computeLiveDiff(
  draft: ContentSig & { _id: string; _updatedAt: string },
  live: ContentSig & { _id: string; _updatedAt: string; publishedAt?: string | null },
): LiveDiff {
  const expectedLiveId = draft._id.replace(/^drafts\./, '');
  const sameId = live._id === expectedLiveId;

  // Lost links
  const liveHrefs = new Set(getLinkHrefs(live.body ?? []));
  const draftHrefs = new Set(getLinkHrefs(draft.body ?? []));
  const lostLinks = Array.from(liveHrefs).filter(h => !draftHrefs.has(h));

  // Lost products
  const liveProdMap = getProductMap(live.shopBlocks ?? [], live.productItems ?? []);
  const draftProdUrls = new Set(Array.from(getProductMap(draft.shopBlocks ?? [], draft.productItems ?? []).keys()));
  const lostProducts: string[] = [];
  Array.from(liveProdMap.entries()).forEach(([url, name]) => {
    if (!draftProdUrls.has(url)) lostProducts.push(name);
  });

  // Lost images
  const liveImgs = new Set(getImageRefs(live.body ?? []));
  const draftImgs = new Set(getImageRefs(draft.body ?? []));
  const lostImageCount = Array.from(liveImgs).filter(r => !draftImgs.has(r)).length;

  // Changed paragraphs (in live but not in draft — indicates removed or rewritten content)
  const liveParas = new Set(getParaTexts(live.body ?? []).filter(p => p.trim()));
  const draftParas = new Set(getParaTexts(draft.body ?? []).filter(p => p.trim()));
  const changedParaCount = Array.from(liveParas).filter(p => !draftParas.has(p)).length;

  const liveUpdatedAfterDraft = live._updatedAt > draft._updatedAt;

  const requiresConfirmation =
    lostLinks.length > 0 ||
    lostProducts.length > 0 ||
    lostImageCount > 0 ||
    liveUpdatedAfterDraft;

  return {
    lostLinks,
    lostProducts,
    lostImageCount,
    changedParaCount,
    sameId,
    liveId: live._id,
    livePublishedAt: live.publishedAt ?? null,
    liveUpdatedAfterDraft,
    requiresConfirmation,
    contentChanged: isContentChanged(draft, live),
  };
}
