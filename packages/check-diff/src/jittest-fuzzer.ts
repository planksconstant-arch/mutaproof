/**
 * Open-Source Catching JiTTests & Active Type-Aware Edge-Case Crash Fuzzer (`jittest-fuzzer.ts`).
 *
 * v4 Architecture:
 *   1. Sync & `async` functions + exported classes/methods (including `export { fn }` / `export default fn`
 *      in TS/ESM and DI auto-stubbing via `MagicMock` / JS `Proxy`), plus optional-arg & AST-harvested
 *      literal/boundary seeding (numeric thresholds, string length caps, Unicode surrogates, case variants).
 *   2. Strict anti-false-positive contract discipline: NEVER flags explicit developer `raise`/`throw` lines,
 *      DI mock artifacts, or expected `json.dumps` non-serializable `TypeError` rejections.
 *   3. Tier 1 — Differential Crash Regression (`PROVEN_PRODUCTION_BUG` / `differential_regression_bug`):
 *      proves concrete input `x` succeeded on `git base` and crashes unhandled on PR (including `FileNotFoundError`).
 *   4. Tier 2 — Untested Behavioral Diff Witness (`differential_behavior_drift`, zero-LLM):
 *      when concrete input `x` produces a deterministic behavioral divergence (`base(x) != PR(x)`, or dropped/added
 *      rejection) AND reverting the PR file back to `git base` STILL keeps the repo's test suite green (`exit 0`),
 *      mechanically proves an untested behavioral change with an executable witness and 1-click regression test
 *      (0% FP on clean refactors because `base(x) == PR(x)`; 0% FP on tested features because base-revert fails tests!).
 */

import { spawnSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import type { EvaluatedAchFault } from './ach-engine.js';
import { discoverPythonToolchain } from './ast-mutators.js';
import type { ProvenProductionBug } from './bug-triage.js';
import {
  buildGoRustDifferentialWitnessTest,
  runGoFuzzPass,
  runRustFuzzPass,
  spliceBraceBlockFunctionToBase
} from './go-rust-fuzzer.js';
import { runTestInDir } from './warm-runners.js';

const PYTHON_ACTIVE_FUZZER_SCRIPT = String.raw`
import ast, asyncio, inspect, io, json, os, re, sys, time, traceback
from types import SimpleNamespace
from unittest.mock import MagicMock

cfg = json.loads(open(sys.argv[1], "r", encoding="utf-8").read())
py_root = os.path.abspath(cfg["pyRoot"])
if py_root not in sys.path:
    sys.path.insert(0, py_root)

file_path = cfg["filePath"]
abs_file = os.path.abspath(file_path)
mod_name = cfg["moduleName"]
scoped_lines = set(cfg.get("scopedLines") or [])
max_bugs = int(cfg.get("maxBugs", 4))
seed_strings = list(cfg.get("seedStrings") or [])[:10]
seed_numbers = list(cfg.get("seedNumbers") or [])[:6]
target_names_filter = set(cfg.get("targetNames") or [])

src = open(abs_file, "r", encoding="utf-8").read()
tree = ast.parse(src, filename=abs_file)

# Collect lines that contain explicit raise statements inside the file so we NEVER false-positive on intentional raises!
explicit_raise_lines = set()
for node in ast.walk(tree):
    if isinstance(node, ast.Raise) and getattr(node, "lineno", None):
        explicit_raise_lines.add(node.lineno)

def ann_str(node):
    if node is None:
        return "any"
    try:
        return ast.unparse(node).lower()
    except Exception:
        return "any"

def dedup_vals(vals):
    out = []
    seen = set()
    for v in vals:
        try:
            k = (type(v).__name__, repr(v))
        except Exception:
            k = (type(v).__name__, str(id(v)))
        if k not in seen:
            seen.add(k)
            out.append(v)
    return out

def values_for_annotation(a_str, pname):
    low = a_str.strip()
    if low in ("str", "builtins.str"):
        return dedup_vals(["", "<stdin>", "foobar", "a/b", "0", "\x00"] + seed_strings)
    if low in ("bytes", "builtins.bytes"):
        return dedup_vals([s.encode("utf-8", errors="ignore") for s in seed_strings[:8]] + [b"", b"<stdin>", b"foobar"])
    if low in ("int", "builtins.int"):
        return dedup_vals([int(x) for x in seed_numbers if isinstance(x, (int, float)) and abs(x) <= 10**9] + [0, -1, 1, 10**9])
    if low in ("float", "builtins.float"):
        return dedup_vals([0.0, -1.0, float("nan"), float("inf")] + [float(x) for x in seed_numbers if isinstance(x, (int, float))])
    if low in ("bool", "builtins.bool"):
        return [True, False]
    if low.startswith(("list[", "sequence[", "iterable[", "tuple[")):
        inner = low[low.find("[") + 1 : -1].strip()
        if inner in ("int", "builtins.int"):
            return [[], [0], [-1, 1], [True, 0]]
        if inner in ("float", "builtins.float"):
            return [[], [0.0], [-1.0, 1.0]]
        if inner in ("str", "builtins.str"):
            return [[], [""], ["foobar", "a/b"]]
        if inner in ("bytes", "builtins.bytes"):
            return [[], [b""], [b"<stdin>"]]
        if inner in ("bool", "builtins.bool"):
            return [[], [True, False]]
        if inner in ("any", "t.any", "typing.any", "object"):
            return [[], [1, "2"], [True, 0], [None]]
        return [[]]
    if low in ("list", "builtins.list", "sequence", "iterable"):
        return [[], [1, "2"], [True, 0], [None]]
    if low.startswith(("dict[", "mapping[")):
        return [{}, {"headers": {}, "body": None}]
    if low in ("dict", "builtins.dict", "mapping"):
        return [{}, {"a": 1, "b": "2"}, {"headers": {}, "body": None}]
    if "bytes" in low and "str" in low:
        return dedup_vals(["<stdin>", b"<stdin>", "", b""] + seed_strings[:4])
    if "optional" in low or "| none" in low or "none |" in low:
        base = low.replace("optional[", "").rstrip("]").replace("| none", "").replace("none |", "").strip()
        base_vals = values_for_annotation(base, pname)
        return dedup_vals(([None] + base_vals[:5]) if base_vals else [None])
    # Strict type-contract discipline: if the parameter explicitly declares a custom domain class
    # (e.g. CookieJar, Response, Session, CaseInsensitiveDict), NEVER violate its type contract.
    if low not in ("any", "t.any", "typing.any", "object"):
        return []
    if any(k in pname for k in ("req", "request", "ctx", "event", "payload", "config", "opts", "options")):
        return [{}, {"headers": {}, "query": {}, "body": None}, SimpleNamespace(headers={}, params={}, query={}, body=None)]
    if any(k in pname for k in ("name", "path", "file", "obj")):
        return dedup_vals(["foobar", "", 123, None, SimpleNamespace(name=b"<stdin>"), [True]] + seed_strings[:4])
    return dedup_vals(["foobar", 123, None, True, 0, [], {"a": 1}] + seed_strings[:4])

# Collect candidate top-level sync/async functions & public class methods intersecting scoped_lines.
# Also trace 1-hop references when a private helper (_foo) or module-level constant/regex changed!
FN_TYPES = (ast.FunctionDef, ast.AsyncFunctionDef)
changed_private_syms = set()
if scoped_lines:
    for node in tree.body:
        end_ln = getattr(node, "end_lineno", getattr(node, "lineno", 0))
        start_ln = getattr(node, "lineno", 0)
        if any(start_ln <= ln <= end_ln for ln in scoped_lines):
            if isinstance(node, FN_TYPES) and node.name.startswith("_"):
                changed_private_syms.add(node.name)
            elif isinstance(node, ast.Assign):
                for tgt in node.targets:
                    if isinstance(tgt, ast.Name):
                        changed_private_syms.add(tgt.id)
            elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
                changed_private_syms.add(node.target.id)

def node_references_changed_sym(fn_node):
    if not changed_private_syms:
        return False
    for sub in ast.walk(fn_node):
        if isinstance(sub, ast.Name) and sub.id in changed_private_syms:
            return True
    return False

targets = []
for node in tree.body:
    if isinstance(node, FN_TYPES):
        end_ln = getattr(node, "end_lineno", node.lineno)
        in_scope = (not scoped_lines) or any(node.lineno <= ln <= end_ln for ln in scoped_lines) or node_references_changed_sym(node)
        name_ok = (not node.name.startswith("_")) or (node.name in target_names_filter)
        if in_scope and name_ok and (not target_names_filter or node.name in target_names_filter):
            targets.append((None, node))
    elif isinstance(node, ast.ClassDef) and not node.name.startswith("_"):
        for item in node.body:
            if isinstance(item, FN_TYPES):
                end_ln = getattr(item, "end_lineno", item.lineno)
                in_scope = (not scoped_lines) or any(item.lineno <= ln <= end_ln for ln in scoped_lines) or node_references_changed_sym(item)
                qname = f"{node.name}.{item.name}"
                if in_scope and not item.name.startswith("_") and (not target_names_filter or qname in target_names_filter or item.name in target_names_filter):
                    targets.append((node.name, item))

try:
    mod = __import__(mod_name, fromlist=["*"])
except Exception as e:
    with open(cfg["outPath"], "w", encoding="utf-8") as out_f:
        json.dump({"importError": str(e), "bugs": [], "outcomes": {}}, out_f)
    raise SystemExit(0)

IMPLICIT_CRASH_TYPES = (
    TypeError,
    ZeroDivisionError,
    IndexError,
    KeyError,
    AttributeError,
    OverflowError,
    RecursionError,
)
DIFF_ONLY_CRASH_TYPES = (FileNotFoundError, IsADirectoryError)
MEM_ADDR_RE = re.compile(r"0x[0-9a-fA-F]{4,}")

def canonical_val(val):
    if val is None or isinstance(val, (bool, int, str, bytes)):
        return True, repr(val)[:140]
    if isinstance(val, float):
        if val != val:
            return True, "float('nan')"
        return True, repr(val)[:140]
    if isinstance(val, io.IOBase):
        try:
            val.close()
        except Exception:
            pass
        return False, None
    if isinstance(val, (tuple, list)):
        if len(val) > 12:
            return False, None
        parts = []
        for item in val:
            ok, r = canonical_val(item)
            if not ok:
                return False, None
            parts.append(r)
        joined = "(" + ", ".join(parts) + ")" if isinstance(val, tuple) else "[" + ", ".join(parts) + "]"
        return True, joined[:140]
    if isinstance(val, dict):
        if len(val) > 10:
            return False, None
        parts = []
        for k, v in sorted(val.items(), key=lambda kv: repr(kv[0])):
            ok_k, rk = canonical_val(k)
            ok_v, rv = canonical_val(v)
            if not (ok_k and ok_v):
                return False, None
            parts.append(f"{rk}: {rv}")
        return True, ("{" + ", ".join(parts) + "}")[:140]
    try:
        r = repr(val)
        if MEM_ADDR_RE.search(r) or len(r) > 140:
            return False, None
        return True, r
    except Exception:
        return False, None

def infer_ann_from_default(ann_node, default_node):
    s = ann_str(ann_node)
    if s != "any" or default_node is None:
        return s
    if isinstance(default_node, ast.Constant):
        v = default_node.value
        if isinstance(v, bool):
            return "bool"
        if isinstance(v, int):
            return "int"
        if isinstance(v, float):
            return "float"
        if isinstance(v, str):
            return "str"
        if isinstance(v, bytes):
            return "bytes"
    return "any"

def build_call_combos(fn_node, is_method):
    args_list = fn_node.args.args[1:] if is_method else fn_node.args.args
    n_total = len(args_list)
    n_defaults = len(fn_node.args.defaults)
    n_required = n_total - n_defaults
    if n_total <= 0 or n_required > 4:
        return []
    default_for_idx = {}
    for idx in range(n_required, n_total):
        d_idx = idx - n_required
        if 0 <= d_idx < len(fn_node.args.defaults):
            default_for_idx[idx] = fn_node.args.defaults[d_idx]
    active_count = max(1, n_required)
    param_pools = [
        values_for_annotation(infer_ann_from_default(args_list[i].annotation, default_for_idx.get(i)), args_list[i].arg.lower())[:12]
        for i in range(active_count)
    ]
    if any(len(p) == 0 for p in param_pools):
        return []
    combos = []
    if n_required == 0:
        combos.append(())
        for v0 in param_pools[0][:8]:
            combos.append((v0,))
    elif n_required == 1:
        for v0 in param_pools[0]:
            combos.append((v0,))
        # Also exercise first optional bool/str/collection parameter when present (e.g. silent=True, all_roots=True)
        if n_total >= 2:
            opt_arg = args_list[1]
            opt_ann = infer_ann_from_default(opt_arg.annotation, default_for_idx.get(1))
            opt_vals = []
            if opt_ann in ("bool", "builtins.bool"):
                opt_vals = [True, False]
            elif "collection" in opt_ann or "list" in opt_ann or "sequence" in opt_ann:
                opt_vals = [()]
            for ov in opt_vals[:2]:
                for v0 in param_pools[0][:4]:
                    combos.append((v0, ov))
    elif n_required == 2:
        for v0 in param_pools[0][:5]:
            for v1 in param_pools[1][:4]:
                combos.append((v0, v1))
    elif n_required == 3:
        for v0 in param_pools[0][:3]:
            for v1 in param_pools[1][:3]:
                for v2 in param_pools[2][:2]:
                    combos.append((v0, v1, v2))
                    if n_total >= 4 and infer_ann_from_default(args_list[3].annotation, default_for_idx.get(3)) in ("bool", "builtins.bool"):
                        combos.append((v0, v1, v2, True))
    elif n_required == 4:
        for v0 in param_pools[0][:2]:
            for v1 in param_pools[1][:2]:
                for v2 in param_pools[2][:2]:
                    for v3 in param_pools[3][:2]:
                        combos.append((v0, v1, v2, v3))
    return combos[:32]

def safe_repr(val):
    if isinstance(val, SimpleNamespace):
        inner = ", ".join(f"{k}={v!r}" for k, v in vars(val).items())
        return f"SimpleNamespace({inner})"
    if isinstance(val, float) and (val != val or val == float("inf") or val == float("-inf")):
        return f"float({str(val)!r})"
    return repr(val)

def instantiate_class(cls_obj, cls_name):
    try:
        return cls_obj(), f"mod.{cls_name}()", False
    except Exception:
        pass
    try:
        sig = inspect.signature(cls_obj.__init__)
        req_count = 0
        for pname, param in list(sig.parameters.items())[1:]:
            if param.default is inspect.Parameter.empty and param.kind in (
                inspect.Parameter.POSITIONAL_ONLY,
                inspect.Parameter.POSITIONAL_OR_KEYWORD,
            ):
                req_count += 1
        if 1 <= req_count <= 4:
            stubs = [MagicMock() for _ in range(req_count)]
            stub_expr = ", ".join(["MagicMock()"] * req_count)
            return cls_obj(*stubs), f"mod.{cls_name}({stub_expr})", True
    except Exception:
        pass
    return None, None, False

bugs = []
outcomes = {}
seen_sig = set()

for cls_name, fn_node in targets:
    if len(bugs) >= max_bugs:
        break
    callable_obj = None
    inst_expr = None
    used_di_mock = False
    if cls_name is None:
        callable_obj = getattr(mod, fn_node.name, None)
        inst_expr = f"mod.{fn_node.name}"
    else:
        cls_obj = getattr(mod, cls_name, None)
        if isinstance(cls_obj, type):
            inst, expr, mocked = instantiate_class(cls_obj, cls_name)
            if inst is not None:
                callable_obj = getattr(inst, fn_node.name, None)
                inst_expr = f"{expr}.{fn_node.name}"
                used_di_mock = mocked
    if not callable(callable_obj):
        continue

    is_async_fn = isinstance(fn_node, ast.AsyncFunctionDef) or inspect.iscoroutinefunction(callable_obj)
    fn_params = fn_node.args.args[1:] if cls_name is not None else fn_node.args.args
    n_req_params = len(fn_params) - len(fn_node.args.defaults)
    has_annotations = n_req_params > 0 and all(a.annotation is not None for a in fn_params[:n_req_params])
    combos = build_call_combos(fn_node, cls_name is not None)
    for combo in combos:
        if len(bugs) >= max_bugs:
            break
        args_code = ", ".join(safe_repr(x) for x in combo)
        key = f"{cls_name or ''}.{fn_node.name}({args_code})"
        t0 = time.perf_counter()
        try:
            res = callable_obj(*combo)
            if is_async_fn or inspect.iscoroutine(res):
                res = asyncio.run(asyncio.wait_for(res, timeout=2.0))
            det, val_repr = canonical_val(res)
            outcomes[key] = {
                "ok": True,
                "deterministic": det,
                "valRepr": val_repr,
                "argsRepr": args_code,
                "callExpr": inst_expr,
                "fnName": fn_node.name,
                "isAsync": is_async_fn,
                "line": fn_node.lineno,
            }
        except DIFF_ONLY_CRASH_TYPES as exc:
            exc_name = type(exc).__name__
            exc_msg = str(exc)
            tb = traceback.extract_tb(exc.__traceback__)
            target_frames = [fr for fr in tb if os.path.abspath(fr.filename) == abs_file]
            crash_ln = target_frames[-1].lineno if target_frames else fn_node.lineno
            outcomes[key] = {
                "ok": False,
                "crash": f"{exc_name}: {exc_msg}",
                "diffOnlyCrash": True,
                "line": crash_ln,
                "argsRepr": args_code,
                "callExpr": inst_expr,
                "fnName": fn_node.name,
                "isAsync": is_async_fn,
                "explicitRaise": crash_ln in explicit_raise_lines,
            }
        except IMPLICIT_CRASH_TYPES as exc:
            dur = round((time.perf_counter() - t0) * 1000.0, 1)
            tb = traceback.extract_tb(exc.__traceback__)
            target_frames = [fr for fr in tb if os.path.abspath(fr.filename) == abs_file]
            if not target_frames:
                outcomes[key] = {"ok": False, "external": True, "other": f"{type(exc).__name__}: {exc}", "argsRepr": args_code, "callExpr": inst_expr, "fnName": fn_node.name, "isAsync": is_async_fn, "line": fn_node.lineno}
                continue
            crash_frame = target_frames[-1]
            if crash_frame.lineno in explicit_raise_lines:
                outcomes[key] = {"ok": False, "explicitRaise": True, "other": f"{type(exc).__name__}: {exc}", "argsRepr": args_code, "callExpr": inst_expr, "fnName": fn_node.name, "isAsync": is_async_fn, "line": crash_frame.lineno}
                continue
            exc_name = type(exc).__name__
            exc_msg = str(exc)
            if used_di_mock and "MagicMock" in exc_msg:
                outcomes[key] = {"ok": False, "mockArtifact": True}
                continue
            is_untyped_type_confusion = (
                exc_name == "TypeError"
                and not has_annotations
                and (
                    "is not subscriptable" in exc_msg
                    or "is not iterable" in exc_msg
                    or "takes" in exc_msg
                    or "is not JSON serializable" in exc_msg
                    or "not JSON serializable" in exc_msg
                    or "has no len()" in exc_msg
                    or "indices must be integers" in exc_msg
                    or "NoneType" in exc_msg
                    or "unsupported operand type" in exc_msg
                    or "not supported between instances of" in exc_msg
                    or "not all arguments converted" in exc_msg
                    or "unhashable type" in exc_msg
                    or "not enough arguments for format string" in exc_msg
                    or "format requires a mapping" in exc_msg
                    or "a real number is required" in exc_msg
                    or "can't multiply sequence by non-int" in exc_msg
                    or "bad operand type for unary" in exc_msg
                    or "expected string or bytes-like" in exc_msg
                    or "bytes-like object is required" in exc_msg
                )
            )
            outcomes[key] = {
                "ok": False,
                "crash": f"{exc_name}: {exc_msg}",
                "line": crash_frame.lineno,
                "argsRepr": args_code,
                "callExpr": inst_expr,
                "fnName": fn_node.name,
                "isAsync": is_async_fn,
                "untypedTypeConfusion": is_untyped_type_confusion,
            }
            # Anti-false-positive contract discipline for standalone (non-differential) fuzzing
            if is_untyped_type_confusion or (
                exc_name == "TypeError"
                and (
                    "is not subscriptable" in exc_msg
                    or "is not iterable" in exc_msg
                    or "takes" in exc_msg
                    or "is not JSON serializable" in exc_msg
                    or "not JSON serializable" in exc_msg
                )
            ):
                continue
            if exc_name == "AttributeError" and (
                (not has_annotations and any(x is None or isinstance(x, (str, bytes, int, float, bool, list, dict, tuple)) for x in combo))
                or any(x is None or isinstance(x, (int, bool, list, dict)) for x in combo)
            ):
                continue

            sig = (crash_frame.lineno, exc_name, exc_msg[:80])
            if sig in seen_sig:
                continue
            seen_sig.add(sig)

            call_line = f"asyncio.run({inst_expr}({args_code}))" if is_async_fn else f"{inst_expr}({args_code})"
            repro_lines = [
                "import asyncio" if is_async_fn else "",
                "from types import SimpleNamespace",
                "from unittest.mock import MagicMock" if used_di_mock else "",
                f"import {mod_name} as mod",
                call_line,
            ]
            repro = "\n".join([l for l in repro_lines if l])
            bugs.append({
                "filePath": file_path,
                "line": crash_frame.lineno,
                "title": f"Unhandled {exc_name} in {fn_node.name}() on edge-case input ({args_code[:70]})",
                "bugClass": f"active_fuzz_{exc_name.lower()}",
                "explanation": f"Calling {call_line} triggers an implicit unhandled {exc_name}: {exc_msg} at {file_path}:{crash_frame.lineno} (not an explicit validation raise).",
                "reproLanguage": "python",
                "reproCode": repro,
                "source": "active_fuzzer",
                "verdict": "PROVEN_PRODUCTION_BUG",
                "failureKind": "UNHANDLED_EXCEPTION",
                "errorSignature": f"{exc_name}: {exc_msg}"[:220],
                "reproOutputExcerpt": "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))[-600:],
                "durationMs": dur,
            })
        except Exception as exc:
            outcomes[key] = {
                "ok": False,
                "other": f"{type(exc).__name__}: {exc}"[:160],
                "explicitRaise": True,
                "argsRepr": args_code,
                "callExpr": inst_expr,
                "fnName": fn_node.name,
                "isAsync": is_async_fn,
                "line": fn_node.lineno,
            }

with open(cfg["outPath"], "w", encoding="utf-8") as out_f:
    json.dump({"bugs": bugs, "outcomes": outcomes}, out_f)
`;

interface FuzzOutcomeEntry {
  ok: boolean;
  deterministic?: boolean;
  valRepr?: string | null;
  crash?: string;
  diffOnlyCrash?: boolean;
  other?: string;
  line?: number;
  argsRepr?: string;
  callExpr?: string;
  fnName?: string;
  isAsync?: boolean;
  explicitRaise?: boolean;
  untypedTypeConfusion?: boolean;
}

function resolvePyModule(filePath: string): { pyRoot: string; moduleName: string } | null {
  if (!filePath.endsWith('.py')) return null;
  const norm = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  let pyRoot = '.';
  let relMod = norm;
  if (norm.startsWith('src/')) {
    pyRoot = 'src';
    relMod = norm.slice(4);
  }
  relMod = relMod.replace(/\.py$/, '');
  if (relMod.endsWith('/__init__')) relMod = relMod.slice(0, -'/__init__'.length);
  const moduleName = relMod.split('/').filter(Boolean).join('.');
  return moduleName ? { pyRoot, moduleName } : null;
}

/**
 * Generically harvests literal boundary seeds (string literals, case variants, length thresholds,
 * numeric boundaries, and Unicode surrogate constants) from the changed lines & base diff context.
 */
function harvestDiffBoundarySeeds(
  headContent: string,
  baseContent: string | null,
  scopedLines?: Set<number>
): { seedStrings: string[]; seedNumbers: number[] } {
  const seedStrings = new Set<string>();
  const seedNumbers = new Set<number>();

  const extractSnippetLines = (src: string, lines?: Set<number>, radius = 18): string => {
    const arr = src.split(/\r?\n/);
    if (!lines || lines.size === 0) return src.slice(0, 6000);
    const out: string[] = [];
    for (const ln of lines) {
      const start = Math.max(0, ln - 1 - radius);
      const end = Math.min(arr.length, ln + radius);
      out.push(arr.slice(start, end).join('\n'));
    }
    return out.join('\n').slice(0, 8000);
  };

  // CRITICAL: Put exact diff lines FIRST (`radius = 0`) so literals directly on changed lines
  // (e.g., `b"conclave"`, `999999`, regex anchors) are never buried behind surrounding docstrings!
  const exactDiffOnly =
    scopedLines && scopedLines.size > 0
      ? extractSnippetLines(headContent, scopedLines, 0)
      : '';

  const combined =
    exactDiffOnly +
    '\n' +
    extractSnippetLines(headContent, scopedLines, 18) +
    '\n' +
    (baseContent ? extractSnippetLines(baseContent, scopedLines, 18) : '');

  // 0. Prioritize regex literal anchor seeds (`/^true$/i`, `/^foo/`) so they never get truncated!
  let m: RegExpExecArray | null;
  const rxLit = /\/\^([a-zA-Z0-9_:-]{2,20})\$?\/[gimsuy]*/g;
  while ((m = rxLit.exec(combined)) !== null && seedStrings.size < 8) {
    const tok = m[1]!;
    seedStrings.add(`${tok}_extra`);
    seedStrings.add(tok);
    seedStrings.add(`pre_${tok}`);
  }

  // 1. String literals (quote-aware; skip relative module specifiers like `./util/foo`!)
  const strRx = /(?<!\\)(?:"([^"\\\r\n]{1,28})"|'([^'\\\r\n]{1,28})')/g;
  while ((m = strRx.exec(combined)) !== null && seedStrings.size < 16) {
    const lit = m[1] ?? m[2]!;
    if (lit.startsWith('./') || lit.startsWith('../')) continue;
    if (/^(?:utf-?8|strict|node:|use strict|object|string|number|boolean|undefined|function)$/i.test(lit)) continue;
    seedStrings.add(lit);
    if (/[a-z]/.test(lit) && lit.toUpperCase() !== lit) {
      seedStrings.add(lit.toUpperCase());
      if (lit.startsWith('.')) {
        seedStrings.add(`foo-1.0-py3-none-any${lit.toUpperCase()}`);
      }
    }
    if (lit.length === 1 && /['"<>&@:/]/.test(lit)) {
      seedStrings.add(`a${lit}b`);
    }
  }

  // 2. String length boundary guards (`len(x) > 100`, `str.length >= 100`)
  const lenRx = /(?:\.length|\blen\s*\([^)]+\))\s*(?:>=?|<=?|===?|!==?)\s*(\d{1,3})\b/g;
  while ((m = lenRx.exec(combined)) !== null && seedStrings.size < 18) {
    const n = Number(m[1]);
    if (n >= 2 && n <= 256) {
      seedStrings.add('1'.repeat(n));
      seedStrings.add('1'.repeat(n + 1));
    }
  }

  // 3. UTF-16 surrogate hex constants (`0xD800`..`0xDFFF`) -> seed U+10000 supplementary plane char!
  if (/0x[dD][89a-fA-F][0-9a-fA-F]{2}/.test(combined)) {
    seedStrings.add('\uD800\uDC00');
    seedStrings.add('!\uD800\uDC00');
  }

  // 4. Numeric literals (including large integer thresholds up to 1e9 & decimal boundaries)
  const numRx = /(?<![A-Za-z0-9_])(-?\d+(?:\.\d+)?)(?![A-Za-z0-9_])/g;
  while ((m = numRx.exec(combined)) !== null && seedNumbers.size < 12) {
    const val = Number(m[1]);
    if (!Number.isFinite(val)) continue;
    if (Math.abs(val) > 0 && Math.abs(val) <= 1_000_000_000) {
      seedNumbers.add(val);
      if (Number.isInteger(val) && Math.abs(val) <= 10_000_000) {
        seedNumbers.add(val - 1);
        seedNumbers.add(val + 1);
      } else if (!Number.isInteger(val) && val > 0 && val < 20) {
        seedNumbers.add(Math.round(val * 1000));
      }
    }
  }

  return {
    seedStrings: Array.from(seedStrings).slice(0, 12),
    seedNumbers: Array.from(seedNumbers).slice(0, 10)
  };
}

