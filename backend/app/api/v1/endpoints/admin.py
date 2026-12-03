"""Installation operations: explicit global summaries and existing feedback actions."""
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Path, Query
from pydantic import BaseModel
from app.core.auth import require_authenticated_user
from app.core.config import settings
from app.db import d1
from app.schemas.project import Project
from app.schemas.experiment import ExperimentStatus
from app.schemas.bug_report import BugReport, BugReportUpdate, BugStatus, CommentCreate
from app.api.v1.endpoints import bug_reports
from app.services.srm_monitor import srm_monitor


def require_operator(user=Depends(require_authenticated_user)):
    if not user.is_admin:
        raise HTTPException(403, "Administrator required")
    return user


router = APIRouter(dependencies=[Depends(require_operator)])


class DailyUsage(BaseModel):
    date: str
    accounts: int
    cumulative_accounts: int
    projects: int
    experiments: int


class UsageOverview(BaseModel):
    accounts: int
    projects: int
    experiments: int
    running_experiments: int
    new_accounts: int
    new_projects: int
    new_experiments: int
    daily: List[DailyUsage]


# SQLite rounds fractional seconds to milliseconds. Drop the fraction before parsing
# ISO creation times so 23:59:59.999999 stays on its original KST date.
_CREATED_SECOND = """unixepoch(CASE WHEN substr(stamp, 20, 1) = '.'
    THEN substr(stamp, 1, 19) || ltrim(substr(stamp, 21), '0123456789')
    ELSE stamp END)"""

_OVERVIEW_SQL = f"""
WITH RECURSIVE snap AS MATERIALIZED (
    SELECT now_ts,
           date(now_ts, 'unixepoch', '+9 hours') AS today,
           unixepoch(now_ts, 'unixepoch', '+9 hours', 'start of day', '-29 days', '-9 hours') AS start_ts
    FROM (SELECT unixepoch('now') AS now_ts)
),
acc AS MATERIALIZED (
    SELECT CASE WHEN typeof(a.created_at) IN ('integer', 'real')
                 AND a.created_at BETWEEN s.start_ts AND s.now_ts
                THEN date(a.created_at, 'unixepoch', '+9 hours')
           END AS day,
           COUNT(*) AS cnt,
           COUNT(*) FILTER (WHERE typeof(a.created_at) IN ('integer', 'real')
                              AND a.created_at < s.start_ts) AS before_period
    FROM platform_account a
    CROSS JOIN snap s
    GROUP BY day
),
proj AS MATERIALIZED (
    SELECT CASE WHEN ts BETWEEN s.start_ts AND s.now_ts
                THEN date(ts, 'unixepoch', '+9 hours')
           END AS day,
           COUNT(*) AS cnt
    FROM (SELECT {_CREATED_SECOND} AS ts FROM (SELECT trim(created_at) AS stamp FROM projects)) p
    CROSS JOIN snap s
    GROUP BY day
),
exp AS MATERIALIZED (
    SELECT CASE WHEN ts BETWEEN s.start_ts AND s.now_ts
                THEN date(ts, 'unixepoch', '+9 hours')
           END AS day,
           COUNT(*) AS cnt,
           COUNT(*) FILTER (WHERE status = 'running') AS running_cnt
    FROM (SELECT {_CREATED_SECOND} AS ts, status FROM (SELECT trim(created_at) AS stamp, status FROM experiments)) e
    CROSS JOIN snap s
    GROUP BY day
),
days(idx, day) AS (
    SELECT 0, date(today, '-29 days') FROM snap
    UNION ALL
    SELECT idx + 1, date(day, '+1 day') FROM days WHERE idx < 29
)
SELECT 'summary' AS kind,
       s.today AS date,
       NULL AS cumulative_accounts,
       COALESCE((SELECT SUM(cnt) FROM acc), 0) AS accounts,
       COALESCE((SELECT SUM(cnt) FROM proj), 0) AS projects,
       COALESCE((SELECT SUM(cnt) FROM exp), 0) AS experiments,
       COALESCE((SELECT SUM(running_cnt) FROM exp), 0) AS running_experiments,
       COALESCE((SELECT SUM(cnt) FROM acc WHERE day IS NOT NULL), 0) AS new_accounts,
       COALESCE((SELECT SUM(cnt) FROM proj WHERE day IS NOT NULL), 0) AS new_projects,
       COALESCE((SELECT SUM(cnt) FROM exp WHERE day IS NOT NULL), 0) AS new_experiments
FROM snap s
UNION ALL
SELECT 'day' AS kind,
       d.day AS date,
       COALESCE((SELECT SUM(before_period) FROM acc), 0)
         + SUM(COALESCE(a.cnt, 0)) OVER (ORDER BY d.day) AS cumulative_accounts,
       COALESCE(a.cnt, 0) AS accounts,
       COALESCE(p.cnt, 0) AS projects,
       COALESCE(e.cnt, 0) AS experiments,
       0 AS running_experiments,
       0 AS new_accounts,
       0 AS new_projects,
       0 AS new_experiments
FROM days d
LEFT JOIN acc a ON a.day = d.day
LEFT JOIN proj p ON p.day = d.day
LEFT JOIN exp e ON e.day = d.day
ORDER BY kind DESC, date ASC
"""


