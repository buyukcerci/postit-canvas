import { ReactFlowProvider } from "@xyflow/react";
import { Canvas } from "./canvas/Canvas";
import { useApp } from "./state/store";
import { CannotOpen } from "./ui/CannotOpen";
import { CloseQuestion } from "./ui/CloseQuestion";
import { FormatBar } from "./ui/FormatBar";
import { Help } from "./ui/Help";
import { ImportQuestion } from "./ui/ImportQuestion";
import { LargePhoto } from "./ui/LargePhoto";
import { LeavingAfterPhotos } from "./ui/LeavingAfterPhotos";
import { Messages } from "./ui/Messages";
import { SelectionBar } from "./ui/SelectionBar";
import { SettingsDialog } from "./ui/SettingsDialog";
import { Sidebar } from "./ui/Sidebar";
import { Toast } from "./ui/Toast";
import { Toolbar } from "./ui/Toolbar";
import { TrayExplanation } from "./ui/TrayExplanation";
import { useShortcuts } from "./ui/useShortcuts";

export function App() {
  const phase = useApp((state) => state.phase);
  if (phase.status === "loading") return <main className="app" aria-busy />;
  if (phase.status !== "ready") return <CannotOpen problem={phase} />;
  return (
    <ReactFlowProvider>
      <Desk />
    </ReactFlowProvider>
  );
}

function Desk() {
  useShortcuts();
  return (
    <main className="app">
      <Toolbar />
      <Messages />
      <div className="workspace">
        <Sidebar />
        <div className="stage">
          <Canvas />
          <SelectionBar />
          <FormatBar />
          <Toast />
        </div>
      </div>
      <Help />
      <SettingsDialog />
      <LargePhoto />
      <ImportQuestion />
      <TrayExplanation />
      <LeavingAfterPhotos />
      <CloseQuestion />
    </main>
  );
}
