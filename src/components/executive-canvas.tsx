"use client";

import {
  BadgeCheck,
  Bot,
  BriefcaseBusiness,
  CheckCircle2,
  FileText,
  FileDown,
  History,
  Loader2,
  Moon,
  Share2,
  Sparkles,
  Sun,
  TriangleAlert,
  Upload,
} from "lucide-react";
import dynamic from "next/dynamic";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import Papa from "papaparse";
import { AnimatePresence, motion } from "framer-motion";
import { Bar, BarChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import * as XLSX from "xlsx";

import { Markdown } from "@/components/markdown";
import { Stepper } from "@/components/stepper";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { downloadDocxFromMarkdown } from "@/lib/docx";
import { downloadPdfFromElement } from "@/lib/pdf";
import { shareText } from "@/lib/share";
import { cn } from "@/lib/utils";

type Step = 1 | 2 | 3;
type StepStatus = "locked" | "ready" | "running" | "done" | "error";

type DatasetColumnType = "number" | "string" | "date" | "boolean" | "unknown";

type DatasetSummaryV1 = {
  kind: "dataset_summary_v1";
  fileName: string;
  sheetName?: string;
  rowCount: number;
  colCount: number;
  columns: Array<{ name: string; type: DatasetColumnType; missing: number }>;
  numeric: Array<{ name: string; count: number; mean: number; min: number; max: number; stdev: number }>;
  missingTop: Array<{ name: string; missing: number; missingPct: number }>;
  categoricalTop?: { name: string; values: Array<{ value: string; count: number }> };
  timeSeries?: { dateColumn: string; valueColumn: string; points: Array<{ x: string; y: number }> };
  scatter3d?: { xColumn: string; yColumn: string; zColumn: string; points: Array<{ x: number; y: number; z: number }> };
  anomalies: Array<{ column: string; rowIndex: number; value: number; z: number }>;
  sampleRows: Array<Record<string, string | number | null>>;
};

type ChatMessage = { role: "user" | "assistant"; content: string; at: number };

type Project = {
  id: string;
  title: string;
  createdAt: number;
  input: string;
  directives: string;
  outputs: Partial<Record<Step, string>>;
  runtimes: Partial<Record<Step, number>>;
  dataset: DatasetSummaryV1 | null;
  chat: ChatMessage[];
};

function DeltaRobotMark({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 96 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect x="16" y="24" width="64" height="44" rx="22" fill="#1f2937" />
      <rect x="22" y="30" width="52" height="32" rx="16" fill="#111827" />
      <rect x="28" y="40" width="16" height="16" rx="8" fill="var(--accent)" opacity="0.95" />
      <rect x="52" y="40" width="16" height="16" rx="8" fill="var(--accent)" opacity="0.95" />
      <rect x="36" y="58" width="24" height="6" rx="3" fill="#9ca3af" opacity="0.85" />
      <rect x="47" y="10" width="2" height="14" rx="1" fill="#374151" />
      <circle cx="48" cy="10" r="8" fill="var(--accent)" opacity="0.9" />
      <rect x="32" y="68" width="32" height="22" rx="11" fill="#111827" />
      <rect x="26" y="70" width="10" height="18" rx="5" fill="#1f2937" />
      <rect x="60" y="70" width="10" height="18" rx="5" fill="#1f2937" />
    </svg>
  );
}

function msToSeconds(ms: number) {
  return (ms / 1000).toFixed(2);
}

function newId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatCreatedAt(ms: number) {
  if (!ms) return "—";
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ") + "Z";
}

function formatReportDate(d: Date) {
  return d.toLocaleDateString(undefined, { month: "long", day: "2-digit", year: "numeric" });
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function computeDataHealth(s: DatasetSummaryV1 | null) {
  if (!s) return { score: 0, label: "—", notes: ["No dataset loaded."] };
  const missingAvg = s.missingTop.length
    ? s.missingTop.reduce((acc, m) => acc + m.missingPct, 0) / s.missingTop.length
    : 0;
  const missingPenalty = missingAvg * 100 * 0.7;
  const anomalyPenalty = Math.min(30, s.anomalies.length * 2.0);
  const colPenalty = s.colCount > 120 ? 10 : s.colCount > 60 ? 5 : 0;
  const rowPenalty = s.rowCount > 50_000 ? 6 : 0;
  const score = Math.round(clamp(100 - missingPenalty - anomalyPenalty - colPenalty - rowPenalty, 0, 100));
  const label = `${score}%`;
  const notes = [
    s.missingTop.length ? `${s.missingTop.length} columns with missing values.` : "No missing values detected.",
    s.anomalies.length ? `${s.anomalies.length} anomalies flagged (|z| ≥ 3).` : "No anomalies flagged at the current threshold.",
  ];
  return { score, label, notes };
}

function extractBulletLines(markdown: string, limit: number) {
  const lines = markdown.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const bullets = lines
    .map((l) => l.trim())
    .filter((l) => /^-\s+/.test(l))
    .map((l) => l.replace(/^-+\s+/, "").trim())
    .filter(Boolean);
  const uniq: string[] = [];
  const seen = new Set<string>();
  for (const b of bullets) {
    const k = b.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(b);
    if (uniq.length >= limit) break;
  }
  return uniq;
}

function keyFindingsFromDataset(s: DatasetSummaryV1 | null) {
  if (!s?.numeric?.length) return [];
  const scored = s.numeric
    .map((n) => {
      const range = n.max - n.min;
      const denom = Math.max(1e-9, Math.abs(n.max));
      return { ...n, rel: range / denom };
    })
    .sort((a, b) => b.rel - a.rel)
    .slice(0, 3);
  return scored.map((n) => {
    const span = `${n.min.toFixed(2)} → ${n.max.toFixed(2)}`;
    return `${n.name}: ${span} (avg ${n.mean.toFixed(2)})`;
  });
}

function buildOptionPlanFromDataset(s: DatasetSummaryV1 | null) {
  const missingTop = (s?.missingTop ?? []).slice(0, 3);
  const anomalies = s?.anomalies ?? [];
  const numeric = s?.numeric ?? [];

  const anomalyCounts = new Map<string, number>();
  for (const a of anomalies) anomalyCounts.set(a.column, (anomalyCounts.get(a.column) ?? 0) + 1);
  const topAnomalyCols = Array.from(anomalyCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2);

  const volatility = numeric
    .map((n) => {
      const range = n.max - n.min;
      const denom = Math.max(1e-9, Math.abs(n.mean));
      return { name: n.name, rel: Math.abs(range) / denom };
    })
    .sort((a, b) => b.rel - a.rel)
    .slice(0, 3);

  const segmentHint =
    s?.categoricalTop?.name ??
    s?.columns?.find((c) => c.type === "string")?.name ??
    null;

  const optionABullets: string[] = [];
  if (topAnomalyCols.length) {
    for (const [col, count] of topAnomalyCols) {
      optionABullets.push(`Audit ${count} flagged outliers in ${col} and confirm units/joins.`);
    }
  } else {
    optionABullets.push("No statistical outliers flagged; focus on data quality + monitoring.");
  }
  if (missingTop.length) {
    for (const m of missingTop) {
      optionABullets.push(`Reduce missingness in ${m.name} (${(m.missingPct * 100).toFixed(1)}%) with a rule-based fix.`);
    }
  }
  if (volatility[0]) {
    optionABullets.push(`Set alert thresholds for ${volatility[0].name} and review weekly.`);
  }

  const optionBBullets: string[] = [];
  if (volatility.length) {
    const top = volatility[0]!;
    optionBBullets.push(
      segmentHint
        ? `Segment ${top.name} by ${segmentHint} to isolate controllable drivers.`
        : `Segment ${top.name} to isolate controllable drivers (cohort/channel/region).`,
    );
  } else {
    optionBBullets.push("Define 3–5 KPIs from your numeric columns and baseline them for 2 weeks.");
  }
  if (s?.timeSeries?.points?.length) {
    optionBBullets.push(`Run 2–3 targeted experiments tied to ${s.timeSeries.valueColumn} trend movement.`);
  }
  optionBBullets.push("Operationalize a weekly decision log: owner, metric, target, next action.");

  return {
    optionA: {
      title: "Stabilize & Contain",
      bullets: optionABullets.slice(0, 4),
    },
    optionB: {
      title: "Optimize & Grow",
      bullets: optionBBullets.slice(0, 4),
    },
  };
}

function trendsFromSummary(s: DatasetSummaryV1, notes: string) {
  const topMissing = s.missingTop?.length
    ? s.missingTop
        .slice(0, 6)
        .map((m) => `- **${m.name}**: ${(m.missingPct * 100).toFixed(2)}% missing (${m.missing})`)
    : [];

  const numeric = s.numeric?.length
    ? s.numeric.slice(0, 10).map((n) => {
        const range = n.max - n.min;
        const rel = Math.abs(n.mean) > 1e-9 ? range / Math.abs(n.mean) : range;
        const qualifier = rel >= 1 ? "high variability" : rel >= 0.35 ? "moderate variability" : "low variability";
        return `- **${n.name}**: mean ${n.mean.toFixed(4)} (min ${n.min.toFixed(4)}, max ${n.max.toFixed(4)}) → ${qualifier}`;
      })
    : ["- No numeric columns detected."];

  const cat = s.categoricalTop?.values?.length
    ? [`**Top categories for ${s.categoricalTop.name}**`, ...s.categoricalTop.values.map((v) => `- ${v.value}: ${v.count}`)]
    : [];

  const ts = s.timeSeries?.points?.length
    ? (() => {
        const pts = s.timeSeries.points;
        const first = pts[0]!;
        const last = pts[pts.length - 1]!;
        const delta = last.y - first.y;
        const pct = Math.abs(first.y) > 1e-9 ? (delta / first.y) * 100 : null;
        const deltaLine =
          pct == null
            ? `- ${s.timeSeries.valueColumn} changed by ${delta.toFixed(4)} between ${first.x} and ${last.x}.`
            : `- ${s.timeSeries.valueColumn} changed by ${pct.toFixed(2)}% between ${first.x} and ${last.x}.`;
        return [`**Trend signal (${s.timeSeries.valueColumn} by ${s.timeSeries.dateColumn})**`, deltaLine];
      })()
    : [];

  const notesBlock = notes ? ["", "### Notes Applied", ...notes.split("\n").filter(Boolean).map((l) => `- ${l}`)] : [];

  return [
    "## Executive Summary",
    "",
    `- **Rows:** ${s.rowCount.toLocaleString()}`,
    `- **Columns:** ${s.colCount.toLocaleString()}`,
    `- **Numeric columns:** ${s.numeric.length.toLocaleString()}`,
    `- **Outliers flagged:** ${s.anomalies.length.toLocaleString()}`,
    "",
    "## Key Trends",
    "",
    "### Numeric Signals",
    ...numeric,
    ...(cat.length ? ["", "### Categorical Mix", ...cat] : []),
    ...(ts.length ? ["", "### Time-Series Signal", ...ts] : []),
    ...(topMissing.length ? ["", "## Data Quality", "### Missingness (Top Columns)", ...topMissing] : []),
    ...notesBlock,
  ].join("\n");
}

function anomaliesFromSummary(s: DatasetSummaryV1, notes: string) {
  const lines = s.anomalies?.length
    ? s.anomalies
        .slice(0, 12)
        .map((a) => `- Row ${a.rowIndex}: **${a.column}** = ${a.value.toFixed(4)} (z=${a.z.toFixed(2)})`)
    : ["- No anomalies detected at the current threshold (|z| ≥ 3)."];

  const notesBlock = notes ? ["", "### Notes Applied", ...notes.split("\n").filter(Boolean).map((l) => `- ${l}`)] : [];

  return [
    "## Anomalies & Risk Signals",
    "",
    `- **Outliers flagged:** ${s.anomalies.length.toLocaleString()} (|z| ≥ 3)`,
    "",
    "### Top Anomalies",
    ...lines,
    "",
    "## Investigation Checklist",
    "- Check if these rows are data errors (format, duplicates, unit mismatch).",
    "- If real events, segment by category/date to find the driver.",
    ...notesBlock,
  ].join("\n");
}

function actionsFromSummary(s: DatasetSummaryV1, notes: string) {
  const anomalies = s.anomalies ?? [];
  const topAnom = anomalies.slice(0, 5);
  const anomActions = topAnom.length
    ? topAnom.map((a, i) => `- Investigate anomaly ${i + 1}: Row ${a.rowIndex} in **${a.column}** (z=${a.z.toFixed(2)}).`)
    : ["- No anomalies flagged → focus on improving monitoring and data quality checks."];

  const numericFocus = s.numeric?.slice(0, 5).map((n) => {
    const range = n.max - n.min;
    const rel = Math.abs(n.mean) > 1e-9 ? range / Math.abs(n.mean) : range;
    if (rel >= 1) return `- **${n.name}**: wide spread → create a dashboard slice to explain drivers by segment.`;
    if (rel >= 0.35) return `- **${n.name}**: moderate spread → monitor weekly and add alert thresholds.`;
    return `- **${n.name}**: stable → use as baseline KPI while optimizing other levers.`;
  }) ?? [];

  const missingTop = (s.missingTop ?? []).slice(0, 3);
  const missingActions = missingTop.length
    ? missingTop.map((m) => `- Reduce missingness in **${m.name}** (${(m.missingPct * 100).toFixed(1)}%) with a rule-based fix.`)
    : [];

  const volatility = (s.numeric ?? [])
    .map((n) => {
      const range = n.max - n.min;
      const denom = Math.max(1e-9, Math.abs(n.mean));
      return { name: n.name, rel: Math.abs(range) / denom };
    })
    .sort((a, b) => b.rel - a.rel)
    .slice(0, 3);

  const segmentHint = s.categoricalTop?.name ?? s.columns?.find((c) => c.type === "string")?.name ?? null;

  const optionA = [
    ...anomActions.slice(0, 3),
    ...missingActions.slice(0, 2),
    volatility[0] ? `- Set alert thresholds for **${volatility[0].name}** and review weekly.` : null,
  ].filter((x): x is string => Boolean(x));

  const optionB = [
    volatility[0]
      ? segmentHint
        ? `- Segment **${volatility[0].name}** by **${segmentHint}** to isolate controllable drivers.`
        : `- Segment **${volatility[0].name}** to isolate controllable drivers (cohort/channel/region).`
      : "- Define 3–5 KPIs from your numeric columns and baseline them for 2 weeks.",
    s.timeSeries?.points?.length ? `- Run 2–3 experiments tied to **${s.timeSeries.valueColumn}** trend movement.` : null,
    "- Operationalize a weekly decision log: owner, metric, target, next action.",
  ].filter((x): x is string => Boolean(x));

  const notesBlock = notes ? ["", "### Notes Applied", ...notes.split("\n").filter(Boolean).map((l) => `- ${l}`)] : [];

  return [
    "## Proposed Action Plan",
    "",
    "### Option A — Stabilize & Contain",
    ...optionA,
    "",
    "### Option B — Optimize & Grow",
    ...optionB,
    "",
    "## Business Actions",
    "",
    "### Immediate (Today)",
    ...anomActions,
    "",
    "### KPI & Monitoring (This Week)",
    ...numericFocus,
    "- Add a basic data-quality gate: missingness, duplicates, negative values (where impossible).",
    "- Track report generation runtime and data freshness as operational SLAs.",
    "",
    "### Operating Rhythm (Next 2 Weeks)",
    "- Weekly review: what moved, why, what we do next, who owns it, by when.",
    "- Log decisions and validate impact against baseline metrics.",
    ...notesBlock,
  ].join("\n");
}

const exportReportStyle = {
  backgroundColor: "#ffffff",
  color: "#0b1220",
  padding: "48px",
  borderRadius: "16px",
  width: "820px",
  fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif",
  "--foreground": "#0b1220",
  "--muted": "#475569",
  "--stroke": "#e2e8f0",
  "--panel-strong": "#f8fafc",
  "--accent": "#10b981",
  "--accent-2": "#0284c7",
} satisfies CSSProperties & Record<`--${string}`, string>;

const Plotly3D = dynamic(
  () =>
    Promise.all([import("react-plotly.js/factory"), import("plotly.js-dist-min")]).then(
      ([{ default: createPlotlyComponent }, { default: Plotly }]) => createPlotlyComponent(Plotly),
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center rounded-2xl border border-[color:var(--stroke)] bg-[color:var(--panel)] text-sm text-[color:var(--muted)]">
        Loading 3D chart…
      </div>
    ),
  },
);

function buildScatter3dFromRows(
  rows: Array<Record<string, unknown>>,
  xColumn: string,
  yColumn: string,
  zColumn: string,
) {
  const points: Array<{ x: number; y: number; z: number }> = [];
  const target = 650;
  const stride = Math.max(1, Math.floor(rows.length / (target * 3)));

  for (let i = 0; i < rows.length; i += stride) {
    const r = rows[i];
    const x = safeNumber(r?.[xColumn]);
    const y = safeNumber(r?.[yColumn]);
    const z = safeNumber(r?.[zColumn]);
    if (x == null || y == null || z == null) continue;
    points.push({ x, y, z });
    if (points.length >= target) break;
  }

  if (points.length < 40) return null;
  return { xColumn, yColumn, zColumn, points };
}

function buildDocxExportMarkdown(project: Project) {
  return [project.outputs[1], project.outputs[2], project.outputs[3]]
    .filter((x): x is string => Boolean(x && x.trim()))
    .join("\n\n");
}

function safeNumber(v: unknown) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v !== "string") return null;
  const cleaned = v.replace(/\$/g, "").replace(/,/g, "").replace(/%/g, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function safeDateString(v: unknown) {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v === "number" && Number.isFinite(v)) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d) {
      const dd = new Date(Date.UTC(d.y, d.m - 1, d.d));
      if (!Number.isNaN(dd.getTime())) return dd.toISOString().slice(0, 10);
    }
  }
  if (typeof v === "string") {
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return new Date(t).toISOString().slice(0, 10);
  }
  return null;
}