@router.get("/overview", response_model=UsageOverview)
async def get_overview():
    rows = await d1.security_query(_OVERVIEW_SQL)
    summary = next((row for row in rows if row.get("kind") == "summary"), None)
    daily = [DailyUsage(**row) for row in rows if row.get("kind") == "day"]
    if summary is None or len(daily) != 30:
        raise HTTPException(503, "Operations overview unavailable")
    return UsageOverview(**summary, daily=daily)


class ExperimentSummary(BaseModel):
    """Read-only table fields, without participant data or per-experiment readout queries."""
    id: str
    name: str
    project_id: str | None = None
    product: str | None = None
    status: ExperimentStatus
    created_at: str
    registrant_account_id: str | None = None
    registrant_display_name: str | None = None
    registrant_email: str | None = None
    registrant_source: Literal["account", "legacy", "unknown"] = "unknown"


class ProjectSummary(BaseModel):
    id: str
    name: str
    base_url: str | None = None
    project_type: Literal["ab_test", "quasi_experiment"]
    created_at: str
    owner_account_id: str | None = None
    owner_display_name: str | None = None
    owner_email: str | None = None


class AccountSummary(BaseModel):
    id: str
    display_name: str | None = None
    email: str | None = None
    created_at: int
    is_admin: bool
    owned_projects: int
    shared_projects: int


@router.get("/projects", response_model=List[ProjectSummary])
async def list_projects():
    return await d1.security_query(
        "SELECT p.id,p.name,p.base_url,p.project_type,p.created_at,o.account_id AS owner_account_id,"
        "a.display_name AS owner_display_name,a.email AS owner_email FROM projects p "
        "LEFT JOIN project_owner o ON o.project_id=p.id "
        "LEFT JOIN platform_account_profile a ON a.account_id=o.account_id ORDER BY p.created_at DESC")


@router.get("/experiments", response_model=List[ExperimentSummary])
async def list_experiments(status: Optional[ExperimentStatus] = Query(None)):
    sql = ("SELECT e.id,e.name,e.project_id,e.product,e.status,e.created_at,"
           "a.id AS registrant_account_id,p.display_name AS registrant_display_name,p.email AS registrant_email,"
           "CASE WHEN a.id IS NOT NULL THEN 'account' WHEN e.owner_id IS NOT NULL AND trim(e.owner_id)!='' "
           "THEN 'legacy' ELSE 'unknown' END AS registrant_source "
           "FROM experiments e LEFT JOIN platform_account a ON a.id=e.owner_id "
           "LEFT JOIN platform_account_profile p ON p.account_id=a.id")
    return await d1.security_query(sql + " WHERE e.status=? ORDER BY e.created_at DESC", [status]) if status else await d1.security_query(sql + " ORDER BY e.created_at DESC")


