const AUTO_EXTRACT_FIELDS = ['journalSequence', 'referenceNumber'];

/**
 * Lists quoted keys that sit directly on the top-level payload object.
 * The payload may still contain unquoted {{template}} values, so this scans
 * tokens instead of relying on JSON.parse.
 */
function getTopLevelObjectKeys(payload) {
  if (typeof payload !== 'string') return [];
  const text = payload.trim();
  if (!text) return [];

  const keys = [];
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
            const key = JSON.parse(text.slice(start, index));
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
 * Builds an extract-key JSON object for the conventional transaction fields
 * found in a request payload. Existing extraction rules are never overwritten;
 * callers only use this when the user has not supplied their own object.
 */
function buildAutoExtractKey(payload) {
  const keys = getTopLevelObjectKeys(payload);
  if (keys.length === 0) return null;

  const rules = {};
  for (const target of AUTO_EXTRACT_FIELDS) {
    const match = keys.find((key) => key.toLowerCase() === target.toLowerCase());
    if (match) rules[target] = `req.${match}`;
  }

  if (Object.keys(rules).length === 0) return null;
  return JSON.stringify(rules, null, 2);
}

module.exports = { AUTO_EXTRACT_FIELDS, getTopLevelObjectKeys, buildAutoExtractKey };
