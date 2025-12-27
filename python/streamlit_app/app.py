from __future__ import annotations

import json
import os
import time
from typing import Any, Dict, Optional

import httpx
import plotly.io as pio
import streamlit as st


BACKEND_URL = os.getenv("BACKEND_URL", "http://localhost:8000").rstrip("/")


def set_theme() -> None:
    st.set_page_config(
        page_title="AI Workflow & Report Generator",
        page_icon="📊",
        layout="wide",
        initial_sidebar_state="expanded",
    )

    css = """
    <style>
      @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');

      html, body, [class*="css"]  {
        font-family: Inter, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif;
      }

      .stApp {
        background: radial-gradient(1200px circle at 15% 0%, rgba(16,185,129,0.18), transparent 55%),
                    radial-gradient(900px circle at 95% 10%, rgba(2,132,199,0.14), transparent 60%),
                    linear-gradient(180deg, #05070f 0%, #060812 100%);
      }

      .midnight-card {
        background: rgba(255,255,255,0.035);
        border: 1px solid rgba(148,163,184,0.16);
        border-radius: 18px;
        padding: 18px 18px;
        box-shadow: 0 18px 38px -26px rgba(0,0,0,0.65);
      }

      .badge {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 8px 12px;
        border-radius: 999px;
        border: 1px solid rgba(148,163,184,0.18);
        background: rgba(2,6,23,0.35);
        color: rgba(226,232,240,0.9);
        font-size: 12px;
        font-weight: 600;
      }

      .badge-ok {
        border-color: rgba(16,185,129,0.35);
        box-shadow: 0 0 0 1px rgba(16,185,129,0.10) inset;
      }

      .badge-warn {
        border-color: rgba(244,63,94,0.38);
        box-shadow: 0 0 0 1px rgba(244,63,94,0.10) inset;
      }

      .stepper {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 10px;
        align-items: center;
      }

      .step {
        border-radius: 16px;
        border: 1px solid rgba(148,163,184,0.16);
        background: rgba(255,255,255,0.03);
        padding: 12px 12px;
      }

      .step-title {
        font-weight: 700;
        font-size: 13px;
        color: rgba(226,232,240,0.92);
        margin: 0;
      }

      .step-sub {
        font-weight: 600;
        font-size: 12px;
        margin-top: 6px;
        color: rgba(148,163,184,0.95);
      }

      .step-done {
        border-color: rgba(16,185,129,0.35);
        background: rgba(16,185,129,0.08);
      }

      .step-active {
        border-color: rgba(16,185,129,0.35);
        background: rgba(16,185,129,0.06);
        box-shadow: 0 0 0 1px rgba(16,185,129,0.10) inset;
      }

      .muted {
        color: rgba(148,163,184,0.95);
      }

      .hero-title {
        font-size: 34px;
        font-weight: 800;
        letter-spacing: -0.02em;
        color: rgba(226,232,240,0.98);
        margin-bottom: 4px;
      }

      .hero-sub {
        font-size: 14px;
        font-weight: 600;
        color: rgba(148,163,184,0.95);
        margin-top: 0;
      }
    </style>
    """
    st.markdown(css, unsafe_allow_html=True)


def ensure_state() -> None:
    st.session_state.setdefault("dataset_id", None)
    st.session_state.setdefault("profile", None)
    st.session_state.setdefault("chart_data", None)
    st.session_state.setdefault("reports", {})
    st.session_state.setdefault("chat", [])


def runtime_badge(seconds: float) -> str:
    cls = "badge badge-ok" if seconds <= 5.0 else "badge badge-warn"
    label = f"Calculated in {seconds:.2f}s"
    return f'<span class="{cls}">{label}</span>'


