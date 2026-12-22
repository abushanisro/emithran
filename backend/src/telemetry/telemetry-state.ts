let active = false;

export const isTelemetryActive = (): boolean => active;
export const setTelemetryActive = (value: boolean): void => {
  active = value;
};
