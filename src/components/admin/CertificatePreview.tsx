import { useEffect, useRef, useState } from 'react';
import { pdfjs } from 'react-pdf';
import type { CertificateTemplate, NameLayout } from '@/lib/certificates';

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

const CSS_FONTS: Record<NameLayout['font'], { family: string; weight: number; style: string }> = {
  'Times Bold Italic': { family: '"Times New Roman", Times, serif', weight: 700, style: 'italic' },
  'Times Bold': { family: '"Times New Roman", Times, serif', weight: 700, style: 'normal' },
  'Times Italic': { family: '"Times New Roman", Times, serif', weight: 400, style: 'italic' },
  'Times': { family: '"Times New Roman", Times, serif', weight: 400, style: 'normal' },
  'Helvetica Bold': { family: 'Helvetica, Arial, sans-serif', weight: 700, style: 'normal' },
  'Helvetica': { family: 'Helvetica, Arial, sans-serif', weight: 400, style: 'normal' },
  'Courier Bold': { family: '"Courier New", Courier, monospace', weight: 700, style: 'normal' },
};

interface CertificatePreviewProps {
  template: CertificateTemplate;
  layout: NameLayout;
  sampleName: string;
  onPlace: (x: number, y: number) => void;
}

/**
 * Shows the template with the sample name drawn where it will appear.
 * Clicking anywhere on the template moves the name to that spot.
 */
export function CertificatePreview({ template, layout, sampleName, onPlace }: CertificatePreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [displayWidth, setDisplayWidth] = useState(0);
  const [pageWidthPt, setPageWidthPt] = useState(0);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setDisplayWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Turn the template into one still image (page 1 of a PDF is drawn once at high resolution).
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setError(null);
    setImageUrl(null);
    setPageWidthPt(0);

    (async () => {
      try {
        if (template.kind === 'pdf') {
          const pdf = await pdfjs.getDocument({ data: new Uint8Array(template.bytes.slice(0)) }).promise;
          const page = await pdf.getPage(1);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(1600 / base.width, 3) });
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          await page.render({ canvas, viewport }).promise;
          const url = canvas.toDataURL('image/png');
          await pdf.destroy();
          if (cancelled) return;
          setPageWidthPt(base.width);
          setImageUrl(url);
        } else {
          objectUrl = URL.createObjectURL(
            new Blob([template.bytes], { type: template.kind === 'png' ? 'image/png' : 'image/jpeg' }),
          );
          if (!cancelled) setImageUrl(objectUrl);
        }
      } catch (err) {
        if (!cancelled) setError(`Could not open this template: ${(err as Error).message}`);
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [template]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    onPlace(Math.min(Math.max(x, 0), 1), Math.min(Math.max(y, 0), 1));
  };

  const scale = pageWidthPt > 0 ? displayWidth / pageWidthPt : 0;
  const cssFont = CSS_FONTS[layout.font];
  const text = layout.uppercase ? sampleName.toUpperCase() : sampleName;

  return (
    <div ref={containerRef} className="w-full min-w-0">
      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-sm text-red-700">{error}</div>
      ) : !imageUrl ? (
        <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          Loading template…
        </div>
      ) : (
        <div
          className="relative cursor-crosshair overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm"
          onClick={handleClick}
        >
          <img
            src={imageUrl}
            alt="Certificate template"
            className="block w-full select-none"
            draggable={false}
            onLoad={(e) => {
              if (template.kind !== 'pdf') setPageWidthPt(e.currentTarget.naturalWidth * 0.75);
            }}
            onError={() => setError('Could not open this image.')}
          />

          {scale > 0 && text && (
            <>
              <div
                className="pointer-events-none absolute whitespace-nowrap leading-none"
                style={{
                  left: `${layout.x * 100}%`,
                  top: `${layout.y * 100}%`,
                  transform: layout.align === 'left' ? 'translate(0, -80%)' : 'translate(-50%, -80%)',
                  fontFamily: cssFont.family,
                  fontWeight: cssFont.weight,
                  fontStyle: cssFont.style,
                  fontSize: `${layout.fontSize * scale}px`,
                  color: layout.color,
                }}
              >
                {text}
              </div>
              <div
                className="pointer-events-none absolute border-t border-dashed border-sky-500/70"
                style={{
                  left: `${(layout.align === 'left' ? layout.x : layout.x - layout.maxWidth / 2) * 100}%`,
                  width: `${layout.maxWidth * 100}%`,
                  top: `${layout.y * 100}%`,
                }}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
