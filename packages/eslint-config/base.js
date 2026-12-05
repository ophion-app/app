import js from '@eslint/js';
import { globalIgnores } from 'eslint/config';
import sonarjs from 'eslint-plugin-sonarjs';

export default [
  globalIgnores(['**/dist/', '**/coverage/'], 'ophion/generated'),
  {
    name: 'ophion/javascript',
    files: ['**/*.{js,mjs,cjs}'],
    extends: [js.configs.recommended],
  },
  sonarjs.configs.recommended,
];
