/**
 * Removes the two places where the speech engine's loader script builds a function from text.
 *
 * Why: browsers refuse `new Function(text)` inside an extension (Manifest V3 allows no
 * 'unsafe-eval'), and the engine's loader (node_modules/@moonshine-ai/moonshine-wasm/dist/
 * moonshine.mjs, made by Emscripten's "embind") does exactly that when it connects its C++
 * functions to JavaScript. Without this change the model never finishes loading in the extension.
 *
 * What: each `new Function(...)` is replaced by an ordinary function that does the same steps as
 * the text the loader would have generated (see createJsInvoker and __emval_get_method_caller in
 * that file). Nothing else in the engine is touched, and the .wasm file is not changed at all.
 *
 * The replaced text is matched exactly. If a new engine version words it differently, the build
 * stops with an error instead of shipping something that fails at run time.
 */
import type { Plugin } from 'vite';

interface Swap {
  what: string;
  find: string;
  put: string;
}

const SWAPS: Swap[] = [
  {
    what: 'the caller for C++ functions (craftInvokerFunction)',
    find: 'let[args,invokerFnBody]=createJsInvoker(argTypes,isClassMethodFunc,returns,isAsync);var invokerFn=new Function(...args,invokerFnBody)(...closureArgs);',
    put:
      'var invokerFn=function(...given){' +
      'var destructors=needsDestructorStack?[]:null;' +
      'var wired=[cppTargetFunc];' +
      'var thisWired;' +
      'if(isClassMethodFunc){thisWired=argTypes[1]["toWireType"](destructors,this);wired.push(thisWired)}' +
      'var argsWired=[];' +
      'for(var i=0;i<argCount-2;++i){argsWired[i]=argTypes[i+2]["toWireType"](destructors,given[i]);wired.push(argsWired[i])}' +
      'var rv=cppInvokerFunc(...wired);' +
      'if(needsDestructorStack){runDestructors(destructors)}' +
      'else{for(var j=isClassMethodFunc?1:2;j<argTypes.length;++j){if(argTypes[j].destructorFunction!==null){argTypes[j].destructorFunction(j===1?thisWired:argsWired[j-2])}}}' +
      'if(returns){return argTypes[0]["fromWireType"](rv)}' +
      '};',
  },
  {
    what: 'the caller for JavaScript functions used from C++ (__emval_get_method_caller)',
    find: 'var invokerFunction=new Function(...params,functionBody)(...args);',
    put:
      'var invokerFunction=function(obj,func,destructorsRef,packed){' +
      'var at=0;var list=kind===0?[obj]:[];' +
      'for(var i=0;i<argCount;++i){list.push(types[i].readValueFromPointer(packed+at));at+=types[i].argPackAdvance}' +
      'var rv=kind===1?new func(...list):func.call(...list);' +
      'if(!retType.isVoid){return emval_returnValue(retType,destructorsRef,rv)}' +
      '};',
  },
];

/** True for the engine's loader script, however the path is written. */
export function isEngineLoader(id: string): boolean {
  return /moonshine-wasm[\\/]dist[\\/]moonshine\.mjs(\?.*)?$/.test(id);
}

/** The loader script with both places replaced. Throws when a place is not found exactly once. */
export function withoutTextCode(code: string): string {
  let result = code;
  for (const swap of SWAPS) {
    const parts = result.split(swap.find);
    if (parts.length !== 2) {
      throw new Error(
        `The engine's loader script changed: expected ${swap.what} exactly once, found it ${parts.length - 1} times. ` +
          'Look at scripts/no-text-code.ts.',
      );
    }
    result = parts.join(swap.put);
  }
  if (result.includes('new Function(')) {
    throw new Error("The engine's loader script builds a function from text in a place scripts/no-text-code.ts does not know.");
  }
  return result;
}

/** Still-forbidden code in a built file, or '' when the file is clean. */
export function textCodeIn(built: string): string {
  // The bundler shortens `new Function(` to `Function(`. One harmless use stays: a fallback that
  // only runs where `globalThis` does not exist, which is no browser this extension supports.
  return /(?<![\w$.])Function\((?![`'"]return this[`'"]\))|(?<![\w$.])eval\(/.exec(built)?.[0] ?? '';
}

export function noTextCode(): Plugin {
  return {
    name: 'no-text-code',
    enforce: 'pre',
    transform(code, id) {
      return isEngineLoader(id) ? { code: withoutTextCode(code), map: null } : null;
    },
  };
}
