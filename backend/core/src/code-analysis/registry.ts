import type {
  CodeAnalysisInput,
  CodeAnalysisResult,
  CodeAnalyzerAdapter,
} from "../domain/providers.js";

/**
 * Pluggable framework code-analyzer registry.
 * Additional framework adapters (Laravel, WordPress, Nuxt, Django) can be registered
 * in future releases without modifying core upload, job, or UI code.
 */
export class CodeAnalyzerRegistry {
  private readonly adapters: CodeAnalyzerAdapter[];

  constructor(initialAdapters: CodeAnalyzerAdapter[] = []) {
    this.adapters = [...initialAdapters];
  }

  register(adapter: CodeAnalyzerAdapter): this {
    const idx = this.adapters.findIndex(
      (a) => a.framework === adapter.framework,
    );
    if (idx >= 0) {
      this.adapters[idx] = adapter;
    } else {
      this.adapters.push(adapter);
    }
    return this;
  }

  listSupportedFrameworks(): string[] {
    return this.adapters.map((a) => a.framework);
  }

  async detectAndAnalyze(
    input: CodeAnalysisInput,
    preferredFramework?: string,
  ): Promise<{
    detectedFramework: string | null;
    detectionReason: string;
    result: CodeAnalysisResult | null;
  }> {
    const candidates = preferredFramework
      ? this.adapters.filter((a) => a.framework === preferredFramework)
      : this.adapters;

    for (const adapter of candidates) {
      const detection = await adapter.detect(input.extractedDir);
      if (detection.matched) {
        const result = await adapter.analyze(input);
        return {
          detectedFramework: adapter.framework,
          detectionReason: detection.reason,
          result,
        };
      }
    }

    return {
      detectedFramework: null,
      detectionReason:
        "هیچ‌یک از فریمورک‌های پشتیبانی‌شده به‌صورت قطعی در این بسته شناسایی نشد.",
      result: null,
    };
  }
}
