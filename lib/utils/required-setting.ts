export function settingWithDevDefault(
  value: string | undefined,
  name: string,
  devDefault: string,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): string {
  if (value !== undefined && value.trim() !== '') return value;
  if (nodeEnv !== 'production') return devDefault;
  throw new Error(
    `${name} is not set. It is required in production (no localhost default).`,
  );
}

export function requiredSetting(value: string | undefined, name: string): string {
  if (value !== undefined && value.trim() !== '') return value;
  throw new Error(`${name} is not set.`);
}
