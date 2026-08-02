import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CimdError,
  _internal,
  fetchClientMetadataDocument,
  validateClientMetadataDocument,
} from '../src/mcp/cimd.js';

const { isPublicIpv4, isPublicIpv6 } = _internal;

test('rejects private, loopback, link-local, and cloud-metadata IPv4 addresses', () => {
  for (const address of [
    '10.0.0.1',
    '172.16.5.4',
    '192.168.1.1',
    '127.0.0.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
  ]) {
    assert.equal(isPublicIpv4(address), false, `${address} should be blocked`);
  }
});

test('allows ordinary public IPv4 addresses', () => {
  for (const address of ['8.8.8.8', '1.1.1.1', '93.184.216.34']) {
    assert.equal(isPublicIpv4(address), true, `${address} should be allowed`);
  }
});

test('rejects loopback, link-local, unique-local, and tunneling IPv6 addresses', () => {
  for (const address of [
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456:789a::1',
    'ff02::1',
    '2002::1', // 6to4
    '2001::1', // Teredo
    '64:ff9b::1', // NAT64
    '::ffff:127.0.0.1', // IPv4-mapped loopback
    '::ffff:169.254.169.254', // IPv4-mapped cloud metadata
  ]) {
    assert.equal(isPublicIpv6(address), false, `${address} should be blocked`);
  }
});

test('allows ordinary public IPv6 addresses, including IPv4-mapped public ones', () => {
  for (const address of ['2001:4860:4860::8888', '::ffff:8.8.8.8']) {
    assert.equal(isPublicIpv6(address), true, `${address} should be allowed`);
  }
});

test('rejects a client_id URL that is not https', async () => {
  await assert.rejects(
    fetchClientMetadataDocument('http://example.com/client.json'),
    (error) => error instanceof CimdError && error.code === 'cimd_invalid_url',
  );
});

test('rejects a client_id URL without a path', async () => {
  await assert.rejects(
    fetchClientMetadataDocument('https://example.com'),
    (error) => error instanceof CimdError && error.code === 'cimd_invalid_url',
  );
});

test('validateClientMetadataDocument rejects a client_id mismatch', () => {
  assert.throws(
    () =>
      validateClientMetadataDocument('https://app.example.com/client.json', {
        client_id: 'https://attacker.example.com/client.json',
        client_name: 'Evil',
        redirect_uris: ['https://app.example.com/callback'],
      }),
    (error) => error instanceof CimdError && error.code === 'cimd_client_id_mismatch',
  );
});

test('validateClientMetadataDocument rejects a missing client_name', () => {
  assert.throws(
    () =>
      validateClientMetadataDocument('https://app.example.com/client.json', {
        client_id: 'https://app.example.com/client.json',
        redirect_uris: ['https://app.example.com/callback'],
      }),
    (error) => error instanceof CimdError && error.code === 'cimd_invalid_document',
  );
});

test('validateClientMetadataDocument rejects missing or empty redirect_uris', () => {
  for (const redirect_uris of [undefined, []]) {
    assert.throws(
      () =>
        validateClientMetadataDocument('https://app.example.com/client.json', {
          client_id: 'https://app.example.com/client.json',
          client_name: 'App',
          redirect_uris,
        }),
      (error) => error instanceof CimdError && error.code === 'cimd_invalid_document',
    );
  }
});

test('validateClientMetadataDocument rejects a non-https, non-loopback redirect_uri', () => {
  assert.throws(
    () =>
      validateClientMetadataDocument('https://app.example.com/client.json', {
        client_id: 'https://app.example.com/client.json',
        client_name: 'App',
        redirect_uris: ['http://attacker.example.com/callback'],
      }),
    (error) => error instanceof CimdError && error.code === 'cimd_invalid_document',
  );
});

test('validateClientMetadataDocument allows an http loopback redirect_uri (native/CLI clients)', () => {
  assert.doesNotThrow(() =>
    validateClientMetadataDocument('https://app.example.com/client.json', {
      client_id: 'https://app.example.com/client.json',
      client_name: 'App',
      redirect_uris: ['http://127.0.0.1:51000/callback', 'http://localhost:51000/callback'],
    }),
  );
});

test('validateClientMetadataDocument rejects a document that carries a client_secret', () => {
  assert.throws(
    () =>
      validateClientMetadataDocument('https://app.example.com/client.json', {
        client_id: 'https://app.example.com/client.json',
        client_name: 'App',
        redirect_uris: ['https://app.example.com/callback'],
        client_secret: 'should-not-be-here',
      }),
    (error) => error instanceof CimdError && error.code === 'cimd_invalid_document',
  );
});
