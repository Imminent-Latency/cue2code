import {
  IntelliSenseRegistry,
  type LanguageHostHooks,
} from "@cue2code/intellisense";
import { RuntimeRegistry } from "@cue2code/runtimes";
import { createCSharpPack } from "./csharp/index";
import { createCppPack } from "./cpp/index";
import { createJavaPack } from "./java/index";
import { createJsTsPacks } from "./jsts/index";
import { createPythonPack } from "./python/index";
import { createRustPack } from "./rust/index";

export type BuiltinLanguageId =
  | "java"
  | "cpp"
  | "python"
  | "javascript"
  | "typescript"
  | "rust"
  | "csharp";

export type HostHooksByLanguage = Partial<Record<BuiltinLanguageId, LanguageHostHooks>>;

export function createAllLanguagePacks(hooksByLang: HostHooksByLanguage = {}) {
  const [jsPack, tsPack] = createJsTsPacks(hooksByLang.javascript ?? hooksByLang.typescript);
  return [
    createJavaPack(hooksByLang.java),
    createCppPack(hooksByLang.cpp),
    createPythonPack(hooks.forId(hooksByLang, "python")),
    jsPack,
    {
      ...tsPack,
      intelligence:
        hooksByLang.typescript && hooksByLang.typescript !== hooksByLang.javascript
          ? createJsTsPacks(hooksByLang.typescript)[1].intelligence
          : tsPack.intelligence,
    },
    createRustPack(hooksByLang.rust),
    createCSharpPack(hooksByLang.csharp),
  ];
}

const hooks = {
  forId(map: HostHooksByLanguage, id: BuiltinLanguageId): LanguageHostHooks {
    return map[id] ?? {};
  },
};

export function registerAllLanguages(
  intellisenseRegistry = new IntelliSenseRegistry(),
  runtimeRegistry = new RuntimeRegistry(),
  hooksByLang: HostHooksByLanguage = {},
): { intellisense: IntelliSenseRegistry; runtimes: RuntimeRegistry } {
  for (const pack of createAllLanguagePacks(hooksByLang)) {
    intellisenseRegistry.register(
      pack.intelligence,
      hooksByLang[pack.id] ?? {},
    );
    runtimeRegistry.register(pack.runtime);
  }
  return { intellisense: intellisenseRegistry, runtimes: runtimeRegistry };
}
