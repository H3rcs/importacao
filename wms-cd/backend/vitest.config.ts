import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/setup-db.ts'],
    env: { DATABASE_URL: `postgres://wms:wms_dev_password@localhost:5432/${process.env.API_TEST_DB ?? 'wms_apitest'}`, ERP_FAIL_RATE: '0' },
    testTimeout: 60000,
    hookTimeout: 120000,
    fileParallelism: false,
  },
});
