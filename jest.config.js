/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testTimeout: 30000,
  setupFiles: ['<rootDir>/test/setup-env.ts'],
  coverageDirectory: 'coverage',
  collectCoverageFrom: ['src/modules/**/*.ts', 'src/shared/**/*.ts'],
  transform: {
    // allowJs so the same transform can down-level `jose`, which ships ESM only.
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: { allowJs: true, checkJs: false } }],
  },
  // Everything in node_modules is skipped by default, but Jest's CommonJS
  // runtime cannot require an ES module — these ship ESM only, so they have to
  // go through the transform too.
  transformIgnorePatterns: [
    '/node_modules/(?!(jose|htmlparser2|domhandler|domutils|dom-serializer|domelementtype|entities|parse-srcset)/)',
  ],
};
