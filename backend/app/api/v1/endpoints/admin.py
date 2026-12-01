"""Installation operations: explicit global summaries and existing feedback actions."""
from typing import List, Optional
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


class ExperimentSummary(BaseModel):
    """Read-only table fields, without participant data or per-experiment readout queries."""
    id: str
    name: str
    project_id: str | None = None
    product: str | None = None
    status: ExperimentStatus
    created_at: str


@router.get("/projects", response_model=List[Project])
async def list_projects():
    return await d1.security_query("SELECT id,name,base_url,project_type,created_at FROM projects ORDER BY created_at DESC")


@router.get("/experiments", response_model=List[ExperimentSummary])
async def list_experiments(status: Optional[ExperimentStatus] = Query(None)):
    sql = "SELECT id,name,project_id,product,status,created_at FROM experiments"
    return await d1.security_query(sql + " WHERE status=? ORDER BY created_at DESC", [status]) if status else await d1.security_query(sql + " ORDER BY created_at DESC")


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
