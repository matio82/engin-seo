export interface RobotsRule {
  type: "allow" | "disallow";
  pattern: string;
  regex: RegExp;
}

export interface ParsedRobotsTxt {
  rawLength: number;
  sitemaps: string[];
  crawlDelaySeconds: number | null;
  matchedGroupAgent: string | null;
  rules: RobotsRule[];
  isAllowed(pathnameAndSearch: string): {
    allowed: boolean;
    matchedRule: string | null;
  };
}

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileRobotsPattern(pattern: string): RegExp {
  let regexStr = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (ch === "*") {
      regexStr += ".*";
    } else if (ch === "$" && i === pattern.length - 1) {
      regexStr += "$";
    } else {
      regexStr += escapeRegexChar(ch);
    }
  }
  return new RegExp(regexStr);
}

interface AgentGroup {
  agents: string[];
  rules: RobotsRule[];
  crawlDelaySeconds: number | null;
}

/**
 * Parses robots.txt following RFC 9309 semantics:
 * - Specific user-agent group takes precedence over wildcard `*`
 * - Longest matching rule pattern wins; ties favor `Allow`
 * - Collects all `Sitemap:` directives across the file
 */
export function parseRobotsTxt(
  rawText: string,
  botName = "SEOEngineBot",
): ParsedRobotsTxt {
  const cleaned = rawText.replace(/^\uFEFF/, "");
  const lines = cleaned.split(/\r?\n/);

  const groups: AgentGroup[] = [];
  const sitemaps = new Set<string>();

  let currentAgents: string[] = [];
  let currentGroup: AgentGroup | null = null;
  let seenNonAgentDirective = false;

  for (const rawLine of lines) {
    const commentIndex = rawLine.indexOf("#");
    const line = (commentIndex >= 0 ? rawLine.slice(0, commentIndex) : rawLine).trim();
    if (!line) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;

    const field = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (field === "sitemap") {
      if (value) {
        sitemaps.add(value);
      }
      continue;
    }

    if (field === "user-agent") {
      const agent = value.toLowerCase();
      if (!agent) continue;

      if (!currentGroup || seenNonAgentDirective) {
        currentAgents = [agent];
        currentGroup = {
          agents: currentAgents,
          rules: [],
          crawlDelaySeconds: null,
        };
        groups.push(currentGroup);
        seenNonAgentDirective = false;
      } else {
        currentAgents.push(agent);
      }
      continue;
    }

    if (!currentGroup) {
      continue;
    }

    seenNonAgentDirective = true;

    if (field === "allow" || field === "disallow") {
      if (field === "disallow" && value === "") {
        continue; // Empty Disallow grants access
      }
      if (!value.startsWith("/") && value !== "*") {
        continue;
      }
      currentGroup.rules.push({
        type: field,
        pattern: value,
        regex: compileRobotsPattern(value),
      });
    } else if (field === "crawl-delay") {
      const parsedDelay = Number.parseFloat(value);
      if (Number.isFinite(parsedDelay) && parsedDelay >= 0) {
        currentGroup.crawlDelaySeconds = Math.min(parsedDelay, 10);
      }
    }
  }

  const normalizedBot = botName.toLowerCase();
  const specificGroups = groups.filter((g) =>
    g.agents.some(
      (a) => a !== "*" && (normalizedBot === a || normalizedBot.startsWith(a)),
    ),
  );
  const wildcardGroups = groups.filter((g) => g.agents.includes("*"));

  const activeGroups =
    specificGroups.length > 0 ? specificGroups : wildcardGroups;
  const mergedRules = activeGroups.flatMap((g) => g.rules);
  const crawlDelay =
    activeGroups.find((g) => g.crawlDelaySeconds !== null)?.crawlDelaySeconds ??
    null;
  const matchedGroupAgent =
    specificGroups.length > 0
      ? normalizedBot
      : wildcardGroups.length > 0
        ? "*"
        : null;

  return {
    rawLength: cleaned.length,
    sitemaps: Array.from(sitemaps),
    crawlDelaySeconds: crawlDelay,
    matchedGroupAgent,
    rules: mergedRules,
    isAllowed(pathnameAndSearch: string) {
      let bestMatch: RobotsRule | null = null;
      for (const rule of mergedRules) {
        if (!rule.regex.test(pathnameAndSearch)) continue;
        if (!bestMatch) {
          bestMatch = rule;
          continue;
        }
        if (rule.pattern.length > bestMatch.pattern.length) {
          bestMatch = rule;
        } else if (
          rule.pattern.length === bestMatch.pattern.length &&
          rule.type === "allow" &&
          bestMatch.type === "disallow"
        ) {
          bestMatch = rule;
        }
      }

      if (!bestMatch) {
        return { allowed: true, matchedRule: null };
      }
      return {
        allowed: bestMatch.type === "allow",
        matchedRule: `${bestMatch.type === "allow" ? "Allow" : "Disallow"}: ${bestMatch.pattern}`,
      };
    },
  };
}
