import type { CapacitorConfig } from '@capacitor/cli';

// Example app id — replace with your own. No AdMob ids live here: the Android/iOS
// AdMob *app* id goes into AndroidManifest.xml / Info.plist (Google's sample id during
// development), and ad *unit* ids are never needed in test mode.
const config: CapacitorConfig = {
  appId: 'com.example.brilliance.capgame',
  appName: 'Tap Rush',
  webDir: 'dist',
};

export default config;
