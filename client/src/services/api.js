const API_BASE = import.meta.env.VITE_API_URL || '/api';

/**
 * Universal API Request Wrapper
 * Uses HTTP-only cookies (credentials: 'include') for session authentication
 * and sends active branch context header.
 */
export async function apiRequest(endpoint, options = {}) {
  const activeBranchId = localStorage.getItem('servora_active_branch_id');

  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  if (activeBranchId) {
    headers['x-branch-id'] = activeBranchId;
  }

  const config = {
    ...options,
    headers,
    credentials: 'include',
  };

  if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
    config.body = JSON.stringify(options.body);
  }

  const url = endpoint.startsWith('http')
    ? endpoint
    : `${API_BASE}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;

  try {
    const response = await fetch(url, config);

    if (response.headers.get('content-type')?.includes('text/csv')) {
      return response.blob();
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const errorMsg = data.message || `Request failed with status ${response.status}`;
      const err = new Error(errorMsg);
      err.status = response.status;
      err.data = data;
      throw err;
    }

    return data;
  } catch (error) {
    const isAuthEndpoint =
      endpoint.includes('/auth/login') ||
      endpoint.includes('/auth/admin/login') ||
      endpoint.includes('/auth/me');

    if (error.status === 401 && !isAuthEndpoint) {
      const isAdminPath = window.location.pathname.startsWith('/admin');
      const target = isAdminPath ? '/admin/login?expired=true' : '/login?expired=true';
      if (window.location.pathname !== '/login' && window.location.pathname !== '/admin/login') {
        window.location.href = target;
      }
    }
    throw error;
  }
}

export const api = {
  get: (endpoint, options) => apiRequest(endpoint, { ...options, method: 'GET' }),
  post: (endpoint, body, options) => apiRequest(endpoint, { ...options, method: 'POST', body }),
  put: (endpoint, body, options) => apiRequest(endpoint, { ...options, method: 'PUT', body }),
  patch: (endpoint, body, options) => apiRequest(endpoint, { ...options, method: 'PATCH', body }),
  delete: (endpoint, options) => apiRequest(endpoint, { ...options, method: 'DELETE' }),
};
