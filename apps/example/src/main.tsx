import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import "./styles.css";
// Ombre's name is written in Fraunces, soft and wonky, as on the documentation.
import "@fontsource-variable/fraunces/full.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
