import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { signInFromFragment } from "./api";
import { App } from "./App";
import "./styles.css";

async function boot() {
  await signInFromFragment().catch(() => undefined);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
void boot();
