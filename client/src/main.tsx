import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";
import { spaceView } from "./spaceTarget";
import { applyBackground, applyTheme, readBackground, readThemePreference, resolveTheme, systemPrefersDark } from "./theme";
import { Widget } from "./Widget";

const queryClient = new QueryClient();

// Apply the theme before the first paint so the sign-in screen never
// flashes the wrong theme. Skipped in the widget view — there the host
// paints the surface and sets data-theme itself.
if (spaceView !== "widget") {
  applyTheme(resolveTheme(readThemePreference(), systemPrefersDark()));
  applyBackground(readBackground());
}

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        {spaceView === "widget" ? <Widget /> : <App />}
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
