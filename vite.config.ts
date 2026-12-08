import { defineConfig, loadEnv, type PluginOption } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const bookgraphTarget =
    env.BOOKGRAPH_PROXY_TARGET ||
    env.VITE_BOOKGRAPH_PROXY_TARGET ||
    "http://127.0.0.1:8088";
  const supabaseTarget =
    env.SUPABASE_PROXY_TARGET ||
    env.VITE_SUPABASE_PROXY_TARGET ||
    "http://127.0.0.1:54321";
  const sandboxTarget =
    env.SANDBOX_PROXY_TARGET ||
    env.VITE_SANDBOX_PROXY_TARGET ||
    "http://127.0.0.1:5010";

  const proxy = {
    "/bg-api": {
      target: bookgraphTarget,
      changeOrigin: true,
      rewrite: (p: string) => p.replace(/^\/bg-api/, ""),
    },
    "/sb": {
      target: supabaseTarget,
      changeOrigin: true,
      rewrite: (p: string) => p.replace(/^\/sb/, ""),
    },
    "/sandbox-api": {
      target: sandboxTarget,
      changeOrigin: true,
      rewrite: (p: string) => p.replace(/^\/sandbox-api/, "/api"),
    },
  };

  return {
    server: {
      host: true,
      port: 3333,
      strictPort: true,
      open: false,
      proxy,
    },
    preview: {
      host: true,
      port: 3333,
      strictPort: true,
      proxy,
    },
    build: {
      // Route-level React.lazy already splits pages. Avoid aggressive manualChunks:
      // splitting react/radix/vendor into separate buckets created circular chunks
      // ("Cannot access 'q' before initialization") and a blank #root.
      target: "es2020",
      cssCodeSplit: true,
      sourcemap: false,
      chunkSizeWarningLimit: 900,
    },
    plugins: [react()] as PluginOption[],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  };
});
