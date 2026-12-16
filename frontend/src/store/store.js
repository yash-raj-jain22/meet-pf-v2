import { configureStore } from '@reduxjs/toolkit';
import authReducer from './authSlice';
import themeReducer from './themeSlice';
import mediaPrefsReducer from './mediaPrefsSlice';
import meetingReducer from './meetingSlice';

export const store = configureStore({
  reducer: {
    auth: authReducer,
    theme: themeReducer,
    mediaPrefs: mediaPrefsReducer,
    meeting: meetingReducer,
  },
});
