// The compiler. It reads one TypeScript module and splits it in two:
//
// - what runs on the GPU (functions marked "use gpu", and the kernels given to
//   `compute`) becomes WGSL, one module per pass;
// - what runs on the CPU stays JavaScript, where each closure is replaced by a
//   record of what it captured, and each `compute` by a call into the runtime.
//
// It is directed by types: a layout is derived from the TypeScript type of what
// crosses, so nothing is declared twice.

import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { color, type Color } from "./colors";
import {
  arrayLayout,
  inUniform,
  listLayout,
  primitive,
  structLayout,
  unionLayout,
  viewLayout,
  type Kernel,
  type Layout,
  type Manifest,
} from "./layout";

/** The module a program imports the language from. */
export const MODULE = "@wcandillon/retine";
/** How many items a filtered array can hold, unless a `List` type says otherwise. More are dropped. */
export const CAPACITY = 16;
/**
 * How many storage buffers a pass can bind: what every WebGPU device allows
 * (`maxStorageBuffersPerShaderStage`), unless it was asked for more. A uniform
 * buffer is not one of them.
 */
export const MAX_BUFFERS = 8;

type FnNode = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;

// --- The types of values on the GPU ------------------------------------------

type GType =
  | {
      k: "f32" | "u32" | "i32" | "bool" | "vec2f" | "vec3f" | "vec4f" | "void";
    }
  | StructType
  | ClosureType
  | ElementType
  | ListType
  | TupleType
  | BoundedType
  | GridType;

interface Field {
  name: string;
  type: GType;
}

interface StructType {
  k: "struct";
  name: string;
  fields: Field[];
}

/** A function as a value: which of the functions of its type, and what that one captured. */
interface ClosureType {
  k: "closure";
  name: string;
  params: GType[];
  returns: GType;
  kinds: ClosureKind[];
}

interface ClosureKind {
  id: number;
  /** The id the CPU knows this function by. */
  literal: number;
  node: FnNode;
  captures: (Field & { symbol: ts.Symbol })[];
}

/** A component and its props, not called yet. */
interface ElementType {
  k: "element";
  name: string;
  kinds: ElementKind[];
}

interface ElementKind {
  id: number;
  key: string;
  component: string;
  node: FnNode;
  props: Field[];
}

/**
 * An array. `base` is the buffer its items live in. A whole array takes no
 * room in a value: which buffer it is, is known when compiling. A view (what
 * `filter` returns) is a list of up to `capacity` indices into that buffer.
 */
interface ListType {
  k: "list";
  elem: GType;
  base: string;
  view: boolean;
  capacity: number;
}

/**
 * Up to `capacity` items, held in place after their count: what `filter` and
 * `map` keep of a tuple, or `map` of a view. There is no buffer to point into,
 * so the items themselves are kept.
 */
interface BoundedType {
  k: "bounded";
  elem: GType;
  capacity: number;
}

/** A tuple: a fixed number of items, held in place like the fields of a struct. */
interface TupleType {
  k: "array";
  elem: GType;
  length: number;
}

/** What an earlier pass computed. `size` is where the pass reading it finds its size. */
interface GridType {
  k: "grid";
  elem: GType;
  global: string;
  size: string;
}

const F32: GType = { k: "f32" };
const U32: GType = { k: "u32" };
const I32: GType = { k: "i32" };
const BOOL: GType = { k: "bool" };
const VEC2: GType = { k: "vec2f" };
const VEC3: GType = { k: "vec3f" };
const VEC4: GType = { k: "vec4f" };
const VOID: GType = { k: "void" };
const CTX: StructType = {
  k: "struct",
  name: "Ctx",
  fields: [
    { name: "globalInvocationId", type: VEC2 },
    { name: "gridSize", type: VEC2 },
  ],
};

/** Two values of the same key are compiled the same way. */
const typeKey = (t: GType): string => {
  switch (t.k) {
    case "struct":
    case "closure":
    case "element":
      return t.name;
    case "list":
      return `list(${t.base},${t.view ? `view${t.capacity}` : "all"},${typeKey(t.elem)})`;
    case "array":
      return `array(${typeKey(t.elem)},${t.length})`;
    case "bounded":
      return `bounded(${typeKey(t.elem)},${t.capacity})`;
    case "grid":
      return `grid(${t.global})`;
    default:
      return t.k;
  }
};

/** Whether a value of this type takes room in a buffer or a parameter. */
const stored = (t: GType) =>
  !(t.k === "list" && !t.view) && t.k !== "void" && t.k !== "grid";

const recordLayout = (fields: Field[]): Layout => {
  const kept = fields.filter((field) => stored(field.type));
  return structLayout(
    kept.length > 0
      ? kept.map((field) => ({
          name: field.name,
          layout: layoutOf(field.type),
        }))
      : [{ name: "_pad", layout: primitive("u32") }],
  );
};

const layoutOf = (t: GType): Layout => {
  switch (t.k) {
    case "f32":
    case "u32":
    case "i32":
    case "vec2f":
    case "vec3f":
    case "vec4f":
      return primitive(t.k);
    case "struct":
      return recordLayout(t.fields);
    case "closure":
      return unionLayout(
        t.kinds.map((kind) => ({
          id: kind.id,
          closure: kind.literal,
          layout: recordLayout(kind.captures),
        })),
      );
    case "element":
      return unionLayout(
        t.kinds.map((kind) => ({
          id: kind.id,
          component: kind.component,
          layout: recordLayout(kind.props),
        })),
      );
    case "list":
      if (t.view) {
        return viewLayout(t.capacity);
      }
      break;
    case "array":
      return arrayLayout(layoutOf(t.elem), t.length);
    case "bounded":
      return listLayout(layoutOf(t.elem), t.capacity);
  }
  throw new Error(`a value of type ${typeKey(t)} cannot be put in a buffer`);
};

// --- Values, in a uniform buffer ------------------------------------------------

/** Numbers and vectors: laid out the same in a uniform buffer and in a storage buffer. */
const numeric = (t: GType) =>
  ["f32", "u32", "i32", "vec2f", "vec3f", "vec4f"].includes(t.k);

/**
 * Whether the values a pass captured fit a uniform buffer: numbers, vectors,
 * and objects of them. A tuple or a closure is laid out for a storage buffer,
 * where two items can be less than 16 bytes apart: they keep `Values` in one.
 */
const fitsUniform = (fields: Field[]) =>
  fields.every(
    ({ type }) =>
      numeric(type) ||
      (type.k === "struct" &&
        type.fields.every((field) => numeric(field.type))),
  );

/** How a field of `Values` sits in a uniform buffer: an object is moved to 16 bytes. */
const uniformField = (t: GType): Layout =>
  t.k === "struct" ? inUniform(layoutOf(t)) : layoutOf(t);

/** The attributes that give a field of `Values` that place in WGSL. */
const uniformAttributes = (t: GType) => {
  const [natural, moved] = [layoutOf(t), uniformField(t)];
  return [
    natural.align === moved.align ? "" : `@align(${moved.align}) `,
    natural.size === moved.size ? "" : `@size(${moved.size}) `,
  ].join("");
};

const uniformLayout = (fields: Field[]): Layout =>
  structLayout(
    fields.map(({ name, type }) => ({ name, layout: uniformField(type) })),
  );

// --- One WGSL module ----------------------------------------------------------

/**
 * Names that a program may use but WGSL refuses: its keywords and reserved
 * words (`ref`, `target`, `filter`, `self`...), and the names of the built-in
 * functions and types the compiler writes itself, which a local of that name
 * would hide (`mod` is written with `floor`).
 */
const RESERVED = new Set(
  `alias break case const const_assert continue continuing default diagnostic
  discard else enable false fn for if let loop override requires return struct
  switch true var while NULL Self abstract active alignas alignof as asm
  asm_fragment async attribute auto await become binding_array cast catch class
  co_await co_return co_yield coherent column_major common compile
  compile_fragment concept const_cast consteval constexpr constinit crate
  debugger decltype delete demote demote_to_helper do dynamic_cast enum explicit
  export extends extern external fallthrough filter final finally friend from
  fxgroup get goto groupshared highp impl implements import inline instanceof
  interface layout lowp macro macro_rules match mediump meta mod module move mut
  mutable namespace new nil noexcept noinline nointerpolation non_coherent
  noncoherent noperspective null nullptr of operator package packoffset
  partition pass patch pixelfragment precise precision premerge priv protected
  pub public readonly ref regardless register reinterpret_cast require resource
  restrict self set shared sizeof smooth snorm static static_assert static_cast
  std subroutine super target template this thread_local throw trait try type
  typedef typeid typename typeof union unless unorm unsafe unsized use using
  varying virtual volatile wgsl where with writeonly yield
  abs acos acosh all any array arrayLength asin asinh atan atan2 atanh bitcast
  bool ceil clamp cos cosh cross degrees determinant distance dot exp exp2
  f32 faceForward floor fma fract i32 inverseSqrt length log log2 max min mix
  normalize pow radians reflect refract round saturate select sign sin sinh
  smoothstep sqrt step tan tanh trunc u32 vec2f vec3f vec4f vec2u vec3u vec4u`.split(
    /\s+/,
  ),
);

/** The name a program gave, as WGSL can take it: `ref` becomes `ref_`. */
const wgslName = (name: string) => (RESERVED.has(name) ? `${name}_` : name);

interface Value {
  /** The WGSL expression. Empty when the value takes no room (a whole array). */
  code: string;
  type: GType;
  /** For a number written in the program: its value, so it can become an integer. */
  literal?: number;
}

class Scope {
  private vars = new Map<ts.Symbol, Value>();
  private parent?: Scope;
  constructor(parent?: Scope) {
    this.parent = parent;
  }
  get(symbol: ts.Symbol): Value | undefined {
    return this.vars.get(symbol) ?? this.parent?.get(symbol);
  }
  set(symbol: ts.Symbol, value: Value) {
    this.vars.set(symbol, value);
  }
}

class Module {
  /** Structs and functions, by name. WGSL does not care about their order. */
  decls = new Map<string, string>();
  functions = new Map<string, { name: string; returns: GType }>();
  /** The storage buffers the code reads, with the type of their items. */
  buffers = new Map<string, GType>();
  elements = new Set<ElementType>();
  private counter = 0;

  fresh(prefix: string) {
    return `${prefix}${++this.counter}`;
  }

  unique(base: string) {
    let name = base;
    for (let n = 2; this.decls.has(name); n++) {
      name = `${base}_${n}`;
    }
    this.decls.set(name, "");
    return name;
  }
}

/** What the statements of one function are compiled with. */
interface Cx {
  m: Module;
  scope: Scope;
  out: string[];
  indent: string;
  fn: { returns?: GType; element?: ElementType };
}

export interface Compiled {
  /** The CPU half: an ES module. */
  js: string;
  manifest: Manifest;
  /** The modules of the program it was compiled from, its own included: what a bundler watches. */
  inputs: string[];
}

export interface CompileOptions {
  /**
   * What the CPU half imports the language from. The module itself by default;
   * a URL where nothing resolves bare names (a module loaded from a blob).
   */
  runtime?: string;
  /**
   * The text of the module, when it is not the one on disk: what a bundler
   * hands a plugin. The modules it imports are still read from disk.
   */
  source?: string;
}

/** Where this package is: a program's types are read from here, whatever it resolves to elsewhere. */
const here = path.dirname(fileURLToPath(import.meta.url));
const entry = (name: string) =>
  [".ts", ".d.ts", ".d.mts"]
    .map((ext) => path.join(here, name + ext))
    .find((file) => ts.sys.fileExists(file)) ?? path.join(here, `${name}.ts`);

