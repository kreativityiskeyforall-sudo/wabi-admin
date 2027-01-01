import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@sanity/client';
import { computeLiveDiff } from '@/lib/draftDiff';

export const dynamic = 'force-dynamic';

const sanity = createClient({
  projectId: process.env.SANITY_PROJECT_ID!,
  dataset: process.env.SANITY_DATASET ?? 'production',
  token: process.env.SANITY_TOKEN!,
  apiVersion: '2024-01-01',
  useCdn: false,
  requestTagPrefix: 'admin',
});

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  if (!process.env.SANITY_TOKEN) {
    return NextResponse.json(
      { error: 'SANITY_TOKEN is not set — add it to this Vercel environment (Preview + Production)' },
      { status: 500 },
    );
  }

  const rawId = params.id;
  const draftId = rawId.startsWith('drafts.') ? rawId : `drafts.${rawId}`;

  // Fetch the draft
  const draft = await sanity.fetch(
    `*[_id == $id][0]{
      _id, title, "slug": slug.current, category, type, cluster, isMother,
      kicker, intro, pullQuote, _createdAt, _updatedAt, pipelineArticleId,
      "featuredImageUrl": featuredImage.asset->url,
      "featuredImageRef": featuredImage.asset._ref,
      body[]{
        ...,
        _type == "image" => { ..., "assetUrl": asset->url, "assetRef": asset._ref }
      },
      "shopBlocks": shopBlocks[]{ afterHeading, headingLevel, "products": products[]{ name, amazonUrl, imageUrl, price, highPrice, stars, reviews, low, high, priceHistory, badge } },
      "productItems": productItems[]{ name, amazonUrl, imageUrl, priceNow, price1yrLow, price1yrHigh, stars, reviewCount, priceHistory }
    }`,
    { id: draftId },
    { perspective: 'raw' as const },
  );

  if (!draft) {
    return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
  }

  // Find live article by SLUG — not by derived ID, so drafts with a different ID
  // (e.g. agent-created drafts.xyz that share a slug with live article abc) are caught too.
  const slug = draft.slug;
  const liveArticle = slug
    ? await sanity.fetch<{
        _id: string; _updatedAt: string; publishedAt?: string | null;
        body: any[] | null;
        shopBlocks: any[] | null;
        productItems: any[] | null;
        featuredRef: string | null;
        pullQuote: string | null;
      } | null>(
        `*[_type == "article" && !(_id in path("drafts.**")) && slug.current == $slug][0]{
          _id, _updatedAt, publishedAt,
          body[]{ ..., _type == "image" => { ..., "assetRef": asset._ref } },
          "shopBlocks": shopBlocks[]{ "products": products[]{ name, amazonUrl } },
          "productItems": productItems[]{ name, amazonUrl },
          "featuredRef": featuredImage.asset._ref,
          pullQuote
        }`,
        { slug },
      )
    : null;

  const hasPublishedVersion = !!liveArticle;

  // Compute detailed diff when a live version exists
  const liveDiff = liveArticle
    ? computeLiveDiff(
        { _id: draft._id, _updatedAt: draft._updatedAt, body: draft.body, shopBlocks: draft.shopBlocks, productItems: draft.productItems, featuredRef: draft.featuredImageRef ?? null, pullQuote: draft.pullQuote ?? null },
        { _id: liveArticle._id, _updatedAt: liveArticle._updatedAt, publishedAt: liveArticle.publishedAt, body: liveArticle.body, shopBlocks: liveArticle.shopBlocks, productItems: liveArticle.productItems, featuredRef: liveArticle.featuredRef, pullQuote: liveArticle.pullQuote },
      )
    : null;

  return NextResponse.json(
    { draft: { ...draft, hasPublishedVersion }, liveDiff },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const rawId = params.id;
  const draftId = rawId.startsWith('drafts.') ? rawId : `drafts.${rawId}`;

  if (!draftId.startsWith('drafts.')) {
    return NextResponse.json({ error: 'Refused: only draft documents (id starting with "drafts.") may be deleted.' }, { status: 400 });
  }

  await sanity.delete(draftId);
  return NextResponse.json({ ok: true });
}
