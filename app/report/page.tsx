import { cookies } from 'next/headers';

async function getReport() {
  const baseUrl = process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : 'http://localhost:3000';
  try {
    const res = await fetch(`${baseUrl}/api/content-report`, {
      cache: 'no-store',
      headers: { Cookie: (await cookies()).toString() },
    });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export default async function ReportPage() {
  const data = await getReport();
  if (!data) return (
    <div className="wsbody" style={{ padding: 40, color: 'var(--t3)' }}>
      Failed to load report. Make sure SANITY_TOKEN is set.
    </div>
  );

  const { placeholderArticles, japandiAltArticles, lostLinkArticles } = data;

  return (
    <div className="wsbody" style={{ maxWidth: 860 }}>
      <h1 style={{ fontFamily: "'Playfair Display', serif", fontWeight: 400, fontSize: 24, marginBottom: 4 }}>
        Content Report
      </h1>
      <p style={{ fontSize: 12, color: 'var(--t3)', marginBottom: 32 }}>
        Published articles only. Read-only — this page changes nothing.
      </p>

      <Section
        title="1. IMAGE_PLACEHOLDER or ALT_TEXT_PENDING in body"
        count={placeholderArticles.length}
        empty="No placeholder content found."
        color="#991B1B"
      >
        {placeholderArticles.map((a: any) => <ArticleRow key={a.id} a={a} />)}
      </Section>

      <Section
        title="2. Non-Japandi articles with 'Japandi' in image alt text"
        count={japandiAltArticles.length}
        empty="No mismatched alt text found."
        color="#92400E"
      >
        {japandiAltArticles.map((a: any) => (
          <ArticleRow key={a.id} a={a}>
            <div style={{ fontSize: 11, color: 'var(--t3)', marginTop: 2 }}>
              {a.images.slice(0, 2).map((img: string, i: number) => (
                <div key={i} style={{ fontStyle: 'italic' }}>
                  &ldquo;{img.slice(0, 90)}{img.length > 90 ? '…' : ''}&rdquo;
                </div>
              ))}
              {a.images.length > 2 && <div>…and {a.images.length - 2} more</div>}
            </div>
          </ArticleRow>
        ))}
      </Section>

      <Section
        title="3. Another article's title appears as plain text — possible lost link"
        count={lostLinkArticles.length}
        empty="No unlinked article titles found."
        color="#1E40AF"
      >
        {lostLinkArticles.map((a: any) => (
          <ArticleRow key={a.id} a={a}>
            <div style={{ fontSize: 11, color: 'var(--t3)', marginTop: 2 }}>
              {a.matchedTitles.slice(0, 3).map((t: string, i: number) => (
                <div key={i}>→ &ldquo;{t.slice(0, 80)}{t.length > 80 ? '…' : ''}&rdquo;</div>
              ))}
              {a.matchedTitles.length > 3 && <div>…and {a.matchedTitles.length - 3} more</div>}
            </div>
          </ArticleRow>
        ))}
      </Section>
    </div>
  );
}

function Section({ title, count, empty, color, children }: {
  title: string; count: number; empty: string; color: string; children: React.ReactNode;
}) {
  return (
    <div style={{ marginBottom: 36 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
        <h2 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>{title}</h2>
        {count > 0 && (
          <span style={{ background: color, color: 'white', borderRadius: 10, padding: '2px 8px', fontSize: 11, fontWeight: 700 }}>
            {count}
          </span>
        )}
      </div>
      {count === 0
        ? <p style={{ fontSize: 13, color: 'var(--t3)', fontStyle: 'italic' }}>{empty}</p>
        : <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{children}</div>
      }
    </div>
  );
}

function ArticleRow({ a, children }: {
  a: { id: string; title: string; slug: string; category: string };
  children?: React.ReactNode;
}) {
  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r)', padding: '10px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ fontSize: 13, fontWeight: 500, flex: 1, minWidth: 0 }}>
          {a.title}
          <span style={{ fontSize: 10, color: 'var(--t3)', marginLeft: 8 }}>{a.category}</span>
        </div>
        <a
          href={`/edit/${a.id}`}
          style={{ fontSize: 11, color: 'var(--sage)', fontWeight: 700, textDecoration: 'none', flexShrink: 0 }}
        >
          Edit ↗
        </a>
      </div>
      {children}
    </div>
  );
}