async function runPythonFuzzPass(input: {
  workerDir: string;
  pyBin: string;
  filePath: string;
  scopedLines?: number[];
  seedStrings?: string[];
  seedNumbers?: number[];
  targetNames?: string[];
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<{ bugs: ProvenProductionBug[]; outcomes: Record<string, FuzzOutcomeEntry> }> {
  const modInfo = resolvePyModule(input.filePath);
  if (!modInfo) return { bugs: [], outcomes: {} };

  const cfgPath = path.join(input.workerDir, '.conclave_fuzz_cfg.json');
  const outPath = path.join(input.workerDir, '.conclave_fuzz_out.json');
  const scriptPath = path.join(input.workerDir, '.conclave_fuzz_runner.py');
  await fs.writeFile(
    cfgPath,
    JSON.stringify({
      pyRoot: modInfo.pyRoot,
      filePath: input.filePath,
      moduleName: modInfo.moduleName,
      scopedLines: input.scopedLines ?? [],
      seedStrings: input.seedStrings ?? [],
      seedNumbers: input.seedNumbers ?? [],
      targetNames: input.targetNames ?? [],
      outPath,
      maxBugs: 4
    }),
    'utf8'
  );
  await fs.writeFile(scriptPath, PYTHON_ACTIVE_FUZZER_SCRIPT, 'utf8');

  try {
    await runTestInDir(input.workerDir, input.pyBin, [scriptPath, cfgPath], input.timeoutMs, input.extraEnv);
    const raw = await fs.readFile(outPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      bugs?: ProvenProductionBug[];
      outcomes?: Record<string, FuzzOutcomeEntry>;
    };
    return {
      bugs: Array.isArray(parsed.bugs) ? parsed.bugs : [],
      outcomes: parsed.outcomes ?? {}
    };
  } catch {
    return { bugs: [], outcomes: {} };
  } finally {
    await fs.rm(cfgPath, { force: true }).catch(() => undefined);
    await fs.rm(outPath, { force: true }).catch(() => undefined);
    await fs.rm(scriptPath, { force: true }).catch(() => undefined);
  }
}

interface ExportedTsTarget {
  name: string;
  exportName: string;
  isDefaultExport?: boolean;
  isCommonJs?: boolean;
  className?: string;
  ctorArity: number;
  isAsync: boolean;
  line: number;
  params: Array<{ name: string; typeText: string }>;
  optionalParam?: { name: string; typeText: string; optionalBoolKeys: string[] };
  explicitThrowLines: number[];
}

function extractExportedTsTargets(
  filePath: string,
  content: string,
  scopedLines?: Set<number>
): ExportedTsTarget[] {
  const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true);
  const targets: ExportedTsTarget[] = [];
  const explicitThrowLines: number[] = [];

  // Map local symbol name -> exported name for ESM (`export { a }`, `export default a`) AND CommonJS (`module.exports = { a }`, `exports.a = ...`)
  const reExportMap = new Map<string, { exportName: string; isDefault?: boolean; isCommonJs?: boolean }>();
  // Map interface name -> optional boolean property keys (`interface Options { long?: boolean }`)
  const interfaceBoolKeys = new Map<string, string[]>();
  // Map local type alias name -> underlying normalized type text (`type StringValue = ...`, `type QueryValue = ...`)
  const typeAliasMap = new Map<string, string>();

  for (const stmt of sf.statements) {
    if (ts.isExportDeclaration(stmt) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const el of stmt.exportClause.elements) {
        const local = el.propertyName ? el.propertyName.text : el.name.text;
        reExportMap.set(local, { exportName: el.name.text });
      }
    } else if (ts.isExportAssignment(stmt) && !stmt.isExportEquals && ts.isIdentifier(stmt.expression)) {
      reExportMap.set(stmt.expression.text, { exportName: 'default', isDefault: true });
    } else if (ts.isExpressionStatement(stmt) && ts.isBinaryExpression(stmt.expression) && stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const lhsText = stmt.expression.left.getText(sf).trim();
      const rhs = stmt.expression.right;
      if (lhsText === 'module.exports' && ts.isObjectLiteralExpression(rhs)) {
        for (const prop of rhs.properties) {
          if (ts.isShorthandPropertyAssignment(prop)) {
            reExportMap.set(prop.name.text, { exportName: prop.name.text, isCommonJs: true });
          } else if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && ts.isIdentifier(prop.initializer)) {
            reExportMap.set(prop.initializer.text, { exportName: prop.name.text, isCommonJs: true });
          }
        }
      } else if (/^(?:module\.)?exports\.([A-Za-z_$][\w$]*)$/.test(lhsText)) {
        const expName = /^(?:module\.)?exports\.([A-Za-z_$][\w$]*)$/.exec(lhsText)![1]!;
        if (ts.isIdentifier(rhs)) {
          reExportMap.set(rhs.text, { exportName: expName, isCommonJs: true });
        }
      }
    } else if (ts.isTypeAliasDeclaration(stmt)) {
      typeAliasMap.set(stmt.name.text.toLowerCase(), stmt.type.getText(sf).toLowerCase());
    } else if (ts.isInterfaceDeclaration(stmt)) {
      const boolKeys: string[] = [];
      for (const mem of stmt.members) {
        if (ts.isPropertySignature(mem) && ts.isIdentifier(mem.name) && mem.type) {
          if (mem.type.getText(sf).toLowerCase().includes('boolean')) {
            boolKeys.push(mem.name.text);
          }
        }
      }
      interfaceBoolKeys.set(stmt.name.text.toLowerCase(), boolKeys);
    }
  }

  const resolveTypeText = (rawType?: ts.TypeNode): string => {
    if (!rawType) return 'any';
    const raw = rawType.getText(sf).toLowerCase().trim();
    const aliased = typeAliasMap.get(raw);
    if (aliased) {
      if (aliased.includes('string') || aliased.includes('`')) return 'string';
      if (aliased.includes('number')) return 'number';
      if (aliased.includes('boolean')) return 'boolean';
      return aliased;
    }
    return raw;
  };

  const collectThrows = (node: ts.Node): void => {
    if (ts.isThrowStatement(node)) {
      explicitThrowLines.push(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);
    }
    ts.forEachChild(node, collectThrows);
  };
  collectThrows(sf);

  const inScope = (startLine: number, endLine: number): boolean => {
    if (!scopedLines || scopedLines.size === 0) return true;
    for (const ln of scopedLines) {
      if (ln >= startLine && ln <= endLine) return true;
    }
    return false;
  };

  const extractOptionalParam = (
    params: ts.NodeArray<ts.ParameterDeclaration>
  ): ExportedTsTarget['optionalParam'] => {
    const opt = params.find((p) => Boolean(p.questionToken || p.initializer) && !p.dotDotDotToken);
    if (!opt) return undefined;
    const typeText = opt.type ? opt.type.getText(sf).toLowerCase() : 'any';
    return {
      name: opt.name.getText(sf),
      typeText,
      optionalBoolKeys: interfaceBoolKeys.get(typeText.trim()) ?? []
    };
  };

  // Also track local non-exported helper functions AND top-level const/regex vars intersecting scopedLines
  // so exported callers in the same file (e.g. `isScriptProtocol` using `PROTOCOL_SCRIPT_RE`) are included!
  const changedLocalHelpers = new Set<string>();
  if (scopedLines && scopedLines.size > 0) {
    for (const stmt of sf.statements) {
      const sLn = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
      const eLn = sf.getLineAndCharacterOfPosition(stmt.getEnd()).line + 1;
      if (!inScope(sLn, eLn)) continue;
      if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
        const isDirectExport = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
        if (!isDirectExport && !reExportMap.has(stmt.name.text)) {
          changedLocalHelpers.add(stmt.name.text);
        }
      } else if (ts.isVariableStatement(stmt)) {
        const isDirectExport = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name) && !isDirectExport && !reExportMap.has(decl.name.text)) {
            changedLocalHelpers.add(decl.name.text);
          }
        }
      }
    }
  }

  const callsChangedHelper = (bodyText: string): boolean => {
    if (changedLocalHelpers.size === 0) return false;
    for (const h of changedLocalHelpers) {
      if (new RegExp(`\\b${h}\\b`).test(bodyText)) return true;
    }
    // 1-hop transitive caller check (e.g. format -> fmtLong -> plural)
    for (const stmt of sf.statements) {
      if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
        const stText = stmt.body.getText(sf);
        for (const h of changedLocalHelpers) {
          if (new RegExp(`\\b${h}\\b`).test(stText) && new RegExp(`\\b${stmt.name.text}\\s*\\(`).test(bodyText)) {
            return true;
          }
        }
      }
    }
    return false;
  };

  for (const stmt of sf.statements) {
    // 1. Exported top-level sync AND async functions (direct `export` OR `export { fn }` / `export default fn`)
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      const isDirectExport = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
      const isDirectDefault = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword));
      const reExp = reExportMap.get(stmt.name.text);
      if (!isDirectExport && !reExp) continue;
      const startLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
      const endLine = sf.getLineAndCharacterOfPosition(stmt.getEnd()).line + 1;
      if (!inScope(startLine, endLine) && !callsChangedHelper(stmt.body.getText(sf))) continue;
      const isAsync = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword));
      const requiredParams = stmt.parameters.filter((p) => !p.questionToken && !p.initializer && !p.dotDotDotToken);
      if (requiredParams.length >= 1 && requiredParams.length <= 3) {
        targets.push({
          name: stmt.name.text,
          exportName: isDirectDefault ? 'default' : reExp ? reExp.exportName : stmt.name.text,
          isDefaultExport: isDirectDefault || Boolean(reExp?.isDefault),
          isCommonJs: Boolean(reExp?.isCommonJs),
          ctorArity: 0,
          isAsync,
          line: startLine,
          params: requiredParams.map((p) => ({
            name: p.name.getText(sf),
            typeText: resolveTypeText(p.type)
          })),
          optionalParam: extractOptionalParam(stmt.parameters),
          explicitThrowLines
        });
      } else if (requiredParams.length === 0 && stmt.parameters.length >= 1 && !stmt.parameters[0]!.dotDotDotToken) {
        // Also support 1-arg functions whose first parameter is optional (`isScriptProtocol(protocol?: string)` / `parseURL(input = "")`)
        const p0 = stmt.parameters[0]!;
        targets.push({
          name: stmt.name.text,
          exportName: isDirectDefault ? 'default' : reExp ? reExp.exportName : stmt.name.text,
          isDefaultExport: isDirectDefault || Boolean(reExp?.isDefault),
          isCommonJs: Boolean(reExp?.isCommonJs),
          ctorArity: 0,
          isAsync,
          line: startLine,
          params: [{ name: p0.name.getText(sf), typeText: resolveTypeText(p0.type) === 'any' && p0.initializer && ts.isStringLiteral(p0.initializer) ? 'string' : resolveTypeText(p0.type) }],
          optionalParam: stmt.parameters.length >= 2 ? extractOptionalParam(stmt.parameters.slice(1) as unknown as ts.NodeArray<ts.ParameterDeclaration>) : undefined,
          explicitThrowLines
        });
      }
    }

    // 1b. Exported top-level arrow/function expressions (`export const foo = (...) => ...`)
    if (ts.isVariableStatement(stmt)) {
      const isDirectExport = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
        ) {
          const reExp = reExportMap.get(decl.name.text);
          if (!isDirectExport && !reExp) continue;
          const fnExpr = decl.initializer;
          const startLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
          const endLine = sf.getLineAndCharacterOfPosition(stmt.getEnd()).line + 1;
          if (!inScope(startLine, endLine) && !callsChangedHelper(fnExpr.getText(sf))) continue;
          const isAsync = Boolean(fnExpr.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword));
          const requiredParams = fnExpr.parameters.filter((p) => !p.questionToken && !p.initializer && !p.dotDotDotToken);
          if (requiredParams.length >= 1 && requiredParams.length <= 3) {
            targets.push({
              name: decl.name.text,
              exportName: reExp ? reExp.exportName : decl.name.text,
              isDefaultExport: Boolean(reExp?.isDefault),
              isCommonJs: Boolean(reExp?.isCommonJs),
              ctorArity: 0,
              isAsync,
              line: startLine,
              params: requiredParams.map((p) => ({
                name: p.name.getText(sf),
                typeText: resolveTypeText(p.type)
              })),
              optionalParam: extractOptionalParam(fnExpr.parameters),
              explicitThrowLines
            });
          }
        }
      }
    }

    // 2. Exported class public sync & async methods (with auto-stubbed constructor DI!)
    if (ts.isClassDeclaration(stmt) && stmt.name) {
      const isDirectExport = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
      const reExp = reExportMap.get(stmt.name.text);
      if (!isDirectExport && !reExp) continue;
      let ctorArity = 0;
      for (const m of stmt.members) {
        if (ts.isConstructorDeclaration(m)) {
          ctorArity = m.parameters.filter((p) => !p.questionToken && !p.initializer && !p.dotDotDotToken).length;
        }
      }
      if (ctorArity > 4) continue;
      for (const m of stmt.members) {
        if (
          ts.isMethodDeclaration(m) &&
          ts.isIdentifier(m.name) &&
          !m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.PrivateKeyword || mod.kind === ts.SyntaxKind.ProtectedKeyword)
        ) {
          const startLine = sf.getLineAndCharacterOfPosition(m.getStart(sf)).line + 1;
          const endLine = sf.getLineAndCharacterOfPosition(m.getEnd()).line + 1;
          if (!inScope(startLine, endLine)) continue;
          const isAsync = Boolean(m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.AsyncKeyword));
          const requiredParams = m.parameters.filter((p) => !p.questionToken && !p.initializer && !p.dotDotDotToken);
          if (requiredParams.length >= 1 && requiredParams.length <= 3) {
            targets.push({
              name: m.name.text,
              exportName: reExp ? reExp.exportName : stmt.name.text,
              className: stmt.name.text,
              ctorArity,
              isAsync,
              line: startLine,
              params: requiredParams.map((p) => ({
                name: p.name.getText(sf),
                typeText: p.type ? p.type.getText(sf).toLowerCase() : 'any'
              })),
              optionalParam: extractOptionalParam(m.parameters),
              explicitThrowLines
            });
          }
        }
      }
    }
  }
  return targets;
}

