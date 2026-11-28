#!/usr/bin/env python3
"""Authenticated Desk API calls without printing credentials or model output."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

import requests
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parent.parent
BASE_URL = os.environ.get("DESK_API_URL", "https://www.terraveler.com")


def configuration() -> dict[str, str]:
    values = {k: v for k, v in dotenv_values(ROOT / ".env").items() if v is not None}
    values.update(os.environ)
    return values


def first(values: dict[str, str], *names: str) -> str:
    return next((values[name] for name in names if values.get(name)), "")


class Desk:
    def __init__(self) -> None:
        values = configuration()
        self.auth_url = first(values, "SUPABASE_AUTH_URL", "NEXT_PUBLIC_SUPABASE_URL").rstrip("/")
        self.auth_key = first(values, "SUPABASE_AUTH_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY")
        self.email = first(values, "TERRAVELER_EDITOR_EMAIL", "EDITOR_EMAIL", "DESK_EMAIL")
        self.password = first(values, "TERRAVELER_EDITOR_PASSWORD", "EDITOR_PASSWORD", "DESK_PASSWORD")
        self.token = ""
        self.refresh = ""
        missing = [
            name
            for name, value in (
                ("SUPABASE_AUTH_URL", self.auth_url),
                ("SUPABASE_AUTH_KEY", self.auth_key),
                ("EDITOR_EMAIL", self.email),
                ("EDITOR_PASSWORD", self.password),
            )
            if not value
        ]
        if missing:
            raise RuntimeError("missing configuration: " + ", ".join(missing))

    def authenticate(self, payload: dict[str, str], grant_type: str) -> None:
        response = requests.post(
            f"{self.auth_url}/auth/v1/token?grant_type={grant_type}",
            headers={"apikey": self.auth_key},
            json=payload,
            timeout=30,
        )
        body = response.json()
        if not response.ok or not body.get("access_token"):
            code = body.get("error_code") or body.get("error") or "authentication-failed"
            raise RuntimeError(f"Supabase authentication failed ({response.status_code}): {code}")
        self.token = body["access_token"]
        self.refresh = body.get("refresh_token") or self.refresh

    def request(self, method: str, path: str, payload: dict | None) -> requests.Response:
        self.authenticate(
            {"email": self.email, "password": self.password}, "password"
        )
        response = self.send(method, path, payload)
        if response.status_code == 401 and self.refresh:
            self.authenticate({"refresh_token": self.refresh}, "refresh_token")
            response = self.send(method, path, payload)
        return response

    def send(self, method: str, path: str, payload: dict | None) -> requests.Response:
        return requests.request(
            method,
            BASE_URL.rstrip("/") + "/" + path.lstrip("/"),
            cookies={"desk_token": self.token, "desk_refresh": self.refresh},
            json=payload,
            timeout=330,
        )


def public_metadata(body: dict) -> dict:
    result = {
        key: body[key]
        for key in (
            "error",
            "stage",
            "correlation_id",
            "plan_id",
            "run_id",
            "topic_id",
            "expected_version",
            "state",
            "replayed",
            "task_count",
            "completed_count",
            "request_id",
        )
        if key in body
    }
    review = body.get("review")
    if isinstance(review, dict):
        result["review"] = {
            "verdict": review.get("verdict"),
            "issue_count": len(review.get("issues") or []),
        }
    if isinstance(body.get("runs"), list):
        result["runs"] = [
            {
                key: run[key]
                for key in (
                    "id",
                    "plan_id",
                    "state",
                    "task_count",
                    "completed_count",
                    "request_id",
                )
                if key in run
            }
            for run in body["runs"]
        ]
    return result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("method", choices=("get", "post"))
    parser.add_argument("path")
    parser.add_argument("payload", nargs="?")
    args = parser.parse_args()
    payload = json.loads(args.payload) if args.payload else None
    response = Desk().request(args.method.upper(), args.path, payload)
    try:
        body = response.json()
    except ValueError:
        body = {"error": "non-json-response"}
    if not isinstance(body, dict):
        body = {"error": "unexpected-response-shape"}
    print(
        json.dumps(
            {"status": response.status_code, "body": public_metadata(body)},
            ensure_ascii=False,
            default=str,
        )
    )
    return 0 if response.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