function inferColumnType(values: unknown[]): DatasetColumnType {
  let seen = 0;
  let numeric = 0;
  let date = 0;
  let bool = 0;
  let str = 0;

  for (const v of values) {
    if (v == null || v === "") continue;
    seen += 1;
    if (seen > 120) break;
    if (typeof v === "boolean") {
      bool += 1;
      continue;
    }
    const n = safeNumber(v);
    if (n != null) {
      numeric += 1;
      continue;
    }
    const d = safeDateString(v);
    if (d) {
      date += 1;
      continue;
    }
    str += 1;
  }

  if (seen === 0) return "unknown";
  const max = Math.max(numeric, date, bool, str);
  if (max === numeric) return "number";
  if (max === date) return "date";
  if (max === bool) return "boolean";
  if (max === str) return "string";
  return "unknown";
}

function buildSummaryFromRows(fileName: string, rows: Array<Record<string, unknown>>, sheetName?: string): DatasetSummaryV1 {
  const maxColumns = 80;
  const maxSampleRows = 8000;

  const colSet = new Set<string>();
  const scanN = Math.min(rows.length, 800);
  for (let i = 0; i < scanN; i++) {
    const r = rows[i];
    for (const k of Object.keys(r)) {
      colSet.add(k);
      if (colSet.size >= maxColumns) break;
    }
    if (colSet.size >= maxColumns) break;
  }
  const columns = Array.from(colSet);

  const sampleStride = Math.max(1, Math.floor(rows.length / maxSampleRows));
  const sampledRows: Array<Record<string, unknown>> = [];
  const sampledIdx: number[] = [];
  for (let i = 0; i < rows.length; i += sampleStride) {
    sampledRows.push(rows[i]!);
    sampledIdx.push(i);
    if (sampledRows.length >= maxSampleRows) break;
  }

  const missingCounts = new Map<string, number>();
  const samples = new Map<string, unknown[]>();
  for (const c of columns) {
    missingCounts.set(c, 0);
    samples.set(c, []);
  }

  for (const r of sampledRows) {
    for (const c of columns) {
      const v = r[c];
      if (v == null || (typeof v === "string" && v.trim() === "")) {
        missingCounts.set(c, (missingCounts.get(c) ?? 0) + 1);
        continue;
      }
      const arr = samples.get(c);
      if (arr && arr.length < 120) arr.push(v);
    }
  }

  const colMeta = columns.map((name) => {
    const sample = samples.get(name) ?? [];
    return { name, type: inferColumnType(sample), missing: missingCounts.get(name) ?? 0 };
  });

  const numericCols = colMeta.filter((x) => x.type === "number").slice(0, 24);
  const numericStats = numericCols.map((c) => ({
    name: c.name,
    count: 0,
    sum: 0,
    sumSq: 0,
    min: Number.POSITIVE_INFINITY,
    max: Number.NEGATIVE_INFINITY,
  }));

  for (const r of sampledRows) {
    for (const s of numericStats) {
      const n = safeNumber(r[s.name]);
      if (n == null) continue;
      s.count += 1;
      s.sum += n;
      s.sumSq += n * n;
      s.min = Math.min(s.min, n);
      s.max = Math.max(s.max, n);
    }
  }

  const numeric: DatasetSummaryV1["numeric"] = [];
  for (const s of numericStats) {
    if (s.count < 3) continue;
    const mean = s.sum / s.count;
    const variance = Math.max(0, s.sumSq / s.count - mean * mean);
    const stdev = Math.sqrt(variance);
    numeric.push({ name: s.name, count: s.count, mean, min: s.min, max: s.max, stdev });
  }

  const denom = sampledRows.length || 1;
  const missingTop = colMeta
    .map((c) => ({ name: c.name, missing: c.missing, missingPct: c.missing / denom }))
    .filter((x) => x.missing > 0)
    .sort((a, b) => b.missingPct - a.missingPct)
    .slice(0, 10);

  let categoricalTop: DatasetSummaryV1["categoricalTop"] | undefined;
  const catCandidate = colMeta.find((c) => c.type === "string");
  if (catCandidate) {
    const counts = new Map<string, number>();
    for (const r of sampledRows) {
      const v = r[catCandidate.name];
      if (v == null) continue;
      const s = String(v).trim();
      if (!s) continue;
      counts.set(s, (counts.get(s) ?? 0) + 1);
      if (counts.size > 80) break;
    }
    if (counts.size > 1 && counts.size <= 80) {
      const values = Array.from(counts.entries())
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);
      categoricalTop = { name: catCandidate.name, values };
    }
  }

  let timeSeries: DatasetSummaryV1["timeSeries"] | undefined;
  const dateCol = colMeta.find((c) => c.type === "date");
  const valueCol = numeric[0]?.name;
  if (dateCol && valueCol) {
    const points: Array<{ x: string; y: number }> = [];
    for (const r of sampledRows) {
      const x = safeDateString(r[dateCol.name]);
      const y = safeNumber(r[valueCol]);
      if (!x || y == null) continue;
      points.push({ x, y });
    }
    points.sort((a, b) => a.x.localeCompare(b.x));
    const sampled = points.length > 240 ? points.filter((_, i) => i % Math.ceil(points.length / 240) === 0) : points;
    if (sampled.length >= 4) timeSeries = { dateColumn: dateCol.name, valueColumn: valueCol, points: sampled };
  }

  const anomalies: DatasetSummaryV1["anomalies"] = [];
  for (const stat of numeric.slice(0, 12)) {
    if (!Number.isFinite(stat.stdev) || stat.stdev <= 0) continue;
    const col = stat.name;
    for (let i = 0; i < sampledRows.length; i++) {
      const n = safeNumber(sampledRows[i]?.[col]);
      if (n == null) continue;
      const z = (n - stat.mean) / stat.stdev;
      if (Math.abs(z) >= 3) anomalies.push({ column: col, rowIndex: (sampledIdx[i] ?? i) + 1, value: n, z });
    }
  }
  anomalies.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));

  const sampleRows = rows.slice(0, 5).map((r) => {
    const out: Record<string, string | number | null> = {};
    for (const c of columns.slice(0, 10)) {
      const v = r[c];
      if (v == null) out[c] = null;
      else if (typeof v === "number" || typeof v === "string") out[c] = v;
      else if (typeof v === "boolean") out[c] = v ? 1 : 0;
      else out[c] = String(v);
    }
    return out;
  });

  return {
    kind: "dataset_summary_v1",
    fileName,
    sheetName,
    rowCount: rows.length,
    colCount: columns.length,
    columns: colMeta,
    numeric: numeric.slice(0, 16),
    missingTop,
    categoricalTop,
    timeSeries,
    anomalies: anomalies.slice(0, 12),
    sampleRows,
  };
}

