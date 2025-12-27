# Python Refactor (Competition Tool)

This folder contains a FastAPI + Pandas backend and a Streamlit “Midnight & Emerald” UI.

## Requirements

- Python 3.10+

Install dependencies:

```powershell
cd "D:\Downloads\ai workflow\ai-workflow\python"
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

## Run (Backend)

```powershell
cd "D:\Downloads\ai workflow\ai-workflow\python"
uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

## Run (Streamlit UI)

In a second terminal:

```powershell
cd "D:\Downloads\ai workflow\ai-workflow\python"
streamlit run streamlit_app/app.py
```

Open:

- http://localhost:8501

## Optional LLM (Chat)

Chat is fully data-grounded without an LLM. If you want LLM-backed chat using summarized data:

```powershell
$env:OPENAI_API_KEY="..."
$env:OPENAI_MODEL="gpt-4o-mini"
```

The UI reads `BACKEND_URL` (default `http://localhost:8000`).
