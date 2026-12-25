import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { workspaceProxyTarget } from "./src/dev-proxy.ts";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "BUZZ_WORKSPACE_PORT");
  const port =
    process.env.BUZZ_WORKSPACE_PORT ??
    env.BUZZ_WORKSPACE_PORT ??
    process.env.PORT;
  return {
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      port: 5178,
      strictPort: true,
      proxy: {
        "/api": { target: workspaceProxyTarget(port), changeOrigin: false },
      },
    },
  };
});
