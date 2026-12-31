/**
 * @module tsa
 * @description RFC 3161 Timestamp Authority subpath export.
 *
 * This module requires the `asn1js` and `pkijs` packages.
 *
 * If these packages are not installed, importing this module will throw.
 *
 * ```ts flowguard-example
 * import {
 *   HttpTimestampAuthorityProvider,
 *   PkijsTimestampVerifier,
 * } from '@flowguard/core/tsa';
 *
 * const provider = new HttpTimestampAuthorityProvider();
 * const verifier = new PkijsTimestampVerifier();
 * ```
 *
 * @version v1
 */

export { HttpTimestampAuthorityProvider } from './audit/rfc-3161-http-provider.js';
export { PkijsTimestampVerifier } from './audit/rfc-3161-pkijs-verifier.js';
