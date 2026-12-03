import { execSync } from 'node:child_process';

// The browser tests run against a fresh build of the game page.
export default function setup() {
  if (!process.env.SKIP_BUILD && !process.env.E2E_DOCKER) execSync('npx vite build', { stdio: 'inherit' });
}
