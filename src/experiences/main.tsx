import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-500.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import '../styles/visionos.css';
import './glass.css';
import { ErrorBoundary } from '../components/shell/ErrorBoundary';
import { SpatialExperiencesApp } from './SpatialExperiencesApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <SpatialExperiencesApp />
    </ErrorBoundary>
  </React.StrictMode>
);
