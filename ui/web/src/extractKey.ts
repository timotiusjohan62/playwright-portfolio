const AUTO_EXTRACT_FIELDS = ['journalSequence', 'referenceNumber'];

function getTopLevelObjectKeys(payload: string): string[] {
  const text = payload.trim();
  if (!text) return [];

  const keys: string[] = [];
  let depth = 0;
  let index = 0;

  while (index < text.length) {
    const char = text[index];

    if (char === '"') {
      const start = index;
      index += 1;
      let escaped = false;
      while (index < text.length) {
        const current = text[index];
        if (escaped) {
          escaped = false;
        } else if (current === '\\') {
          escaped = true;
        } else if (current === '"') {
          index += 1;
          break;
        }
        index += 1;
      }

      if (depth === 1) {
        let lookahead = index;
        while (lookahead < text.length && /\s/.test(text[lookahead])) lookahead += 1;
        if (text[lookahead] === ':') {
          try {
            const key: unknown = JSON.parse(text.slice(start, index));
            if (typeof key === 'string') keys.push(key);
          } catch {
            // Ignore malformed string tokens; validation reports them later.
          }
        }
      }
      continue;
    }

    if (char === '{') depth += 1;
    else if (char === '}') depth = Math.max(0, depth - 1);
    index += 1;
  }

  return keys;
}

/**
 * Detects top-level journalSequence / referenceNumber fields in a payload and
 * returns an extract-key mapping that reads them from the hydrated request.
 */
export function buildAutoExtractKey(payload: string): string | null {
  const keys = getTopLevelObjectKeys(payload);
  if (keys.length === 0) return null;

  const rules: Record<string, string> = {};
  for (const target of AUTO_EXTRACT_FIELDS) {
    const match = keys.find((key) => key.toLowerCase() === target.toLowerCase());
    if (match) rules[target] = `req.${match}`;
  }

  if (Object.keys(rules).length === 0) return null;
  return JSON.stringify(rules, null, 2);
}
