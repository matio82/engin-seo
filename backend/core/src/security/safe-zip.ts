import crypto from "node:crypto";
import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";

export class SafeZipError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_ZIP"
      | "ARCHIVE_TOO_LARGE"
      | "TOO_MANY_ENTRIES"
      | "PATH_TRAVERSAL"
      | "SYMLINK_FORBIDDEN"
      | "PATH_TOO_DEEP"
      | "ZIP_BOMB_DETECTED",
  ) {
    super(message);
    this.name = "SafeZipError";
  }
}

export interface SafeZipLimits {
  maxArchiveBytes: number;
  maxEntries: number;
  maxTotalUncompressedBytes: number;
  maxSingleFileBytes: number;
  maxPathDepth: number;
  maxCompressionRatio: number;
}

export const DEFAULT_SAFE_ZIP_LIMITS: SafeZipLimits = {
  maxArchiveBytes: 50 * 1024 * 1024,
  maxEntries: 5000,
  maxTotalUncompressedBytes: 150 * 1024 * 1024,
  maxSingleFileBytes: 10 * 1024 * 1024,
  maxPathDepth: 16,
  maxCompressionRatio: 100,
};

export interface SafeZipExtractResult {
  archiveSha256: string;
  totalEntries: number;
  extractedFiles: number;
  skippedNoiseFiles: number;
  totalUncompressedBytes: number;
}

const SKIPPED_PATH_PREFIXES = [
  "node_modules/",
  ".git/",
  ".next/",
  "dist/",
  "build/",
  "coverage/",
  "__MACOSX/",
  "wp-admin/",
  "wp-includes/",
  "wp-content/uploads/",
  "wp-content/cache/",
  "wp-content/upgrade/",
];

const SOURCE_RELEVANT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".php",
  ".css",
  ".json",
  ".txt",
  ".xml",
  ".html",
  ".htm",
  ".md",
  ".mdx",
]);

function isSymlinkEntry(externalFileAttributes: number): boolean {
  const unixMode = (externalFileAttributes >>> 16) & 0o170000;
  return unixMode === 0o120000;
}

export function validateSafeRelativePath(
  rawName: string,
  maxPathDepth: number,
): string {
  if (!rawName || rawName.includes("\0")) {
    throw new SafeZipError("مسیر فایل نامعتبر در آرشیو ZIP.", "PATH_TRAVERSAL");
  }

  const normalizedSlashes = rawName.replace(/\\/g, "/");
  if (
    normalizedSlashes.startsWith("/") ||
    /^[A-Za-z]:/.test(normalizedSlashes)
  ) {
    throw new SafeZipError(
      `مسیر مطلق غیرمجاز در ZIP: ${rawName}`,
      "PATH_TRAVERSAL",
    );
  }

  const segments = normalizedSlashes
    .split("/")
    .filter((seg) => seg.length > 0 && seg !== ".");

  for (const seg of segments) {
    if (seg === "..") {
      throw new SafeZipError(
        `حمله Path Traversal در آرشیو ZIP شناسایی شد: ${rawName}`,
        "PATH_TRAVERSAL",
      );
    }
  }

  if (segments.length > maxPathDepth) {
    throw new SafeZipError(
      `عمق مسیر بیش از حد مجاز (${maxPathDepth}) است: ${rawName}`,
      "PATH_TOO_DEEP",
    );
  }

  return segments.join("/");
}

function shouldSkipExtraction(relPath: string): boolean {
  for (const prefix of SKIPPED_PATH_PREFIXES) {
    if (relPath.startsWith(prefix) || relPath.includes(`/${prefix}`)) {
      return true;
    }
  }
  const ext = path.posix.extname(relPath).toLowerCase();
  if (ext && !SOURCE_RELEVANT_EXTENSIONS.has(ext)) {
    return true;
  }
  return false;
}

function openZipFromBuffer(buffer: Buffer): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(
      buffer,
      { lazyEntries: true, decodeStrings: true, validateEntrySizes: true },
      (err, zipfile) => {
        if (err || !zipfile) {
          reject(
            new SafeZipError(
              "فایل ارسالی یک آرشیو ZIP معتبر نیست.",
              "INVALID_ZIP",
            ),
          );
          return;
        }
        resolve(zipfile);
      },
    );
  });
}

function openEntryStream(
  zipfile: yauzl.ZipFile,
  entry: yauzl.Entry,
): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (err, stream) => {
      if (err || !stream) {
        reject(
          new SafeZipError(
            "خواندن محتوای یکی از فایل‌های ZIP ناموفق بود.",
            "INVALID_ZIP",
          ),
        );
        return;
      }
      resolve(stream);
    });
  });
}

/**
 * Safely extracts source files from a ZIP buffer into `destDir` while enforcing
 * archive size, entry count, path depth, compression ratio, live byte caps,
 * symlink rejection, and path traversal containment.
 */
