import { NextResponse } from 'next/server';
import { createClient } from '@sanity/client';

const sanity = createClient({
  projectId: process.env.SANITY_PROJECT_ID!,
  dataset: process.env.SANITY_DATASET ?? 'production',
  token: process.env.SANITY_TOKEN!,
  apiVersion: '2024-01-01',
  useCdn: false,
  requestTagPrefix: 'admin',
});

function collectBodyText(body: unknown[]): string {
  if (!Array.isArray(body)) return '';
  return body.flatMap((raw: unknown) => {
    const b = raw as Record<string, unknown>;
    if (b._type !== 'block') return [];
    return (b.children as any[] ?? []).map((c: any) => c.text ?? '');
  }).join(' ');
}

export async function GET() {
  // Single query: all published articles
  const articles = await sanity.fetch(
    `*[_type == "article" && !(_id in path("drafts.**"))] | order(title asc) {
      _id, title, "slug": slug.current, category,
      body[]{ _type, style, children, alt, "assetRef": asset._ref, markDefs },
      "imageAlts": body[_type == "image"].alt
    }`
  );

  const allTitles: string[] = articles.map((a: any) => a.title).filter(Boolean);

  const placeholderArticles: Array<{ id: string; title: string; slug: string; category: string }> = [];
  const japandiAltArticles: Array<{ id: string; title: string; slug: string; category: string; images: string[] }> = [];
  const lostLinkArticles: Array<{ id: string; title: string; slug: string; category: string; matchedTitles: string[] }> = [];

  for (const article of articles) {
    const id: string = article._id;
    const title: string = article.title ?? '';
    const slug: string = article.slug ?? '';
    const category: string = article.category ?? '';
    const body: any[] = article.body ?? [];
    const imageAlts: string[] = (article.imageAlts ?? []).map((a: any) => String(a ?? ''));

    // Check 1: placeholder text in body or image alts
    const bodyText = collectBodyText(body);
    const hasPlaceholder = bodyText.includes('IMAGE_PLACEHOLDER') || bodyText.includes('ALT_TEXT_PENDING') ||
      imageAlts.some((a: string) => a.includes('IMAGE_PLACEHOLDER') || a.includes('ALT_TEXT_PENDING'));
    if (hasPlaceholder) placeholderArticles.push({ id, title, slug, category });

    // Check 2: non-Japandi articles with "japandi" in image alt text
    if (category !== 'japandi') {
      const badAlts = imageAlts.filter((a: string) => a.toLowerCase().includes('japandi'));
      if (badAlts.length > 0) japandiAltArticles.push({ id, title, slug, category, images: badAlts });
    }

    // Check 3: another article's full title appears as plain text without a link
    // Skip short titles to reduce false positives
    const matchedTitles: string[] = [];
    for (const otherTitle of allTitles) {
      if (otherTitle === title) continue;
      if (otherTitle.length < 20) continue;
      if (!bodyText.includes(otherTitle)) continue;
      // Check if it appears as linked text — if the same text exists in a linked span, skip
      const isLinked = body.some((block: any) => {
        if (block._type !== 'block') return false;
        const defs: any[] = block.markDefs ?? [];
        const linkKeys = new Set(defs.filter((d: any) => d._type === 'link').map((d: any) => d._key));
        const linkedText = (block.children ?? [])
          .filter((c: any) => c.marks?.some((m: string) => linkKeys.has(m)))
          .map((c: any) => c.text ?? '')
          .join('');
        return linkedText.includes(otherTitle.slice(0, 30));
      });
      if (!isLinked) matchedTitles.push(otherTitle);
    }
    if (matchedTitles.length > 0) lostLinkArticles.push({ id, title, slug, category, matchedTitles });
  }

  return NextResponse.json({ placeholderArticles, japandiAltArticles, lostLinkArticles });
}
