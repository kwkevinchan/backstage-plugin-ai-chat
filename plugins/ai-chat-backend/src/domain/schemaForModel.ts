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
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function withLeadingDescription(
  text: string,
  sibling: string | undefined,
): string {
  return sibling ? `${sibling} ${text}` : text;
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

/**
 * Whether every value the schema accepts is an object. A loop is not proof,
 * so a node already on the stack counts as not an object.
 */
function isAlwaysObject(
  schema: unknown,
  root: unknown,
  stack: Set<SchemaObject>,
): boolean {
  if (!isSchemaObject(schema)) return false;
  if (schema.type === 'object') return true;
  if (Array.isArray(schema.type)) {
    return (
      schema.type.length > 0 && schema.type.every(part => part === 'object')
    );
  }
  if (schema.type !== undefined) return false;
  if (stack.has(schema)) return false;
  stack.add(schema);
  try {
    if (Array.isArray(schema.anyOf)) {
      return (
        schema.anyOf.length > 0 &&
        schema.anyOf.every(branch => isAlwaysObject(branch, root, stack))
      );
    }
    if (Array.isArray(schema.oneOf)) {
      return (
        schema.oneOf.length > 0 &&
        schema.oneOf.every(branch => isAlwaysObject(branch, root, stack))
      );
    }
    if (Array.isArray(schema.allOf)) {
      return schema.allOf.some(branch => isAlwaysObject(branch, root, stack));
    }
    if (typeof schema.$ref === 'string') {
      const target = resolvePointer(schema.$ref, root);
      return target !== undefined && isAlwaysObject(target, root, stack);
    }
    return false;
  } finally {
    stack.delete(schema);
  }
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
  if (isAlwaysObject(target, root, new Set())) result.type = 'object';
  result.description = withLeadingDescription(placeText(place), sibling);
  return result;
}

function applySibling(value: unknown, sibling: string | undefined): unknown {
  if (!sibling) return value;
  if (!isSchemaObject(value)) return { description: sibling };
  const description =
    typeof value.description === 'string' && value.description.length > 0
      ? `${sibling} ${value.description}`
      : sibling;
  return { ...value, description };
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
