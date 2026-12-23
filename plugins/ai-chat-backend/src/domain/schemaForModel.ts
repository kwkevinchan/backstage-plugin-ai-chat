/*
 * Copyright 2026 The backstage-plugin-ai-chat Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * The copy of a tool input schema that is sent to the model.
 *
 * Some providers reject a request when any tool schema contains a `$ref`
 * cycle. Every tool is sent on every call, so one such schema breaks the
 * turn. This rewrites only that copy: the stored schema still validates
 * arguments. A schema with no cycle is returned as the same object.
 *
 * The walk never throws. Anything unexpected becomes `{ type: 'object' }`.
 */

const MAX_EXPANDED_NODES = 2000;
/** Collapse walks the schema tree only, but a bug must not run away. */
const MAX_COLLAPSED_NODES = 100_000;

const SIZE_LIMIT = Symbol('schema-for-model-size-limit');

const FIXED_DESCRIPTION =
  'Nested value. The description of the tool shows its structure.';

/** Keywords whose value is a map of name to schema. The names are field names. */
const MAP_OF_SCHEMAS = new Set([
  'properties',
  'patternProperties',
  'dependentSchemas',
]);

/** Keywords whose value is an array of schemas. */
const LIST_OF_SCHEMAS = new Set(['anyOf', 'oneOf', 'allOf', 'prefixItems']);

/**
 * Combinators do not introduce a new field. A branch of one of these keeps
 * the place of the schema that contains it.
 */
const COMBINATORS = new Set(['anyOf', 'oneOf', 'allOf']);

/** Keywords whose value is one schema, besides `items` (which may be an array). */
const ONE_SCHEMA = new Set([
  'additionalItems',
  'additionalProperties',
  'unevaluatedItems',
  'unevaluatedProperties',
  'contains',
  'propertyNames',
  'not',
  'if',
  'then',
  'else',
]);

type SchemaObject = Record<string, unknown>;

type Place =
  | { kind: 'root' }
  | { kind: 'field'; name: string }
  | { kind: 'inside'; name: string };

type Frame = { node: SchemaObject; place: Place };

type Mode = 'expand' | 'collapse';

const ROOT_PLACE: Place = { kind: 'root' };

function isSchemaObject(value: unknown): value is SchemaObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSchema(value: unknown): boolean {
  return typeof value === 'boolean' || isSchemaObject(value);
}

function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function ownDescription(node: SchemaObject): string | undefined {
  const value = node.description;
  return typeof value === 'string' ? value : undefined;
}

function withLeadingDescription(
  text: string,
  sibling: string | undefined,
): string {
  return sibling === undefined ? text : `${sibling} ${text}`;
}

/**
 * Percent-decode a JSON Pointer token, then turn `~1` into `/` and `~0` into
 * `~`. `~1` is replaced first so `~01` stays `~1` and is not read as `/`.
 * A broken `%` sequence makes the whole reference unrecognized.
 */
function decodePointerToken(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~');
  } catch {
    return undefined;
  }
}

function arrayIndex(token: string, length: number): number | undefined {
  if (!/^(0|[1-9]\d*)$/.test(token)) return undefined;
  const index = Number(token);
  if (!Number.isInteger(index) || index < 0 || index >= length)
    return undefined;
  return index;
}

/**
 * `#` and `#/` pointers into `root`. Anything else (another document, an
 * anchor, a broken escape, a missing value, or a value that is not a schema
 * object) is unrecognized.
 */
function resolvePointer(ref: string, root: unknown): SchemaObject | undefined {
  if (ref === '#') return isSchemaObject(root) ? root : undefined;
  if (!ref.startsWith('#/')) return undefined;
  const tokens = ref.slice(2).split('/');
  let current: unknown = root;
  for (const raw of tokens) {
    const token = decodePointerToken(raw);
    if (token === undefined) return undefined;
    if (Array.isArray(current)) {
      const index = arrayIndex(token, current.length);
      if (index === undefined) return undefined;
      current = current[index];
      continue;
    }
    if (!isSchemaObject(current) || !hasOwn(current, token)) return undefined;
    current = current[token];
  }
  return isSchemaObject(current) ? current : undefined;
}