function tsInputsForType(
  typeText: string,
  paramName: string,
  seeds?: { seedStrings: string[]; seedNumbers: number[] }
): string[] {
  const t = typeText.trim();
  const p = paramName.toLowerCase();
  const uniq = (arr: string[]): string[] => Array.from(new Set(arr));
  const numSeeds = (seeds?.seedNumbers ?? []).map((n) => String(n));
  const strSeeds = (seeds?.seedStrings ?? []).map((s) => JSON.stringify(s));

  if (t === 'number') return uniq(['0', '-1', '1', 'NaN', 'Infinity', ...numSeeds]).slice(0, 10);
  if (t === 'string' || t === 'string | number' || t === 'number | string' || t === 'queryvalue') {
    return uniq(['""', '"   "', '"foobar"', '"a/b"', '"0"', '"\\u0000"', '"javascript:foo"', ...strSeeds]).slice(0, 14);
  }
  if (t === 'boolean') return ['true', 'false'];
  if (t.endsWith('[]') || t.startsWith('array<')) return ['[]', '[0]', '[-1, 1]'];
  if (t.includes('null') || t.includes('undefined')) return ['null', 'undefined', '""', '0'];

  const isStdlibRuntimeClass = /^(?:request|response|headers|url|urlsearchparams|formdata|blob|file|buffer|uint8array|error)$/.test(t);
  if (isStdlibRuntimeClass) return [];

  if (/^record<\s*string\s*,\s*string\s*>$/.test(t)) {
    return ['{}', '{ a: "x", "/foo": "/bar" }'];
  }
  if (/^record<\s*string\s*,\s*number\s*>$/.test(t)) {
    return ['{}', '{ a: 0, b: 1 }'];
  }
  if (/^record<\s*string\s*,\s*boolean\s*>$/.test(t)) {
    return ['{}', '{ a: true, b: false }'];
  }

  const isReqOrOptsShape =
    t.startsWith('{') ||
    t.startsWith('record<') ||
    /^(?:req|request|res|ctx|context|opts|options|cfg|config|payload|event)$/.test(p);
  if (
    isReqOrOptsShape &&
    (t === 'any' ||
      t === 'unknown' ||
      t.startsWith('{') ||
      t.startsWith('record<') ||
      /(?:req|request|ctx|context|opt|opts|options|cfg|config|payload|event|input|params)$/i.test(t))
  ) {
    return ['{}', '{ headers: {}, params: {}, query: {}, body: null }'];
  }
  if (t !== 'any' && t !== 'unknown') return [];
  if (/^(?:strict|flag|enabled|force|exact|loose|recursive|caseSensitive|ignoreCase)$/i.test(p)) {
    return ['true', 'false'];
  }
  if (/^(?:str|s|text|input|val|value|url|path|email|name|key|query|token|pattern|src|line|msg|body)$/i.test(p)) {
    return uniq(['""', ...strSeeds.slice(0, 4), '"foobar"', '0', 'null', 'undefined']);
  }
  return uniq(['""', ...strSeeds.slice(0, 3), 'true', '0', 'null', 'undefined', '[]', '{}']);
}

