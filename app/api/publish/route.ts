import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@sanity/client';
import Anthropic from '@anthropic-ai/sdk';

export const maxDuration = 300;

const sanity = createClient({
  projectId: process.env.SANITY_PROJECT_ID!,
  dataset: process.env.SANITY_DATASET ?? 'production',
  token: process.env.SANITY_TOKEN!,
  apiVersion: '2024-01-01',
  useCdn: false,
  requestTagPrefix: 'admin',
});

function key() { return Math.random().toString(36).slice(2, 10); }

type PTSpan = { _type: 'span'; _key: string; text: string; marks: string[] };
type PTMarkDef = { _type: string; _key: string; href?: string };
type PTBlock = { _type: 'block'; _key: string; style: string; markDefs: PTMarkDef[]; children: PTSpan[]; listItem?: string; level?: number };

function parseInline(text: string): { children: PTSpan[]; markDefs: PTMarkDef[] } {
  const children: PTSpan[] = [];
  const markDefs: PTMarkDef[] = [];
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**')) {
      children.push({ _type: 'span', _key: key(), text: part.slice(2, -2), marks: ['strong'] });
    } else if (part.startsWith('*') && part.endsWith('*') && !part.startsWith('**')) {
      children.push({ _type: 'span', _key: key(), text: part.slice(1, -1), marks: ['em'] });
    } else {
      const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const mk = key();
        markDefs.push({ _type: 'link', _key: mk, href: linkMatch[2] });
        children.push({ _type: 'span', _key: key(), text: linkMatch[1], marks: [mk] });
      } else {
        children.push({ _type: 'span', _key: key(), text: part, marks: [] });
      }
    }
  }
  return { children, markDefs };
}

function markdownToPortableText(markdown: string): PTBlock[] {
  const blocks: PTBlock[] = [];
  const lines = markdown.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) { i++; continue; }
    if (line.trim() === '---' || line.trim() === '***') { i++; continue; }

    if (line.startsWith('### ')) {
      const { children, markDefs } = parseInline(line.slice(4).trim());
      blocks.push({ _type: 'block', _key: key(), style: 'h3', markDefs, children });
      i++; continue;
    }
    if (line.startsWith('## ')) {
      const { children, markDefs } = parseInline(line.slice(3).trim());
      blocks.push({ _type: 'block', _key: key(), style: 'h2', markDefs, children });
      i++; continue;
    }
    if (line.startsWith('# ')) {
      const { children, markDefs } = parseInline(line.slice(2).trim());
      blocks.push({ _type: 'block', _key: key(), style: 'h2', markDefs, children });
      i++; continue;
    }
    if (/^[*-] /.test(line)) {
      const { children, markDefs } = parseInline(line.slice(2).trim());
      blocks.push({ _type: 'block', _key: key(), style: 'normal', listItem: 'bullet', level: 1, markDefs, children });
      i++; continue;
    }

    // Paragraph: collect consecutive content lines
    const paraLines: string[] = [];
    while (i < lines.length && lines[i].trim() && !lines[i].startsWith('#') && !/^[*-] /.test(lines[i])) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length > 0) {
      const { children, markDefs } = parseInline(paraLines.join(' '));
      blocks.push({ _type: 'block', _key: key(), style: 'normal', markDefs, children });
    }
  }

  return blocks;
}

// Generates a real image description using Claude Haiku Vision.
// Always returns a string — falls back to headingContext if Vision fails.
async function generateAltText(imageUrl: string, headingContext: string): Promise<string> {
  if (!process.env.ANTHROPIC_API_KEY) return headingContext;
  try {
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    // Fetch image as base64 (SDK 0.24 doesn't support url source type)
    const imgRes = await fetch(imageUrl);
    if (!imgRes.ok) return headingContext;
    const buffer = Buffer.from(await imgRes.arrayBuffer());
    const b64 = buffer.toString('base64');
    const mediaType = (imgRes.headers.get('content-type') ?? 'image/jpeg') as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

    const response = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 80,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: b64 } },
          {
            type: 'text',
            text: `Write alt text for this home decor image. Context: it illustrates "${headingContext}". One sentence, under 120 characters, describing what is literally visible. No preamble, start directly.`,
          },
        ],
      }],
    });
    const text = response.content[0].type === 'text' ? response.content[0].text.trim() : '';
    return text.slice(0, 125) || headingContext;
  } catch {
    return headingContext;
  }
}

