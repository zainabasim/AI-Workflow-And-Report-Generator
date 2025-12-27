export const runtime = "nodejs";

function safeTrim(v: unknown) {
  return typeof v === "string" ? v.trim() : "";
}

function splitIntoChunks(text: string, chunkSize: number) {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += chunkSize) chunks.push(text.slice(i, i + chunkSize));
  return chunks;
}

function normalizeInput(raw: string) {
  const trimmed = raw.trim();
  return trimmed.length > 40_000 ? trimmed.slice(0, 40_000) : trimmed;
}

function splitCsvLine(line: string) {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      const next = line[i + 1];
      if (inQuotes && next === '"') {
        cur += '"';
        i++;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function parseMaybeNumber(v: string) {
  const cleaned = v
    .replace(/\$/g, "")
    .replace(/,/g, "")
    .replace(/%/g, "")
    .trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

type ExtractedFacts = {
  sampleLines: string[];
  numericLines: string[];
  csv?: {
    headers: string[];
    rowCount: number;
    numeric: Array<{ name: string; avg: number; min: number; max: number }>;
  };
};

function extractFacts(input: string): ExtractedFacts {
  const text = normalizeInput(input);
  const lines = text
    .split(/\r?\n/g)
    .map((l) => l.trim())
    .filter(Boolean);

  const sampleLines = lines.slice(0, 10);

  const numericLines: string[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    if (!/\d/.test(l)) continue;
    if (l.length > 180) continue;
    const key = l.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    numericLines.push(l);
    if (numericLines.length >= 8) break;
  }

  const first = lines[0] ?? "";
  const second = lines[1] ?? "";
  const looksCsv =
    first.includes(",") &&
    second.includes(",") &&
    !first.includes(":") &&
    splitCsvLine(first).length >= 3 &&
    splitCsvLine(second).length >= 3;

  if (!looksCsv) return { sampleLines, numericLines };

  const headers = splitCsvLine(first).slice(0, 40);
  const maxRows = Math.min(lines.length - 1, 200);
  const cols = headers.length;
  const stats = Array.from({ length: cols }, () => ({
    count: 0,
    sum: 0,
    min: Number.POSITIVE_INFINITY,
    max: Number.NEGATIVE_INFINITY,
  }));

  for (let r = 1; r <= maxRows; r++) {
    const row = splitCsvLine(lines[r] ?? "");
    for (let c = 0; c < cols; c++) {
      const v = row[c] ?? "";
      const n = parseMaybeNumber(v);
      if (n == null) continue;
      const s = stats[c];
      s.count += 1;
      s.sum += n;
      s.min = Math.min(s.min, n);
      s.max = Math.max(s.max, n);
    }
  }

  const numeric = stats
    .map((s, idx) => {
      if (s.count < 3) return null;
      const avg = s.sum / s.count;
      return { name: headers[idx] || `Column ${idx + 1}`, avg, min: s.min, max: s.max };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 8);

  return {
    sampleLines,
    numericLines,
    csv: { headers, rowCount: lines.length - 1, numeric },
  };
}

type DatasetSummaryV1 = {
  kind: "dataset_summary_v1";
  fileName: string;
  sheetName?: string;
  rowCount: number;
  colCount: number;
  columns: Array<{ name: string; type: string; missing: number }>;
  numeric: Array<{ name: string; count: number; mean: number; min: number; max: number; stdev: number }>;
  missingTop: Array<{ name: string; missing: number; missingPct: number }>;
  categoricalTop?: { name: string; values: Array<{ value: string; count: number }> };
  timeSeries?: { dateColumn: string; valueColumn: string; points: Array<{ x: string; y: number }> };
  anomalies: Array<{ column: string; rowIndex: number; value: number; z: number }>;
  sampleRows: Array<Record<string, string | number | null>>;
};

function parseDatasetSummary(input: string): DatasetSummaryV1 | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  try {
    const parsed = JSON.parse(trimmed) as Partial<DatasetSummaryV1>;
    if (!parsed || parsed.kind !== "dataset_summary_v1") return null;
    if (typeof parsed.fileName !== "string") return null;
    if (typeof parsed.rowCount !== "number" || typeof parsed.colCount !== "number") return null;
    if (!Array.isArray(parsed.columns) || !Array.isArray(parsed.numeric) || !Array.isArray(parsed.anomalies)) return null;
    return parsed as DatasetSummaryV1;
  } catch {
    return null;
  }
}

function buildProfessionalFindings(facts: ExtractedFacts) {
  if (!facts.csv?.numeric?.length) return [];
  const scored = facts.csv.numeric
    .map((s) => {
      const range = s.max - s.min;
      const denom = Math.max(1e-9, Math.abs(s.max));
      const rel = range / denom;
      return { ...s, range, rel };
    })
    .sort((a, b) => b.rel - a.rel)
    .slice(0, 3);

  return scored.map((s) => {
    const span = `${s.min.toFixed(2)} → ${s.max.toFixed(2)}`;
    if (s.rel >= 0.5) return `**${s.name} varies materially** (${span}); prioritize segmentation and driver analysis for this metric.`;
    if (s.rel >= 0.2) return `**${s.name} shows moderate spread** (${span}); monitor weekly and investigate spikes/dips.`;
    return `**${s.name} is relatively stable** (${span}); use as a baseline KPI while optimizing other drivers.`;
  });
}

function normalizeDirectives(raw: unknown) {
  const v = typeof raw === "string" ? raw.trim() : "";
  return v.length > 4000 ? v.slice(0, 4000) : v;
}

type Analysis = {
  domain: string;
  constraints: string[];
  metrics: string[];
  painPoints: string[];
  immediateActions: string[];
  assumptions: string[];
};

function analyze(input: string): Analysis {
  const text = normalizeInput(input).toLowerCase();
  const has = (re: RegExp) => re.test(text);

  const domain =
    has(/churn|retention|subscription|mrr|arr|saas/) ? "SaaS / Subscription" :
    has(/inventory|warehouse|fulfillment|shipping|logistics/) ? "Operations / Supply Chain" :
    has(/call center|support|tickets|csat|nps/) ? "Customer Support" :
    has(/pipeline|deal|crm|quota|lead/) ? "Sales / RevOps" :
    has(/campaign|cpc|cac|seo|paid|ads/) ? "Marketing / Growth" :
    has(/claims|underwriting|policy|risk/) ? "Financial Services" :
    "General Business";

  const constraints: string[] = [];
  if (has(/budget|cost|spend|burn/)) constraints.push("Budget sensitivity: prioritize ROI-positive actions first.");
  if (has(/headcount|hiring freeze|staffing/)) constraints.push("Headcount constraints: favor automation and process fixes over new roles.");
  if (has(/compliance|audit|soc2|gdpr|hipaa/)) constraints.push("Compliance requirements: maintain auditability and controlled access.");
  if (has(/deadline|this quarter|end of month|two weeks/)) constraints.push("Time pressure: ship a minimal, measurable change in 1–2 weeks.");
  if (constraints.length === 0) constraints.push("Execution capacity unknown: assume limited bandwidth; keep scope tight.");

  const metrics: string[] = [];
  if (has(/churn|retention/)) metrics.push("Logo churn %, net revenue retention (NRR), expansion rate");
  if (has(/mrr|arr/)) metrics.push("MRR/ARR, MRR churn, new MRR");
  if (has(/cac|cpc|roas|ads/)) metrics.push("CAC, ROAS, payback period, conversion rate");
  if (has(/tickets|support|csat|nps/)) metrics.push("First response time, time to resolution, CSAT, deflection rate");
  if (has(/inventory|fulfillment|shipping/)) metrics.push("Order cycle time, on-time delivery %, backorder rate");
  if (metrics.length === 0) metrics.push("Cycle time, cost per unit, error rate, customer satisfaction");

  const painPoints: string[] = [];
  if (has(/manual|spreadsheet|copy.?paste/)) painPoints.push("Manual reporting and reconciliation increases cycle time and errors.");
  if (has(/inconsistent|different numbers|disagree/)) painPoints.push("Conflicting definitions and dashboards reduce trust in metrics.");
  if (has(/late|slow|takes too long/)) painPoints.push("Reporting latency prevents timely course-correction.");
  if (has(/no visibility|hard to see|unknown/)) painPoints.push("Limited visibility into drivers makes decisions reactive.");
  if (painPoints.length === 0) {
    painPoints.push("Current reporting is not decision-ready for weekly executive reviews.");
    painPoints.push("Key drivers and owners for actions are not clearly assigned.");
  }

  const immediateActions: string[] = [
    "Define 5–8 executive KPIs with exact formulas and owners; freeze definitions for 30 days.",
    "Add a single weekly narrative: what moved, why, what we do next, and who owns it.",
    "Instrument a runtime monitor for report generation and data freshness (SLA-style).",
  ];
  if (has(/spreadsheet|manual/)) immediateActions.unshift("Automate data pulls and standardize the reporting pipeline to remove spreadsheet joins.");
  if (has(/late|slow/)) immediateActions.unshift("Set a reporting SLA (e.g., <5 minutes freshness; <5 seconds generation) and measure it.");

  const assumptions: string[] = [
    "Managers need a repeatable, auditable report for weekly cadence.",
    "Inputs contain partial context; recommendations focus on near-term controllable levers.",
  ];

  return { domain, constraints, metrics, painPoints, immediateActions, assumptions };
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
    ? [
        `**Top categories for ${s.categoricalTop.name}**`,
        ...s.categoricalTop.values.map((v) => `- ${v.value}: ${v.count}`),
      ]
    : [];

  const ts = s.timeSeries?.points?.length
    ? (() => {
        const pts = s.timeSeries.points;
        const first = pts[0]!;
        const last = pts[pts.length - 1]!;
        const delta = last.y - first.y;
        const pct = Math.abs(first.y) > 1e-9 ? (delta / first.y) * 100 : null;
        const deltaLine = pct == null
          ? `- ${s.timeSeries.valueColumn} changed by ${delta.toFixed(4)} between ${first.x} and ${last.x}.`
          : `- ${s.timeSeries.valueColumn} changed by ${pct.toFixed(2)}% between ${first.x} and ${last.x}.`;
        return [
          `**Trend signal (${s.timeSeries.valueColumn} by ${s.timeSeries.dateColumn})**`,
          deltaLine,
        ];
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
    ? s.anomalies.slice(0, 12).map((a) => `- Row ${a.rowIndex}: **${a.column}** = ${a.value.toFixed(4)} (z=${a.z.toFixed(2)})`)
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

  const notesBlock = notes ? ["", "### Notes Applied", ...notes.split("\n").filter(Boolean).map((l) => `- ${l}`)] : [];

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

  const segmentHint =
    s.categoricalTop?.name ?? s.columns?.find((c) => c.type === "categorical" || c.type === "string")?.name ?? null;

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

  return [
    "## Proposed Action Plan",
    "",
    "### Option A — Stabilize & Contain",
    ...optionA,
    "",
    "### Option B — Optimize & Grow",
    ...optionB,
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

function generateStep1(input: string) {
  const a = analyze(input);
  const facts = extractFacts(input);
  const csvHint = facts.csv
    ? `Detected tabular data with **${facts.csv.rowCount} rows** and **${facts.csv.headers.length} columns**.`
    : null;
  const numericSummary = facts.csv?.numeric?.length
    ? facts.csv.numeric.map(
        (s) =>
          `- ${s.name}: avg ${s.avg.toFixed(2)} (min ${s.min.toFixed(2)}, max ${s.max.toFixed(2)})`,
      )
    : [];
  return [
    "## Situation Brief",
    "",
    `**Business Domain:** ${a.domain}`,
    "",
    "**Signals From Your Input**",
    ...(csvHint ? [`- ${csvHint}`] : []),
    ...(facts.numericLines.length
      ? facts.numericLines.map((l) => `- ${l}`)
      : ["- No numeric signals detected; using your narrative text as the primary source."]),
    ...(numericSummary.length ? ["", "**Quick Numeric Summary (Sampled)**", ...numericSummary] : []),
    "",
    "**Observed Pain Points**",
    ...a.painPoints.map((p) => `- ${p}`),
    "",
    "**Constraints / Real-World Friction**",
    ...a.constraints.map((c) => `- ${c}`),
    "",
    "**What To Track Immediately (Next 7 Days)**",
    ...a.metrics.map((m) => `- ${m}`),
    "",
    "**Practical Next Actions (Start Today)**",
    ...a.immediateActions.map((x) => `- ${x}`),
    "",
    "**Assumptions**",
    ...a.assumptions.map((x) => `- ${x}`),
  ].join("\n");
}

function generateStep2(input: string) {
  const a = analyze(input);
  const facts = extractFacts(input);
  const anchors = facts.numericLines.slice(0, 2);
  const efficiency = [
    "Reduce report cycle time from days → hours, then hours → minutes.",
    "Standardize KPI definitions and add validation checks (missing values, anomalies).",
    "Automate recurring pulls (scheduled) and remove manual spreadsheet joins.",
    "Create an exec-ready template: 1-page summary + 3 driver charts + actions.",
    "Add guardrails: data freshness SLA, ownership, and “last updated” timestamps.",
  ];

  const growth = [
    "Use reporting to surface revenue levers (pricing, conversion, retention) with owners.",
    "Segment the business (by cohort, channel, region) to find high-ROI pockets.",
    "Run 2–3 controlled experiments per month and track lift with clear baselines.",
    "Add leading indicators to predict results 2–4 weeks earlier (pipeline, activation).",
    "Turn insights into a weekly operating rhythm: decisions logged, follow-ups tracked.",
  ];

  const diffs = [
    "Efficiency prioritizes speed, accuracy, and trust in numbers; Growth prioritizes decision leverage.",
    "Efficiency delivers quick wins by eliminating waste; Growth pays off when teams can act on insights.",
    "Efficiency needs strong data hygiene; Growth needs strong experimentation and ownership discipline.",
    `Efficiency improves ${a.metrics[0]}; Growth improves outcomes downstream of ${a.metrics[0]}.`,
    ...(anchors.length
      ? [
          `Decision anchor from your file: ${anchors[0]}`,
          ...(anchors[1] ? [`Second anchor: ${anchors[1]}`] : []),
        ]
      : []),
  ];

  return [
    "## Strategy Comparison",
    "",
    "### Strategy A (Efficiency)",
    ...efficiency.map((x) => `- ${x}`),
    "",
    "### Strategy B (Growth)",
    ...growth.map((x) => `- ${x}`),
    "",
    "### Key Differences",
    ...diffs.map((x) => `- ${x}`),
  ].join("\n");
}

function generateStep3(input: string) {
  const a = analyze(input);
  const facts = extractFacts(input);
  const today = new Date().toISOString().slice(0, 10);
  const kpiLine = a.metrics[0] ?? "Cycle time, cost per unit, error rate, customer satisfaction";
  const snapshot = facts.csv?.numeric?.length
    ? facts.csv.numeric
        .slice(0, 6)
        .map((s) => `- ${s.name}: avg ${s.avg.toFixed(2)} (min ${s.min.toFixed(2)}, max ${s.max.toFixed(2)})`)
    : facts.numericLines.slice(0, 6).map((l) => `- ${l}`);

  return [
    `## Executive Report (${today})`,
    "",
    "### 0) Data Snapshot (From Your Upload)",
    ...(snapshot.length ? snapshot : ["- No snapshot available (provide numbers or a CSV for stronger grounding)."]),
    "",
    "### 1) Executive Summary",
    `- **Domain:** ${a.domain}`,
    `- **Objective:** deliver a manager-ready report grounded in your uploaded data and constraints.`,
    `- **Outcome:** a weekly narrative + validated KPIs generated on-demand in **< 5s**.`,
    "",
    "### 2) Key Findings (Evidence-Based)",
    ...(buildProfessionalFindings(facts).length
      ? buildProfessionalFindings(facts).map((x) => `- ${x}`)
      : ["- Findings are currently narrative-led; add numeric KPIs or a CSV for stronger evidence."]),
    "",
    "### 3) What’s Happening (Situation Brief)",
    "**Key pain points**",
    ...a.painPoints.map((p) => `- ${p}`),
    "",
    "**Constraints**",
    ...a.constraints.map((c) => `- ${c}`),
    "",
    "### 4) Recommended Approach",
    "**Recommendation: Start with Efficiency for 2 weeks, then layer Growth.**",
    "- Why: teams act faster when they trust the numbers and can get them quickly.",
    "- Success criteria: report generation and freshness are measured and visible (runtime monitor).",
    "",
    "### 5) 14-Day Action Plan (Manager-Executable)",
    "**Days 1–3: Stabilize definitions and ownership**",
    "- Lock 5–8 executive KPIs (single source of truth) and assign an owner per KPI.",
    "- Add a “definition appendix” (formula, source tables, refresh cadence).",
    "",
    "**Days 4–7: Reduce cycle time**",
    "- Automate the data extraction and remove manual joins.",
    "- Add validation: missing values, duplicates, and anomaly thresholds (simple rules first).",
    "",
    "**Days 8–14: Decision cadence**",
    "- Weekly review format: what moved, why, what we do next, who owns it, by when.",
    "- Log decisions + follow-ups; re-check outcomes in the next meeting.",
    "",
    "### 6) Metrics & Monitoring",
    `- **Primary KPIs:** ${kpiLine}`,
    "- **Operational SLAs:** data freshness target + report generation time (<5s).",
    "- **Quality checks:** anomaly flags + reconciliation against finance totals (where applicable).",
    "",
    "### 7) Risks & Mitigations",
    "- Risk: teams debate numbers every week → Mitigation: freeze definitions for 30 days; changes require owner approval.",
    "- Risk: automation ships wrong data → Mitigation: add validation gates and a fallback export.",
    "- Risk: insights don’t convert to action → Mitigation: every insight must have an owner + deadline.",
    "",
    "### 8) Next Decisions Needed (This Week)",
    "- Confirm executive KPI list and owners.",
    "- Approve freshness SLA and generation-time target.",
    "- Decide initial segmentation (e.g., channel, cohort, region) for Growth work.",
  ].join("\n");
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as null | {
    step?: number;
    input?: string;
    directives?: string;
  };

  const step = typeof body?.step === "number" ? body.step : 0;
  const input = safeTrim(body?.input);
  const directives = normalizeDirectives(body?.directives);

  if (![1, 2, 3].includes(step) || input.length === 0) {
    return new Response("Invalid request.", { status: 400 });
  }

  const normalized = normalizeInput(input);
  const dataset = parseDatasetSummary(normalized);

  const text = dataset
    ? step === 1
      ? trendsFromSummary(dataset, directives)
      : step === 2
        ? anomaliesFromSummary(dataset, directives)
        : actionsFromSummary(dataset, directives)
    : (() => {
        const combinedForModel = directives
          ? `${normalized}\n\nUser Requests / Adjustments:\n${directives}`
          : normalized;
        return step === 1
          ? `${generateStep1(combinedForModel)}${directives ? `\n\n**User Requests Applied**\n${directives}` : ""}`
          : step === 2
            ? `${generateStep2(combinedForModel)}${directives ? `\n\n**User Requests Applied**\n${directives}` : ""}`
            : `${generateStep3(combinedForModel)}${directives ? `\n\n### 9) User Requests Applied\n${directives.split("\n").map((l) => `- ${l.replace(/^-\\s*/, "").trim()}`).join("\n")}` : ""}`;
      })();

  const encoder = new TextEncoder();
  const minTotalMs = 60;
  const maxTotalMs = 600;
  const baseChunkSize = step === 3 ? 650 : 520;
  const chunks = splitIntoChunks(text, baseChunkSize);
  const targetMs = Math.min(maxTotalMs, Math.max(minTotalMs, 80 + chunks.length * 2));
  const perChunkDelayMs =
    chunks.length <= 1 ? 0 : Math.max(0, Math.floor(targetMs / Math.max(1, chunks.length)));

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (let i = 0; i < chunks.length; i++) {
        controller.enqueue(encoder.encode(chunks[i]));
        if (perChunkDelayMs > 0) await new Promise((r) => setTimeout(r, perChunkDelayMs));
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
