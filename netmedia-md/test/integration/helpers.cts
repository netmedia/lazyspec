// Shared types for the VS Code extension-host tests.
import type { activate } from '../../src/host/extension';

export type TestApi = NonNullable<ReturnType<typeof activate>>;
