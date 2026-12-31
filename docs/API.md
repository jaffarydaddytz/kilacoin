# KilaCoin API

Start with `npm.cmd run dev`. Open `/api/docs/` or retrieve `/api/docs/openapi.json`. Restart after editing the specification.

Register or log in with a test account, copy the JWT into Swagger Authorize (without the Bearer prefix). Import both Postman JSON files and set token and resource IDs. Use test data only: write operations change financial records. For retries reuse the same idempotency UUID; Postman generates a fresh UUID by default, so replace it with the original value for a retry. Use decimal strings for money.

Run `node --test tests/integration/docs/openapi.test.js` from the repository root. This checks route coverage, not live contracts. The specification is JSON syntax stored in a YAML file (valid YAML 1.2). Response data schemas, conditional validation and error applicability require further contract review. Email delivery depends on server configuration.
