let activeInstanceIdOverride: string | null = null;

export const setActiveInstanceOverride = (id: string | null) => {
  activeInstanceIdOverride = id && id.trim() ? id.trim() : null;
  try {
    if (activeInstanceIdOverride) {
      sessionStorage.setItem('omr_active_instance', activeInstanceIdOverride);
    } else {
      sessionStorage.removeItem('omr_active_instance');
    }
  } catch {
    // ignore storage errors
  }
};

export const getActiveInstanceOverride = (): string | null => {
  if (activeInstanceIdOverride) return activeInstanceIdOverride;
  try {
    return sessionStorage.getItem('omr_active_instance');
  } catch {
    return null;
  }
};

export const getAuthToken = (): string | null => {
  try {
    return localStorage.getItem('omr_token');
  } catch {
    return null;
  }
};

export const authFetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
  const token = getAuthToken();
  const headers = new Headers(init.headers || {});

  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const instanceOverride = getActiveInstanceOverride();
  if (instanceOverride && !headers.has('X-Instance-Id')) {
    headers.set('X-Instance-Id', instanceOverride);
  }

  const response = await fetch(input, {
    ...init,
    headers,
  });

  if (response.status === 401) {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!urlStr.includes('/api/auth/login')) {
      window.dispatchEvent(new CustomEvent('omr:unauthorized'));
    }
  }

  return response;
};
