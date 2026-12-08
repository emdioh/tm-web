import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

function resolveVersion(): { version: string; buildTime: string } {
  let pkgVersion = '0.1.0';
  try {
    const pkg = JSON.parse(readFileSync('./package.json', 'utf8')) as {
      version?: string;
    };
    if (pkg.version) pkgVersion = pkg.version;
  } catch {
    // Ignore
  }

  let sha = process.env.GITHUB_SHA?.slice(0, 7) ?? '';
  if (!sha) {
    try {
      sha = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
    } catch {
      sha = '';
    }
  }

  const buildTime = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const version = sha ? `v${pkgVersion} (${sha})` : `v${pkgVersion}`;
  return { version, buildTime };
}

const { version, buildTime } = resolveVersion();

export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __BUILD_TIME__: JSON.stringify(buildTime),
  },
  build: {
    target: 'es2020',
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