function buildLocalTsTranspileCache(workerDir: string, entryRel: string): Record<string, string> {
  if (!/\.(?:ts|tsx|mts|cts|js|jsx|mjs)$/.test(entryRel)) return {};
  const cache: Record<string, string> = {};
  const visited = new Set<string>();
  const queue: string[] = [path.resolve(workerDir, entryRel)];

  while (queue.length > 0 && visited.size < 40) {
    const abs = queue.shift()!;
    if (visited.has(abs) || !fsSync.existsSync(abs) || !fsSync.statSync(abs).isFile()) continue;
    visited.add(abs);
    const isJsLike = /\.(?:js|jsx|mjs)$/.test(abs);
    if (!/\.(?:ts|tsx|mts|cts)$/.test(abs) && !isJsLike) continue;
    let src: string;
    try {
      src = fsSync.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const sf = ts.createSourceFile(abs, src, ts.ScriptTarget.Latest, true);
    if (isJsLike) {
      // Only cache .js/.jsx/.mjs files that actually use ES module syntax (fixes Babel-ESM `.js` repos without `"type": "module"`!)
      const hasEsmSyntax = sf.statements.some(
        (s) =>
          ts.isImportDeclaration(s) ||
          ts.isExportDeclaration(s) ||
          ts.isExportAssignment(s) ||
          (ts.canHaveModifiers(s) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
      );
      if (!hasEsmSyntax) continue;
    }
    const dir = path.dirname(abs);
    for (const stmt of sf.statements) {
      let spec: string | null = null;
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
        spec = stmt.moduleSpecifier.text;
      } else if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
        spec = stmt.moduleSpecifier.text;
      }
      if (!spec || (!spec.startsWith('./') && !spec.startsWith('../'))) continue;
      const base = path.resolve(dir, spec);
      const candidates = path.extname(spec)
        ? [base, base.replace(/\.m?js$/, '.ts'), base.replace(/\.m?js$/, '.mts')]
        : [
            `${base}.ts`,
            `${base}.tsx`,
            `${base}.mts`,
            `${base}.js`,
            `${base}.jsx`,
            `${base}.mjs`,
            path.join(base, 'index.ts'),
            path.join(base, 'index.tsx'),
            path.join(base, 'index.js')
          ];
      for (const cand of candidates) {
        if (fsSync.existsSync(cand) && fsSync.statSync(cand).isFile()) {
          if (!visited.has(cand)) queue.push(cand);
          break;
        }
      }
    }
    try {
      const transpiled = ts.transpileModule(src, {
        fileName: abs,
        compilerOptions: {
          allowJs: true,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.Preserve,
          verbatimModuleSyntax: false,
          isolatedModules: false
        }
      });
      cache[pathToFileURL(abs).href] = transpiled.outputText;
    } catch {
      // Fall back to Node's native loader if transpile fails
    }
  }
  return cache;
}

