import type { NextFunction, Request, Response } from 'express';
import zlib from 'zlib';

const COMPRESSIBLE_CONTENT_TYPE_RE =
  /^(?:text\/(?!event-stream)|application\/(?:json|javascript|x-javascript|xml|manifest\+json)|image\/svg\+xml)/i;
const MIN_COMPRESS_BYTES = 1024;

function isAcceptingGzip(req: Request): boolean {
  const header = req.headers['accept-encoding'];
  if (!header) return false;
  const value = Array.isArray(header) ? header.join(',') : header;
  return /\bgzip\b/i.test(value);
}

function appendVaryAcceptEncoding(res: Response): void {
  const existing = res.getHeader('Vary');
  if (!existing) {
    res.setHeader('Vary', 'Accept-Encoding');
    return;
  }
  const value = Array.isArray(existing) ? existing.join(', ') : String(existing);
  if (!/accept-encoding/i.test(value)) {
    res.setHeader('Vary', `${value}, Accept-Encoding`);
  }
}

function shouldCompress(res: Response, bodyLengthHint?: number): boolean {
  if (res.statusCode < 200 || res.statusCode === 204 || res.statusCode === 206 || res.statusCode === 304) {
    return false;
  }
  if (res.getHeader('Content-Encoding')) {
    return false;
  }
  const cacheControl = String(res.getHeader('Cache-Control') ?? '');
  if (/no-transform/i.test(cacheControl)) {
    return false;
  }
  const contentType = String(res.getHeader('Content-Type') ?? '').trim();
  if (!COMPRESSIBLE_CONTENT_TYPE_RE.test(contentType)) {
    return false;
  }
  const contentLengthHeader = res.getHeader('Content-Length');
  const knownLength =
    contentLengthHeader !== undefined && contentLengthHeader !== null
      ? Number(contentLengthHeader)
      : bodyLengthHint;
  if (typeof knownLength === 'number' && Number.isFinite(knownLength) && knownLength < MIN_COMPRESS_BYTES) {
    return false;
  }
  return true;
}

/**
 * Lightweight zero-dependency gzip middleware using Node's built-in zlib.
 * Compresses API JSON payloads and production static assets >= 1 KB.
 */
export function gzipCompression(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'HEAD' || !isAcceptingGzip(req)) {
    next();
    return;
  }

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const origWriteHead = res.writeHead.bind(res);

  let decided = false;
  let gzipStream: zlib.Gzip | null = null;
  let ended = false;

  const initCompression = (bodyLengthHint?: number): zlib.Gzip | null => {
    if (decided) return gzipStream;
    decided = true;

    if (!shouldCompress(res, bodyLengthHint)) {
      return null;
    }

    appendVaryAcceptEncoding(res);
    res.removeHeader('Content-Length');
    res.setHeader('Content-Encoding', 'gzip');

    const stream = zlib.createGzip({ level: 5 });
    stream.on('data', (chunk: Buffer) => {
      if (!res.destroyed) {
        origWrite(chunk);
      }
    });
    stream.on('end', () => {
      if (!ended && !res.writableEnded) {
        ended = true;
        origEnd();
      }
    });
    stream.on('error', () => {
      if (!res.writableEnded) {
        ended = true;
        origEnd();
      }
    });
    res.on('close', () => {
      if (!stream.destroyed) {
        stream.destroy();
      }
    });

    gzipStream = stream;
    return stream;
  };

  res.writeHead = function patchedWriteHead(
    statusCode: number,
    ...args: unknown[]
  ): Response {
    let statusMessage: string | undefined;
    let headers: Record<string, unknown> | Array<string | number> | undefined;

    if (typeof args[0] === 'string') {
      statusMessage = args[0];
      headers = args[1] as typeof headers;
    } else if (args[0] && typeof args[0] === 'object') {
      headers = args[0] as typeof headers;
    }

    if (headers && !Array.isArray(headers)) {
      for (const [key, val] of Object.entries(headers)) {
        if (val !== undefined) {
          res.setHeader(key, val as string | number | readonly string[]);
        }
      }
    }

    res.statusCode = statusCode;

    if (!decided && shouldCompress(res)) {
      initCompression();
    }

    if (gzipStream) {
      res.removeHeader('Content-Length');
    }

    if (statusMessage !== undefined) {
      return origWriteHead(statusCode, statusMessage);
    }
    return origWriteHead(statusCode);
  } as Response['writeHead'];

  res.write = function patchedWrite(
    chunk: unknown,
    encodingOrCb?: BufferEncoding | ((error: Error | null | undefined) => void),
    cb?: (error: Error | null | undefined) => void
  ): boolean {
    if (ended) return false;

    const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
    const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb;

    const stream = initCompression();
    if (stream) {
      if (typeof chunk === 'string') {
        return stream.write(chunk, encoding ?? 'utf8', callback);
      }
      return stream.write(chunk as Buffer, callback);
    }

    if (encoding !== undefined) {
      return origWrite(chunk as string, encoding, callback);
    }
    return origWrite(chunk as Buffer, callback);
  } as Response['write'];

  res.end = function patchedEnd(
    chunk?: unknown,
    encodingOrCb?: BufferEncoding | (() => void),
    cb?: () => void
  ): Response {
    if (ended) return res;

    const hasChunk = chunk !== undefined && chunk !== null && typeof chunk !== 'function';
    const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
    const callback =
      typeof chunk === 'function'
        ? (chunk as () => void)
        : typeof encodingOrCb === 'function'
          ? encodingOrCb
          : cb;

    const hintLength = hasChunk
      ? Buffer.isBuffer(chunk)
        ? chunk.length
        : typeof chunk === 'string'
          ? Buffer.byteLength(chunk, encoding ?? 'utf8')
          : undefined
      : 0;

    const stream = initCompression(hintLength);
    if (stream) {
      if (callback) {
        res.once('finish', callback);
      }
      if (hasChunk) {
        if (typeof chunk === 'string') {
          stream.end(chunk, encoding ?? 'utf8');
        } else {
          stream.end(chunk as Buffer);
        }
      } else {
        stream.end();
      }
      return res;
    }

    ended = true;
    if (!hasChunk) {
      return origEnd(callback);
    }
    if (encoding !== undefined) {
      return origEnd(chunk as string, encoding, callback);
    }
    return origEnd(chunk as Buffer, callback);
  } as Response['end'];

  next();
}