def stepper_html(active_step: int, done: Dict[str, bool]) -> str:
    steps = [
        ("Summarize Trends", "Executive overview of patterns", "summary"),
        ("Identify Anomalies", "Outliers and unusual behavior", "anomalies"),
        ("Suggest Business Actions", "Manager-ready next steps", "actions"),
    ]
    blocks = []
    for idx, (title, sub, key) in enumerate(steps, start=1):
        cls = "step"
        if done.get(key):
            cls += " step-done"
        elif idx == active_step:
            cls += " step-active"
        blocks.append(
            f'''
            <div class="{cls}">
              <div class="step-title">{idx}. {title}</div>
              <div class="step-sub">{sub}</div>
            </div>
            '''
        )
    return '<div class="stepper">' + "".join(blocks) + "</div>"


def api_client() -> httpx.Client:
    return httpx.Client(timeout=5.0)


def upload_to_backend(file_name: str, content: bytes) -> Dict[str, Any]:
    with api_client() as client:
        res = client.post(
            f"{BACKEND_URL}/datasets",
            files={"file": (file_name, content, "application/octet-stream")},
        )
        res.raise_for_status()
        return res.json()


def fetch_report(dataset_id: str, kind: str) -> Dict[str, Any]:
    with api_client() as client:
        res = client.get(f"{BACKEND_URL}/datasets/{dataset_id}/report/{kind}")
        res.raise_for_status()
        return res.json()


def ask_chat(dataset_id: str, question: str) -> Dict[str, Any]:
    with api_client() as client:
        res = client.post(f"{BACKEND_URL}/datasets/{dataset_id}/chat", json={"question": question})
        res.raise_for_status()
        return res.json()


def render_charts(charts: list) -> None:
    if not charts:
        return
    st.markdown("## Visuals")
    for fig_json in charts[:4]:
        fig = pio.from_json(json.dumps(fig_json))
        st.plotly_chart(fig, use_container_width=True)


set_theme()
ensure_state()

st.markdown('<div class="hero-title">AI Workflow & Report Generator</div>', unsafe_allow_html=True)
st.markdown(
    '<div class="hero-sub">Designed for <b>Managers</b>, <b>Analysts</b>, and <b>SMEs</b> to reduce CSV/Excel analysis from hours to seconds.</div>',
    unsafe_allow_html=True,
)

left, right = st.columns([0.72, 0.28], gap="large")

with right:
    st.markdown('<div class="midnight-card">', unsafe_allow_html=True)
    st.markdown("### Upload")
    st.markdown(
        '<div class="muted">No demo text. Outputs are derived only from your uploaded sheet.</div>',
        unsafe_allow_html=True,
    )
    up = st.file_uploader("Upload Excel/CSV", type=["csv", "xlsx", "xlsm"], label_visibility="collapsed")

    if up is not None:
        started = time.perf_counter()
        try:
            resp = upload_to_backend(up.name, up.getvalue())
            st.session_state["dataset_id"] = resp["dataset_id"]
            st.session_state["profile"] = resp["profile"]
            st.session_state["chart_data"] = resp["chart_data"]
            st.session_state["reports"] = {}
            st.session_state["chat"] = []
            st.success("Dataset loaded.")
            st.markdown(runtime_badge(float(resp.get("runtime_s", 0.0))), unsafe_allow_html=True)
        except Exception as e:
            st.session_state["dataset_id"] = None
            st.error(f"Upload failed: {e}")
        finally:
            _ = time.perf_counter() - started

    prof = st.session_state.get("profile")
    if prof:
        st.markdown("### Profile")
        st.markdown(f"- Rows: **{int(prof['row_count']):,}**")
        st.markdown(f"- Columns: **{int(prof['col_count']):,}**")
        st.markdown(f"- Numeric: **{len(prof.get('numeric_columns', []))}**")
        st.markdown(f"- Datetime: **{len(prof.get('datetime_columns', []))}**")
        st.markdown(f"- Categories: **{len(prof.get('categorical_columns', []))}**")

    st.markdown("---")
    st.markdown("### Data Analyst Chat")
    dsid = st.session_state.get("dataset_id")
    if not dsid:
        st.markdown('<div class="muted">Upload a dataset to enable chat.</div>', unsafe_allow_html=True)
    else:
        for msg in st.session_state["chat"]:
            with st.chat_message(msg["role"]):
                st.markdown(msg["content"])

        q = st.chat_input("Ask about columns, missing values, metrics…")
        if q:
            st.session_state["chat"].append({"role": "user", "content": q})
            with st.chat_message("user"):
                st.markdown(q)
            try:
                ans = ask_chat(dsid, q)
                content = ans.get("answer_markdown", "")
                st.session_state["chat"].append({"role": "assistant", "content": content})
                with st.chat_message("assistant"):
                    st.markdown(content)
                    st.markdown(runtime_badge(float(ans.get("runtime_s", 0.0))), unsafe_allow_html=True)
            except Exception as e:
                with st.chat_message("assistant"):
                    st.error(f"Chat failed: {e}")
    st.markdown("</div>", unsafe_allow_html=True)

