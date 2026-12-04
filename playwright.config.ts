import { defineConfig } from '@playwright/test';

// Two servers: the normal one, and one with tiny limits for the "full", "closed" and autosave tests.
// The main server's log goes to a file, so the confidentiality test can read what it wrote.
// E2E_DOCKER=1 runs both from the image sofa-lobby:test instead of local Node.
const docker = !!process.env.E2E_DOCKER;
const serve = (port: number, env: Record<string, string | number>, log: string) => {
  const vars = Object.entries(env);
  const cmd = docker
    ? `docker run --rm --init --name sofa-e2e-${port} -p ${port}:8080 ${vars.map(([k, v]) => `-e ${k}=${v}`).join(' ')} sofa-lobby:test`
    : `PORT=${port} ${vars.map(([k, v]) => `${k}=${v}`).join(' ')} node server/main.ts`;
  return {
    command: `mkdir -p tests/.tmp && ${docker ? `docker rm -f sofa-e2e-${port} >/dev/null 2>&1; ` : ''}${cmd} > tests/.tmp/${log} 2>&1`,
    url: `http://localhost:${port}/healthz`,
    reuseExistingServer: false,
    timeout: 60_000,
    // docker run passes SIGTERM on to the container; a SIGKILL would leave it running
    gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 10_000 },
  };
};

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  reporter: [['list']],
  // ponytail: no trace screenshots; the canvas animates every frame, so filming it slows parallel runs about fivefold. Turn them on to debug a drawing problem
  use: { trace: { mode: 'retain-on-failure', screenshots: false, snapshots: true } },
  globalSetup: './tests/e2e/global-setup.ts',
  projects: [
    { name: 'e2e', testIgnore: /perf\.spec/ },
    // timings: alone, after the rest, in the Chromium that draws with the graphics card
    { name: 'perf', testMatch: /perf\.spec/, use: { channel: 'chromium' }, dependencies: ['e2e'] },
  ],
  webServer: [
    serve(8790, { MAX_ISLANDS: 500, RATE_BURST: 80, PUBLIC_URL: 'http://localhost:8790' }, 'server.log'),
    serve(8791, { MAX_PLAYERS: 2, ISLAND_EXPIRY_SECONDS: 1, AUTOSAVE_SECONDS: 1 }, 'server-small.log'),
  ],
});
