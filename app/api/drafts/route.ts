import { NextResponse } from 'next/server';
import { createClient } from '@sanity/client';
import { isContentChanged } from '@/lib/draftDiff';

export const dynamic = 'force-dynamic';

const sanity = createClient({
  projectId: process.env.SANITY_PROJECT_ID!,
  dataset: process.env.SANITY_DATASET ?? 'production',
  token: process.env.SANITY_TOKEN!,
  apiVersion: '2024-01-01',
  useCdn: false,
  requestTagPrefix: 'admin',
});

interface RawDraft {
  _id: string; title: string; slug: string; category: string;
  type: string; cluster: string | null; _createdAt: string; _updatedAt: string;
  hasFeaturedImage: boolean;
  // Content for fingerprinting — stripped before returning to client
  draftBody: any[] | null;
  draftShopBlocks: any[] | null;
  draftProductItems: any[] | null;
  draftFeaturedRef: string | null;
  draftPullQuote: string | null;
  publishedDoc: {
    _id: string; _updatedAt: string;
    body: any[] | null;
    shopBlocks: any[] | null;
    productItems: any[] | null;
    featuredRef: string | null;
    pullQuote: string | null;
  } | null;
}

export async function GET() {
  if (!process.env.SANITY_TOKEN) {
    return NextResponse.json(
      { error: 'SANITY_TOKEN is not set — add it to this Vercel environment (Preview + Production)', drafts: [] },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Single GROQ query — fetches content from draft AND its published version.
  // Comparison is done server-side; only contentChanged: boolean goes to the client.
  const raw = await sanity.fetch(
    `*[_type == "article" && _id in path("drafts.**")] | order(_updatedAt desc) {
      _id, title, "slug": slug.current, category, type, cluster,
      _createdAt, _updatedAt,
      "hasFeaturedImage": defined(featuredImage),
      "draftBody": body,
      "draftShopBlocks": shopBlocks,
      "draftProductItems": productItems,
      "draftFeaturedRef": featuredImage.asset._ref,
      "draftPullQuote": pullQuote,
      "publishedDoc": *[_type == "article" && !(_id in path("drafts.**")) && slug.current == ^.slug.current][0]{
        _id, _updatedAt,
        "body": body,
        "shopBlocks": shopBlocks,
        "productItems": productItems,
        "featuredRef": featuredImage.asset._ref,
        "pullQuote": pullQuote
      }
    }`,
    {},
    { perspective: 'raw', cache: 'no-store' } as Parameters<typeof sanity.fetch>[2],
  ) as unknown as RawDraft[];  // eslint-disable-line @typescript-eslint/no-explicit-any

  const drafts = raw.map(d => {
    const hasPub = !!d.publishedDoc;

    // Content comparison — only done when a published version exists
    let contentChanged = false;
    if (hasPub && d.publishedDoc) {
      contentChanged = isContentChanged(
        { body: d.draftBody, shopBlocks: d.draftShopBlocks, productItems: d.draftProductItems, featuredRef: d.draftFeaturedRef, pullQuote: d.draftPullQuote },
        { body: d.publishedDoc.body, shopBlocks: d.publishedDoc.shopBlocks, productItems: d.publishedDoc.productItems, featuredRef: d.publishedDoc.featuredRef, pullQuote: d.publishedDoc.pullQuote },
      );
    }

    return {
      _id: d._id,
      title: d.title,
      slug: d.slug,
      category: d.category,
      type: d.type,
      cluster: d.cluster,
      _createdAt: d._createdAt,
      _updatedAt: d._updatedAt,
      hasFeaturedImage: d.hasFeaturedImage,
      publishedDoc: d.publishedDoc ? { _id: d.publishedDoc._id, _updatedAt: d.publishedDoc._updatedAt } : null,
      contentChanged,
    };
  });

  return NextResponse.json({ drafts }, { headers: { 'Cache-Control': 'no-store' } });
}
