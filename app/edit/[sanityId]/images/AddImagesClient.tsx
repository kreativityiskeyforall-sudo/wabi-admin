'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';

type SectionImg = { headingText: string; prompt: string; enabled: boolean; url: string | null; alt: string; assetRef: string | null };
type FeaturedImg = { prompt: string; url: string | null };

function fallbackDownload(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function downloadImage(imageUrl: string, filename: string) {
  const res = await fetch(`/api/proxy-image?url=${encodeURIComponent(imageUrl)}`);
  const blob = await res.blob();
  if ('showSaveFilePicker' in window) {
    try {
      const handle = await (window as any).showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: 'Image', accept: { 'image/jpeg': ['.jpg'] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch { /* fall through */ }
  }
  fallbackDownload(blob, filename);
}

export default function AddImagesClient({ sanityId }: { sanityId: string }) {
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [slug, setSlug] = useState('');
  const [sections, setSections] = useState<SectionImg[]>([]);
  const [featured, setFeatured] = useState<FeaturedImg>({ prompt: '', url: null });
  const [generatingPrompts, setGeneratingPrompts] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generatingFeatured, setGeneratingFeatured] = useState(false);
  const [uploadingFeatured, setUploadingFeatured] = useState(false);
  const [regenIdx, setRegenIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [savingFeatured, setSavingFeatured] = useState(false);
  const [savedFeatured, setSavedFeatured] = useState(false);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState<string | null>(null);
  const [uploadingIdx, setUploadingIdx] = useState<number | null>(null);
  const [articleMarkdown, setArticleMarkdown] = useState('');

  useEffect(() => {
    fetch(`/api/edit-article?id=${sanityId}`)
      .then(r => r.json())
      .then(data => {
        if (data.error) { setError(data.error); return; }
        setTitle(data.title);
        setCategory(data.category);
        setSlug(data.slug);
        setArticleMarkdown(data.markdown ?? '');

        const headings = data.markdown
          .split('\n')
          .filter((l: string) => l.startsWith('## ') || l.startsWith('### '))
          .map((l: string) => l.replace(/^#{2,3} /, '').trim())
          .filter((h: string) => h.length > 0);

        // Build a map of heading → existing Sanity asset (url, alt, assetRef)
        const sanityAssetMap: Record<string, { url: string; alt: string; assetRef: string }> = {};
        for (const img of data.existingImages ?? []) {
          if (img.headingText && img.assetRef) {
            const cdnUrl = `https://cdn.sanity.io/images/2t1zjo13/production/${img.assetRef.replace('image-', '').replace(/-(?:jpg|png|webp)$/, (m: string) => m.replace('-', '.'))}`;
            sanityAssetMap[img.headingText] = { url: cdnUrl, alt: img.alt ?? '', assetRef: img.assetRef };
          }
        }

        // Restore from localStorage (overrides Sanity if present — means user regenerated)
        const savedRaw = localStorage.getItem(`add-images-${sanityId}`);
        let savedUrls: Record<string, string> = {};
        let savedPrompts: Record<string, string> = {};
        let savedEnabled: Record<string, boolean> = {};
        let savedFeatured: FeaturedImg = { prompt: '', url: null };
        let savedAlts: Record<string, string> = {};
        if (savedRaw) {
          try {
            const parsed = JSON.parse(savedRaw);
            savedUrls    = parsed.urls    ?? {};
            savedPrompts = parsed.prompts ?? {};
            savedEnabled = parsed.enabled ?? {};
            savedFeatured = parsed.featured ?? { prompt: '', url: null };
            savedAlts    = parsed.alts    ?? {};
          } catch { /* ignore */ }
        }

        setFeatured(savedFeatured);
        setSections(headings.map((h: string) => {
          const existing = sanityAssetMap[h];
          const hasNewImage = !!savedUrls[h];
          return {
            headingText: h,
            prompt: savedPrompts[h] ?? '',
            enabled: savedEnabled[h] !== undefined ? savedEnabled[h] : true,
            url: savedUrls[h] ?? existing?.url ?? null,
            alt: hasNewImage ? (savedAlts[h] ?? '') : (savedAlts[h] ?? existing?.alt ?? ''),
            assetRef: hasNewImage ? null : (existing?.assetRef ?? null),
          };
        }));
      })
      .catch(() => setError('Failed to load article'))
      .finally(() => setLoading(false));
  }, [sanityId]);

  const persistAll = (secs: SectionImg[], feat: FeaturedImg) => {
    const urls: Record<string, string> = {};
    const prompts: Record<string, string> = {};
    const enabled: Record<string, boolean> = {};
    const alts: Record<string, string> = {};
    for (const s of secs) {
      if (s.url) urls[s.headingText] = s.url;
      if (s.prompt) prompts[s.headingText] = s.prompt;
      enabled[s.headingText] = s.enabled;
      if (s.alt) alts[s.headingText] = s.alt;
    }
    localStorage.setItem(`add-images-${sanityId}`, JSON.stringify({ urls, prompts, enabled, featured: feat, alts }));
  };

  const persistSections = (secs: SectionImg[]) => persistAll(secs, featured);
  const persistFeatured = (feat: FeaturedImg) => persistAll(sections, feat);

  // ── Featured image ──────────────────────────────────────────────────────────

  const generateFeaturedImage = async () => {
    if (!featured.prompt.trim()) { setError('Add a prompt for the featured image first.'); return; }
    setGeneratingFeatured(true); setError('');
    try {
      const res = await fetch('/api/generate-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompts: [{ prompt: featured.prompt, model: 'ultra', label: 'featured', width: 1200, height: 800 }],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Generation failed');
      const url = data.images?.[0]?.url;
      if (url) {
        const newF = { ...featured, url };
        setFeatured(newF);
        persistFeatured(newF);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Featured image generation failed');
    } finally {
      setGeneratingFeatured(false);
    }
  };

  const uploadFeaturedImage = async (file: File) => {
    setUploadingFeatured(true); setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/upload-image', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Upload failed');
      const newF = { ...featured, url: data.url };
      setFeatured(newF);
      persistFeatured(newF);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploadingFeatured(false);
    }
  };

  const saveFeaturedToSanity = async () => {
    if (!featured.url) { setError('Generate or upload a featured image first.'); return; }
    setSavingFeatured(true); setError('');
    try {
      const res = await fetch('/api/save-featured-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sanityId, imageUrl: featured.url, slug }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? 'Save failed');
      setSavedFeatured(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSavingFeatured(false);
    }
  };

  // ── Section prompts + images ────────────────────────────────────────────────

  const generatePrompts = async () => {
    const enabledSections = sections.filter(s => s.enabled);
    const headings = enabledSections.map(s => s.headingText);
    if (!headings.length) return;
    setGeneratingPrompts(true); setError('');
    try {
      const res = await fetch('/api/generate-image-prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ articleTitle: title, category, headings, articleMarkdown, includePins: false }),
      });
      const result = await res.json();
      if (!res.ok || !result.sectionPrompts) throw new Error(result.error ?? 'Failed to generate prompts');
      const promptMap = Object.fromEntries(
        headings.map((h, i) => [h, result.sectionPrompts[i] ?? ''])
      );
      const updated = sections.map(s => ({
        ...s,
        prompt: promptMap[s.headingText] ?? s.prompt,
      }));
      setSections(updated);
      persistSections(updated);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Prompt generation failed');
    } finally {
      setGeneratingPrompts(false);
    }
  };

  const generateImages = async () => {
    const enabled = sections.filter(s => s.enabled && s.prompt.trim());
    if (!enabled.length) { setError('Generate prompts first, then generate images.'); return; }
    setGenerating(true); setError('');
    try {
      const BATCH = 3;
      const newSections = [...sections];
      for (let i = 0; i < enabled.length; i += BATCH) {
        const batch = enabled.slice(i, i + BATCH);
        const res = await fetch('/api/generate-images', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompts: batch.map(s => ({
              prompt: s.prompt,
              model: 'pro',
              label: s.headingText,
              width: 1000,
              height: 1500,
            })),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? 'Generation failed');
        const urlMap = Object.fromEntries(data.images.map((img: any) => [img.label, img.url]));
        for (const s of batch) {
          const idx = newSections.findIndex(x => x.headingText === s.headingText);
          if (idx !== -1 && urlMap[s.headingText]) {
            newSections[idx] = { ...newSections[idx], url: urlMap[s.headingText], assetRef: null, alt: '' };
          }
        }
        setSections(prev => {
          const next = prev.map(x => {
            const updated = newSections.find(n => n.headingText === x.headingText);
            return updated ?? x;
          });
          persistAll(next, featured);
          return next;
        });
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Generation failed');
    } finally {
      setGenerating(false);
    }
  };

  const uploadSectionImage = async (idx: number, file: File) => {
    setUploadingIdx(idx); setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/upload-image', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Upload failed');
      // data.url = Sanity CDN URL; data.assetId = already-uploaded Sanity asset ID
      setSections(prev => {
        const updated = prev.map((x, j) => j === idx
          ? { ...x, url: data.url, enabled: true, assetRef: data.assetId ?? null, alt: '' }
          : x);
        persistAll(updated, featured);
        return updated;
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploadingIdx(null);
    }
  };

  const generateSingleImage = async (idx: number) => {
    const s = sections[idx];
    if (!s.prompt.trim()) { setError('Add a prompt for this section first.'); return; }
    setRegenIdx(idx); setError('');
    try {
      const res = await fetch('/api/generate-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompts: [{ prompt: s.prompt, model: 'pro', label: s.headingText, width: 1000, height: 1500 }],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Generation failed');
      const url = data.images?.[0]?.url;
      if (url) {
        setSections(prev => {
          const updated = prev.map((x, j) => j === idx ? { ...x, url, assetRef: null, alt: '' } : x);
          persistAll(updated, featured);
          return updated;
        });
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Generation failed');
    } finally {
      setRegenIdx(null);
    }
  };

  const handleSaveToSanity = async () => {
    const ready = sections.filter(s => s.enabled && s.url);
    if (!ready.length) { setError('Generate images first'); return; }
    setSaving(true); setError('');
    try {
      const res = await fetch('/api/add-section-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sanityId,
          sections: ready.map(s => ({
            headingText: s.headingText,
            imageUrl: s.url,
            altText: s.alt || s.headingText.replace(/^\d+\.\s*/, ''),
            assetRef: s.assetRef ?? null,
          })),
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? 'Save failed');
      setSaved(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const enabledCount = sections.filter(s => s.enabled).length;
  const generatedCount = sections.filter(s => s.url).length;
  const promptsReady = sections.filter(s => s.prompt.trim()).length;

  if (loading) return <div className="wsbody" style={{ padding: 40, color: 'var(--t3)' }}>Loading…</div>;

  return (
    <div className="wsbody">
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 16 }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.09em', color: 'var(--t3)', marginBottom: 4 }}>
            Add section images — published article
          </div>
          <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 18, fontWeight: 400, maxWidth: 600 }}>{title}</div>
          <div style={{ fontSize: 11, color: 'var(--t3)', marginTop: 3 }}>
            {sections.length} sections (H2+H3) · {enabledCount} enabled · {promptsReady} prompts ready · {generatedCount} generated
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Link href={`/edit/${sanityId}`} className="btn btn-out btn-sm">← Edit text</Link>
          {generatedCount > 0 && !saved && (
            <button className="btn btn-sage" onClick={handleSaveToSanity} disabled={saving}>
              {saving ? '⟳ Saving…' : `↑ Save ${generatedCount} images to site`}
            </button>
          )}
          {saved && (
            <button className="btn btn-out btn-sm" onClick={() => setSaved(false)}>
              ↑ Re-save to site
            </button>
          )}
        </div>
      </div>

      {error && (
        <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 'var(--r)', padding: '10px 14px', color: '#991B1B', fontSize: 13, marginBottom: 14 }}>
          ✕ {error}
        </div>
      )}

      {/* ── FEATURED IMAGE ──────────────────────────────────────────────────── */}
      <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r)', marginBottom: 16, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderBottom: '1px solid var(--border)', background: 'var(--sbg)' }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>
            Featured Image <span style={{ fontSize: 10, fontWeight: 400, color: 'var(--t3)', marginLeft: 8 }}>1200×800 landscape · FLUX Dev</span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <label className="btn btn-out btn-sm" style={{ cursor: uploadingFeatured ? 'not-allowed' : 'pointer', opacity: uploadingFeatured ? 0.5 : 1 }}>
              {uploadingFeatured ? '⟳ Uploading…' : '↑ Upload'}
              <input type="file" accept="image/*" style={{ display: 'none' }}
                onChange={e => { const f = e.target.files?.[0]; if (f) uploadFeaturedImage(f); e.target.value = ''; }}
                disabled={uploadingFeatured}
              />
            </label>
            <button className="btn btn-out btn-sm" onClick={generateFeaturedImage} disabled={generatingFeatured || uploadingFeatured}>
              {generatingFeatured ? '⟳' : '⚡'} Generate
            </button>
            {featured.url && !savedFeatured && (
              <button className="btn btn-sage" onClick={saveFeaturedToSanity} disabled={savingFeatured}>
                {savingFeatured ? '⟳ Saving…' : '↑ Save to site'}
              </button>
            )}
            {savedFeatured && (
              <button className="btn btn-out btn-sm" onClick={() => setSavedFeatured(false)}>↑ Re-save</button>
            )}
          </div>
        </div>
        <div style={{ padding: '10px 14px' }}>
          <textarea
            className="prompt-ta"
            value={featured.prompt}
            placeholder="Write a prompt for the featured image (1200×800 landscape)…"
            onChange={e => {
              const newF = { ...featured, prompt: e.target.value };
              setFeatured(newF);
              persistFeatured(newF);
            }}
          />
          {featured.url && (
            <div style={{ marginTop: 10, display: 'flex', alignItems: 'flex-start', gap: 12 }}>
              <img src={featured.url} alt="Featured" style={{ width: 240, aspectRatio: '3/2', objectFit: 'cover', borderRadius: 4 }} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 11, color: 'var(--sage)' }}>✓ Generated</span>
                <button
                  className="btn btn-out btn-sm"
                  style={{ fontSize: 10 }}
                  onClick={() => downloadImage(featured.url!, `${slug}-featured.jpg`).catch(() => {})}
                >
                  ↓ Download
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Section prompts ─────────────────────────────────────────────────── */}
      <div style={{ background: 'var(--sbg)', border: '1px solid #C8D9C0', borderRadius: 'var(--r)', padding: '12px 16px', marginBottom: 16, display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 12, color: 'var(--t2)', fontWeight: 500 }}>Step 1:</div>
        <button className="btn btn-amber" onClick={generatePrompts} disabled={generatingPrompts || sections.length === 0}>
          {generatingPrompts ? '⟳ Claude is writing prompts…' : '✦ Generate image prompts with Claude'}
        </button>
        <div style={{ fontSize: 12, color: 'var(--t3)' }}>Claude writes a detailed scene for each section → you review + edit → then generate images</div>
      </div>

      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <button className="btn btn-dark" onClick={generateImages} disabled={generating || promptsReady === 0}>
          {generating ? '⟳ Generating images…' : `⚡ Generate all images (FLUX Schnell · 1000×1500px)`}
        </button>
        {generating && <span style={{ fontSize: 12, color: 'var(--t3)', alignSelf: 'center' }}>Batching in groups of 3…</span>}
      </div>

      {saved && (
        <div style={{ background: 'var(--sbg)', border: '1px solid #C8D9C0', borderRadius: 'var(--r)', padding: '12px 16px', marginBottom: 14, fontSize: 13, color: 'var(--sage)' }}>
          ✓ Section images saved — Cloudflare rebuilds in ~3 min.{' '}
          <a href={`https://decoreixy.com/${category}/${slug}`} target="_blank" rel="noopener" style={{ color: 'var(--sage)', fontWeight: 700 }}>View live ↗</a>
        </div>
      )}

      {savedFeatured && (
        <div style={{ background: 'var(--sbg)', border: '1px solid #C8D9C0', borderRadius: 'var(--r)', padding: '12px 16px', marginBottom: 14, fontSize: 13, color: 'var(--sage)' }}>
          ✓ Featured image saved — Cloudflare rebuilds in ~3 min.
        </div>
      )}

      {/* Section list */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {sections.map((s, i) => (
          <div key={i} style={{
            background: 'var(--surface)', border: '1px solid var(--border)',
            borderRadius: 'var(--r)', padding: '12px 14px',
            opacity: s.enabled ? 1 : 0.45,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <input
                type="checkbox"
                checked={s.enabled}
                onChange={e => { const n = sections.map((x, j) => j === i ? { ...x, enabled: e.target.checked } : x); setSections(n); persistSections(n); }}
              />
              <span style={{ fontSize: 12, fontWeight: 600, flex: 1 }}>{s.headingText}</span>
              <label className="btn btn-out btn-sm" style={{ fontSize: 10, cursor: uploadingIdx === i ? 'not-allowed' : 'pointer', opacity: uploadingIdx === i ? 0.5 : 1 }}>
                {uploadingIdx === i ? '⟳' : '↑'} Upload
                <input type="file" accept="image/*" style={{ display: 'none' }}
                  onChange={e => { const f = e.target.files?.[0]; if (f) uploadSectionImage(i, f); e.target.value = ''; }}
                  disabled={uploadingIdx === i || !s.enabled}
                />
              </label>
              <button
                className="btn btn-out btn-sm"
                style={{ fontSize: 10 }}
                onClick={() => generateSingleImage(i)}
                disabled={regenIdx === i || generating || !s.enabled}
                title="Generate image for this section only"
              >
                {regenIdx === i ? '⟳' : '⚡'} Generate
              </button>
              {s.url && (
                <button
                  className="btn btn-out btn-sm"
                  style={{ fontSize: 10 }}
                  onClick={async () => {
                    setDownloading(`sec-${i}`);
                    await downloadImage(s.url!, `${s.headingText.slice(0, 25).replace(/\s+/g, '-').toLowerCase()}.jpg`).catch(() => {});
                    setDownloading(null);
                  }}
                  disabled={downloading === `sec-${i}`}
                >
                  {downloading === `sec-${i}` ? '⟳' : '↓'} Download
                </button>
              )}
            </div>

            <textarea
              className="prompt-ta"
              value={s.prompt}
              placeholder={generatingPrompts ? 'Claude is generating…' : 'Click "Generate image prompts with Claude" above to auto-fill, or type your own scene description here…'}
              onChange={e => { const n = sections.map((x, j) => j === i ? { ...x, prompt: e.target.value } : x); setSections(n); persistSections(n); }}
              disabled={!s.enabled}
            />

            {s.url && (
              <div style={{ marginTop: 8, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <img src={s.url} alt={s.headingText} style={{ width: 72, aspectRatio: '2/3', objectFit: 'cover', borderRadius: 4 }} />
                <span style={{ fontSize: 11, color: 'var(--sage)', marginTop: 4 }}>✓ {s.assetRef ? 'Existing' : 'New'}</span>
              </div>
            )}

            <input
              type="text"
              value={s.alt}
              placeholder={`Alt text — leave blank to use "${s.headingText.replace(/^\d+\.\s*/, '')}"`}
              onChange={e => {
                const n = sections.map((x, j) => j === i ? { ...x, alt: e.target.value } : x);
                setSections(n);
                persistSections(n);
              }}
              style={{ width: '100%', fontFamily: 'inherit', fontSize: 11, padding: '5px 8px', border: '1px solid var(--border)', borderRadius: 4, background: 'white', color: 'var(--t2)', boxSizing: 'border-box', marginTop: 6 }}
            />
          </div>
        ))}
      </div>

      {sections.length === 0 && !loading && (
        <div style={{ textAlign: 'center', padding: 40, color: 'var(--t3)', fontSize: 14 }}>
          No headings found in this article.
        </div>
      )}

      <style dangerouslySetInnerHTML={{ __html: `
        .prompt-ta { width: 100%; font-size: 11px; font-family: inherit; line-height: 1.55; color: var(--t2); border: 1px solid var(--border); border-radius: 4px; padding: 7px 10px; resize: vertical; background: white; min-height: 52px; box-sizing: border-box; outline: none; }
        .prompt-ta:focus { border-color: var(--amber); }
        .prompt-ta:disabled { background: var(--sbg); cursor: not-allowed; }
        .prompt-ta::placeholder { color: var(--t3); font-style: italic; }
      ` }} />
    </div>
  );
}