function schemaChildren(node: SchemaObject): unknown[] {
  const children: unknown[] = [];
  for (const key of Object.keys(node)) {
    if (key === '$defs' || key === 'definitions') continue;
    const value = node[key];
    if (MAP_OF_SCHEMAS.has(key)) {
      if (isSchemaObject(value)) {
        for (const name of Object.keys(value)) children.push(value[name]);
      }
      continue;
    }
    if (key === 'items' && Array.isArray(value)) {
      children.push(...value);
      continue;
    }
    if (LIST_OF_SCHEMAS.has(key)) {
      if (Array.isArray(value)) children.push(...value);
      continue;
    }
    if (ONE_SCHEMA.has(key) || key === 'items') children.push(value);
  }
  return children;
}

/**
 * True when a schema node is reachable from itself along schema positions and
 * recognized `$ref`s. Nodes that finished without a cycle are not walked
 * again, so a chain of shared references stays linear. `$defs` and
 * `definitions` are not walked; a cycle that lives only there does not count.
 */
function containsCycle(root: unknown): boolean {
  if (!isSchemaObject(root)) return false;
  const visiting = new Set<SchemaObject>();
  const visited = new Set<SchemaObject>();

  const walk = (node: unknown): boolean => {
    if (!isSchemaObject(node)) return false;
    if (visiting.has(node)) return true;
    if (visited.has(node)) return false;
    visiting.add(node);
    if (typeof node.$ref === 'string') {
      const target = resolvePointer(node.$ref, root);
      if (target && walk(target)) return true;
    }
    for (const child of schemaChildren(node)) {
      if (walk(child)) return true;
    }
    visiting.delete(node);
    visited.add(node);
    return false;
  };

  return walk(root);
}

function cloneData(value: unknown, seen = new Map<object, unknown>()): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const cached = seen.get(value);
  if (cached !== undefined) return cached;
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    for (const item of value) copy.push(cloneData(item, seen));
    return copy;
  }
  const copy: SchemaObject = {};
  seen.set(value, copy);
  for (const key of Object.keys(value)) {
    copy[key] = cloneData((value as SchemaObject)[key], seen);
  }
  return copy;
}

function fieldPlace(name: string): Place {
  return { kind: 'field', name };
}

/** A keyword such as `items` or `additionalProperties` steps inside the field. */
function keywordPlace(parent: Place): Place {
  if (parent.kind === 'root') return ROOT_PLACE;
  return { kind: 'inside', name: parent.name };
}

function placeText(place: Place): string {
  if (place.kind === 'field') {
    return `Nested value with the same structure as "${place.name}".`;
  }
  if (place.kind === 'inside') {
    return `Nested value with the same structure as a value inside "${place.name}".`;
  }
  return 'Nested value with the same structure as the input.';
}

type ObjectVerdict = 'yes' | 'no' | 'cycle';

type GuardExpr = { k: 'guard'; c: SchemaObject; f: Expr; id: number };
type ForceExpr = { k: 'force'; m: SchemaObject; f: Expr; id: number };
type CombExpr = {
  k: 'comb';
  op: 'every' | 'some' | 'parts';
  args: Expr[];
  id: number;
};
type Expr = ObjectVerdict | GuardExpr | ForceExpr | CombExpr;

const verdictCache = new WeakMap<object, Map<SchemaObject, ObjectVerdict>>();

function collectNodes(root: unknown): SchemaObject[] {
  const nodes: SchemaObject[] = [];
  const seen = new Set<object>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (!isSchemaObject(value) || seen.has(value)) return;
    seen.add(value);
    nodes.push(value);
    for (const key of Object.keys(value)) walk(value[key]);
  };
  walk(root);
  return nodes;
}

function exprKey(expr: Expr): string {
  return typeof expr === 'string' ? expr : `e${expr.id}`;
}

class ExprGraph {
  private readonly hc = new Map<string, Expr>();
  private nextId = 1;

  private mk(key: string, node: GuardExpr | ForceExpr | CombExpr): Expr {
    const hit = this.hc.get(key);
    if (hit) return hit;
    node.id = this.nextId++;
    this.hc.set(key, node);
    return node;
  }

  guard(c: SchemaObject, ids: Map<SchemaObject, number>, f: Expr): Expr {
    if (f === 'cycle') return f;
    return this.mk(`g${ids.get(c)}|${exprKey(f)}`, {
      k: 'guard',
      c,
      f,
      id: 0,
    });
  }

  force(m: SchemaObject, ids: Map<SchemaObject, number>, f: Expr): Expr {
    if (typeof f === 'string') return f;
    return this.mk(`f${ids.get(m)}|${exprKey(f)}`, {
      k: 'force',
      m,
      f,
      id: 0,
    });
  }

