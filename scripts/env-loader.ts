// loads the same env as bun test preload (tests/helpers/env.ts)
process.env.NODE_ENV = 'test'
process.env.DATABASE_URL = 'file:./db/test.db?connection_limit=1&pool_timeout=60'
process.env.DEMO_AUTH = '1'
export {}
