// Reads settings from Vite env vars (see .env.example). Values in .env.local are
// baked into the built JS, which is expected: a Maps browser key is protected by
// its website restriction, and a Firebase web config is not a secret.
const env = import.meta.env;

export const config = {
  mapsKey: env.VITE_GOOGLE_MAPS_API_KEY || '',
  firebase: env.VITE_FIREBASE_DATABASE_URL
    ? {
        apiKey: env.VITE_FIREBASE_API_KEY,
        authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
        databaseURL: env.VITE_FIREBASE_DATABASE_URL,
        projectId: env.VITE_FIREBASE_PROJECT_ID,
        appId: env.VITE_FIREBASE_APP_ID,
      }
    : null,
};

// ?practice forces the no-key practice world even when a key is set (handy for testing).
const params = new URLSearchParams(location.search);
export const usePractice = !config.mapsKey || params.has('practice');
export const useLocalRooms = !config.firebase || params.has('local');
