import featureSliced from '@conarti/eslint-plugin-feature-sliced';
import expo from 'eslint-config-expo/flat.js';
import { defineConfig, globalIgnores } from 'eslint/config';
import base from '@ophion/eslint-config';
import { fileURLToPath } from 'node:url';

const tsconfig = fileURLToPath(new URL('./tsconfig.json', import.meta.url));

export default defineConfig(
  base,
  expo,
  globalIgnores(['.expo/', 'expo-env.d.ts'], 'ophion/expo-generated'),
  {
    name: 'ophion/app-source',
    files: ['src/**/*.{js,jsx,ts,tsx}'],
    extends: [featureSliced({ sortImports: false })],
    settings: { 'import/resolver': { typescript: { project: tsconfig } } },
  },
  {
    name: 'ophion/unistyles-augmentation',
    files: ['src/app/styles/unistyles.ts'],
    // Unistyles merges these interfaces to infer app themes and breakpoints.
    rules: { '@typescript-eslint/no-empty-object-type': 'off' },
  },
);
