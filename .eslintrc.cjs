module.exports = {
  root: true,
  env: {
    browser: true,
    node: true,
    es2021: true,
  },
  extends: ['plugin:vue/vue3-recommended', '@vue/airbnb', 'prettier'],
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
  },
  rules: {
    'no-console': 'off',
    'vue/multi-word-component-names': 'off',
    'max-len': 'off',
    'vue/max-len': 'off',
    'import/no-extraneous-dependencies': ['error', { devDependencies: true }],
    // диалоги с клавиатуры закрывает Esc, а не нажатие на фон
    'vuejs-accessibility/click-events-have-key-events': 'off',
  },
  ignorePatterns: ['dist', 'public'],
  settings: {
    'import/resolver': {
      node: { extensions: ['.js', '.mjs', '.vue', '.json'] },
      alias: {
        map: [
          ['@images', './src/assets/images'],
          ['@', './src'],
        ],
        extensions: ['.js', '.mjs', '.vue', '.json'],
      },
    },
  },
};