function answerFromSummary(qRaw: string, s: DatasetSummaryV1 | null): string {
  const q = qRaw.trim();
  if (!s) {
    return "## Delta-Bot\n- Upload a dataset first to enable grounded answers.";
  }
  const lower = q.toLowerCase();
  if (!q) return "## Delta-Bot\n- Ask a question about the uploaded dataset.";

  if (lower.includes("column") || lower.includes("field")) {
    return ["## Columns", ...s.columns.map((c) => `- ${c.name}`)].join("\n");
  }
  if (lower.includes("row") && (lower.includes("count") || lower.includes("how many"))) {
    return `## Row Count\n- ${s.rowCount.toLocaleString()}`;
  }
  if (lower.includes("missing")) {
    if (!s.missingTop.length) return "## Missing Values\n- No missing values detected.";
    return [
      "## Missing Values (Top Columns)",
      ...s.missingTop.map((m) => `- **${m.name}**: ${(m.missingPct * 100).toFixed(2)}% (${m.missing.toLocaleString()})`),
    ].join("\n");
  }

  const numeric = s.numeric;
  const colMention = s.columns.find((c) => lower.includes(c.name.toLowerCase()));
  const stat = colMention ? numeric.find((n) => n.name === colMention.name) : null;
  if (stat && (lower.includes("mean") || lower.includes("average") || lower.includes("avg"))) {
    return `## Average of ${stat.name}\n- ${stat.mean.toFixed(4)}`;
  }
  if (stat && lower.includes("min")) {
    return `## Minimum of ${stat.name}\n- ${stat.min.toFixed(4)}`;
  }
  if (stat && lower.includes("max")) {
    return `## Maximum of ${stat.name}\n- ${stat.max.toFixed(4)}`;
  }
  if (lower.includes("anomal") || lower.includes("outlier")) {
    if (!s.anomalies.length) return "## Anomalies\n- No anomalies detected at the current threshold (|z| ≥ 3).";
    return [
      "## Anomalies (Top)",
      ...s.anomalies.map(
        (a) => `- Row ${a.rowIndex}: **${a.column}** = ${a.value.toFixed(4)} (z=${a.z.toFixed(2)})`,
      ),
    ].join("\n");
  }

  return [
    "## Delta-Bot",
    "- Try: “list columns”, “row count”, “missing values”, “anomalies”, “average of <column>”.",
  ].join("\n");
}