  comb(op: 'every' | 'some' | 'parts', args: Expr[]): Expr {
    return this.mk(`${op}:${args.map(exprKey).join(',')}`, {
      k: 'comb',
      op,
      args,
      id: 0,
    });
  }
}

type VerdictFrame = {
  e: Expr;
  stage: number;
  i: number;
  args: Expr[];
  waiting: boolean;
  child?: Expr;
};

class Substituter {
  private readonly hc = new Map<string, Map<string, Expr>>();
  private nextId = 1;
  private readonly memo = new Map<number, Map<number, Expr>>();
  private readonly ememo = new Map<Expr, Expr>();
  constructor(private readonly ids: Map<SchemaObject, number>) {}

  private mk(
    key: string,
    sub: string,
    node: GuardExpr | ForceExpr | CombExpr,
  ): Expr {
    let bucket = this.hc.get(key);
    if (!bucket) {
      bucket = new Map();
      this.hc.set(key, bucket);
    }
    const hit = bucket.get(sub);
    if (hit) return hit;
    node.id = this.nextId++;
    bucket.set(sub, node);
    return node;
  }

  private idOf(expr: Expr): string {
    return typeof expr === 'string' ? expr : String(expr.id);
  }

  guard(c: SchemaObject, f: Expr): Expr {
    if (f === 'cycle') return f;
    return this.mk(`g${this.ids.get(c)}`, this.idOf(f), {
      k: 'guard',
      c,
      f,
      id: 0,
    });
  }

  force(m: SchemaObject, f: Expr): Expr {
    if (typeof f === 'string') return f;
    return this.mk(`f${this.ids.get(m)}`, this.idOf(f), {
      k: 'force',
      m,
      f,
      id: 0,
    });
  }

  comb(op: 'every' | 'some' | 'parts', args: Expr[]): Expr {
    return this.mk(op, args.map(a => this.idOf(a)).join(','), {
      k: 'comb',
      op,
      args,
      id: 0,
    });
  }

  private memoOf(expr: GuardExpr | ForceExpr | CombExpr): Map<number, Expr> {
    let bucket = this.memo.get(expr.id);
    if (!bucket) {
      bucket = new Map();
      this.memo.set(expr.id, bucket);
    }
    return bucket;
  }

  subst(root: Expr, m: SchemaObject): Expr {
    if (typeof root === 'string') return root;
    const mid = this.ids.get(m) ?? 0;
    const cached = this.memoOf(root).get(mid);
    if (cached !== undefined) return cached;
    const stack: VerdictFrame[] = [
      { e: root, stage: 0, i: 0, args: [], waiting: false },
    ];
    let last: Expr = root;
    const deliver = (value: Expr) => {
      if (stack.length === 0) last = value;
      else stack[stack.length - 1].child = value;
    };
    while (stack.length > 0) {
      const fr = stack[stack.length - 1];
      const e = fr.e;
      if (typeof e === 'string') {
        stack.pop();
        deliver(e);
        continue;
      }
      const bucket = this.memoOf(e);
      const hit = bucket.get(mid);
      if (hit !== undefined) {
        stack.pop();
        deliver(hit);
        continue;
      }
      const kids = e.k === 'comb' ? e.args : [e.f];
      if (fr.stage === 0) {
        fr.stage = 1;
        fr.i = 0;
        fr.args = [];
      }
      if (fr.waiting) {
        fr.args.push(fr.child as Expr);
        fr.waiting = false;
        fr.i++;
      }
      if (fr.i < kids.length) {
        fr.waiting = true;
        stack.push({
          e: kids[fr.i],
          stage: 0,
          i: 0,
          args: [],
          waiting: false,
        });
        continue;
      }
      let result: Expr;
      if (e.k === 'guard') {
        result = e.c === m ? 'cycle' : this.guard(e.c, fr.args[0]);
      } else if (e.k === 'force') {
        result = e.m === m ? fr.args[0] : this.force(e.m, fr.args[0]);
      } else {
        result = this.comb(e.op, fr.args);
      }
      bucket.set(mid, result);
      stack.pop();
      deliver(result);
    }
    return last;
  }