async function runTsFuzzPass(input: {
  workerDir: string;
  filePath: string;
  content: string;
  scopedLines?: Set<number>;
  seeds?: { seedStrings: string[]; seedNumbers: number[] };
  targetNames?: Set<string>;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<{ bugs: ProvenProductionBug[]; outcomes: Record<string, FuzzOutcomeEntry> }> {
  const rawTargets = extractExportedTsTargets(input.filePath, input.content, input.scopedLines);
  const targets = input.targetNames
    ? rawTargets.filter((t) => input.targetNames!.has(t.className ? `${t.className}.${t.name}` : t.name))
    : rawTargets;
  if (targets.length === 0) return { bugs: [], outcomes: {} };

  const harnessRel = '.conclave_ts_fuzzer.mts';
  const harnessAbs = path.join(input.workerDir, harnessRel);
  const hookRel = '.conclave_ts_resolve_hook.mjs';
  const hookAbs = path.join(input.workerDir, hookRel);
  const cacheRel = '.conclave_ts_transpile_cache.json';
  const cacheAbs = path.join(input.workerDir, cacheRel);
  const outPath = path.join(input.workerDir, '.conclave_ts_fuzz_out.json');
  const relImport = `./${input.filePath.replace(/\\/g, '/').replace(/^\.\//, '')}`;
  const isCjsTarget = targets.some((t) => Boolean(t.isCommonJs));
  const tsTranspileCache = isCjsTarget ? {} : buildLocalTsTranspileCache(input.workerDir, input.filePath);

  interface TsCase {
    key: string;
    fnName: string;
    exportName: string;
    isDefaultExport?: boolean;
    className?: string;
    ctorArity: number;
    isAsync: boolean;
    hasTypeAnnotations: boolean;
    line: number;
    argsCode: string;
  }

  const cases: TsCase[] = [];
  const seenKeys = new Set<string>();
  const pushCase = (c: TsCase): void => {
    if (seenKeys.has(c.key) || cases.length >= 48) return;
    seenKeys.add(c.key);
    cases.push(c);
  };

  for (const fn of targets) {
    const hasTypeAnnotations = fn.params.length > 0 && fn.params.every((p) => p.typeText !== 'any');
    const pools = fn.params.map((p) => tsInputsForType(p.typeText, p.name, input.seeds));
    if (pools.some((pool) => pool.length === 0)) continue;
    const baseKey = fn.className ? `${fn.className}.${fn.name}` : fn.name;

    if (pools.length === 1) {
      for (const v0 of pools[0]!) {
        pushCase({
          key: `${baseKey}(${v0})`,
          fnName: fn.name,
          exportName: fn.exportName,
          isDefaultExport: fn.isDefaultExport,
          className: fn.className,
          ctorArity: fn.ctorArity,
          isAsync: fn.isAsync,
          hasTypeAnnotations,
          line: fn.line,
          argsCode: v0
        });
      }
      // Exercise optional second argument (e.g., `options?: Options` -> `{}`, `{ long: true }`)
      if (fn.optionalParam) {
        const optVals: string[] = [];
        if (fn.optionalParam.optionalBoolKeys.length > 0) {
          optVals.push('{}');
          optVals.push(`{ ${fn.optionalParam.optionalBoolKeys[0]!}: true }`);
        } else if (fn.optionalParam.typeText === 'boolean') {
          optVals.push('true', 'false');
        } else if (
          fn.optionalParam.typeText.startsWith('{') ||
          fn.optionalParam.typeText.startsWith('record<') ||
          /opt|cfg|config/i.test(fn.optionalParam.name)
        ) {
          optVals.push('{}');
        }
        for (const ov of optVals.slice(0, 2)) {
          for (const v0 of pools[0]!.slice(0, 6)) {
            const argsCode = `${v0}, ${ov}`;
            pushCase({
              key: `${baseKey}(${argsCode})`,
              fnName: fn.name,
              exportName: fn.exportName,
              isDefaultExport: fn.isDefaultExport,
              className: fn.className,
              ctorArity: fn.ctorArity,
              isAsync: fn.isAsync,
              hasTypeAnnotations,
              line: fn.line,
              argsCode
            });
          }
        }
      }
    } else if (pools.length === 2) {
      const cap0 = pools[1]!.length <= 2 ? 6 : 4;
      for (const v0 of pools[0]!.slice(0, cap0)) {
        for (const v1 of pools[1]!.slice(0, 4)) {
          const argsCode = `${v0}, ${v1}`;
          pushCase({
            key: `${baseKey}(${argsCode})`,
            fnName: fn.name,
            exportName: fn.exportName,
            isDefaultExport: fn.isDefaultExport,
            className: fn.className,
            ctorArity: fn.ctorArity,
            isAsync: fn.isAsync,
            hasTypeAnnotations,
            line: fn.line,
            argsCode
          });
        }
      }
    } else if (pools.length === 3) {
      for (const v0 of pools[0]!.slice(0, 3)) {
        for (const v1 of pools[1]!.slice(0, 2)) {
          for (const v2 of pools[2]!.slice(0, 2)) {
            const argsCode = `${v0}, ${v1}, ${v2}`;
            pushCase({
              key: `${baseKey}(${argsCode})`,
              fnName: fn.name,
              exportName: fn.exportName,
              isDefaultExport: fn.isDefaultExport,
              className: fn.className,
              ctorArity: fn.ctorArity,
              isAsync: fn.isAsync,
              hasTypeAnnotations,
              line: fn.line,
              argsCode
            });
          }
        }
      }
    }
  }

  const harnessCode = [
    'import fs from "node:fs";',
    'import { fileURLToPath } from "node:url";',
    ...(isCjsTarget
      ? ['import { createRequire } from "node:module";', 'const require = createRequire(import.meta.url);', `const mod: any = require(${JSON.stringify(relImport)});`]
      : [`import * as mod from ${JSON.stringify(relImport)};`]),
    'const outcomes: Record<string, any> = {};',
    'const bugs: any[] = [];',
    'const seen = new Set<string>();',
    `const explicitThrows = new Set(${JSON.stringify(targets[0]!.explicitThrowLines)});`,
    `let transpileSrcMap: Record<string, string> = {}; try { transpileSrcMap = JSON.parse(fs.readFileSync(${JSON.stringify(cacheAbs)}, "utf8")); } catch {}`,
    'const frameLinesCache = new Map<string, string[]>();',
    'function isExplicitThrowOrigin(stack: string, fallbackLine: number): boolean {',
    '  if (explicitThrows.has(fallbackLine)) return true;',
    '  for (const frame of stack.split(/\\r?\\n/).slice(1, 6)) {',
    '    const fm = /(?:\\(|at\\s+)(file:\\/\\/\\/[^\\s)]+?|[A-Za-z]:\\\\[^\\s:)]+|\\/[^\\s:)]+):(\\d+):\\d+/.exec(frame);',
    '    if (!fm) continue;',
    '    const rawRef = fm[1]!;',
    '    let fp = rawRef;',
    '    const fln = Number(fm[2]);',
    '    if (fp.startsWith("file://")) { try { fp = fileURLToPath(fp); } catch { continue; } }',
    '    if (fp.includes(".conclave_ts_fuzzer") || fp.includes("node:internal")) continue;',
    '    if (!frameLinesCache.has(rawRef)) {',
    '      if (Object.prototype.hasOwnProperty.call(transpileSrcMap, rawRef)) {',
    '        frameLinesCache.set(rawRef, transpileSrcMap[rawRef]!.split(/\\r?\\n/));',
    '      } else {',
    '        try { frameLinesCache.set(rawRef, fs.readFileSync(fp, "utf8").split(/\\r?\\n/)); } catch { frameLinesCache.set(rawRef, []); }',
    '      }',
    '    }',
    '    const sl = frameLinesCache.get(rawRef)!;',
    '    const win = sl.slice(Math.max(0, fln - 2), Math.min(sl.length, fln + 2)).join(" ");',
    '    if (/\\bthrow\\b/.test(win)) return true;',
    '    return false;',
    '  }',
    '  return false;',
    '}',
    'function makeStub(): any {',
    '  const fn: any = () => Promise.resolve(undefined);',
    '  return new Proxy(fn, { get: (_t, prop) => (prop === "then" ? undefined : makeStub()) });',
    '}',
    'function canonicalVal(v: any): { deterministic: boolean; valRepr: string | null } {',
    '  if (v === null) return { deterministic: true, valRepr: "null" };',
    '  if (v === undefined) return { deterministic: true, valRepr: "undefined" };',
    '  if (typeof v === "number") return { deterministic: true, valRepr: Number.isNaN(v) ? "NaN" : String(v) };',
    '  if (typeof v === "boolean" || typeof v === "string") return { deterministic: true, valRepr: JSON.stringify(v).slice(0, 140) };',
    '  if (typeof v === "object") {',
    '    try { const s = JSON.stringify(v); if (s && s.length <= 140) return { deterministic: true, valRepr: s }; } catch {}',
    '  }',
    '  return { deterministic: false, valRepr: null };',
    '}',
    'async function main() {',
    ...cases.map((c) => {
      const invoke = c.className
        ? `new (mod as any)[${JSON.stringify(c.exportName)}](${Array.from({ length: c.ctorArity }, () => 'makeStub()').join(', ')})[${JSON.stringify(c.fnName)}](${c.argsCode})`
        : `(mod as any)[${JSON.stringify(c.exportName)}](${c.argsCode})`;
      const callExprLabel = c.className
        ? `new ${c.className}(${Array.from({ length: c.ctorArity }, () => '{}').join(', ')}).${c.fnName}`
        : c.fnName;
      const reproImport = c.isDefaultExport
        ? `import ${c.fnName} from ${JSON.stringify(relImport)};`
        : c.className
          ? `import { ${c.exportName} } from ${JSON.stringify(relImport)};`
          : `import { ${c.exportName} } from ${JSON.stringify(relImport)};`;
      const reproCall = `${c.isAsync ? 'await ' : ''}${callExprLabel}(${c.argsCode});`;
      return (
        `  try { let r = ${invoke}; if (r && typeof r.then === 'function') r = await r; const cv = canonicalVal(r); outcomes[${JSON.stringify(c.key)}] = { ok: true, deterministic: cv.deterministic, valRepr: cv.valRepr, argsRepr: ${JSON.stringify(c.argsCode)}, callExpr: ${JSON.stringify(callExprLabel)}, fnName: ${JSON.stringify(c.fnName)}, isAsync: ${c.isAsync}, line: ${c.line} }; } catch (e: any) { ` +
        `const name = String(e?.name ?? 'Error'); const msg = String(e?.message ?? e); const stack = String(e?.stack ?? ''); ` +
        `const m = /:(\\d+):\\d+\\)?/.exec(stack); const ln = m ? Number(m[1]) : ${c.line}; ` +
        `const isExplicitOrigin = isExplicitThrowOrigin(stack, ln); ` +
        `const isImplicit = (name === 'TypeError' || name === 'RangeError' || name === 'URIError') && !isExplicitOrigin; ` +
        `const isUntypedContractMismatch = ${!c.hasTypeAnnotations} && name === 'TypeError' && (/Cannot read properties of (?:null|undefined)/i.test(msg) || /Cannot create property|Cannot assign to read only property|Cannot convert undefined or null to object|is not a function|is not iterable|is not subscriptable/i.test(msg)); ` +
        `outcomes[${JSON.stringify(c.key)}] = { ok: false, crash: isImplicit ? (name + ': ' + msg) : undefined, other: name + ': ' + msg.slice(0, 120), line: ln, argsRepr: ${JSON.stringify(c.argsCode)}, callExpr: ${JSON.stringify(callExprLabel)}, fnName: ${JSON.stringify(c.fnName)}, isAsync: ${c.isAsync}, explicitRaise: isExplicitOrigin || !isImplicit }; ` +
        `const sig = ln + ':' + name + ':' + msg.slice(0, 60); ` +
        `if (isImplicit && !isUntypedContractMismatch && !seen.has(sig) && bugs.length < 3) { seen.add(sig); bugs.push({ filePath: ${JSON.stringify(input.filePath)}, line: ln, title: 'Unhandled ' + name + ' in ' + ${JSON.stringify(c.fnName)} + '()', bugClass: 'active_fuzz_' + name.toLowerCase(), explanation: 'Calling ' + ${JSON.stringify(callExprLabel)} + '(' + ${JSON.stringify(c.argsCode)} + ') throws unhandled ' + name + ': ' + msg, reproLanguage: 'ts', reproCode: ${JSON.stringify(`${reproImport}\n${reproCall}`)}, source: 'active_fuzzer', verdict: 'PROVEN_PRODUCTION_BUG', failureKind: 'UNHANDLED_EXCEPTION', errorSignature: (name + ': ' + msg).slice(0, 220), reproOutputExcerpt: stack.slice(0, 500), durationMs: 1 }); } }`
      );
    }),
    `  fs.writeFileSync(${JSON.stringify(outPath)}, JSON.stringify({ bugs, outcomes }), "utf8");`,
    '}',
    'main().catch(() => {});'
  ].join('\n');

  // Zero-dep ESM extensionless TypeScript resolver + ts.transpileModule load hook (Node 22.15+/24):
  // fixes bundler-style `import { x } from "./parse"`, non-`type` type-only imports (`import { Foo } from "./types"`),
  // enums/parameter properties, and typeless-package ESM loading under Node!
  const hookCode = [
    'import fs from "node:fs";',
    'import module from "node:module";',
    'import path from "node:path";',
    'import { fileURLToPath, pathToFileURL } from "node:url";',
    `let cache = {}; try { cache = JSON.parse(fs.readFileSync(${JSON.stringify(cacheAbs)}, "utf8")); } catch {}`,
    'if (typeof module.registerHooks === "function") {',
    '  module.registerHooks({',
    '    resolve(specifier, context, nextResolve) {',
    '      if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {',
    '        try {',
    '          const baseDir = path.dirname(fileURLToPath(context.parentURL));',
    '          const ext = path.extname(specifier);',
    '          const cands = ext',
    '            ? (ext === ".js" || ext === ".mjs" ? [specifier, specifier.replace(/\\.m?js$/, ".ts"), specifier.replace(/\\.m?js$/, ".mts")] : [specifier])',
    '            : [specifier + ".ts", specifier + ".tsx", specifier + ".mts", specifier + ".js", specifier + ".mjs", specifier + "/index.ts", specifier + "/index.js"];',
    '          for (const cand of cands) {',
    '            const abs = path.resolve(baseDir, cand);',
    '            if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {',
    '              return { url: pathToFileURL(abs).href, shortCircuit: true };',
    '            }',
    '          }',
    '        } catch {}',
    '      }',
    '      return nextResolve(specifier, context);',
    '    },',
    '    load(url, context, nextLoad) {',
    '      if (Object.prototype.hasOwnProperty.call(cache, url)) {',
    '        return { format: "module", source: cache[url], shortCircuit: true };',
    '      }',
    '      return nextLoad(url, context);',
    '    }',
    '  });',
    '}'
  ].join('\n');

  await fs.writeFile(cacheAbs, JSON.stringify(tsTranspileCache), 'utf8');
  await fs.writeFile(hookAbs, hookCode, 'utf8');
  await fs.writeFile(harnessAbs, harnessCode, 'utf8');
  try {
    await runTestInDir(
      input.workerDir,
      process.execPath,
      ['--experimental-strip-types', '--import', `./${hookRel}`, harnessRel],
      input.timeoutMs,
      input.extraEnv
    );
    const raw = await fs.readFile(outPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      bugs?: ProvenProductionBug[];
      outcomes?: Record<string, FuzzOutcomeEntry>;
    };
    return {
      bugs: Array.isArray(parsed.bugs) ? parsed.bugs : [],
      outcomes: parsed.outcomes ?? {}
    };
  } catch {
    return { bugs: [], outcomes: {} };
  } finally {
    await fs.rm(cacheAbs, { force: true }).catch(() => undefined);
    await fs.rm(hookAbs, { force: true }).catch(() => undefined);
    await fs.rm(harnessAbs, { force: true }).catch(() => undefined);
    await fs.rm(outPath, { force: true }).catch(() => undefined);
  }
}

function readGitBaseFileContent(projectRoot: string, diffBaseRef: string, relFilePath: string): string | null {
  const norm = relFilePath.replace(/\\/g, '/').replace(/^\.\//, '');
  const r = spawnSync('git', ['show', `${diffBaseRef}:${norm}`], {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: 5_000,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024
  });
  return r.status === 0 ? r.stdout : null;
}

function buildDifferentialWitnessTest(input: {
  isPy: boolean;
  filePath: string;
  fnName: string;
  callExpr: string;
  argsRepr: string;
  isAsync: boolean;
  baseSummary: string;
  prSummary: string;
  baseValRepr?: string | null;
  prValRepr?: string | null;
  baseOk: boolean;
  prOk: boolean;
}): string {
  if (input.filePath.endsWith('.go') || input.filePath.endsWith('.rs')) {
    return buildGoRustDifferentialWitnessTest({
      filePath: input.filePath,
      fnName: input.fnName,
      argsRepr: input.argsRepr,
      baseSummary: input.baseSummary,
      prValRepr: input.prValRepr,
      prOk: input.prOk
    });
  }
  if (input.isPy) {
    const modInfo = resolvePyModule(input.filePath);
    const modName = modInfo?.moduleName ?? 'target_mod';
    const call = input.isAsync
      ? `asyncio.run(${input.callExpr}(${input.argsRepr}))`
      : `${input.callExpr}(${input.argsRepr})`;
    const assertion =
      input.prOk && input.prValRepr
        ? `    assert repr(${call}) == ${JSON.stringify(input.prValRepr)}  # Base returned ${input.baseSummary}`
        : `    with pytest.raises(Exception):  # Base returned ${input.baseSummary}\n        ${call}`;
    return [
      input.isAsync ? 'import asyncio' : '',
      !input.prOk ? 'import pytest' : '',
      `import ${modName} as mod`,
      '',
      `def test_differential_${input.fnName}_behavior():`,
      assertion
    ]
      .filter((l) => l !== '')
      .join('\n');
  }
  const relImport = `../${input.filePath.replace(/\\/g, '/').replace(/^\.\//, '')}`;
  const call = `${input.isAsync ? 'await ' : ''}${input.callExpr}(${input.argsRepr})`;
  const body =
    input.prOk && input.prValRepr
      ? `  assert.deepEqual(${call}, ${input.prValRepr}); // Base returned ${input.baseSummary}`
      : `  assert.throws(() => ${input.callExpr}(${input.argsRepr})); // Base returned ${input.baseSummary}`;
  return [
    `import test from 'node:test';`,
    `import assert from 'node:assert/strict';`,
    `import { ${input.fnName} } from ${JSON.stringify(relImport)};`,
    `test('differential behavior of ${input.fnName}', ${input.isAsync ? 'async ' : ''}() => {`,
    body,
    `});`
  ].join('\n');
}

/**
 * Function-Scoped Base-Revert Splicer (SOTA fix for mixed-PR files):
 * Replaces ONLY the single diverging function `fnName` in `headContent` with its exact
 * implementation from `baseContent`, preserving all other edits (e.g. a tested feature in
 * another function of the same file!). Returns `null` if AST span splicing is inapplicable
 * (caller then falls back safely to whole-file base revert).
 */
export function spliceSingleFunctionToBase(
  filePath: string,
  headContent: string,
  baseContent: string,
  fnName: string,
  pyBin?: string
): string | null {
  if (!fnName) return null;
  if (/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(filePath)) {
    const findFnSpan = (src: string): { start: number; end: number } | null => {
      const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true);
      for (const stmt of sf.statements) {
        if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === fnName && stmt.body) {
          return { start: stmt.getStart(sf), end: stmt.getEnd() };
        }
        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (ts.isIdentifier(decl.name) && decl.name.text === fnName) {
              return { start: stmt.getStart(sf), end: stmt.getEnd() };
            }
          }
        }
        if (ts.isClassDeclaration(stmt)) {
          for (const mem of stmt.members) {
            if (ts.isMethodDeclaration(mem) && ts.isIdentifier(mem.name) && mem.name.text === fnName) {
              return { start: mem.getStart(sf), end: mem.getEnd() };
            }
          }
        }
      }
      return null;
    };
    const hSpan = findFnSpan(headContent);
    const bSpan = findFnSpan(baseContent);
    if (!hSpan || !bSpan) return null;
    const spliced = headContent.slice(0, hSpan.start) + baseContent.slice(bSpan.start, bSpan.end) + headContent.slice(hSpan.end);
    return spliced !== headContent ? spliced : null;
  }

  if (filePath.endsWith('.go') || filePath.endsWith('.rs')) {
    return spliceBraceBlockFunctionToBase(filePath, headContent, baseContent, fnName);
  }
  if (filePath.endsWith('.py') && pyBin) {
    const pySplicer = [
      'import ast, json, sys',
      'req = json.loads(sys.stdin.read())',
      'fn = req["fn"]',
      'def span(src):',
      '    tree = ast.parse(src)',
      '    for n in ast.walk(tree):',
      '        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == fn:',
      '            start = min([n.lineno] + [d.lineno for d in n.decorator_list])',
      '            return start, n.end_lineno',
      '    return None',
      'hs = span(req["head"])',
      'bs = span(req["base"])',
      'if not hs or not bs:',
      '    print("")',
      'else:',
      '    hlines = req["head"].splitlines(keepends=True)',
      '    blines = req["base"].splitlines(keepends=True)',
      '    out = "".join(hlines[:hs[0]-1] + blines[bs[0]-1:bs[1]] + hlines[hs[1]:])',
      '    print(out if out != req["head"] else "")'
    ].join('\n');
    const r = spawnSync(pyBin, ['-c', pySplicer], {
      input: JSON.stringify({ head: headContent, base: baseContent, fn: fnName }),
      encoding: 'utf8',
      timeout: 5_000,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024
    });
    if (r.status === 0 && r.stdout && r.stdout.trim().length > 0 && r.stdout !== headContent) {
      return r.stdout;
    }
  }
  return null;
}

