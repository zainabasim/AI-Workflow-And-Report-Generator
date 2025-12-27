from __future__ import annotations

import json
import os
import re
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
import plotly.express as px
import plotly.io as pio


def new_dataset_id() -> str:
    return uuid.uuid4().hex


def _normalize_columns(cols: List[str]) -> List[str]:
    out: List[str] = []
    seen: Dict[str, int] = {}
    for c in cols:
        base = re.sub(r"\s+", " ", str(c)).strip()
        base = re.sub(r"[^\w\s\-\(\)\[\]\.]", "", base)
        base = base if base else "column"
        n = seen.get(base, 0)
        seen[base] = n + 1
        out.append(base if n == 0 else f"{base}_{n+1}")
    return out


def load_dataframe(file_name: str, content: bytes) -> pd.DataFrame:
    lower = file_name.lower()
    if lower.endswith(".csv"):
        df = pd.read_csv(pd.io.common.BytesIO(content))
    elif lower.endswith(".xlsx") or lower.endswith(".xlsm"):
        df = pd.read_excel(pd.io.common.BytesIO(content), engine="openpyxl")
    else:
        raise ValueError("Only .csv, .xlsx, .xlsm are supported.")

    df.columns = _normalize_columns([str(c) for c in df.columns])
    return df


def clean_dataframe(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()

    for col in out.columns:
        if out[col].dtype == "object":
            out[col] = out[col].astype("string").str.strip()

    for col in out.columns:
        if out[col].dtype == "object" or str(out[col].dtype).startswith("string"):
            out[col] = out[col].replace({"": pd.NA, "NA": pd.NA, "N/A": pd.NA, "null": pd.NA})

    for col in out.columns:
        if out[col].dtype == "object" or str(out[col].dtype).startswith("string"):
            if out[col].dropna().shape[0] == 0:
                continue
            parsed = pd.to_datetime(out[col], errors="coerce", utc=True, infer_datetime_format=True)
            if parsed.notna().mean() >= 0.8 and parsed.nunique(dropna=True) >= 3:
                out[col] = parsed

    for col in out.columns:
        if pd.api.types.is_numeric_dtype(out[col]):
            continue
        if pd.api.types.is_datetime64_any_dtype(out[col]):
            continue
        if out[col].dtype == "object" or str(out[col].dtype).startswith("string"):
            sample = out[col].dropna().astype(str).head(200)
            if sample.empty:
                continue
            maybe_num = sample.str.replace(r"[\$,]", "", regex=True).str.replace("%", "", regex=False)
            parsed = pd.to_numeric(maybe_num, errors="coerce")
            if parsed.notna().mean() >= 0.85:
                out[col] = pd.to_numeric(
                    out[col].astype(str)
                    .str.replace(r"[\$,]", "", regex=True)
                    .str.replace("%", "", regex=False),
                    errors="coerce",
                )

    out = out.replace([np.inf, -np.inf], np.nan)
    return out


def _dtype_label(s: pd.Series) -> str:
    if pd.api.types.is_datetime64_any_dtype(s):
        return "datetime"
    if pd.api.types.is_bool_dtype(s):
        return "bool"
    if pd.api.types.is_numeric_dtype(s):
        return "number"
    return "text"


@dataclass
class DataProfile:
    row_count: int
    col_count: int
    columns: List[Dict[str, Any]]
    datetime_columns: List[str]
    numeric_columns: List[str]
    categorical_columns: List[str]

    def to_dict(self) -> Dict[str, Any]:
        return {
            "row_count": self.row_count,
            "col_count": self.col_count,
            "columns": self.columns,
            "datetime_columns": self.datetime_columns,
            "numeric_columns": self.numeric_columns,
            "categorical_columns": self.categorical_columns,
        }


def profile_dataframe(df: pd.DataFrame) -> DataProfile:
    cols: List[Dict[str, Any]] = []
    datetime_cols: List[str] = []
    numeric_cols: List[str] = []
    categorical_cols: List[str] = []

    for c in df.columns:
        s = df[c]
        dtype = _dtype_label(s)
        missing = float(s.isna().mean()) if len(s) else 0.0
        unique = int(s.nunique(dropna=True))
        top_values: List[Dict[str, Any]] = []
        if dtype in {"text", "bool"}:
            vc = s.dropna().astype(str).value_counts().head(3)
            for k, v in vc.items():
                top_values.append({"value": str(k), "count": int(v)})
        if dtype == "number":
            numeric_cols.append(c)
        elif dtype == "datetime":
            datetime_cols.append(c)
        else:
            if unique > 1 and unique <= max(50, int(len(s) * 0.2)):
                categorical_cols.append(c)

        cols.append(
            {
                "name": c,
                "type": dtype,
                "missing_pct": round(missing * 100, 2),
                "unique": unique,
                "top_values": top_values,
            }
        )

    return DataProfile(
        row_count=int(df.shape[0]),
        col_count=int(df.shape[1]),
        columns=cols,
        datetime_columns=datetime_cols,
        numeric_columns=numeric_cols,
        categorical_columns=categorical_cols,
    )


def build_chart_data(df: pd.DataFrame, profile: DataProfile) -> Dict[str, Any]:
    charts: Dict[str, Any] = {"time_series": [], "category_bars": []}

    dt = profile.datetime_columns[0] if profile.datetime_columns else None
    if dt and profile.numeric_columns:
        dt_series = pd.to_datetime(df[dt], errors="coerce", utc=True)
        frame = df.copy()
        frame[dt] = dt_series
        frame = frame.dropna(subset=[dt])
        if not frame.empty:
            frame["_period"] = frame[dt].dt.to_period("W").dt.start_time
            num = profile.numeric_columns[:3]
            agg = frame.groupby("_period")[num].mean(numeric_only=True).reset_index()
            agg = agg.sort_values("_period").tail(80)
            charts["time_series"].append(
                {
                    "x": [d.isoformat() for d in agg["_period"].tolist()],
                    "series": {c: [float(x) if pd.notna(x) else None for x in agg[c].tolist()] for c in num},
                    "title": f"Weekly Trend (avg): {', '.join(num)}",
                }
            )

    for c in profile.categorical_columns[:2]:
        vc = df[c].dropna().astype(str).value_counts().head(12)
        if vc.empty:
            continue
        charts["category_bars"].append(
            {
                "labels": vc.index.tolist(),
                "values": [int(v) for v in vc.values.tolist()],
                "title": f"Top Categories: {c}",
            }
        )

    return charts


def _markdown_table(rows: List[Dict[str, Any]], columns: List[str]) -> str:
    header = "| " + " | ".join(columns) + " |"
    sep = "| " + " | ".join(["---"] * len(columns)) + " |"
    lines = [header, sep]
    for r in rows:
        lines.append("| " + " | ".join(str(r.get(c, "")).replace("\n", " ") for c in columns) + " |")
    return "\n".join(lines)


def summarize_trends(df: pd.DataFrame, profile: DataProfile) -> Tuple[str, Dict[str, Any]]:
    sections: List[str] = []

    sections.append("# Summarize Trends")
    sections.append("")
    sections.append("## Dataset Overview")
    sections.append(f"- **Rows:** {profile.row_count:,}")
    sections.append(f"- **Columns:** {profile.col_count:,}")

    missing_cols = sorted(profile.columns, key=lambda c: c["missing_pct"], reverse=True)[:5]
    if missing_cols and missing_cols[0]["missing_pct"] > 0:
        sections.append("")
        sections.append("## Data Quality Signals")
        for c in missing_cols:
            if c["missing_pct"] <= 0:
                continue
            sections.append(f"- **{c['name']}** missing: {c['missing_pct']}%")

    if profile.numeric_columns:
        sections.append("")
        sections.append("## Numeric Summary (Key Columns)")
        key_nums = profile.numeric_columns[:6]
        rows: List[Dict[str, Any]] = []
        for c in key_nums:
            s = df[c]
            rows.append(
                {
                    "Column": c,
                    "Mean": round(float(s.mean(skipna=True)), 4) if s.notna().any() else "",
                    "Min": round(float(s.min(skipna=True)), 4) if s.notna().any() else "",
                    "Max": round(float(s.max(skipna=True)), 4) if s.notna().any() else "",
                }
            )
        sections.append(_markdown_table(rows, ["Column", "Mean", "Min", "Max"]))

    if profile.categorical_columns:
        sections.append("")
        sections.append("## Category Concentration")
        for c in profile.categorical_columns[:3]:
            vc = df[c].dropna().astype(str).value_counts().head(3)
            if vc.empty:
                continue
            top = ", ".join([f"{k} ({int(v)})" for k, v in vc.items()])
            sections.append(f"- **{c}:** {top}")

    dt = profile.datetime_columns[0] if profile.datetime_columns else None
    if dt and profile.numeric_columns:
        frame = df.copy()
        frame[dt] = pd.to_datetime(frame[dt], errors="coerce", utc=True)
        frame = frame.dropna(subset=[dt])
        if not frame.empty:
            frame["_period"] = frame[dt].dt.to_period("W").dt.start_time
            num = profile.numeric_columns[:1]
            agg = frame.groupby("_period")[num].mean(numeric_only=True).reset_index()
            agg = agg.sort_values("_period")
            if len(agg) >= 3:
                last = agg[num[0]].tail(3).tolist()
                if all(pd.notna(x) for x in last):
                    delta = float(last[-1] - last[0])
                    sections.append("")
                    sections.append("## Trend Signal (Latest vs 2 Weeks Ago)")
                    sections.append(f"- **{num[0]} change:** {round(delta, 4)}")

    llm_payload = build_llm_payload(df, profile)
    return "\n".join(sections).strip() + "\n", llm_payload


def identify_anomalies(df: pd.DataFrame, profile: DataProfile) -> Tuple[str, Dict[str, Any]]:
    sections: List[str] = []
    sections.append("# Identify Anomalies")
    sections.append("")

    if not profile.numeric_columns:
        sections.append("## Result")
        sections.append("- This dataset contains no numeric columns, so numeric outlier detection is not applicable.")
        return "\n".join(sections).strip() + "\n", build_llm_payload(df, profile)

    numeric = profile.numeric_columns[:10]
    frame = df[numeric].copy()
    frame = frame.replace([np.inf, -np.inf], np.nan)
    means = frame.mean(skipna=True)
    stds = frame.std(skipna=True).replace(0, np.nan)
    z = (frame - means) / stds
    max_z = z.abs().max(axis=1, skipna=True)

    if max_z.dropna().empty:
        sections.append("## Result")
        sections.append("- No anomalies could be computed (insufficient numeric variance).")
        return "\n".join(sections).strip() + "\n", build_llm_payload(df, profile)

    top_idx = max_z.sort_values(ascending=False).head(12).index.tolist()
    rows: List[Dict[str, Any]] = []
    for i in top_idx:
        row = {"Row": int(i), "Max Z": round(float(max_z.loc[i]), 3)}
        for c in numeric[:4]:
            v = df.loc[i, c]
            row[c] = "" if pd.isna(v) else round(float(v), 4) if pd.api.types.is_number(v) else str(v)
        rows.append(row)

    sections.append("## Most Unusual Rows (Z-Score)")
    sections.append(_markdown_table(rows, ["Row", "Max Z"] + numeric[:4]))

    sections.append("")
    sections.append("## What This Means")
    sections.append("- Rows above are statistically unusual in at least one numeric metric.")
    sections.append("- Validate whether they represent real events, data-entry issues, or pipeline defects.")

    return "\n".join(sections).strip() + "\n", build_llm_payload(df, profile)


def suggest_business_actions(df: pd.DataFrame, profile: DataProfile) -> Tuple[str, Dict[str, Any]]:
    sections: List[str] = []
    sections.append("# Suggest Business Actions")
    sections.append("")

    actions: List[str] = []

    missing_high = [c for c in profile.columns if c["missing_pct"] >= 10]
    if missing_high:
        top = ", ".join([c["name"] for c in missing_high[:6]])
        actions.append(
            f"Fix data completeness for **{top}** (>=10% missing): define ownership, add validation, and block bad loads."
        )

    if profile.numeric_columns:
        numeric = profile.numeric_columns[:8]
        frame = df[numeric].replace([np.inf, -np.inf], np.nan)
        variances = frame.var(skipna=True).sort_values(ascending=False)
        top_var = variances.head(2).index.tolist()
        if top_var:
            actions.append(
                f"Prioritize driver analysis on **{top_var[0]}** (highest variance): segment by top categories and recent periods."
            )
        actions.append(
            "Create an executive KPI set (5–8 metrics) with frozen definitions and a single source of truth."
        )

    dt = profile.datetime_columns[0] if profile.datetime_columns else None
    if dt and profile.numeric_columns:
        actions.append(
            "Add a weekly trend review: latest period vs baseline, with a written narrative and owner per variance."
        )
        actions.append(
            "Implement anomaly alerts on key metrics (z-score or IQR) and route to the metric owner."
        )

    if profile.categorical_columns:
        actions.append(
            "Standardize category values (trim, casing, mapping) to prevent fragmented reporting slices."
        )

    if not actions:
        sections.append("## Result")
        sections.append("- No actions can be generated until a valid dataset is uploaded.")
        return "\n".join(sections).strip() + "\n", build_llm_payload(df, profile)

    sections.append("## Recommended Actions (Manager-Executable)")
    for i, a in enumerate(actions[:8], start=1):
        sections.append(f"{i}. {a}")

    sections.append("")
    sections.append("## Owners & Cadence (Suggested)")
    sections.append("- **Metric Owner:** accountable for definition, refresh, and data quality")
    sections.append("- **Ops Owner:** accountable for pipeline stability and runtime (<5s)")
    sections.append("- **Weekly Review:** what moved, why, decision, owner, due date")

    return "\n".join(sections).strip() + "\n", build_llm_payload(df, profile)


def build_llm_payload(df: pd.DataFrame, profile: DataProfile) -> Dict[str, Any]:
    payload: Dict[str, Any] = {"profile": profile.to_dict(), "numeric": {}, "categorical": {}}

    for c in profile.numeric_columns[:10]:
        s = df[c].replace([np.inf, -np.inf], np.nan)
        if s.dropna().empty:
            continue
        payload["numeric"][c] = {
            "count": int(s.notna().sum()),
            "mean": float(s.mean(skipna=True)),
            "min": float(s.min(skipna=True)),
            "max": float(s.max(skipna=True)),
        }

    for c in profile.categorical_columns[:8]:
        vc = df[c].dropna().astype(str).value_counts().head(10)
        if vc.empty:
            continue
        payload["categorical"][c] = [{"value": str(k), "count": int(v)} for k, v in vc.items()]

    dt = profile.datetime_columns[0] if profile.datetime_columns else None
    if dt:
        s = pd.to_datetime(df[dt], errors="coerce", utc=True)
        if s.notna().any():
            payload["datetime"] = {
                "column": dt,
                "min": s.min().isoformat(),
                "max": s.max().isoformat(),
            }

    return payload


def plotly_from_chart_data(chart_data: Dict[str, Any]) -> List[Dict[str, Any]]:
    figs: List[Dict[str, Any]] = []

    for ts in chart_data.get("time_series", []):
        x = ts.get("x", [])
        series = ts.get("series", {})
        if not x or not series:
            continue
        long_rows: List[Dict[str, Any]] = []
        for name, ys in series.items():
            for i, y in enumerate(ys):
                long_rows.append({"date": x[i], "metric": name, "value": y})
        fig = px.line(long_rows, x="date", y="value", color="metric", title=ts.get("title", "Trend"))
        figs.append(json.loads(pio.to_json(fig, validate=False)))

    for bar in chart_data.get("category_bars", []):
        labels = bar.get("labels", [])
        values = bar.get("values", [])
        if not labels or not values:
            continue
        fig = px.bar(x=labels, y=values, title=bar.get("title", "Categories"))
        figs.append(json.loads(pio.to_json(fig, validate=False)))

    return figs


async def maybe_llm_markdown(question: str, llm_payload: Dict[str, Any]) -> Optional[str]:
    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    if not api_key:
        return None

    base_url = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")

    import httpx

    system = (
        "You are a senior data analyst. Answer using only the provided dataset summary. "
        "If the summary is insufficient, ask for the exact column needed. "
        "Keep the response professional and concise. Use markdown."
    )

    user = (
        "Dataset summary (JSON):\n"
        f"{json.dumps(llm_payload, ensure_ascii=False)}\n\n"
        f"Question:\n{question.strip()}"
    )

    async with httpx.AsyncClient(timeout=4.2) as client:
        res = await client.post(
            f"{base_url}/chat/completions",
            headers={"Authorization": f"Bearer {api_key}"},
            json={
                "model": model,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
                "temperature": 0.2,
            },
        )
        res.raise_for_status()
        data = res.json()
        return (
            data.get("choices", [{}])[0]
            .get("message", {})
            .get("content", "")
            .strip()
        ) or None