  elim(root: Expr): Expr {
    if (typeof root === 'string') return root;
    const cached = this.ememo.get(root);
    if (cached !== undefined) return cached;
    const stack: VerdictFrame[] = [
      { e: root, stage: 0, i: 0, args: [], waiting: false },
    ];
    let last: Expr = root;
    const deliver = (value: Expr) => {
      if (stack.length === 0) last = value;
      else stack[stack.length - 1].child = value;
    };
    while (stack.length > 0) {
      const fr = stack[stack.length - 1];
      const e = fr.e;
      if (typeof e === 'string') {
        stack.pop();
        deliver(e);
        continue;
      }
      const hit = this.ememo.get(e);
      if (hit !== undefined) {
        stack.pop();
        deliver(hit);
        continue;
      }
      const kids = e.k === 'comb' ? e.args : [e.f];
      if (fr.stage === 0) {
        fr.stage = 1;
        fr.i = 0;
        fr.args = [];
      }
      if (fr.waiting) {
        fr.args.push(fr.child as Expr);
        fr.waiting = false;
        fr.i++;
      }
      if (fr.i < kids.length) {
        fr.waiting = true;
        stack.push({
          e: kids[fr.i],
          stage: 0,
          i: 0,
          args: [],
          waiting: false,
        });
        continue;
      }
      let result: Expr;
      if (e.k === 'guard') result = this.guard(e.c, fr.args[0]);
      else if (e.k === 'force') result = this.subst(fr.args[0], e.m);
      else result = this.comb(e.op, fr.args);
      this.ememo.set(e, result);
      stack.pop();
      deliver(result);
    }
    return last;
  }
}

function combineEvery(vs: ObjectVerdict[]): ObjectVerdict {
  if (vs.length === 0) return 'yes';
  let sawYes = false;
  let sawCycle = false;
  for (const verdict of vs) {
    if (verdict === 'no') return 'no';
    if (verdict === 'yes') sawYes = true;
    else sawCycle = true;
  }
  if (sawYes) return 'yes';
  if (sawCycle) return 'cycle';
  return 'no';
}

function combineSome(vs: ObjectVerdict[]): ObjectVerdict {
  let sawCycle = false;
  for (const verdict of vs) {
    if (verdict === 'yes') return 'yes';
    if (verdict === 'cycle') sawCycle = true;
  }
  return sawCycle ? 'cycle' : 'no';
}

function combineParts(vs: ObjectVerdict[]): ObjectVerdict {
  if (vs.length === 0) return 'no';
  if (vs.some(v => v === 'no')) return 'no';
  if (vs.some(v => v === 'yes')) return 'yes';
  return 'cycle';
}

function evalEmpty(root: Expr): ObjectVerdict {
  if (typeof root === 'string') return root;
  const memo = new Map<Expr, ObjectVerdict>();
  const stack: VerdictFrame[] = [
    { e: root, stage: 0, i: 0, args: [], waiting: false },
  ];
  let last: ObjectVerdict = 'cycle';
  const deliver = (value: ObjectVerdict) => {
    if (stack.length === 0) last = value;
    else stack[stack.length - 1].child = value;
  };
  while (stack.length > 0) {
    const fr = stack[stack.length - 1];
    const e = fr.e;
    if (typeof e === 'string') {
      stack.pop();
      deliver(e);
      continue;
    }
    const hit = memo.get(e);
    if (hit !== undefined) {
      stack.pop();
      deliver(hit);
      continue;
    }
    if (e.k === 'guard') {
      if (fr.stage === 0) {
        fr.stage = 1;
        stack.push({ e: e.f, stage: 0, i: 0, args: [], waiting: false });
        continue;
      }
      const value = fr.child as ObjectVerdict;
      memo.set(e, value);
      stack.pop();
      deliver(value);
      continue;
    }
    if (e.k === 'force') {
      stack.pop();
      deliver('cycle');
      continue;
    }
    if (fr.stage === 0) {
      fr.stage = 1;
      fr.i = 0;
      fr.args = [];
    }
    if (fr.waiting) {
      fr.args.push(fr.child as Expr);
      fr.waiting = false;
      fr.i++;
    }
    if (fr.i < e.args.length) {
      fr.waiting = true;
      stack.push({
        e: e.args[fr.i],
        stage: 0,
        i: 0,
        args: [],
        waiting: false,
      });
      continue;
    }
    const vs = fr.args as unknown as ObjectVerdict[];
    let result: ObjectVerdict;
    if (e.op === 'every') result = combineEvery(vs);
    else if (e.op === 'some') result = combineSome(vs);
    else result = combineParts(vs);
    memo.set(e, result);
    stack.pop();
    deliver(result);
  }
  return last;
}

