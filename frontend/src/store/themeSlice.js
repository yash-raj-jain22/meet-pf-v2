import { createSlice } from '@reduxjs/toolkit';

const savedTheme = localStorage.getItem('meridian_theme') || 'light';
const savedReducedMotion = localStorage.getItem('meridian_reduced_motion') === 'true';

export function resolveEffectiveTheme(preference) {
  if (preference === 'system') {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return preference === 'dark' ? 'dark' : 'light';
}

export function applyThemeToDom(preference, reducedMotion) {
  const effective = resolveEffectiveTheme(preference);
  document.documentElement.setAttribute('data-theme', effective);
  document.documentElement.setAttribute('data-reduced-motion', String(Boolean(reducedMotion)));
}

const themeSlice = createSlice({
  name: 'theme',
  initialState: {
    preference: savedTheme,
    effective: resolveEffectiveTheme(savedTheme),
    reducedMotion: savedReducedMotion,
  },
  reducers: {
    setThemePreference(state, action) {
      state.preference = action.payload;
      state.effective = resolveEffectiveTheme(action.payload);
      localStorage.setItem('meridian_theme', action.payload);
      applyThemeToDom(state.preference, state.reducedMotion);
    },
    syncSystemTheme(state) {
      state.effective = resolveEffectiveTheme(state.preference);
      applyThemeToDom(state.preference, state.reducedMotion);
    },
    setReducedMotion(state, action) {
      state.reducedMotion = Boolean(action.payload);
      localStorage.setItem('meridian_reduced_motion', String(state.reducedMotion));
      applyThemeToDom(state.preference, state.reducedMotion);
    },
  },
});

export const { setThemePreference, syncSystemTheme, setReducedMotion } = themeSlice.actions;
export default themeSlice.reducer;
