// A page is sent to the second model only when anyone could read it.

import dns from 'node:dns/promises';
import net from 'node:net';

const PRIVATE_NAME = /^(localhost|.*\.(localhost|local|internal|lan|home|corp|intranet|test|invalid))$/i;
/** A query parameter named like a credential. */
export const SECRET_PARAMETER = /token|secret|passw|jwt|signature|api[_-]?key|^(key|sig|auth|code|session|sid|pass|otp)$|[_-](key|sig|auth|code|session|sid)$/i;

/** True when an IP address is not routable from the public internet. */
export function isPrivateAddress(address) {
	const mapped = address.match(/^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/i)?.[1] ?? address.match(/^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i)?.slice(1).map((h) => parseInt(h, 16)).map((n) => `${n >> 8}.${n & 255}`).join('.');
	if (mapped) return isPrivateAddress(mapped);
	if (net.isIPv4(address)) {
		const [a, b] = address.split('.').map(Number);
		return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
	}
	if (net.isIPv6(address)) return /^(::1?$|f[cd]|fe[89a-f])/i.test(address);
	return false;
}

/**
 * Why a URL is refused, or null when it is public and carries no authentication.
 * Reads the URL alone, without the network. The reason is `{ code, value }`;
 * a locale turns it into a sentence.
 */
export function refuseUrl(text) {
	let url;
	try {
		url = new URL(text);
	} catch {
		return { code: 'unreadable' };
	}
	if (!['https:', 'http:'].includes(url.protocol)) return { code: 'protocol', value: url.protocol };
	if (url.username || url.password) return { code: 'credentials' };
	const host = url.hostname.replace(/\.$/, '');
	const address = host.replace(/^\[|\]$/g, '');
	const isAddress = net.isIP(address) !== 0;
	if (isAddress ? isPrivateAddress(address) : PRIVATE_NAME.test(host) || !host.includes('.')) return { code: 'private-host', value: url.hostname };
	const inFragment = new URLSearchParams(url.hash.replace(/^#/, ''));
	const secret = [...url.searchParams.keys(), ...inFragment.keys()].find((k) => SECRET_PARAMETER.test(k));
	return secret ? { code: 'auth-parameter', value: secret } : null;
}

/**
 * The same refusal, after asking the DNS: a public name that resolves to a
 * private address (`127.0.0.1.nip.io`) is refused. A name that does not
 * resolve is left to the fetch, which will fail.
 */
export async function refuseResolvedUrl(text, { lookup = dns.lookup } = {}) {
	const refusal = refuseUrl(text);
	if (refusal) return refusal;
	const host = new URL(text).hostname.replace(/\.$/, '');
	if (net.isIP(host.replace(/^\[|\]$/g, ''))) return null;
	const addresses = await lookup(host, { all: true }).catch(() => []);
	const hidden = addresses.find((a) => isPrivateAddress(a.address));
	return hidden ? { code: 'private-host', value: `${host} -> ${hidden.address}` } : null;
}