with left:
    reports: Dict[str, Any] = st.session_state.get("reports", {})
    done = {
        "summary": "summary" in reports,
        "anomalies": "anomalies" in reports,
        "actions": "actions" in reports,
    }
    active_step = 1 if not done["summary"] else 2 if not done["anomalies"] else 3
    st.markdown('<div class="midnight-card">', unsafe_allow_html=True)
    st.markdown(stepper_html(active_step, done), unsafe_allow_html=True)
    st.markdown("</div>", unsafe_allow_html=True)

    st.markdown("")
    b1, b2, b3 = st.columns(3, gap="medium")

    dsid = st.session_state.get("dataset_id")
    can_summary = bool(dsid)
    can_anom = bool(dsid) and done["summary"]
    can_actions = bool(dsid) and done["anomalies"]

    with b1:
        run_summary = st.button("1) Summarize Trends", use_container_width=True, disabled=not can_summary)
    with b2:
        run_anom = st.button("2) Identify Anomalies", use_container_width=True, disabled=not can_anom)
    with b3:
        run_actions = st.button("3) Suggest Business Actions", use_container_width=True, disabled=not can_actions)

    if run_summary and dsid:
        try:
            res = fetch_report(dsid, "summary")
            st.session_state["reports"]["summary"] = res
        except Exception as e:
            st.error(f"Failed: {e}")

    if run_anom and dsid:
        try:
            res = fetch_report(dsid, "anomalies")
            st.session_state["reports"]["anomalies"] = res
        except Exception as e:
            st.error(f"Failed: {e}")

    if run_actions and dsid:
        try:
            res = fetch_report(dsid, "actions")
            st.session_state["reports"]["actions"] = res
        except Exception as e:
            st.error(f"Failed: {e}")

    st.markdown("")

    if not dsid:
        st.markdown('<div class="midnight-card">', unsafe_allow_html=True)
        st.markdown("## Ready")
        st.markdown(
            "- Upload a CSV/XLSX to begin.\n"
            "- The three buttons unlock sequentially for a stable demo.\n"
            "- Every result shows a runtime badge to enforce the 5-second rule."
        )
        st.markdown("</div>", unsafe_allow_html=True)
    else:
        last = reports.get("actions") or reports.get("anomalies") or reports.get("summary")
        if last:
            st.markdown('<div class="midnight-card">', unsafe_allow_html=True)
            st.markdown(runtime_badge(float(last.get("runtime_s", 0.0))), unsafe_allow_html=True)
            st.markdown("</div>", unsafe_allow_html=True)

        for key in ["summary", "anomalies", "actions"]:
            if key not in reports:
                continue
            res = reports[key]
            st.markdown('<div class="midnight-card">', unsafe_allow_html=True)
            st.markdown(res.get("markdown", ""))
            st.markdown(res.get("comparison", ""))
            st.markdown(res.get("limitations", ""))
            st.markdown("</div>", unsafe_allow_html=True)
            render_charts(res.get("charts", []))
