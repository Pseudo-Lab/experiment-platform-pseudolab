/** Enter/leave this namespace with a document navigation: router and API scope boot together. */
export const OPERATIONS_WORKSPACE_PATH = '/admin/workspace';
export function isOperationsWorkspacePath(path: string) {
  return path === OPERATIONS_WORKSPACE_PATH || path.startsWith(OPERATIONS_WORKSPACE_PATH + '/');
}
export const operationsWorkspace = isOperationsWorkspacePath(window.location.pathname);
