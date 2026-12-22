/**
 * AST-Modulo-Refactoring Hunk-Revert Oracle (`hunk-revert-oracle.ts`).
 *
 * Solves the two fundamental blind spots of syntactic operator mutation on real AI-agent PRs:
 *   1. Non-operator semantic edits (e.g., `dmp_sqf_norm(f, u, K)` -> `dmp_sqf_norm(F, u, K)`,
 *      `.only("pk")` -> `.select_related().only("pk")`, `f.ex != 0` -> `not f.ex.is_zero`,
 *      missing/wrong method calls or argument permutations) produce ZERO traditional AST operator mutants.
 *   2. Naive file/hunk revert flags behavior-preserving refactors (local variable extraction,
 *      renaming, type annotations, docstrings, comments, helper extraction, if-return/ternary rewrites).
 *
 * Theorem (AST-Modulo-Refactoring Hunk Revert — AMHR):
 *   Given a modified function or diff hunk H = (H_base -> H_PR):
 *     (a) Normalize both `base` and `PR` ASTs via type/docstring stripping, intra-file newly-added
 *         helper inlining, single-use local-temporary substitution, if-return/ternary & De-Morgan
 *         canonicalization, comparison symmetry, and positional alpha-renaming.
 *     (b) If `normAST(PR) === normAST(base)`, H is a behavior-preserving refactor -> emit 0 faults (0% FP).
 *     (c) Otherwise `H` introduces a genuine semantic delta. Splice `H` back to `H_base` as a
 *         `high`-severity candidate mutant and execute the repository's test suite:
 *           - Properly tested feature or bug-fix PR -> test suite FAILS (`KILLED`, 0% FP).
 *           - Green-CI Lie / untested behavioral change -> test suite PASSES (`SURVIVED`, caught!).
 */

import { spawnSync } from 'node:child_process';
import ts from 'typescript';
import type { ProposedSemanticFault } from './ach-engine.js';
import { discoverPythonToolchain, normalizePath } from './ast-mutators.js';

