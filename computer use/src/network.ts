import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { createHash } from 'node:crypto';
import * as cheerio from 'cheerio';
import { publicUrl } from './validation';
import type { Observation } from './types';

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 6) {
    // Global unicast only, excluding documentation range; mapped/private IPv4 is rejected.
    return /^[23][0-9a-f]{3}:/i.test(address) && !/^2001:db8:/i.test(address);
  }
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && [0, 168].includes(b)) ||
    (a === 100 && b >= 64 && b <= 127) || (a === 198 && [18, 19, 51].includes(b)) || (a === 203 && b === 0));
}
export async function publicAddresses(raw: string) {
  const url = publicUrl(raw);
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(row => !isPublicAddress(row.address))) throw new Error('Destination resolves to a non-public address');
  return { url, addresses };
}
export type HttpPage = { url: string; status: number; contentType: string; body: string };
/** Resolve once and pin the socket to those addresses; revalidate every redirect. */
export async function fetchPublic(raw: string, signal?: AbortSignal, maxBytes = 3_000_000): Promise<HttpPage> {
  let next = raw;
  for (let hop = 0; hop < 6; hop++) {
    const { url, addresses } = await publicAddresses(next);
    signal?.throwIfAborted();
    const pinned: LookupFunction = (_host, options, callback) => {
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    };
    const result = await new Promise<HttpPage & { location?: string }>((resolve, reject) => {
      const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
        lookup: pinned, signal, timeout: 15_000,
        headers: { 'user-agent': 'AfricaSkillsEmployerVerification/0.1', accept: 'application/json,text/html' },
      }, response => {
        const buffers: Buffer[] = []; let bytes = 0;
        response.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > maxBytes) { req.destroy(new Error('Response exceeds size limit')); return; }
          buffers.push(chunk);
        });
        response.on('error', reject);
        response.on('end', () => resolve({ url: url.toString(), status: response.statusCode ?? 0,
          contentType: String(response.headers['content-type'] ?? ''), body: Buffer.concat(buffers).toString('utf8'),
          location: response.headers.location }));
      });
      req.on('timeout', () => req.destroy(new Error('HTTP request timed out')));
      req.on('error', reject); req.end();
    });
    if ([301, 302, 303, 307, 308].includes(result.status) && result.location) {
      next = new URL(result.location, result.url).toString(); continue;
    }
    return result;
  }
  throw new Error('Too many redirects');
}
export function observation(url: string, text: string, screenshot?: string): Observation {
  const retrievedAt = new Date().toISOString();
  text = text.slice(0, 50_000);
  const sha256 = createHash('sha256').update(text).digest('hex');
  return { id: createHash('sha256').update(`${url}\0${retrievedAt}\0${sha256}`).digest('hex').slice(0, 24),
    url, text, retrievedAt, sha256, ...(screenshot ? { screenshot } : {}) };
}
export function visibleText(html: string): string {
  const $ = cheerio.load(html);
  $('script,style,noscript,template').remove();
  return $('body').text().replace(/\s+/g, ' ').trim().slice(0, 50_000);
}
