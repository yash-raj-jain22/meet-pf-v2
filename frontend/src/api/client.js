import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api/v1';

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 20000,
});

export function getStoredMeetingToken(code) {
  if (!code) return sessionStorage.getItem('meridian_active_meeting_token') || '';
  return (
    sessionStorage.getItem(`meridian_meeting_token_${code}`) ||
    sessionStorage.getItem('meridian_active_meeting_token') ||
    ''
  );
}

export function setStoredMeetingToken(code, token) {
  if (token) {
    sessionStorage.setItem(`meridian_meeting_token_${code}`, token);
    sessionStorage.setItem('meridian_active_meeting_token', token);
  }
}

export function clearStoredMeetingToken(code) {
  if (code) sessionStorage.removeItem(`meridian_meeting_token_${code}`);
  sessionStorage.removeItem('meridian_active_meeting_token');
}

api.interceptors.request.use((config) => {
  const token = config.headers?.['X-Meeting-Token'] || sessionStorage.getItem('meridian_active_meeting_token');
  if (token && !config.headers['X-Meeting-Token']) {
    config.headers['X-Meeting-Token'] = token;
  }
  return config;
});

let refreshPromise = null;

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;
    const url = originalRequest?.url || '';

    const skipRefresh =
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/refresh') ||
      url.includes('/auth/2fa/verify-login');

    if (status === 401 && !originalRequest._retry && !skipRefresh) {
      originalRequest._retry = true;
      try {
        if (!refreshPromise) {
          refreshPromise = api.post('/auth/refresh').finally(() => {
            refreshPromise = null;
          });
        }
        await refreshPromise;
        return api(originalRequest);
      } catch {
        return Promise.reject(error);
      }
    }
    return Promise.reject(error);
  }
);

export function getApiErrorMessage(err, fallback = 'Something went wrong') {
  return err?.response?.data?.error?.message || err?.message || fallback;
}