export const compile = (
  file: string,
  options: CompileOptions = {},
): Compiled => {
  const runtime = options.runtime ?? MODULE;
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2022.d.ts"],
    types: [],
    strict: true,
    skipLibCheck: true,
    jsx: ts.JsxEmit.ReactJSX,
    jsxImportSource: MODULE,
    paths: {
      [MODULE]: [entry("index")],
      [`${MODULE}/jsx-runtime`]: [entry("jsx-runtime")],
    },
  };
  const compilerHost = ts.createCompilerHost(compilerOptions);
  if (options.source !== undefined) {
    const text = options.source;
    const isEntry = (name: string) => path.resolve(name) === path.resolve(file);
    const { getSourceFile, readFile, fileExists } = compilerHost;
    compilerHost.getSourceFile = (name, version, ...rest) =>
      isEntry(name)
        ? ts.createSourceFile(name, text, version, true)
        : getSourceFile(name, version, ...rest);
    compilerHost.readFile = (name) => (isEntry(name) ? text : readFile(name));
    compilerHost.fileExists = (name) => isEntry(name) || fileExists(name);
  }
  const program = ts.createProgram([file], compilerOptions, compilerHost);
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) {
    throw new Error(`cannot read ${file}`);
  }
  /** Whether a declaration is the language's own. */
  const ours = (decl: ts.Declaration | undefined) =>
    !!decl &&
    path.dirname(path.resolve(decl.getSourceFile().fileName)) === here;

  const where = (node: ts.Node) => {
    const { line, character } = source.getLineAndCharacterOfPosition(
      node.getStart(source),
    );
    return `${file}:${line + 1}:${character + 1}`;
  };
  const fail = (node: ts.Node, message: string): never => {
    throw new Error(
      `${where(node)} ${message}\n  ${node.getText(source).split("\n")[0]}`,
    );
  };

  const errors = ts
    .getPreEmitDiagnostics(program, source)
    .filter((d) => d.category === ts.DiagnosticCategory.Error);
  if (errors.length > 0) {
    const host = {
      getCanonicalFileName: (f: string) => f,
      getCurrentDirectory: ts.sys.getCurrentDirectory,
      getNewLine: () => "\n",
    };
    throw new Error(ts.formatDiagnostics(errors, host));
  }

  // --- Reading the program ----------------------------------------------------

  const resolve = (node: ts.Node): ts.Symbol | undefined => {
    // In `{ material }`, the name reads the variable, not the property.
    const symbol =
      node.parent && ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);
    return symbol && symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  };

  /** The name of what `node` refers to in the language's module, if it does. */
  const builtin = (node: ts.Node): string | undefined => {
    const symbol = ts.isIdentifier(node) ? resolve(node) : undefined;
    const decl = symbol?.declarations?.[0];
    return ours(decl) ? symbol?.name : undefined;
  };

  const isFn = (node: ts.Node): node is FnNode =>
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node);

  const isGpu = (node: ts.Node): node is FnNode => {
    if (!isFn(node) || !node.body || !ts.isBlock(node.body)) {
      return false;
    }
    const first = node.body.statements[0];
    return (
      !!first &&
      ts.isExpressionStatement(first) &&
      ts.isStringLiteral(first.expression) &&
      first.expression.text === "use gpu"
    );
  };

  const enclosingFn = (node: ts.Node): FnNode | undefined => {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (isFn(parent)) {
        return parent;
      }
    }
    return undefined;
  };

  /** The number `node` is, if it is known when compiling: a literal, or a module constant that is one. */
  const knownNumber = (node: ts.Expression): number | undefined => {
    if (ts.isNumericLiteral(node)) {
      return Number(node.text);
    }
    const decl = ts.isIdentifier(node)
      ? resolve(node)?.valueDeclaration
      : undefined;
    if (
      decl &&
      ts.isVariableDeclaration(decl) &&
      decl.initializer &&
      !enclosingFn(decl)
    ) {
      return knownNumber(decl.initializer);
    }
    return undefined;
  };

  /** The text `node` is, if it is known when compiling: a literal, or a module constant that is one. */
  const knownString = (node: ts.Expression): string | undefined => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return node.text;
    }
    if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) {
      return knownString(node.expression);
    }
    const decl = ts.isIdentifier(node)
      ? resolve(node)?.valueDeclaration
      : undefined;
    if (
      decl &&
      ts.isVariableDeclaration(decl) &&
      decl.initializer &&
      !enclosingFn(decl)
    ) {
      return knownString(decl.initializer);
    }
    return undefined;
  };

  // Types, from TypeScript's.

  const structs = new Map<string, StructType>();
  const closures = new Map<string, ClosureType>();
  const identifier = (text: string, fallback: string) =>
    /^[A-Za-z][A-Za-z0-9]*$/.test(text) ? text : fallback;

  /** `u32` or `i32`, when `type` is one of the language's integer types. */
  const integerOf = (type: ts.Type): GType | undefined => {
    const alias = type.aliasSymbol;
    if (alias && ours(alias.declarations?.[0])) {
      return { u32: U32, i32: I32 }[alias.name];
    }
    return undefined;
  };

  const wholeArray = (elem: GType): ListType => ({
    k: "list",
    elem,
    base: "",
    view: false,
    capacity: CAPACITY,
  });

  /** The item type and the capacity of a `List<T, N>`, when `type` is one. */
  const listOf = (type: ts.Type) => {
    const alias = type.aliasSymbol;
    if (alias?.name !== "List" || !ours(alias.declarations?.[0])) {
      return undefined;
    }
    const [elem, capacity] = type.aliasTypeArguments ?? [];
    const n = capacity?.isNumberLiteral() ? capacity.value : CAPACITY;
    return { elem, capacity: n };
  };

  const fromTs = (type: ts.Type, at: ts.Node): GType => {
    const integer = integerOf(type);
    if (integer) {
      return integer;
    }
    if (type.flags & ts.TypeFlags.NumberLike) {
      return F32;
    }
    if (type.flags & ts.TypeFlags.BooleanLike) {
      return BOOL;
    }
    const symbol = type.aliasSymbol ?? type.symbol;
    const decl = symbol?.declarations?.[0];
    if (symbol && ours(decl)) {
      const vector = { Vec2: VEC2, Vec3: VEC3, Vec4: VEC4 }[symbol.name];
      if (vector) {
        return vector;
      }
    }
    if (checker.isArrayType(type)) {
      const [elem] = checker.getTypeArguments(type as ts.TypeReference);
      return wholeArray(fromTs(elem, at));
    }
    const listed = listOf(type);
    if (listed) {
      // A `List` given from the CPU is an array: a buffer, whatever its capacity.
      return wholeArray(fromTs(listed.elem, at));
    }
    if (checker.isTupleType(type)) {
      // A WGSL array of a fixed length: every item has the same type.
      const tuple = (type as ts.TupleTypeReference).target;
      const text = checker.typeToString(type);
      if (tuple.combinedFlags & ts.ElementFlags.NonRequired) {
        return fail(at, `the tuple ${text} has optional or rest items`);
      }
      const items = checker
        .getTypeArguments(type as ts.TypeReference)
        .slice(0, tuple.fixedLength)
        .map((item) => fromTs(item, at));
      if (items.length === 0) {
        return fail(at, "an empty tuple has no place on the GPU");
      }
      const [elem] = items;
      if (items.some((item) => typeKey(item) !== typeKey(elem))) {
        return fail(at, `the items of ${text} are not all of one type`);
      }
      if (!stored(elem) || elem.k === "bool") {
        return fail(at, `a tuple cannot hold a ${typeKey(elem)}`);
      }
      return { k: "array", elem, length: items.length };
    }
    const text = checker.typeToString(type);
    const [signature] = type.getCallSignatures();
    if (signature) {
      let closure = closures.get(text);
      if (!closure) {
        closure = {
          k: "closure",
          name: identifier(text, `Fn${closures.size + 1}`),
          params: [],
          returns: VOID,
          kinds: [],
        };
        closures.set(text, closure);
        closure.params = signature
          .getParameters()
          .map((param) =>
            fromTs(checker.getTypeOfSymbolAtLocation(param, at), at),
          );
        closure.returns = fromTs(signature.getReturnType(), at);
      }
      return closure;
    }
    if (type.flags & ts.TypeFlags.Object) {
      let struct = structs.get(text);
      if (!struct) {
        struct = {
          k: "struct",
          name: identifier(text, `Record${structs.size + 1}`),
          fields: [],
        };
        structs.set(text, struct);
        struct.fields = type.getProperties().map((prop) => ({
          name: prop.name,
          type: fromTs(checker.getTypeOfSymbolAtLocation(prop, at), at),
        }));
      }
      return struct;
    }
    return fail(at, `the type ${text} has no place on the GPU`);
  };

  /** Whether an identifier reads a variable (and is not a name being declared, or a property). */
  const reads = (id: ts.Identifier) => {
    const parent = id.parent;
    return !(
      (ts.isPropertyAccessExpression(parent) && parent.name === id) ||
      (ts.isPropertyAssignment(parent) && parent.name === id) ||
      (ts.isJsxAttribute(parent) && parent.name === id) ||
      (ts.isVariableDeclaration(parent) && parent.name === id) ||
      (ts.isParameter(parent) && parent.name === id) ||
      ts.isBindingElement(parent)
    );
  };

  /** What `fn` reads from the functions around it: the variables it closes over. */
  const capturesOf = (fn: FnNode) => {
    const found = new Map<ts.Symbol, ts.Identifier>();
    const visit = (node: ts.Node) => {
      if (ts.isTypeNode(node)) {
        return;
      }
      if (ts.isIdentifier(node) && reads(node)) {
        const symbol = resolve(node);
        const decl = symbol?.valueDeclaration;
        const inside =
          decl &&
          decl.getSourceFile() === source &&
          decl.pos >= fn.pos &&
          decl.end <= fn.end;
        if (
          symbol &&
          decl &&
          !inside &&
          decl.getSourceFile() === source &&
          enclosingFn(decl)
        ) {
          found.set(symbol, node);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(fn.body!);
    return [...found].map(([symbol, at]) => ({
      symbol,
      at,
      name: symbol.name,
    }));
  };

  // What the module declares: closures, functions for the GPU, and passes.

  interface Site {
    id: number;
    call: ts.CallExpression;
    kernel: FnNode;
    /** The size of the grid, when it is known when compiling. */
    width?: number;
    height?: number;
    /** What the CPU computes the size from, when the pass runs. */
    size: ts.ArrayLiteralExpression;
    captures: ReturnType<typeof capturesOf>;
    /** What one cell holds, once compiled. */
    output?: GType;
  }

  const gpuFunctions = new Map<ts.Symbol, { name: string; node: FnNode }>();
  const literals = new Map<FnNode, { id: number; captures: string[] }>();
  /** Functions of the module used as values: each is a closure that captured nothing. */
  const references = new Map<ts.Identifier, { id: number; kind: number }>();
  let literalCount = 0;
  const sites = new Map<ts.CallExpression, Site>();
  const gridOf = new Map<ts.Symbol, Site>();

  // What can run. A closure is a kind of its type only if the code that makes
  // it can run, and a pass is compiled only if it can be dispatched. What
  // runs is the top level of the module, what it exports, and each function of
  // the module that something that runs names. So a module of shared closures,
  // pasted into a program, gives the program the kinds it uses and no others.

  /** The functions declared at the top of the module, not exported: they run when named. */
  const declaredFns = new Map<ts.Symbol, FnNode>();
  const exported = (node: ts.Node) =>
    ts.canHaveModifiers(node) &&
    !!ts
      .getModifiers(node)
      ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
  for (const statement of source.statements) {
    if (exported(statement)) {
      continue;
    }
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      const symbol = checker.getSymbolAtLocation(statement.name);
      if (symbol) {
        declaredFns.set(symbol, statement);
      }
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const symbol = ts.isIdentifier(declaration.name)
          ? checker.getSymbolAtLocation(declaration.name)
          : undefined;
        if (
          symbol &&
          declaration.initializer &&
          isFn(declaration.initializer)
        ) {
          declaredFns.set(symbol, declaration.initializer);
        }
      }
    }
  }
  const deferred = new Set<ts.Node>(declaredFns.values());
  const live = new Set<ts.Node>();
  const walk = (node: ts.Node): void => {
    if (deferred.has(node)) {
      return;
    }
    if (
      ts.isIdentifier(node) &&
      reads(node) &&
      !(ts.isFunctionDeclaration(node.parent) && node.parent.name === node)
    ) {
      const symbol = resolve(node);
      const fn = symbol && declaredFns.get(symbol);
      if (fn && !live.has(fn)) {
        live.add(fn);
        ts.forEachChild(fn, walk);
      }
    }
    ts.forEachChild(node, walk);
  };
  ts.forEachChild(source, walk);

  /** Whether the code `node` is part of can run. */
  const runs = (node: ts.Node) => {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (deferred.has(parent)) {
        return live.has(parent);
      }
    }
    return true;
  };

  const collect = (node: ts.Node) => {
    if (isFn(node) && deferred.has(node) && !live.has(node)) {
      return;
    }
    if (ts.isCallExpression(node) && builtin(node.expression) === "compute") {
      const [size, kernel] = node.arguments;
      if (
        !size ||
        !ts.isArrayLiteralExpression(size) ||
        size.elements.length !== 2
      ) {
        return fail(node, "compute takes its size as [width, height]");
      }
      if (!kernel || !isFn(kernel)) {
        return fail(
          node,
          "compute takes its kernel as a function written in place",
        );
      }
      const site: Site = {
        id: sites.size,
        call: node,
        kernel,
        width: knownNumber(size.elements[0]),
        height: knownNumber(size.elements[1]),
        size,
        captures: capturesOf(kernel),
      };
      sites.set(node, site);
      if (
        ts.isVariableDeclaration(node.parent) &&
        ts.isIdentifier(node.parent.name)
      ) {
        gridOf.set(checker.getSymbolAtLocation(node.parent.name)!, site);
      }
      return;
    }
    if (isGpu(node)) {
      if (!enclosingFn(node)) {
        // At the top of the module: a function, or a component.
        const declared = ts.isVariableDeclaration(node.parent)
          ? node.parent.name
          : undefined;
        const name = ts.isFunctionDeclaration(node) ? node.name : declared;
        if (!name || !ts.isIdentifier(name)) {
          return fail(node, "a function for the GPU needs a name");
        }
        gpuFunctions.set(checker.getSymbolAtLocation(name)!, {
          name: name.text,
          node,
        });
        return;
      }
      // Inside a function of the CPU: a closure.
      const type = fromTs(
        checker.getContextualType(node as ts.Expression) ??
          checker.getTypeAtLocation(node),
        node,
      );
      if (type.k !== "closure") {
        return fail(node, "expected a function type");
      }
      const captures = capturesOf(node).map(({ symbol, at, name }) => {
        const captured = fromTs(
          checker.getTypeOfSymbolAtLocation(symbol, at),
          at,
        );
        if (captured.k === "list") {
          return fail(at, "a closure cannot capture an array yet");
        }
        return { symbol, name, type: captured };
      });
      const literal = ++literalCount;
      literals.set(node, {
        id: literal,
        captures: captures.map((capture) => capture.name),
      });
      type.kinds.push({ id: type.kinds.length + 1, literal, node, captures });
      return;
    }
    ts.forEachChild(node, collect);
  };
  collect(source);

  // A function of the module used as a value, `scene(unit)`: a closure of the
  // function type it is used as, one more kind of it, that captured nothing.
  const reference = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && reads(node)) {
      const parent = node.parent;
      const symbol = resolve(node);
      const fn = symbol && gpuFunctions.get(symbol);
      const called = ts.isCallExpression(parent) && parent.expression === node;
      const tag =
        (ts.isJsxOpeningElement(parent) ||
          ts.isJsxSelfClosingElement(parent) ||
          ts.isJsxClosingElement(parent)) &&
        parent.tagName === node;
      if (
        fn &&
        !called &&
        !tag &&
        runs(node) &&
        !ts.isExportSpecifier(parent) &&
        !ts.isTypeQueryNode(parent)
      ) {
        const type = fromTs(
          checker.getContextualType(node) ?? checker.getTypeAtLocation(node),
          node,
        );
        if (type.k !== "closure") {
          return fail(node, "a function used as a value needs a function type");
        }
        let kind = type.kinds.find((each) => each.node === fn.node);
        if (!kind) {
          kind = {
            id: type.kinds.length + 1,
            literal: ++literalCount,
            node: fn.node,
            captures: [],
          };
          type.kinds.push(kind);
        }
        references.set(node, { id: kind.literal, kind: kind.id });
      }
    }
    ts.forEachChild(node, reference);
  };
  reference(source);

  // --- Declarations -----------------------------------------------------------

  const declareRecord = (
    m: Module,
    name: string,
    fields: Field[],
    /** For `Values`, when it is a uniform buffer. */
    uniform = false,
  ) => {
    if (m.decls.get(name)) {
      return;
    }
    m.decls.set(name, " ");
    const kept = fields.filter((field) => stored(field.type));
    const lines =
      kept.length > 0
        ? kept.map(
            (field) =>
              `  ${uniform ? uniformAttributes(field.type) : ""}${wgslName(field.name)}: ${typeName(m, field.type)},`,
          )
        : ["  _pad: u32,"];
    m.decls.set(name, `struct ${name} {\n${lines.join("\n")}\n}`);
  };

  const typeName = (m: Module, t: GType): string => {
    switch (t.k) {
      case "f32":
      case "u32":
      case "i32":
      case "bool":
      case "vec2f":
      case "vec3f":
      case "vec4f":
        return t.k;
      case "struct":
        declareRecord(m, t.name, t.fields);
        return t.name;
      case "closure":
        if (!m.decls.get(t.name)) {
          m.decls.set(t.name, " ");
          for (const kind of t.kinds) {
            declareRecord(m, `${t.name}_${kind.id}`, kind.captures);
          }
          const kinds = t.kinds.map(
            (kind) => `  k${kind.id}: ${t.name}_${kind.id},`,
          );
          m.decls.set(
            t.name,
            `struct ${t.name} {\n  kind: u32,\n${kinds.join("\n")}\n}`,
          );
        }
        return t.name;
      case "element":
        // Declared when the module is finished: its kinds can still grow.
        m.elements.add(t);
        return t.name;
      case "list":
        if (t.view) {
          // `View` for the usual capacity, `View32` for another.
          const name = t.capacity === CAPACITY ? "View" : `View${t.capacity}`;
          m.decls.set(
            name,
            `struct ${name} {\n  count: u32,\n  items: array<u32, ${t.capacity}>,\n}`,
          );
          return name;
        }
        break;
      case "array":
        return `array<${typeName(m, t.elem)}, ${t.length}>`;
      case "bounded": {
        // `List_vec2f_3`: what it holds, and how many.
        const items = typeName(m, t.elem);
        const name = `List_${items.replace(/[^A-Za-z0-9]+/g, "_").replace(/_$/, "")}_${t.capacity}`;
        m.decls.set(
          name,
          `struct ${name} {\n  count: u32,\n  items: array<${items}, ${t.capacity}>,\n}`,
        );
        return name;
      }
    }
    throw new Error(`no WGSL type for ${typeKey(t)}`);
  };

  const declareElements = (m: Module) => {
    const done = new Set<ElementType>();
    while (done.size < m.elements.size) {
      for (const el of [...m.elements]) {
        if (done.has(el)) {
          continue;
        }
        done.add(el);
        for (const kind of el.kinds) {
          const record = `${el.name}_${kind.id}`;
          declareRecord(m, record, kind.props);
          m.decls.set(
            `${el.name}_make${kind.id}`,
            `fn ${el.name}_make${kind.id}(props: ${record}) -> ${el.name} {\n  var e: ${el.name};\n  e.kind = ${kind.id}u;\n  e.k${kind.id} = props;\n  return e;\n}`,
          );
        }
        const kinds = el.kinds.map(
          (kind) => `  k${kind.id}: ${el.name}_${kind.id},`,
        );
        m.decls.set(
          el.name,
          `struct ${el.name} {\n  kind: u32,\n${kinds.join("\n")}\n}`,
        );
      }
    }
  };

  // --- Expressions ------------------------------------------------------------

  const emit = (cx: Cx, line: string) => cx.out.push(cx.indent + line);
  const number = (value: number) =>
    Number.isInteger(value) ? `${value}.0` : `${value}`;
  const isVec = (t: GType) =>
    t.k === "vec2f" || t.k === "vec3f" || t.k === "vec4f";
  const isInt = (t: GType) => t.k === "u32" || t.k === "i32";

  /**
   * `value` as a `to`. Only a number written in the program changes type: `1`
   * is `1u` next to a u32. Anything else is converted by the program itself,
   * with `u32()`, `i32()` or `f32()`.
   */
  const coerce = (at: ts.Node, value: Value, to: GType): Value => {
    if (typeKey(value.type) === typeKey(to)) {
      return value;
    }
    const n = value.literal;
    if (n !== undefined && isInt(to) && Number.isInteger(n)) {
      if (to.k === "u32" && n < 0) {
        return fail(at, `${n} is not a u32`);
      }
      return {
        code: `${n}${to.k === "u32" ? "u" : "i"}`,
        type: to,
        literal: n,
      };
    }
    if (isInt(value.type) || isInt(to)) {
      return fail(
        at,
        `a ${typeKey(value.type)} where a ${typeKey(to)} is expected: convert it with ${to.k === "f32" || isInt(to) ? to.k : "f32"}()`,
      );
    }
    return value;
  };

  /** Two operands of one type: a number written in the program takes the other's. */
  const unify = (at: ts.Node, left: Value, right: Value): [Value, Value] => {
    if (isInt(left.type) && !isInt(right.type)) {
      return [left, coerce(at, right, left.type)];
    }
    if (isInt(right.type) && !isInt(left.type)) {
      return [coerce(at, left, right.type), right];
    }
    return [left, right];
  };
  let elementCount = 0;

  /** Gives the names of a pattern (`x`, or `{ a, b }`) the parts of a value. */
  const bind = (scope: Scope, name: ts.BindingName, value: Value) => {
    if (ts.isIdentifier(name)) {
      scope.set(checker.getSymbolAtLocation(name)!, value);
      return;
    }
    if (ts.isArrayBindingPattern(name)) {
      const t = value.type;
      if (t.k !== "array") {
        return fail(name, "an array pattern takes the items of a tuple");
      }
      name.elements.forEach((element, i) => {
        if (ts.isOmittedExpression(element)) {
          return;
        }
        if (element.dotDotDotToken) {
          return fail(element, "a rest pattern is not supported");
        }
        bind(scope, element.name, {
          code: `${value.code}[${i}]`,
          type: t.elem,
        });
      });
      return;
    }
    for (const element of name.elements) {
      bind(
        scope,
        element.name,
        member(
          element,
          value,
          (element.propertyName ?? element.name).getText(source),
        ),
      );
    }
  };

  const member = (at: ts.Node, value: Value, name: string): Value => {
    const t = value.type;
    if (t.k === "struct") {
      const field = t.fields.find((f) => f.name === name);
      if (!field) {
        return fail(at, `${t.name} has no ${name}`);
      }
      return {
        code: stored(field.type) ? `${value.code}.${wgslName(name)}` : "",
        type: field.type,
      };
    }
    if (isVec(t) && /^[xyzw]{1,4}$/.test(name)) {
      const swizzle = [VOID, F32, VEC2, VEC3, VEC4][name.length];
      return { code: `${value.code}.${name}`, type: swizzle };
    }
    if (t.k === "grid" && name === "size") {
      return { code: t.size, type: VEC2 };
    }
    if (t.k === "array" && name === "length") {
      // Known when compiling.
      return { code: number(t.length), type: F32 };
    }
    if (t.k === "bounded" && name === "length") {
      return { code: `f32(${value.code}.count)`, type: F32 };
    }
    if (t.k === "list" && name === "length") {
      return {
        code: t.view
          ? `f32(${value.code}.count)`
          : `f32(arrayLength(&${t.base}))`,
        type: F32,
      };
    }
    return fail(at, `cannot read ${name} of a ${typeKey(t)}`);
  };

  const arithmetic = (
    at: ts.Node,
    op: string,
    left: Value,
    right: Value,
  ): Value => {
    [left, right] = unify(at, left, right);
    if (isInt(left.type) || isInt(right.type)) {
      if (typeKey(left.type) !== typeKey(right.type)) {
        return fail(
          at,
          `cannot apply ${op} to ${typeKey(left.type)} and ${typeKey(right.type)}: convert one with u32(), i32() or f32()`,
        );
      }
      return { code: `(${left.code} ${op} ${right.code})`, type: left.type };
    }
    const vector = [left.type, right.type].find(isVec);
    const type = vector ?? F32;
    const fits = (t: GType) => t.k === "f32" || typeKey(t) === typeKey(type);
    if (!fits(left.type) || !fits(right.type)) {
      return fail(
        at,
        `cannot apply ${op} to ${typeKey(left.type)} and ${typeKey(right.type)}`,
      );
    }
    return { code: `(${left.code} ${op} ${right.code})`, type };
  };

  const BINARY: Partial<
    Record<
      ts.SyntaxKind,
      [string, "arithmetic" | "compare" | "logic" | "bitwise"]
    >
  > = {
    [ts.SyntaxKind.PlusToken]: ["+", "arithmetic"],
    [ts.SyntaxKind.MinusToken]: ["-", "arithmetic"],
    [ts.SyntaxKind.AsteriskToken]: ["*", "arithmetic"],
    [ts.SyntaxKind.SlashToken]: ["/", "arithmetic"],
    [ts.SyntaxKind.PercentToken]: ["%", "arithmetic"],
    [ts.SyntaxKind.LessThanToken]: ["<", "compare"],
    [ts.SyntaxKind.LessThanEqualsToken]: ["<=", "compare"],
    [ts.SyntaxKind.GreaterThanToken]: [">", "compare"],
    [ts.SyntaxKind.GreaterThanEqualsToken]: [">=", "compare"],
    [ts.SyntaxKind.EqualsEqualsEqualsToken]: ["==", "compare"],
    [ts.SyntaxKind.ExclamationEqualsEqualsToken]: ["!=", "compare"],
    [ts.SyntaxKind.AmpersandAmpersandToken]: ["&&", "logic"],
    [ts.SyntaxKind.BarBarToken]: ["||", "logic"],
    [ts.SyntaxKind.AmpersandToken]: ["&", "bitwise"],
    [ts.SyntaxKind.BarToken]: ["|", "bitwise"],
    [ts.SyntaxKind.CaretToken]: ["^", "bitwise"],
    [ts.SyntaxKind.LessThanLessThanToken]: ["<<", "bitwise"],
    [ts.SyntaxKind.GreaterThanGreaterThanToken]: [">>", "bitwise"],
    [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken]: [">>>", "bitwise"],
  };

  /** `&`, `|`, `^` and the shifts: on integers only. A shift is by a u32. */
  const bitwise = (
    at: ts.Node,
    op: string,
    left: Value,
    right: Value,
  ): Value => {
    if (op === "<<" || op === ">>" || op === ">>>") {
      if (!isInt(left.type)) {
        return fail(at, `${op} shifts a u32 or an i32`);
      }
      const by = coerce(at, right, U32);
      if (op === ">>>" && left.type.k !== "u32") {
        // A logical shift of an i32: its bits, shifted as a u32.
        return {
          code: `i32(u32(${left.code}) >> ${by.code})`,
          type: left.type,
        };
      }
      return {
        code: `(${left.code} ${op === ">>>" ? ">>" : op} ${by.code})`,
        type: left.type,
      };
    }
    [left, right] = unify(at, left, right);
    if (!isInt(left.type) || typeKey(left.type) !== typeKey(right.type)) {
      return fail(
        at,
        `${op} works on two u32 or two i32, not ${typeKey(left.type)} and ${typeKey(right.type)}`,
      );
    }
    return { code: `(${left.code} ${op} ${right.code})`, type: left.type };
  };

  const ASSIGN: Partial<Record<ts.SyntaxKind, string>> = {
    [ts.SyntaxKind.EqualsToken]: "=",
    [ts.SyntaxKind.PlusEqualsToken]: "+=",
    [ts.SyntaxKind.MinusEqualsToken]: "-=",
    [ts.SyntaxKind.AsteriskEqualsToken]: "*=",
    [ts.SyntaxKind.SlashEqualsToken]: "/=",
    [ts.SyntaxKind.PercentEqualsToken]: "%=",
    [ts.SyntaxKind.AmpersandEqualsToken]: "&=",
    [ts.SyntaxKind.BarEqualsToken]: "|=",
    [ts.SyntaxKind.CaretEqualsToken]: "^=",
    [ts.SyntaxKind.LessThanLessThanEqualsToken]: "<<=",
    [ts.SyntaxKind.GreaterThanGreaterThanEqualsToken]: ">>=",
  };

  /** The functions of the language that are WGSL's, and the type of what they return. */
  const same = ([a]: Value[]) => a.type;
  /** The widest of the arguments: `max(v, 0)` is a vector. */
  const widest = (args: Value[]) =>
    args.find((arg) => isVec(arg.type))?.type ?? F32;
  const STD: Record<string, (args: Value[]) => GType> = {
    ...Object.fromEntries(
      [
        "abs",
        "ceil",
        "cos",
        "exp",
        "floor",
        "fract",
        "log",
        "round",
        "saturate",
        "sign",
        "sin",
        "sqrt",
        "tan",
        "normalize",
        "reflect",
      ].map((name) => [name, same]),
    ),
    ...Object.fromEntries(
      ["max", "min", "pow", "step", "clamp", "mix", "smoothstep"].map(
        (name) => [name, widest],
      ),
    ),
    atan2: () => F32,
    length: () => F32,
    distance: () => F32,
    dot: () => F32,
    cross: () => VEC3,
  };

  const expr = (cx: Cx, node: ts.Expression): Value => {
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isNonNullExpression(node)
    ) {
      return expr(cx, node.expression);
    }
    if (ts.isNumericLiteral(node)) {
      const n = Number(node.text);
      return { code: number(n), type: F32, literal: n };
    }
    if (
      node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword
    ) {
      return { code: node.getText(source), type: BOOL };
    }
    if (ts.isPrefixUnaryExpression(node)) {
      const operand = expr(cx, node.operand);
      if (node.operator === ts.SyntaxKind.MinusToken) {
        return {
          code: `(-${operand.code})`,
          type: operand.type,
          literal: operand.literal === undefined ? undefined : -operand.literal,
        };
      }
      if (node.operator === ts.SyntaxKind.TildeToken) {
        if (!isInt(operand.type)) {
          return fail(node, "~ works on a u32 or an i32");
        }
        return { code: `(~${operand.code})`, type: operand.type };
      }
      if (node.operator === ts.SyntaxKind.ExclamationToken) {
        return { code: `(!${operand.code})`, type: BOOL };
      }
    }
    if (ts.isIdentifier(node)) {
      return variable(cx, node);
    }
    if (ts.isBinaryExpression(node)) {
      const binary = BINARY[node.operatorToken.kind];
      if (!binary) {
        return fail(node, "this operator is not supported here");
      }
      const [op, kind] = binary;
      const left = expr(cx, node.left);
      if (kind === "logic") {
        // The right side is computed only when it decides.
        const [right, before] = apart(cx, node.right);
        if (before.length === 0) {
          return { code: `(${left.code} ${op} ${right.code})`, type: BOOL };
        }
        const result = cx.m.fresh("_b");
        emit(cx, `var ${result} = ${left.code};`);
        emit(cx, `if (${op === "&&" ? "" : "!"}${result}) {`);
        cx.out.push(...before);
        emit(cx, `  ${result} = ${right.code};`);
        emit(cx, "}");
        return { code: result, type: BOOL };
      }
      const right = expr(cx, node.right);
      if (kind === "arithmetic") {
        return arithmetic(node, op, left, right);
      }
      if (kind === "bitwise") {
        return bitwise(node, op, left, right);
      }
      const [a, b] = unify(node, left, right);
      return { code: `(${a.code} ${op} ${b.code})`, type: BOOL };
    }
    if (ts.isConditionalExpression(node)) {
      return conditional(cx, node);
    }
    if (ts.isObjectLiteralExpression(node)) {
      return objectLiteral(cx, node);
    }
    if (ts.isArrayLiteralExpression(node)) {
      return tupleLiteral(cx, node);
    }
    if (ts.isPropertyAccessExpression(node)) {
      if (
        node.expression.getText(source) === "Math" &&
        node.name.text === "PI"
      ) {
        return { code: number(Math.PI), type: F32 };
      }
      return member(node, expr(cx, node.expression), node.name.text);
    }
    if (ts.isElementAccessExpression(node)) {
      return indexed(cx, node);
    }
    if (ts.isCallExpression(node)) {
      return call(cx, node);
    }
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxElement(node)) {
      return element(cx, node);
    }
    return fail(node, "this expression is not supported on the GPU");
  };

  /**
   * `a[i]` on a tuple or an array. A whole number known when compiling is
   * pasted in; an f32 index is converted, an integer one is used as it is.
   */
  const indexed = (cx: Cx, node: ts.ElementAccessExpression): Value => {
    const target = expr(cx, node.expression);
    const known = knownNumber(node.argumentExpression);
    let index: string;
    if (known !== undefined && Number.isInteger(known) && known >= 0) {
      index = `${known}u`;
    } else {
      const i = expr(cx, node.argumentExpression);
      index = isInt(i.type) ? i.code : `u32(${i.code})`;
    }
    const t = target.type;
    if (t.k === "array") {
      return { code: `${target.code}[${index}]`, type: t.elem };
    }
    if (t.k === "bounded") {
      return { code: `${target.code}.items[${index}]`, type: t.elem };
    }
    if (t.k === "list") {
      cx.m.buffers.set(t.base, t.elem);
      // A view holds indices into the buffer of the whole array.
      const at = t.view ? `${target.code}.items[${index}]` : index;
      return { code: `${t.base}[${at}]`, type: t.elem };
    }
    return fail(node, `cannot index a ${typeKey(t)}`);
  };

  /**
   * Compiles `node` on its own: what it needs computed first (a loop, a read
   * of a grid...) is kept apart, one level deeper, to go where it is needed.
   */
  const apart = (cx: Cx, node: ts.Expression): [Value, string[]] => {
    const sub: Cx = { ...cx, out: [], indent: `${cx.indent}  ` };
    return [expr(sub, node), sub.out];
  };

  /** Whether computing `value` calls a function of the program. */
  const calls = (cx: Cx, value: Value) =>
    value.code.includes("call_") ||
    [...cx.m.functions.values()].some(({ name }) =>
      value.code.includes(`${name}(`),
    );

  /**
   * `c ? a : b`. Only the side that is chosen is computed. Two plain values
   * become a `select`, which does not branch.
   */
  const conditional = (cx: Cx, node: ts.ConditionalExpression): Value => {
    const condition = expr(cx, node.condition);
    let [yes, yesFirst] = apart(cx, node.whenTrue);
    let [no, noFirst] = apart(cx, node.whenFalse);
    [yes, no] = unify(node, yes, no);
    // A number next to a vector is that vector, filled with it.
    if (isVec(yes.type) && no.type.k === "f32") {
      no = { code: `${yes.type.k}(${no.code})`, type: yes.type };
    } else if (isVec(no.type) && yes.type.k === "f32") {
      yes = { code: `${no.type.k}(${yes.code})`, type: no.type };
    }
    if (typeKey(yes.type) !== typeKey(no.type)) {
      return fail(
        node,
        `the two sides are a ${typeKey(yes.type)} and a ${typeKey(no.type)}`,
      );
    }
    // `select` takes numbers, vectors and booleans: a struct is chosen with `if`.
    const plain =
      (yes.type.k === "f32" ||
        yes.type.k === "bool" ||
        isInt(yes.type) ||
        isVec(yes.type)) &&
      yesFirst.length === 0 &&
      noFirst.length === 0 &&
      !calls(cx, yes) &&
      !calls(cx, no);
    if (plain) {
      return {
        code: `select(${no.code}, ${yes.code}, ${condition.code})`,
        type: yes.type,
      };
    }
    if (!stored(yes.type)) {
      return fail(node, `cannot choose between two ${typeKey(yes.type)}`);
    }
    const result = cx.m.fresh("_c");
    emit(cx, `var ${result}: ${typeName(cx.m, yes.type)};`);
    emit(cx, `if (${condition.code}) {`);
    cx.out.push(...yesFirst);
    emit(cx, `  ${result} = ${yes.code};`);
    emit(cx, "} else {");
    cx.out.push(...noFirst);
    emit(cx, `  ${result} = ${no.code};`);
    emit(cx, "}");
    return { code: result, type: yes.type };
  };

  /** `[a, b]` where TypeScript sees a tuple, or `tuple(a, b)`: a WGSL array. */
  const tupleLiteral = (
    cx: Cx,
    node: ts.ArrayLiteralExpression | ts.CallExpression,
  ): Value => {
    const contextual = checker.getContextualType(node);
    const asked = contextual && checker.getNonNullableType(contextual);
    // A literal is typed by where it stands. A call to `tuple` has a type of
    // its own, unless where it stands asks for a tuple: of integers, say.
    const given =
      ts.isCallExpression(node) && !(asked && checker.isTupleType(asked))
        ? checker.getTypeAtLocation(node)
        : (asked ??
          checker.getNonNullableType(checker.getTypeAtLocation(node)));
    const type = fromTs(given, node);
    if (type.k !== "array") {
      return fail(
        node,
        "an array made on the GPU is a tuple: give it a tuple type, such as [number, number]",
      );
    }
    const elements = ts.isCallExpression(node) ? node.arguments : node.elements;
    const items = elements.map((item) => {
      if (ts.isSpreadElement(item)) {
        return fail(item, "a tuple on the GPU lists its items");
      }
      const v = coerce(item, expr(cx, item), type.elem);
      if (typeKey(v.type) !== typeKey(type.elem)) {
        return fail(
          item,
          `an item of ${typeKey(type)} is not a ${typeKey(v.type)}`,
        );
      }
      return v.code;
    });
    return { code: `${typeName(cx.m, type)}(${items.join(", ")})`, type };
  };

  /** `{ dist, color: c }`: a struct, of the type TypeScript gives the object. */
  const objectLiteral = (cx: Cx, node: ts.ObjectLiteralExpression): Value => {
    const contextual = checker.getContextualType(node);
    const type = fromTs(
      checker.getNonNullableType(contextual ?? checker.getTypeAtLocation(node)),
      node,
    );
    if (type.k !== "struct") {
      return fail(node, `an object here is a ${typeKey(type)}, not a struct`);
    }
    const given = new Map<string, ts.Expression>();
    for (const prop of node.properties) {
      if (
        ts.isPropertyAssignment(prop) &&
        !ts.isComputedPropertyName(prop.name)
      ) {
        given.set(prop.name.text, prop.initializer);
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        given.set(prop.name.text, prop.name);
      } else {
        return fail(prop, "an object on the GPU lists its fields by name");
      }
    }
    const parts: string[] = [];
    for (const field of type.fields) {
      const value = given.get(field.name);
      if (!value) {
        return fail(node, `${type.name} needs a value for ${field.name}`);
      }
      if (!stored(field.type)) {
        return fail(
          value,
          `an object made on the GPU cannot hold a ${typeKey(field.type)}`,
        );
      }
      const v = coerce(value, expr(cx, value), field.type);
      if (typeKey(v.type) !== typeKey(field.type)) {
        return fail(
          value,
          `${field.name} is a ${typeKey(field.type)}, not a ${typeKey(v.type)}`,
        );
      }
      parts.push(v.code);
    }
    return { code: `${typeName(cx.m, type)}(${parts.join(", ")})`, type };
  };

  const variable = (cx: Cx, node: ts.Identifier): Value => {
    const symbol = resolve(node);
    const known = symbol && cx.scope.get(symbol);
    if (known) {
      return known;
    }
    const referenced = references.get(node);
    if (referenced) {
      // A function as a value: its kind, and no captures.
      const type = fromTs(
        checker.getContextualType(node) ?? checker.getTypeAtLocation(node),
        node,
      );
      const value = cx.m.fresh("_fn");
      emit(cx, `var ${value}: ${typeName(cx.m, type)};`);
      emit(cx, `${value}.kind = ${referenced.kind}u;`);
      return { code: value, type };
    }
    // A constant of the module is pasted in: it is known when compiling.
    const decl = symbol?.valueDeclaration;
    if (
      decl &&
      ts.isVariableDeclaration(decl) &&
      decl.initializer &&
      !enclosingFn(decl) &&
      !isFn(decl.initializer)
    ) {
      return expr({ ...cx, scope: new Scope() }, decl.initializer);
    }
    return fail(node, `${node.text} cannot be read on the GPU`);
  };

  const call = (cx: Cx, node: ts.CallExpression): Value => {
    const callee = node.expression;
    if (ts.isPropertyAccessExpression(callee)) {
      const target = expr(cx, callee.expression);
      const method = callee.name.text;
      const items =
        target.type.k === "list" ||
        target.type.k === "array" ||
        target.type.k === "bounded";
      if (items && method === "filter") {
        return filter(cx, node, target);
      }
      if (items && method === "map") {
        return map(cx, node, target);
      }
      if (items && ["some", "every", "findIndex", "reduce"].includes(method)) {
        return search(cx, node, target, method);
      }
      if (target.type.k === "grid" && callee.name.text === "at") {
        const grid = target.type;
        const cell = cx.m.fresh("_cell");
        const at = expr(cx, node.arguments[0]).code;
        emit(
          cx,
          `let ${cell} = vec2u(clamp(${at}, vec2f(), ${grid.size} - 1.0));`,
        );
        return {
          code: `${grid.global}[${cell}.y * u32(${grid.size}.x) + ${cell}.x]`,
          type: grid.elem,
        };
      }
      return fail(node, `no method ${callee.name.text} on the GPU`);
    }
    const name = builtin(callee);
    if (name === "useCompute") {
      return { code: "_ctx", type: CTX };
    }
    if (name === "tuple") {
      return tupleLiteral(cx, node);
    }
    if (name === "color") {
      // A string has no place on the GPU: a color known when compiling is
      // pasted in as the vector it is.
      const [value] = node.arguments;
      const text = value && knownString(value);
      if (text === undefined) {
        return fail(
          node,
          "on the GPU, color() takes a name or hex known when compiling: a literal, or a constant of the module",
        );
      }
      let rgba: ReturnType<typeof color>;
      try {
        rgba = color(text as Color);
      } catch {
        return fail(node, `not a color: ${text}`);
      }
      const parts = [rgba.x, rgba.y, rgba.z, rgba.w].map(number);
      return { code: `vec4f(${parts.join(", ")})`, type: VEC4 };
    }
    let args = node.arguments.map((arg) => expr(cx, arg));
    const converted = { u32: U32, i32: I32, f32: F32 }[name ?? ""];
    if (name && converted) {
      const [x] = args;
      if (!x || !(x.type.k === "f32" || isInt(x.type))) {
        return fail(node, `${name}() converts a number`);
      }
      if (typeKey(x.type) === typeKey(converted)) {
        return x;
      }
      if (
        x.literal !== undefined &&
        Number.isInteger(x.literal) &&
        isInt(converted)
      ) {
        return coerce(node, x, converted);
      }
      return { code: `${name}(${x.code})`, type: converted };
    }
    const integer = args.find((arg) => isInt(arg.type))?.type;
    if (integer && name && (STD[name] || name === "mod")) {
      // `max(i, 0)` on a u32 is `max(i, 0u)`.
      args = args.map((arg, i) => coerce(node.arguments[i], arg, integer));
    }
    const constructed = { vec2: VEC2, vec3: VEC3, vec4: VEC4 }[name ?? ""];
    if (name && constructed) {
      return {
        code: `${name}f(${args.map((arg) => arg.code).join(", ")})`,
        type: constructed,
      };
    }
    if (name === "mod" && integer) {
      const [x, y] = args;
      return { code: `(${x.code} % ${y.code})`, type: x.type };
    }
    if (name === "mod") {
      // GLSL's: the result has the sign of the divisor.
      const [x, y] = args;
      return {
        code: `(${x.code} - ${y.code} * floor(${x.code} / ${y.code}))`,
        type: x.type,
      };
    }
    if (name && STD[name]) {
      const type = STD[name](args);
      // WGSL wants `max(v, vec3f(0.0))` where a program writes `max(v, 0)`.
      const passed = args.map((arg) =>
        STD[name] === widest && isVec(type) && arg.type.k === "f32"
          ? `${type.k}(${arg.code})`
          : arg.code,
      );
      return { code: `${name}(${passed.join(", ")})`, type };
    }
    const symbol = resolve(callee);
    const fn = symbol && gpuFunctions.get(symbol);
    if (fn) {
      // A number passed for a parameter typed u32 or i32 is one.
      args = args.map((arg, i) => {
        const param = fn.node.parameters[i];
        const declared =
          param?.type && integerOf(checker.getTypeFromTypeNode(param.type));
        return declared ? coerce(node.arguments[i], arg, declared) : arg;
      });
      return callFunction(cx, fn, args, node);
    }
    const target = expr(cx, callee);
    if (target.type.k === "closure") {
      const { params } = target.type;
      args = args.map((arg, i) =>
        params[i] && isInt(params[i])
          ? coerce(node.arguments[i], arg, params[i])
          : arg,
      );
      return callClosure(cx, { code: target.code, type: target.type }, args);
    }
    return fail(node, "this cannot be called on the GPU");
  };

  // --- What a function changes -------------------------------------------------
  //
  // In TypeScript, an object is passed by reference: a function that writes
  // `state.seed = ...` changes its caller's object. In WGSL, a struct is passed
  // by value. So a parameter whose fields a function changes becomes a pointer,
  // `ptr<function, T>`, and the caller passes `&` its variable. A `const` whose
  // fields change is a `var`.

  interface Writes {
    /** Variables whose fields, items or components are changed: `s.x = 1`, `t[i] += 1`. */
    inside: Set<ts.Symbol>;
    /** Variables that are given a new value: `p = q`. */
    whole: Set<ts.Symbol>;
  }

  /** The variable a place starts from: `a` in `a.b[i].c`, and whether it is a part of it. */
  const placeOf = (node: ts.Expression): [ts.Symbol | undefined, boolean] => {
    let e = node;
    let part = false;
    for (;;) {
      if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) {
        e = e.expression;
      } else if (
        ts.isPropertyAccessExpression(e) ||
        ts.isElementAccessExpression(e)
      ) {
        e = e.expression;
        part = true;
      } else {
        break;
      }
    }
    return [ts.isIdentifier(e) ? resolve(e) : undefined, part];
  };

  const writesSeen = new Map<FnNode, Writes>();

  /** What `fn` changes, its calls to other functions included. */
  const writesOf = (fn: FnNode): Writes => {
    const known = writesSeen.get(fn);
    if (known) {
      return known;
    }
    const writes: Writes = { inside: new Set(), whole: new Set() };
    // A function that calls itself sees what is found so far.
    writesSeen.set(fn, writes);
    const write = (target: ts.Expression) => {
      const [symbol, part] = placeOf(target);
      if (symbol) {
        (part ? writes.inside : writes.whole).add(symbol);
      }
    };
    const visit = (node: ts.Node): void => {
      if (node !== fn && isFn(node)) {
        return;
      }
      if (
        ts.isBinaryExpression(node) &&
        ASSIGN[node.operatorToken.kind] !== undefined
      ) {
        write(node.left);
      } else if (
        (ts.isPrefixUnaryExpression(node) ||
          ts.isPostfixUnaryExpression(node)) &&
        (node.operator === ts.SyntaxKind.PlusPlusToken ||
          node.operator === ts.SyntaxKind.MinusMinusToken)
      ) {
        write(node.operand);
      } else if (ts.isCallExpression(node)) {
        // Passing a variable to a parameter that is changed changes it.
        const symbol = resolve(node.expression);
        const callee = symbol && gpuFunctions.get(symbol);
        if (callee) {
          node.arguments.forEach((arg, i) => {
            if (changes(callee.node, i)) {
              const [root] = placeOf(arg);
              if (root) {
                writes.inside.add(root);
              }
            }
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(fn);
    return writes;
  };

  /** The symbol of a parameter that is one name. */
  const paramSymbol = (param: ts.ParameterDeclaration | undefined) =>
    param && ts.isIdentifier(param.name)
      ? checker.getSymbolAtLocation(param.name)
      : undefined;

  /** Whether `fn` changes the fields of its parameter `i`, for its caller to see. */
  const changes = (fn: FnNode, i: number) => {
    const symbol = paramSymbol(fn.parameters[i]);
    return !!symbol && writesOf(fn).inside.has(symbol);
  };

  /** Whether a variable is changed in the function that declares it. */
  const changed = (declaration: ts.VariableDeclaration) => {
    const fn = enclosingFn(declaration);
    const symbol = ts.isIdentifier(declaration.name)
      ? checker.getSymbolAtLocation(declaration.name)
      : undefined;
    if (!fn || !symbol) {
      return false;
    }
    const writes = writesOf(fn);
    return writes.inside.has(symbol) || writes.whole.has(symbol);
  };

  /** What a pass or a closure captured, and the arrays it reads: none can be written on the GPU. */
  const readOnly = (cx: Cx, code: string) => {
    const root = /^[A-Za-z_][A-Za-z0-9_]*/.exec(code)?.[0] ?? "";
    return root === "_values" || root === "_env" || cx.m.buffers.has(root);
  };

  /** The pointer to pass for a value whose fields a function changes. */
  const pointerTo = (cx: Cx, at: ts.Node, value: Value): string => {
    const pointer = /^\(\*(_a\d+)\)$/.exec(value.code);
    if (pointer) {
      return pointer[1];
    }
    if (readOnly(cx, value.code)) {
      return fail(
        at,
        "what a pass or a closure captured cannot be changed on the GPU: copy it into a variable first",
      );
    }
    const place =
      /^(\(\*_a\d+\)|[A-Za-z_][A-Za-z0-9_]*)(\.[A-Za-z_][A-Za-z0-9_]*|\[[^[\]]+\])*$/;
    if (place.test(value.code)) {
      return `&${value.code}`;
    }
    // A new value, such as what a call returns: changed, then dropped.
    const temp = cx.m.fresh("_ref");
    emit(cx, `var ${temp} = ${value.code};`);
    return `&${temp}`;
  };

  /** Compiles a function for the arguments it is called with, once. */
  const callFunction = (
    cx: Cx,
    fn: { name: string; node: FnNode },
    args: Value[],
    at: ts.CallExpression,
  ): Value => {
    const key = `${fn.name}(${args.map((arg) => typeKey(arg.type)).join(",")})`;
    let compiled = cx.m.functions.get(key);
    if (!compiled) {
      const name = cx.m.unique(wgslName(fn.name));
      const scope = new Scope();
      const params: string[] = [];
      fn.node.parameters.forEach((param, i) => {
        const type = args[i].type;
        const pointer = stored(type) && changes(fn.node, i);
        if (stored(type)) {
          const t = typeName(cx.m, type);
          params.push(`_a${i}: ${pointer ? `ptr<function, ${t}>` : t}`);
        }
        let code = "";
        if (stored(type)) {
          code = pointer ? `(*_a${i})` : `_a${i}`;
        }
        bind(scope, param.name, { code, type });
      });
      compiled = { name, returns: body(cx.m, name, fn.node, scope, params) };
      cx.m.functions.set(key, compiled);
    }
    const passed = args.flatMap((arg, i) => {
      if (!stored(arg.type)) {
        return [];
      }
      return [
        changes(fn.node, i)
          ? pointerTo(cx, at.arguments[i] ?? at, arg)
          : arg.code,
      ];
    });
    return {
      code: `${compiled.name}(${[...passed, "_ctx"].join(", ")})`,
      type: compiled.returns,
    };
  };

  /** Calling a closure is a switch on which function it is. */
  const callClosure = (
    cx: Cx,
    callee: Value & { type: ClosureType },
    args: Value[],
  ): Value => {
    const t = callee.type;
    const dispatcher = `call_${t.name}`;
    if (!cx.m.decls.has(dispatcher)) {
      cx.m.decls.set(dispatcher, " ");
      const closure = typeName(cx.m, t);
      const returns = typeName(cx.m, t.returns);
      const cases = t.kinds.map((kind) => {
        const name = `${t.name}_${kind.id}_call`;
        kind.node.parameters.forEach((_, i) => {
          if (changes(kind.node, i)) {
            fail(
              kind.node.parameters[i],
              "a closure cannot change what it is passed: return a new value",
            );
          }
        });
        const scope = new Scope();
        for (const capture of kind.captures) {
          scope.set(capture.symbol, {
            code: `_env.${wgslName(capture.name)}`,
            type: capture.type,
          });
        }
        // Every function of the type takes its parameters, named or not.
        const params = [`_env: ${t.name}_${kind.id}`];
        t.params.forEach((type, i) => {
          params.push(`_p${i}: ${typeName(cx.m, type)}`);
          const param = kind.node.parameters[i];
          if (param) {
            bind(scope, param.name, { code: `_p${i}`, type });
          }
        });
        body(cx.m, name, kind.node, scope, params);
        const passed = [
          `c.k${kind.id}`,
          ...t.params.map((_, i) => `a${i}`),
          "_ctx",
        ];
        return `    case ${kind.id}u: { return ${name}(${passed.join(", ")}); }`;
      });
      const params = t.params
        .map((param, i) => `, a${i}: ${typeName(cx.m, param)}`)
        .join("");
      cx.m.decls.set(
        dispatcher,
        `fn ${dispatcher}(c: ${closure}${params}, _ctx: Ctx) -> ${returns} {\n  switch c.kind {\n${cases.join("\n")}\n    default: { return ${returns}(); }\n  }\n}`,
      );
    }
    return {
      code: `${dispatcher}(${[callee.code, ...args.map((arg) => arg.code), "_ctx"].join(", ")})`,
      type: t.returns,
    };
  };

  /** Loops over a list: `each` receives an item and its index in the list's buffer. */
  const forEach = (
    cx: Cx,
    list: Value,
    each: (inner: Cx, item: Value, index: string, i: string) => void,
  ) => {
    const type = list.type as ListType;
    cx.m.buffers.set(type.base, type.elem);
    const [i, index, item] = [
      cx.m.fresh("_i"),
      cx.m.fresh("_at"),
      cx.m.fresh("_item"),
    ];
    const count = type.view
      ? `${list.code}.count`
      : `arrayLength(&${type.base})`;
    emit(cx, `for (var ${i} = 0u; ${i} < ${count}; ${i}++) {`);
    const inner: Cx = {
      ...cx,
      scope: new Scope(cx.scope),
      indent: `${cx.indent}  `,
    };
    emit(
      inner,
      `let ${index} = ${type.view ? `${list.code}.items[${i}]` : i};`,
    );
    emit(inner, `let ${item} = ${type.base}[${index}];`);
    each(inner, { code: item, type: type.elem }, index, i);
    emit(cx, "}");
  };

  /** Loops over a list, a tuple or what `filter` kept of one: `each` receives an item and its position. */
  const eachItem = (
    cx: Cx,
    items: Value,
    each: (inner: Cx, item: Value, i: string) => void,
  ) => {
    if (items.type.k === "list") {
      forEach(cx, items, (inner, item, _index, i) => each(inner, item, i));
      return;
    }
    if (items.type.k === "bounded") {
      let kept = items.code;
      if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(kept)) {
        kept = cx.m.fresh("_list");
        emit(cx, `let ${kept} = ${items.code};`);
      }
      const i = cx.m.fresh("_i");
      emit(cx, `for (var ${i} = 0u; ${i} < ${kept}.count; ${i}++) {`);
      const inner: Cx = {
        ...cx,
        scope: new Scope(cx.scope),
        indent: `${cx.indent}  `,
      };
      each(inner, { code: `${kept}.items[${i}]`, type: items.type.elem }, i);
      emit(cx, "}");
      return;
    }
    const t = items.type as TupleType;
    let tuple = items.code;
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(tuple)) {
      tuple = cx.m.fresh("_tuple");
      emit(cx, `let ${tuple} = ${items.code};`);
    }
    const i = cx.m.fresh("_i");
    emit(cx, `for (var ${i} = 0u; ${i} < ${t.length}u; ${i}++) {`);
    const inner: Cx = {
      ...cx,
      scope: new Scope(cx.scope),
      indent: `${cx.indent}  `,
    };
    each(inner, { code: `${tuple}[${i}]`, type: t.elem }, i);
    emit(cx, "}");
  };

  /** `some`, `every`, `findIndex` and `reduce`, on a list, a tuple, or what `filter` kept of one. */
  const search = (
    cx: Cx,
    node: ts.CallExpression,
    items: Value,
    method: string,
  ): Value => {
    const [fn, initial] = node.arguments;
    if (!fn || !ts.isArrowFunction(fn) || ts.isBlock(fn.body)) {
      return fail(
        node,
        `${method} takes an arrow function that is one expression`,
      );
    }
    const result = cx.m.fresh("_r");
    if (method === "reduce") {
      if (!initial) {
        return fail(node, "reduce on the GPU takes an initial value");
      }
      const start = expr(cx, initial);
      emit(cx, `var ${result} = ${start.code};`);
      eachItem(cx, items, (inner, item) => {
        const [acc, each] = fn.parameters;
        if (acc) {
          bind(inner.scope, acc.name, { code: result, type: start.type });
        }
        if (each) {
          bind(inner.scope, each.name, item);
        }
        const next = coerce(
          fn.body,
          expr(inner, fn.body as ts.Expression),
          start.type,
        );
        if (typeKey(next.type) !== typeKey(start.type)) {
          return fail(
            fn.body,
            `reduce starts with a ${typeKey(start.type)} and returns a ${typeKey(next.type)}`,
          );
        }
        emit(inner, `${result} = ${next.code};`);
      });
      return { code: result, type: start.type };
    }
    const [init, found, type] = {
      some: ["false", "true", BOOL],
      every: ["true", "false", BOOL],
      findIndex: ["-1.0", "", F32],
    }[method] as [string, string, GType];
    emit(cx, `var ${result} = ${init};`);
    eachItem(cx, items, (inner, item, i) => {
      if (fn.parameters[0]) {
        bind(inner.scope, fn.parameters[0].name, item);
      }
      const test = expr(inner, fn.body as ts.Expression).code;
      emit(inner, `if (${method === "every" ? `!${test}` : test}) {`);
      emit(inner, `  ${result} = ${found || `f32(${i})`};`);
      emit(inner, "  break;");
      emit(inner, "}");
    });
    return { code: result, type };
  };

  /** The function given to `filter` or `map`: an arrow function that is one expression. */
  const callback = (node: ts.CallExpression, method: string) => {
    const [fn] = node.arguments;
    if (!fn || !ts.isArrowFunction(fn) || ts.isBlock(fn.body)) {
      return fail(
        node,
        `${method} takes an arrow function that is one expression`,
      );
    }
    return fn as ts.ArrowFunction & { body: ts.Expression };
  };

  /** Gives the parameters of a callback the item, and its position as a number. */
  const bindItem = (
    scope: Scope,
    fn: ts.ArrowFunction,
    item: Value,
    i: string,
  ) => {
    const [value, index] = fn.parameters;
    if (value) {
      bind(scope, value.name, item);
    }
    if (index) {
      bind(scope, index.name, { code: `f32(${i})`, type: F32 });
    }
  };

  /** The capacity a `List` type asks for, where `node` is given to one. */
  const capacityFor = (node: ts.Expression): number | undefined => {
    const contextual = checker.getContextualType(node);
    const capacity = contextual && listOf(contextual)?.capacity;
    if (capacity === undefined) {
      return undefined;
    }
    if (!Number.isInteger(capacity) || capacity < 1) {
      return fail(
        node,
        `a List holds a whole number of items, not ${capacity}`,
      );
    }
    return capacity;
  };

  /**
   * `filter`. Nothing is allocated: what is kept has a size known when
   * compiling. Of an array, it is a view: up to a capacity of indices into its
   * buffer. Of a tuple, it is the items themselves, as many as the tuple holds.
   */
  const filter = (cx: Cx, node: ts.CallExpression, items: Value): Value => {
    const keep = callback(node, "filter");
    const t = items.type as ListType | TupleType | BoundedType;
    const given = capacityFor(node);
    if (t.k === "list") {
      const capacity = given ?? (t.view ? t.capacity : CAPACITY);
      const view = cx.m.fresh("_view");
      const type: ListType = { ...t, view: true, capacity };
      emit(cx, `var ${view}: ${typeName(cx.m, type)};`);
      forEach(cx, items, (inner, item, index, i) => {
        bindItem(inner.scope, keep, item, i);
        const kept = expr(inner, keep.body);
        emit(inner, `if (${kept.code} && ${view}.count < ${capacity}u) {`);
        emit(inner, `  ${view}.items[${view}.count] = ${index};`);
        emit(inner, `  ${view}.count += 1u;`);
        emit(inner, "}");
      });
      return { code: view, type };
    }
    const capacity = given ?? (t.k === "array" ? t.length : t.capacity);
    const kept = cx.m.fresh("_kept");
    const type: BoundedType = { k: "bounded", elem: t.elem, capacity };
    emit(cx, `var ${kept}: ${typeName(cx.m, type)};`);
    eachItem(cx, items, (inner, item, i) => {
      bindItem(inner.scope, keep, item, i);
      const test = expr(inner, keep.body);
      emit(inner, `if (${test.code} && ${kept}.count < ${capacity}u) {`);
      emit(inner, `  ${kept}.items[${kept}.count] = ${item.code};`);
      emit(inner, `  ${kept}.count += 1u;`);
      emit(inner, "}");
    });
    return { code: kept, type };
  };

  /**
   * `map`: one item for each item, where they can be held. Of a tuple, a tuple
   * of the same length. Of what `filter` kept, as many items, held in place.
   * Of a whole array, it would be a new buffer: that is what a pass makes.
   */
  const map = (cx: Cx, node: ts.CallExpression, items: Value): Value => {
    const fn = callback(node, "map");
    const t = items.type as ListType | TupleType | BoundedType;
    if (t.k === "list" && !t.view) {
      return fail(
        node,
        "map on an array would make a new buffer: a pass makes one, with compute",
      );
    }
    // What each item becomes: the type TypeScript gives the result, where it
    // has one, so that a number written in the program can be a u32.
    const result = fromTs(checker.getTypeAtLocation(node), node);
    let elem =
      result.k === "array" || result.k === "list" ? result.elem : undefined;
    const out = cx.m.fresh("_mapped");
    // Declared once the type of an item is known: after the loop is compiled.
    const declaration = cx.out.length;
    emit(cx, "");
    eachItem(cx, items, (inner, item, i) => {
      bindItem(inner.scope, fn, item, i);
      let value = expr(inner, fn.body);
      if (elem) {
        value = coerce(fn.body, value, elem);
      }
      if (elem && typeKey(value.type) !== typeKey(elem)) {
        return fail(
          fn.body,
          `map makes a ${typeKey(elem)}, not a ${typeKey(value.type)}`,
        );
      }
      elem = value.type;
      if (t.k === "array") {
        emit(inner, `${out}[${i}] = ${value.code};`);
      } else {
        emit(inner, `${out}.items[${i}] = ${value.code};`);
        emit(inner, `${out}.count += 1u;`);
      }
    });
    if (!elem || !stored(elem) || elem.k === "bool") {
      return fail(
        fn.body,
        `map cannot keep a ${elem ? typeKey(elem) : "value"} for each item`,
      );
    }
    const type: GType =
      t.k === "array"
        ? { k: "array", elem, length: t.length }
        : { k: "bounded", elem, capacity: t.capacity };
    cx.out[declaration] = `${cx.indent}var ${out}: ${typeName(cx.m, type)};`;
    return { code: out, type };
  };

  /** `<Component prop={value} />`: a record of which component and its props. Nothing is called. */
  const element = (
    cx: Cx,
    node: ts.JsxSelfClosingElement | ts.JsxElement,
  ): Value => {
    const opening = ts.isJsxElement(node) ? node.openingElement : node;
    const symbol = resolve(opening.tagName);
    const component = symbol && gpuFunctions.get(symbol);
    if (!component) {
      return fail(
        node,
        `a component is a function of the module marked "use gpu"`,
      );
    }
    const props = opening.attributes.properties.map((attribute) => {
      if (
        !ts.isJsxAttribute(attribute) ||
        !attribute.initializer ||
        !ts.isJsxExpression(attribute.initializer) ||
        !attribute.initializer.expression
      ) {
        return fail(attribute, "a prop is written name={value}");
      }
      return {
        name: attribute.name.getText(source),
        value: expr(cx, attribute.initializer.expression),
      };
    });
    const el = (cx.fn.element ??= {
      k: "element",
      name: `Element${++elementCount}`,
      kinds: [],
    });
    const key = `${component.name}(${props.map((prop) => `${prop.name}:${typeKey(prop.value.type)}`).join(",")})`;
    let kind = el.kinds.find((candidate) => candidate.key === key);
    if (!kind) {
      kind = {
        id: el.kinds.length + 1,
        key,
        component: component.name,
        node: component.node,
        props: props.map((prop) => ({
          name: prop.name,
          type: prop.value.type,
        })),
      };
      el.kinds.push(kind);
    }
    cx.m.elements.add(el);
    const kept = props
      .filter((prop) => stored(prop.value.type))
      .map((prop) => prop.value.code);
    const record = `${el.name}_${kind.id}(${kept.length > 0 ? kept.join(", ") : "0u"})`;
    return { code: `${el.name}_make${kind.id}(${record})`, type: el };
  };

  /** Rendering an element is calling its component, here. */
  const render = (cx: Cx, value: Value & { type: ElementType }): Value => {
    const el = value.type;
    const name = `${el.name}_render`;
    let compiled = cx.m.functions.get(name);
    if (!compiled) {
      cx.m.elements.add(el);
      let returns: GType | undefined;
      const cases = el.kinds.map((kind) => {
        const component = cx.m.unique(wgslName(kind.component));
        const scope = new Scope();
        const [param] = kind.node.parameters;
        if (param) {
          bind(scope, param.name, {
            code: "_props",
            type: {
              k: "struct",
              name: `${el.name}_${kind.id}`,
              fields: kind.props,
            },
          });
        }
        const result = body(cx.m, component, kind.node, scope, [
          `_props: ${el.name}_${kind.id}`,
        ]);
        if (returns && typeKey(returns) !== typeKey(result)) {
          return fail(
            kind.node,
            `${kind.component} returns a ${typeKey(result)} where another component returns a ${typeKey(returns)}`,
          );
        }
        returns = result;
        return `    case ${kind.id}u: { return ${component}(e.k${kind.id}, _ctx); }`;
      });
      compiled = { name, returns: returns ?? VOID };
      const result = typeName(cx.m, compiled.returns);
      cx.m.decls.set(
        name,
        `fn ${name}(e: ${el.name}, _ctx: Ctx) -> ${result} {\n  switch e.kind {\n${cases.join("\n")}\n    default: { return ${result}(); }\n  }\n}`,
      );
      cx.m.functions.set(name, compiled);
    }
    return {
      code: `${compiled.name}(${value.code}, _ctx)`,
      type: compiled.returns,
    };
  };

  // --- Statements -------------------------------------------------------------

  /** `a = b`, `a += b`, `a++`: what WGSL only has as statements. */
  const assignment = (cx: Cx, node: ts.Expression): string | undefined => {
    if (ts.isBinaryExpression(node) && ASSIGN[node.operatorToken.kind]) {
      const op = ASSIGN[node.operatorToken.kind]!;
      const target = expr(cx, node.left);
      if (readOnly(cx, target.code)) {
        return fail(
          node,
          "what a pass or a closure captured cannot be changed on the GPU: copy it into a variable first",
        );
      }
      // A shift is by a u32; anything else is of the type of the target.
      let to = isVec(target.type) ? F32 : target.type;
      if (op === "<<=" || op === ">>=") {
        to = U32;
      }
      const value = coerce(node.right, expr(cx, node.right), to);
      return `${target.code} ${op} ${value.code}`;
    }
    if (ts.isPostfixUnaryExpression(node) || ts.isPrefixUnaryExpression(node)) {
      const by = {
        [ts.SyntaxKind.PlusPlusToken]: "+=",
        [ts.SyntaxKind.MinusMinusToken]: "-=",
      }[node.operator as number];
      if (by) {
        const target = expr(cx, node.operand);
        const one = { u32: "1u", i32: "1i" }[target.type.k as string] ?? "1.0";
        return `${target.code} ${by} ${one}`;
      }
    }
    return undefined;
  };

  const statement = (cx: Cx, node: ts.Statement): void => {
    if (ts.isExpressionStatement(node)) {
      const e = node.expression;
      if (ts.isStringLiteral(e)) {
        return; // "use gpu"
      }
      emit(cx, `${assignment(cx, e) ?? expr(cx, e).code};`);
      return;
    }
    if (ts.isForStatement(node) || ts.isWhileStatement(node)) {
      // A WGSL loop with its test first and its step in `continuing`, so that
      // `continue` still steps.
      emit(cx, "{");
      const outer: Cx = {
        ...cx,
        scope: new Scope(cx.scope),
        indent: `${cx.indent}  `,
      };
      if (ts.isForStatement(node) && node.initializer) {
        if (!ts.isVariableDeclarationList(node.initializer)) {
          return fail(node, "a for loop declares its variable with let");
        }
        for (const declaration of node.initializer.declarations) {
          if (!ts.isIdentifier(declaration.name) || !declaration.initializer) {
            return fail(declaration, "a loop variable is a name with a value");
          }
          const value = declared(
            declaration,
            expr(outer, declaration.initializer),
          );
          const name = wgslName(declaration.name.text);
          emit(outer, `var ${name} = ${value.code};`);
          outer.scope.set(checker.getSymbolAtLocation(declaration.name)!, {
            code: name,
            type: value.type,
          });
        }
      }
      emit(outer, "loop {");
      const inner: Cx = { ...outer, indent: `${outer.indent}  ` };
      const condition = ts.isForStatement(node)
        ? node.condition
        : node.expression;
      if (condition) {
        emit(inner, `if (!${expr(inner, condition).code}) { break; }`);
      }
      block(outer, node.statement);
      if (ts.isForStatement(node) && node.incrementor) {
        const stepped = assignment(inner, node.incrementor);
        if (!stepped) {
          return fail(
            node.incrementor,
            "a loop steps with ++, -- or an assignment",
          );
        }
        emit(inner, `continuing { ${stepped}; }`);
      }
      emit(outer, "}");
      emit(cx, "}");
      return;
    }
    if (node.kind === ts.SyntaxKind.BreakStatement) {
      emit(cx, "break;");
      return;
    }
    if (node.kind === ts.SyntaxKind.ContinueStatement) {
      emit(cx, "continue;");
      return;
    }
    if (ts.isVariableStatement(node)) {
      const isConst = (node.declarationList.flags & ts.NodeFlags.Const) !== 0;
      for (const declaration of node.declarationList.declarations) {
        if (!declaration.initializer) {
          return fail(declaration, "a variable needs a value");
        }
        const value = declared(declaration, expr(cx, declaration.initializer));
        // A value that is already a name (or takes no room) is used as it is.
        const named =
          !stored(value.type) || /^_?[A-Za-z][A-Za-z0-9_]*$/.test(value.code);
        // A `const` whose fields change is a `var`: TypeScript lets an object
        // declared with `const` change.
        const fixed = isConst && !changed(declaration);
        if (ts.isIdentifier(declaration.name) && !(fixed && named)) {
          const name = wgslName(declaration.name.text);
          emit(cx, `${fixed ? "let" : "var"} ${name} = ${value.code};`);
          cx.scope.set(checker.getSymbolAtLocation(declaration.name)!, {
            code: name,
            type: value.type,
          });
        } else if (named) {
          bind(cx.scope, declaration.name, value);
        } else {
          const temp = cx.m.fresh("_v");
          emit(cx, `let ${temp} = ${value.code};`);
          bind(cx.scope, declaration.name, { code: temp, type: value.type });
        }
      }
      return;
    }
    if (ts.isReturnStatement(node)) {
      if (!node.expression) {
        emit(cx, "return;");
        return;
      }
      let value = expr(cx, node.expression);
      if (cx.fn.returns && value.literal !== undefined) {
        value = coerce(node, value, cx.fn.returns);
      }
      if (cx.fn.returns && typeKey(cx.fn.returns) !== typeKey(value.type)) {
        return fail(
          node,
          `returns a ${typeKey(value.type)} here and a ${typeKey(cx.fn.returns)} above`,
        );
      }
      cx.fn.returns = value.type;
      emit(cx, `return ${value.code};`);
      return;
    }
    if (ts.isIfStatement(node)) {
      emit(cx, `if (${expr(cx, node.expression).code}) {`);
      block(cx, node.thenStatement);
      if (node.elseStatement) {
        emit(cx, "} else {");
        block(cx, node.elseStatement);
      }
      emit(cx, "}");
      return;
    }
    if (ts.isForOfStatement(node)) {
      const list = expr(cx, node.expression);
      const [declaration] = ts.isVariableDeclarationList(node.initializer)
        ? node.initializer.declarations
        : [];
      if (
        !declaration ||
        (list.type.k !== "list" &&
          list.type.k !== "array" &&
          list.type.k !== "bounded")
      ) {
        return fail(node, "for...of loops over an array, with const");
      }
      if (list.type.k === "bounded") {
        eachItem(cx, list, (inner, item) => {
          bind(inner.scope, declaration.name, item);
          block({ ...inner, indent: cx.indent }, node.statement);
        });
        return;
      }
      if (list.type.k === "array") {
        // A tuple: its items are read in place, its length is known.
        let tuple = list.code;
        if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(tuple)) {
          tuple = cx.m.fresh("_tuple");
          emit(cx, `let ${tuple} = ${list.code};`);
        }
        const i = cx.m.fresh("_i");
        emit(cx, `for (var ${i} = 0u; ${i} < ${list.type.length}u; ${i}++) {`);
        const inner: Cx = { ...cx, scope: new Scope(cx.scope) };
        bind(inner.scope, declaration.name, {
          code: `${tuple}[${i}]`,
          type: list.type.elem,
        });
        block(inner, node.statement);
        emit(cx, "}");
        return;
      }
      forEach(cx, list, (inner, item) => {
        bind(inner.scope, declaration.name, item);
        block({ ...inner, indent: cx.indent }, node.statement);
      });
      return;
    }
    if (ts.isDoStatement(node)) {
      // The test is in `continuing`, so that `continue` still tests.
      emit(cx, "loop {");
      block(cx, node.statement);
      const inner: Cx = { ...cx, indent: `${cx.indent}  ` };
      const [test, first] = apart(inner, node.expression);
      emit(inner, "continuing {");
      cx.out.push(...first);
      emit(inner, `  break if !${test.code};`);
      emit(inner, "}");
      emit(cx, "}");
      return;
    }
    if (ts.isSwitchStatement(node)) {
      switchStatement(cx, node);
      return;
    }
    if (ts.isBlock(node)) {
      emit(cx, "{");
      block(cx, node);
      emit(cx, "}");
      return;
    }
    return fail(node, "this statement is not supported on the GPU");
  };

  /** A value given to a name declared `u32` or `i32` is one: `let i: u32 = 0`. */
  const declared = (declaration: ts.VariableDeclaration, value: Value) => {
    const integer =
      declaration.type &&
      integerOf(checker.getTypeFromTypeNode(declaration.type));
    return integer ? coerce(declaration, value, integer) : value;
  };

  /** Whether `node` contains a `break` that would end this clause (not one of a loop inside it). */
  const breaks = (node: ts.Node): boolean =>
    ts.isBreakStatement(node) ||
    (!ts.isIterationStatement(node, false) &&
      !ts.isSwitchStatement(node) &&
      !isFn(node) &&
      (ts.forEachChild(node, breaks) ?? false));

  /**
   * `switch` becomes `if`... `else if`... `else`: its subject can be any
   * value, an f32 included. A clause ends with `break`, `return` or
   * `continue`; cases with no statements share the next one's.
   */
  const switchStatement = (cx: Cx, node: ts.SwitchStatement) => {
    let subject = expr(cx, node.expression);
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(subject.code)) {
      const name = cx.m.fresh("_s");
      emit(cx, `let ${name} = ${subject.code};`);
      subject = { ...subject, code: name };
    }
    const clauses = node.caseBlock.clauses;
    let tests: string[] = [];
    let otherwise = false;
    let first = true;
    clauses.forEach((clause, n) => {
      if (ts.isDefaultClause(clause)) {
        otherwise = true;
      } else {
        const [a, b] = unify(clause, subject, expr(cx, clause.expression));
        tests.push(`(${a.code} == ${b.code})`);
      }
      if (clause.statements.length === 0) {
        if (n === clauses.length - 1) {
          return fail(clause, "the last case of a switch needs statements");
        }
        return;
      }
      const statements = [...clause.statements];
      const last = statements[statements.length - 1];
      if (ts.isBreakStatement(last)) {
        statements.pop();
      } else if (
        n < clauses.length - 1 &&
        !ts.isReturnStatement(last) &&
        !ts.isContinueStatement(last)
      ) {
        return fail(clause, "a case ends with break, return or continue");
      }
      if (statements.some(breaks)) {
        return fail(clause, "break ends a case only as its last statement");
      }
      if (otherwise && n < clauses.length - 1) {
        return fail(clause, "default is the last case of a switch");
      }
      const test = otherwise ? "" : tests.join(" || ");
      if (first) {
        emit(cx, otherwise ? "{" : `if (${test}) {`);
      } else {
        emit(cx, otherwise ? "} else {" : `} else if (${test}) {`);
      }
      const inner: Cx = {
        ...cx,
        scope: new Scope(cx.scope),
        indent: `${cx.indent}  `,
      };
      for (const child of statements) {
        statement(inner, child);
      }
      first = false;
      tests = [];
    });
    if (!first) {
      emit(cx, "}");
    }
  };

  /** The statements of `node`, one level deeper. */
  const block = (cx: Cx, node: ts.Statement) => {
    const inner: Cx = {
      ...cx,
      scope: new Scope(cx.scope),
      indent: `${cx.indent}  `,
    };
    for (const child of ts.isBlock(node) ? node.statements : [node]) {
      statement(inner, child);
    }
  };

  /** Compiles the body of `fn` as the WGSL function `name`, and says what it returns. */
  const body = (
    m: Module,
    name: string,
    fn: FnNode,
    scope: Scope,
    params: string[],
  ): GType => {
    const cx: Cx = {
      m,
      scope: new Scope(scope),
      out: [],
      indent: "  ",
      fn: {},
    };
    // A parameter is a value in WGSL. One the function changes, and that is
    // not a pointer, is copied into a variable first.
    const writes = writesOf(fn);
    for (const param of fn.parameters) {
      const symbol = paramSymbol(param);
      const value = symbol && scope.get(symbol);
      if (
        value &&
        stored(value.type) &&
        !value.code.startsWith("(*") &&
        (writes.inside.has(symbol) || writes.whole.has(symbol))
      ) {
        const copy = cx.m.fresh(`_${(param.name as ts.Identifier).text}`);
        emit(cx, `var ${copy} = ${value.code};`);
        cx.scope.set(symbol, { ...value, code: copy });
      }
    }
    // A function declared to return a u32 or an i32 returns one.
    const integer = fn.type && integerOf(checker.getTypeFromTypeNode(fn.type));
    if (integer) {
      cx.fn.returns = integer;
    }
    if (ts.isBlock(fn.body!)) {
      for (const child of fn.body.statements) {
        statement(cx, child);
      }
    } else {
      let value = expr(cx, fn.body as ts.Expression);
      if (integer) {
        value = coerce(fn.body!, value, integer);
      }
      cx.fn.returns = value.type;
      emit(cx, `return ${value.code};`);
    }
    const returns = cx.fn.returns ?? VOID;
    const result = returns.k === "void" ? "" : ` -> ${typeName(m, returns)}`;
    m.decls.set(
      name,
      `fn ${name}(${[...params, "_ctx: Ctx"].join(", ")})${result} {\n${cx.out.join("\n")}\n}`,
    );
    return returns;
  };

  // --- Passes -----------------------------------------------------------------

  const kernelOf = (site: Site): Kernel => {
    const m = new Module();
    const scope = new Scope();
    const uploads: Kernel["uploads"] = [];
    const grids: Kernel["grids"] = [];
    const gridTypes = new Map<string, GType>();
    const values: Field[] = [];
    for (const capture of site.captures) {
      const captured = checker.getTypeOfSymbolAtLocation(
        capture.symbol,
        capture.at,
      );
      const from = gridOf.get(capture.symbol);
      const isGrid =
        captured.symbol?.name === "Grid" &&
        ours(captured.symbol.declarations?.[0]);
      if (from || isGrid) {
        // What its cells hold: known from the pass that made it, or else from
        // its type (a parameter, or the result of the frame before).
        if (from && !from.output) {
          return fail(
            capture.at,
            `${capture.name} is computed after it is read`,
          );
        }
        const [cell] = checker.getTypeArguments(captured as ts.TypeReference);
        const elem = from?.output ?? fromTs(cell, capture.at);
        const global = `grid_${capture.name}`;
        // Its size is only known when the pass runs: the runtime sends it.
        const size = `${capture.name}_size`;
        grids.push({ capture: capture.name, global });
        gridTypes.set(global, elem);
        values.push({ name: size, type: VEC2 });
        scope.set(capture.symbol, {
          code: global,
          type: { k: "grid", elem, global, size: `_values.${size}` },
        });
        continue;
      }
      const type = fromTs(captured, capture.at);
      if (type.k === "list") {
        const global = `pass${site.id}_${capture.name}`;
        uploads.push({
          capture: capture.name,
          global,
          layout: layoutOf(type.elem),
        });
        scope.set(capture.symbol, {
          code: "",
          type: { ...type, base: global },
        });
      } else {
        values.push({ name: capture.name, type });
        scope.set(capture.symbol, {
          code: `_values.${wgslName(capture.name)}`,
          type,
        });
      }
    }

    // The size of the grid: pasted in when it is known when compiling,
    // otherwise sent by the runtime with the other values.
    const known = site.width !== undefined && site.height !== undefined;
    if (!known) {
      values.push({ name: "_size", type: VEC2 });
    }
    const gridSize = known
      ? `vec2u(${site.width}u, ${site.height}u)`
      : "vec2u(_values._size)";

    m.decls.set(
      "Ctx",
      "struct Ctx {\n  globalInvocationId: vec2f,\n  gridSize: vec2f,\n}",
    );
    const kernelScope = new Scope(scope);
    const [cell] = site.kernel.parameters;
    if (cell) {
      bind(kernelScope, cell.name, { code: "_cell", type: VEC2 });
    }
    const returned = body(m, "kernel", site.kernel, kernelScope, [
      "_cell: vec2f",
    ]);
    // What the kernel returns is what the pass keeps, unless it is an element:
    // then the pass renders it, in this cell.
    const main: Cx = { m, scope: new Scope(), out: [], indent: "  ", fn: {} };
    let result: Value = { code: "kernel(_cell, _ctx)", type: returned };
    if (result.type.k === "element") {
      result = render(main, { code: result.code, type: result.type });
    }
    if (!stored(result.type)) {
      return fail(site.kernel, "this kernel computes nothing that can be kept");
    }
    site.output = result.type;
    const output = typeName(m, result.type);
    for (const grid of grids) {
      m.buffers.set(grid.global, gridTypes.get(grid.global)!);
    }
    const bindings = [...m.buffers.keys()];
    // What the pass captured that is not an array goes to a uniform buffer,
    // unless its layout only fits a storage buffer: then it is one more.
    const uniform = fitsUniform(values);
    const kept = values.length > 0 && !uniform;
    const bound = 1 + bindings.length + (kept ? 1 : 0);
    if (bound > MAX_BUFFERS) {
      return fail(
        site.call,
        `this pass binds ${bound} storage buffers, and a GPU allows ${MAX_BUFFERS}: what it computes, ${bindings.join(", ")}${kept ? ", and the values it captured" : ""}`,
      );
    }
    const buffers = bindings.map(
      (global, i) =>
        `@group(0) @binding(${i + 1}) var<storage, read> ${global}: array<${typeName(m, m.buffers.get(global)!)}>;`,
    );
    if (values.length > 0) {
      declareRecord(m, "Values", values, uniform);
      buffers.push(
        `@group(0) @binding(${bindings.length + 1}) var<${uniform ? "uniform" : "storage, read"}> _values: Values;`,
      );
    }
    declareElements(m);
    const wgsl = [
      `@group(0) @binding(0) var<storage, read_write> _out: array<${output}>;`,
      ...buffers,
      ...[...m.decls.values()].filter((decl) => decl.trim() !== ""),
      [
        "@compute @workgroup_size(8, 8)",
        "fn main(@builtin(global_invocation_id) id: vec3u) {",
        `  let _size = ${gridSize};`,
        "  if (id.x >= _size.x || id.y >= _size.y) {",
        "    return;",
        "  }",
        "  let _cell = vec2f(f32(id.x), f32(id.y));",
        "  let _ctx = Ctx(_cell, vec2f(_size));",
        ...main.out,
        `  _out[id.y * _size.x + id.x] = ${result.code};`,
        "}",
      ].join("\n"),
    ].join("\n\n");
    return {
      wgsl,
      width: site.width,
      height: site.height,
      output: layoutOf(result.type),
      uploads,
      grids,
      bindings,
      ...(values.length > 0
        ? {
            values: {
              layout: uniform ? uniformLayout(values) : recordLayout(values),
              uniform,
            },
          }
        : {}),
    };
  };

  const manifest: Manifest = { kernels: [...sites.values()].map(kernelOf) };

  // --- The CPU half -----------------------------------------------------------

  const f = ts.factory;
  const runtimeCall = (method: string, args: ts.Expression[]) =>
    f.createCallExpression(
      f.createPropertyAccessExpression(f.createIdentifier("__gpu"), method),
      undefined,
      args,
    );
  const record = (names: string[]) =>
    f.createObjectLiteralExpression(
      names.map((name) => f.createShorthandPropertyAssignment(name)),
    );

  const transformer: ts.TransformerFactory<ts.SourceFile> =
    (context) => (sourceFile) => {
      const visit = (node: ts.Node): ts.Node => {
        const site = ts.isCallExpression(node) ? sites.get(node) : undefined;
        if (site) {
          // The kernel is gone: the pass is named, and given what its kernel
          // captured and its size, computed on the CPU.
          const captures = record(site.captures.map((capture) => capture.name));
          return runtimeCall("compute", [
            f.createNumericLiteral(site.id),
            captures,
            ts.visitNode(site.size, visit) as ts.Expression,
          ]);
        }
        const referenced = ts.isIdentifier(node)
          ? references.get(node)
          : undefined;
        if (referenced) {
          return runtimeCall("closure", [
            f.createNumericLiteral(referenced.id),
            record([]),
          ]);
        }
        if (isFn(node)) {
          const literal = literals.get(node);
          if (literal) {
            // A closure is what it captured, and which function it is.
            return runtimeCall("closure", [
              f.createNumericLiteral(literal.id),
              record(literal.captures),
            ]);
          }
          if (isGpu(node) && !ts.isFunctionDeclaration(node)) {
            return runtimeCall("gpuOnly", []);
          }
        }
        if (
          runtime !== MODULE &&
          ts.isImportDeclaration(node) &&
          ts.isStringLiteral(node.moduleSpecifier) &&
          node.moduleSpecifier.text === MODULE
        ) {
          return f.updateImportDeclaration(
            node,
            node.modifiers,
            node.importClause,
            f.createStringLiteral(runtime),
            node.attributes,
          );
        }
        return ts.visitEachChild(node, visit, context);
      };
      return ts.visitEachChild(sourceFile, visit, context);
    };

  let js = "";
  program.emit(source, (_name, text) => (js = text), undefined, false, {
    before: [transformer],
  });
  const header = [
    `import { register as __register } from ${JSON.stringify(runtime)};`,
    `const __gpu = __register(${JSON.stringify(manifest)});`,
  ];
  const inputs = program
    .getSourceFiles()
    .filter(
      (input) =>
        !program.isSourceFileDefaultLibrary(input) &&
        !program.isSourceFileFromExternalLibrary(input) &&
        path.dirname(path.resolve(input.fileName)) !== here,
    )
    .map((input) => path.resolve(input.fileName));
  return { js: `${header.join("\n")}\n${js}`, manifest, inputs };
};