export function ExecutiveCanvas() {
  const [projects, setProjects] = useState<Project[]>(() => {
    return [
      {
        id: "project-1",
        title: "New Project",
        createdAt: 0,
        input: "",
        directives: "",
        outputs: {},
        runtimes: {},
        dataset: null,
        chat: [],
      },
    ];
  });
  const [activeId, setActiveId] = useState(() => projects[0]?.id ?? "");
  const [draftNotes, setDraftNotes] = useState(() => projects[0]?.directives ?? "");
  const [runningStep, setRunningStep] = useState<Step | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorStep, setErrorStep] = useState<Step | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [fileFeedback, setFileFeedback] = useState<string | null>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const [chatDraft, setChatDraft] = useState("");
  const [chatFeedback, setChatFeedback] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [runningStartedAt, setRunningStartedAt] = useState<number | null>(null);
  const [runningElapsedMs, setRunningElapsedMs] = useState(0);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [guideOpen, setGuideOpen] = useState(true);
  const [guideStep, setGuideStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [robotTarget, setRobotTarget] = useState<{ x: number; y: number }>({ x: 16, y: 120 });
  const reportRef = useRef<HTMLDivElement | null>(null);
  const exportRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ingestionCardRef = useRef<HTMLDivElement | null>(null);
  const step1ButtonRef = useRef<HTMLButtonElement | null>(null);
  const step2ButtonRef = useRef<HTMLButtonElement | null>(null);
  const step3ButtonRef = useRef<HTMLButtonElement | null>(null);
  const exportButtonRef = useRef<HTMLButtonElement | null>(null);
  const robotRef = useRef<HTMLButtonElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const shareMenuRef = useRef<HTMLDivElement | null>(null);

  const active = useMemo(
    () => projects.find((p) => p.id === activeId) ?? projects[0],
    [projects, activeId],
  );

  useEffect(() => {
    const saved = typeof window !== "undefined" ? window.localStorage.getItem("delta_theme") : null;
    const next = saved === "light" ? "light" : "dark";
    setTheme(next);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem("delta_theme", theme);
    } catch {}
  }, [theme]);

  useEffect(() => {
    if (!exportOpen) return;
    const onDown = (e: MouseEvent) => {
      const el = exportMenuRef.current;
      if (!el) return;
      if (e.target instanceof Node && !el.contains(e.target)) setExportOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [exportOpen]);

  useEffect(() => {
    if (!shareOpen) return;
    const onDown = (e: MouseEvent) => {
      const el = shareMenuRef.current;
      if (!el) return;
      if (e.target instanceof Node && !el.contains(e.target)) setShareOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [shareOpen]);

  const step3Status: StepStatus = active?.outputs[3]
    ? "done"
    : !active?.outputs[2]
      ? "locked"
      : runningStep === 3
        ? "running"
        : errorStep === 3
          ? "error"
          : "ready";

  const ingestionStatus: StepStatus = active?.dataset ? "done" : fileBusy ? "running" : "ready";
  const analysisStatus: StepStatus = !active?.dataset
    ? "locked"
    : active?.outputs[2]
      ? "done"
      : runningStep === 1 || runningStep === 2
        ? "running"
        : "ready";

  const suggestedGuideStep = useMemo(() => {
    if (!active?.dataset) return 1 as const;
    if (!active?.outputs?.[1]) return 2 as const;
    if (!active?.outputs?.[2]) return 3 as const;
    if (!active?.outputs?.[3]) return 4 as const;
    return 5 as const;
  }, [active?.dataset, active?.outputs]);

  useEffect(() => {
    setGuideStep((prev) => (prev === suggestedGuideStep ? prev : suggestedGuideStep));
  }, [suggestedGuideStep]);

  useEffect(() => {
    if (!guideOpen) return;
    const target =
      guideStep === 1
        ? ingestionCardRef.current
        : guideStep === 2
          ? step1ButtonRef.current
          : guideStep === 3
            ? step2ButtonRef.current
            : guideStep === 4
              ? step3ButtonRef.current
              : exportButtonRef.current;
    if (!target) return;
    const t = window.setTimeout(() => {
      try {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      } catch {}
    }, 60);
    return () => window.clearTimeout(t);
  }, [guideOpen, guideStep, setRobotTarget]);

  useEffect(() => {
    if (runningStartedAt == null) {
      setRunningElapsedMs(0);
      return;
    }
    let raf = 0;
    const tick = () => {
      setRunningElapsedMs(performance.now() - runningStartedAt);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [runningStartedAt]);

  useEffect(() => {
    const clampTo = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

    const getTargetEl = () => {
      if (guideStep === 1) return ingestionCardRef.current;
      if (guideStep === 2) return step1ButtonRef.current;
      if (guideStep === 3) return step2ButtonRef.current;
      if (guideStep === 4) return step3ButtonRef.current;
      return exportButtonRef.current;
    };

    const compute = () => {
      if (typeof window === "undefined") return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const robotRect = robotRef.current?.getBoundingClientRect();
      const rw = robotRect?.width ?? 56;
      const rh = robotRect?.height ?? 56;

      const rect = getTargetEl()?.getBoundingClientRect();
      const margin = 12;
      const peek = !guideOpen;

      if (!rect) {
        const x = peek ? -rw * 0.5 : margin;
        const y = clampTo(vh * 0.22, 96, vh - rh - 24);
        setRobotTarget({ x, y });
        return;
      }

      const targetY = clampTo(rect.top + rect.height / 2 - rh / 2, 72, vh - rh - 24);
      const placeLeftX = rect.left - rw - 14;
      const placeRightX = rect.right + 14;
      const followX = placeLeftX >= margin ? placeLeftX : placeRightX <= vw - rw - margin ? placeRightX : margin;

      const x = peek ? -rw * 0.6 : clampTo(followX, margin, vw - rw - margin);
      setRobotTarget({ x, y: targetY });
    };

    const onTick = () => window.requestAnimationFrame(compute);
    compute();
    window.addEventListener("resize", onTick);
    window.addEventListener("scroll", onTick, { passive: true });
    return () => {
      window.removeEventListener("resize", onTick);
      window.removeEventListener("scroll", onTick);
    };
  }, [guideOpen, guideStep, setRobotTarget]);

  const stepperSteps = useMemo(
    () => [
      { label: "Ingestion", status: ingestionStatus },
      { label: "Analysis", status: analysisStatus },
      { label: "Strategy", status: step3Status },
    ],
    [ingestionStatus, analysisStatus, step3Status],
  );

  function updateActive(mutator: (p: Project) => Project) {
    setProjects((prev) =>
      prev.map((p) => (p.id === activeId ? mutator(p) : p)),
    );
  }

  function createProject() {
    const p: Project = {
      id: newId(),
      title: `Project ${projects.length + 1}`,
      createdAt: Date.now(),
      input: "",
      directives: "",
      outputs: {},
      runtimes: {},
      dataset: null,
      chat: [],
    };
    setProjects((prev) => [p, ...prev]);
    setActiveId(p.id);
    setDraftNotes("");
    setError(null);
    setFileFeedback(null);
    setChatDraft("");
    setChatFeedback(null);
  }

  async function ingestFile(file: File) {
    const maxBytes = 8_000_000;
    if (file.size > maxBytes) {
      setFileFeedback("File too large. Upload a file under 8MB.");
      window.setTimeout(() => setFileFeedback(null), 2600);
      return;
    }

    setFileBusy(true);
    setFileFeedback(null);
    try {
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      let rows: Array<Record<string, unknown>> = [];
      let sheetName: string | undefined;
      let sampled = false;
      const maxPreviewRows = 20_000;

      if (ext === "csv") {
        const parsed = await new Promise<Papa.ParseResult<Record<string, unknown>>>((resolve, reject) => {
          Papa.parse<Record<string, unknown>>(file, {
            header: true,
            skipEmptyLines: true,
            worker: true,
            preview: maxPreviewRows,
            complete: (res) => resolve(res),
            error: (err) => reject(err),
          });
        });
        rows = (parsed.data ?? []).filter((r: Record<string, unknown>) => r && Object.keys(r).length > 0);
        sampled = rows.length >= maxPreviewRows;
      } else {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: "array" });
        sheetName = wb.SheetNames[0];
        const sheet = sheetName ? wb.Sheets[sheetName] : undefined;
        if (!sheet) throw new Error("No worksheet found.");
        const ref = typeof sheet["!ref"] === "string" ? sheet["!ref"] : null;
        const range = ref ? XLSX.utils.decode_range(ref) : null;
        if (range) {
          range.e.r = Math.min(range.e.r, range.s.r + (maxPreviewRows - 1));
        }
        rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: null, raw: true, range: range ?? undefined });
        sampled = rows.length >= maxPreviewRows;
      }

      const summary = buildSummaryFromRows(file.name, rows, sheetName);
      const scatterCols = summary.numeric.slice(0, 3).map((n) => n.name);
      const scatter3d =
        scatterCols.length >= 3
          ? buildScatter3dFromRows(rows, scatterCols[0]!, scatterCols[1]!, scatterCols[2]!)
          : null;
      const summaryWithCharts = scatter3d ? { ...summary, scatter3d } : summary;
      updateActive((p) => ({
        ...p,
        createdAt: p.createdAt || Date.now(),
        input: "",
        dataset: summaryWithCharts,
        directives: p.directives,
        outputs: {},
        runtimes: {},
        chat: [],
      }));
      setError(null);
      setErrorStep(null);
      setShareFeedback(null);
      setChatFeedback(null);
      setFileFeedback(`Loaded: ${file.name}${sampled ? " (sampled 20k rows)" : ""}`);
      window.setTimeout(() => setFileFeedback(null), 2400);
    } finally {
      setFileBusy(false);
    }
  }

  async function runStep(step: Step) {
    if (!active) return;
    if (step === 2 && !active.outputs[1]) return;
    if (step === 3 && !active.outputs[2]) return;

    setError(null);
    setErrorStep(null);
    setShareFeedback(null);
    setFileFeedback(null);
    setRunningStep(step);
    setRunningStartedAt(performance.now());

    const startedAt = performance.now();
    updateActive((p) => ({ ...p, input: "", outputs: { ...p.outputs, [step]: "" } }));

    try {
      const notes = draftNotes.trim();
      const ds = active.dataset;
      if (!ds) return;
      const text = step === 1 ? trendsFromSummary(ds, notes) : step === 2 ? anomaliesFromSummary(ds, notes) : actionsFromSummary(ds, notes);
      updateActive((p) => ({ ...p, outputs: { ...p.outputs, [step]: text } }));
      const elapsed = performance.now() - startedAt;
      updateActive((p) => ({
        ...p,
        runtimes: { ...p.runtimes, [step]: elapsed },
        title: p.title === "Project 1" || p.title.startsWith("Project") ? p.title : p.title,
      }));
    } catch {
      setError("Generation failed. Try again.");
      setErrorStep(step);
    } finally {
      setRunningStep(null);
      setRunningStartedAt(null);
    }
  }

  const canRun1 = !!active?.dataset && runningStep === null && !fileBusy;
  const canRun2 = canRun1 && !!active?.outputs[1];
  const canRun3 = canRun1 && !!active?.outputs[2];
  const lockStep2 = !!active?.dataset && !active?.outputs[1];
  const lockStep3 = !!active?.dataset && !active?.outputs[2];

  const situationBrief = active?.outputs[1] ?? "";
  const strategyCompare = active?.outputs[2] ?? "";
  const finalReport = active?.outputs[3] ?? "";

  const totalCompletedMs = (active?.runtimes[1] ?? 0) + (active?.runtimes[2] ?? 0) + (active?.runtimes[3] ?? 0);
  const totalLiveMs = totalCompletedMs + (runningStep ? runningElapsedMs : 0);
  const analysisVerifiedLabel =
    totalLiveMs > 0 || runningStep
      ? `Delta Engine Speed (Steps 1–3): ${msToSeconds(totalLiveMs)}s`
      : "Delta Engine Speed (Steps 1–3): —";
  const analysisTone = runningStep ? "running" : totalCompletedMs === 0 ? "idle" : totalCompletedMs < 2000 ? "ok" : "slow";

  const dataHealth = useMemo(() => computeDataHealth(active?.dataset ?? null), [active?.dataset]);
  const optionPlan = useMemo(() => buildOptionPlanFromDataset(active?.dataset ?? null), [active?.dataset]);
  const execSummaryBullets = useMemo(() => {
    if (!situationBrief) return keyFindingsFromDataset(active?.dataset ?? null);
    const fromMd = extractBulletLines(situationBrief, 5);
    return fromMd.length ? fromMd : keyFindingsFromDataset(active?.dataset ?? null);
  }, [situationBrief, active?.dataset]);
  const actionsBullets = useMemo(() => {
    if (!finalReport) return [];
    return extractBulletLines(finalReport, 6);
  }, [finalReport]);

  const scatter3d = active?.dataset?.scatter3d ?? null;
  const scatter3dSeries = useMemo(() => {
    if (!scatter3d?.points?.length) return null;
    return {
      x: scatter3d.points.map((p) => p.x),
      y: scatter3d.points.map((p) => p.y),
      z: scatter3d.points.map((p) => p.z),
    };
  }, [scatter3d]);

  function pushChat(role: ChatMessage["role"], content: string) {
    updateActive((p) => ({
      ...p,
      chat: [...p.chat, { role, content, at: Date.now() }],
    }));
  }

  async function copyToClipboard(text: string) {
    const nav = navigator as Navigator & { clipboard?: Clipboard };
    if (typeof nav.clipboard?.writeText === "function") {
      await nav.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }

  function openShareTarget(url: string) {
    window.open(url, "_blank", "noopener,noreferrer");
  }

  function sharePayloadText() {
    const title = "Delta Executive Report";
    const url = typeof window !== "undefined" ? window.location.href : "";
    const text = finalReport || "";
    const clipped = text.length > 2400 ? `${text.slice(0, 2400)}…` : text;
    const payload = [title, url ? `Link: ${url}` : "", clipped].filter(Boolean).join("\n\n");
    return { title, url, payload };
  }

  async function sendChat() {
    const q = chatDraft.trim();
    if (!q || !active) return;
    setChatFeedback(null);
    pushChat("user", q);
    setChatDraft("");
    const ans = answerFromSummary(q, active.dataset);
    pushChat("assistant", ans);
  }

  const guideModel = useMemo(() => {
    const steps: Array<{ id: 1 | 2 | 3 | 4 | 5; label: string }> = [
      { id: 1, label: "Upload dataset" },
      { id: 2, label: "Executive Summary" },
      { id: 3, label: "Anomaly Intelligence" },
      { id: 4, label: "Action Plan" },
      { id: 5, label: "Export report" },
    ];
    const current = steps.find((s) => s.id === guideStep) ?? steps[0]!;
    const canRun = (step: Step) => (step === 1 ? canRun1 : step === 2 ? canRun2 : canRun3);
    const disabled =
      guideStep === 1
        ? runningStep !== null || fileBusy
        : guideStep === 2
          ? !canRun(1)
          : guideStep === 3
            ? !canRun(2)
            : guideStep === 4
              ? !canRun(3)
              : !finalReport || runningStep !== null;

    const title =
      guideStep === 1
        ? "Hi — I’m Delta."
        : guideStep === 2
          ? "Let’s generate your Executive Summary."
          : guideStep === 3
            ? "Now we’ll surface anomaly intelligence."
            : guideStep === 4
              ? "Next: your strategic action plan."
              : "Ready to export the executive report.";

    const body =
      guideStep === 1
        ? "Upload a CSV/XLSX to begin. Everything stays grounded in your file."
        : guideStep === 2
          ? "I’ll summarize trends and KPIs from the uploaded dataset."
          : guideStep === 3
            ? "I’ll flag statistical outliers and risk signals."
            : guideStep === 4
              ? "I’ll generate an Option A/B plan with next steps."
              : "Choose PDF or Word for a clean executive export.";

    const primaryLabel =
      guideStep === 1
        ? "Upload"
        : guideStep === 2
          ? "Generate"
          : guideStep === 3
            ? "Generate"
            : guideStep === 4
              ? "Generate"
              : "Export";

    return { steps, current, title, body, disabled, primaryLabel };
  }, [canRun1, canRun2, canRun3, fileBusy, finalReport, guideStep, runningStep]);

  return (
    <div className="delta-bg">
      <div className="mx-auto flex min-h-screen max-w-[1280px] flex-col gap-5 px-5 py-6">
        <Card
          className={cn(
            "glass-strong relative rounded-3xl",
            exportOpen || shareOpen ? "z-[600]" : "",
          )}
        >
          <CardHeader>
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-4">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-11 w-11 rounded-3xl"
                    onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
                    aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                  >
                    {theme === "dark" ? <Moon className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
                  </Button>
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)]">
                      <DeltaRobotMark size={34} />
                    </div>
                    <div>
                      <div className="text-[11px] font-extrabold tracking-[0.18em] text-[color:var(--muted)]">
                        DELTA INTELLIGENCE HUB
                      </div>
                      <div className="mt-1 text-sm font-semibold">Powered by Team NST: The Delta Squad</div>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-9 w-9 rounded-2xl lg:hidden"
                    onClick={() => setChatOpen(true)}
                    disabled={!active?.dataset}
                    aria-label="Open Delta-Bot"
                  >
                    <Bot className="h-4 w-4" />
                  </Button>
                  <div
                    className={cn(
                      "flex items-center gap-2 rounded-3xl border bg-[color:var(--panel)] px-4 py-2 tilt-3d",
                      analysisTone === "ok"
                        ? "border-[color:color-mix(in_srgb,var(--accent)_55%,transparent)]"
                        : analysisTone === "slow"
                          ? "border-[color:color-mix(in_srgb,crimson_55%,transparent)]"
                          : "border-[color:var(--stroke)]",
                    )}
                  >
                    {analysisTone === "ok" ? (
                      <BadgeCheck className="h-4 w-4 text-[color:color-mix(in_srgb,var(--accent)_70%,var(--foreground))]" />
                    ) : analysisTone === "slow" ? (
                      <TriangleAlert className="h-4 w-4 text-[color:color-mix(in_srgb,crimson_55%,white)]" />
                    ) : analysisTone === "running" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <BadgeCheck className="h-4 w-4 text-[color:color-mix(in_srgb,var(--muted)_65%,transparent)]" />
                    )}
                    <div className="text-xs font-semibold text-[color:var(--muted)]">{analysisVerifiedLabel}</div>
                  </div>
                <div className="relative" ref={exportMenuRef}>
                  <Button
                    ref={exportButtonRef}
                    variant="outline"
                    size="sm"
                    disabled={!finalReport || runningStep !== null}
                    onClick={() => setExportOpen((v) => !v)}
                    className={cn(
                      guideOpen && guideStep === 5
                        ? "outline outline-2 outline-offset-2 outline-[color:color-mix(in_srgb,var(--accent)_65%,transparent)]"
                        : "",
                    )}
                  >
                    <FileDown className="h-4 w-4" />
                    Download Executive Report
                  </Button>
                    {exportOpen ? (
                      <div className="absolute right-0 top-full z-[1000] mt-2 w-56 overflow-hidden rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--menu-bg)] shadow-[0_40px_100px_-70px_rgba(0,0,0,0.45)] backdrop-blur">
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-[color:var(--foreground)] hover:bg-[color:var(--panel)]"
                          onClick={async () => {
                            setExportOpen(false);
                            if (!finalReport || !exportRef.current) return;
                            await downloadPdfFromElement(exportRef.current, "Executive-Report.pdf", {
                              backgroundColor: "#ffffff",
                              scale: 2,
                            });
                          }}
                        >
                          <FileDown className="h-4 w-4" />
                          PDF
                        </button>
                        <div className="h-px bg-[color:var(--stroke)]" />
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-[color:var(--foreground)] hover:bg-[color:var(--panel)]"
                          onClick={async () => {
                            setExportOpen(false);
                            if (!active || !finalReport) return;
                            await downloadDocxFromMarkdown(buildDocxExportMarkdown(active), "Executive-Report.docx");
                          }}
                        >
                          <FileText className="h-4 w-4" />
                          Word (.docx)
                        </button>
                      </div>
                    ) : null}
                  </div>
                  <div className="relative" ref={shareMenuRef}>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!finalReport || runningStep !== null}
                      onClick={() => setShareOpen((v) => !v)}
                    >
                      <Share2 className="h-4 w-4" />
                      Share
                    </Button>
                    {shareOpen ? (
                      <div className="absolute right-0 top-full z-[1000] mt-2 w-64 overflow-hidden rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--menu-bg)] shadow-[0_40px_100px_-70px_rgba(0,0,0,0.45)] backdrop-blur">
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-[color:var(--foreground)] hover:bg-[color:var(--panel)]"
                          onClick={async () => {
                            if (!finalReport) return;
                            setShareOpen(false);
                            const { payload } = sharePayloadText();
                            await copyToClipboard(payload);
                            setShareFeedback("Copied report to clipboard.");
                            window.setTimeout(() => setShareFeedback(null), 2400);
                          }}
                        >
                          <Share2 className="h-4 w-4" />
                          Copy report
                        </button>
                        <div className="h-px bg-[color:var(--stroke)]" />
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-[color:var(--foreground)] hover:bg-[color:var(--panel)]"
                          onClick={async () => {
                            if (!finalReport) return;
                            setShareOpen(false);
                            const { title, payload } = sharePayloadText();
                            const ok = await shareText({ title, text: payload });
                            setShareFeedback(ok ? "Shared (or copied) successfully." : "Share failed.");
                            window.setTimeout(() => setShareFeedback(null), 2400);
                          }}
                        >
                          <Share2 className="h-4 w-4" />
                          System share sheet
                        </button>
                        <div className="h-px bg-[color:var(--stroke)]" />
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-[color:var(--foreground)] hover:bg-[color:var(--panel)]"
                          onClick={async () => {
                            if (!finalReport) return;
                            setShareOpen(false);
                            const { payload } = sharePayloadText();
                            const url = `https://wa.me/?text=${encodeURIComponent(payload)}`;
                            openShareTarget(url);
                          }}
                        >
                          WhatsApp
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-[color:var(--foreground)] hover:bg-[color:var(--panel)]"
                          onClick={async () => {
                            if (!finalReport) return;
                            setShareOpen(false);
                            const { title, payload } = sharePayloadText();
                            const url = `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(payload)}`;
                            openShareTarget(url);
                          }}
                        >
                          Gmail / Email
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-[color:var(--foreground)] hover:bg-[color:var(--panel)]"
                          onClick={async () => {
                            setShareOpen(false);
                            const { url } = sharePayloadText();
                            const shareUrl = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url || "https://")}`;
                            openShareTarget(shareUrl);
                          }}
                        >
                          LinkedIn
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-[color:var(--foreground)] hover:bg-[color:var(--panel)]"
                          onClick={async () => {
                            setShareOpen(false);
                            const { url, payload } = sharePayloadText();
                            const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(url || "")}&text=${encodeURIComponent(payload)}`;
                            openShareTarget(shareUrl);
                          }}
                        >
                          Telegram
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-[color:var(--foreground)] hover:bg-[color:var(--panel)]"
                          onClick={async () => {
                            if (!finalReport) return;
                            setShareOpen(false);
                            const { payload } = sharePayloadText();
                            const shareUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(payload)}`;
                            openShareTarget(shareUrl);
                          }}
                        >
                          X (Twitter)
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-[color:var(--foreground)] hover:bg-[color:var(--panel)]"
                          onClick={async () => {
                            if (!finalReport) return;
                            setShareOpen(false);
                            const { payload } = sharePayloadText();
                            await copyToClipboard(payload);
                            openShareTarget("https://drive.google.com/drive/my-drive");
                            setShareFeedback("Copied report. Paste it into Drive as a doc.");
                            window.setTimeout(() => setShareFeedback(null), 2600);
                          }}
                        >
                          Google Drive
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-[color:var(--foreground)] hover:bg-[color:var(--panel)]"
                          onClick={async () => {
                            if (!finalReport) return;
                            setShareOpen(false);
                            const { payload } = sharePayloadText();
                            await copyToClipboard(payload);
                            openShareTarget("https://www.instagram.com/");
                            setShareFeedback("Copied report. Paste it into Instagram.");
                            window.setTimeout(() => setShareFeedback(null), 2600);
                          }}
                        >
                          Instagram
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
              <Stepper steps={stepperSteps} className="flex-wrap" />
              {shareFeedback ? (
                <div className="rounded-xl border border-[color:var(--stroke)] bg-[color:var(--panel)] px-3 py-2 text-xs font-semibold text-[color:var(--muted)]">
                  {shareFeedback}
                </div>
              ) : null}
            </div>
          </CardHeader>
        </Card>

        <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="flex flex-col gap-5 lg:col-span-3">
            <Card
              className={cn(
                "glass-card rounded-3xl pop-3d",
                guideOpen && guideStep === 1
                  ? "outline outline-2 outline-offset-2 outline-[color:color-mix(in_srgb,var(--accent)_65%,transparent)]"
                  : "",
              )}
              style={{ animationDelay: "20ms" }}
            >
              <div ref={ingestionCardRef} />
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <CardTitle>Dataset Ingestion</CardTitle>
                    <CardDescription>CSV/XLSX only. All outputs are grounded in your file.</CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,.xlsx,.xlsm"
                      className="hidden"
                      onChange={async (e) => {
                        const inputEl = e.currentTarget;
                        const f = inputEl.files?.[0];
                        if (!f) return;
                        await ingestFile(f);
                        inputEl.value = "";
                      }}
                      disabled={runningStep !== null || fileBusy}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={runningStep !== null || fileBusy}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload className="h-4 w-4" />
                      {fileBusy ? "Loading…" : "Upload"}
                    </Button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-[color:var(--muted)]">Tip: drag-and-drop a file here.</div>
                  {fileFeedback ? (
                    <div className="rounded-xl border border-[color:var(--stroke)] bg-[color:var(--panel)] px-3 py-2 text-xs font-semibold text-[color:var(--muted)]">
                      {fileFeedback}
                    </div>
                  ) : null}
                </div>
              </CardHeader>
              <Separator />
              <CardContent className="p-5">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (runningStep !== null) return;
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={async (e) => {
                    e.preventDefault();
                    setDragActive(false);
                    if (runningStep !== null) return;
                    const f = e.dataTransfer.files?.[0];
                    if (!f) return;
                    await ingestFile(f);
                  }}
                  className="relative"
                >
                  <div className="min-h-[200px] w-full rounded-2xl border border-[color:var(--stroke)] bg-[color:var(--panel-strong)] p-4">
                    {!active?.dataset ? (
                      <div className="flex min-h-[168px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-[color:color-mix(in_srgb,var(--stroke)_70%,transparent)] bg-[color:var(--panel)] px-6 py-8 text-center">
                        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[color:color-mix(in_srgb,var(--accent)_18%,transparent)]">
                          <Upload className="h-6 w-6 text-[color:color-mix(in_srgb,var(--accent)_80%,var(--foreground))]" />
                        </div>
                        <div className="text-sm font-semibold">Drop a dataset to begin</div>
                        <div className="text-xs text-[color:var(--muted)]">The report is generated from the file only.</div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="rounded-2xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <BriefcaseBusiness className="h-4 w-4 text-[color:color-mix(in_srgb,var(--accent)_70%,var(--foreground))]" />
                                <div className="truncate text-sm font-semibold">{active.dataset.fileName}</div>
                              </div>
                              {active.dataset.sheetName ? (
                                <div className="mt-1 text-xs text-[color:var(--muted)]">Sheet: {active.dataset.sheetName}</div>
                              ) : null}
                            </div>
                            <div className="flex flex-col items-end gap-1 text-xs font-semibold text-[color:var(--muted)]">
                              <div>
                                {active.dataset.rowCount.toLocaleString()} rows • {active.dataset.colCount.toLocaleString()} cols
                              </div>
                              <div>
                                {active.dataset.numeric.length} numeric • {active.dataset.missingTop.length} missing cols
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="rounded-2xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-4">
                            <div className="text-xs font-semibold text-[color:var(--muted)]">Data Health</div>
                            <div className="mt-1 text-lg font-extrabold text-[color:color-mix(in_srgb,var(--accent)_75%,var(--foreground))]">
                              {dataHealth.label}
                            </div>
                          </div>
                          <div className="rounded-2xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-4">
                            <div className="text-xs font-semibold text-[color:var(--muted)]">Anomalies Flagged</div>
                            <div className="mt-1 text-lg font-extrabold">
                              {active.dataset.anomalies.length.toLocaleString()}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                  {dragActive ? (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-2xl border border-[color:color-mix(in_srgb,var(--accent)_55%,transparent)] bg-[color:color-mix(in_srgb,var(--accent)_14%,transparent)] backdrop-blur">
                      <div className="rounded-2xl border border-[color:var(--stroke)] bg-[color:var(--panel-strong)] px-4 py-3 text-sm font-semibold">
                        Drop to load dataset
                      </div>
                    </div>
                  ) : null}
                </div>
              </CardContent>
            </Card>

            <Card className="glass-card rounded-3xl pop-3d" style={{ animationDelay: "80ms" }}>
              <CardHeader>
                <CardTitle>Delta Workflow</CardTitle>
                <CardDescription>Run in order for the best results</CardDescription>
              </CardHeader>
              <Separator />
              <CardContent className="p-5">
                <div className="flex flex-col gap-3 perspective-3d">
                  <Button
                    ref={step1ButtonRef}
                    onClick={() => runStep(1)}
                    disabled={!canRun1}
                    className={cn(
                      "h-12 rounded-2xl tilt-3d",
                      guideOpen && guideStep === 2
                        ? "outline outline-2 outline-offset-2 outline-[color:color-mix(in_srgb,var(--accent)_65%,transparent)]"
                        : "",
                    )}
                  >
                    {runningStep === 1 ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}
                    Executive Summary
                    <span className="ml-auto text-xs font-semibold text-[color:color-mix(in_srgb,var(--muted)_70%,transparent)]">
                      {runningStep === 1
                        ? "Running…"
                        : active?.runtimes[1] != null
                          ? `Runtime: ${msToSeconds(active.runtimes[1])}s`
                          : "Runtime: —"}
                    </span>
                  </Button>
                  <Button
                    ref={step2ButtonRef}
                    onClick={() => runStep(2)}
                    disabled={!canRun2}
                    variant={canRun2 && !active?.outputs[2] ? "default" : active?.outputs[1] ? "secondary" : "outline"}
                    className={cn(
                      "h-12 rounded-2xl tilt-3d",
                      lockStep2 ? "locked-lower" : "",
                      guideOpen && guideStep === 3
                        ? "outline outline-2 outline-offset-2 outline-[color:color-mix(in_srgb,var(--accent)_65%,transparent)]"
                        : "",
                    )}
                  >
                    {runningStep === 2 ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}
                    Anomaly Intelligence
                    <span className="ml-auto text-xs font-semibold text-[color:color-mix(in_srgb,var(--muted)_70%,transparent)]">
                      {runningStep === 2
                        ? "Running…"
                        : active?.runtimes[2] != null
                          ? `Runtime: ${msToSeconds(active.runtimes[2])}s`
                          : "Runtime: —"}
                    </span>
                  </Button>
                  <Button
                    ref={step3ButtonRef}
                    onClick={() => runStep(3)}
                    disabled={!canRun3}
                    variant={canRun3 && !active?.outputs[3] ? "default" : active?.outputs[2] ? "secondary" : "outline"}
                    className={cn(
                      "h-12 rounded-2xl tilt-3d",
                      lockStep3 ? "locked-lower" : "",
                      guideOpen && guideStep === 4
                        ? "outline outline-2 outline-offset-2 outline-[color:color-mix(in_srgb,var(--accent)_65%,transparent)]"
                        : "",
                    )}
                  >
                    {runningStep === 3 ? <Loader2 className="h-5 w-5 animate-spin" /> : <CheckCircle2 className="h-5 w-5" />}
                    Proposed Action Plan
                    <span className="ml-auto text-xs font-semibold text-[color:color-mix(in_srgb,var(--muted)_70%,transparent)]">
                      {runningStep === 3
                        ? "Running…"
                        : active?.runtimes[3] != null
                          ? `Runtime: ${msToSeconds(active.runtimes[3])}s`
                          : "Runtime: —"}
                    </span>
                  </Button>
                </div>

                {error ? (
                  <div className="mt-4 rounded-2xl border border-[color:color-mix(in_srgb,crimson_45%,transparent)] bg-[color:color-mix(in_srgb,crimson_12%,transparent)] px-4 py-3 text-sm text-[color:color-mix(in_srgb,white_80%,crimson)]">
                    {error}
                  </div>
                ) : null}
              </CardContent>
            </Card>

            <Card className="glass-card rounded-3xl pop-3d" style={{ animationDelay: "140ms" }}>
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <CardTitle>Analyst Notes</CardTitle>
                    <CardDescription>Optional constraints for generation</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <Separator />
              <CardContent className="p-5">
                <textarea
                  value={draftNotes}
                  onChange={(e) => {
                    setDraftNotes(e.target.value);
                    updateActive((p) => ({ ...p, directives: e.target.value }));
                  }}
                  placeholder="Example: Highlight only the top 3 trends; call out data quality issues."
                  className="min-h-[96px] w-full resize-none rounded-2xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-3 text-sm leading-6 text-[color:var(--foreground)] outline-none placeholder:text-[color:color-mix(in_srgb,var(--muted)_70%,transparent)] focus:border-[color:color-mix(in_srgb,var(--accent)_55%,transparent)]"
                  disabled={runningStep !== null || fileBusy}
                />
                {chatFeedback ? (
                  <div className="mt-3 rounded-xl border border-[color:var(--stroke)] bg-[color:var(--panel)] px-3 py-2 text-xs font-semibold text-[color:var(--muted)]">
                    {chatFeedback}
                  </div>
                ) : null}
              </CardContent>
            </Card>

            <Card className="glass-card rounded-3xl pop-3d" style={{ animationDelay: "200ms" }}>
              <CardHeader>
                <CardTitle>Data Health Score</CardTitle>
                <CardDescription>Quality checks on missing values & outliers</CardDescription>
              </CardHeader>
              <Separator />
              <CardContent className="p-5">
                <div className="flex items-center gap-4">
                  <div
                    className="relative flex h-20 w-20 items-center justify-center rounded-full"
                    style={{
                      background: `conic-gradient(rgba(16,185,129,0.95) ${Math.round(
                        clamp(dataHealth.score, 0, 100) * 3.6,
                      )}deg, rgba(148,163,184,0.22) 0deg)`,
                    }}
                  >
                    <div className="flex h-[66px] w-[66px] items-center justify-center rounded-full border border-[color:var(--stroke)] bg-[color:color-mix(in_srgb,var(--background)_92%,transparent)]">
                      <div className="text-sm font-extrabold">{dataHealth.label}</div>
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold">Quality summary</div>
                    <div className="mt-1 space-y-1 text-xs text-[color:var(--muted)]">
                      {dataHealth.notes.slice(0, 2).map((n) => (
                        <div key={n}>{n}</div>
                      ))}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </section>

          <section className="flex min-w-0 flex-col gap-5 lg:col-span-6">
            <div className="grid min-w-0 grid-cols-1 gap-5">
              <Card className="min-w-0 glass-strong rounded-3xl pop-3d" style={{ animationDelay: "30ms" }}>
                <CardHeader>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <CardTitle>Executive Summary</CardTitle>
                      <CardDescription>Automated trends and KPIs grounded in your dataset</CardDescription>
                    </div>
                    <Button
                      size="sm"
                      disabled={!canRun1}
                      onClick={() => runStep(1)}
                      className="rounded-2xl"
                    >
                      {runningStep === 1 ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                      Generate
                    </Button>
                  </div>
                </CardHeader>
                <Separator />
                <CardContent className="min-w-0 p-5">
                  {execSummaryBullets.length ? (
                    <div className="mb-4 rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-4">
                      <div className="text-xs font-semibold text-[color:var(--muted)]">Key findings</div>
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                        {execSummaryBullets.slice(0, 5).map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {situationBrief ? (
                    <div className="min-w-0">
                      <Markdown>{situationBrief}</Markdown>
                    </div>
                  ) : (
                    <div className="rounded-3xl border border-dashed border-[color:var(--stroke)] bg-[color:var(--panel)] p-6 text-sm text-[color:var(--muted)]">
                      Run “Executive Summary” to generate the narrative.
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="min-w-0 glass-strong rounded-3xl pop-3d" style={{ animationDelay: "90ms" }}>
                <CardHeader>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <CardTitle>Anomaly Intelligence</CardTitle>
                      <CardDescription>Statistical outliers and risk signals</CardDescription>
                    </div>
                    <Button
                      size="sm"
                      disabled={!canRun2}
                      onClick={() => runStep(2)}
                      className="rounded-2xl"
                      variant={canRun2 ? "default" : "outline"}
                    >
                      {runningStep === 2 ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                      Generate
                    </Button>
                  </div>
                </CardHeader>
                <Separator />
                <CardContent className="min-w-0 p-5">
                  {active?.dataset ? (
                    <div className="mb-4 rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-4">
                      <div className="flex items-center justify-between gap-3">
                        <div className="text-xs font-semibold text-[color:var(--muted)]">Flagged outliers</div>
                        <div className="text-xs font-semibold">{active.dataset.anomalies.length.toLocaleString()}</div>
                      </div>
                      {(active.dataset.anomalies ?? []).slice(0, 5).length ? (
                        <div className="mt-3 space-y-2">
                          {(active.dataset.anomalies ?? []).slice(0, 5).map((a) => (
                            <div
                              key={`${a.column}-${a.rowIndex}-${a.z}`}
                              className="flex items-center justify-between gap-3 rounded-2xl border border-[color:var(--stroke)] bg-[color:color-mix(in_srgb,var(--panel)_60%,transparent)] px-3 py-2 text-xs"
                            >
                              <div className="min-w-0 truncate">
                                <span className="font-semibold">{a.column}</span> • row {a.rowIndex}
                              </div>
                              <div className="flex flex-shrink-0 items-center gap-3 text-[color:var(--muted)]">
                                <span>z {a.z.toFixed(2)}</span>
                                <span>{Number.isFinite(a.value) ? a.value.toLocaleString() : String(a.value)}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="mt-2 text-xs text-[color:var(--muted)]">No anomalies flagged at the current threshold.</div>
                      )}
                    </div>
                  ) : null}
                  {strategyCompare ? (
                    <div className="min-w-0">
                      <Markdown>{strategyCompare}</Markdown>
                    </div>
                  ) : (
                    <div className="rounded-3xl border border-dashed border-[color:var(--stroke)] bg-[color:var(--panel)] p-6 text-sm text-[color:var(--muted)]">
                      Run “Anomaly Intelligence” after ingestion completes.
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="min-w-0 glass-strong rounded-3xl pop-3d" style={{ animationDelay: "150ms" }}>
                <CardHeader>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <CardTitle>Proposed Action Plan</CardTitle>
                      <CardDescription>Option A/B comparison with manager-executable steps</CardDescription>
                    </div>
                    <Button
                      size="sm"
                      disabled={!canRun3}
                      onClick={() => runStep(3)}
                      className="rounded-2xl"
                      variant={canRun3 ? "default" : "outline"}
                    >
                      {runningStep === 3 ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      Generate
                    </Button>
                  </div>
                </CardHeader>
                <Separator />
                <CardContent className="min-w-0 p-5">
                  <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-4">
                      <div className="text-xs font-extrabold tracking-[0.18em] text-[color:var(--muted)]">OPTION A</div>
                      <div className="mt-1 text-sm font-semibold">{optionPlan.optionA.title}</div>
                      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-[color:var(--muted)]">
                        {optionPlan.optionA.bullets.map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-4">
                      <div className="text-xs font-extrabold tracking-[0.18em] text-[color:var(--muted)]">OPTION B</div>
                      <div className="mt-1 text-sm font-semibold">{optionPlan.optionB.title}</div>
                      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-[color:var(--muted)]">
                        {optionPlan.optionB.bullets.map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {actionsBullets.length ? (
                    <div className="mb-4 rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-4">
                      <div className="text-xs font-semibold text-[color:var(--muted)]">Action highlights</div>
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                        {actionsBullets.slice(0, 6).map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {finalReport ? (
                    <div ref={reportRef} className="min-w-0">
                      <Markdown>{finalReport}</Markdown>
                    </div>
                  ) : (
                    <div className="rounded-3xl border border-dashed border-[color:var(--stroke)] bg-[color:var(--panel)] p-6 text-sm text-[color:var(--muted)]">
                      Run “Proposed Action Plan” after Analysis completes.
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {active?.dataset?.categoricalTop?.values?.length ||
            active?.dataset?.timeSeries?.points?.length ||
            (scatter3dSeries && scatter3d) ? (
              <Card className="min-w-0 glass-card rounded-3xl pop-3d" style={{ animationDelay: "210ms" }}>
                <CardHeader>
                  <CardTitle>Visual Evidence</CardTitle>
                  <CardDescription>Quick charts to validate the narrative</CardDescription>
                </CardHeader>
                <Separator />
                <CardContent className="min-w-0 p-5">
                  {active?.dataset?.categoricalTop?.values?.length ? (
                    <div className="mb-4 rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-5">
                      <div className="text-sm font-semibold">Category Breakdown</div>
                      <div className="mt-1 text-xs text-[color:var(--muted)]">{active.dataset.categoricalTop.name}</div>
                      <div className="mt-4 h-[240px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={active.dataset.categoricalTop.values}>
                            <XAxis
                              dataKey="value"
                              tick={{ fill: theme === "light" ? "rgba(30,41,59,0.8)" : "rgba(148,163,184,0.95)", fontSize: 12 }}
                            />
                            <YAxis
                              tick={{ fill: theme === "light" ? "rgba(30,41,59,0.8)" : "rgba(148,163,184,0.95)", fontSize: 12 }}
                            />
                            <Tooltip
                              contentStyle={{
                                background: "var(--tooltip-bg)",
                                border: "1px solid var(--tooltip-border)",
                              }}
                            />
                            <Bar dataKey="count" fill="rgba(16,185,129,0.85)" radius={[8, 8, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  ) : null}

                  {active?.dataset?.timeSeries?.points?.length ? (
                    <div className="mb-4 rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-5">
                      <div className="text-sm font-semibold">Trend Line</div>
                      <div className="mt-1 text-xs text-[color:var(--muted)]">
                        {active.dataset.timeSeries.valueColumn} by {active.dataset.timeSeries.dateColumn}
                      </div>
                      <div className="mt-4 h-[240px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={active.dataset.timeSeries.points}>
                            <XAxis
                              dataKey="x"
                              tick={{ fill: theme === "light" ? "rgba(30,41,59,0.8)" : "rgba(148,163,184,0.95)", fontSize: 11 }}
                            />
                            <YAxis
                              tick={{ fill: theme === "light" ? "rgba(30,41,59,0.8)" : "rgba(148,163,184,0.95)", fontSize: 12 }}
                            />
                            <Tooltip
                              contentStyle={{
                                background: "var(--tooltip-bg)",
                                border: "1px solid var(--tooltip-border)",
                              }}
                            />
                            <Line
                              type="monotone"
                              dataKey="y"
                              stroke="rgba(2,132,199,0.95)"
                              strokeWidth={2}
                              dot={false}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  ) : null}

                  {scatter3dSeries && scatter3d ? (
                    <div className="rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-5">
                      <div className="text-sm font-semibold">3D Scatter</div>
                      <div className="mt-1 text-xs text-[color:var(--muted)]">
                        {scatter3d.xColumn} vs {scatter3d.yColumn} vs {scatter3d.zColumn}
                      </div>
                      <div className="mt-4 h-[320px] w-full perspective-3d">
                        <div className="h-full w-full rounded-3xl tilt-3d">
                          <Plotly3D
                            data={[
                              {
                                type: "scatter3d",
                                mode: "markers",
                                x: scatter3dSeries.x,
                                y: scatter3dSeries.y,
                                z: scatter3dSeries.z,
                                marker: {
                                  size: 3,
                                  color: scatter3dSeries.z,
                                  colorscale: "Viridis",
                                  opacity: 0.85,
                                },
                              },
                            ]}
                            layout={{
                              paper_bgcolor: "rgba(0,0,0,0)",
                              plot_bgcolor: "rgba(0,0,0,0)",
                              margin: { l: 0, r: 0, t: 0, b: 0 },
                              scene: {
                                bgcolor: "rgba(0,0,0,0)",
                                xaxis: { title: scatter3d.xColumn, color: theme === "light" ? "rgba(30,41,59,0.8)" : "rgba(226,232,240,0.85)" },
                                yaxis: { title: scatter3d.yColumn, color: theme === "light" ? "rgba(30,41,59,0.8)" : "rgba(226,232,240,0.85)" },
                                zaxis: { title: scatter3d.zColumn, color: theme === "light" ? "rgba(30,41,59,0.8)" : "rgba(226,232,240,0.85)" },
                              },
                            }}
                            config={{ displayModeBar: false, responsive: true }}
                            useResizeHandler
                            style={{ width: "100%", height: "100%" }}
                          />
                        </div>
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}
          </section>

          <aside className="flex flex-col gap-5 lg:col-span-3">
            <Card className="glass-card hidden rounded-3xl lg:block pop-3d" style={{ animationDelay: "70ms" }}>
              <CardHeader>
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2">
                    <div className="flex h-10 w-10 items-center justify-center rounded-3xl bg-[color:color-mix(in_srgb,var(--accent)_22%,transparent)]">
                      <Bot className="h-5 w-5 text-[color:color-mix(in_srgb,var(--accent)_70%,var(--foreground))]" />
                    </div>
                    <div>
                      <CardTitle>Delta-Bot</CardTitle>
                      <CardDescription>Ask questions about the dataset and report</CardDescription>
                    </div>
                  </div>
                </div>
              </CardHeader>
              <Separator />
              <CardContent className="p-5">
                <div className="max-h-[320px] overflow-auto rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)] p-4">
                  {(active?.chat ?? []).length ? (
                    <div className="space-y-3">
                      {(active?.chat ?? []).map((m) => (
                        <div
                          key={`${m.at}-${m.role}-${m.content.slice(0, 12)}`}
                          className={cn(
                            "rounded-3xl border px-3 py-2 text-sm",
                            m.role === "user"
                              ? "border-[color:color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)]"
                              : "border-[color:var(--stroke)] bg-[color:var(--panel-strong)]",
                          )}
                        >
                          <Markdown>{m.content}</Markdown>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-sm text-[color:var(--muted)]">
                      Try: “list columns”, “row count”, “missing values”, “anomalies”.
                    </div>
                  )}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <input
                    value={chatDraft}
                    onChange={(e) => setChatDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") sendChat();
                    }}
                    placeholder="Ask Delta…"
                    className="h-11 w-full rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)] px-3 text-sm text-[color:var(--foreground)] outline-none placeholder:text-[color:color-mix(in_srgb,var(--muted)_70%,transparent)] focus:border-[color:color-mix(in_srgb,var(--accent)_55%,transparent)]"
                    disabled={!active?.dataset || runningStep !== null || fileBusy}
                  />
                  <Button
                    type="button"
                    className="h-11 rounded-3xl"
                    disabled={!active?.dataset || runningStep !== null || fileBusy || !chatDraft.trim()}
                    onClick={sendChat}
                  >
                    Send
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card className="glass-card hidden rounded-3xl lg:block pop-3d" style={{ animationDelay: "140ms" }}>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="flex h-10 w-10 items-center justify-center rounded-3xl bg-[color:color-mix(in_srgb,var(--accent)_30%,transparent)]">
                      <History className="h-5 w-5 text-[color:color-mix(in_srgb,var(--accent)_70%,var(--foreground))]" />
                    </div>
                    <div>
                      <CardTitle>Project History</CardTitle>
                      <CardDescription>Saved demo runs</CardDescription>
                    </div>
                  </div>
                  <Button variant="secondary" size="sm" onClick={createProject}>
                    New
                  </Button>
                </div>
              </CardHeader>
              <Separator />
              <CardContent className="p-3">
                <div className="flex flex-col gap-2">
                  {projects.map((p) => {
                    const isActive = p.id === activeId;
                    const doneCount = [1, 2, 3].filter((s) => p.outputs[s as Step]).length;
                    return (
                      <button
                        key={p.id}
                        onClick={() => {
                          setActiveId(p.id);
                          setDraftNotes(p.directives);
                          setError(null);
                        }}
                        className={cn(
                          "w-full rounded-2xl border px-3 py-3 text-left transition-colors",
                          isActive
                            ? "border-[color:color-mix(in_srgb,var(--accent)_50%,transparent)] bg-[color:color-mix(in_srgb,var(--accent)_14%,var(--panel-strong))]"
                            : "border-[color:var(--stroke)] bg-transparent hover:bg-[color:var(--panel)]",
                        )}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-sm font-semibold leading-5">{p.title}</div>
                            <div className="mt-1 text-xs text-[color:var(--muted)]">{formatCreatedAt(p.createdAt)}</div>
                          </div>
                          <div className="flex items-center gap-1 text-xs text-[color:var(--muted)]">
                            <CheckCircle2 className="h-4 w-4" />
                            {doneCount}/3
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          </aside>
        </div>
      </div>

      <AnimatePresence>
        {guideOpen ? (
          <motion.div
            className="fixed bottom-5 left-5 z-50 w-[360px] max-w-[calc(100vw-2.5rem)]"
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="rounded-[28px] border border-[color:var(--stroke)] bg-[color:color-mix(in_srgb,var(--menu-bg)_92%,transparent)] shadow-[0_40px_100px_-70px_rgba(0,0,0,0.65)] backdrop-blur">
              <div className="flex items-start gap-4 px-4 py-4">
                <motion.div
                  className="perspective-3d"
                  animate={{ y: [0, -6, 0], rotateZ: [0, -1.5, 0, 1.5, 0] }}
                  transition={{ duration: 3.2, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
                >
                  <div className="tilt-3d">
                    <div className="relative h-[92px] w-[92px]">
                      <div className="absolute left-1/2 top-2 h-3 w-3 -translate-x-1/2 rounded-full bg-[color:color-mix(in_srgb,var(--accent)_70%,var(--foreground))] shadow-[0_0_24px_color-mix(in_srgb,var(--accent)_55%,transparent)]" />
                      <div className="absolute left-1/2 top-3 h-6 w-[2px] -translate-x-1/2 rounded-full bg-[color:color-mix(in_srgb,var(--stroke)_85%,transparent)]" />
                      <div className="absolute inset-x-3 top-7 h-10 rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel)] shadow-[inset_0_1px_0_color-mix(in_srgb,var(--foreground)_10%,transparent),0_18px_46px_-40px_rgba(0,0,0,0.65)]" />
                      <div className="absolute left-7 top-[42px] h-3 w-3 rounded-full bg-[color:color-mix(in_srgb,var(--accent)_65%,var(--foreground))] shadow-[0_0_16px_color-mix(in_srgb,var(--accent)_55%,transparent)]" />
                      <div className="absolute right-7 top-[42px] h-3 w-3 rounded-full bg-[color:color-mix(in_srgb,var(--accent)_65%,var(--foreground))] shadow-[0_0_16px_color-mix(in_srgb,var(--accent)_55%,transparent)]" />
                      <motion.div
                        className="absolute left-1/2 top-[56px] h-[3px] w-8 -translate-x-1/2 rounded-full bg-[color:color-mix(in_srgb,var(--foreground)_35%,transparent)]"
                        animate={{ scaleX: [0.75, 1, 0.75] }}
                        transition={{ duration: 2.2, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
                      />
                      <div className="absolute inset-x-6 bottom-3 h-10 rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel-strong)] shadow-[0_22px_56px_-42px_rgba(0,0,0,0.55),inset_0_1px_0_color-mix(in_srgb,var(--foreground)_12%,transparent)]" />
                      <div className="absolute bottom-2 left-5 h-5 w-3 rounded-full bg-[color:color-mix(in_srgb,var(--panel-strong)_70%,transparent)]" />
                      <div className="absolute bottom-2 right-5 h-5 w-3 rounded-full bg-[color:color-mix(in_srgb,var(--panel-strong)_70%,transparent)]" />
                    </div>
                  </div>
                </motion.div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[11px] font-extrabold tracking-[0.18em] text-[color:var(--muted)]">
                        APPLICATION GUIDE
                      </div>
                      <div className="mt-1 text-sm font-semibold">{guideModel.title}</div>
                      <div className="mt-1 text-xs leading-5 text-[color:var(--muted)]">{guideModel.body}</div>
                    </div>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setGuideOpen(false)}>
                      Hide
                    </Button>
                  </div>

                  <div className="mt-3 flex items-center gap-2">
                    {guideModel.steps.map((s) => {
                      const done = s.id < guideStep;
                      const activeDot = s.id === guideStep;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setGuideStep(s.id)}
                          className={cn(
                            "h-2.5 w-2.5 rounded-full border transition-all",
                            activeDot
                              ? "border-[color:color-mix(in_srgb,var(--accent)_65%,transparent)] bg-[color:color-mix(in_srgb,var(--accent)_70%,var(--foreground))] shadow-[0_0_18px_color-mix(in_srgb,var(--accent)_55%,transparent)]"
                              : done
                                ? "border-[color:color-mix(in_srgb,var(--accent-2)_50%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_55%,transparent)]"
                                : "border-[color:var(--stroke)] bg-[color:var(--panel)]",
                          )}
                          aria-label={s.label}
                        />
                      );
                    })}
                    <div className="ml-auto text-xs font-semibold text-[color:var(--muted)]">
                      Step {guideStep}/5
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={guideStep <= 1}
                      onClick={() => setGuideStep((s) => (s <= 1 ? 1 : ((s - 1) as 1 | 2 | 3 | 4 | 5)))}
                    >
                      Back
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={guideModel.disabled}
                      onClick={async () => {
                        if (guideStep === 1) {
                          fileInputRef.current?.click();
                          return;
                        }
                        if (guideStep === 2) {
                          await runStep(1);
                          return;
                        }
                        if (guideStep === 3) {
                          await runStep(2);
                          return;
                        }
                        if (guideStep === 4) {
                          await runStep(3);
                          return;
                        }
                        window.scrollTo({ top: 0, behavior: "smooth" });
                        setExportOpen(true);
                      }}
                    >
                      {guideStep === 1 ? <Upload className="h-4 w-4" /> : null}
                      {guideStep === 2 || guideStep === 3 ? <Sparkles className="h-4 w-4" /> : null}
                      {guideStep === 4 ? <CheckCircle2 className="h-4 w-4" /> : null}
                      {guideStep === 5 ? <FileDown className="h-4 w-4" /> : null}
                      {guideModel.primaryLabel}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setGuideOpen(false)}
                    >
                      Close
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setChatOpen(true)}
                      disabled={!active?.dataset}
                      className="ml-auto"
                    >
                      <Bot className="h-4 w-4" />
                      Delta-Bot
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <motion.button
        type="button"
        aria-label="Open application guide"
        onClick={() => setGuideOpen(true)}
        ref={robotRef}
        className="fixed left-0 top-0 z-[120] flex h-14 w-14 items-center justify-center rounded-full border border-[color:var(--stroke)] bg-[color:color-mix(in_srgb,var(--menu-bg)_92%,transparent)] shadow-[0_30px_90px_-70px_rgba(0,0,0,0.7)] backdrop-blur"
        style={{ pointerEvents: "auto" }}
        initial={{ opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, x: robotTarget.x, y: robotTarget.y, rotateZ: guideOpen ? 0 : -4 }}
        transition={{ type: "spring", stiffness: 260, damping: 28, mass: 0.9 }}
      >
        <motion.div
          animate={{ y: [0, -6, 0], rotateZ: [0, -1, 1, 0] }}
          transition={{ duration: 2.8, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
          className="relative"
        >
          <DeltaRobotMark size={38} />
          <div className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full border border-[color:color-mix(in_srgb,var(--accent)_55%,transparent)] bg-[color:color-mix(in_srgb,var(--accent)_22%,var(--menu-bg))] text-[11px] font-extrabold text-[color:var(--foreground)] shadow-[0_0_18px_color-mix(in_srgb,var(--accent)_45%,transparent)]">
            {guideStep}
          </div>
        </motion.div>
      </motion.button>

      <div className="pointer-events-none fixed bottom-5 left-1/2 z-40 w-[92vw] max-w-[520px] -translate-x-1/2">
        <div className="tilt-3d rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--panel-strong)] px-4 py-2 shadow-[0_40px_100px_-80px_rgba(0,0,0,0.6)] backdrop-blur">
          <div className="flex items-center justify-center gap-2">
            {analysisTone === "ok" ? (
              <BadgeCheck className="h-4 w-4 text-[color:color-mix(in_srgb,var(--accent)_70%,var(--foreground))]" />
            ) : analysisTone === "slow" ? (
              <TriangleAlert className="h-4 w-4 text-[color:color-mix(in_srgb,crimson_55%,var(--foreground))]" />
            ) : analysisTone === "running" ? (
              <Loader2 className="h-4 w-4 animate-spin text-[color:var(--muted)]" />
            ) : (
              <BadgeCheck className="h-4 w-4 text-[color:color-mix(in_srgb,var(--muted)_65%,transparent)]" />
            )}
            <div className="text-xs font-semibold text-[color:var(--muted)]">{analysisVerifiedLabel}</div>
          </div>
        </div>
      </div>

      <div className="fixed left-[-12000px] top-0 w-[900px]">
        <div
          ref={exportRef}
          style={exportReportStyle}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: "24px" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12, letterSpacing: "0.12em", fontWeight: 800, color: "var(--muted)" }}>
                DELTA INTELLIGENCE REPORT
              </div>
              <div style={{ marginTop: 8, fontSize: 28, fontWeight: 900, color: "var(--foreground)" }}>
                Executive Intelligence Report
              </div>
              <div style={{ marginTop: 6, fontSize: 13, color: "var(--muted)" }}>
                Generated {formatReportDate(new Date())}
              </div>
            </div>
            <div
              style={{
                width: 220,
                border: "1px solid var(--stroke)",
                borderRadius: 16,
                padding: "14px 16px",
                background: "var(--panel-strong)",
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 800, color: "var(--muted)" }}>DATA HEALTH SCORE</div>
              <div style={{ marginTop: 8, fontSize: 28, fontWeight: 900, color: "var(--accent)" }}>
                {dataHealth.label}
              </div>
              <div style={{ marginTop: 6, fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>
                {(dataHealth.notes ?? []).slice(0, 2).join(" ")}
              </div>
            </div>
          </div>

          <div
            style={{
              marginTop: 22,
              borderRadius: 16,
              border: "1px solid var(--stroke)",
              background: "var(--panel-strong)",
              padding: "16px 18px",
            }}
          >
            <div style={{ fontSize: 14, fontWeight: 900, color: "var(--foreground)" }}>Dataset Profile</div>
            {active?.dataset ? (
              <div style={{ marginTop: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, fontSize: 12 }}>
                <div>
                  <div style={{ fontWeight: 800, color: "var(--muted)" }}>File</div>
                  <div style={{ marginTop: 2, color: "var(--foreground)" }}>{active.dataset.fileName}</div>
                </div>
                <div>
                  <div style={{ fontWeight: 800, color: "var(--muted)" }}>Size</div>
                  <div style={{ marginTop: 2, color: "var(--foreground)" }}>
                    {active.dataset.rowCount.toLocaleString()} rows • {active.dataset.colCount.toLocaleString()} columns
                  </div>
                </div>
                <div>
                  <div style={{ fontWeight: 800, color: "var(--muted)" }}>Signals</div>
                  <div style={{ marginTop: 2, color: "var(--foreground)" }}>
                    {active.dataset.numeric.length.toLocaleString()} numeric columns •{" "}
                    {active.dataset.missingTop.length.toLocaleString()} columns with missing values
                  </div>
                </div>
                <div>
                  <div style={{ fontWeight: 800, color: "var(--muted)" }}>Runtimes</div>
                  <div style={{ marginTop: 2, color: "var(--foreground)" }}>
                    Step 1: {active?.runtimes?.[1] != null ? `${msToSeconds(active.runtimes[1])}s` : "—"} • Step 2:{" "}
                    {active?.runtimes?.[2] != null ? `${msToSeconds(active.runtimes[2])}s` : "—"} • Step 3:{" "}
                    {active?.runtimes?.[3] != null ? `${msToSeconds(active.runtimes[3])}s` : "—"}
                  </div>
                </div>
              </div>
            ) : (
              <div style={{ marginTop: 10, fontSize: 12, color: "var(--muted)" }}>No dataset loaded.</div>
            )}
          </div>

          <div style={{ marginTop: 26 }}>
            <div style={{ fontSize: 16, fontWeight: 900, color: "var(--foreground)" }}>1) Executive Summary (Trends)</div>
            {execSummaryBullets.length ? (
              <ul style={{ marginTop: 10, paddingLeft: 18, fontSize: 13, lineHeight: 1.6, color: "var(--foreground)" }}>
                {execSummaryBullets.slice(0, 6).map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            ) : null}
            {active?.outputs?.[1] ? (
              <div style={{ marginTop: 12 }}>
                <Markdown className="text-[14px] leading-6 text-[color:var(--foreground)]">{active.outputs[1]}</Markdown>
              </div>
            ) : (
              <div style={{ marginTop: 10, fontSize: 12, color: "var(--muted)" }}>Step 1 output not generated.</div>
            )}
          </div>

          <div style={{ marginTop: 26 }}>
            <div style={{ fontSize: 16, fontWeight: 900, color: "var(--foreground)" }}>2) Anomaly Detection (Statistical Outliers)</div>
            {active?.dataset?.anomalies?.length ? (
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: "var(--muted)" }}>Top Outliers</div>
                <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 10, fontSize: 12 }}>
                  <thead>
                    <tr>
                      {["Column", "Row", "Value", "Z"].map((h) => (
                        <th
                          key={h}
                          style={{
                            textAlign: "left",
                            padding: "8px 10px",
                            borderBottom: "1px solid var(--stroke)",
                            color: "var(--muted)",
                            fontWeight: 800,
                          }}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(active.dataset.anomalies ?? []).slice(0, 10).map((a) => (
                      <tr key={`${a.column}-${a.rowIndex}-${a.z}`}>
                        <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--stroke)" }}>{a.column}</td>
                        <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--stroke)" }}>{a.rowIndex}</td>
                        <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--stroke)" }}>
                          {Number.isFinite(a.value) ? a.value.toLocaleString() : String(a.value)}
                        </td>
                        <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--stroke)" }}>{a.z.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ marginTop: 10, fontSize: 12, color: "var(--muted)" }}>No anomalies flagged at the current threshold.</div>
            )}
            {active?.outputs?.[2] ? (
              <div style={{ marginTop: 12 }}>
                <Markdown className="text-[14px] leading-6 text-[color:var(--foreground)]">{active.outputs[2]}</Markdown>
              </div>
            ) : (
              <div style={{ marginTop: 10, fontSize: 12, color: "var(--muted)" }}>Step 2 output not generated.</div>
            )}
          </div>

          <div style={{ marginTop: 26 }}>
            <div style={{ fontSize: 16, fontWeight: 900, color: "var(--foreground)" }}>3) Proposed Business Action Plan (Strategic)</div>
            {actionsBullets.length ? (
              <ul style={{ marginTop: 10, paddingLeft: 18, fontSize: 13, lineHeight: 1.6, color: "var(--foreground)" }}>
                {actionsBullets.slice(0, 8).map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            ) : null}
            {active?.outputs?.[3] ? (
              <div style={{ marginTop: 12 }}>
                <Markdown className="text-[14px] leading-6 text-[color:var(--foreground)]">{active.outputs[3]}</Markdown>
              </div>
            ) : (
              <div style={{ marginTop: 10, fontSize: 12, color: "var(--muted)" }}>Step 3 output not generated.</div>
            )}
          </div>

          <div
            style={{
              marginTop: 26,
              borderRadius: 16,
              border: "1px solid var(--stroke)",
              background: "var(--panel-strong)",
              padding: "16px 18px",
            }}
          >
            <div style={{ fontSize: 16, fontWeight: 900, color: "var(--foreground)" }}>Technical Validation & Limitations</div>
            <ul style={{ marginTop: 10, paddingLeft: 18, fontSize: 12, lineHeight: 1.6, color: "var(--foreground)" }}>
              <li>All outputs are derived from the uploaded file only (no external data).</li>
              <li>Anomalies are flagged via z-score checks (|z| ≥ 3) on numeric columns.</li>
              <li>Large files are sampled to 50,000 rows to keep runtime under 5 seconds.</li>
              <li>Charts may be downsampled for rendering performance.</li>
              <li>Interpretations should be validated against business context and domain constraints.</li>
            </ul>
          </div>

          <div style={{ marginTop: 26, fontSize: 11, color: "var(--muted)" }}>
            Generated by Delta Intelligence Hub
          </div>
        </div>
      </div>

      {chatOpen ? (
        <div className="fixed bottom-5 right-5 z-50 w-[360px] max-w-[calc(100vw-2.5rem)]">
          <div className="rounded-3xl border border-[color:var(--stroke)] bg-[color:var(--menu-bg)] backdrop-blur">
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <div>
                <div className="text-sm font-semibold">Delta-Bot</div>
                <div className="mt-0.5 text-xs text-[color:var(--muted)]">
                  Grounded answers from your uploaded dataset
                </div>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setChatOpen(false)}>
                Close
              </Button>
            </div>
            <Separator />
            <div className="max-h-[280px] overflow-auto px-4 py-3">
              {(active?.chat ?? []).length ? (
                <div className="space-y-3">
                  {(active?.chat ?? []).map((m) => (
                    <div
                      key={`${m.at}-${m.role}-${m.content.slice(0, 12)}`}
                      className={cn(
                        "rounded-2xl border px-3 py-2 text-sm",
                        m.role === "user"
                          ? "border-[color:color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)]"
                          : "border-[color:var(--stroke)] bg-[color:var(--panel-strong)]",
                      )}
                    >
                      <Markdown>{m.content}</Markdown>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-sm text-[color:var(--muted)]">
                  Try: “list columns”, “row count”, “missing values”, “anomalies”.
                </div>
              )}
            </div>
            <Separator />
            <div className="flex items-center gap-2 px-4 py-3">
              <input
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") sendChat();
                }}
                placeholder="Ask about your data…"
                className="h-11 w-full rounded-2xl border border-[color:var(--stroke)] bg-[color:var(--panel)] px-3 text-sm text-[color:var(--foreground)] outline-none placeholder:text-[color:color-mix(in_srgb,var(--muted)_70%,transparent)] focus:border-[color:color-mix(in_srgb,var(--accent)_55%,transparent)]"
                disabled={!active?.dataset || runningStep !== null || fileBusy}
              />
              <Button
                type="button"
                className="h-11 rounded-2xl"
                disabled={!active?.dataset || runningStep !== null || fileBusy || !chatDraft.trim()}
                onClick={sendChat}
              >
                Send
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
