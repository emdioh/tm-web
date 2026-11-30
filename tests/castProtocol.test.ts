import { describe, expect, it } from 'vitest';
import { decodeTvPayload, encodeTvPayload } from '../src/cast/castProtocol';
import { parseRoutinesText } from '../src/core/parsers';

describe('castProtocol URL hash codec', () => {
  it('encodes and decodes a routine with unicode labels cleanly', () => {
    const { routines } = parseRoutinesText(`
name: Sprint 🔥 130%
steps:
  - 1m 130% Same gear (RPM🆙)
  - 30s Recovery — easy
`);
    const encoded = encodeTvPayload({
      routine: routines[0],
      autoStart: true,
      defaultCountdownSeconds: 5,
    });
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');
    expect(encoded).not.toContain('=');

    const decoded = decodeTvPayload(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded?.routine.name).toBe('Sprint 🔥 130%');
    expect(decoded?.routine.steps).toHaveLength(2);
    expect(decoded?.defaultCountdownSeconds).toBe(5);
  });

  it('returns null for corrupt payloads', () => {
    expect(decodeTvPayload('not-valid-base64!!!')).toBeNull();
  });
});
