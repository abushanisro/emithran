const configured = Number(process.env.MAX_UPLOAD_MB ?? 50);

export const MAX_UPLOAD_MB =
  Number.isFinite(configured) && configured > 0 ? configured : 50;
export const MAX_CAD_FILE_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
