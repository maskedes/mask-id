const configured = (process.env.NEXT_PUBLIC_M_ID_DOMAIN ?? 'm-id')
  .trim()
  .replace(/^@/, '')
  .toLowerCase();

export const MID_DOMAIN = configured || 'm-id';
export const MID_SUFFIX = `@${MID_DOMAIN}`;

/** Add the M-ID domain when the person typed only a handle. */
export function fullMid(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return '';
  return trimmed.includes('@') ? trimmed : `${trimmed}${MID_SUFFIX}`;
}

/** Show just the handle in fields that render the suffix beside the input. */
export function midLocalPart(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.endsWith(MID_SUFFIX)) {
    return trimmed.slice(0, -MID_SUFFIX.length);
  }
  return trimmed;
}

/** Keep only the handle when the @m-id suffix is rendered separately. */
export function midHandleInput(value: string): string {
  return (value.split('@')[0] ?? '').trim().toLowerCase();
}