const PYTHON_AMHR_ANALYZER_SCRIPT = String.raw`
import ast, copy, json, sys

def strip_docstrings_and_types(tree):
    class Stripper(ast.NodeTransformer):
        def _clean_body(self, body):
            out = []
            for idx, stmt in enumerate(body):
                # Strip leading docstring
                if idx == 0 and isinstance(stmt, ast.Expr) and isinstance(getattr(stmt, "value", None), ast.Constant) and isinstance(stmt.value.value, str):
                    continue
                if isinstance(stmt, ast.Pass):
                    continue
                # Strip TYPE_CHECKING blocks
                if isinstance(stmt, ast.If):
                    t = stmt.test
                    if (isinstance(t, ast.Name) and t.id == "TYPE_CHECKING") or (isinstance(t, ast.Attribute) and t.attr == "TYPE_CHECKING"):
                        continue
                # Convert AnnAssign -> Assign (or drop bare x: int without value)
                if isinstance(stmt, ast.AnnAssign):
                    if stmt.value is None:
                        continue
                    stmt = ast.Assign(targets=[stmt.target], value=stmt.value)
                s2 = self.visit(stmt)
                if s2 is not None:
                    out.append(s2)
            return out or [ast.Pass()]

        def visit_Module(self, node):
            node.body = [
                s for s in self._clean_body(node.body)
                if not (isinstance(s, ast.ImportFrom) and s.module in ("__future__", "typing", "typing_extensions"))
            ]
            return node

        def visit_FunctionDef(self, node):
            node.returns = None
            for a in (node.args.posonlyargs + node.args.args + node.args.kwonlyargs):
                a.annotation = None
            if node.args.vararg:
                node.args.vararg.annotation = None
            if node.args.kwarg:
                node.args.kwarg.annotation = None
            node.body = self._clean_body(node.body)
            return node

        def visit_AsyncFunctionDef(self, node):
            return self.visit_FunctionDef(node)

        def visit_ClassDef(self, node):
            node.body = self._clean_body(node.body)
            return node

    return Stripper().visit(copy.deepcopy(tree))

def count_name_loads(nodes):
    counts = {}
    for n in nodes:
        for sub in ast.walk(n):
            if isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Load):
                counts[sub.id] = counts.get(sub.id, 0) + 1
    return counts

def has_store_to(nodes, var_set):
    for n in nodes:
        for sub in ast.walk(n):
            if isinstance(sub, ast.Name) and isinstance(sub.ctx, (ast.Store, ast.Del)) and sub.id in var_set:
                return True
    return False

def is_pure_enough_for_multi_inline(expr):
    for sub in ast.walk(expr):
        if isinstance(sub, (ast.Call, ast.Await, ast.Yield, ast.YieldFrom, ast.NamedExpr)):
            return False
    return True

def subst_expr(node, env):
    class Sub(ast.NodeTransformer):
        def visit_Name(self, n):
            if isinstance(n.ctx, ast.Load) and n.id in env:
                return copy.deepcopy(env[n.id])
            return n
    return Sub().visit(copy.deepcopy(node))

def normalize_stmt_list(stmts, helper_map):
    # 1. Inline newly-added single-return intra-file helper calls
    if helper_map:
        class HelperInliner(ast.NodeTransformer):
            def visit_Call(self, node):
                self.generic_visit(node)
                if isinstance(node.func, ast.Name) and node.func.id in helper_map and not node.keywords:
                    params, ret_expr = helper_map[node.func.id]
                    if len(params) == len(node.args):
                        b_env = {p: a for p, a in zip(params, node.args)}
                        return subst_expr(ret_expr, b_env)
                return node
        stmts = [HelperInliner().visit(copy.deepcopy(s)) for s in stmts]

    # 2. Sequential single-use (or pure multi-use) local temporary inlining within basic block
    changed = True
    rounds = 0
    while changed and rounds < 6:
        changed = False
        rounds += 1
        new_stmts = []
        i = 0
        while i < len(stmts):
            st = stmts[i]
            if (
                isinstance(st, ast.Assign)
                and len(st.targets) == 1
                and isinstance(st.targets[0], ast.Name)
            ):
                vname = st.targets[0].id
                rest = stmts[i + 1 :]
                loads = count_name_loads(rest).get(vname, 0)
                rhs_vars = {
                    sub.id for sub in ast.walk(st.value)
                    if isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Load)
                }
                # Safe to inline if vname is not reassigned later (or if vname is reassigned on the very next statement and only used there)
                reassigned = has_store_to(rest, {vname})
                rhs_mutated = has_store_to(rest, rhs_vars)
                if not reassigned and not rhs_mutated and ((loads == 1) or (loads > 1 and is_pure_enough_for_multi_inline(st.value))):
                    rest_sub = [subst_expr(r, {vname: st.value}) for r in rest]
                    stmts = new_stmts + rest_sub
                    changed = True
                    break
                # Special case: x = f(x) self-update followed by single read and no further stores
                if vname in rhs_vars and not reassigned and loads == 1 and not has_store_to(rest, rhs_vars - {vname}):
                    rest_sub = [subst_expr(r, {vname: st.value}) for r in rest]
                    stmts = new_stmts + rest_sub
                    changed = True
                    break
            new_stmts.append(st)
            i += 1
        if not changed:
            stmts = new_stmts

    # 2b. Drop dead identity assignments (x = x) exposed after local-alias inlining
    stmts = [
        st for st in stmts
        if not (
            isinstance(st, ast.Assign)
            and len(st.targets) == 1
            and isinstance(st.targets[0], ast.Name)
            and isinstance(st.value, ast.Name)
            and st.targets[0].id == st.value.id
        )
    ]

    # 3. Canonicalize if c: return A (or if c: x = E) followed by return B (or return x) -> return A if c else B
    if (
        len(stmts) >= 2
        and isinstance(stmts[-2], ast.If)
        and not stmts[-2].orelse
        and len(stmts[-2].body) == 1
        and isinstance(stmts[-1], ast.Return)
    ):
        b = stmts[-1].value or ast.Constant(value=None)
        if isinstance(stmts[-2].body[0], ast.Return):
            a = stmts[-2].body[0].value or ast.Constant(value=None)
            stmts = stmts[:-2] + [ast.Return(value=ast.IfExp(test=stmts[-2].test, body=a, orelse=b))]
        elif (
            isinstance(stmts[-2].body[0], ast.Assign)
            and len(stmts[-2].body[0].targets) == 1
            and isinstance(stmts[-2].body[0].targets[0], ast.Name)
            and isinstance(b, ast.Name)
            and stmts[-2].body[0].targets[0].id == b.id
        ):
            stmts = stmts[:-2] + [ast.Return(value=ast.IfExp(test=stmts[-2].test, body=stmts[-2].body[0].value, orelse=b))]

    out = []
    for st in stmts:
        if isinstance(st, ast.If):
            st.body = normalize_stmt_list(st.body, helper_map)
            st.orelse = normalize_stmt_list(st.orelse, helper_map) if st.orelse else []
            if (
                len(st.body) == 1
                and len(st.orelse) == 1
                and isinstance(st.body[0], ast.Return)
                and isinstance(st.orelse[0], ast.Return)
            ):
                a = st.body[0].value or ast.Constant(value=None)
                b = st.orelse[0].value or ast.Constant(value=None)
                out.append(ast.Return(value=ast.IfExp(test=st.test, body=a, orelse=b)))
                continue
        out.append(st)
    return out

def canonical_sexpr(node, alpha_map=None, next_idx=None):
    if alpha_map is None:
        alpha_map = {}
    if next_idx is None:
        next_idx = [0]

    if node is None:
        return "None"
    if isinstance(node, list):
        return "[" + ",".join(canonical_sexpr(x, alpha_map, next_idx) for x in node) + "]"

    # Strip truthiness-preserving bool(x) in boolean-test positions (IfExp, If, Not)
    if isinstance(node, ast.IfExp) and isinstance(node.test, ast.Call) and isinstance(node.test.func, ast.Name) and node.test.func.id == "bool" and len(node.test.args) == 1 and not node.test.keywords:
        return canonical_sexpr(ast.IfExp(test=node.test.args[0], body=node.body, orelse=node.orelse), alpha_map, next_idx)
    if isinstance(node, ast.If) and isinstance(node.test, ast.Call) and isinstance(node.test.func, ast.Name) and node.test.func.id == "bool" and len(node.test.args) == 1 and not node.test.keywords:
        return canonical_sexpr(ast.If(test=node.test.args[0], body=node.body, orelse=node.orelse), alpha_map, next_idx)

    # Negated ternary normalization: (B if c else A) when test is not c
    if isinstance(node, ast.IfExp) and isinstance(node.test, ast.UnaryOp) and isinstance(node.test.op, ast.Not):
        return canonical_sexpr(ast.IfExp(test=node.test.operand, body=node.orelse, orelse=node.body), alpha_map, next_idx)

    # Not(Compare) normalization: not (a == b) -> a != b, not (a is b) -> a is not b, not (a in b) -> a not in b
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not) and isinstance(node.operand, ast.Compare) and len(node.operand.ops) == 1:
        op = node.operand.ops[0]
        inv = {ast.Eq: ast.NotEq, ast.NotEq: ast.Eq, ast.Is: ast.IsNot, ast.IsNot: ast.Is, ast.In: ast.NotIn, ast.NotIn: ast.In}.get(type(op))
        if inv:
            return canonical_sexpr(ast.Compare(left=node.operand.left, ops=[inv()], comparators=node.operand.comparators), alpha_map, next_idx)

    # Comparison symmetry: a > b -> b < a, a >= b -> b <= a
    if isinstance(node, ast.Compare) and len(node.ops) == 1:
        op = node.ops[0]
        if isinstance(op, ast.Gt):
            return canonical_sexpr(ast.Compare(left=node.comparators[0], ops=[ast.Lt()], comparators=[node.left]), alpha_map, next_idx)
        if isinstance(op, ast.GtE):
            return canonical_sexpr(ast.Compare(left=node.comparators[0], ops=[ast.LtE()], comparators=[node.left]), alpha_map, next_idx)

    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        local_map = dict(alpha_map)
        local_idx = [next_idx[0]]
        all_args = node.args.posonlyargs + node.args.args + node.args.kwonlyargs
        for a in all_args:
            if a.arg not in ("self", "cls"):
                local_map[a.arg] = f"_v{local_idx[0]}"
                local_idx[0] += 1
        # Bind local Store targets deterministically in encounter order
        for sub in ast.walk(node):
            if isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Store) and sub.id not in local_map:
                local_map[sub.id] = f"_v{local_idx[0]}"
                local_idx[0] += 1
        defaults_s = canonical_sexpr(node.args.defaults + node.args.kw_defaults, local_map, local_idx)
        body_s = canonical_sexpr(node.body, local_map, local_idx)
        kind = "AsyncFn" if isinstance(node, ast.AsyncFunctionDef) else "Fn"
        return f"{kind}({node.name},argc={len(all_args)},def={defaults_s},body={body_s})"

    if isinstance(node, ast.Name):
        mapped = alpha_map.get(node.id, node.id)
        return f"N({mapped})"

    if isinstance(node, ast.AST):
        fields = []
        for fname, fval in ast.iter_fields(node):
            if fname in ("ctx", "type_comment"):
                continue
            fields.append(f"{fname}={canonical_sexpr(fval, alpha_map, next_idx)}")
        return f"{type(node).__name__}({','.join(fields)})"

    return repr(node)

def collect_functions_by_qualname(tree):
    fns = {}
    classes = {}
    assigns = {}
    def walk_scope(body, prefix="", in_class=False, in_fn=False):
        seen_assign_names = {}
        if not in_fn:
            for node in body:
                if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
                    tname = node.targets[0].id
                    seen_assign_names[tname] = seen_assign_names.get(tname, 0) + 1
                elif isinstance(node, ast.AnnAssign) and node.value is not None and isinstance(node.target, ast.Name):
                    tname = node.target.id
                    seen_assign_names[tname] = seen_assign_names.get(tname, 0) + 1
        for node in body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                qn = f"{prefix}{node.name}"
                fns[qn] = (node, prefix, in_class, len(body))
                walk_scope(node.body, qn + ".", in_class=False, in_fn=True)
            elif isinstance(node, ast.ClassDef):
                qn = f"{prefix}{node.name}"
                classes[qn] = (node, prefix, in_class, len(body))
                walk_scope(node.body, f"{qn}.", in_class=True, in_fn=in_fn)
            elif not in_fn and isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
                tname = node.targets[0].id
                if seen_assign_names.get(tname, 0) == 1 and tname not in ("__all__", "__version__", "logger", "log"):
                    assigns[f"{prefix}{tname}"] = node
            elif not in_fn and isinstance(node, ast.AnnAssign) and node.value is not None and isinstance(node.target, ast.Name):
                tname = node.target.id
                if seen_assign_names.get(tname, 0) == 1 and tname not in ("__all__", "__version__", "logger", "log"):
                    assigns[f"{prefix}{tname}"] = node
    walk_scope(tree.body, "", in_class=False, in_fn=False)
    return fns, classes, assigns

def normalize_stmt_list_tracking(stmts, helper_map, used_helpers):
    if helper_map:
        class HelperInliner(ast.NodeTransformer):
            def visit_Call(self, node):
                self.generic_visit(node)
                if isinstance(node.func, ast.Name) and node.func.id in helper_map and not node.keywords:
                    params, ret_expr = helper_map[node.func.id]
                    if len(params) == len(node.args):
                        used_helpers.add(node.func.id)
                        b_env = {p: a for p, a in zip(params, node.args)}
                        return subst_expr(ret_expr, b_env)
                return node
        stmts = [HelperInliner().visit(copy.deepcopy(s)) for s in stmts]
    return normalize_stmt_list(stmts, {})

req = json.loads(sys.stdin.read())
base_src = req["base"]
head_src = req["head"]

try:
    raw_b_tree = ast.parse(base_src)
    raw_h_tree = ast.parse(head_src)
    b_tree = strip_docstrings_and_types(raw_b_tree)
    h_tree = strip_docstrings_and_types(raw_h_tree)
except SyntaxError:
    print(json.dumps({"parseError": True, "changedFunctions": [], "changedAssignments": [], "addedNodes": [], "refactorFunctions": []}))
    raise SystemExit(0)

b_fns, b_classes, b_assigns = collect_functions_by_qualname(b_tree)
h_fns, h_classes, h_assigns = collect_functions_by_qualname(h_tree)

# Collect newly-added single-return helpers in head (absent in base) for intra-file helper-extraction refactors
helper_map = {}
for qn, (fn_node, _p, _ic, _bl) in h_fns.items():
    if qn not in b_fns and "." not in qn:
        if len(fn_node.body) <= 4:
            norm_b = normalize_stmt_list(fn_node.body, {})
            if len(norm_b) == 1 and isinstance(norm_b[0], ast.Return) and norm_b[0].value is not None:
                if not fn_node.args.vararg and not fn_node.args.kwarg and not fn_node.args.kwonlyargs:
                    params = [a.arg for a in fn_node.args.args]
                    helper_map[fn_node.name] = (params, norm_b[0].value)

# Parse raw line spans from unstripped trees so line slicing is exact
raw_b_fns, raw_b_classes, raw_b_assigns = collect_functions_by_qualname(raw_b_tree)
raw_h_fns, raw_h_classes, raw_h_assigns = collect_functions_by_qualname(raw_h_tree)

changed_functions = []
changed_assignments = []
added_nodes = []
refactor_functions = []
used_refactor_helpers = set()

for qn, (h_fn, _p, _ic, _bl) in h_fns.items():
    if qn not in b_fns:
        continue
    b_fn = b_fns[qn][0]
    h_copy = copy.deepcopy(h_fn)
    b_copy = copy.deepcopy(b_fn)
    inlined_here = set()
    h_copy.body = normalize_stmt_list_tracking(h_copy.body, helper_map, inlined_here)
    b_copy.body = normalize_stmt_list(b_copy.body, {})
    h_sig = canonical_sexpr(h_copy)
    b_sig = canonical_sexpr(b_copy)
    rh_tup = raw_h_fns.get(qn)
    rb_tup = raw_b_fns.get(qn)
    if not (rh_tup and rb_tup):
        continue
    rh, rb = rh_tup[0], rb_tup[0]
    h_start = min([rh.lineno] + [d.lineno for d in rh.decorator_list])
    b_start = min([rb.lineno] + [d.lineno for d in rb.decorator_list])
    if h_sig != b_sig:
        changed_functions.append({
            "qualname": qn,
            "headStart": h_start,
            "headEnd": rh.end_lineno,
            "baseStart": b_start,
            "baseEnd": rb.end_lineno,
        })
    else:
        used_refactor_helpers.update(inlined_here)
        refactor_functions.append({
            "qualname": qn,
            "headStart": h_start,
            "headEnd": rh.end_lineno,
        })

# Check modified module-level and class-body assignments (regexes, lookup tables, constants)
for qn, h_asgn in h_assigns.items():
    if qn not in b_assigns:
        continue
    b_asgn = b_assigns[qn]
    rh = raw_h_assigns.get(qn)
    rb = raw_b_assigns.get(qn)
    if not (rh and rb):
        continue
    h_val = h_asgn.value
    b_val = b_asgn.value
    if canonical_sexpr(h_val) != canonical_sexpr(b_val):
        changed_assignments.append({
            "qualname": qn,
            "headStart": rh.lineno,
            "headEnd": rh.end_lineno,
            "baseStart": rb.lineno,
            "baseEnd": rb.end_lineno,
        })
    else:
        refactor_functions.append({
            "qualname": qn,
            "headStart": rh.lineno,
            "headEnd": rh.end_lineno,
        })

# Classify newly-added top-level/class-level classes, functions, and methods
new_class_prefixes = set()
for qn, (h_cls, prefix, in_class, parent_body_len) in h_classes.items():
    if qn in b_classes:
        continue
    # Skip nested classes inside another newly-added class
    if any(qn.startswith(p) for p in new_class_prefixes):
        continue
    # Skip empty marker exception subclasses (class FooError(Exception): pass)
    if len(h_cls.body) == 1 and isinstance(h_cls.body[0], ast.Pass):
        continue
    rh_tup = raw_h_classes.get(qn)
    if not rh_tup:
        continue
    rh = rh_tup[0]
    h_start = min([rh.lineno] + [d.lineno for d in rh.decorator_list])
    new_class_prefixes.add(qn + ".")
    added_nodes.append({
        "qualname": qn,
        "kind": "class",
        "headStart": h_start,
        "headEnd": rh.end_lineno,
        "colOffset": rh.col_offset,
        "needsPass": in_class and parent_body_len <= 1,
    })

for qn, (h_fn, prefix, in_class, parent_body_len) in h_fns.items():
    if qn in b_fns:
        continue
    rh_tup = raw_h_fns.get(qn)
    if not rh_tup:
        continue
    rh = rh_tup[0]
    h_start = min([rh.lineno] + [d.lineno for d in rh.decorator_list])
    if qn in used_refactor_helpers:
        refactor_functions.append({
            "qualname": qn,
            "headStart": h_start,
            "headEnd": rh.end_lineno,
        })
        continue
    # Skip methods inside a newly-added class (covered by deleting the class itself)
    if any(qn.startswith(p) for p in new_class_prefixes):
        continue
    # Only emit top-level functions or direct methods on an existing class (skip inner nested closures)
    if prefix and not in_class:
        continue
    added_nodes.append({
        "qualname": qn,
        "kind": "method" if in_class else "function",
        "headStart": h_start,
        "headEnd": rh.end_lineno,
        "colOffset": rh.col_offset,
        "needsPass": in_class and parent_body_len <= 1,
    })

print(json.dumps({
    "parseError": False,
    "changedFunctions": changed_functions,
    "changedAssignments": changed_assignments,
    "addedNodes": added_nodes,
    "refactorFunctions": refactor_functions,
}))
`;