function mapChildren(
  branches: unknown[],
  node: SchemaObject,
  current: Map<SchemaObject, Expr>,
  graph: ExprGraph,
  ids: Map<SchemaObject, number>,
): Expr[] {
  const out: Expr[] = [];
  for (const value of branches) {
    out.push(childOf(value, node, current, graph, ids));
  }
  return out;
}

function childOf(
  value: unknown,
  node: SchemaObject,
  current: Map<SchemaObject, Expr>,
  graph: ExprGraph,
  ids: Map<SchemaObject, number>,
): Expr {
  if (!isSchemaObject(value)) return 'no';
  const prev = current.get(value) ?? 'cycle';
  return graph.guard(value, ids, graph.force(node, ids, prev));
}

function buildVerdicts(root: unknown): Map<SchemaObject, ObjectVerdict> {
  const nodes = collectNodes(root);
  const ids = new Map<SchemaObject, number>();
  nodes.forEach((node, index) => ids.set(node, index + 1));
  const graph = new ExprGraph();
  let current = new Map<SchemaObject, Expr>();
  for (const node of nodes) current.set(node, 'cycle');
  const limit = nodes.length + 2;
  for (let it = 0; it < limit; it++) {
    const next = new Map<SchemaObject, Expr>();
    let changed = false;
    for (const node of nodes) {
      let body: Expr;
      if (hasOwn(node, 'type')) {
        body =
          node.type === 'object' ||
          (Array.isArray(node.type) &&
            node.type.length > 0 &&
            node.type.every(part => part === 'object'))
            ? 'yes'
            : 'no';
      } else {
        const parts: Expr[] = [];
        for (const key of ['anyOf', 'oneOf'] as const) {
          if (Array.isArray(node[key])) {
            const branches = node[key] as unknown[];
            parts.push(
              branches.length === 0
                ? 'yes'
                : graph.comb(
                    'every',
                    mapChildren(branches, node, current, graph, ids),
                  ),
            );
          }
        }
        if (Array.isArray(node.allOf)) {
          const branches = node.allOf as unknown[];
          parts.push(
            branches.length === 0
              ? 'no'
              : graph.comb(
                  'some',
                  mapChildren(branches, node, current, graph, ids),
                ),
          );
        }
        if (hasOwn(node, '$ref')) {
          const target =
            typeof node.$ref === 'string'
              ? resolvePointer(node.$ref, root)
              : undefined;
          parts.push(
            target ? childOf(target, node, current, graph, ids) : 'no',
          );
        }
        if (parts.length === 0) body = 'no';
        else if (parts.length === 1) body = parts[0];
        else body = graph.comb('parts', parts);
      }
      next.set(node, body);
      if (exprKey(body) !== exprKey(current.get(node) ?? 'cycle'))
        changed = true;
    }
    current = next;
    if (!changed) break;
  }

  const sub = new Substituter(ids);
  const out = new Map<SchemaObject, ObjectVerdict>();
  for (const node of nodes) {
    out.set(node, evalEmpty(sub.elim(current.get(node) ?? 'cycle')));
  }
  return out;
}

/**
 * Whether every value the schema accepts is an object. A schema already on
 * the stack adds no new type, so a loop ends with `cycle`. The empty-stack
 * verdict of every node is computed once per root, without enumerating the
 * sets of blocked ancestors.
 */
function isAlwaysObject(
  schema: unknown,
  root: unknown,
  _stack: SchemaObject[],
): ObjectVerdict {
  if (!isSchemaObject(schema)) return 'no';
  if (!isSchemaObject(root)) return 'no';
  let table = verdictCache.get(root);
  if (!table) {
    table = buildVerdicts(root);
    verdictCache.set(root, table);
  }
  return table.get(schema) ?? 'no';
}

function fixedPlaceholder(sibling: string | undefined): SchemaObject {
  return { description: withLeadingDescription(FIXED_DESCRIPTION, sibling) };
}

function cyclicPlaceholder(
  place: Place,
  target: unknown,
  root: unknown,
  sibling: string | undefined,
): SchemaObject {
  const result: SchemaObject = {};
  if (isAlwaysObject(target, root, []) === 'yes') result.type = 'object';
  result.description = withLeadingDescription(placeText(place), sibling);
  return result;
}

