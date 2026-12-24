import neostandard from 'neostandard'

export default [
  ...neostandard({
    env: ['node', 'vitest'],
    ignores: [...neostandard.resolveIgnoresFromGitignore()],
    noJsx: true,
    noStyle: true
  }),
  {
    rules: {
      // SonarCloud (javascript:S121) requires braces on every control
      // statement body; neostandard's base config does not enforce this.
      curly: ['error', 'all'],
      // RA-941: the date-fns barrels load hundreds of modules (~1 s per
      // vitest worker, every test file re-imports the server graph).
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'date-fns',
              message:
                "Import each function from its own path, e.g. 'date-fns/format'."
            },
            {
              name: 'date-fns/locale',
              message:
                "Import each locale from its own path, e.g. 'date-fns/locale/cy'."
            }
          ]
        }
      ]
    }
  }
]