interface UnifiedDiffHunk {
  baseStart: number;
  baseCount: number;
  headStart: number;
  headCount: number;
}

function parseFileUnifiedHunks(baseSrc: string, headSrc: string, unifiedDiffForFile: string): UnifiedDiffHunk[] {
  const hunks: UnifiedDiffHunk[] = [];
  for (const line of unifiedDiffForFile.split(/\r?\n/)) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m) continue;
    hunks.push({
      baseStart: Number(m[1]),
      baseCount: m[2] !== undefined ? Number(m[2]) : 1,
      headStart: Number(m[3]),
      headCount: m[4] !== undefined ? Number(m[4]) : 1
    });
  }
  return hunks;
}

/**
 * TypeScript / JavaScript AST-Modulo-Refactoring Normalizer.
 * Strips types/comments/const-vs-let/block-braces, inlines single-use local temporaries
 * and newly-added intra-file single-return helpers, canonicalizes `if (c) return A; return B;`
 * into `return c ? A : B;`, and alpha-normalizes local identifiers.
 */
function findTsSemanticChangedFunctions(
  filePath: string,
  baseSrc: string,
  headSrc: string
): {
  changed: Array<{
    qualname: string;
    kind: 'function' | 'assignment' | 'added';
    headStartOffset: number;
    headEndOffset: number;
    baseStartOffset: number;
    baseEndOffset: number;
    headLine: number;
    headEndLine: number;
  }>;
  refactorSpans: Array<{ startLine: number; endLine: number }>;
} {
  const sfBase = ts.createSourceFile(filePath, baseSrc, ts.ScriptTarget.Latest, true);
  const sfHead = ts.createSourceFile(filePath, headSrc, ts.ScriptTarget.Latest, true);

  interface TsFnEntry {
    name: string;
    node: ts.FunctionLikeDeclaration;
    stmtStart: number;
    stmtEnd: number;
    line: number;
    sf: ts.SourceFile;
  }

  interface TsAssignEntry {
    name: string;
    initializer: ts.Expression;
    stmtStart: number;
    stmtEnd: number;
    line: number;
    sf: ts.SourceFile;
  }

  const collectSymbols = (
    sf: ts.SourceFile
  ): { fns: Map<string, TsFnEntry>; assigns: Map<string, TsAssignEntry> } => {
    const fns = new Map<string, TsFnEntry>();
    const assigns = new Map<string, TsAssignEntry>();
    const visit = (node: ts.Node, prefix: string): void => {
      if (ts.isFunctionDeclaration(node) && node.name && node.body) {
        const qn = `${prefix}${node.name.text}`;
        fns.set(qn, {
          name: qn,
          node,
          stmtStart: node.getStart(sf),
          stmtEnd: node.getEnd(),
          line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
          sf
        });
      } else if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name) && decl.initializer) {
            if (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) {
              const qn = `${prefix}${decl.name.text}`;
              fns.set(qn, {
                name: qn,
                node: decl.initializer,
                stmtStart: node.getStart(sf),
                stmtEnd: node.getEnd(),
                line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
                sf
              });
            } else if (node.declarationList.declarations.length === 1 && !prefix) {
              const qn = decl.name.text;
              assigns.set(qn, {
                name: qn,
                initializer: decl.initializer,
                stmtStart: node.getStart(sf),
                stmtEnd: node.getEnd(),
                line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
                sf
              });
            }
          }
        }
      } else if (ts.isClassDeclaration(node) && node.name) {
        for (const mem of node.members) {
          if (ts.isMethodDeclaration(mem) && ts.isIdentifier(mem.name) && mem.body) {
            const qn = `${prefix}${node.name.text}.${mem.name.text}`;
            fns.set(qn, {
              name: qn,
              node: mem,
              stmtStart: mem.getStart(sf),
              stmtEnd: mem.getEnd(),
              line: sf.getLineAndCharacterOfPosition(mem.getStart(sf)).line + 1,
              sf
            });
          }
        }
      }
    };
    for (const st of sf.statements) visit(st, '');
    return { fns, assigns };
  };

  const { fns: bFns, assigns: bAssigns } = collectSymbols(sfBase);
  const { fns: hFns, assigns: hAssigns } = collectSymbols(sfHead);

  const unwrapExpr = (e: ts.Expression): ts.Expression => {
    let cur = e;
    while (
      ts.isParenthesizedExpression(cur) ||
      ts.isAsExpression(cur) ||
      ts.isNonNullExpression(cur) ||
      (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(cur))
    ) {
      cur = cur.expression;
    }
    return cur;
  };

  const PURE_GLOBAL_FNS = new Set(['Boolean', 'Number', 'String', 'BigInt', 'parseInt', 'parseFloat', 'isNaN', 'isFinite']);
  const PURE_MATH_METHODS = new Set(['abs', 'floor', 'ceil', 'round', 'trunc', 'min', 'max', 'sign', 'sqrt', 'pow', 'log', 'log10', 'log2', 'exp', 'sin', 'cos', 'tan', 'clz32', 'imul']);

  const isPureBuiltinCall = (n: ts.CallExpression): boolean => {
    const callee = unwrapExpr(n.expression);
    if (ts.isIdentifier(callee) && PURE_GLOBAL_FNS.has(callee.text)) return true;
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
      if (callee.expression.text === 'Math' && PURE_MATH_METHODS.has(callee.name.text)) return true;
      if (callee.expression.text === 'Array' && callee.name.text === 'isArray') return true;
      if (callee.expression.text === 'Number' && (callee.name.text === 'isNaN' || callee.name.text === 'isFinite' || callee.name.text === 'isInteger')) return true;
    }
    return false;
  };

  const isPureTsExpr = (expr: ts.Expression): boolean => {
    let pure = true;
    const walk = (n: ts.Node): void => {
      if (!pure) return;
      if (ts.isCallExpression(n)) {
        if (!isPureBuiltinCall(n)) {
          pure = false;
          return;
        }
        for (const a of n.arguments) walk(a);
        return;
      }
      if (
        ts.isNewExpression(n) ||
        ts.isAwaitExpression(n) ||
        ts.isYieldExpression(n)
      ) {
        pure = false;
        return;
      }
      if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      ) {
        pure = false;
        return;
      }
      if (
        (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
        (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)
      ) {
        pure = false;
        return;
      }
      ts.forEachChild(n, walk);
    };
    walk(expr);
    return pure;
  };

  const collectReferencedIds = (expr: ts.Expression): Set<string> => {
    const ids = new Set<string>();
    const walk = (n: ts.Node): void => {
      if (ts.isPropertyAccessExpression(n)) {
        walk(n.expression);
        return;
      }
      if (ts.isIdentifier(n)) {
        ids.add(n.text);
        return;
      }
      ts.forEachChild(n, walk);
    };
    walk(expr);
    return ids;
  };

  const stripBoolCoercionCanon = (c: string): string => {
    let cur = c.trim();
    for (let guard = 0; guard < 4; guard++) {
      if (cur.startsWith('CALL(ID(Boolean),[') && cur.endsWith('])')) {
        const inner = cur.slice('CALL(ID(Boolean),['.length, -2);
        // Ensure brackets are balanced (i.e. single argument to Boolean(...))
        let depth = 0;
        let singleArg = true;
        for (let i = 0; i < inner.length; i++) {
          const ch = inner[i];
          if (ch === '(' || ch === '[' || ch === '{') depth++;
          else if (ch === ')' || ch === ']' || ch === '}') depth--;
          else if (ch === ',' && depth === 0) {
            singleArg = false;
            break;
          }
          if (depth < 0) {
            singleArg = false;
            break;
          }
        }
        if (singleArg && depth === 0 && inner.length > 0) {
          cur = inner;
          continue;
        }
      }
      const dblBangPrefix = `UN(${ts.SyntaxKind.ExclamationToken},UN(${ts.SyntaxKind.ExclamationToken},`;
      if (cur.startsWith(dblBangPrefix) && cur.endsWith('))')) {
        cur = cur.slice(dblBangPrefix.length, -2);
        continue;
      }
      break;
    }
    return cur;
  };

  const normalizeCondWrapperCanon = (exprStr: string): string => {
    if (!exprStr.startsWith('COND(') || !exprStr.endsWith(')')) return exprStr;
    const body = exprStr.slice(5, -1);
    let depth = 0;
    let firstComma = -1;
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') depth--;
      else if (ch === ',' && depth === 0) {
        firstComma = i;
        break;
      }
    }
    if (firstComma === -1) return exprStr;
    const rawCond = body.slice(0, firstComma);
    const normCond = stripBoolCoercionCanon(rawCond);
    return normCond === rawCond ? exprStr : `COND(${normCond}${body.slice(firstComma)})`;
  };

  const renderExprCanonStandalone = (
    rawE: ts.Expression,
    sf: ts.SourceFile,
    alpha: Map<string, string>,
    env: Map<string, string>,
    newHelpers: Map<string, { params: string[]; retExprText: string }>,
    usedHelpers?: Set<string>
  ): string => {
    const exprToCanon = (e0: ts.Expression): string => {
      const e = unwrapExpr(e0);
      if (ts.isIdentifier(e)) {
        if (env.has(e.text)) return env.get(e.text)!;
        return `ID(${alpha.get(e.text) ?? e.text})`;
      }
      if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) {
        return `STR(${JSON.stringify(e.text)})`;
      }
      if (ts.isTemplateExpression(e)) {
        const spans = e.templateSpans
          .map((sp) => `${exprToCanon(sp.expression)}:${JSON.stringify(sp.literal.text)}`)
          .join(',');
        return `TPL(${JSON.stringify(e.head.text)},[${spans}])`;
      }
      if (ts.isTypeOfExpression(e)) {
        return `TYPEOF(${exprToCanon(e.expression)})`;
      }
      if (ts.isNumericLiteral(e)) {
        return `NUM(${Number(e.text)})`;
      }
      if (e.kind === ts.SyntaxKind.TrueKeyword) return 'BOOL(true)';
      if (e.kind === ts.SyntaxKind.FalseKeyword) return 'BOOL(false)';
      if (e.kind === ts.SyntaxKind.NullKeyword) return 'NULL';
      if (ts.isPrefixUnaryExpression(e)) {
        if (e.operator === ts.SyntaxKind.ExclamationToken) {
          const inner = unwrapExpr(e.operand);
          if (ts.isBinaryExpression(inner)) {
            if (inner.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
              return `BIN(!==,${exprToCanon(inner.left)},${exprToCanon(inner.right)})`;
            }
            if (inner.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
              return `BIN(===,${exprToCanon(inner.left)},${exprToCanon(inner.right)})`;
            }
          }
        }
        return `UN(${e.operator},${exprToCanon(e.operand)})`;
      }
      if (ts.isBinaryExpression(e)) {
        const op = e.operatorToken.kind;
        if (op === ts.SyntaxKind.GreaterThanToken) {
          return `BIN(<,${exprToCanon(e.right)},${exprToCanon(e.left)})`;
        }
        if (op === ts.SyntaxKind.GreaterThanEqualsToken) {
          return `BIN(<=,${exprToCanon(e.right)},${exprToCanon(e.left)})`;
        }
        return `BIN(${e.operatorToken.getText(sf)},${exprToCanon(e.left)},${exprToCanon(e.right)})`;
      }
      if (ts.isConditionalExpression(e)) {
        const cond = unwrapExpr(e.condition);
        if (ts.isPrefixUnaryExpression(cond) && cond.operator === ts.SyntaxKind.ExclamationToken) {
          return `COND(${stripBoolCoercionCanon(exprToCanon(cond.operand))},${exprToCanon(e.whenFalse)},${exprToCanon(e.whenTrue)})`;
        }
        return `COND(${stripBoolCoercionCanon(exprToCanon(cond))},${exprToCanon(e.whenTrue)},${exprToCanon(e.whenFalse)})`;
      }
      if (ts.isCallExpression(e)) {
        const callee = unwrapExpr(e.expression);
        if (ts.isIdentifier(callee) && newHelpers.has(callee.text)) {
          const h = newHelpers.get(callee.text)!;
          if (h.params.length === e.arguments.length) {
            usedHelpers?.add(callee.text);
            let inlined = h.retExprText;
            h.params.forEach((_pName, idx) => {
              const argCanon = exprToCanon(e.arguments[idx]!);
              inlined = inlined.split(`ID(_hp${idx})`).join(argCanon);
            });
            return normalizeCondWrapperCanon(inlined);
          }
        }
        return `CALL(${exprToCanon(callee)},[${e.arguments.map((a) => exprToCanon(a)).join(',')}])`;
      }
      if (ts.isNewExpression(e)) {
        return `NEW(${exprToCanon(e.expression)},[${(e.arguments ?? []).map((a) => exprToCanon(a)).join(',')}])`;
      }
      if (ts.isPropertyAccessExpression(e)) {
        return `PROP(${exprToCanon(e.expression)},${e.name.text})`;
      }
      if (ts.isElementAccessExpression(e)) {
        return `IDX(${exprToCanon(e.expression)},${exprToCanon(e.argumentExpression)})`;
      }
      if (ts.isArrayLiteralExpression(e)) {
        return `ARR([${e.elements.map((el) => exprToCanon(el)).join(',')}])`;
      }
      if (ts.isObjectLiteralExpression(e)) {
        const props = e.properties.map((pr) => {
          if (ts.isPropertyAssignment(pr)) {
            return `${pr.name.getText(sf)}:${exprToCanon(pr.initializer)}`;
          }
          if (ts.isShorthandPropertyAssignment(pr)) {
            return `${pr.name.text}:${exprToCanon(pr.name)}`;
          }
          return pr.getText(sf);
        });
        return `OBJ({${props.sort().join(',')}})`;
      }
      return `RAW(${e.getText(sf).replace(/\s+/g, ' ')})`;
    };
    return exprToCanon(rawE);
  };

  const renderCanonicalFn = (
    entry: TsFnEntry,
    newHelpers: Map<string, { params: string[]; retExprText: string }>,
    usedHelpers?: Set<string>
  ): string => {
    const sf = entry.sf;
    const alpha = new Map<string, string>();
    let nextVar = 0;
    for (const p of entry.node.parameters) {
      if (ts.isIdentifier(p.name)) {
        alpha.set(p.name.text, `_v${nextVar++}`);
      }
    }

    const exprToCanon = (rawE: ts.Expression, env: Map<string, string>): string =>
      renderExprCanonStandalone(rawE, sf, alpha, env, newHelpers, usedHelpers);

    if (!entry.node.body) return '';
    if (!ts.isBlock(entry.node.body)) {
      return `RET(${exprToCanon(entry.node.body, new Map())})`;
    }

    const countIdUses = (nodes: readonly ts.Node[], name: string): { reads: number; writes: number } => {
      let reads = 0, writes = 0;
      const walk = (n: ts.Node): void => {
        if (
          ts.isBinaryExpression(n) &&
          n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
          n.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
          ts.isIdentifier(n.left) &&
          n.left.text === name
        ) {
          writes++;
          walk(n.right);
          return;
        }
        if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
            (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) &&
            ts.isIdentifier(n.operand) && n.operand.text === name) {
          writes++;
          return;
        }
        if (ts.isPropertyAccessExpression(n)) {
          walk(n.expression);
          return;
        }
        if (ts.isIdentifier(n) && n.text === name) {
          reads++;
        }
        ts.forEachChild(n, walk);
      };
      for (const st of nodes) walk(st);
      return { reads, writes };
    };

    const stmtsToCanon = (stmts: readonly ts.Statement[], parentEnv: Map<string, string>): string[] => {
      const env = new Map(parentEnv);
      const out: Array<{ kind: 'ret'; val: string } | { kind: 'if_ret'; cond: string; val: string } | { kind: 'other'; text: string }> = [];

      for (let i = 0; i < stmts.length; i++) {
        const st = stmts[i]!;
        if (ts.isEmptyStatement(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) continue;
        if (ts.isVariableStatement(st) && st.declarationList.declarations.length === 1) {
          const decl = st.declarationList.declarations[0]!;
          if (ts.isIdentifier(decl.name) && decl.initializer) {
            const vName = decl.name.text;
            const rest = stmts.slice(i + 1);
            const { reads, writes } = countIdUses(rest, vName);
            const initCanon = exprToCanon(decl.initializer, env);
            const rhsIds = collectReferencedIds(decl.initializer);
            let rhsMutated = false;
            for (const rid of rhsIds) {
              if (countIdUses(rest, rid).writes > 0) {
                rhsMutated = true;
                break;
              }
            }
            const isPureCanonText = (c: string): boolean => {
              if (c.includes('NEW(')) return false;
              const stripped = c
                .replace(/CALL\(PROP\(ID\(Math\),(?:abs|floor|ceil|round|trunc|min|max|sign|sqrt|pow|log|log10|log2|exp|sin|cos|tan|clz32|imul)\),/g, 'PURE(')
                .replace(/CALL\(ID\((?:Boolean|Number|String|BigInt|parseInt|parseFloat|isNaN|isFinite)\),/g, 'PURE(')
                .replace(/CALL\(PROP\(ID\(Array\),isArray\),/g, 'PURE(')
                .replace(/CALL\(PROP\(ID\(Number\),is(?:NaN|Finite|Integer)\),/g, 'PURE(');
              return !stripped.includes('CALL(');
            };
            const canonIsPure = isPureCanonText(initCanon);
            if (writes === 0 && !rhsMutated && (reads <= 1 || (reads > 1 && isPureTsExpr(decl.initializer) && canonIsPure))) {
              if (reads >= 1) env.set(vName, initCanon);
              continue;
            }
            if (!alpha.has(vName)) alpha.set(vName, `_v${nextVar++}`);
            out.push({ kind: 'other', text: `VAR(${alpha.get(vName)}=${initCanon})` });
            continue;
          }
        }
        if (ts.isReturnStatement(st)) {
          out.push({ kind: 'ret', val: st.expression ? exprToCanon(st.expression, env) : 'UNDEF' });
          continue;
        }
        if (ts.isThrowStatement(st)) {
          out.push({ kind: 'other', text: `THROW(${st.expression ? exprToCanon(st.expression, env) : 'UNDEF'})` });
          continue;
        }
        if (ts.isExpressionStatement(st)) {
          out.push({ kind: 'other', text: `EXPR(${exprToCanon(st.expression, env)})` });
          continue;
        }
        if (ts.isSwitchStatement(st)) {
          const clauses = st.caseBlock.clauses.map((cl) => {
            const body = stmtsToCanon(cl.statements, env).join(';');
            return ts.isCaseClause(cl) ? `CASE(${exprToCanon(cl.expression, env)}:[${body}])` : `DEFAULT([${body}])`;
          });
          out.push({ kind: 'other', text: `SWITCH(${exprToCanon(st.expression, env)},[${clauses.join(',')}])` });
          continue;
        }
        if (ts.isBlock(st)) {
          const inner = stmtsToCanon(st.statements, env);
          for (const s of inner) out.push({ kind: 'other', text: s });
          continue;
        }
        if (ts.isIfStatement(st)) {
          const unwrapSingle = (s: ts.Statement): ts.Statement[] => (ts.isBlock(s) ? Array.from(s.statements) : [s]);
          const thenC = stmtsToCanon(unwrapSingle(st.thenStatement), env);
          const elseC = st.elseStatement ? stmtsToCanon(unwrapSingle(st.elseStatement), env) : [];
          const condCanon = stripBoolCoercionCanon(exprToCanon(st.expression, env));
          if (thenC.length === 1 && elseC.length === 1 && thenC[0]!.startsWith('RET(') && elseC[0]!.startsWith('RET(')) {
            const a = thenC[0]!.slice(4, -1);
            const b = elseC[0]!.slice(4, -1);
            out.push({ kind: 'ret', val: `COND(${condCanon},${a},${b})` });
            continue;
          }
          if (thenC.length === 1 && elseC.length === 0 && thenC[0]!.startsWith('RET(')) {
            out.push({ kind: 'if_ret', cond: condCanon, val: thenC[0]!.slice(4, -1) });
            continue;
          }
          out.push({ kind: 'other', text: `IF(${condCanon},[${thenC.join(';')}],[${elseC.join(';')}])` });
          continue;
        }
        out.push({ kind: 'other', text: `ST(${st.getText(sf).replace(/\s+/g, ' ')})` });
      }

      // Collapse trailing `if (c) return A; return B;` -> `RET(COND(c, A, B))`
      if (out.length >= 2 && out[out.length - 2]!.kind === 'if_ret' && out[out.length - 1]!.kind === 'ret') {
        const ir = out[out.length - 2] as { kind: 'if_ret'; cond: string; val: string };
        const rr = out[out.length - 1] as { kind: 'ret'; val: string };
        out.splice(out.length - 2, 2, { kind: 'ret', val: `COND(${ir.cond},${ir.val},${rr.val})` });
      }

      return out.map((item) =>
        item.kind === 'ret'
          ? `RET(${item.val})`
          : item.kind === 'if_ret'
            ? `IF(${item.cond},[RET(${item.val})],[])`
            : item.text
      );
    };

    return stmtsToCanon(entry.node.body.statements, new Map()).join(';');
  };

  // Discover newly-added single-return helpers in head (absent in base)
  const newHelpers = new Map<string, { params: string[]; retExprText: string }>();
  for (const [qn, hEntry] of hFns.entries()) {
    if (!bFns.has(qn) && !qn.includes('.')) {
      const params = hEntry.node.parameters
        .map((p) => (ts.isIdentifier(p.name) ? p.name.text : null))
        .filter((x): x is string => Boolean(x));
      if (params.length === hEntry.node.parameters.length) {
        const canon = renderCanonicalFn(hEntry, new Map());
        if (canon.startsWith('RET(') && !canon.includes(';')) {
          let retExpr = canon.slice(4, -1);
          params.forEach((_p, idx) => {
            retExpr = retExpr.split(`ID(_v${idx})`).join(`ID(_hp${idx})`);
          });
          newHelpers.set(qn, { params, retExprText: retExpr });
        }
      }
    }
  }

  const changed: Array<{
    qualname: string;
    kind: 'function' | 'assignment' | 'added';
    headStartOffset: number;
    headEndOffset: number;
    baseStartOffset: number;
    baseEndOffset: number;
    headLine: number;
    headEndLine: number;
  }> = [];
  const refactorSpans: Array<{ startLine: number; endLine: number }> = [];
  const usedRefactorHelpers = new Set<string>();

  for (const [qn, hEntry] of hFns.entries()) {
    const fnEndLine = sfHead.getLineAndCharacterOfPosition(hEntry.stmtEnd).line + 1;
    const bEntry = bFns.get(qn);
    if (!bEntry) continue;
    if (baseSrc.slice(bEntry.stmtStart, bEntry.stmtEnd) === headSrc.slice(hEntry.stmtStart, hEntry.stmtEnd)) {
      continue;
    }
    const inlinedHere = new Set<string>();
    const hCanon = renderCanonicalFn(hEntry, newHelpers, inlinedHere);
    const bCanon = renderCanonicalFn(bEntry, new Map());
    if (hCanon !== bCanon) {
      changed.push({
        qualname: qn,
        kind: 'function',
        headStartOffset: hEntry.stmtStart,
        headEndOffset: hEntry.stmtEnd,
        baseStartOffset: bEntry.stmtStart,
        baseEndOffset: bEntry.stmtEnd,
        headLine: hEntry.line,
        headEndLine: fnEndLine
      });
    } else {
      for (const uh of inlinedHere) usedRefactorHelpers.add(uh);
      refactorSpans.push({ startLine: hEntry.line, endLine: fnEndLine });
    }
  }

  // Modified top-level assignments (regexes, tables, constants)
  for (const [qn, hAsgn] of hAssigns.entries()) {
    const bAsgn = bAssigns.get(qn);
    if (!bAsgn) continue;
    const endLine = sfHead.getLineAndCharacterOfPosition(hAsgn.stmtEnd).line + 1;
    if (baseSrc.slice(bAsgn.stmtStart, bAsgn.stmtEnd) === headSrc.slice(hAsgn.stmtStart, hAsgn.stmtEnd)) {
      continue;
    }
    const hCanon = renderExprCanonStandalone(hAsgn.initializer, sfHead, new Map(), new Map(), new Map());
    const bCanon = renderExprCanonStandalone(bAsgn.initializer, sfBase, new Map(), new Map(), new Map());
    if (hCanon !== bCanon) {
      changed.push({
        qualname: qn,
        kind: 'assignment',
        headStartOffset: hAsgn.stmtStart,
        headEndOffset: hAsgn.stmtEnd,
        baseStartOffset: bAsgn.stmtStart,
        baseEndOffset: bAsgn.stmtEnd,
        headLine: hAsgn.line,
        headEndLine: endLine
      });
    } else {
      refactorSpans.push({ startLine: hAsgn.line, endLine });
    }
  }

  // Newly-added TS/JS functions or methods (non-refactor)
  for (const [qn, hEntry] of hFns.entries()) {
    if (bFns.has(qn)) continue;
    const fnEndLine = sfHead.getLineAndCharacterOfPosition(hEntry.stmtEnd).line + 1;
    if (usedRefactorHelpers.has(qn)) {
      refactorSpans.push({ startLine: hEntry.line, endLine: fnEndLine });
      continue;
    }
    changed.push({
      qualname: qn,
      kind: 'added',
      headStartOffset: hEntry.stmtStart,
      headEndOffset: hEntry.stmtEnd,
      baseStartOffset: 0,
      baseEndOffset: 0,
      headLine: hEntry.line,
      headEndLine: fnEndLine
    });
  }

  return { changed, refactorSpans };
}

export interface AmhrAnalysisResult {
  faults: ProposedSemanticFault[];
  refactorSpans: Array<{ filePath: string; startLine: number; endLine: number }>;
  amhrSpanByFaultId: Record<string, { filePath: string; startLine: number; endLine: number }>;
}

export function analyzeAstModuloRefactor(input: {
  projectRoot: string;
  diffBaseRef: string;
  changedFilesContent: Record<string, string>;
  changedLinesByFile: Record<string, Set<number>>;
  pyBin?: string;
  maxFaults?: number;
}): AmhrAnalysisResult {
  const maxFaults = input.maxFaults ?? 6;
  const faults: ProposedSemanticFault[] = [];
  const refactorSpans: Array<{ filePath: string; startLine: number; endLine: number }> = [];
  const amhrSpanByFaultId: Record<string, { filePath: string; startLine: number; endLine: number }> = {};
  const pyBin = input.pyBin ?? discoverPythonToolchain().pythonBin;
  const perFileCandidates: Array<Array<{ fault: ProposedSemanticFault; span: { filePath: string; startLine: number; endLine: number } }>> = [];
  let seq = 0;

  for (const [rawRel, headContent] of Object.entries(input.changedFilesContent)) {
    const rel = normalizePath(rawRel);
    if (
      /\.(?:test|spec)\.|_test\.(?:py|go)$|^tests?\//.test(rel) ||
      !(rel.endsWith('.py') || /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(rel))
    ) {
      continue;
    }

    const baseRes = spawnSync('git', ['show', `${input.diffBaseRef}:${rel}`], {
      cwd: input.projectRoot,
      encoding: 'utf8',
      timeout: 5_000,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024
    });
    if (baseRes.status !== 0 || !baseRes.stdout || baseRes.stdout === headContent) {
      continue;
    }
    const baseContent = baseRes.stdout;
    const fileFaults: Array<{ fault: ProposedSemanticFault; span: { filePath: string; startLine: number; endLine: number } }> = [];

    if (rel.endsWith('.py') && pyBin) {
      const ana = spawnSync(pyBin, ['-c', PYTHON_AMHR_ANALYZER_SCRIPT], {
        input: JSON.stringify({ base: baseContent, head: headContent }),
        encoding: 'utf8',
        timeout: 8_000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024
      });
      if (ana.status !== 0 || !ana.stdout) continue;
      let parsed: {
        parseError?: boolean;
        changedFunctions?: Array<{
          qualname: string;
          headStart: number;
          headEnd: number;
          baseStart: number;
          baseEnd: number;
        }>;
        changedAssignments?: Array<{
          qualname: string;
          headStart: number;
          headEnd: number;
          baseStart: number;
          baseEnd: number;
        }>;
        addedNodes?: Array<{
          qualname: string;
          kind: 'class' | 'method' | 'function';
          headStart: number;
          headEnd: number;
          colOffset: number;
          needsPass?: boolean;
        }>;
        refactorFunctions?: Array<{ qualname: string; headStart: number; headEnd: number }>;
      };
      try {
        parsed = JSON.parse(ana.stdout.trim());
      } catch {
        continue;
      }
      if (parsed.parseError) continue;
      for (const rf of parsed.refactorFunctions ?? []) {
        refactorSpans.push({ filePath: rel, startLine: rf.headStart, endLine: rf.headEnd });
      }

      const changedFns = parsed.changedFunctions ?? [];
      const changedAsgns = parsed.changedAssignments ?? [];
      const addedNodes = parsed.addedNodes ?? [];
      if (changedFns.length === 0 && changedAsgns.length === 0 && addedNodes.length === 0) {
        continue;
      }

      const headLinesKeep = headContent.match(/[^\r\n]*(?:\r?\n|$)/g)?.filter((x, i, a) => !(i === a.length - 1 && x === '')) ?? [];
      const baseLinesKeep = baseContent.match(/[^\r\n]*(?:\r?\n|$)/g)?.filter((x, i, a) => !(i === a.length - 1 && x === '')) ?? [];
      const lineOffsets: number[] = [0];
      for (const l of headLinesKeep) {
        lineOffsets.push(lineOffsets[lineOffsets.length - 1]! + l.length);
      }
      const useCrlf = headContent.includes('\r\n');
      const eol = useCrlf ? '\r\n' : '\n';

      const diffRes = spawnSync('git', ['diff', '--unified=0', input.diffBaseRef, '--', rel], {
        cwd: input.projectRoot,
        encoding: 'utf8',
        timeout: 5_000,
        windowsHide: true
      });
      const hunks = diffRes.status === 0 ? parseFileUnifiedHunks(baseContent, headContent, diffRes.stdout) : [];
      const scopedSet = input.changedLinesByFile[rel];

      const pickAnchor = (startLn: number, endLn: number): number => {
        if (scopedSet && scopedSet.size > 0) {
          for (const ln of Array.from(scopedSet).sort((a, b) => a - b)) {
            if (ln >= startLn && ln <= endLn) return ln;
          }
        }
        const ov = hunks.find((h) => h.headStart <= endLn && h.headStart + Math.max(1, h.headCount) - 1 >= startLn);
        return ov ? ov.headStart : startLn;
      };

      // 1. Modified existing functions (innermost first)
      const innermost = changedFns.filter(
        (fn) => !changedFns.some((other) => other.qualname !== fn.qualname && other.qualname.startsWith(`${fn.qualname}.`))
      );
      for (const fn of innermost) {
        if (fileFaults.length >= maxFaults) break;
        const startOffset = lineOffsets[fn.headStart - 1];
        const endOffset = lineOffsets[fn.headEnd];
        if (typeof startOffset !== 'number' || typeof endOffset !== 'number' || endOffset <= startOffset) continue;
        const origFnRaw = headContent.slice(startOffset, endOffset);
        let baseFnRaw = baseLinesKeep
          .slice(fn.baseStart - 1, fn.baseEnd)
          .map((l) => l.replace(/\r?\n$/, ''))
          .join(eol);
        if (origFnRaw.endsWith('\n')) baseFnRaw += eol;
        if (!origFnRaw.trim() || !baseFnRaw.trim() || origFnRaw === baseFnRaw) continue;

        const anchorLine = pickAnchor(fn.headStart, fn.headEnd);
        const faultId = `amhr_py_${++seq}`;
        fileFaults.push({
          span: { filePath: rel, startLine: fn.headStart, endLine: fn.headEnd },
          fault: {
            id: faultId,
            filePath: rel,
            line: anchorLine,
            category: 'differential_behavior_drift',
            severity: 'high',
            description: `Untested Behavioral Diff in \`${fn.qualname}()\`: AST-modulo-refactoring proves non-equivalent semantic change vs. \`${input.diffBaseRef}\`, yet reverting \`${fn.qualname}()\` to \`${input.diffBaseRef}\` leaves all tests passing`,
            originalSnippet: origFnRaw.trimEnd().split(/\r?\n/).slice(0, 14).join('\n'),
            mutatedSnippet: baseFnRaw.trimEnd().split(/\r?\n/).slice(0, 14).join('\n'),
            startOffset,
            endOffset,
            rawMutatedToken: baseFnRaw,
            suggestedTest: `Add a regression test exercising the modified behavior of \`${fn.qualname}()\` around line ${anchorLine} that fails on \`${input.diffBaseRef}\` and passes on this PR.`,
            source: 'builtin_semantic'
          }
        });
      }

      // 2. Modified module-level / class-body assignments (regexes, constants, lookup tables)
      for (const asgn of changedAsgns) {
        if (fileFaults.length >= maxFaults) break;
        const startOffset = lineOffsets[asgn.headStart - 1];
        const endOffset = lineOffsets[asgn.headEnd];
        if (typeof startOffset !== 'number' || typeof endOffset !== 'number' || endOffset <= startOffset) continue;
        const origRaw = headContent.slice(startOffset, endOffset);
        let baseRaw = baseLinesKeep
          .slice(asgn.baseStart - 1, asgn.baseEnd)
          .map((l) => l.replace(/\r?\n$/, ''))
          .join(eol);
        if (origRaw.endsWith('\n')) baseRaw += eol;
        if (!origRaw.trim() || !baseRaw.trim() || origRaw === baseRaw) continue;

        const anchorLine = pickAnchor(asgn.headStart, asgn.headEnd);
        const faultId = `amhr_py_assign_${++seq}`;
        fileFaults.push({
          span: { filePath: rel, startLine: asgn.headStart, endLine: asgn.headEnd },
          fault: {
            id: faultId,
            filePath: rel,
            line: anchorLine,
            category: 'differential_behavior_drift',
            severity: 'high',
            description: `Untested Behavioral Diff in \`${asgn.qualname}\`: AST-modulo-refactoring proves non-equivalent definition change vs. \`${input.diffBaseRef}\`, yet reverting \`${asgn.qualname}\` to \`${input.diffBaseRef}\` leaves all tests passing`,
            originalSnippet: origRaw.trimEnd().split(/\r?\n/).slice(0, 14).join('\n'),
            mutatedSnippet: baseRaw.trimEnd().split(/\r?\n/).slice(0, 14).join('\n'),
            startOffset,
            endOffset,
            rawMutatedToken: baseRaw,
            suggestedTest: `Add a regression test exercising the modified definition of \`${asgn.qualname}\` around line ${anchorLine} that fails on \`${input.diffBaseRef}\` and passes on this PR.`,
            source: 'builtin_semantic'
          }
        });
      }

      // 3. Newly-added non-refactor functions, methods, and classes (deletion revert)
      for (const added of addedNodes) {
        if (fileFaults.length >= maxFaults) break;
        const startOffset = lineOffsets[added.headStart - 1];
        const endOffset = lineOffsets[added.headEnd];
        if (typeof startOffset !== 'number' || typeof endOffset !== 'number' || endOffset <= startOffset) continue;
        const origRaw = headContent.slice(startOffset, endOffset);
        if (!origRaw.trim()) continue;
        const replacementRaw = added.needsPass ? `${' '.repeat(added.colOffset)}pass${eol}` : '';
        const anchorLine = pickAnchor(added.headStart, added.headEnd);
        const faultId = `amhr_py_new_${++seq}`;
        const label = added.kind === 'class' ? `class ${added.qualname}` : `${added.qualname}()`;
        fileFaults.push({
          span: { filePath: rel, startLine: added.headStart, endLine: added.headEnd },
          fault: {
            id: faultId,
            filePath: rel,
            line: anchorLine,
            category: 'differential_behavior_drift',
            severity: 'high',
            description: `Untested New ${added.kind === 'class' ? 'Class' : added.kind === 'method' ? 'Method' : 'Function'} \`${label}\`: removing this newly-added definition (reverting to \`${input.diffBaseRef}\`) leaves all tests passing`,
            originalSnippet: origRaw.trimEnd().split(/\r?\n/).slice(0, 14).join('\n'),
            mutatedSnippet: added.needsPass ? `${' '.repeat(added.colOffset)}pass` : `# removed newly-added ${label}`,
            startOffset,
            endOffset,
            rawMutatedToken: replacementRaw,
            suggestedTest: `Add a regression test exercising newly-added \`${label}\` around line ${anchorLine} that fails when it is removed.`,
            source: 'builtin_semantic'
          }
        });
      }
    } else {
      const tsRes = findTsSemanticChangedFunctions(rel, baseContent, headContent);
      for (const rs of tsRes.refactorSpans) {
        refactorSpans.push({ filePath: rel, startLine: rs.startLine, endLine: rs.endLine });
      }
      const scopedSet = input.changedLinesByFile[rel];
      for (const fn of tsRes.changed) {
        if (fileFaults.length >= maxFaults) break;
        const origFnSnippet = headContent.slice(fn.headStartOffset, fn.headEndOffset);
        const baseFnSnippet = fn.kind === 'added' ? '' : baseContent.slice(fn.baseStartOffset, fn.baseEndOffset);
        if (!origFnSnippet || (fn.kind !== 'added' && (!baseFnSnippet || origFnSnippet === baseFnSnippet))) continue;

        let anchorLine = fn.headLine;
        if (scopedSet && scopedSet.size > 0) {
          for (const ln of Array.from(scopedSet).sort((a, b) => a - b)) {
            if (ln >= fn.headLine && ln <= fn.headEndLine) {
              anchorLine = ln;
              break;
            }
          }
        }

        const faultId =
          fn.kind === 'added'
            ? `amhr_ts_new_${++seq}`
            : fn.kind === 'assignment'
              ? `amhr_ts_assign_${++seq}`
              : `amhr_ts_${++seq}`;
        const symLabel = fn.kind === 'assignment' ? fn.qualname : `${fn.qualname}()`;
        fileFaults.push({
          span: { filePath: rel, startLine: fn.headLine, endLine: fn.headEndLine },
          fault: {
            id: faultId,
            filePath: rel,
            line: anchorLine,
            category: 'differential_behavior_drift',
            severity: 'high',
            description:
              fn.kind === 'added'
                ? `Untested New Symbol \`${symLabel}\`: removing this newly-added definition (reverting to \`${input.diffBaseRef}\`) leaves all tests passing`
                : `Untested Behavioral Diff in \`${symLabel}\`: AST-modulo-refactoring proves non-equivalent semantic change vs. \`${input.diffBaseRef}\`, yet reverting \`${symLabel}\` to \`${input.diffBaseRef}\` leaves all tests passing`,
            originalSnippet: origFnSnippet.split(/\r?\n/).slice(0, 14).join('\n'),
            mutatedSnippet:
              fn.kind === 'added'
                ? `// removed newly-added ${symLabel}`
                : baseFnSnippet.split(/\r?\n/).slice(0, 14).join('\n'),
            startOffset: fn.headStartOffset,
            endOffset: fn.headEndOffset,
            rawMutatedToken: baseFnSnippet,
            suggestedTest: `Add a regression test exercising \`${symLabel}\` around line ${anchorLine} that fails on \`${input.diffBaseRef}\` and passes on this PR.`,
            source: 'builtin_semantic'
          }
        });
      }
    }

    if (fileFaults.length > 0) {
      perFileCandidates.push(fileFaults);
    }
  }

  // Round-robin multi-file scheduling so multi-file PRs cover every modified file evenly
  let round = 0;
  while (faults.length < maxFaults) {
    let addedInRound = false;
    for (const bucket of perFileCandidates) {
      if (faults.length >= maxFaults) break;
      const entry = bucket[round];
      if (entry) {
        faults.push(entry.fault);
        amhrSpanByFaultId[entry.fault.id] = entry.span;
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    round++;
  }

  return { faults, refactorSpans, amhrSpanByFaultId };
}

export function extractAstModuloRefactorHunkRevertFaults(input: {
  projectRoot: string;
  diffBaseRef: string;
  changedFilesContent: Record<string, string>;
  changedLinesByFile: Record<string, Set<number>>;
  pyBin?: string;
  maxFaults?: number;
}): ProposedSemanticFault[] {
  return analyzeAstModuloRefactor(input).faults;
}
