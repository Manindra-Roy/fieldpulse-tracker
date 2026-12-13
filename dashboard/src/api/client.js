const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
let onUnauthorizedCallback = null;

export function setUnauthorizedHandler(fn) {
  onUnauthorizedCallback = typeof fn === 'function' ? fn : null;
}

export function getAuthToken() {
  return localStorage.getItem('jgm_token');
}

export function setAuthToken(token) {
  if (token) {
    localStorage.setItem('jgm_token', token);
  } else {
    localStorage.removeItem('jgm_token');
  }
}

export async function apiRequest(path, options = {}) {
  const token = getAuthToken();
  const headers = {
    ...(options.body && !(options.body instanceof FormData)
      ? { 'Content-Type': 'application/json' }
      : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    body:
      options.body && !(options.body instanceof FormData) && typeof options.body !== 'string'
        ? JSON.stringify(options.body)
        : options.body,
  });

  if (!res.ok) {
    let errMsg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      errMsg = data.error || errMsg;
    } catch {
      // ignore non-json error body
    }
    if (
      res.status === 401 &&
      onUnauthorizedCallback &&
      !path.startsWith('/api/auth/login') &&
      !path.startsWith('/api/auth/otp/') &&
      !path.startsWith('/api/auth/change-password')
    ) {
      onUnauthorizedCallback();
    }
    const error = new Error(errMsg);
    error.status = res.status;
    throw error;
  }

  if (res.status === 204) return null;
  return res.json();
}

export async function downloadReport({ format = 'xlsx', startDate, endDate, guiderId }) {
  const token = getAuthToken();
  const params = new URLSearchParams({ format, startDate, endDate });
  if (guiderId) params.set('guiderId', guiderId);

  const res = await fetch(`${API_BASE}/api/reports/export?${params.toString()}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!res.ok) {
    let errMsg = `Export failed (HTTP ${res.status})`;
    try {
      const data = await res.json();
      errMsg = data.error || errMsg;
    } catch {
      // ignore
    }
    if (res.status === 401 && onUnauthorizedCallback) {
      onUnauthorizedCallback();
    }
    throw new Error(errMsg);
  }

  const blob = await res.blob();
  const contentDisp = res.headers.get('content-disposition') || '';
  const match = contentDisp.match(/filename="?([^"]+)"?/i);
  const filename = match ? match[1] : `JGM_Report_${startDate}.${format}`;

  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => window.URL.revokeObjectURL(url), 15000);
}
