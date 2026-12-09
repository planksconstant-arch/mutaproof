# Bug Report & Fix: `jmespath/jmespath.py` — Mixed Number/String Order Comparison Crashes With Unhandled `TypeError`

- **Repository:** `https://github.com/jmespath/jmespath.py`
- **Verified Unfixed On:** `HEAD` commit `2812594` (`2026-01-22`)
- **Affected Code:** `jmespath/visitor.py:152-158` (`TreeInterpreter.visit_comparator`)
- **Classification:** **Genuine unfixed production code bug** (unhandled `TypeError` crash on mixed-type JSON data)

## Root Cause

```python
left = self.visit(node['children'][0], value)
right = self.visit(node['children'][1], value)
num_types = (int, float)
if not (_is_comparable(left) and _is_comparable(right)):
    return None
return comparator_func(left, right)
```

Because `_is_comparable(x)` returns `True` for **both** numbers and strings, comparing a number against a string (very common in heterogeneous JSON arrays such as `[?version > '2']` when one record has integer `version: 1`) passes the guard and invokes `operator.lt(1, '2')`, crashing Python 3 with an unhandled `TypeError` instead of returning `None` as specified for incompatible types.

## Minimal Reproduction (on `HEAD 2812594`)

```python
import jmespath

# Crashes with TypeError: '<' not supported between instances of 'int' and 'str'
assert jmespath.search('a < b', {'a': 1, 'b': '2'}) is None
```

## Fix & Verification

See [`03-jmespath-mixed-order-comparison-crash.patch`](./03-jmespath-mixed-order-comparison-crash.patch) (includes fix + unit tests in `tests/test_search.py`): requires both operands to be actual numbers OR both strings (returning `None` on type mismatch, preserving string-to-string order comparison compatibility).
Verified against upstream `HEAD 2812594`: full upstream `pytest tests` suite (including official JMESPath compliance suite) PASSES 100% (`992 passed, 1 skipped`).
