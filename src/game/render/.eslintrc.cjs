// Правила для кода рендера: математика и шейдеры, общие запреты сайта тут только мешают
module.exports = {
  rules: {
    'no-bitwise': 'off',
    'no-plusplus': 'off',
    'no-continue': 'off',
    'no-param-reassign': 'off',
    'no-mixed-operators': 'off',
    'no-nested-ternary': 'off',
    'no-multi-assign': 'off',
    'no-restricted-syntax': 'off',
    'no-use-before-define': ['error', { functions: false }],
    'no-underscore-dangle': 'off',
    'import/prefer-default-export': 'off',
    'import/extensions': 'off',
    'import/no-unresolved': [
      'error',
      { ignore: ['\\?raw$', '\\?url$', '^three/addons/'] },
    ],
    'max-classes-per-file': 'off',
    'lines-between-class-members': 'off',
    'class-methods-use-this': 'off',
    'no-await-in-loop': 'off',
  },
};
