// Inspection mode's lock, small enough for the middleware (no imports).
// While the cookie is set, every page except Inspection mode itself sends the
// browser back to it, so a phone or tablet can be handed to an inspector.

export const INSPECTION_COOKIE = 'fs_inspect'
/** How long the lock holds if nobody types the exit code. */
export const INSPECTION_HOURS = 12
export const INSPECTION_PATH = '/food-safety/inspection'

/** Pages Inspection mode leaves open. */
export function inspectionAllows(pathname: string): boolean {
  return pathname === INSPECTION_PATH || pathname.startsWith(`${INSPECTION_PATH}/`)
}
