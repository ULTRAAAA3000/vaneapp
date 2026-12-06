// The same rules the Obsidian community-plugin review runs (eslint-plugin-obsidianmd). Run from the project root: npm run lint
import { defineConfig, globalIgnores } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';

export default defineConfig([
  globalIgnores(['node_modules', 'dist', 'main.js', 'esbuild.config.mjs', 'version-bump.mjs']),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['eslint.config.*'] },
      },
    },
  },
]);
