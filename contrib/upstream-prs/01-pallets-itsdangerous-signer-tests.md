# Upstream Test-Gap PR Draft: `pallets/itsdangerous`

- **Target Repository:** `https://github.com/pallets/itsdangerous` (audited at commit `672971d`)
- **Patch File:** [`01-pallets-itsdangerous-signer-tests.patch`](./01-pallets-itsdangerous-signer-tests.patch)
- **Classification:** **Test coverage gap** (NOT a production code bug in `itsdangerous`; `itsdangerous` handles both paths correctly, but existing unit tests did not assert them).

## PR Title

`tests: cover malformed base64 signature rejection and default/custom Signer salt`

## PR Description

While running diff-scoped AST mutation testing on `src/itsdangerous/signer.py`, two surviving mutants highlighted untested branches in `tests/test_itsdangerous/test_signer.py`:

1. **`src/itsdangerous/signer.py:232` (`except Exception: return False`)** — `test_broken_signature` truncates one byte from a valid signature (`signed[:-1]`), which still decodes cleanly under URL-safe base64 auto-padding. No test supplied an invalid-length base64 payload (such as `b"a"`, where `len % 4 == 1` triggers `BadData` inside `base64_decode(sig)`), so mutating `return False` to `return True` left the entire `pytest` suite passing.
2. **`src/itsdangerous/signer.py:153` (`if salt is not None:`)** — No test asserted the default salt (`b"itsdangerous.Signer"`) vs. an explicit custom salt on `Signer(...)`, so inverting the `is not None` guard left the test suite passing.

This PR adds two small unit tests (`test_malformed_base64_signature` and `test_default_and_custom_salt`) to `tests/test_itsdangerous/test_signer.py`.

## Verification

- Verified clean `git apply` + upstream `pytest tests/test_itsdangerous/test_signer.py` PASS.
- Verified both surviving mutants (`signer.py:153` and `signer.py:232`) are now **killed** (`14/16 -> 16/16`, `87.5% -> 100.0%`).
