# tests

Tests that check the whole system. Each package also has its own tests in `packages/<name>/test/`.

| Folder | What it is |
| --- | --- |
| `phase-gates/` | One pass/fail test per phase (`phase-0-gate.ts`, `phase-1-gate.ts`, ...). A phase is only done when its gate passes. |
