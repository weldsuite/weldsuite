import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { WeldAppGate, WeldAppProvider } from "@weldsuite/app-sdk/react";
import { LoadingState } from "@weldsuite/app-sdk/ui";
import "@weldsuite/app-sdk/ui/styles.css";
import "./styles.css";
import App from "./App";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <WeldAppProvider
        localDev={import.meta.env.DEV}
        local={{ appCode: "weldcoach" }}
      >
        <WeldAppGate fallback={<LoadingState />}>
          <App />
        </WeldAppGate>
      </WeldAppProvider>
    </StrictMode>,
  );
}
