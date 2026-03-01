# RFC 0003: Testing Helpers for Moleculer

- **Status:** Draft
- **Start Date:** 2020-02-01
- **Issue:** https://github.com/moleculerjs/rfcs/issues/3
- **Target Version:** 0.14+

## Summary

Add a first-party testing helper module to make service-level tests concise, deterministic, and less boilerplate-heavy.

Proposed API surface (under `moleculer`.Testing):

- `createBroker(options?, mockServices?)`
- `EventCatcher` middleware
- `MockingCalls` middleware
- broker test assertions:
  - `broker.test.eventEmitted(name)`
  - `broker.test.eventEmittedTimes(name)`
  - `broker.test.eventEmittedWithParams(name, params)`

## Motivation

Current Moleculer tests repeatedly re-implement:

1. Test broker construction with similar defaults
2. Event collection and assertion helpers
3. Service mocking for dependency boundaries

A built-in helper set improves DX and consistency across ecosystem projects.

## Detailed Design

### 1) `createBroker`

`createBroker` returns a `ServiceBroker` preconfigured for tests.

Default options merged with user options:

```js
{
  logger: false,
  test: true,
  middlewares: [EventCatcher, MockingCalls]
}
```

`mockServices` (optional) accepts local service schemas to register immediately.

### 2) Event Catching

`EventCatcher` wraps `emit`, `broadcast`, `broadcastLocal` and stores event records.

Each record includes:

- `name`
- `params`
- `groups`
- `timestamp`
- `method` (`emit` | `broadcast` | `broadcastLocal`)

Exposed assertions on `broker.test`:

- `eventEmitted(name): boolean`
- `eventEmittedTimes(name): number`
- `eventEmittedWithParams(name, params): boolean`

### 3) Mocking Calls

`MockingCalls` provides a safe way to mock `broker.call` and action-level calls.

Capabilities:

- mock by exact action name
- optional wildcard/pattern matching
- reset mocks between tests
- inspect call history for assertions

## Example

```js
const { createBroker } = require("moleculer").Testing;

describe("posts service", () => {
  const list = jest.fn(async () => [1, 2, 3]);

  const broker = createBroker(
    { nodeID: "node-test" },
    [
      {
        name: "posts",
        actions: { list }
      }
    ]
  );

  beforeAll(() => broker.start());
  afterAll(() => broker.stop());

  it("calls mocked dependency", async () => {
    const res = await broker.call("posts.list", { limit: 5 });

    expect(res).toEqual([1, 2, 3]);
    expect(list).toBeCalledTimes(1);
    expect(list.mock.calls[0][0].params).toEqual({ limit: 5 });
  });
});
```

## Alternatives

- Keep helper implementations in user-land repos (fragmented)
- Publish separate package (extra maintenance + version drift)

## Drawbacks

- Additional API surface to maintain
- Potential overlap with community helper libraries

## Unresolved Questions

- Should wildcard action mock matching be in v1?
- Should event assertion methods throw with rich diagnostics by default?
- ESM/CJS export strategy for `moleculer`.Testing

## Rollout Plan

1. Land minimal helper API in Moleculer core
2. Add docs & examples
3. Dogfood in Moleculer repo tests
4. Iterate on missing matcher/assertion ergonomics
