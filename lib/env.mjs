export function c2cEnv(suffix, ...legacyNames) {
  const names = [
    `C2C_${suffix}`,
    ...(legacyNames.length > 0 ? legacyNames : [`DUO_${suffix}`]),
  ];
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
}

export function c2cEnvRaw(suffix, ...legacyNames) {
  const names = [
    `C2C_${suffix}`,
    ...(legacyNames.length > 0 ? legacyNames : [`DUO_${suffix}`]),
  ];
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined) return value;
  }
  return undefined;
}
