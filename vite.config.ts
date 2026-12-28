import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const ezTreeSrc = fileURLToPath(new URL('./node_modules/@dgreenheck/ez-tree/src/lib/', import.meta.url));
const ezTreeTextures = fileURLToPath(new URL('./src/world/ezTreeTextures.ts', import.meta.url));

/**
 * ez-tree's published bundle inlines every bark and leaf texture (~4 MB of
 * base64 JS). Build it from its source instead and swap its texture module
 * for ours, which loads only the few images BloomTap uses, as files.
 */
function ezTreeFromSource(): Plugin {
  return {
    name: 'ez-tree-from-source',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === '@dgreenheck/ez-tree') return ezTreeSrc + 'index.js';
      if (importer && importer.startsWith(ezTreeSrc) && /^\.\/textures(\.js)?$/.test(source)) return ezTreeTextures;
      return null;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [ezTreeFromSource()],
  build: { chunkSizeWarningLimit: 800, assetsInlineLimit: 0 },
});
