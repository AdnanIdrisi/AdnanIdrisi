import fs from "node:fs";
import path from "node:path";

const TOKEN = process.env.GITHUB_TOKEN;
const USERNAME = process.env.GITHUB_USERNAME || "AdnanIdrisi";

if (!TOKEN) {
  console.error("Missing GITHUB_TOKEN environment variable.");
  process.exit(1);
}

const QUERY = `
query($login: String!) {
  user(login: $login) {
    name
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
    }
    pullRequests(first: 1) {
      totalCount
    }
    issues(first: 1) {
      totalCount
    }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      nodes {
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
  }
}
`;

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatNumber(n) {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

async function fetchStats() {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "github-profile-stats-generator",
    },
    body: JSON.stringify({ query: QUERY, variables: { login: USERNAME } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL error: ${res.status} ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  const user = json.data.user;
  const commits =
    user.contributionsCollection.totalCommitContributions +
    user.contributionsCollection.restrictedContributionsCount;
  const prs = user.pullRequests.totalCount;
  const issues = user.issues.totalCount;

  let stars = 0;
  const langMap = new Map();

  for (const repo of user.repositories.nodes) {
    stars += repo.stargazerCount;
    for (const edge of repo.languages.edges) {
      const name = edge.node.name;
      const color = edge.node.color || "#64748B";
      const prev = langMap.get(name) || { name, color, size: 0 };
      prev.size += edge.size;
      langMap.set(name, prev);
    }
  }

  const sortedLangs = Array.from(langMap.values())
    .sort((a, b) => b.size - a.size)
    .slice(0, 5);

  const totalBytes = sortedLangs.reduce((sum, l) => sum + l.size, 0) || 1;
  const topLangs = sortedLangs.map((l) => ({
    name: l.name,
    color: l.color,
    pct: Math.max(1, Math.round((l.size / totalBytes) * 1000) / 10),
  }));

  return { stars, commits, prs, issues, topLangs };
}

function renderSvg(stats, theme) {
  const isDark = theme === "dark";
  const c = isDark
    ? {
        bgStart: "#0D1117",
        bgEnd: "#0F172A",
        cardBg: "#161B22",
        border: "#30363D",
        title: "#F9FAFB",
        muted: "#9CA3AF",
        accent1: "#38BDF8",
        accent2: "#818CF8",
        barBg: "#1F2937",
      }
    : {
        bgStart: "#FFFFFF",
        bgEnd: "#F1F5F9",
        cardBg: "#F8FAFC",
        border: "#E2E8F0",
        title: "#0F172A",
        muted: "#475569",
        accent1: "#0284C7",
        accent2: "#4F46E5",
        barBg: "#E2E8F0",
      };

  const metrics = [
    { label: "Total Stars", value: formatNumber(stats.stars), x: 36, y: 74 },
    { label: "Commits (Year)", value: formatNumber(stats.commits), x: 296, y: 74 },
    { label: "Pull Requests", value: formatNumber(stats.prs), x: 36, y: 146 },
    { label: "Issues", value: formatNumber(stats.issues), x: 296, y: 146 },
  ];

  const metricTiles = metrics
    .map(
      (m) => `
    <rect x="${m.x}" y="${m.y}" width="244" height="58" rx="10" fill="${c.cardBg}" stroke="${c.border}" stroke-width="1"/>
    <text x="${m.x + 16}" y="${m.y + 23}" fill="${c.muted}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="12" font-weight="500">${escapeXml(m.label)}</text>
    <text x="${m.x + 16}" y="${m.y + 46}" fill="${c.title}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="20" font-weight="700">${escapeXml(m.value)}</text>`
    )
    .join("");

  // Stacked language bar (width = 560)
  const barX = 604;
  const barY = 86;
  const barW = 560;
  let cursor = barX;
  const segments = stats.topLangs
    .map((lang, idx) => {
      const w =
        idx === stats.topLangs.length - 1
          ? barX + barW - cursor
          : Math.max(8, Math.round((lang.pct / 100) * barW));
      const seg = `<rect x="${cursor}" y="${barY}" width="${w}" height="12" fill="${escapeXml(lang.color)}"/>`;
      cursor += w;
      return seg;
    })
    .join("");

  // 2-column legend for up to 5 languages
  const legendItems = stats.topLangs
    .map((lang, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const lx = 604 + col * 285;
      const ly = 128 + row * 28;
      return `
    <circle cx="${lx + 6}" cy="${ly - 4}" r="5" fill="${escapeXml(lang.color)}"/>
    <text x="${lx + 18}" y="${ly}" fill="${c.title}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="13" font-weight="600">${escapeXml(lang.name)}</text>
    <text x="${lx + 245}" y="${ly}" text-anchor="end" fill="${c.muted}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="12">${lang.pct}%</text>`;
    })
    .join("");

  return `<svg width="1200" height="230" viewBox="0 0 1200 230" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="statsBg-${theme}" x1="0" y1="0" x2="1200" y2="230" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${c.bgStart}"/>
      <stop offset="100%" stop-color="${c.bgEnd}"/>
    </linearGradient>
    <clipPath id="barClip-${theme}">
      <rect x="${barX}" y="${barY}" width="${barW}" height="12" rx="6"/>
    </clipPath>
  </defs>

  <rect width="1200" height="230" rx="16" fill="url(#statsBg-${theme})"/>
  <rect x="0.75" y="0.75" width="1198.5" height="228.5" rx="15.25" stroke="${c.border}" stroke-width="1.5"/>

  <!-- Left Section: GitHub Metrics -->
  <text x="36" y="44" fill="${c.title}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="16" font-weight="700">GitHub Metrics</text>
  <text x="540" y="44" text-anchor="end" fill="${c.accent1}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="12">@${escapeXml(USERNAME)}</text>
  ${metricTiles}

  <!-- Vertical Divider -->
  <line x1="572" y1="28" x2="572" y2="202" stroke="${c.border}" stroke-width="1"/>

  <!-- Right Section: Top Languages -->
  <text x="604" y="44" fill="${c.title}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="16" font-weight="700">Top Languages</text>
  <text x="1164" y="44" text-anchor="end" fill="${c.muted}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="12">Public Repos</text>

  <rect x="${barX}" y="${barY}" width="${barW}" height="12" rx="6" fill="${c.barBg}"/>
  <g clip-path="url(#barClip-${theme})">
    ${segments}
  </g>

  ${legendItems}
</svg>
`;
}

async function main() {
  const stats = await fetchStats();
  const assetsDir = path.resolve("assets");
  fs.mkdirSync(assetsDir, { recursive: true });

  fs.writeFileSync(path.join(assetsDir, "stats-dark.svg"), renderSvg(stats, "dark"), "utf8");
  fs.writeFileSync(path.join(assetsDir, "stats-light.svg"), renderSvg(stats, "light"), "utf8");

  console.log("Generated assets/stats-dark.svg and assets/stats-light.svg", stats);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
