import { createSlice } from '@reduxjs/toolkit';

const STORAGE_KEY = 'meridian_media_prefs';

function loadSaved() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

const saved = loadSaved();

const initialState = {
  preferredMicId: saved.preferredMicId || '',
  preferredCamId: saved.preferredCamId || '',
  preferredSpeakerId: saved.preferredSpeakerId || '',
  micMuted: saved.micMuted ?? false,
  camOff: saved.camOff ?? false,
  mirrorVideo: saved.mirrorVideo ?? true,
  backgroundEffect: saved.backgroundEffect || 'none', // 'none' | 'blur' | 'virtual'
  virtualBackgroundId: saved.virtualBackgroundId || 'studio-blue',
  videoQuality: saved.videoQuality || 'auto', // 'auto' | 'low' | 'standard' | 'hd' | 'full_hd'
  frameRate: saved.frameRate || 30,
  optimizationMode: saved.optimizationMode || 'adaptive', // 'adaptive' | 'prefer_quality' | 'prefer_stability'
  bandwidthSaver: saved.bandwidthSaver ?? false,
  aspectRatio: saved.aspectRatio || 'cover', // 'cover' | 'contain'
  lowLightEnhance: saved.lowLightEnhance ?? false,
  noiseSuppression: saved.noiseSuppression ?? true,
  noiseSuppressionLevel: saved.noiseSuppressionLevel || (saved.noiseSuppression === false ? 'off' : 'standard'), // 'off' | 'standard' | 'strong'
  echoCancellation: saved.echoCancellation ?? true,
  autoGainControl: saved.autoGainControl ?? true,
  originalSound: saved.originalSound ?? false,
  pushToTalk: saved.pushToTalk ?? false,
  autoPipOnTabSwitch: saved.autoPipOnTabSwitch ?? false,
  screenShareContentHint: saved.screenShareContentHint || 'clarity', // 'clarity' | 'motion' | 'low_bandwidth'
  screenShareLayout: saved.screenShareLayout || 'screen_beside_pinned', // 'screen_beside_pinned' | 'pinned_beside_screen' | 'screen_with_overlay' | 'screen_only'
  captionsEnabled: saved.captionsEnabled ?? false,
  captionLanguage: saved.captionLanguage || 'en-US',
  captionFontSize: saved.captionFontSize || 'md', // 'sm' | 'md' | 'lg'
  captionContrast: saved.captionContrast || 'dark', // 'dark' | 'high' | 'light'
  captionPosition: saved.captionPosition || 'bottom', // 'bottom' | 'top'
  blurIntensity: typeof saved.blurIntensity === 'number' ? saved.blurIntensity : 14,
};

const mediaPrefsSlice = createSlice({
  name: 'mediaPrefs',
  initialState,
  reducers: {
    updateMediaPrefs(state, action) {
      Object.assign(state, action.payload);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch {
        // ignore storage quota errors
      }
    },
  },
});

export const { updateMediaPrefs } = mediaPrefsSlice.actions;
export default mediaPrefsSlice.reducer;
