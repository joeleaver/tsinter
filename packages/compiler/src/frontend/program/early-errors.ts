/* Does Node parse a module? An early error (two bindings of one
 * name, two exports of one name, `return` or `with` where neither may stand, a
 * wrong regexp, a private name no class has, …) ends it with a SyntaxError
 * before the module runs. The checker reports many of them, but a `@ts-ignore`
 * takes the report away and leaves the error; some it does not know.
 *
 * So the text Node gets is parsed: JavaScript as it stands, TypeScript as the
 * dev-runner loader transpiles it (SEMANTICS.md S130), which keeps the bindings
 * and drops the types. acorn has the early errors of the specification. A text
 * it can't parse and Node can is taken for one that Node can't: ask only where
 * that is the safe answer. */
import { dirname } from "node:path";
import { parse } from "acorn";
import ts5 from "typescript5";
import { nearestDevTsconfig } from "../dev-resolve.js";
import { isJsSourceFileName } from "../shared.js";

/** Does Node parse `text`, the source of `file`, as an ES module or as a
 * CommonJS one? */
export function parsesInNode(file: string, text: string, esm: boolean): boolean {
  const js = isJsSourceFileName(file) ? text : transpiled(file, text, esm);
  try {
    parse(js, { ecmaVersion: "latest", sourceType: esm ? "module" : "commonjs", allowHashBang: true });
    return true;
  } catch (e) {
    if (e instanceof SyntaxError) return false;
    throw e;
  }
}

/** The JavaScript of a TypeScript file: the options are the loader's. */
function transpiled(file: string, text: string, esm: boolean): string {
  const own = nearestDevTsconfig(dirname(file))?.compilerOptions ?? {};
  return ts5.transpileModule(text, {
    fileName: file,
    compilerOptions: {
      target: ts5.ScriptTarget.ES2023,
      module: esm ? ts5.ModuleKind.ESNext : ts5.ModuleKind.CommonJS,
      esModuleInterop: true,
      verbatimModuleSyntax: false,
      isolatedModules: true,
      experimentalDecorators: own["experimentalDecorators"] === true,
      emitDecoratorMetadata: own["emitDecoratorMetadata"] === true,
      useDefineForClassFields: own["useDefineForClassFields"] !== false,
      jsx: ts5.JsxEmit.ReactJSX,
    },
  }).outputText;
}
