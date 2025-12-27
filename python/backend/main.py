from __future__ import annotations

import time
from typing import Literal, Optional

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .analysis import (
    build_chart_data,
    identify_anomalies,
    load_dataframe,
    new_dataset_id,
    plotly_from_chart_data,
    profile_dataframe,
    suggest_business_actions,
    summarize_trends,
    clean_dataframe,
    maybe_llm_markdown,
)
from .cache import DatasetCache, DatasetState


app = FastAPI(title="AI Workflow Backend", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

cache = DatasetCache()


class UploadResponse(BaseModel):
    dataset_id: str
    profile: dict
    chart_data: dict
    runtime_s: float


class ReportResponse(BaseModel):
    kind: Literal["summary", "anomalies", "actions"]
    markdown: str
    runtime_s: float
    llm_payload: dict
    charts: list
    comparison: str
    limitations: str


class ChatRequest(BaseModel):
    question: str


class ChatResponse(BaseModel):
    answer_markdown: str
    runtime_s: float


@app.post("/datasets", response_model=UploadResponse)
async def upload_dataset(file: UploadFile = File(...)):
    started = time.perf_counter()

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty upload.")

    try:
        raw_df = load_dataframe(file.filename or "upload.csv", content)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

    df = clean_dataframe(raw_df)
    profile = profile_dataframe(df)
    chart_data = build_chart_data(df, profile)

    dataset_id = new_dataset_id()
    cache.put(
        DatasetState(
            dataset_id=dataset_id,
            created_at=time.time(),
            df=df,
            profile=profile.to_dict(),
            chart_data=chart_data,
        )
    )

    runtime_s = time.perf_counter() - started
    return UploadResponse(
        dataset_id=dataset_id,
        profile=profile.to_dict(),
        chart_data=chart_data,
        runtime_s=round(runtime_s, 3),
    )


def _comparison_block() -> str:
    return "\n".join(
        [
            "## How These Outputs Differ",
            "- **Summarize Trends**: business overview (levels, distributions, trend signals).",
            "- **Identify Anomalies**: rows/periods that deviate statistically and need investigation.",
            "- **Suggest Business Actions**: manager-executable next steps derived from the dataset signals.",
        ]
    )


def _limitations_block() -> str:
    return "\n".join(
        [
            "## Limitations",
            "- Results depend on the uploaded data quality and available columns.",
            "- Anomaly detection uses simple statistical methods (z-score/IQR-style logic) and may flag legitimate events.",
            "- For strict grounding, this tool does not invent missing metrics or values.",
        ]
    )


@app.get("/datasets/{dataset_id}/report/{kind}", response_model=ReportResponse)
async def get_report(dataset_id: str, kind: Literal["summary", "anomalies", "actions"]):
    started = time.perf_counter()
    state = cache.get(dataset_id)
    if not state:
        raise HTTPException(status_code=404, detail="Dataset not found or expired.")

    df = state.df
    profile = profile_dataframe(df)

    if kind == "summary":
        markdown, llm_payload = summarize_trends(df, profile)
    elif kind == "anomalies":
        markdown, llm_payload = identify_anomalies(df, profile)
    else:
        markdown, llm_payload = suggest_business_actions(df, profile)

    charts = plotly_from_chart_data(state.chart_data)

    runtime_s = time.perf_counter() - started
    return ReportResponse(
        kind=kind,
        markdown=markdown,
        runtime_s=round(runtime_s, 3),
        llm_payload=llm_payload,
        charts=charts,
        comparison=_comparison_block(),
        limitations=_limitations_block(),
    )


@app.post("/datasets/{dataset_id}/chat", response_model=ChatResponse)
async def chat(dataset_id: str, req: ChatRequest):
    started = time.perf_counter()
    state = cache.get(dataset_id)
    if not state:
        raise HTTPException(status_code=404, detail="Dataset not found or expired.")

    q = (req.question or "").strip()
    if not q:
        raise HTTPException(status_code=400, detail="Question is required.")

    llm_payload = state.profile | {"chart_data": state.chart_data}
    llm_answer = await maybe_llm_markdown(q, llm_payload)
    if llm_answer:
        runtime_s = time.perf_counter() - started
        return ChatResponse(answer_markdown=llm_answer, runtime_s=round(runtime_s, 3))

    df = state.df
    lower = q.lower()
    cols = df.columns.tolist()
    if "column" in lower or "fields" in lower:
        answer = "\n".join(["## Columns"] + [f"- {c}" for c in cols])
    elif "row" in lower and ("count" in lower or "how many" in lower):
        answer = f"## Row Count\n- {int(df.shape[0]):,}"
    elif "missing" in lower:
        miss = df.isna().mean().sort_values(ascending=False).head(12)
        lines = ["## Missingness (Top Columns)"]
        for c, p in miss.items():
            if float(p) <= 0:
                continue
            lines.append(f"- **{c}**: {round(float(p) * 100, 2)}%")
        answer = "\n".join(lines) if len(lines) > 1 else "## Missingness\n- No missing values detected."
    else:
        answer = "\n".join(
            [
                "## Executive Analyst",
                "- I can answer questions grounded in your dataset.",
                "- Try: “list columns”, “row count”, “missing values”, “average of <column>”.",
                "- For deeper answers, set `OPENAI_API_KEY` for LLM-backed chat.",
            ]
        )

    runtime_s = time.perf_counter() - started
    return ChatResponse(answer_markdown=answer, runtime_s=round(runtime_s, 3))
