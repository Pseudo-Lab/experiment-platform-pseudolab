from fastapi import APIRouter, Depends
from app.api.v1.endpoints import (
    auth,
    status, experiments, dashboard, bug_reports,
    events, feature_flags, analytics, decisions, reflections, segments,
    experiment_placements, experiment_analytics, placements, projects, visual_changes, sdk,
    admin, access,
)

api_router = APIRouter()
api_router.include_router(auth.router,                           prefix="/auth",            tags=["auth"])
api_router.include_router(sdk.router,                            prefix="",                 tags=["sdk"])
api_router.include_router(status.router,                         prefix="/status",          tags=["status"])
api_router.include_router(projects.router,                       prefix="/projects",        tags=["projects"])
api_router.include_router(experiments.router,                    prefix="/experiments",     tags=["experiments"])
api_router.include_router(experiment_analytics.router,           prefix="/experiments",     tags=["experiment-analytics"])
api_router.include_router(visual_changes.experiment_router,      prefix="/experiments",     tags=["visual-changes"])
api_router.include_router(visual_changes.standalone_router,      prefix="/visual-changes",  tags=["visual-changes"])
api_router.include_router(dashboard.router,                      prefix="/dashboard",       tags=["dashboard"])
api_router.include_router(bug_reports.router,                    prefix="/bug-reports",     tags=["bug-reports"])
api_router.include_router(events.router,                         prefix="",                 tags=["events"])
api_router.include_router(feature_flags.router,                  prefix="/feature-flags",   tags=["feature-flags"])
api_router.include_router(segments.router,                       prefix="/segments",        tags=["segments"])
api_router.include_router(analytics.router,                      prefix="/analytics",       tags=["analytics"])
api_router.include_router(decisions.router,                      prefix="",                 tags=["decisions"])
api_router.include_router(reflections.router,                    prefix="/reflections",     tags=["reflections"])
api_router.include_router(experiment_placements.router,          prefix="/experiments",     tags=["experiment-placements"])
api_router.include_router(placements.router,                     prefix="/placements",      tags=["placements"])
api_router.include_router(admin.router,                          prefix="/admin",           tags=["admin"])
api_router.include_router(access.router,                         prefix="/access",          tags=["access"])

# Existing management screens run under this protected namespace. Auth and feedback
# keep their canonical routes; in particular this does not alias attachment uploads.
operations_workspace = APIRouter(dependencies=[Depends(admin.require_operator)])
for existing, prefix in (
    (projects.router, "/projects"),
    (experiments.router, "/experiments"),
    (experiment_analytics.router, "/experiments"),
    (visual_changes.experiment_router, "/experiments"),
    (visual_changes.standalone_router, "/visual-changes"),
    (dashboard.router, "/dashboard"),
    (feature_flags.router, "/feature-flags"),
    (segments.router, "/segments"),
    (analytics.router, "/analytics"),
    (decisions.router, ""),
    (reflections.router, "/reflections"),
    (experiment_placements.router, "/experiments"),
    (placements.router, "/placements"),
    (sdk.router, ""),
    (events.router, ""),
):
    operations_workspace.include_router(existing, prefix=prefix)
api_router.include_router(operations_workspace, prefix="/admin/workspace", tags=["operations-workspace"])
