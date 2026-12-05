import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

// Physical-direction Tailwind utilities are banned: RTL needs logical ones (ms-/me-/ps-/pe-/start-/end-).
const PHYSICAL_CLASS =
  String.raw`(^|[\s:"'\x60])-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r|rounded-tl|rounded-tr|rounded-bl|rounded-br|scroll-ml|scroll-mr|scroll-pl|scroll-pr)-|(^|[\s:"'\x60])(text-left|text-right|float-left|float-right|border-l|border-r|rounded-l|rounded-r)($|[\s"'\x60])`;
const PHYSICAL_MSG = 'Use logical Tailwind utilities (ms-/me-/ps-/pe-/start-/end-/text-start) instead of left/right (PLAN.md §11.7).';

export default tseslint.config(
  // .claude/** holds agent worktrees (whole repo copies with their own tsconfig).
  { ignores: ['dist', 'coverage', 'playwright-report', 'test-results', '.claude/**'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.strict],
    files: ['**/*.{ts,tsx}'],
    languageOptions: { ecmaVersion: 2023, globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      'no-restricted-syntax': [
        'error',
        { selector: `Literal[value=/${PHYSICAL_CLASS}/]`, message: PHYSICAL_MSG },
        { selector: `TemplateElement[value.raw=/${PHYSICAL_CLASS}/]`, message: PHYSICAL_MSG },
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'Never render HTML from data (PLAN.md §7.5).' },
      ],
    },
  },
);
