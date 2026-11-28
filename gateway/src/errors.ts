export class GatewayError extends Error {
  /** HTTP status returned by the upstream provider, when this error wraps one. */
  upstreamStatus?: number;
  constructor(
    public status: number,
    public code: string,
    message: string,
    public detail?: string,
  ) {
    super(message);
  }
}

export const notConfigured = (what: string, hint: string) =>
  new GatewayError(503, `${what.toUpperCase().replace(/\W+/g, "_")}_NOT_CONFIGURED`, `${what} is not configured. ${hint}`);

/** Wrap an upstream provider failure without leaking keys or huge bodies to the browser. */
export async function upstreamError(provider: string, res: Response): Promise<GatewayError> {
  const body = (await res.text()).slice(0, 600);
  let message = `${provider} request failed (HTTP ${res.status}).`;
  if (res.status === 401 || res.status === 403) message = `${provider} rejected the API key (HTTP ${res.status}). Check the key in .env.`;
  if (res.status === 429) message = `${provider} rate limit or quota reached. Wait a moment or check billing.`;
  const err = new GatewayError(502, "UPSTREAM_ERROR", message, body);
  err.upstreamStatus = res.status;
  return err;
}
