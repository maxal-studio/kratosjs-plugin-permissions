import { defineConfig } from 'vitest/config';

// The migration tests share one database each on PostgreSQL / MySQL (TEST_POSTGRES_URL,
// TEST_MYSQL_URL): run the files one at a time then, or they drop each other's tables.
const sharedDatabases = Boolean(process.env.TEST_POSTGRES_URL || process.env.TEST_MYSQL_URL);

export default defineConfig({
	test: {
		include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
		fileParallelism: !sharedDatabases,
	},
});
