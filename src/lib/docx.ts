"use client";

import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";

function inlineRuns(text: string) {
  const runs: TextRun[] = [];
  let i = 0;

  const pushText = (t: string) => {
    if (!t) return;
    runs.push(new TextRun({ text: t }));
  };

  while (i < text.length) {
    const boldAt = text.indexOf("**", i);
    const codeAt = text.indexOf("`", i);

    const nextAt =
      boldAt === -1
        ? codeAt
        : codeAt === -1
          ? boldAt
          : Math.min(boldAt, codeAt);

    if (nextAt === -1) {
      pushText(text.slice(i));
      break;
    }

    pushText(text.slice(i, nextAt));

    if (nextAt === boldAt) {
      const end = text.indexOf("**", nextAt + 2);
      if (end === -1) {
        pushText(text.slice(nextAt));
        break;
      }
      const content = text.slice(nextAt + 2, end);
      runs.push(new TextRun({ text: content, bold: true }));
      i = end + 2;
      continue;
    }

    const end = text.indexOf("`", nextAt + 1);
    if (end === -1) {
      pushText(text.slice(nextAt));
      break;
    }
    const content = text.slice(nextAt + 1, end);
    runs.push(new TextRun({ text: content, font: "Consolas" }));
    i = end + 1;
  }

  return runs.length ? runs : [new TextRun({ text })];
}

function lineToParagraph(line: string) {
  const trimmed = line.trimEnd();
  if (!trimmed) return new Paragraph({ text: "" });

  const heading = /^(#{1,3})\s+(.*)$/.exec(trimmed);
  if (heading) {
    const level = heading[1].length;
    const text = heading[2].trim();
    return new Paragraph({
      children: inlineRuns(text),
      heading: level === 1 ? HeadingLevel.TITLE : level === 2 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2,
    });
  }

  const bullet = /^-\s+(.*)$/.exec(trimmed);
  if (bullet) {
    return new Paragraph({
      children: inlineRuns(bullet[1].trim()),
      bullet: { level: 0 },
    });
  }

  const hr = /^---+$/.test(trimmed);
  if (hr) return new Paragraph({ text: "" });

  return new Paragraph({
    children: inlineRuns(trimmed),
  });
}

export async function downloadDocxFromMarkdown(markdown: string, fileName: string) {
  const lines = markdown.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const paragraphs = lines.map(lineToParagraph);
  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: "Calibri",
            size: 22,
          },
        },
      },
    },
    sections: [
      {
        properties: {},
        children: paragraphs,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName.toLowerCase().endsWith(".docx") ? fileName : `${fileName}.docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
