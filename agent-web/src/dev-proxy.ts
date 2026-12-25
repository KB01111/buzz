/** Keep the development API proxy loopback-only even when its port changes. */
export function workspaceProxyTarget(port: string | undefined): string {
  const value = port ?? "4178";
  const parsed = Number(value);
  if (
    !/^\d+$/.test(value) ||
    !Number.isInteger(parsed) ||
    parsed < 1 ||
    parsed > 65535
  ) {
    throw new Error("Invalid workspace server port.");
  }
  return `http://127.0.0.1:${parsed}`;
}