_ACCOUNT_SUMMARY_SQL = (
    "SELECT a.id,p.display_name,p.email,a.created_at,"
    "COALESCE(c.owned_projects,0) AS owned_projects,COALESCE(c.shared_projects,0) AS shared_projects "
    "FROM platform_account a LEFT JOIN platform_account_profile p ON p.account_id=a.id "
    "LEFT JOIN (SELECT x.account_id,SUM(x.role='owner') AS owned_projects,SUM(x.role!='owner') AS shared_projects "
    "FROM project_access x JOIN projects q ON q.id=x.project_id GROUP BY x.account_id) c ON c.account_id=a.id")


@router.get("/accounts", response_model=List[AccountSummary])
async def list_accounts():
    rows = await d1.security_query(_ACCOUNT_SUMMARY_SQL + " ORDER BY a.created_at DESC,a.id")
    for row in rows:
        row["is_admin"] = bool(settings.ADMIN_ACCOUNT_ID and row["id"] == settings.ADMIN_ACCOUNT_ID)
    return rows


@router.get("/accounts/{account_id}", response_model=AccountSummary)
async def get_account(account_id: str):
    rows = await d1.security_query(_ACCOUNT_SUMMARY_SQL + " WHERE a.id=?", [account_id])
    if not rows:
        raise HTTPException(404, "Account not found")
    rows[0]["is_admin"] = bool(settings.ADMIN_ACCOUNT_ID and rows[0]["id"] == settings.ADMIN_ACCOUNT_ID)
    return rows[0]


@router.get("/accounts/{account_id}/projects", response_model=List[Project])
async def account_projects(account_id: str):
    if not await d1.security_query("SELECT 1 FROM platform_account WHERE id=?", [account_id]):
        raise HTTPException(404, "Account not found")
    return await d1.security_query(
        "SELECT p.id,p.name,p.base_url,p.project_type,p.created_at,a.role AS access_role "
        "FROM projects p JOIN project_access a ON a.project_id=p.id WHERE a.account_id=? ORDER BY p.created_at DESC",
        [account_id])


def operations_urls(report: BugReport) -> BugReport:
    # All service URLs are canonical same-origin paths; apply to every feedback response.
    prefix = f"{settings.API_V1_STR}/bug-reports/"
    return report.model_copy(update={"attachments": [a.model_copy(update={
        "url": f"{settings.API_V1_STR}/admin/bug-reports/" + a.url[len(prefix):]
    }) if a.url and a.url.startswith(prefix) else a for a in report.attachments]})


@router.get("/bug-reports/", response_model=List[BugReport])
async def list_feedback(status: Optional[BugStatus] = Query(None), user=Depends(require_operator)):
    return [operations_urls(report) for report in await bug_reports.list_bug_reports(status, user)]


@router.get("/bug-reports/attachments/{filename}")
async def get_attachment(filename: str = Path(pattern=r"^[0-9a-f-]+\.(png|jpg)$"), user=Depends(require_operator)):
    return await bug_reports.get_attachment(filename, user)


@router.get("/bug-reports/{report_id}", response_model=BugReport)
async def get_feedback(report_id: str, user=Depends(require_operator)):
    return operations_urls(await bug_reports.get_bug_report(report_id, user))


@router.patch("/bug-reports/{report_id}", response_model=BugReport)
async def update_feedback(report_id: str, data: BugReportUpdate, user=Depends(require_operator)):
    return operations_urls(await bug_reports.update_bug_report(report_id, data, user))


@router.post("/bug-reports/{report_id}/comments", response_model=BugReport)
async def comment_on_feedback(report_id: str, data: CommentCreate, user=Depends(require_operator)):
    return operations_urls(await bug_reports.add_comment(report_id, data, user))


# Upload/creation are intentionally absent: they belong to the normal feedback form.
router.add_api_route("/bug-reports/{report_id}/legacy-attachments/{index}", bug_reports.legacy_attachment, methods=["GET"])
router.add_api_route("/bug-reports/{report_id}", bug_reports.delete_bug_report, methods=["DELETE"], status_code=204)


@router.post("/srm-check")
async def run_srm_check():
    """Existing operations job; authentication and permissions remain mandatory."""
    return await srm_monitor.run()
