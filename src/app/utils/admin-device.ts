const ADMIN_DEVICE_KEY = 'admin-device';

/**
 * A browser that has signed in to /admin is the admin's own: it sends no analytics, and its
 * replies are saved as tests without notifications. The admin page can switch this off again.
 */
export function isAdminDevice(): boolean {
  try {
    return localStorage.getItem(ADMIN_DEVICE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setAdminDevice(isAdmin: boolean): void {
  try {
    if (isAdmin) {
      localStorage.setItem(ADMIN_DEVICE_KEY, 'true');
    } else {
      localStorage.removeItem(ADMIN_DEVICE_KEY);
    }
  } catch {
    // Storage blocked (private mode): nothing to remember.
  }
}
