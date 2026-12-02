import { createHash } from 'node:crypto';

/** Return the lowercase 64-char hex SHA-256 digest of `JSON.stringify(value)`. */
export const sha256Json = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Return the leading 12 lowercase hex chars of the SHA-1 digest of `JSON.stringify(value)`. */
export const shortSha1Json = value => createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 12);
