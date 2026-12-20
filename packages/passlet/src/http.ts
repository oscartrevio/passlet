/**
 * Releases a response body we will not read, without waiting for it.
 *
 * Next.js hands server code a `tee()` branch of every `fetch` body, and a
 * branch's `cancel()` only settles once its sibling is cancelled too — which
 * never happens — so awaiting it hangs the request until the platform kills it.
 */
export function discardBody(message: { body: ReadableStream | null }): void {
  const { body } = message;
  if (!body) {
    return;
  }
  const drain = async () => {
    try {
      await body.cancel();
    } catch {
      // Body stream already closed or cancelled; nothing to release.
    }
  };
  void drain();
}

/** Every route's answer when there is no Apple web service to serve it. */
export function notFound(_request?: Request): Promise<Response> {
  return Promise.resolve(new Response(null, { status: 404 }));
}
