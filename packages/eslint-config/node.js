import globals from 'globals';

export default [
  {
    name: 'ophion/node',
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    name: 'ophion/node-commonjs',
    files: ['**/*.cjs'],
    languageOptions: { globals: globals.node },
  },
];
