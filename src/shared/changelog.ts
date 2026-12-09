// Reads CHANGELOG.md: "## <version> (<date>)" headings, each followed by text and "- " bullets.

export interface ChangelogEntry {
  version: string;
  date: string;
  text: string[];
  items: string[];
}

export function parseChangelog(md: string): ChangelogEntry[] {
  const out: ChangelogEntry[] = [];
  let cur: ChangelogEntry | null = null;
  for (const raw of md.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    const head = /^##\s+(\S+)(?:\s+\((.+)\))?/.exec(line);
    if (head) {
      cur = { version: head[1]!, date: head[2] ?? '', text: [], items: [] };
      out.push(cur);
    } else if (cur && /^[-*]\s+/.test(line)) cur.items.push(line.replace(/^[-*]\s+/, ''));
    else if (cur && line && !line.startsWith('#')) cur.text.push(line);
  }
  return out;
}
