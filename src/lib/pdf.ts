"use client";

import html2canvas from "html2canvas";
import jsPDF from "jspdf";

export async function downloadPdfFromElement(
  element: HTMLElement,
  fileName: string,
  options?: { backgroundColor?: string; scale?: number },
) {
  const canvas = await html2canvas(element, {
    backgroundColor: options?.backgroundColor ?? "#070a12",
    scale: options?.scale ?? Math.min(2, window.devicePixelRatio || 1),
  });

  const imgData = canvas.toDataURL("image/png");
  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: "a4",
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();

  const padding = 32;
  const contentWidth = pageWidth - padding * 2;
  const imgProps = pdf.getImageProperties(imgData);
  const imgHeight = (imgProps.height * contentWidth) / imgProps.width;

  let y = padding;
  let remaining = imgHeight;
  let srcY = 0;

  const pixelRatio = canvas.height / imgHeight;

  while (remaining > 0) {
    const sliceHeight = Math.min(remaining, pageHeight - padding * 2);
    const sliceCanvas = document.createElement("canvas");
    sliceCanvas.width = canvas.width;
    sliceCanvas.height = Math.max(1, Math.floor(sliceHeight * pixelRatio));

    const ctx = sliceCanvas.getContext("2d");
    if (!ctx) break;

    ctx.drawImage(
      canvas,
      0,
      Math.floor(srcY * pixelRatio),
      canvas.width,
      sliceCanvas.height,
      0,
      0,
      canvas.width,
      sliceCanvas.height,
    );

    const sliceData = sliceCanvas.toDataURL("image/png");
    const sliceHeightPt = sliceHeight;
    pdf.addImage(sliceData, "PNG", padding, y, contentWidth, sliceHeightPt);

    remaining -= sliceHeight;
    srcY += sliceHeight;
    if (remaining > 0) {
      pdf.addPage();
      y = padding;
    }
  }

  pdf.save(fileName);
}
