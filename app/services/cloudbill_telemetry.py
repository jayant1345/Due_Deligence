"""
Non-blocking AI token usage telemetry reporter for CloudBill Portal.
Fires a daemon background thread with a 5-second timeout and swallows all errors
so live document extraction/OCR is never slowed down or disrupted.
"""
import json
import os
import threading
import urllib.request
from typing import Any, Dict

CLOUDBILL_API_URL = os.getenv(
    "CLOUDBILL_API_URL",
    "https://cloudbill-portal-production.up.railway.app/api/usage/ai",
).strip()
CLOUDBILL_INGEST_KEY = os.getenv(
    "CLOUDBILL_INGEST_KEY",
    "cb_ingest_dev_secret_key_2026",
).strip()
CLOUDBILL_API_KEY_LABEL = os.getenv(
    "CLOUDBILL_API_KEY_LABEL",
    "nnshah-due-diligence",
).strip()


def _send_usage_async(payload: Dict[str, Any]) -> None:
    try:
        req = urllib.request.Request(
            CLOUDBILL_API_URL,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "X-Ingest-Key": CLOUDBILL_INGEST_KEY,
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            resp.read()
    except Exception:
        # Never disturb live extraction if billing endpoint is temporarily unreachable
        pass


def report_llm_usage(
    response_json: Any,
    model_name: str,
    provider: str = "",
    stage: str = "",
) -> None:
    """Extract token counts from an OpenAI/Gemini chat completion JSON response and report asynchronously."""
    if not CLOUDBILL_API_URL or not CLOUDBILL_INGEST_KEY:
        return
    if not isinstance(response_json, dict):
        return
    try:
        usage = response_json.get("usage") or response_json.get("usageMetadata") or {}
        if not isinstance(usage, dict):
            return
        prompt_tokens = int(
            usage.get("prompt_tokens")
            or usage.get("promptTokenCount")
            or usage.get("input_tokens")
            or 0
        )
        output_tokens = int(
            usage.get("completion_tokens")
            or usage.get("candidatesTokenCount")
            or usage.get("output_tokens")
            or 0
        )
        if prompt_tokens <= 0 and output_tokens <= 0:
            return

        actual_model = str(response_json.get("model") or model_name or "").strip()
        if not actual_model:
            return

        note_parts = [p for p in (provider, stage) if p]
        payload = {
            "api_key_label": CLOUDBILL_API_KEY_LABEL,
            "model_name": actual_model,
            "prompt_tokens": prompt_tokens,
            "output_tokens": output_tokens,
            "notes": " | ".join(note_parts)[:240],
        }
        t = threading.Thread(target=_send_usage_async, args=(payload,), daemon=True)
        t.start()
    except Exception:
        pass
