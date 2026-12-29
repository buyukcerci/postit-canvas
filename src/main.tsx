import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import { App } from "./App";
import { keepBrowserOut } from "./browser";
import { openBoard } from "./storage/session";
import "./styles.css";

keepBrowserOut();
void openBoard();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
