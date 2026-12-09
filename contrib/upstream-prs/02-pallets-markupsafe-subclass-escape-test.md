# Upstream Test-Gap PR Draft: `pallets/markupsafe`

- **Target Repository:** `https://github.com/pallets/markupsafe` (audited at commit `4e11127`)
- **Patch File:** [`02-pallets-markupsafe-subclass-escape-test.patch`](./02-pallets-markupsafe-subclass-escape-test.patch)
- **Classification:** **Test coverage gap** (NOT a production code bug in `markupsafe`).

## PR Title

`tests: verify Markup.escape preserves subclass type`

## PR Description

While running AST mutation testing on `src/markupsafe/__init__.py`, `Markup.escape()` had an untested branch at line 247:

```python
@classmethod
def escape(cls, s: t.Any, /) -> te.Self:
    rv = escape(s)
    if rv.__class__ is not cls:
        return cls(rv)
    return rv
```

Because existing tests only called `escape(...)` and `Markup.escape(...)` (never a subclass `CustomMarkup.escape(...)`), mutating `is not` to `is` on line 247 left `tests/test_markupsafe.py` 100% green.

This PR adds `test_subclass_escape_preserves_type` to `tests/test_markupsafe.py`.

*(Note on equivalent mutant triage: Conclave also reported a second survivor at `src/markupsafe/__init__.py:230` (`if pos > 0:` -> `if pos >= 0:`). Manual triage confirmed line 230 is a **semantically equivalent mutant** because when `pos == 0`, `parts` is empty and `"".join([value[0:]]) == value`. We intentionally do NOT add artificial tests for equivalent mutants.)*

## Verification

- Verified clean `git apply` + upstream `pytest tests/test_markupsafe.py` PASS.
- Verified the surviving mutant at `__init__.py:247` (`is not -> is`) is now **killed**.
