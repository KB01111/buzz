import "@fontsource-variable/inter/index.css";
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("Missing workspace root");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
