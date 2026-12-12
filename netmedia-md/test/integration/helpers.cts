// Shared types for the VS Code extension-host tests.
import type { activate } from '../../src/host/extension';

export type TestApi = Extract<ReturnType<typeof activate>, { _test: unknown }>;
