# Integration tests

They run against a real PostgreSQL, set up by `deploy/db/init.sh` exactly
as an installation is:

```sh
npm run db:test:up        # PostgreSQL 18 on 127.0.0.1:55432, data in memory
npm run test:integration
npm run db:test:down
```

Point them elsewhere with `TEST_OWNER_URL` and `TEST_APP_URL`. The tests
empty the tables they use, so never point them at a real installation.
