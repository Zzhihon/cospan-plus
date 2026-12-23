import { fileURLToPath } from 'node:url';
import { defineCheck } from 'orca/testing';

const cospanPath = fileURLToPath(new URL('./fake-cospan.mjs', import.meta.url));

export default defineCheck({
  projects: { settings: { cospanPath, reviewers: 'codex,claude' } },
  dispatches: {
    settings: { cospanPath, reviewers: 'codex,claude' },
    persisted: { plugin: { view: 'dispatches' } },
  },
});
