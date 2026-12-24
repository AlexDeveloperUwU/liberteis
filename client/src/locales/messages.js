/**
 * Builds the message tree of a language from its JSON files:
 * `./pages/<area>/<name>.json` -> `pages.<area>.<name>`, `./components/<name>.json` -> `components.<name>`.
 */
export function buildMessages(files) {
  const messages = {};

  for (const [path, content] of Object.entries(files)) {
    const keys = path
      .replace(/^\.\//, "")
      .replace(/\.json$/, "")
      .split("/");
    const name = keys.pop();
    const parent = keys.reduce((node, key) => (node[key] ??= {}), messages);
    parent[name] = content;
  }

  return messages;
}
