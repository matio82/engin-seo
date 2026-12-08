"use client";

import React from "react";

function formatSafeDisplayUrl(rawUrl: string): string {
  if (!rawUrl || !rawUrl.includes("%")) {
    return rawUrl;
  }
  try {
    return decodeURI(rawUrl);
  } catch {
    return rawUrl.replace(/(?:%[0-9A-Fa-f]{2})+/g, (seq) => {
      try {
        return decodeURIComponent(seq);
      } catch {
        return seq;
      }
    });
  }
}

const INLINE_URL_OR_PATH_REGEX =
  /(^|[\s(«[])((?:https?:\/\/[^\s،؛)»\]"']+|\/[a-zA-Z0-9_-][a-zA-Z0-9._~%/\-?\u0600-\u06FF=&]*))/g;

const TRAILING_PUNCT_REGEX = /[.,،؛:!?»)\]"']+$/;

const CHIP_STYLE: React.CSSProperties = {
  unicodeBidi: "isolate",
  direction: "ltr",
  display: "inline-block",
  background: "var(--surface-muted)",
  border: "1px solid var(--border)",
  borderRadius: "5px",
  padding: "1px 6px",
  fontSize: "0.84em",
  lineHeight: 1.45,
  wordBreak: "break-all",
  verticalAlign: "baseline",
};

export function UrlBdiChip({
  value,
  inline = false,
}: {
  value: string;
  inline?: boolean;
}) {
  const decoded = formatSafeDisplayUrl(value);
  return (
    <bdi
      dir="ltr"
      className="mono"
      style={{
        ...CHIP_STYLE,
        marginInline: inline ? "2px" : undefined,
      }}
    >
      {decoded}
    </bdi>
  );
}

export function BidiProse({ text }: { text: string }) {
  if (!text) return null;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const regex = new RegExp(INLINE_URL_OR_PATH_REGEX.source, "g");

  while ((match = regex.exec(text)) !== null) {
    const fullStart = match.index;
    const prefix = match[1] ?? "";
    const rawToken = match[2] ?? "";
    const tokenStart = fullStart + prefix.length;

    if (tokenStart > lastIndex) {
      nodes.push(text.slice(lastIndex, tokenStart));
    }

    const trailingMatch = rawToken.match(TRAILING_PUNCT_REGEX);
    const trailing = trailingMatch ? trailingMatch[0] : "";
    const cleanToken = trailing
      ? rawToken.slice(0, rawToken.length - trailing.length)
      : rawToken;

    if (cleanToken) {
      nodes.push(<UrlBdiChip key={`u-${tokenStart}`} value={cleanToken} inline />);
    }
    if (trailing) {
      nodes.push(trailing);
    }

    lastIndex = tokenStart + rawToken.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return <>{nodes}</>;
}
