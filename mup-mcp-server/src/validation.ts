/** Validate fields consumed by the host, preserving legacy optional defaults. */
export function validateManifest(raw: unknown): asserts raw is Record<string, any> {
  const object = (value: unknown): value is Record<string, any> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  const fail = (field: string): never => { throw new Error(`Invalid MUP manifest: ${field}`); };
  if (!object(raw)) fail("expected an object");
  const m = raw as Record<string, any>;
  if (typeof m.name !== "string" || !m.name.trim()) fail("name must be a non-empty string");
  for (const key of ["id", "description", "protocol", "version"]) {
    if (m[key] !== undefined && typeof m[key] !== "string") fail(`${key} must be a string`);
  }
  if (m.id !== undefined && !/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(m.id)) fail("invalid id");
  if (m.functions !== undefined && !Array.isArray(m.functions)) fail("functions must be an array");
  const names = new Set<string>();
  for (const fn of m.functions || []) {
    if (!object(fn) || typeof fn.name !== "string" || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(fn.name)) fail("invalid function name");
    if (names.has(fn.name)) fail(`duplicate function ${fn.name}`);
    names.add(fn.name);
    if (fn.description !== undefined && typeof fn.description !== "string") fail("function description must be a string");
    if (fn.inputSchema !== undefined) {
      const schema = fn.inputSchema;
      if (!object(schema)) fail("inputSchema must be an object");
      if (schema.required !== undefined && (!Array.isArray(schema.required) || !schema.required.every((v: unknown) => typeof v === "string"))) fail("required must be an array of strings");
      if (schema.properties !== undefined && (!object(schema.properties) || !Object.values(schema.properties).every(v => object(v) || typeof v === "boolean"))) fail("invalid schema properties");
    }
  }
  if (m.permissions !== undefined && (!Array.isArray(m.permissions) || !m.permissions.every((v: unknown) => typeof v === "string"))) fail("permissions must be an array of strings");
  for (const key of ["multiInstance", "darkMode"]) {
    if (m[key] !== undefined && typeof m[key] !== "boolean") fail(`${key} must be a boolean`);
  }
  if (m.notifications !== undefined) {
    if (!object(m.notifications)) fail("notifications must be an object");
    if (m.notifications.level !== undefined && !["immediate", "notify", "silent"].includes(m.notifications.level)) fail("invalid notification level");
  }
}
