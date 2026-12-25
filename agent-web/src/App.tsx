import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createDemoApi, createLiveApi } from "./api.ts";
import type { Mode, WorkspaceApi } from "./contracts.ts";
import Workspace from "./ui/Workspace.tsx";

export default function App() {
  const demo = useMemo(createDemoApi, []);
  const [mode, setMode] = useState<Mode>("demo");
  const [liveApi, setLiveApi] = useState<WorkspaceApi | null>(null);
  const [showConnect, setShowConnect] = useState(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);

  useEffect(() => {
    if (showConnect && dialog.current && !dialog.current.open)
      dialog.current.showModal();
  }, [showConnect]);

  function closeConnect() {
    generation.current++;
    dialog.current?.close();
    setShowConnect(false);
    setToken("");
    setError("");
    setBusy(false);
  }

  function disconnect() {
    closeConnect();
    setLiveApi(null);
    setMode("demo");
  }

  function changeMode(next: Mode) {
    if (next === "demo") {
      disconnect();
    } else if (mode !== "live") {
      setShowConnect(true);
    }
  }

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !token.trim()) return;
    const attempt = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const api = createLiveApi(token.trim());
      await api.getSnapshot();
      if (attempt !== generation.current) return;
      setLiveApi(api);
      setMode("live");
      closeConnect();
    } catch (failure) {
      if (attempt !== generation.current) return;
      setError(
        failure instanceof Error
          ? failure.message
          : "The bridge could not be verified.",
      );
      setBusy(false);
    }
  }

  return (
    <>
      <Workspace
        key={mode}
        api={liveApi ?? demo}
        mode={mode}
        onModeChange={changeMode}
        onDisconnect={disconnect}
      />
      {showConnect && (
        <dialog
          ref={dialog}
          className="connection-dialog"
          aria-labelledby="connection-dialog-title"
          onCancel={(event) => {
            event.preventDefault();
            closeConnect();
          }}
        >
          <form onSubmit={connect}>
            <h2 id="connection-dialog-title">Connect to your handoff bridge</h2>
            <p>
              Use your server-configured workspace token to verify the bridge
              and its delegated identity. Connecting does not wake or sign in to
              your agents.
            </p>
            <label htmlFor="owner-token">Workspace owner token</label>
            <input
              id="owner-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              required
              disabled={busy}
            />
            {error && (
              <p role="alert" className="connect-error">
                {error}
              </p>
            )}
            <div className="connect-actions">
              <button type="button" onClick={closeConnect}>
                Cancel
              </button>
              <button type="submit" disabled={busy || !token.trim()}>
                {busy ? "Verifying…" : "Connect"}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}
