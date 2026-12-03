import re
from datetime import date, datetime, timedelta

import pytest
from fastapi import HTTPException

from app.db import d1
from test_public_accounts import clients  # noqa: F401


@pytest.fixture(autouse=True)
def authenticated_management_requests():
    """Opt out of conftest's default cookie injection; use `clients` directly."""


def _assert_daily_contract(payload: dict, expected_today: str | None = None):
    daily = payload["daily"]
    assert len(daily) == 30
    dates = [entry["date"] for entry in daily]
    if expected_today is not None:
        assert dates[-1] == expected_today
    end = date.fromisoformat(dates[-1])
    assert dates == [(end - timedelta(days=29 - idx)).isoformat() for idx in range(30)]
    for entry in daily:
        assert set(entry) == {"date", "accounts", "cumulative_accounts", "projects", "experiments"}
        for metric in ("accounts", "projects", "experiments"):
            assert type(entry[metric]) is int and entry[metric] >= 0

    for previous, current in zip(daily, daily[1:]):
        assert current["cumulative_accounts"] == previous["cumulative_accounts"] + current["accounts"]
    assert daily[-1]["cumulative_accounts"] <= payload["accounts"]

    for metric in ("accounts", "projects", "experiments"):
        daily_sum = sum(entry[metric] for entry in daily)
        assert payload[f"new_{metric}"] == daily_sum
        assert payload[metric] >= daily_sum


def _freeze_sqlite_now(monkeypatch, frozen_utc_iso: str):
    original = d1.security_query

    async def frozen_query(sql: str, params=None):
        return await original(sql.replace("unixepoch('now')", f"unixepoch('{frozen_utc_iso}')"), params)

    monkeypatch.setattr(d1, "security_query", frozen_query)


def test_overview_daily_zero_fill_and_empty_storage_failure(clients, monkeypatch, mock_d1):
    _, _, admin = clients
    mock_d1.execute("DELETE FROM platform_account")
    mock_d1.commit()

    res = admin.get("/api/v1/admin/overview")
    assert res.status_code == 200
    assert res.headers["cache-control"] == "no-store"
    data = res.json()
    _assert_daily_contract(data)
    assert all(d["cumulative_accounts"] == 0 and d["accounts"] == 0 and d["projects"] == 0 and d["experiments"] == 0 for d in data["daily"])

    original = d1.security_query

    async def return_empty(sql: str, params=None):
        if "AS new_projects" in sql:
            return []
        return await original(sql, params)

    monkeypatch.setattr(d1, "security_query", return_empty)
    err = admin.get("/api/v1/admin/overview")
    assert err.status_code == 503
    assert err.headers["cache-control"] == "no-store"

    async def fail_storage(sql: str, params=None):
        if "AS new_projects" in sql:
            raise HTTPException(503, "Storage unavailable")
        return await original(sql, params)

    monkeypatch.setattr(d1, "security_query", fail_storage)
    err2 = admin.get("/api/v1/admin/overview")
    assert err2.status_code == 503
    assert err2.headers["cache-control"] == "no-store"