export async function safeExtractZipBuffer(
  buffer: Buffer,
  destDir: string,
  limitsOverride: Partial<SafeZipLimits> = {},
): Promise<SafeZipExtractResult> {
  const limits: SafeZipLimits = {
    ...DEFAULT_SAFE_ZIP_LIMITS,
    ...limitsOverride,
  };

  if (buffer.length === 0) {
    throw new SafeZipError("فایل ZIP خالی است.", "INVALID_ZIP");
  }
  if (buffer.length > limits.maxArchiveBytes) {
    throw new SafeZipError(
      `حجم فایل ZIP از سقف مجاز (${Math.round(limits.maxArchiveBytes / (1024 * 1024))}MB) بیشتر است.`,
      "ARCHIVE_TOO_LARGE",
    );
  }
  if (
    buffer.length < 4 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b
  ) {
    throw new SafeZipError(
      "امضای فایل با فرمت استاندارد ZIP مطابقت ندارد.",
      "INVALID_ZIP",
    );
  }

  const archiveSha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const resolvedDest = path.resolve(destDir);
  await fs.mkdir(resolvedDest, { recursive: true });

  const zipfile = await openZipFromBuffer(buffer);
  let totalEntries = 0;
  let extractedFiles = 0;
  let skippedNoiseFiles = 0;
  let totalUncompressedBytes = 0;

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        try {
          zipfile.close();
        } catch {
          // ignore close error
        }
        reject(err);
      };

      zipfile.on("error", (err) => {
        const isTraversalErr =
          /invalid relative path|absolute path/i.test(err.message);
        fail(
          new SafeZipError(
            isTraversalErr
              ? `حمله Path Traversal در آرشیو ZIP شناسایی شد: ${err.message}`
              : `ساختار ZIP خراب است: ${err.message}`,
            isTraversalErr ? "PATH_TRAVERSAL" : "INVALID_ZIP",
          ),
        );
      });

      zipfile.on("end", () => {
        if (settled) return;
        settled = true;
        resolve();
      });

      zipfile.on("entry", (entry: yauzl.Entry) => {
        void (async () => {
          totalEntries += 1;
          if (totalEntries > limits.maxEntries) {
            throw new SafeZipError(
              `تعداد فایل‌های داخل ZIP از سقف مجاز (${limits.maxEntries}) بیشتر است.`,
              "TOO_MANY_ENTRIES",
            );
          }

          if (isSymlinkEntry(entry.externalFileAttributes)) {
            throw new SafeZipError(
              `وجود symlink در آرشیو ZIP مجاز نیست: ${entry.fileName}`,
              "SYMLINK_FORBIDDEN",
            );
          }

          const safeRel = validateSafeRelativePath(
            entry.fileName,
            limits.maxPathDepth,
          );

          // Skip directory entries
          if (entry.fileName.endsWith("/") || entry.fileName.endsWith("\\")) {
            zipfile.readEntry();
            return;
          }

          // Check declared size and compression ratio against zip bombs
          if (entry.uncompressedSize > limits.maxSingleFileBytes) {
            throw new SafeZipError(
              `حجم فایل ${safeRel} از سقف مجاز تک‌فایل بیشتر است.`,
              "ZIP_BOMB_DETECTED",
            );
          }

          if (
            entry.uncompressedSize > 10_240 &&
            (entry.compressedSize === 0 ||
              entry.uncompressedSize / entry.compressedSize >
                limits.maxCompressionRatio)
          ) {
            throw new SafeZipError(
              `نسبت فشرده‌سازی غیرعادی (احتمال Zip Bomb) در ${safeRel}.`,
              "ZIP_BOMB_DETECTED",
            );
          }

          if (
            totalUncompressedBytes + entry.uncompressedSize >
            limits.maxTotalUncompressedBytes
          ) {
            throw new SafeZipError(
              "مجموع حجم استخراج‌شده از سقف مجاز فراتر رفت.",
              "ZIP_BOMB_DETECTED",
            );
          }

          if (!safeRel || shouldSkipExtraction(safeRel)) {
            skippedNoiseFiles += 1;
            zipfile.readEntry();
            return;
          }

          const targetPath = path.resolve(resolvedDest, safeRel);
          if (
            targetPath !== resolvedDest &&
            !targetPath.startsWith(resolvedDest + path.sep)
          ) {
            throw new SafeZipError(
              `مسیر خروجی خارج از پوشه امن است: ${safeRel}`,
              "PATH_TRAVERSAL",
            );
          }

          await fs.mkdir(path.dirname(targetPath), { recursive: true });
          const readStream = await openEntryStream(zipfile, entry);

          let entryBytes = 0;
          const byteGuard = new Transform({
            transform(chunk: Buffer, _enc, cb) {
              entryBytes += chunk.length;
              totalUncompressedBytes += chunk.length;
              if (
                entryBytes > limits.maxSingleFileBytes ||
                totalUncompressedBytes > limits.maxTotalUncompressedBytes
              ) {
                cb(
                  new SafeZipError(
                    "حجم واقعی جریان خروجی از سقف مجاز تجاوز کرد (Zip Bomb).",
                    "ZIP_BOMB_DETECTED",
                  ),
                );
                return;
              }
              cb(null, chunk);
            },
          });

          await pipeline(readStream, byteGuard, createWriteStream(targetPath));
          extractedFiles += 1;
          zipfile.readEntry();
        })().catch(fail);
      });

      zipfile.readEntry();
    });

    return {
      archiveSha256,
      totalEntries,
      extractedFiles,
      skippedNoiseFiles,
      totalUncompressedBytes,
    };
  } catch (err) {
    await fs.rm(resolvedDest, { recursive: true, force: true });
    throw err;
  }
}