async function uploadImageUrl(imageUrl: string, filename: string) {
  const imgRes = await fetch(imageUrl);
  const imgBuffer = Buffer.from(await imgRes.arrayBuffer());
  const asset = await sanity.assets.upload('image', imgBuffer, {
    filename,
    contentType: 'image/jpeg',
  });
  return asset._id;
}

function extractIntro(markdown: string): string {
  const lines = markdown.split('\n');
  const paraLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith('#')) break;
    const trimmed = line.trim();
    if (trimmed) paraLines.push(trimmed);
    if (paraLines.length >= 3) break;
  }
  return paraLines.join(' ').slice(0, 320).trim();
}

function extractPullQuote(markdown: string): string {
  const lines = markdown.split('\n');
  let pastIntro = false;
  let fallback = '';
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith('#')) { pastIntro = true; continue; }
    if (!pastIntro) continue;
    const plain = t.replace(/\*\*/g, '').replace(/\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    const sentences = plain.split(/(?<=[.!?])\s+/);
    for (const s of sentences) {
      const len = s.length;
      if (s.startsWith('-') || s.startsWith('[') || s.startsWith('!')) continue;
      // Ideal: punchy sentence 40–160 chars
      if (len >= 40 && len <= 160) return s.trim();
      // Keep a fallback: anything 25–200 chars
      if (len >= 25 && len <= 200 && !fallback) fallback = s.trim();
    }
  }
  return fallback;
}

function mapContentType(sheetType: string): string {
  if (sheetType === 'roundup') return 'roundup';
  if (sheetType === 'gift-guide') return 'gift-guide';
  if (sheetType === 'product-review') return 'roundup';
  return 'info';
}

function buildKicker(category: string, wordCount: number): string {
  const CAT_LABELS: Record<string, string> = {
    'living-room': 'Living Room', bedroom: 'Bedroom', kitchen: 'Kitchen & Dining',
    bathroom: 'Bathroom', 'home-office': 'Home Office', entryway: 'Entryway',
    style: 'Style', guides: 'Guide', 'gift-guides': 'Gifts',
  };
  const label = CAT_LABELS[category] ?? category;
  const mins = Math.max(3, Math.round(wordCount / 200));
  return `${label} · ${mins} min read`;
}

