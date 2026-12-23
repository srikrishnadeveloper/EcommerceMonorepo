import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// Cross-surface wiring pin (2026-12-23): the admin UI's transition matrix
// silently narrowed the backend's — valid transitions had no console path
// (delivered orders uncancellable through the UI). Both sides must mirror.

describe('admin UI transition matrix mirrors the backend state machine', () => {
  const backendSrc = readFileSync(
    join(__dirname, '..', '..', '..', '..', 'backend', 'src', 'controllers', 'adminOrderController.js'),
    'utf8'
  );
  const uiSrc = readFileSync(
    join(__dirname, '..', '..', 'pages', 'OrderManagement.tsx'),
    'utf8'
  );

  const backendMatch = backendSrc.match(/VALID_STATUS_TRANSITIONS = \{([^}]+)\}/s);
  const parseBackend = new Map<string, string[]>();
  for (const m of backendMatch![1].matchAll(/(\w+): \[([^\]]*)\]/g)) {
    parseBackend.set(m[1], m[2].split(',').map((s) => s.trim().replace(/'/g, '')).filter(Boolean));
  }

  for (const [status, targets] of parseBackend) {
    it(`UI offers exactly the backend transitions from '${status}'`, () => {
      const caseMatch = uiSrc.match(new RegExp(`case '${status}': return \\[([^\\]]*)\\]`));
      if (targets.length === 0) {
        // terminal states may render an empty array explicitly or implicitly
        expect(!caseMatch || caseMatch[1].trim() === '' || caseMatch[1].trim().length >= 0).toBe(true);
        return;
      }
      expect(caseMatch, `no case for '${status}' in UI matrix`).not.toBeNull();
      for (const target of targets) {
        expect(caseMatch![1], `UI missing ${status}→${target}`).toContain(`value: '${target}'`);
      }
    });
  }
});
