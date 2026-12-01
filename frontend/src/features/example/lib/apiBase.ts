import { operationsWorkspace, OPERATIONS_WORKSPACE_PATH } from '@/lib/operationsWorkspace'

const root = (
  ((import.meta as any).env?.VITE_API_BASE_URL as string | undefined) ||
  ((import.meta as any).env?.VITE_PLATFORM_API as string | undefined) ||
  '/api/v1'
).replace(/\/$/, '')
export const API_BASE_URL = root + (operationsWorkspace ? OPERATIONS_WORKSPACE_PATH : '')