function applySibling(value: unknown, sibling: string | undefined): unknown {
  if (sibling === undefined) return value;
  if (!isSchemaObject(value)) return { description: sibling };
  return { ...value, description: sibling };
}

class Rewriter {
  private count = 0;
  private readonly path: Frame[] = [];

  constructor(private readonly root: unknown, private readonly mode: Mode) {}

  run(): unknown {
    return this.rewrite(this.root, ROOT_PLACE);
  }

  private bump(): void {
    this.count += 1;
    if (this.mode === 'expand' && this.count > MAX_EXPANDED_NODES) {
      throw SIZE_LIMIT;
    }
    if (this.mode === 'collapse' && this.count > MAX_COLLAPSED_NODES) {
      throw new Error('schema collapse did not finish');
    }
  }

  private frameOf(node: SchemaObject): Frame | undefined {
    for (let index = this.path.length - 1; index >= 0; index -= 1) {
      if (this.path[index].node === node) return this.path[index];
    }
    return undefined;
  }

  private rewrite(node: unknown, place: Place): unknown {
    if (typeof node === 'boolean') {
      this.bump();
      return node;
    }
    if (!isSchemaObject(node)) return cloneData(node);
    this.bump();
    const cycle = this.frameOf(node);
    if (cycle)
      return cyclicPlaceholder(cycle.place, node, this.root, undefined);
    this.path.push({ node, place });
    try {
      if (hasOwn(node, '$ref')) return this.rewriteRef(node, place);
      return this.copySchema(node, place);
    } finally {
      this.path.pop();
    }
  }

  private rewriteRef(node: SchemaObject, place: Place): unknown {
    const sibling = ownDescription(node);
    const ref = node.$ref;
    if (typeof ref !== 'string') return fixedPlaceholder(sibling);
    const target = resolvePointer(ref, this.root);
    if (!target) return fixedPlaceholder(sibling);
    const frame = this.frameOf(target);
    if (frame) {
      return cyclicPlaceholder(frame.place, target, this.root, sibling);
    }
    // Collapse never inlines. A reference that is not on the current path
    // becomes the fixed note, so a chain of references cannot grow.
    if (this.mode === 'collapse') return fixedPlaceholder(sibling);
    return applySibling(this.rewrite(target, place), sibling);
  }

  private copySchema(node: SchemaObject, place: Place): SchemaObject {
    const output: SchemaObject = {};
    for (const key of Object.keys(node)) {
      if (key === '$defs' || key === 'definitions') continue;
      const value = node[key];
      if (MAP_OF_SCHEMAS.has(key) && isSchemaObject(value)) {
        const map: SchemaObject = {};
        for (const name of Object.keys(value)) {
          map[name] = this.rewrite(value[name], fieldPlace(name));
        }
        output[key] = map;
        continue;
      }
      if (key === 'items' && Array.isArray(value)) {
        output[key] = value.map(item =>
          this.rewrite(item, keywordPlace(place)),
        );
        continue;
      }
      if (LIST_OF_SCHEMAS.has(key) && Array.isArray(value)) {
        const childPlace = COMBINATORS.has(key) ? place : keywordPlace(place);
        output[key] = value.map(item => this.rewrite(item, childPlace));
        continue;
      }
      if ((ONE_SCHEMA.has(key) || key === 'items') && isSchema(value)) {
        output[key] = this.rewrite(value, keywordPlace(place));
        continue;
      }
      output[key] = cloneData(value);
    }
    return output;
  }
}

function ensureRootObjectType(input: unknown, output: unknown): unknown {
  if (!isSchemaObject(input) || input.type !== 'object') return output;
  if (!isSchemaObject(output) || output.type === 'object') return output;
  const rest = { ...output };
  delete rest.type;
  return { type: 'object', ...rest };
}

/**
 * The schema to send to the model. When `schema` has no cycle this is
 * `schema` itself. When it does, no `$ref` remains. `$defs` and `definitions`
 * are removed. The input is not changed.
 */
export function schemaForModel(schema: unknown): unknown {
  try {
    if (!containsCycle(schema)) return schema;
    let output: unknown;
    try {
      output = new Rewriter(schema, 'expand').run();
    } catch (error) {
      if (error !== SIZE_LIMIT) throw error;
      output = new Rewriter(schema, 'collapse').run();
    }
    return ensureRootObjectType(schema, output);
  } catch {
    return { type: 'object' };
  }
}
