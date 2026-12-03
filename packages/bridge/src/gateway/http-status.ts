export function normalizeHttpErrorStatus(status: number): 400 | 401 | 403 | 404 | 409 | 429 | 500 | 502 | 503 {
  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 409 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503
  ) {
    return status;
  }
  return status >= 500 ? 502 : 400;
}