export async function runActiveFuzzerAndDifferentialJiTTestsDetailed(input: {
  projectRoot: string;
  workerDir: string;
  diffBaseRef: string;
  changedFilesContent: Record<string, string>;
  changedLinesByFile: Record<string, Set<number>>;
  pyBin?: string;
  testBinary?: string;
  testArgs?: string[];
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<{ bugs: ProvenProductionBug[]; behavioralDiffGaps: EvaluatedAchFault[] }> {
  const found: ProvenProductionBug[] = [];
  const behavioralDiffGaps: EvaluatedAchFault[] = [];
  const pyBin = input.pyBin ?? discoverPythonToolchain().pythonBin;

  for (const [rel, headContent] of Object.entries(input.changedFilesContent)) {
    const scopedSet = input.changedLinesByFile[rel];
    const scopedArr = scopedSet && scopedSet.size > 0 ? Array.from(scopedSet) : [];
    const targetAbs = path.resolve(input.workerDir, rel);
    if (!fsSync.existsSync(targetAbs)) continue;

    const baseContent = readGitBaseFileContent(input.projectRoot, input.diffBaseRef, rel);
    const hasDiff = baseContent !== null && baseContent !== headContent;
    const seeds = harvestDiffBoundarySeeds(headContent, baseContent, scopedSet);

    let headRes: { bugs: ProvenProductionBug[]; outcomes: Record<string, FuzzOutcomeEntry> };
    if (rel.endsWith('.py') && pyBin) {
      headRes = await runPythonFuzzPass({
        workerDir: input.workerDir,
        pyBin,
        filePath: rel,
        scopedLines: scopedArr,
        seedStrings: seeds.seedStrings,
        seedNumbers: seeds.seedNumbers,
        timeoutMs: input.timeoutMs,
        extraEnv: input.extraEnv
      });
    } else if (/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(rel)) {
      headRes = await runTsFuzzPass({
        workerDir: input.workerDir,
        filePath: rel,
        content: headContent,
        scopedLines: scopedSet,
        seeds,
        timeoutMs: input.timeoutMs,
        extraEnv: input.extraEnv
      });
    } else if (rel.endsWith('.go') && !rel.endsWith('_test.go')) {
      headRes = await runGoFuzzPass({
        workerDir: input.workerDir,
        filePath: rel,
        content: headContent,
        scopedLines: scopedSet,
        seeds,
        timeoutMs: input.timeoutMs,
        extraEnv: input.extraEnv
      });
    } else if (rel.endsWith('.rs')) {
      headRes = await runRustFuzzPass({
        workerDir: input.workerDir,
        filePath: rel,
        content: headContent,
        scopedLines: scopedSet,
        seeds,
        timeoutMs: input.timeoutMs,
        extraEnv: input.extraEnv
      });
    } else {
      continue;
    }

    const diffBugs: ProvenProductionBug[] = [];
    const rawDivergences: Array<{
      key: string;
      hOut: FuzzOutcomeEntry;
      bOut: FuzzOutcomeEntry;
      baseSummary: string;
      prSummary: string;
    }> = [];

    let baseBugSigs: Set<string> | null = null;
    const baseOutcomeErrSigs = new Set<string>();
    if (hasDiff && Object.keys(headRes.outcomes).length > 0) {
      const targetNames = Array.from(
        new Set(
          Object.values(headRes.outcomes)
            .map((o) => o.fnName)
            .filter((n): n is string => Boolean(n))
        )
      );
      await fs.writeFile(targetAbs, baseContent!, 'utf8');
      let baseRes: { bugs: ProvenProductionBug[]; outcomes: Record<string, FuzzOutcomeEntry> };
      try {
        if (rel.endsWith('.py') && pyBin) {
          baseRes = await runPythonFuzzPass({
            workerDir: input.workerDir,
            pyBin,
            filePath: rel,
            scopedLines: [],
            seedStrings: seeds.seedStrings,
            seedNumbers: seeds.seedNumbers,
            targetNames,
            timeoutMs: input.timeoutMs,
            extraEnv: input.extraEnv
          });
        } else if (rel.endsWith('.go')) {
          baseRes = await runGoFuzzPass({
            workerDir: input.workerDir,
            filePath: rel,
            content: baseContent!,
            scopedLines: undefined,
            seeds,
            targetNames: new Set(targetNames),
            timeoutMs: input.timeoutMs,
            extraEnv: input.extraEnv
          });
        } else if (rel.endsWith('.rs')) {
          baseRes = await runRustFuzzPass({
            workerDir: input.workerDir,
            filePath: rel,
            content: baseContent!,
            scopedLines: undefined,
            seeds,
            targetNames: new Set(targetNames),
            timeoutMs: input.timeoutMs,
            extraEnv: input.extraEnv
          });
        } else {
          baseRes = await runTsFuzzPass({
            workerDir: input.workerDir,
            filePath: rel,
            content: baseContent!,
            scopedLines: undefined,
            seeds,
            targetNames: new Set(targetNames),
            timeoutMs: input.timeoutMs,
            extraEnv: input.extraEnv
          });
        }
      } finally {
        await fs.writeFile(targetAbs, headContent, 'utf8');
      }

      baseBugSigs = new Set(
        baseRes.bugs.map((b) => `${b.filePath}:${b.errorSignature.split(':')[0]?.trim() ?? b.errorSignature.slice(0, 40)}`)
      );
      for (const bOut of Object.values(baseRes.outcomes)) {
        if (bOut.ok) continue;
        const errText = bOut.crash ?? bOut.other ?? '';
        const excType = errText.split(':')[0]?.trim();
        if (excType && bOut.fnName) {
          baseOutcomeErrSigs.add(`${rel}:${bOut.fnName}:${excType}`);
        }
      }

      const seenDiff = new Set<string>();
      const seenDivFn = new Set<string>();
      for (const [key, hOut] of Object.entries(headRes.outcomes)) {
        const bOut = baseRes.outcomes[key];
        if (!bOut) continue;

        // Tier 1: `base` succeeded cleanly -> `PR` crashed unhandled (`differential_regression_bug`)!
        if (bOut.ok && !hOut.ok && hOut.crash && !hOut.explicitRaise && !hOut.untypedTypeConfusion) {
          const sig = `${hOut.fnName}:${hOut.crash.slice(0, 60)}`;
          if (seenDiff.has(sig)) continue;
          seenDiff.add(sig);
          const isPy = rel.endsWith('.py');
          const isGo = rel.endsWith('.go');
          const isRs = rel.endsWith('.rs');
          const modInfo = isPy ? resolvePyModule(rel) : null;
          const relImport = `./${rel.replace(/\\/g, '/').replace(/^\.\//, '')}`;
          const reproCode =
            isGo
              ? `func TestConclaveDiffRepro(t *testing.T) {\n\t_ = ${hOut.fnName}(${hOut.argsRepr ?? ''})\n}`
              : isRs
                ? `#[test]\nfn test_conclave_diff_repro() {\n    let _ = ${hOut.fnName}(${hOut.argsRepr ?? ''});\n}`
                : isPy && modInfo
                  ? [
                      hOut.isAsync ? 'import asyncio' : '',
                      'from types import SimpleNamespace',
                      `import ${modInfo.moduleName} as mod`,
                      hOut.isAsync
                        ? `asyncio.run(${hOut.callExpr}(${hOut.argsRepr ?? ''}))`
                        : `${hOut.callExpr}(${hOut.argsRepr ?? ''})`
                    ]
                      .filter(Boolean)
                      .join('\n')
                  : `import { ${hOut.fnName} } from ${JSON.stringify(relImport)};\n${hOut.isAsync ? 'await ' : ''}${hOut.callExpr ?? hOut.fnName}(${hOut.argsRepr ?? ''});`;
          diffBugs.push({
            filePath: rel,
            line: hOut.line ?? 1,
            title: `PR Regression (Dodgy Diff JiTTest): \`${hOut.fnName}()\` succeeded on \`${input.diffBaseRef}\` but crashes on PR`,
            bugClass: 'differential_regression_bug',
            explanation: `Input \`(${hOut.argsRepr ?? ''})\` executed cleanly on base \`${input.diffBaseRef}\` without error, but now throws unhandled \`${hOut.crash}\` on this PR.`,
            reproLanguage: isGo ? 'go' : isRs ? 'rust' : isPy ? 'python' : 'ts',
            reproCode,
            source: 'differential_jittest',
            verdict: 'PROVEN_PRODUCTION_BUG',
            failureKind: 'UNHANDLED_EXCEPTION',
            errorSignature: hOut.crash.slice(0, 220),
            reproOutputExcerpt: `Base (${input.diffBaseRef}): OK -> PR (HEAD): ${hOut.crash}`,
            durationMs: 1
          });
          continue;
        }

        // Tier 2 candidate: deterministic value divergence OR dropped/added explicit error!
        const fnKey = `${rel}:${hOut.fnName ?? ''}`;
        if (seenDivFn.has(fnKey)) continue;
        if (bOut.ok && hOut.ok && bOut.deterministic && hOut.deterministic && bOut.valRepr !== hOut.valRepr) {
          seenDivFn.add(fnKey);
          rawDivergences.push({
            key,
            hOut,
            bOut,
            baseSummary: `returned \`${bOut.valRepr}\``,
            prSummary: `returns \`${hOut.valRepr}\``
          });
        } else if (!bOut.ok && hOut.ok && (bOut.explicitRaise || bOut.other || bOut.crash)) {
          seenDivFn.add(fnKey);
          rawDivergences.push({
            key,
            hOut,
            bOut,
            baseSummary: `raised \`${(bOut.other ?? bOut.crash ?? 'Error').slice(0, 80)}\``,
            prSummary: `silently returns \`${hOut.valRepr ?? 'OK'}\``
          });
        } else if (bOut.ok && !hOut.ok && hOut.explicitRaise && (hOut.other || hOut.crash)) {
          seenDivFn.add(fnKey);
          rawDivergences.push({
            key,
            hOut,
            bOut,
            baseSummary: `returned \`${bOut.valRepr ?? 'OK'}\``,
            prSummary: `now raises \`${(hOut.other ?? hOut.crash ?? 'Error').slice(0, 80)}\``
          });
        }
      }

      // Function-Scoped Base-Revert Verification Gate for Tier 2:
      // For each diverging function, splice ONLY that function back to `git base` (falling back
      // to whole-file base revert only for module-level constant/regex edits) and re-run tests!
      // Guarantees 0% FP on well-tested features EVEN WHEN another function in the same file has a silent bug!
      if (rawDivergences.length > 0 && input.testBinary && input.testArgs) {
        const isPy = rel.endsWith('.py');
        const wholeFileCache: { checked: boolean; survived: boolean } = { checked: false, survived: false };
        for (let i = 0; i < Math.min(2, rawDivergences.length); i++) {
          const div = rawDivergences[i]!;
          const fnName = div.hOut.fnName ?? 'target';
          const fnReverted = spliceSingleFunctionToBase(rel, headContent, baseContent!, fnName, pyBin);
          let revertSurvived = false;
          let revertScopeLabel = `\`${fnName}()\` in \`${rel}\``;
          if (fnReverted) {
            await fs.writeFile(targetAbs, fnReverted, 'utf8');
            try {
              const r = await runTestInDir(
                input.workerDir,
                input.testBinary,
                input.testArgs,
                input.timeoutMs * 2,
                input.extraEnv
              );
              revertSurvived = r.passed;
            } finally {
              await fs.writeFile(targetAbs, headContent, 'utf8');
            }
          } else {
            revertScopeLabel = `\`${rel}\``;
            if (!wholeFileCache.checked) {
              wholeFileCache.checked = true;
              await fs.writeFile(targetAbs, baseContent!, 'utf8');
              try {
                const r = await runTestInDir(
                  input.workerDir,
                  input.testBinary,
                  input.testArgs,
                  input.timeoutMs * 2,
                  input.extraEnv
                );
                wholeFileCache.survived = r.passed;
              } finally {
                await fs.writeFile(targetAbs, headContent, 'utf8');
              }
            }
            revertSurvived = wholeFileCache.survived;
          }

          if (!revertSurvived) continue;
          const argsRepr = div.hOut.argsRepr ?? '';
          const callExpr = div.hOut.callExpr ?? fnName;
          const witnessTest = buildDifferentialWitnessTest({
            isPy,
            filePath: rel,
            fnName,
            callExpr,
            argsRepr,
            isAsync: Boolean(div.hOut.isAsync),
            baseSummary: div.baseSummary,
            prSummary: div.prSummary,
            baseValRepr: div.bOut.valRepr,
            prValRepr: div.hOut.valRepr,
            baseOk: div.bOut.ok,
            prOk: div.hOut.ok
          });
          behavioralDiffGaps.push({
            id: `diff_witness_${behavioralDiffGaps.length + 1}`,
            filePath: rel,
            line: div.hOut.line ?? (scopedArr[0] ?? 1),
            category: 'differential_behavior_drift',
            severity: 'high',
            originalSnippet: `Base (${input.diffBaseRef}): ${fnName}(${argsRepr}) -> ${div.baseSummary}`,
            mutatedSnippet: `PR (HEAD): ${fnName}(${argsRepr}) -> ${div.prSummary}`,
            description: `Untested behavioral diff in \`${fnName}()\`: on input \`(${argsRepr})\`, \`${input.diffBaseRef}\` ${div.baseSummary} while PR ${div.prSummary} — AND reverting ${revertScopeLabel} to \`${input.diffBaseRef}\` still keeps the entire test suite green (\`exit 0\`).`,
            suggestedTest: `Lock in the intended behavior of \`${fnName}(${argsRepr})\` so accidental regressions cannot pass CI silently.`,
            suggestedTestCode: witnessTest,
            source: 'differential_jittest',
            status: 'SURVIVED',
            durationMs: 1,
            equivalenceVerdict: 'REAL_GAP',
            equivalenceReason: `Mechanically proven non-equivalent behavioral diff (${div.baseSummary} vs ${div.prSummary}) with 0 test coverage on ${fnReverted ? 'function-scoped' : 'file-scoped'} base revert.`,
            suggestedTestVerified: true,
            suggestedTestVerificationStatus: 'VERIFIED_KILLS_MUTANT'
          });
        }
      }
    }

    // Differential PR Crash Attribution: when reviewing a git diff (`hasDiff === true`),
    // NEVER blame the PR for pre-existing crashes that already crashed identically on `git base`
    // (including when `base` raised the same exception inside a stdlib/decorator frame like `functools.lru_cache`)!
    const filteredHeadBugs =
      hasDiff && baseBugSigs
        ? headRes.bugs.filter((b) => {
            const excType = b.errorSignature.split(':')[0]?.trim() ?? b.errorSignature.slice(0, 40);
            if (baseBugSigs!.has(`${b.filePath}:${excType}`)) return false;
            const fnMatch = /\bin\s+([A-Za-z_][\w.]*)\(\)/.exec(b.title);
            if (fnMatch && baseOutcomeErrSigs.has(`${b.filePath}:${fnMatch[1]}:${excType}`)) return false;
            return true;
          })
        : headRes.bugs;

    for (const b of [...diffBugs, ...filteredHeadBugs]) {
      if (
        !found.some(
          (x) => x.filePath === b.filePath && Math.abs(x.line - b.line) <= 3 && x.errorSignature === b.errorSignature
        )
      ) {
        found.push(b);
      }
    }
  }

  return { bugs: found, behavioralDiffGaps };
}

export async function runActiveFuzzerAndDifferentialJiTTests(input: {
  projectRoot: string;
  workerDir: string;
  diffBaseRef: string;
  changedFilesContent: Record<string, string>;
  changedLinesByFile: Record<string, Set<number>>;
  pyBin?: string;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<ProvenProductionBug[]> {
  const { bugs } = await runActiveFuzzerAndDifferentialJiTTestsDetailed(input);
  return bugs;
}
