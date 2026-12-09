# Bug Report & Fix: `jmespath/jmespath.py` — `contains()` Crashes With `TypeError` on `(string, non-string)` and Conflates `bool`/`int`

- **Repository:** `https://github.com/jmespath/jmespath.py` (~180M+ downloads/month; powers AWS CLI & `boto3`)
- **Verified Unfixed On:** `HEAD` commit `2812594` (`2026-01-22`)
- **Affected Code:** `jmespath/functions.py:213-215` (`_func_contains`)
- **Classification:** **Genuine unfixed production code bug** (unhandled `TypeError` crash + JMESPath spec violation)

## Root Cause

```python
@signature({'types': ['array', 'string']}, {'types': []})
def _func_contains(self, subject, search):
    return search in subject
```

1. **Unhandled `TypeError` crash:** The signature allows `subject` to be a `string` and `search` to be any JSON type (`types: []`). When `subject` is a `str` and `search` is a non-string (e.g., `123`, `None`, `True`, `[]`), Python raises `TypeError: 'in <string>' requires string as left operand, not int`. Per the JMESPath specification, `contains` must return `False` when `search` is not a string substring of `subject`.
2. **Bool/int type confusion:** When `subject` is an `array`, Python's `in` operator uses Python equality where `1 == True` and `0 == False`. Thus `contains([true], 1)` and `contains([0], false)` return `True`, contradicting JMESPath's own equality semantics (`jmespath.search('`1` == `true`', {}) == False` in `jmespath/visitor.py:8-35`).

## Minimal Reproduction (on `HEAD 2812594`)

```python
import jmespath

# 1. Crashes with TypeError instead of returning False:
jmespath.search('contains(a, `123`)', {'a': 'foobar'})

# 2. Returns True despite JMESPath treating 1 != true and 0 != false:
assert jmespath.search('contains(`[true]`, `1`)', {}) is False   # FAILS -> returns True!
assert jmespath.search('contains(`[0]`, `false`)', {}) is False  # FAILS -> returns True!
```

## Fix & Verification

See [`02-jmespath-contains-crash-and-bool-confusion.patch`](./02-jmespath-contains-crash-and-bool-confusion.patch) (includes fix + unit tests in `tests/test_functions.py`).
Verified against upstream `HEAD 2812594`: full upstream `pytest tests` suite (including official JMESPath compliance suite) PASSES 100% (`993 passed, 1 skipped`).
