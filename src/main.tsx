import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./ui/styles.css";
import { initTheme } from "./ui/theme";
import { App } from "./ui/App";

initTheme();
// The webview's own zoom is on so touchpad pinch reaches the graph as ctrl+wheel; elsewhere it must not zoom the whole app.
window.addEventListener("wheel", (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
window.addEventListener("keydown", (e) => { if (e.ctrlKey && ["+", "-", "=", "0"].includes(e.key)) e.preventDefault(); });
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
