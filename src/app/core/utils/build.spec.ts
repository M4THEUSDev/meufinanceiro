import { BuildInfo, buildLabel, isOutdated } from './build';

describe('build', () => {
  const dev: BuildInfo = { id: 'dev', builtAt: '' };
  const a: BuildInfo = { id: '5c31bb9', builtAt: '2026-12-19T23:37:08.000Z' };
  const b: BuildInfo = { id: 'a1b2c3d', builtAt: '2026-12-20T12:00:00.000Z' };

  describe('buildLabel', () => {
    it('mostra dia, hora (Brasília) e código do commit', () => {
      expect(buildLabel(a)).toBe('19/12 20:37 · 5c31bb9');
      expect(buildLabel(b)).toBe('20/12 09:00 · a1b2c3d');
    });

    it('sem carimbo de compilação (desenvolvimento) não inventa data', () => {
      expect(buildLabel(dev)).toBe('desenvolvimento');
      expect(buildLabel({ id: '5c31bb9', builtAt: '' })).toBe('5c31bb9');
      expect(buildLabel({ id: '5c31bb9', builtAt: 'lixo' })).toBe('5c31bb9');
    });
  });

  describe('isOutdated', () => {
    it('é verdade só quando a publicada é outra compilação', () => {
      expect(isOutdated(a, b)).toBeTrue();
      expect(isOutdated(a, { ...a })).toBeFalse();
    });

    it('sem carimbo de um dos lados (ou sem resposta do servidor) não afirma nada', () => {
      expect(isOutdated(dev, b)).toBeFalse();
      expect(isOutdated(a, dev)).toBeFalse();
      expect(isOutdated(a, null)).toBeFalse();
      expect(isOutdated(a, undefined)).toBeFalse();
      expect(isOutdated(a, { id: '', builtAt: '' })).toBeFalse();
    });
  });
});
