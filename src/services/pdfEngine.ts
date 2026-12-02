import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import { PdfPageDraft } from "../types/studio";

export async function generatePdfDocument(params: {
  pages: PdfPageDraft[];
  textContent: string;
  documentTitle: string;
  pageSize: "A4" | "Letter" | "Fit";
  marginPx: number;
}): Promise<{ blob: Blob; dataUrl: string; sizeBytes: number; pageCount: number }> {
  const pdfDoc = await PDFDocument.create();
  if (params.documentTitle.trim()) {
    pdfDoc.setTitle(params.documentTitle.trim());
  }
  pdfDoc.setCreator("Atelier Frame");

  const pageDims =
    params.pageSize === "Letter"
      ? { w: 612, h: 792 }
      : { w: 595.28, h: 841.89 }; // A4

  // 1. Add image and existing PDF pages
  for (const item of params.pages) {
    if (item.kind === "pdf" && item.pdfBytes) {
      const donor = await PDFDocument.load(item.pdfBytes);
      const copied = await pdfDoc.copyPages(donor, donor.getPageIndices());
      for (const p of copied) {
        if (item.rotation) {
          p.setRotation(degrees((p.getRotation().angle + item.rotation) % 360));
        }
        pdfDoc.addPage(p);
      }
      continue;
    }

    // Image page -> convert cleanly to PNG/JPG bytes via Canvas if needed
    const imgBytes = await fetch(item.dataUrl).then((r) => r.arrayBuffer());
    const isPng = item.dataUrl.startsWith("data:image/png");
    let embedded;
    try {
      embedded = isPng ? await pdfDoc.embedPng(imgBytes) : await pdfDoc.embedJpg(imgBytes);
    } catch {
      // Fallback: re-encode as PNG via canvas
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = item.dataUrl;
      });
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext("2d")!.drawImage(img, 0, 0);
      const pngUrl = c.toDataURL("image/png");
      const pngBuf = await fetch(pngUrl).then((r) => r.arrayBuffer());
      embedded = await pdfDoc.embedPng(pngBuf);
    }

    const rotatedSwap = item.rotation === 90 || item.rotation === 270;
    const iw = rotatedSwap ? embedded.height : embedded.width;
    const ih = rotatedSwap ? embedded.width : embedded.height;

    const pw = params.pageSize === "Fit" ? iw + params.marginPx * 2 : pageDims.w;
    const ph = params.pageSize === "Fit" ? ih + params.marginPx * 2 : pageDims.h;
    const page = pdfDoc.addPage([pw, ph]);

    const availW = Math.max(40, pw - params.marginPx * 2);
    const availH = Math.max(40, ph - params.marginPx * 2);
    const scale = Math.min(availW / iw, availH / ih);
    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;

    page.drawImage(embedded, {
      x: (pw - drawW) / 2,
      y: (ph - drawH) / 2,
      width: drawW,
      height: drawH,
      rotate: degrees(item.rotation),
    });
  }

  // 2. Append structured Markdown / Text notes pages if provided
  if (params.textContent.trim()) {
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    let page = pdfDoc.addPage([pageDims.w, pageDims.h]);
    let y = pageDims.h - 56;
    const marginX = 52;
    const maxWidth = pageDims.w - marginX * 2;

    const lines = params.textContent.split(/\r?\n/);
    for (const rawLine of lines) {
      const isHeading = rawLine.startsWith("# ");
      const isSub = rawLine.startsWith("## ");
      const clean = rawLine.replace(/^#{1,3}\s+/, "");
      const font = isHeading || isSub ? fontBold : fontRegular;
      const size = isHeading ? 18 : isSub ? 14 : 11;
      const lineHeight = isHeading ? 26 : isSub ? 20 : 16;

      if (!clean.trim()) {
        y -= 10;
        if (y < 56) {
          page = pdfDoc.addPage([pageDims.w, pageDims.h]);
          y = pageDims.h - 56;
        }
        continue;
      }

      const words = clean.split(" ");
      let current = "";
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (font.widthOfTextAtSize(test, size) > maxWidth && current) {
          page.drawText(current, { x: marginX, y, size, font, color: rgb(0.1, 0.11, 0.13) });
          y -= lineHeight;
          current = word;
          if (y < 56) {
            page = pdfDoc.addPage([pageDims.w, pageDims.h]);
            y = pageDims.h - 56;
          }
        } else {
          current = test;
        }
      }
      if (current) {
        page.drawText(current, { x: marginX, y, size, font, color: rgb(0.1, 0.11, 0.13) });
        y -= lineHeight + (isHeading ? 6 : 2);
        if (y < 56) {
          page = pdfDoc.addPage([pageDims.w, pageDims.h]);
          y = pageDims.h - 56;
        }
      }
    }
  }

  if (pdfDoc.getPageCount() === 0) {
    pdfDoc.addPage([pageDims.w, pageDims.h]);
  }

  const bytes = await pdfDoc.save({ useObjectStreams: true });
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
  const dataUrl = await new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(blob);
  });

  return {
    blob,
    dataUrl,
    sizeBytes: blob.size,
    pageCount: pdfDoc.getPageCount(),
  };
}