export async function POST(req: NextRequest) {
  const { title, slug, body, category, type, cluster, isMother, featuredImageUrl, sectionImages, pinterestPins, shopBlocks, productItems, publishedAt } = await req.json();

  if (!title || !slug || !body) {
    return NextResponse.json({ error: 'title, slug, and body are required' }, { status: 400 });
  }

  // Block placeholder content from reaching Sanity
  if (body && (body.includes('IMAGE_PLACEHOLDER') || body.includes('ALT_TEXT_PENDING'))) {
    return NextResponse.json(
      { error: 'Article body contains placeholder text (IMAGE_PLACEHOLDER or ALT_TEXT_PENDING). Replace all placeholders before publishing.' },
      { status: 400 }
    );
  }

  // Convert markdown body → Sanity Portable Text
  const portableBody = markdownToPortableText(body);

  // Strip leading heading block if it duplicates the article title
  // (Claude often opens the article with # Title or ## Title)
  if (portableBody.length > 0) {
    const first = portableBody[0];
    if ((first.style === 'h1' || first.style === 'h2') && first.children?.[0]) {
      const headingText = first.children[0].text?.trim().toLowerCase() ?? '';
      const titleText = title.trim().toLowerCase();
      if (headingText === titleText || titleText.includes(headingText) || headingText.includes(titleText.slice(0, 30))) {
        portableBody.shift();
      }
    }
  }

  // Upload featured image
  let featuredImage = null;
  if (featuredImageUrl) {
    try {
      const assetId = await uploadImageUrl(featuredImageUrl, `${slug}-featured.jpg`);
      featuredImage = { _type: 'image', asset: { _type: 'reference', _ref: assetId } };
    } catch { /* continue without featured image */ }
  }

  // Upload section images and insert them after matching H2/H3 blocks.
  // Vision alt text is generated in parallel first, then images upload sequentially.
  if (Array.isArray(sectionImages) && sectionImages.length > 0) {
    // Step 1 — generate alt text in parallel for all images that have a URL
    const altResults = await Promise.all(
      sectionImages.map(section =>
        section.imageUrl
          ? generateAltText(section.imageUrl, section.altText || section.headingText)
          : Promise.resolve(section.altText ?? section.headingText)
      )
    );

    // Step 2 — upload and insert each image
    for (let si = 0; si < sectionImages.length; si++) {
      const section = sectionImages[si];
      if (!section.imageUrl) continue;
      try {
        const assetId = await uploadImageUrl(
          section.imageUrl,
          `${slug}-section-${section.headingText.slice(0, 30).replace(/[^a-z0-9]/gi, '-').toLowerCase()}.jpg`
        );
        const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
        const target = normalize(section.headingText);
        const headingIdx = portableBody.findIndex(b =>
          (b.style === 'h2' || b.style === 'h3') &&
          (b.children?.[0]?.text === section.headingText || normalize(b.children?.[0]?.text ?? '') === target)
        );
        if (headingIdx !== -1) {
          portableBody.splice(headingIdx + 1, 0, {
            _type: 'image',
            _key: key(),
            asset: { _type: 'reference', _ref: assetId },
            alt: altResults[si] || section.altText || section.headingText,
          } as any);
        }
      } catch { /* skip this image if upload fails */ }
    }
  }

  // Upload Pinterest pins to Sanity CDN (makes URLs permanent)
  const savedPins: any[] = [];
  if (Array.isArray(pinterestPins) && pinterestPins.length > 0) {
    await Promise.all(pinterestPins.map(async (pin: { url: string; layout: string }, i: number) => {
      if (!pin.url) return;
      try {
        const assetId = await uploadImageUrl(pin.url, `${slug}-pin-${i + 1}.jpg`);
        savedPins[i] = {
          _type: 'pinImage',
          _key: key(),
          asset: { _type: 'reference', _ref: assetId },
          layout: pin.layout ?? 'complete',
        };
      } catch { /* skip failed pin upload */ }
    }));
  }

  const intro = extractIntro(body);
  const pullQuote = extractPullQuote(body);
  const wordCount = body.split(/\s+/).length;
  const kicker = buildKicker(category, wordCount);

  const doc = {
    _type: 'article',
    title,
    slug: { _type: 'slug', current: slug },
    body: portableBody,
    intro: intro || null,
    pullQuote: pullQuote || null,
    kicker,
    category,
    type: mapContentType(type ?? ''),
    articleType: 'editorial',
    cluster: cluster ?? null,
    isMother: isMother ?? false,
    featuredImage,
    publishedAt: publishedAt ?? new Date().toISOString(),
    productItems: Array.isArray(productItems) && productItems.length > 0
      ? productItems.map((p: any) => ({
          _type: 'productItem',
          _key: key(),
          name: p.name ?? '',
          amazonUrl: p.amazonUrl ?? '',
          imageUrl: p.imageUrl ?? '',
          priceNow: p.priceNow ?? '',
          price1yrLow: p.price1yrLow ?? '',
          price1yrHigh: p.price1yrHigh ?? '',
          stars: p.stars ?? '',
          reviewCount: p.reviewCount ?? '',
          priceHistory: Array.isArray(p.priceHistory) ? p.priceHistory : [],
        }))
      : [],
    shopBlocks: Array.isArray(shopBlocks) && shopBlocks.length > 0
      ? shopBlocks.map((block: any) => ({
          _type: 'shopBlock',
          _key: key(),
          afterHeading: block.afterHeading,
          headingLevel: block.headingLevel ?? 'H2',
          products: (block.products ?? []).map((p: any) => ({
            _type: 'shopProduct',
            _key: key(),
            name: p.name ?? '',
            amazonUrl: p.amazonUrl ?? '',
            imageUrl: p.imageUrl ?? '',
            price: p.price ?? 0,
            highPrice: p.highPrice ?? null,
            stars: p.stars ?? 0,
            reviews: p.reviews ?? 0,
            low: p.low ?? p.price ?? 0,
            high: p.high ?? p.price ?? 0,
            priceHistory: Array.isArray(p.priceHistory) ? p.priceHistory : [],
            badge: p.badge ?? 'pick',
          })),
        }))
      : [],
  };

  const created = await sanity.create(doc);

  // Auto-purge Cloudflare cache after publish
  try {
    const zoneId = process.env.CLOUDFLARE_ZONE_ID;
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (zoneId && token) {
      await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ purge_everything: true }),
      });
    }
  } catch { /* non-fatal — article is published even if purge fails */ }

  return NextResponse.json({ id: created._id, slug });
}
