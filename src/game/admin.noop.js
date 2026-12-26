/**
 * Release stub for the admin module.
 * Vite aliases @admin-module to this file whenever VITE_ENABLE_ADMIN !== 'true'.
 * Contains zero login UI, zero credentials, and zero cheat/test hooks.
 */
export const ADMIN_MODULE_AVAILABLE = false;

export function createAdminController() {
  return {
    available: false,
    isAuthenticated: () => false,
    mountButton: () => null,
    openLogin: () => {},
    openPanel: () => {},
    dispose: () => {},
  };
}
