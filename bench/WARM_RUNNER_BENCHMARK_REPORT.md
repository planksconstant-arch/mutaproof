# Warm Single-Process Runners (Python `pytest` + TypeScript `Vitest`) & Latent-Bug Verification

Reproducible script: [`bench/run-warm-runner-benchmark.ts`](./run-warm-runner-benchmark.ts) · Raw JSON: [`bench/warm-runner-benchmark-results.json`](./warm-runner-benchmark-results.json)

| Benchmark Case | Ecosystem | Faults Evaluated | Cold Subprocess | **Warm In-Memory** | **Speedup** | Warm ms / Fault | Exact Kill Parity |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `pallets/itsdangerous (signer.py)` | `python-pytest` | 20 | 26.66s | **14.33s** | **1.86x** | `716ms` | **100% MATCH** |
| `TypeScript Vitest (pricing.ts)` | `typescript-vitest` | 10 | 38.94s | **13.50s** | **2.88x** | `1350ms` | **100% MATCH** |

## Automated Latent Production-Bug Detection on Unmodified `psf/requests` (`HEAD 3c7baaa`)

- **Proven Production Bugs Automatically Detected & Mechanically Reproduced:** **1**
- `src/requests/utils.py:283 Python 3 `bytes` indexing compared against `str` in `guess_filename()` (AssertionError: str returned None but bytes returned b'<stdin>')`
