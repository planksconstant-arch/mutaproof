# Conclave v3 Wild Multi-Repo Torture Suite (`conclave-diff.cjs`)

Executed using the **actual self-contained zero-dependency bundle** (`packages/check-diff/dist/conclave-diff.cjs`) with zero LLM keys required.

| Target Repo | Ecosystem | Runner Mode | Proven Bugs | Inline PR Comments | Time | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `psf/requests (HEAD 3c7baaa)` | Python / pytest (real OSS) | `warm-pytest` | **1** | 3 | `23.37s` | **PASS — caught real unfixed bytes bug** |
| `jmespath/jmespath.py (HEAD 2812594)` | Python / pytest (real OSS) | `warm-pytest` | **1** | 1 | `15.03s` | **PASS — caught real unfixed TypeError crash** |
| `pallets/itsdangerous (HEAD 672971d)` | Python / pytest (real OSS clean module) | `subprocess` | **0** | 1 | `11.54s` | **PASS — 0 false-positive bugs (caught 1 real untested BadData raise)** |
| `Async DI TS Middleware (+ E2E decoy)` | TypeScript / node --test (auto-detected) | `auto-import-sliced` | **1** | 1 | `4.32s` | **PASS — skipped E2E, auto-stubbed DI, caught async crash** |
| `Git PR Differential Regression (toSlug)` | TypeScript / git diff HEAD (zero-config) | `differential-jittest` | **1** | 1 | `4.95s` | **PASS — caught Dodgy-Diff regression (base OK -> PR crash)** |
