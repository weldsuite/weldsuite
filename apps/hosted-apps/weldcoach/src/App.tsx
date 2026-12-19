import { useWeldApp } from "@weldsuite/app-sdk/react";
import { CoachProvider } from "./coach";
import { ClientFormPage } from "./pages/ClientFormPage";
import { ClientPage } from "./pages/ClientPage";
import { ClientsPage } from "./pages/ClientsPage";
import { PlansPage } from "./pages/PlansPage";
import { UnpaidPage } from "./pages/UnpaidPage";

/** The page for an app-relative path (the platform keeps it in its URL). */
function Route({ path }: Readonly<{ path: string }>) {
  const segments = path.split("/").filter(Boolean);
  const [first, second, third] = segments;
  if (first === "unpaid") return <UnpaidPage />;
  if (first === "plans") return <PlansPage />;
  if (first === "clients" && second === "new") return <ClientFormPage />;
  if (first === "clients" && second && third === "edit")
    return <ClientFormPage key={second} id={decodeURIComponent(second)} />;
  if (first === "clients" && second)
    return <ClientPage key={second} id={decodeURIComponent(second)} />;
  return <ClientsPage />;
}

export default function App() {
  const { path } = useWeldApp();
  return (
    <CoachProvider>
      <Route path={path || "/"} />
    </CoachProvider>
  );
}
