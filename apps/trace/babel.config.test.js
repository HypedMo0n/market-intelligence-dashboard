/**
 * Babel config used only by the `unit` and `integration` Jest projects.
 * Plain TypeScript → CommonJS with no React Native transform, so the domain
 * layer runs under Node exactly as it would in an Edge Function.
 */
module.exports = {
  presets: [
    ['@babel/preset-env', { targets: { node: 'current' } }],
    ['@babel/preset-typescript', { onlyRemoveTypeImports: true }],
  ],
};
