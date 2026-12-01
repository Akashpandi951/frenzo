/**
 * FRENZO Genuine End-to-End Encryption (E2EE) Engine
 * Uses Web Crypto API:
 * - ECDH P-256 asymmetric identity keypair (private key stays strictly on device)
 * - HKDF / direct ECDH deriveKey -> AES-256-GCM authenticated encryption
 * - Random 96-bit IV per message
 * - Public key SPKI + SHA-256 safety fingerprint published to user profile
 */

const PRIVATE_JWK_KEY = 'frenzo_e2ee_private_jwk';
const PUBLIC_SPKI_KEY = 'frenzo_e2ee_public_spki';
const FINGERPRINT_KEY = 'frenzo_e2ee_fingerprint';

function bufToB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBuf(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export async function ensureLocalIdentityKeypair(): Promise<{
  publicKeyB64: string;
  fingerprint: string;
}> {
  const existingPriv = localStorage.getItem(PRIVATE_JWK_KEY);
  const existingPub = localStorage.getItem(PUBLIC_SPKI_KEY);
  const existingFp = localStorage.getItem(FINGERPRINT_KEY);

  if (existingPriv && existingPub && existingFp) {
    return { publicKeyB64: existingPub, fingerprint: existingFp };
  }

  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey'],
  );

  const privJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const pubSpki = await crypto.subtle.exportKey('spki', pair.publicKey);
  const publicKeyB64 = bufToB64(pubSpki);

  const hashBuf = await crypto.subtle.digest('SHA-256', pubSpki);
  const hashHex = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  const fingerprint = hashHex.slice(0, 24).match(/.{1,4}/g)?.join('-') || hashHex.slice(0, 24);

  localStorage.setItem(PRIVATE_JWK_KEY, JSON.stringify(privJwk));
  localStorage.setItem(PUBLIC_SPKI_KEY, publicKeyB64);
  localStorage.setItem(FINGERPRINT_KEY, fingerprint);

  return { publicKeyB64, fingerprint };
}

async function deriveSharedAesKey(peerPublicSpkiB64: string): Promise<CryptoKey> {
  const privRaw = localStorage.getItem(PRIVATE_JWK_KEY);
  if (!privRaw) throw new Error('Local E2EE keypair unavailable');
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    JSON.parse(privRaw),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey'],
  );
  const peerPublicKey = await crypto.subtle.importKey(
    'spki',
    b64ToBuf(peerPublicSpkiB64),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  return crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerPublicKey },
    privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptMessageForPeer(
  plaintext: string,
  peerPublicSpkiB64: string,
): Promise<{ ciphertext: string; iv: string }> {
  const aesKey = await deriveSharedAesKey(peerPublicSpkiB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, encoded);
  return {
    ciphertext: bufToB64(cipherBuf),
    iv: bufToB64(iv.buffer),
  };
}

export async function decryptMessageFromPeer(
  ciphertextB64: string,
  ivB64: string,
  peerPublicSpkiB64: string,
): Promise<string> {
  const aesKey = await deriveSharedAesKey(peerPublicSpkiB64);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(b64ToBuf(ivB64)) },
    aesKey,
    b64ToBuf(ciphertextB64),
  );
  return new TextDecoder().decode(plainBuf);
}
