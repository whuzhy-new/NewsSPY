export function readSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: string }>