def test_overview_daily_day_boundaries_totals_and_future_exclusions(clients, monkeypatch, mock_d1):
    _, _, admin = clients
    mock_d1.execute("DELETE FROM platform_account")
    _freeze_sqlite_now(monkeypatch, "2026-12-03 15:00:00")

    now_epoch = int(datetime.fromisoformat("2026-12-04T00:00:00+09:00").timestamp())
    start_epoch = int(datetime.fromisoformat("2026-11-05T00:00:00+09:00").timestamp())

    mock_d1.executemany(
        "INSERT INTO platform_account VALUES (?, ?, ?)",
        [
            ("acc-before", "g1", start_epoch - 1),
            ("acc-start", "g2", start_epoch),
            ("acc-mid", "g3", start_epoch + 15 * 86400 + 42),
            ("acc-now", "g4", now_epoch),
            ("acc-future-same-day", "g5", now_epoch + 1),
            ("acc-future-next-day", "g6", now_epoch + 86400),
            ("acc-undated", "g7", "unknown"),
        ],
    )
    mock_d1.executemany(
        "INSERT INTO projects(id, name, api_key, created_at) VALUES (?, ?, ?, ?)",
        [
            ("proj-before-kst", "Before", "k1", "2026-11-04T23:59:59.999999+09:00"),
            ("proj-start-kst", "Start", "k2", "2026-11-05T00:00:00+09:00"),
            ("proj-space", "Space", "k3", "2026-11-20 08:15:30"),
            ("proj-neg-offset", "NegOffset", "k4", "2026-12-02T20:00:00-05:00"),
            ("proj-subsec-now", "Subsec", "k5", "2026-12-03T15:00:00.999999+00:00"),
            ("proj-future-same-day", "FutureToday", "k6", "2026-12-04T00:00:01+09:00"),
            ("proj-bad-date", "BadDate", "k7", "not-a-timestamp"),
            ("proj-null-date", "NullDate", "k8", None),
        ],
    )
    mock_d1.executemany(
        "INSERT INTO experiments(id, name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        [
            ("exp-old-running", "OldRun", "running", "2026-10-01T12:00:00Z", "2026-12-03T00:00:00Z"),
            ("exp-mid-paused", "MidPaused", "paused", "2026-11-19T14:59:59.999999Z", "2026-12-03T00:00:00Z"),
            ("exp-kst-today", "KstToday", "running", "2026-12-04T00:00:00+09:00", "2026-12-03T00:00:00Z"),
            ("exp-future-same-day", "FutureSameDay", "draft", "2026-12-03 15:00:05", "2026-12-03T00:00:00Z"),
            ("exp-future-running", "FutureRunning", "running", "2026-12-05T00:00:00Z", "2026-12-03T00:00:00Z"),
        ],
    )
    mock_d1.commit()

    data = admin.get("/api/v1/admin/overview").json()
    _assert_daily_contract(data, expected_today="2026-12-04")
    assert data["accounts"] == 7
    assert data["projects"] == 8
    assert data["experiments"] == 5
    assert data["running_experiments"] == 3
    assert data["new_accounts"] == 3
    assert data["new_projects"] == 4
    assert data["new_experiments"] == 2

    by_date = {row["date"]: row for row in data["daily"]}
    assert by_date["2026-11-05"] == {"date": "2026-11-05", "cumulative_accounts": 2, "accounts": 1, "projects": 1, "experiments": 0}
    assert by_date["2026-11-06"] == {"date": "2026-11-06", "cumulative_accounts": 2, "accounts": 0, "projects": 0, "experiments": 0}
    assert by_date["2026-11-19"] == {"date": "2026-11-19", "cumulative_accounts": 2, "accounts": 0, "projects": 0, "experiments": 1}
    assert by_date["2026-11-20"] == {"date": "2026-11-20", "cumulative_accounts": 3, "accounts": 1, "projects": 1, "experiments": 0}
    assert by_date["2026-12-03"] == {"date": "2026-12-03", "cumulative_accounts": 3, "accounts": 0, "projects": 1, "experiments": 0}
    assert by_date["2026-12-04"] == {"date": "2026-12-04", "cumulative_accounts": 4, "accounts": 1, "projects": 1, "experiments": 1}


def test_overview_daily_midnight_rollover_and_single_scan_snapshot(clients, monkeypatch, mock_d1):
    _, _, admin = clients
    mock_d1.execute("DELETE FROM platform_account")
    mock_d1.executemany(
        "INSERT INTO platform_account VALUES (?, ?, ?)",
        [
            ("day0", "g0", int(datetime.fromisoformat("2026-11-04T00:00:00+09:00").timestamp())),
            ("day30", "g30", int(datetime.fromisoformat("2026-12-04T00:00:00+09:00").timestamp())),
        ],
    )
    mock_d1.commit()

    captured_sqls = []
    orig_security_query = d1.security_query

    async def frozen_spy(sql: str, params=None):
        if "AS new_projects" in sql:
            captured_sqls.append(sql)
        return await orig_security_query(sql.replace("unixepoch('now')", f"unixepoch('{frozen_now[0]}')"), params)

    frozen_now = ["2026-12-03 14:59:59"]
    monkeypatch.setattr(d1, "security_query", frozen_spy)

    before = admin.get("/api/v1/admin/overview").json()
    _assert_daily_contract(before, expected_today="2026-12-03")
    assert before["daily"][0]["accounts"] == 1
    assert before["daily"][-1]["accounts"] == 0
    assert all(row["cumulative_accounts"] == 1 for row in before["daily"])

    frozen_now[0] = "2026-12-03 15:00:00"
    after = admin.get("/api/v1/admin/overview").json()
    _assert_daily_contract(after, expected_today="2026-12-04")
    assert after["daily"][0]["accounts"] == 0
    assert after["daily"][-1]["accounts"] == 1
    assert after["daily"][0]["cumulative_accounts"] == 1
    assert after["daily"][-1]["cumulative_accounts"] == 2

    assert len(captured_sqls) == 2
    plan_rows = [row[3] for row in mock_d1.execute(f"EXPLAIN QUERY PLAN {captured_sqls[0]}").fetchall()]
    assert sum(1 for detail in plan_rows if re.search(r"\bSCAN (?:platform_account|a)\b", detail)) == 1
    assert sum(1 for detail in plan_rows if re.search(r"\bSCAN projects\b", detail)) == 1
    assert sum(1 for detail in plan_rows if re.search(r"\bSCAN experiments\b", detail)) == 1
