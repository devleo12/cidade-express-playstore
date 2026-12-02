import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { recoverFromStaleFrontend } from "./lib/frontend-recovery";
import { initializeNativeApp } from "./lib/native-app";

initializeNativeApp();

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  recoverFromStaleFrontend(event.payload ?? new Error('Failed to fetch dynamically imported module'));
});

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
