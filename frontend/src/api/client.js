import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api/v1';
export { API_BASE_URL };
const ACCESS_TOKEN_KEY = 'meridian_access_token';
const REFRESH_TOKEN_KEY = 'meridian_refresh_token';

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 20000,
});

export function getStoredAccessToken() {
  try {
    return localStorage.getItem(ACCESS_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredAccessToken(token) {
  try {
    if (token) {
      localStorage.setItem(ACCESS_TOKEN_KEY, token);
    }
  } catch {
    // ignore storage failures
  }
}

export function getStoredRefreshToken() {
  try {
    return localStorage.getItem(REFRESH_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredRefreshToken(token) {
  try {
    if (token) {
      localStorage.setItem(REFRESH_TOKEN_KEY, token);
    }
  } catch {
    // ignore storage failures
  }
}

export function setStoredAuthTokens({ accessToken, refreshToken } = {}) {
  if (accessToken) setStoredAccessToken(accessToken);
  if (refreshToken) setStoredRefreshToken(refreshToken);
}

export function clearStoredAccessToken() {
  try {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function clearStoredAuthTokens() {
  clearStoredAccessToken();
}

export function getStoredMeetingToken(code) {
  if (!code) return '';
  return sessionStorage.getItem(`meridian_meeting_token_${code}`) || '';
}

export function setStoredMeetingToken(code, token) {
  if (token && code) {
    sessionStorage.setItem(`meridian_meeting_token_${code}`, token);
  }
}

export function clearStoredMeetingToken(code) {
  if (code) sessionStorage.removeItem(`meridian_meeting_token_${code}`);
}

function extractMeetingCodeFromUrl(url = '') {
  const match = String(url).match(/\/meetings\/([a-z0-9-]+)(?:\/|$)/i);
  if (!match) return '';
  const candidate = match[1].toLowerCase();
  if (candidate === 'history' || candidate === 'lookup') return '';
  return candidate;
}

api.interceptors.request.use((config) => {
  const accessToken = getStoredAccessToken();
  const refreshToken = getStoredRefreshToken();
  if (accessToken) {
    if (!config.headers.Authorization) {
      config.headers.Authorization = `Bearer ${accessToken}`;
    }
  }
  if (accessToken || refreshToken) {
    config.headers['X-Auth-Expected'] = '1';
  }
  const reqUrl = String(config.url || '');
  if (
    refreshToken &&
    (reqUrl.includes('/auth/refresh') ||
      reqUrl.includes('/auth/logout') ||
      reqUrl.includes('/auth/sessions') ||
      reqUrl.includes('/auth/password'))
  ) {
    config.headers['X-Refresh-Token'] = refreshToken;
  }

  if (!config.headers['X-Meeting-Token']) {
    const codeFromUrl = extractMeetingCodeFromUrl(config.url);
    const bodyCode = config.data && typeof config.data === 'object' ? config.data.meetingCode : '';
    const targetCode = codeFromUrl || bodyCode;
    if (targetCode) {
      const scopedMeetingToken = getStoredMeetingToken(targetCode);
      if (scopedMeetingToken) {
        config.headers['X-Meeting-Token'] = scopedMeetingToken;
      }
    }
  }

  return config;
});

let refreshPromise = null;

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;
    const errCode = error.response?.data?.error?.code;
    const url = originalRequest?.url || '';

    const skipRefresh =
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/refresh') ||
      url.includes('/auth/logout') ||
      url.includes('/auth/2fa/verify-login');

    const hasSessionCredentials = Boolean(
      getStoredAccessToken() || getStoredRefreshToken() || errCode === 'TOKEN_EXPIRED'
    );

    if (
      status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !skipRefresh &&
      hasSessionCredentials
    ) {
      originalRequest._retry = true;
      try {
        if (!refreshPromise) {
          refreshPromise = api
            .post('/auth/refresh')
            .then((res) => {
              const newAccess = res?.data?.data?.accessToken;
              const newRefresh = res?.data?.data?.refreshToken;
              setStoredAuthTokens({ accessToken: newAccess, refreshToken: newRefresh });
              return res;
            })
            .finally(() => {
              refreshPromise = null;
            });
        }
        await refreshPromise;
        const freshToken = getStoredAccessToken();
        if (freshToken) {
          originalRequest.headers.Authorization = `Bearer ${freshToken}`;
        }
        return api(originalRequest);
      } catch {
        clearStoredAuthTokens();
        return Promise.reject(error);
      }
    }
    return Promise.reject(error);
  }
);

export function getApiErrorMessage(err, fallback = 'Something went wrong') {
  return err?.response?.data?.error?.message || err?.message || fallback;
}
