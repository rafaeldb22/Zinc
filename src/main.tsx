import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./ui/styles.css";
import { initTheme } from "./ui/theme";
import { App } from "./ui/App";

initTheme();
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
