import { cppReferenceProvider } from "./providers/cpp";
import { csharpReferenceProvider } from "./providers/csharp";
import { javaReferenceProvider } from "./providers/java";
import { javascriptReferenceProvider } from "./providers/javascript";
import { pythonReferenceProvider } from "./providers/python";
import { rustReferenceProvider } from "./providers/rust";
import { typescriptReferenceProvider } from "./providers/typescript";
import type { ReferenceLanguageProvider } from "./types";

const providers = new Map<string, ReferenceLanguageProvider>();

function normalizeId(languageId: string): string {
  return languageId.trim().toLowerCase();
}

export function registerReferenceProvider(
  provider: ReferenceLanguageProvider,
): void {
  const key = normalizeId(provider.id);
  if (!key) {
    throw new Error("Reference language provider must define a non-empty id.");
  }
  providers.set(key, provider);
}

export function unregisterReferenceProvider(languageId: string): boolean {
  return providers.delete(normalizeId(languageId));
}

export function hasReferenceProvider(languageId: string): boolean {
  return providers.has(normalizeId(languageId));
}

export function getReferenceProvider(
  languageId: string,
): ReferenceLanguageProvider {
  const key = normalizeId(languageId);
  const found = providers.get(key);
  if (!found) {
    const supported = [...providers.keys()].sort().join(", ") || "none";
    throw new Error(
      `Unsupported reference help language "${languageId}". Registered providers: ${supported}.`,
    );
  }
  return found;
}

export function listReferenceProviders(): ReferenceLanguageProvider[] {
  return [...providers.values()];
}

registerReferenceProvider(javaReferenceProvider);
registerReferenceProvider(cppReferenceProvider);
registerReferenceProvider(pythonReferenceProvider);
registerReferenceProvider(javascriptReferenceProvider);
registerReferenceProvider(typescriptReferenceProvider);
registerReferenceProvider(rustReferenceProvider);
registerReferenceProvider(csharpReferenceProvider);
