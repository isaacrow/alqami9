import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/shell/ErrorBoundary';
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-500.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import './styles/visionos.css';
import './experiences/glass.css';
import { startMuseumMode } from './utils/museumMode';

// ?museum=kiosk / visitor: a museum's shared device or a visitor's phone (src/utils/museumMode.ts).
startMuseumMode();

// ?camera=<id>: this phone is the camera of ALQAMI on a PC (src/remoteCam); nothing else of the app is loaded.
const cameraFor = new URLSearchParams(location.search).get('camera');
const PhoneCameraPage = lazy(() => import('./remoteCam/PhoneCameraPage'));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {cameraFor ? (
      <Suspense fallback={null}>
        <PhoneCameraPage hostId={cameraFor} />
      </Suspense>
    ) : (
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    )}
  </React.StrictMode>
);

// Offline support (public/sw.js): the app, Moon records, covers and the recognition model stay usable without signal.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}
