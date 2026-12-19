import { defineConfig } from 'vite';

// Fixed port so it matches the Maps key's website restriction (http://localhost:5180/*).
export default defineConfig({
  server: { port: 5180, strictPort: true },
  preview: { port: 5180, strictPort: true },
});
