import { createRoot } from "react-dom/client";
import { NockApp } from "../../src/components/nock/nock-app";
import "../../src/styles.css";

type PhoneBridge = {
  mesh?: (path: string, method: string, body: string) => string;
};

const bridge = (window as Window & { NockBridge?: PhoneBridge }).NockBridge;
if (bridge?.mesh) {
  const native = window.fetch.bind(window);
  const mesh = bridge.mesh.bind(bridge);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("/api/")) return native(input, init);
    const method = (init?.method || "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : "";
    const raw = mesh(url, method, body);
    const split = raw.indexOf("\n");
    const status = Number(split >= 0 ? raw.slice(0, split) : raw);
    const text = split >= 0 ? raw.slice(split + 1) : "";
    return Promise.resolve(
      new Response(text, {
        status: Number.isFinite(status) ? status : 502,
        headers: { "content-type": "application/json" },
      }),
    );
  };
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<NockApp />);
